/**
 * A template's approval chain that does not open must say why, on the ticket.
 *
 * In production a desk filed five requests from a template with a manager step
 * and none of them asked anybody: request approvals had been switched off. The
 * tickets looked exactly like tickets that needed no sign-off, and nothing —
 * not the ticket, not the log — said otherwise. The manual "send to approval"
 * path always refused loudly; creation just returned.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

test('ticket approval skip reasons', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());

  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const settings = require('../../src/providers/postgres/settingsService');

  const {
    rows: [owner],
  } = await query('SELECT id, username, email FROM users ORDER BY created_at LIMIT 1');
  const ACTOR = { uid: owner.id, id: owner.id, username: owner.username, email: owner.email, role: 'Owner' };

  // These cases are about a step nobody can take, so the Owner is not available
  // to stand in either (that rule is covered in approval-owner.test.js).
  await query("INSERT INTO employees(full_name,email,status) VALUES ('Owner',$1,'Inactive')", [owner.email]);

  const {
    rows: [tpl],
  } = await query(
    `INSERT INTO request_templates (name, approval_levels, enabled)
     VALUES ('Yeni cihaz', '["manager"]'::jsonb, true) RETURNING id`
  );
  const skipsOf = async (id) =>
    (
      await query("SELECT detail FROM ticket_activity WHERE ticket_id = $1 AND action = 'approval_skipped'", [id])
    ).rows.map((r) => r.detail);

  await t.test('approvals switched off: the ticket says so instead of saying nothing', async () => {
    await settings.saveSettings({ approvals: { enabled: false } });
    const boss = await db.makeEmployee();
    const emp = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id = $2 WHERE id = $1', [emp.id, boss.id]);

    const tk = await svc.createTicket(
      { type: 'request', subject: 'Laptop', templateId: tpl.id, requesterEmployeeId: emp.id },
      ACTOR
    );

    const {
      rows: [row],
    } = await query('SELECT approval_request_id FROM tickets WHERE id = $1', [tk.id]);
    assert.equal(row.approval_request_id, null, 'no chain opens while the module is off');
    const skips = await skipsOf(tk.id);
    assert.equal(skips.length, 1, 'but the ticket records that one was not asked for');
    assert.match(skips[0], /switched off/);
  });

  const approvals = require('../../src/providers/postgres/approvalService');
  await t.test('missing approver holds resolution and routes once after a manager is linked', async () => {
    await settings.saveSettings({ approvals: { enabled: true } });
    const orphan = await db.makeEmployee();
    await query('UPDATE employees SET department=NULL WHERE id=$1', [orphan.id]);
    const tk = await svc.createTicket(
      { subject: 'Monitor', templateId: tpl.id, requesterEmployeeId: orphan.id },
      ACTOR
    );
    assert.equal(tk.approvalStatus, 'waiting');
    assert.deepEqual(await skipsOf(tk.id), []);
    assert.ok(
      (await query("SELECT 1 FROM notifications WHERE type='approval_waiting' AND user_id=$1", [owner.id]))
        .rowCount
    );
    assert.ok((await svc.listTickets({ queue: 'general' })).some((x) => x.id === tk.id));
    await svc.updateTicket(tk.id, { status: 'open' }, ACTOR);
    await assert.rejects(svc.updateTicket(tk.id, { status: 'resolved' }, ACTOR), /Approval required/);
    const boss = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [orphan.id, boss.id]);
    await Promise.all([approvals.retryWaitingTickets(), approvals.retryWaitingTickets()]);
    assert.equal((await svc.getTicket(tk.id, ACTOR)).approvalStatus, 'pending');
    assert.equal(
      (await query("SELECT 1 FROM ticket_activity WHERE ticket_id=$1 AND action='approval_requested'", [tk.id]))
        .rowCount,
      1
    );
    await assert.rejects(svc.updateTicket(tk.id, { status: 'resolved' }, ACTOR), /Approval required/);
  });

  await t.test('a manual replacement cannot satisfy two missing required signers', async () => {
    const emp = await db.makeEmployee();
    const approver = await db.makeEmployee();
    const {
      rows: [template],
    } = await query(`INSERT INTO request_templates(name,approval_levels,enabled)
      VALUES ('Parallel','[{"mode":"all","levels":["manager","department"]}]',true) RETURNING id`);
    const tk = await svc.createTicket(
      { subject: 'Parallel approval', templateId: template.id, requesterEmployeeId: emp.id },
      ACTOR
    );
    assert.equal(await approvals.routeWaitingTicket(tk.id, 'emp:' + approver.id), false);
    assert.equal((await svc.getTicket(tk.id, ACTOR)).approvalStatus, 'waiting');
  });

  await t.test('parallel ticket details show only outstanding names in both views', async () => {
    const emp = await db.makeEmployee();
    const first = await db.makeEmployee();
    const second = await db.makeEmployee();
    const levels = [{ mode: 'all', levels: ['emp:' + first.id, 'emp:' + second.id] }];
    const { rows: [template] } = await query(
      "INSERT INTO request_templates(name,approval_levels,enabled) VALUES ('Pair',$1,true) RETURNING id",
      [JSON.stringify(levels)]
    );
    const tk = await svc.createTicket(
      { subject: 'Pair review', templateId: template.id, requesterEmployeeId: emp.id }, ACTOR
    );
    const { rows: [ar] } = await query('SELECT approval_request_id AS id FROM tickets WHERE id=$1', [tk.id]);
    const before = await svc.getTicket(tk.id, ACTOR);
    assert.equal(before.approvalMode, 'all');
    assert.equal(before.pendingApprovers.length, 2);
    await approvals.decide(ar.id, { decision: 'approved', deciderEmployeeId: first.id });
    for (const options of [{}, { ownEmployeeId: emp.id }]) {
      const detail = await svc.getTicket(tk.id, ACTOR, options);
      assert.deepEqual(detail.pendingApprovers, before.pendingApprovers.slice(1));
      assert.equal(detail.approvalStep, 1);
    }
    await approvals.decide(ar.id, { decision: 'approved', deciderEmployeeId: second.id });
    assert.deepEqual((await svc.getTicket(tk.id, ACTOR)).pendingApprovers, []);
  });

  await t.test('manual routing preserves later required steps', async () => {
    const first = await db.makeEmployee();
    const second = await db.makeEmployee();
    const emp = await db.makeEmployee();
    const {
      rows: [template],
    } = await query(`INSERT INTO request_templates(name,approval_levels,enabled)
      VALUES ('Multiple','["manager","department"]',true) RETURNING id`);
    const tk = await svc.createTicket(
      { subject: 'Request', templateId: template.id, requesterEmployeeId: emp.id },
      ACTOR
    );
    const {
      rows: [ar],
    } = await query('SELECT approval_request_id AS id FROM tickets WHERE id=$1', [tk.id]);
    await svc.sendToApproval(tk.id, { level: 'emp:' + first.id }, ACTOR);
    await approvals.decide(ar.id, { decision: 'approved', deciderEmployeeId: first.id });
    assert.equal((await svc.getTicket(tk.id, ACTOR)).approvalStatus, 'waiting');
    await svc.sendToApproval(tk.id, { level: 'emp:' + second.id }, ACTOR);
    await approvals.decide(ar.id, { decision: 'approved', deciderEmployeeId: second.id });
    assert.equal((await svc.getTicket(tk.id, ACTOR)).approvalStatus, 'approved');
  });

  await t.test('parent resolution and spam actions cannot close a held request', async () => {
    const emp = await db.makeEmployee();
    const tk = await svc.createTicket(
      { templateId: tpl.id, subject: 'Monitor', requesterEmployeeId: emp.id },
      ACTOR
    );
    const master = await svc.createTicket({ subject: 'Monitor' }, ACTOR);
    await svc.linkTickets(master.id, [tk.id], ACTOR);
    await query("UPDATE tickets SET status='open',category='IT',impact='medium',assignee_user_id=$2 WHERE id=$1", [
      master.id,
      owner.id,
    ]);
    await svc.updateTicket(master.id, { status: 'resolved', resolutionCode: 'fixed', resolutionNote: 'Cozuldu' }, ACTOR);
    assert.equal((await svc.getTicket(tk.id, ACTOR)).status, 'new');
    await assert.rejects(svc.markSpam(tk.id, {}, ACTOR), /Approval required/);
    const {
      rows: [problem],
    } = await query("INSERT INTO problems(number,title) VALUES ('PRB-TEST','test') RETURNING id");
    await query('UPDATE tickets SET problem_id=$1 WHERE id=$2', [problem.id, tk.id]);
    assert.equal(await svc.closeForProblem(problem.id, 'tester'), 0);
  });

  await t.test('approvals on and a manager to ask: a chain opens and nothing is logged as skipped', async () => {
    await settings.saveSettings({ approvals: { enabled: true }, currency: 'EUR' });
    const boss = await db.makeEmployee();
    const emp = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id = $2 WHERE id = $1', [emp.id, boss.id]);
    const tk = await svc.createTicket(
      { type: 'request', subject: 'Klavye', amount: 375, templateId: tpl.id, requesterEmployeeId: emp.id },
      ACTOR
    );

    const {
      rows: [row],
    } = await query('SELECT approval_request_id FROM tickets WHERE id = $1', [tk.id]);
    const {
      rows: [approval],
    } = await query('SELECT summary,payload FROM approval_requests WHERE id=$1', [row.approval_request_id]);
    assert.equal(approval.payload.currency, 'EUR');
    assert.match(approval.summary, /€/);
    assert.ok(row.approval_request_id, 'the chain opened');
    assert.deepEqual(await skipsOf(tk.id), [], 'a working chain leaves no skip note');
  });
  await t.test('category rule balances concurrent tickets across eligible staff only', async () => {
    const rules = require('../../src/providers/postgres/ticketRuleService');
    await query(`INSERT INTO users(username,email,password_hash,role,status) VALUES
      ('H1','a@test.local','test','Helpdesk','Active'),
      ('H2','b@test.local','test','Helpdesk','Active'),
      ('H3','c@test.local','test','Helpdesk','Disabled')`);
    await rules.saveRules(
      [
        {
          name: 'Hardware',
          conditions: [{ field: 'category', op: 'contains', value: 'hardware' }],
          actions: { balanceTeam: 'helpdesk' },
        },
      ],
      'test'
    );
    const result = await Promise.all(
      ['A', 'B'].map((subject) => svc.createTicket({ subject, category: 'Hardware' }, ACTOR))
    );
    assert.deepEqual(result.map((x) => x.assigneeName).sort(), ['H1', 'H2']);
    assert.equal((await svc.createTicket({ subject: 'C', category: 'Other' }, ACTOR)).assigneeUserId, null);
  });
  await t.test('calendar tasks stay with their ticket and are visible only to the desk', async () => {
    const requester = await db.makeEmployee();
    const ticket = await svc.createTicket({ subject: 'Service', requesterEmployeeId: requester.id }, ACTOR);
    const task = { title: 'Change filter', scheduled: '2027-06-10', kind: 'maintenance' };
    await svc.changeTask(ticket.id, task, ACTOR);
    await assert.rejects(svc.changeTask(ticket.id, { ...task, scheduled: '2027-02-30' }, ACTOR));
    const calendar = await svc.taskCalendar('2027-06');
    assert.equal(calendar.length, 1);
    assert.equal(calendar[0].ticketId, ticket.id);
    assert.equal((await svc.getTicket(ticket.id, ACTOR, { ownEmployeeId: requester.id })).tasks, undefined);
    await svc.changeTask(ticket.id, { taskId: calendar[0].id, done: true }, ACTOR);
    assert.ok((await svc.getTicket(ticket.id, ACTOR)).tasks[0].completedAt);
    assert.equal((await svc.taskCalendar('2027-07')).length, 0);
  });
});
