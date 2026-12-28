/**
 * Where the desk rules meet: a linked ticket on its own, nobody signing for
 * themselves, and an answer that arrives while an approval is still out.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

const HOUR = 3600000;

test('desk rules together', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());

  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const approvals = require('../../src/providers/postgres/approvalService');
  const { advancedReport } = require('../../src/providers/postgres/analyticsService');
  const { summary } = require('../../src/providers/postgres/executive');
  await query('UPDATE app_settings SET ticketing_enabled = true WHERE id = 1');
  await require('../../src/providers/postgres/settingsService').saveSettings({ approvals: { enabled: true } });
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close());

  const { rows: [owner] } = await query("SELECT id, username, email FROM users WHERE role = 'Owner' ORDER BY created_at LIMIT 1");
  const ACTOR = { uid: owner.id, id: owner.id, username: owner.username, email: owner.email, role: 'Owner' };
  const read = async (id) => (await query('SELECT * FROM tickets WHERE id = $1', [id])).rows[0];
  const put = (id, cols) => query(
    `UPDATE tickets SET ${Object.keys(cols).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...Object.values(cols)]);
  const ago = (h) => new Date(Date.now() - h * HOUR);
  const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 60000, `${msg}: ${actual} vs ${expected}`);
  const move = (id, status) => svc.updateTicket(id, { status,
    ...(status === 'resolved' ? { resolutionCode: 'fixed', resolutionNote: 'Tamam' } : {}) }, ACTOR);
  const reply = (id, person) => svc.addMyComment(id, { body: 'Hala bozuk' }, { email: person.email, username: 'Kisi' });
  const create = (emp, extra = {}) => svc.createTicket({ subject: 'Yazici', category: 'Donanim', impact: 'medium',
    urgency: 'medium', requesterEmployeeId: emp && emp.id, ...extra }, ACTOR);

  /* ------------------------- a linked ticket on its own ------------------------- */

  const person = await app.login('Portal');
  /** Master and follower, solved together; then the follower's requester says it is still broken. */
  async function reopenedFollower() {
    await query('DELETE FROM tickets');
    const master = await create(null);
    const follower = await create(person.emp);
    await svc.linkTickets(master.id, [follower.id], ACTOR);
    for (const tk of [master, follower]) await put(tk.id, { assignee_user_id: owner.id, first_response_at: new Date() });
    await move(master.id, 'in_progress');
    await move(master.id, 'resolved');
    assert.equal((await read(follower.id)).status, 'resolved');
    await reply(follower.id, person);
    assert.equal((await read(follower.id)).status, 'in_progress');
    return { master, follower };
  }
  const desk = async (key) => (await summary()).desk.reduce((n, r) => n + Number(r[key]), 0);
  const breachedRows = async () => (await svc.slaDetail()).rows.filter((r) => r.state === 'open_breached').map((r) => r.number);

  await t.test('a follower reopened after its master is done is measured by itself', async () => {
    const { follower } = await reopenedFollower();
    await put(follower.id, { resolve_due_at: ago(5) });
    assert.equal((await svc.stats()).breached, 1);
    assert.deepEqual(await breachedRows(), [follower.number]);
    assert.equal(await desk('late'), 1);
    assert.equal(await svc.sweepSlaBreaches(), 1);
    assert.ok((await read(follower.id)).resolve_breached_at);
  });

  await t.test('and once solved, that second stretch is in the reports, one time', async () => {
    const { follower } = await reopenedFollower();
    const before = await svc.report();
    assert.equal(before.agents[0].slaMeasured, 1, 'the master');
    await put(follower.id, { resolve_due_at: ago(5) });
    await move(follower.id, 'resolved');
    const check = async (msg) => {
      const r = await svc.report();
      assert.equal(r.volume.resolved, 2, msg);
      assert.equal(r.sla.resolutionCompliance, 50, msg);
      assert.equal(r.agents[0].resolved, 2, msg);
      assert.equal(r.agents[0].slaMeasured, 2, msg);
      assert.equal(r.agents[0].slaCompliance, 50, msg);
      const { sla } = await advancedReport({ sections: { serviceDesk: true } });
      const { resolved, measurable, met } = sla.byPriority[0];
      assert.deepEqual({ resolved, measurable, met }, { resolved: 2, measurable: 2, met: 1 }, msg);
      assert.deepEqual(sla.worst.map((x) => x.number), [follower.number], msg);
      const rows = (await svc.slaDetail()).rows.filter((x) => x.state === 'resolved');
      assert.deepEqual(rows.map((x) => [x.number, x.resolutionMet]).filter((x) => !x[1]), [[follower.number, false]], msg);
      assert.equal(rows.length, 2, msg);
    };
    await check('solved');
    assert.equal((await svc.stats()).slaCompliance, 50);
    assert.equal(await desk('late'), 1);
    await reply(follower.id, person);
    await check('and reopened once more: what was reported stays');
  });

  await t.test('when the master is reopened as well, only the master counts again', async () => {
    const { master, follower } = await reopenedFollower();
    await move(master.id, 'in_progress');
    for (const tk of [master, follower]) await put(tk.id, { resolve_due_at: ago(5) });
    assert.equal((await svc.stats()).breached, 1);
    assert.deepEqual(await breachedRows(), [master.number]);
    assert.equal(await desk('late'), 1);
    assert.equal(await svc.sweepSlaBreaches(), 1);
    assert.equal((await read(follower.id)).resolve_breached_at, null);
    await move(master.id, 'resolved');
    assert.equal((await read(follower.id)).status, 'resolved', 'it followed again');
    assert.equal((await svc.report()).agents[0].slaMeasured, 1);
    assert.equal(await desk('measured'), 1);
  });

  await t.test('a problem that closes master and follower at once measures one', async () => {
    await query('DELETE FROM tickets');
    const { rows: [problem] } = await query("INSERT INTO problems (number, title) VALUES ('PRB-LNK', 'Kok') RETURNING id");
    const [master, follower] = [await create(null), await create(person.emp)];
    await svc.linkTickets(master.id, [follower.id], ACTOR);
    for (const tk of [master, follower]) await put(tk.id, { problem_id: problem.id, assignee_user_id: owner.id });
    assert.equal(await svc.closeForProblem(problem.id, 'QA'), 2);
    assert.equal((await svc.report()).agents[0].slaMeasured, 1);

    const alone = await reopenedFollower();
    await put(alone.follower.id, { problem_id: problem.id });
    assert.equal(await svc.closeForProblem(problem.id, 'QA'), 1);
    assert.equal((await svc.report()).agents[0].slaMeasured, 2, 'its master was done long before');
  });

  /* -------------------------- nobody signs for themselves ------------------------- */

  const { rows: [tpl] } = await query(
    `INSERT INTO request_templates (name, approval_levels, enabled) VALUES ('Onayli', '["manager"]'::jsonb, true) RETURNING id`);
  const requestOf = async (tk) => (await query(
    'SELECT ar.* FROM tickets t JOIN approval_requests ar ON ar.id = t.approval_request_id WHERE t.id = $1', [tk.id])).rows[0];
  const noManager = (emp) => query('UPDATE employees SET department = NULL, manager_employee_id = NULL WHERE id = $1', [emp.id]);

  for (const role of ['Owner', 'Admin']) {
    await t.test(`an ${role} cannot decide on their own ticket by any route`, async () => {
      await query('DELETE FROM tickets');
      const self = await app.login(role);
      await noManager(self.emp);
      const tk = await create(self.emp, { type: 'request', templateId: tpl.id });
      const ar = await requestOf(tk);
      assert.ok(ar.approver_employee_id, 'somebody is asked');
      assert.notEqual(ar.approver_employee_id, self.emp.id);
      for (const path of ['/api/approvals', '/api/me/approvals']) {
        for (const decision of ['approved', 'rejected']) {
          const res = await app.call(self, 'POST', `${path}/${ar.id}/decide`, { decision, note: 'kendim' });
          assert.equal(res.status, 403, `${path} ${decision}`);
        }
      }
      const listed = async (who) => (await app.call(who, 'GET', '/api/approvals/pending')).body.data.find((x) => x.id === ar.id);
      assert.equal((await listed(self)).canDecide, false);
      assert.equal((await requestOf(tk)).status, 'pending');

      const other = await app.login('Admin');
      assert.notEqual((await listed(other)).canDecide, false, 'others decide as before');
      assert.equal((await app.call(other, 'POST', `/api/approvals/${ar.id}/decide`, { decision: 'approved' })).status, 200);
    });
  }

  await t.test('nor when an old request is addressed to them, which moves on to an Owner', async () => {
    const self = await app.login('Owner');
    await noManager(self.emp);
    const tk = await create(self.emp, { type: 'request', templateId: tpl.id });
    await query('UPDATE approval_requests SET approver_employee_id = $2, approver_name = $3 WHERE id = $1',
      [(await requestOf(tk)).id, self.emp.id, 'Kendisi']);
    assert.equal((await app.call(self, 'POST', `/api/me/approvals/${(await requestOf(tk)).id}/decide`, { decision: 'approved' })).status, 403);
    await approvals.retryWaitingTickets();
    const ar = await requestOf(tk);
    assert.ok(ar.approver_employee_id);
    assert.notEqual(ar.approver_employee_id, self.emp.id);
  });

  await t.test('other kinds of approval keep their own rule', async () => {
    const self = await app.login('Admin');
    const { rows: [ar] } = await query(
      `INSERT INTO approval_requests (type, requester_employee_id, levels, payload, approver_employee_id)
       VALUES ('purchase_request', $1, '["manager"]', '{}', $2) RETURNING id`, [self.emp.id, (await db.makeEmployee()).id]);
    assert.equal((await app.call(self, 'POST', `/api/approvals/${ar.id}/decide`, { decision: 'approved' })).status, 200);
  });

  /* ------------------------ an answer while approval is out ----------------------- */

  async function waitingTwice() {
    const boss = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id = $2 WHERE id = $1', [person.emp.id, boss.id]);
    const tk = await create(person.emp, { type: 'request', templateId: tpl.id });
    await move(tk.id, 'open');
    await move(tk.id, 'pending');
    const left = +(await read(tk.id)).resolve_due_at - Date.now();
    const ar = await requestOf(tk);
    const age = (h) => query(`UPDATE tickets SET created_at = created_at - $2 * interval '1 hour', resolve_due_at = resolve_due_at - $2 * interval '1 hour',
      response_due_at = response_due_at - $2 * interval '1 hour', sla_paused_at = sla_paused_at - $2 * interval '1 hour' WHERE id = $1`, [tk.id, h]);
    const decide = (decision) => approvals.decide(ar.id, { decision, note: 'QA', deciderEmployeeId: boss.id, deciderName: 'Amir' });
    return { tk, ar, left, age, decide };
  }

  await t.test('the work goes on once it is approved, with the wait counted once', async () => {
    const w = await waitingTwice();
    await w.age(24);
    await reply(w.tk.id, person);
    let row = await read(w.tk.id);
    assert.equal(row.status, 'pending', 'approval still holds it');
    assert.ok(row.sla_paused_at);
    await w.age(24);
    await w.decide('approved');
    row = await read(w.tk.id);
    assert.equal(row.status, 'in_progress');
    assert.equal(row.sla_paused_at, null);
    near(Number(row.sla_pause_ms), 48 * HOUR, 'credited once');
    near(+row.resolve_due_at - Date.now(), w.left, 'time left');
    await svc.sweepSlaBreaches();
    assert.equal(Number((await read(w.tk.id)).sla_pause_ms), Number(row.sla_pause_ms));
    await put(w.tk.id, { resolve_due_at: ago(1) });
    await svc.sweepSlaBreaches();
    assert.ok((await read(w.tk.id)).resolve_breached_at, 'a late one is flagged again');
  });

  await t.test('without an answer it keeps waiting for the requester', async () => {
    const w = await waitingTwice();
    await w.decide('approved');
    assert.equal((await read(w.tk.id)).status, 'pending');
    await reply(w.tk.id, person);
    assert.equal((await read(w.tk.id)).status, 'in_progress');
  });

  await t.test('an answer to an earlier question does not end a later wait', async () => {
    const w = await waitingTwice();
    await reply(w.tk.id, person);
    await query("UPDATE approval_requests SET status = 'approved', decided_at = now() - interval '2 hours' WHERE id = $1", [w.ar.id]);
    await w.age(5);
    await svc.sweepSlaBreaches();
    let row = await read(w.tk.id);
    assert.equal(row.status, 'in_progress', 'the sweep catches a missed decision');
    near(Number(row.sla_pause_ms), 3 * HOUR, 'credited up to the decision');
    await move(w.tk.id, 'pending');
    await svc.sweepSlaBreaches();
    row = await read(w.tk.id);
    assert.equal(row.status, 'pending');
    assert.ok(row.sla_paused_at);
  });

  await t.test('a rejection still cancels it', async () => {
    const w = await waitingTwice();
    await reply(w.tk.id, person);
    await w.decide('rejected');
    await svc.sweepSlaBreaches();
    assert.equal((await read(w.tk.id)).status, 'cancelled');
  });
});
