'use strict';
// 008: the module switch is gone, but nobody may gain a budget because of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('budget sharing after the module switch is removed (008)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { query, call } = app;
  const org = require('../../src/providers/postgres/orgService');
  /** A real start: the module remembers that it already ran, so load it anew. */
  const restart = async () => {
    const file = require.resolve('../../src/providers/postgres/migrate');
    delete require.cache[file];
    await require(file).ensureDatabase();
    assert.equal((await query("SELECT 1 FROM schema_migrations WHERE name LIKE '143%'")).rowCount, 1);
  };
  const owner = await app.login('Owner');
  const boss = await app.login('Portal'), second = await app.login('Portal');
  await org.addDepartment('Sales', boss.emp.id);
  await org.addDepartment('Ops', second.emp.id);
  const department = async (name) => (await query('SELECT id FROM departments WHERE name=$1', [name])).rows[0].id;
  const [sales, ops] = [await department('Sales'), await department('Ops')];
  const share = async (who, dept) => {
    const res = await call(owner, 'POST', '/api/assets/renewals/access', { user: who.id, department: dept, enabled: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  };
  const read = async (who) => (await call(who, 'GET', '/api/me/renewals/report?year=' + new Date().getFullYear())).status;
  const shares = async () => (await query('SELECT user_id,department_id FROM renewal_access ORDER BY granted_at')).rows;
  const logged = async () => (await query(`SELECT summary,actor_id,meta FROM system_audit_log
    WHERE action='renewal.access' AND meta->>'reason'='module_off' ORDER BY summary`)).rows;
  /** The database as the last release left it: two shares, and the switch in the given position. */
  const before = async (value) => {
    await query('DELETE FROM renewal_access');
    await query("DELETE FROM system_audit_log WHERE action='renewal.access'");
    await share(boss, sales);
    await share(second, ops);
    await query(`UPDATE app_settings SET renewals_enabled=${value}`);
    await query("DELETE FROM schema_migrations WHERE name LIKE '143%'");
  };

  for (const [name, value] of [['switched off', 'false'], ['never set', 'DEFAULT']]) {
    await t.test(`${name}: old shares do not come back, and the log names them`, async () => {
      await before(value);
      await restart();
      assert.deepEqual(await shares(), []);
      assert.deepEqual([await read(boss), await read(second)], [403, 403]);
      const rows = await logged();
      const told = Object.fromEntries(rows.map((r) => [r.meta.user, [r.meta.department, r.meta.departmentName, r.meta.enabled, r.actor_id]]));
      assert.deepEqual(told, { [boss.id]: [sales, 'Sales', false, null], [second.id]: [ops, 'Ops', false, null] });
      assert.ok(rows.every((r) => r.summary.includes(r.meta.departmentName) && r.meta.email));
      // Sharing again after the upgrade is a new decision and survives the next start.
      await share(boss, sales);
      await restart();
      assert.equal(await read(boss), 200);
      assert.equal((await logged()).length, 2);
    });
  }

  await t.test('switched on: nothing changes', async () => {
    await before('true');
    const kept = await shares();
    await restart();
    await restart();
    assert.deepEqual(await shares(), kept);
    assert.deepEqual([await read(boss), await read(second)], [200, 200]);
    assert.deepEqual(await logged(), []);
  });
});
