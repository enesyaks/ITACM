/** Card 021, S2 and S5: nobody to ask means the Owner, and a note is shown once the ticket is solved. */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('approvals without an approver, and the resolution note', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const approvals = require('../../src/providers/postgres/approvalService');
  await query('UPDATE app_settings SET ticketing_enabled=true WHERE id=1');
  await require('../../src/providers/postgres/settingsService').saveSettings({ approvals: { enabled: true } });
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close());

  // The Owner made at first start: an account, and no employee record.
  const { rows: [first] } = await query("SELECT id, username, email FROM users WHERE role='Owner' ORDER BY created_at LIMIT 1");
  const desk = { uid: first.id, id: first.id, username: first.username, email: first.email, role: 'Owner' };
  const twin = async (email) => (await query('SELECT id FROM employees WHERE lower(email)=lower($1)', [email])).rows[0]?.id;
  const template = async (levels) => (await query(
    'INSERT INTO request_templates(name,approval_levels,enabled) VALUES ($1,$2,true) RETURNING id',
    ['T' + Math.random(), JSON.stringify(levels)])).rows[0].id;
  const open = async (emp, levels) => {
    const tk = await svc.createTicket({ subject: 'Laptop', templateId: await template(levels), requesterEmployeeId: emp.id }, desk);
    return { id: tk.id, ar: async () => (await query(
      'SELECT ar.* FROM tickets t JOIN approval_requests ar ON ar.id=t.approval_request_id WHERE t.id=$1', [tk.id])).rows[0] };
  };
  const loner = async () => {
    const emp = await db.makeEmployee();
    await query('UPDATE employees SET department=NULL, manager_employee_id=NULL WHERE id=$1', [emp.id]);
    return emp;
  };

  await t.test('S2: the preview names the Owner without creating anything', async () => {
    const [step] = await approvals.previewChain((await loner()).id, ['manager'], { ownerFallback: true });
    assert.deepEqual(step.approvers, [first.username]);
    assert.equal(await twin(first.email), undefined);
    const [plain] = await approvals.previewChain((await loner()).id, ['manager']);
    assert.deepEqual(plain.approvers, [], 'purchases and sales keep their own rule');
  });

  await t.test('S2: a person without a manager reaches the Owner, who can approve', async () => {
    const tk = await open(await loner(), ['manager']);
    const ar = await tk.ar();
    assert.equal(ar.approver_employee_id, await twin(first.email));
    assert.ok(ar.approver_employee_id);
    assert.equal((await svc.getTicket(tk.id, desk)).approvalStatus, 'pending');
    assert.ok((await approvals.listPending(ar.approver_employee_id)).some((x) => x.id === ar.id));
    await approvals.decide(ar.id, { decision: 'approved', deciderEmployeeId: ar.approver_employee_id });
    assert.equal((await svc.getTicket(tk.id, desk)).approvalStatus, 'approved');
  });

  await t.test('S2: a manager on file is still the one asked', async () => {
    const emp = await loner();
    const boss = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [emp.id, boss.id]);
    assert.equal((await (await open(emp, ['manager'])).ar()).approver_employee_id, boss.id);
  });

  await t.test('S2: a later step without an approver goes to the Owner too', async () => {
    const emp = await loner();
    const boss = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [emp.id, boss.id]);
    const tk = await open(emp, ['manager', 'department']);
    await approvals.decide((await tk.ar()).id, { decision: 'approved', deciderEmployeeId: boss.id });
    const ar = await tk.ar();
    assert.deepEqual([ar.current_level, ar.approver_employee_id], [1, await twin(first.email)]);
  });

  await t.test('S2: the Owner takes only the empty place of a step everyone must sign', async () => {
    const fixed = await db.makeEmployee();
    const ar = await (await open(await loner(), [{ mode: 'all', levels: ['manager', 'emp:' + fixed.id] }])).ar();
    assert.equal(ar.step_mode, 'all');
    assert.deepEqual(ar.step_state.map((x) => x.employeeId).sort(), [await twin(first.email), fixed.id].sort());
  });

  await t.test('S2: nobody approves their own request; the next active Owner is asked', async () => {
    const self = { id: await twin(first.email) };
    const alone = await open(self, ['manager']);
    assert.equal((await svc.getTicket(alone.id, desk)).approvalStatus, 'waiting', 'the only Owner cannot sign for themselves');
    const second = await app.login('Owner');
    await approvals.retryWaitingTickets();
    assert.equal((await alone.ar()).approver_employee_id, second.emp.id, 'waiting tickets are picked up by the sweep');
    await query("UPDATE users SET status='Disabled' WHERE id=$1", [first.id]);
    assert.equal((await (await open(await loner(), ['manager'])).ar()).approver_employee_id, second.emp.id, 'a disabled Owner is not asked');
    await query("UPDATE users SET status='Active' WHERE id=$1", [first.id]);
  });

  await t.test('S5: the note stays with the desk until the ticket is solved', async () => {
    const person = await app.login('Portal');
    const tk = await svc.createTicket({ subject: 'Kablo', category: 'Donanim', impact: 'low', urgency: 'low', requesterEmployeeId: person.emp.id }, desk);
    const seen = async () => {
      const one = await app.call(person, 'GET', `/api/me/tickets/${tk.id}`);
      const list = await app.call(person, 'GET', '/api/me/tickets');
      assert.equal(one.status, 200);
      const row = (list.body.data.items || list.body.data).find((x) => x.id === tk.id);
      return [one.body.data.resolutionNote ?? null, row.resolutionNote ?? null];
    };
    const move = (body) => svc.updateTicket(tk.id, body, desk);
    await move({ status: 'open', assigneeUserId: first.id });
    await move({ status: 'in_progress', resolutionCode: 'fixed', resolutionNote: 'Kablo degisti' });
    assert.deepEqual(await seen(), [null, null]);
    assert.equal((await svc.getTicket(tk.id, desk)).resolutionNote, 'Kablo degisti');
    await move({ status: 'resolved' });
    assert.deepEqual(await seen(), ['Kablo degisti', 'Kablo degisti']);
    await move({ status: 'closed' });
    assert.deepEqual(await seen(), ['Kablo degisti', 'Kablo degisti']);
    await query("UPDATE tickets SET csat_token='0123456789abcdef0123' WHERE id=$1", [tk.id]);
    assert.equal((await svc.getByCsatToken('0123456789abcdef0123')).resolutionNote, 'Kablo degisti');
    await query("UPDATE tickets SET status='in_progress' WHERE id=$1", [tk.id]);
    assert.equal((await svc.getByCsatToken('0123456789abcdef0123')).resolutionNote, null);
    assert.deepEqual(await seen(), [null, null], 'reopened');
  });
});
