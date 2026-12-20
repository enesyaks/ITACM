const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');
const { randomUUID: id } = require('node:crypto');
test(
  '1,000 identities, reverse LDAP collision, cursor retention on failure',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const root = '../../src/providers/postgres/';
    const s = require(root + 'entraService'),
      graph = require('../../src/utils/entraGraph'),
      ldap = require('../../src/utils/ldapClient');
    const { query } = require(root + 'pool');
    const cfg = {
      tenant: id(),
      clientId: id(),
      clientSecret: 'fixture',
      enabled: true,
      portal: true,
      login: true,
      redirectUri: 'https://example.org/api/auth/sso/callback',
    };
    const result = await s.save(cfg, 'test');
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      id: id(),
      displayName: 'Test ' + i,
      mail: 'member' + i + '@example.org',
      userType: 'Member',
      accountEnabled: true,
    }));
    let delta = { full: true, rows, cursor: 'one', groups: new Map() };
    t.mock.method(graph, 'load', async () => delta);
    t.mock.method(graph, 'managers', async () => new Map(rows.slice(1).map((r) => [r.id, rows[0].id])));
    const first = await s.run();
    assert.equal(first.created, 1000);
    assert.equal(first.accounts, 1000);
    assert.equal(
      (await query('SELECT count(*) FROM employees WHERE manager_employee_id IS NOT NULL')).rows[0].count,
      '999',
    );
    const dir = require(root + 'ldapService');
    t.mock.method(ldap, 'connect', async () => ({}));
    t.mock.method(ldap, 'close', async () => {});
    t.mock.method(ldap, 'search', async () => [
      { dn: 'cn=first', objectGUID: 'guida', mail: rows[0].mail, displayName: 'Wrong adoption' },
      { dn: 'cn=second', objectGUID: 'guidb', mail: 'ad@example.org', displayName: 'AD Only' },
    ]);
    await dir.saveConfig({
      enabled: true,
      url: 'ldaps://directory.test',
      baseDn: 'dc=test',
      bindDn: 'cn=test',
      bindPassword: 'example',
      syncEmployees: true,
    });
    const local = await dir.runSync();
    assert.equal(local.skippedReasons.entraManaged, 1);
    assert.equal(local.created, 1);
    delta = { ...delta, full: false, rows: [{ id: rows[1].id, officeLocation: 'Paris' }], cursor: 'two' };
    assert.equal((await s.run()).created, 0);
    assert.equal(
      (await query('SELECT count(*) FROM employees WHERE ldap_guid IS NOT NULL')).rows[0].count,
      '1',
    );
    await assert.rejects(s.save({ ...cfg, revision: 'stale' }, 'test'));
    delta = { ...delta, full: true, rows: [] };
    await assert.rejects(s.run(), /Empty directory/);
    assert.equal(
      (await query("SELECT entra_config->>'cursor' AS cursor FROM app_settings WHERE id=1")).rows[0].cursor,
      'two',
    );
    assert.equal(
      (await query("SELECT count(*) FROM users WHERE status='Active' AND role='Portal'")).rows[0].count,
      '1000',
    );
    assert.ok(result.revision);
  },
);
