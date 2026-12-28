'use strict';
// 024 M3: authenticator keys are sealed at rest, and nobody is locked out by it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const db = require('./helpers/db');

test('authenticator keys at rest (024 M3)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const http = await require('./helpers/http').startApp();
  t.after(() => http.close().then(() => db.teardown()));
  const { call, query } = http;
  const bcrypt = require('bcryptjs');
  const { authenticator } = require('otplib');
  const config = require('../../src/config');
  const crypt = require('../../src/utils/secretCrypto');
  const seal = require('../../src/providers/postgres/migrations/141_mfa_secret_key');
  const original = config.jwtSecret;
  const password = 'Fixture-pass-1';
  const hash = await bcrypt.hash(password, 4);
  const row = async (u) => (await query('SELECT * FROM users WHERE id=$1', [u.id])).rows[0];
  const signIn = async (u, proof) => {
    const first = await call(null, 'POST', '/api/auth/login', { email: u.email, password });
    assert.equal(first.body.data?.mfaRequired, true, JSON.stringify(first.body));
    return call(null, 'POST', '/api/auth/mfa/verify', { mfaToken: first.body.data.mfaToken, ...proof });
  };
  const enrol = async (u) => {
    const { body: { data: { secret } } } = await call(u, 'POST', '/api/auth/mfa/setup');
    const pending = (await row(u)).mfa_pending_secret;
    const done = await call(u, 'POST', '/api/auth/mfa/enable', { code: authenticator.generate(secret) });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    return { secret, pending, codes: done.body.data.backupCodes };
  };
  const owner = await http.login('Owner', { passwordHash: hash });
  const viewer = await http.login('Viewer', { passwordHash: hash });

  await t.test('both columns are sealed, and the code still signs in', async () => {
    const { secret, pending } = await enrol(viewer);
    const { mfa_secret: stored } = await row(viewer);
    for (const value of [pending, stored]) {
      assert.match(value, /^enc:mfa1:/);
      assert.ok(!value.includes(secret));
    }
    assert.equal((await signIn(viewer, { code: authenticator.generate(secret) })).status, 200);
    assert.equal((await signIn(viewer, { code: '000000' })).status, 401);
  });

  await t.test('the key is its own: neither the token secret nor the mail password key opens it', async () => {
    const { mfa_secret: stored } = await row(viewer);
    const asMail = stored.replace('enc:mfa1:', crypt.PREFIX);
    assert.equal(crypt.decryptSecret(asMail), '');
    assert.equal(crypt.decryptSecret(crypt.encryptSecret('mail')), 'mail', 'other secrets keep their key');
  });

  await t.test('a plain row from an old version or backup works, and 141 seals it once', async () => {
    const secret = authenticator.generateSecret(), waiting = authenticator.generateSecret();
    await query('UPDATE users SET mfa_enabled=true,mfa_secret=$2,mfa_pending_secret=$3 WHERE id=$1', [viewer.id, secret, waiting]);
    assert.equal((await signIn(viewer, { code: authenticator.generate(secret) })).status, 200);
    await seal({ query });
    const once = await row(viewer);
    assert.match(once.mfa_secret, /^enc:mfa1:/);
    assert.match(once.mfa_pending_secret, /^enc:mfa1:/);
    await seal({ query });
    const twice = await row(viewer);
    assert.equal(twice.mfa_secret, once.mfa_secret);
    assert.equal(twice.mfa_pending_secret, once.mfa_pending_secret);
    assert.equal((await signIn(viewer, { code: authenticator.generate(secret) })).status, 200);
  });

  await t.test('after JWT_SECRET changed: the reason is named, a backup code signs in, a new key can be set up', async () => {
    const { secret, codes } = await enrol(owner);
    config.jwtSecret = 'another-test-secret-'.padEnd(40, 'y');
    try {
      const refused = await signIn(owner, { code: authenticator.generate(secret) });
      assert.equal(refused.status, 401);
      assert.equal(refused.body.details?.code, 'mfa_unreadable');
      assert.equal((await signIn(owner, { code: authenticator.generate('') })).status, 401, 'an empty key opens nothing');
      const wrong = await signIn(owner, { backupCode: 'wrong-code' });
      assert.equal(wrong.status, 401);
      const inside = await signIn(owner, { backupCode: codes[0] });
      assert.equal(inside.status, 200, JSON.stringify(inside.body));
      assert.equal(inside.body.data.mfaUnreadable, true);
      const session = { token: inside.body.data.token };
      assert.equal((await call(session, 'GET', '/api/auth/mfa')).body.data.unreadable, true);
      const again = await enrol({ ...owner, ...session });
      assert.equal((await call(session, 'GET', '/api/auth/mfa')).body.data.unreadable, false);
      assert.equal((await signIn(owner, { code: authenticator.generate(again.secret) })).status, 200);
      // 141 run by a server with the new secret leaves what the old one sealed alone.
      const kept = (await row(viewer)).mfa_secret;
      await seal({ query });
      assert.equal((await row(viewer)).mfa_secret, kept);
    } finally { config.jwtSecret = original; }
  });

  await t.test('without a backup code the server command lets the only Owner in', async () => {
    await enrol(owner);
    const out = execFileSync(process.execPath, [path.join(__dirname, '../../scripts/reset-password.js'), owner.email, '--clear-mfa', '--password', 'Fixture-pass-2'],
      { env: { ...process.env, JWT_SECRET: 'a-third-test-secret-'.padEnd(40, 'z') } }).toString();
    assert.match(out, /MFA was cleared/);
    const r = await call(null, 'POST', '/api/auth/login', { email: owner.email, password: 'Fixture-pass-2' });
    assert.equal(r.status, 200);
    assert.ok(r.body.data.token);
  });
});
