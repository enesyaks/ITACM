/**
 * Card 014: people in the built-in Helpdesk and Admin groups work tickets like
 * colleagues with the same role and no group. Nothing else about any group changes,
 * and what an Owner decided by hand stays.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

const ADMIN = '00000000-0000-0000-0000-000000000002';
const HELPDESK = '00000000-0000-0000-0000-000000000003';
const VIEWER = '00000000-0000-0000-0000-000000000004';
const DESK = ['assign', 'create', 'manage', 'read', 'update'];
const ALL = [...DESK, 'configure', 'report', 'workload'].sort();

test('built-in desk groups and tickets', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { query, call } = app;
  const permissions = require('../../src/providers/postgres/permissionService');
  await query('UPDATE app_settings SET ticketing_enabled = true');
  const owner = await app.login('Owner');

  /** A real start: the module remembers that it already ran, so load it anew. */
  const start = async () => {
    const file = require.resolve('../../src/providers/postgres/migrate');
    delete require.cache[file];
    await require(file).ensureDatabase();
    assert.equal((await query("SELECT 1 FROM schema_migrations WHERE name LIKE '144%'")).rowCount, 1);
  };
  const ticket = async (id) => (await query(
    "SELECT action FROM permission_entries WHERE group_id = $1 AND resource = 'ticket' ORDER BY action", [id])).rows.map((r) => r.action);
  const others = async () => (await query(
    `SELECT group_id, resource, action, constraint_type, constraint_value FROM permission_entries
      WHERE NOT (resource = 'ticket' AND group_id IN ($1, $2)) ORDER BY 1, 2, 3, 4`, [ADMIN, HELPDESK])).rows;
  /** The groups as the last release left them. */
  const before = async () => {
    await query("DELETE FROM permission_entries WHERE resource = 'ticket' AND group_id IN ($1, $2)", [ADMIN, HELPDESK]);
    await query("DELETE FROM system_audit_log WHERE meta->>'path' LIKE '%permission-groups%'");
    await query("DELETE FROM schema_migrations WHERE name LIKE '144%'");
  };
  const entries = (id) => `/api/auth/permission-groups/${id}/entries`;
  const add = async (id, body) => assert.equal((await call(owner, 'POST', entries(id), { resource: 'ticket', ...body })).status, 201);
  const remove = async (id, action) => assert.equal((await call(owner, 'DELETE', `${entries(id)}?resource=ticket&action=${action}`)).status, 200);
  /** The audit row is written after the answer. */
  const logged = async (n) => {
    for (let i = 0; i < 100; i += 1) {
      const { rows } = await query("SELECT count(*)::int AS n FROM system_audit_log WHERE meta->>'path' LIKE '%permission-groups%'");
      if (rows[0].n >= n) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail('not in the audit log');
  };

  await t.test('a new installation: the same ticket rights as the role without a group', async () => {
    for (const [role, groupId, expected] of [['Helpdesk', HELPDESK, DESK], ['Admin', ADMIN, ALL]]) {
      assert.deepEqual(await ticket(groupId), expected);
      for (const action of ALL) {
        const user = { uid: 'x', role };
        assert.equal(await permissions.checkPermission({ ...user, permissionGroupId: groupId }, 'ticket', action),
          await permissions.checkPermission(user, 'ticket', action), `${role} ticket:${action}`);
      }
    }
    assert.deepEqual(await ticket(VIEWER), []);
  });

  await t.test('members open, take, answer and resolve a ticket', async () => {
    for (const [role, groupId] of [['Helpdesk', HELPDESK], ['Admin', ADMIN]]) {
      const agent = await app.login(role, { groupId });
      const made = await call(agent, 'POST', '/api/tickets', { type: 'incident', subject: 'Printer', description: 'Broken' });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      const url = '/api/tickets/' + made.body.data.id;
      assert.equal((await call(agent, 'GET', '/api/tickets')).status, 200);
      assert.equal((await call(agent, 'GET', url)).status, 200);
      for (const patch of [{ assigneeUserId: agent.id }, { status: 'in_progress' }, { impact: 'medium', category: 'Hardware' }, { status: 'resolved', resolutionCode: 'fixed', resolutionNote: 'Done' }]) {
        const r = await call(agent, 'PATCH', url, patch);
        assert.equal(r.status, 200, JSON.stringify(r.body));
      }
      assert.ok([200, 201].includes((await call(agent, 'POST', url + '/comments', { body: 'Hello' })).status));
      assert.equal((await call(agent, 'GET', '/api/tickets/report')).status, role === 'Admin' ? 200 : 403);
      assert.equal(await require('../../src/providers/postgres/mailAudience').userMayReadTickets(agent.id), true, 'and gets ticket mail');
    }
  });

  await t.test('an upgrade adds only that; own, copied and other built-in groups stay', async () => {
    await before();
    const own = await app.group([['asset', 'read'], ['ticket', 'read', 'department', ['IT']]]);
    const copy = await app.group((await query('SELECT resource, action FROM permission_entries WHERE group_id = $1', [HELPDESK])).rows.map((r) => [r.resource, r.action]));
    await query("UPDATE permission_groups SET name = 'helpdesk' WHERE id = $1", [copy]);
    const kept = await others();
    await start();
    assert.deepEqual([await ticket(HELPDESK), await ticket(ADMIN)], [DESK, ALL]);
    assert.deepEqual(await others(), kept);
    assert.deepEqual([await ticket(own), await ticket(copy)], [['read'], []]);
    await start();
    assert.deepEqual([await ticket(HELPDESK), await ticket(ADMIN)], [DESK, ALL], 'a second start changes nothing');
  });

  await t.test('a right removed after the upgrade stays removed', async () => {
    await remove(HELPDESK, 'manage');
    await start();
    assert.deepEqual(await ticket(HELPDESK), DESK.filter((a) => a !== 'manage'));
  });

  await t.test('switches documented for 1.24.0 do not count as a decision about tickets', async () => {
    await before();
    await add(HELPDESK, { action: 'report' });
    await logged(1);
    await start();
    assert.deepEqual(await ticket(HELPDESK), [...DESK, 'report'].sort());
  });

  await t.test('rights an Owner chose by hand are left as they are', async () => {
    await before();
    await add(HELPDESK, { action: 'read', constraintType: 'department', constraintValue: ['IT'] });
    await add(ADMIN, { action: 'read' });
    await start();
    assert.deepEqual([await ticket(HELPDESK), await ticket(ADMIN)], [['read'], ['read']]);
  });

  await t.test('rights an Owner gave and took back do not return', async () => {
    await before();
    await add(HELPDESK.toUpperCase(), { action: 'manage' });
    for (const a of ['manage', 'read', 'update', 'assign']) await remove(HELPDESK, a);
    await add(ADMIN, { action: 'report' });
    await remove(ADMIN, 'report');
    await logged(7);
    await start();
    assert.deepEqual(await ticket(HELPDESK), []);
    assert.deepEqual(await ticket(ADMIN), ALL.filter((a) => a !== 'report'));
  });

  await t.test('API keys keep working as 134 left them', async () => {
    await before();
    const agent = await app.login('Helpdesk', { groupId: HELPDESK });
    const { rows: [key] } = await query(`INSERT INTO api_keys (name, key_prefix, key_hash, role, created_by, created_by_id)
      VALUES ('desk', 'itacm_desk0000', 'x', 'Helpdesk', $1, $2) RETURNING id`, [agent.email, agent.id]);
    await query("DELETE FROM schema_migrations WHERE name LIKE '134%'");
    await start();
    await start();
    const { rows } = await query('SELECT role, revoked_at, created_by_id FROM api_keys WHERE id = $1', [key.id]);
    assert.deepEqual(rows, [{ role: 'Helpdesk', revoked_at: null, created_by_id: agent.id }]);
  });
});
