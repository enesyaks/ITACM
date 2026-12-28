/** Card 021, decision: the only Owner's own request is signed by an active Admin, and by nobody else. */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test("the only Owner's own request", db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const approvals = require('../../src/providers/postgres/approvalService');
  await query('UPDATE app_settings SET ticketing_enabled=true WHERE id=1');
  await require('../../src/providers/postgres/settingsService').saveSettings({ approvals: { enabled: true, escalateDays: 1 } });
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close());
  const { rows: [seeded] } = await query("SELECT id FROM users WHERE role='Owner'");
  await query("UPDATE users SET status='Disabled' WHERE id=$1", [seeded.id]);

  const owner = await app.login('Owner');
  await query('UPDATE employees SET department=NULL WHERE id=$1', [owner.emp.id]);
  const status = (who, value) => query('UPDATE users SET status=$2 WHERE id=$1', [who.id, value]);
  const { rows: [tpl] } = await query(
    `INSERT INTO request_templates(name,approval_levels,enabled) VALUES ('Onayli','["manager"]',true) RETURNING id`);
  const requestOf = async (id) => (await query(
    'SELECT ar.* FROM tickets t JOIN approval_requests ar ON ar.id=t.approval_request_id WHERE t.id=$1', [id])).rows[0];
  const open = async (requester = owner.emp) => (await svc.createTicket(
    { subject: 'Laptop', templateId: tpl.id, requesterEmployeeId: requester.id }, owner.user)).id;
  const approver = async (id) => (await requestOf(id)).approver_employee_id;
  const seen = async (path) => (await app.call(owner, 'GET', path)).body.data;
  const decide = async (who, id, decision = 'approved') => (await app.call(who, 'POST',
    `/api/approvals/${(await requestOf(id)).id}/decide`, { decision, note: 'QA' })).status;

  // Admins who must not be picked, all older than the ones that may.
  const disabled = await app.login('Admin');
  await status(disabled, 'Disabled');
  const left = await app.login('Admin');
  await query("UPDATE employees SET status='Inactive' WHERE id=$1", [left.emp.id]);
  const noTickets = await app.login('Admin', { groupId: await app.group([['asset', 'read']]) });
  const readOnly = await app.login('Admin', { groupId: await app.group([['ticket', 'read']]) });
  const narrow = await app.login('Admin', { groupId: await app.group([
    ['ticket', 'read'], ['ticket', 'update', 'department', ['IT']]]) });
  await app.login('Helpdesk');

  let waiting;
  await t.test('waits when no Admin can sign, and both screens are told why', async () => {
    waiting = await open();
    assert.equal(await approver(waiting), null);
    for (const path of [`/api/tickets/${waiting}`, `/api/me/tickets/${waiting}`]) {
      const tk = await seen(path);
      assert.deepEqual([tk.approvalStatus, tk.approvalWaitReason], ['waiting', 'no_admin'], path);
    }
    await approvals.retryWaitingTickets();
    assert.equal(await approver(waiting), null);
    assert.equal(await decide(noTickets, waiting), 400);
  });

  let admin;
  await t.test('an old waiting request goes to the first Admin who can, on the next sweep', async () => {
    const { rows: [bare] } = await query(
      `INSERT INTO users(username,email,password_hash,role) VALUES ('Yeni Admin','yeni-admin@test.local','x','Admin') RETURNING id`);
    const [step] = await approvals.previewChain(owner.emp.id, ['manager'], { ownerFallback: true });
    assert.deepEqual(step.approvers, ['Yeni Admin'], 'an Admin without an employee record counts, as an Owner does');
    await query('DELETE FROM users WHERE id=$1', [bare.id]);

    admin = await app.login('Admin');
    await approvals.retryWaitingTickets();
    assert.equal(await approver(waiting), admin.emp.id);
    const tk = await seen(`/api/tickets/${waiting}`);
    assert.deepEqual([tk.approvalStatus, tk.approvalWaitReason], ['pending', undefined]);
    assert.equal(await approver(await open()), admin.emp.id, 'a new one goes there at once');
  });

  await t.test('only the Admin who was asked decides', async () => {
    const other = await app.login('Admin');
    const ar = await requestOf(waiting);
    const row = async (who) => (await app.call(who, 'GET', '/api/approvals/pending')).body.data.find((x) => x.id === ar.id);
    for (const who of [other, narrow, noTickets, owner]) {
      assert.equal((await row(who)).canDecide, false);
      for (const decision of ['approved', 'rejected']) assert.equal(await decide(who, waiting, decision), 403);
    }
    assert.notEqual((await row(admin)).canDecide, false);
    assert.equal(await decide(admin, waiting), 200);
    assert.equal((await requestOf(waiting)).status, 'approved');

    // Everybody else's requests keep the old rule.
    const someone = await db.makeEmployee();
    await query('UPDATE employees SET department=NULL WHERE id=$1', [someone.id]);
    const plain = await open(someone);
    assert.equal(await approver(plain), owner.emp.id);
    assert.equal(await decide(other, plain), 200);
  });

  await t.test('an Admin who can no longer sign is replaced; one who can is left alone', async () => {
    const id = await open();
    const { rows: [{ n }] } = await query('SELECT count(*)::int AS n FROM notifications');
    await approvals.retryWaitingTickets();
    assert.equal((await query('SELECT count(*)::int AS n FROM notifications')).rows[0].n, n, 'nobody is asked again');
    await status(admin, 'Disabled');
    await approvals.retryWaitingTickets();
    const next = await approver(id);
    assert.ok(next && next !== admin.emp.id);
    await query(`UPDATE users SET permission_group_id=$1 WHERE role='Admin' AND permission_group_id IS NULL`,
      [await app.group([['ticket', 'read']])]);
    await approvals.retryWaitingTickets();
    assert.equal(await approver(id), null, 'restricted since: it waits');
    assert.equal((await seen(`/api/tickets/${id}`)).approvalWaitReason, 'no_admin');
    await status(admin, 'Active');
    await query('UPDATE users SET permission_group_id=NULL WHERE id=$1', [admin.id]);
    await approvals.retryWaitingTickets();
    assert.equal(await approver(id), admin.emp.id);
  });

  await t.test('neither a stand-in nor an escalation takes it to someone who is not an Admin', async () => {
    const [standIn, boss] = [await db.makeEmployee(), await db.makeEmployee()];
    await query('UPDATE employees SET approval_delegate_id=$2, manager_employee_id=$3 WHERE id=$1', [admin.emp.id, standIn.id, boss.id]);
    const id = await open();
    assert.equal(await approver(id), admin.emp.id);
    await query("UPDATE approval_requests SET created_at=now()-interval '9 days', step_started_at=now()-interval '9 days' WHERE id=$1", [(await requestOf(id)).id]);
    await approvals.sweepEscalations();
    assert.equal(await approver(id), admin.emp.id);
  });

  await t.test("the Owner's own manager is still asked first", async () => {
    const boss = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [owner.emp.id, boss.id]);
    const id = await open();
    assert.equal(await approver(id), boss.id);
    await approvals.retryWaitingTickets();
    assert.equal(await approver(id), boss.id, 'kept, with or without a login');
    await query('UPDATE employees SET manager_employee_id=NULL WHERE id=$1', [owner.emp.id]);
  });

  await t.test('with a second Owner, the Owner is asked and not an Admin', async () => {
    const second = await app.login('Owner');
    assert.equal(await approver(await open()), second.emp.id);
  });
});
