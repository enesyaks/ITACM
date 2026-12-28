'use strict';
// 029: during an outage, somebody without a session learns that the server cannot
// answer, and nothing about where the database or the files are.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hidden-place-'));
fs.writeFileSync(path.join(dir, 'file'), '');
// Nothing listens on port 1, and a folder cannot be made inside a file.
process.env.DATABASE_URL = 'postgres://hidden_user:hidden_pass@127.0.0.1:1/hidden_db';
process.env.DATA_DIR = path.join(dir, 'file', 'data');
process.env.JWT_SECRET = 'fixture-secret-'.padEnd(40, 'x');
const INTERNAL = /127\.0\.0\.1|localhost|:1\b|hidden[_-]|ECONN|ENOTDIR|EACCES|mkdir|postgres:|password auth|at .*\.js:\d/;

test('public endpoints during an outage', async (t) => {
  const log = [];
  for (const level of ['error', 'warn', 'log']) t.mock.method(console, level, (...a) => log.push(a.map((x) => x?.message || String(x)).join(' ')));
  const server = require('../src/app').createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = async (method, url, { body, headers } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, {
      method, redirect: 'manual', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, text: (await res.text()).replace(/<style[^]*?<\/style>/g, ''), location: res.headers.get('location') || '' };
  };
  const token = jwt.sign({ sub: '00000000-0000-4000-8000-000000000001', jti: 'x' }, process.env.JWT_SECRET, { issuer: 'itacm' });
  const mfa = jwt.sign({ sub: '00000000-0000-4000-8000-000000000001', jti: 'y', purpose: 'mfa' }, process.env.JWT_SECRET, { issuer: 'itacm' });

  await t.test('/api/config still says there is a problem, in general words', async () => {
    for (const headers of [undefined, { authorization: `Bearer ${token}` }]) {
      const r = await call('GET', '/api/config', { headers });
      assert.equal(r.status, 200);
      const { data } = JSON.parse(r.text);
      assert.ok(data.configError, 'the login screen and the start-up check read this field');
      assert.equal(data.scope, 'public');
      assert.doesNotMatch(r.text, INTERNAL);
    }
    assert.match(log.join('\n'), /127\.0\.0\.1:1/, 'the address is in the server log');
  });

  await t.test('/api/health says what is wrong, not where', async () => {
    const r = await call('GET', '/api/health');
    const body = JSON.parse(r.text);
    assert.equal(r.status, 503);
    assert.equal(body.db.connected, false);
    assert.equal(body.dataDir.writable, false);
    assert.ok(body.version, 'the update script reads it');
    assert.doesNotMatch(r.text, INTERNAL);
    await call('GET', '/api/health');
    const lines = log.filter((l) => l.includes('hidden-place-'));
    assert.equal(lines.length, 1, 'logged once, not on every probe');
  });

  const body = { email: 'a@test.local', password: 'fixture' };
  for (const [method, url, options] of [
    ['GET', '/api/setup/status'],
    ['POST', '/api/setup', { body: { setupToken: 'x', companyName: 'x' } }],
    ['POST', '/api/setup/migrate', { headers: { 'x-setup-token': 'x' } }],
    ['POST', '/api/auth/login', { body }],
    ['POST', '/api/auth/mfa/verify', { body: { mfaToken: mfa, code: '000000' } }],
    ['POST', '/api/auth/portal-invite', { body: { token: 'x'.repeat(43), password: 'fixture-pass-1' } }],
    ['GET', '/api/auth/sso/start'],
    ['GET', '/api/auth/sso/start?provider=entra'],
    ['GET', '/api/auth/sso/callback?code=x&state=y'],
    ['POST', '/api/auth/sso/exchange', { body: { ticket: 'x' } }],
    ['POST', '/api/auth/verify-token', { headers: { authorization: `Bearer ${token}` } }],
    ['GET', '/api/me/tickets', { headers: { authorization: `Bearer ${token}` } }],
    ['GET', '/api/assets', { headers: { 'x-api-key': 'itacm_' + 'a'.repeat(40) } }],
    ['GET', `/api/ack/${'a'.repeat(48)}`],
    ['POST', `/api/ack/${'a'.repeat(48)}`, { body: { name: 'x' } }],
    ['GET', `/csat/${'a'.repeat(48)}`],
    ['POST', `/csat/${'a'.repeat(48)}`, { body: { rating: 5 } }],
  ]) {
    await t.test(`${method} ${url.slice(0, 40)}`, async () => {
      const r = await call(method, url, options);
      assert.ok(r.status >= 300, `status ${r.status}`);
      assert.doesNotMatch(r.text, INTERNAL);
      assert.doesNotMatch(r.location, INTERNAL);
    });
  }
});

test('the login screen shows the outage in the reader’s language, not the raw field', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/js/app.js'), 'utf8');
  const shown = app.slice(app.indexOf('function showConfigError'), app.indexOf('function showOnboarding'));
  assert.match(shown, /if \(AppConfig\.configError\)/);
  assert.match(shown, /t\('srv\.unavailable'\)/);
});
