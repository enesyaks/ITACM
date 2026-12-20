const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');
const { randomUUID: id } = require('node:crypto');
test(
  'Entra full, hybrid, delta, identity and revocation',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const root = '../../src/providers/postgres/';
    const service = require(root + 'entraService'),
      graph = require('../../src/utils/entraGraph'),
      auth = require(root + 'authProvider');
    const { query } = require(root + 'pool');
    const tenant = id(),
      group = id(),
      clientId = id();
    const settings = {
      tenant,
      clientId,
      enabled: true,
      login: true,
      portal: true,
      photos: true,
      clientSecret: 'not-a-live-secret',
      redirectUri: 'https://lab.example.org/api/auth/sso/callback',
      rules: [{ id: group, role: 'Helpdesk' }],
    };
    const local = await db.makeEmployee({ email: 'existing@example.org' });
    await query("UPDATE employees SET ldap_guid='local-guid',department='HR' WHERE id=$1", [local.id]);
    const {
      rows: [portal],
    } = await query(
      "INSERT INTO users(username,email,role,password_hash,ldap_guid) VALUES('Existing','existing@example.org','Portal','unused','local-guid') RETURNING id",
    );
    const person = (n) => ({
      id: id(),
      userType: 'Member',
      accountEnabled: true,
      mail: n + '@example.org',
      department: 'Operations',
      displayName: n,
    });
    const a = person('manager'),
      b = person('staff'),
      h = person('existing');
    let delta = { rows: [a, b, h], cursor: 'delta1', full: true, groups: new Map([[a.id, 'Helpdesk']]) };
    t.mock.method(graph, 'load', async () => delta);
    t.mock.method(graph, 'managers', async () => new Map([[b.id, a.id]]));
    t.mock.method(graph, 'photo', async () => Buffer.from('photo'));
    await assert.rejects(service.save({ ...settings, rules: [{ id: group, role: 'Owner' }] }, 'test'));
    const view = await service.save(settings, 'test');
    assert.equal(JSON.stringify(view).includes(settings.clientSecret), false);
    assert.equal((await service.run({ preview: true })).created, 2);
    assert.equal((await service.directory()).length, 0);
    const r = await service.run();
    assert.equal(r.issues[0].reason, 'conflict');
    assert.equal(r.accounts, 2);
    const cfg = await service.loginConfig();
    const claims = { oid: b.id, tid: tenant, iss: cfg.issuer, sub: 'sub', email: 'spoof@example.org' };
    const login = () => auth.loginWithOidc(claims, cfg);
    const session = await login();
    assert.equal((await auth.verifyToken(session.token)).role, 'Portal');
    await assert.rejects(auth.loginWithOidc({ ...claims, tid: id() }, cfg));
    await assert.rejects(auth.loginWithOidc({ ...claims, oid: h.id }, cfg));
    await service.resolve({ ...r.issues[0], action: 'link' }, 'test');
    assert.ok((await auth.loginWithOidc({ ...claims, oid: h.id }, cfg)).token);
    assert.equal(
      (
        await query(
          'SELECT count(*) FROM employees e JOIN employees m ON m.id=e.manager_employee_id WHERE e.email=$1 AND m.email=$2',
          [b.mail, a.mail],
        )
      ).rows[0].count,
      '1',
    );
    assert.ok((await service.directory('staff'))[0].picture);
    delta = {
      ...delta,
      full: false,
      groups: new Map(),
      rows: [
        { id: b.id, jobTitle: 'Lead' },
        { id: h.id, accountEnabled: false },
      ],
      cursor: 'delta2',
    };
    assert.equal((await service.run()).roles, 1);
    assert.equal((await query('SELECT title FROM employees WHERE email=$1', [b.mail])).rows[0].title, 'Lead');
    assert.equal(
      (await query('SELECT department FROM employees WHERE id=$1', [local.id])).rows[0].department,
      'HR',
    );
    assert.equal((await query('SELECT status FROM users WHERE id=$1', [portal.id])).rows[0].status, 'Active');
    await assert.rejects(auth.loginWithOidc({ ...claims, oid: h.id }, cfg));
    delta.rows = [{ id: b.id, '@removed': { reason: 'deleted' } }];
    await service.run();
    await assert.rejects(login());
    await assert.rejects(auth.verifyToken(session.token));
    assert.equal((await service.run()).created, 0);
  },
);
