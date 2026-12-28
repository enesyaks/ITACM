/**
 * When the resolution clock runs and when it stands still.
 *
 * It must only count time the desk could have worked: not the days a ticket sat
 * resolved before it was reopened, and not the days it waited for a manager.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

const HOUR = 3600000;
const DAY = 24 * HOUR;

test('ticket resolution clock', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());

  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const approvals = require('../../src/providers/postgres/approvalService');
  const settings = require('../../src/providers/postgres/settingsService');
  const inbound = require('../../src/providers/postgres/inboundMailService');

  const { rows: [owner] } = await query('SELECT id, username, email FROM users ORDER BY created_at LIMIT 1');
  const ACTOR = { uid: owner.id, id: owner.id, username: owner.username, email: owner.email, role: 'Owner' };
  await settings.saveSettings({ approvals: { enabled: true } });

  const read = async (id) => (await query('SELECT * FROM tickets WHERE id = $1', [id])).rows[0];
  const move = (id, status) => svc.updateTicket(id, status === 'resolved'
    ? { status, resolutionCode: 'fixed', resolutionNote: 'Cozuldu' } : { status }, ACTOR);
  const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 60000,
    `${msg}: ${actual} is not within a minute of ${expected}`);
  /** Push everything that has happened to a ticket further into the past. */
  const age = (id, ms) => query(
    `UPDATE tickets SET created_at = created_at - $2::float8 * interval '1 ms',
       response_due_at = response_due_at - $2::float8 * interval '1 ms', resolve_due_at = resolve_due_at - $2::float8 * interval '1 ms',
       first_response_at = first_response_at - $2::float8 * interval '1 ms', resolved_at = resolved_at - $2::float8 * interval '1 ms',
       closed_at = closed_at - $2::float8 * interval '1 ms', sla_paused_at = sla_paused_at - $2::float8 * interval '1 ms'
      WHERE id = $1`, [id, ms]);
  const logged = async (id, action) => (await query(
    'SELECT detail FROM ticket_activity WHERE ticket_id = $1 AND action = $2', [id, action])).rows;

  const person = () => db.makeEmployee({ email: `sla-${Date.now()}${Math.floor(Math.random() * 1e6)}@test.local` });
  const emailOf = async (emp) => (await query('SELECT email FROM employees WHERE id = $1', [emp.id])).rows[0].email;
  async function workable(emp, extra = {}) {
    const tk = await svc.createTicket({ subject: 'Yazici', category: 'Donanim', impact: 'medium', urgency: 'medium',
      requesterEmployeeId: emp && emp.id, ...extra }, ACTOR);
    await svc.updateTicket(tk.id, { status: 'open', assigneeUserId: owner.id }, ACTOR);
    return tk;
  }
  const mail = (tk, from, headers = {}) => inbound.createFromEmail({
    from: { value: [{ address: from, name: 'Kisi' }] }, subject: `Re: [${tk.number}] Yazici`, text: 'Sorun suruyor',
    headerLines: Object.entries(headers).map(([key, v]) => ({ key, line: `${key}: ${v}` })),
  }, { defaultType: 'incident' });

  /* ------------------------------ F1: reopening ------------------------------ */

  for (const status of ['resolved', 'closed']) {
    await t.test(`reopening a ${status} ticket continues with the time that was left`, async () => {
      const tk = await workable();
      await move(tk.id, 'resolved');
      const left = +(await read(tk.id)).resolve_due_at - Date.now();
      if (status === 'closed') await move(tk.id, 'closed');
      await age(tk.id, 3 * DAY);
      await move(tk.id, 'in_progress');
      const row = await read(tk.id);
      near(+row.resolve_due_at - Date.now(), left, 'time left');
      near(Number(row.sla_pause_ms), 3 * DAY, 'credited span');
      await svc.sweepSlaBreaches();
      assert.equal((await read(tk.id)).resolve_breached_at, null);
    });
  }

  await t.test('reopening with a new priority still leaves the resolved days out', async () => {
    const tk = await workable();
    await move(tk.id, 'resolved');
    await age(tk.id, 3 * DAY);
    await svc.updateTicket(tk.id, { status: 'in_progress', impact: 'high', urgency: 'high' }, ACTOR);
    const row = await read(tk.id);
    const target = (await svc.getSlaConfig())[row.priority].resolveMins * 60000;
    near(+row.resolve_due_at - Date.now(), target, 'full new target, nothing worked yet');
  });

  /* ---------------------------- F3 and A1: replies ---------------------------- */

  const channels = {
    portal: async (tk, email) => svc.addMyComment(tk.id, { body: 'Sorun suruyor' }, { email, username: 'Kisi' }),
    mail: (tk, email) => mail(tk, email),
  };
  for (const [channel, reply] of Object.entries(channels)) {
    await t.test(`${channel}: a reply ends the wait for the requester`, async () => {
      const emp = await person();
      const tk = await workable(emp);
      await move(tk.id, 'pending');
      const left = +(await read(tk.id)).resolve_due_at - Date.now();
      await age(tk.id, DAY);
      await reply(tk, await emailOf(emp));
      const row = await read(tk.id);
      assert.equal(row.status, 'in_progress');
      assert.equal(row.sla_paused_at, null);
      near(+row.resolve_due_at - Date.now(), left, 'time left');
    });

    await t.test(`${channel}: a reply reopens a resolved ticket with the time that was left`, async () => {
      const emp = await person();
      const tk = await workable(emp);
      await move(tk.id, 'resolved');
      const left = +(await read(tk.id)).resolve_due_at - Date.now();
      await age(tk.id, 3 * DAY);
      await reply(tk, await emailOf(emp));
      const row = await read(tk.id);
      assert.equal(row.status, 'in_progress');
      assert.equal(row.resolved_at, null);
      near(+row.resolve_due_at - Date.now(), left, 'time left');
    });

    await t.test(`${channel}: a reply leaves a closed ticket closed and says so`, async () => {
      const emp = await person();
      const tk = await workable(emp);
      await move(tk.id, 'resolved');
      await move(tk.id, 'closed');
      await reply(tk, await emailOf(emp));
      assert.equal((await read(tk.id)).status, 'closed');
      assert.equal((await logged(tk.id, 'reply_after_close')).length, 1);
    });
  }

  await t.test('an out-of-office answer neither reopens a ticket nor ends a wait', async () => {
    const emp = await person();
    for (const status of ['pending', 'resolved']) {
      const tk = await workable(emp);
      await move(tk.id, status);
      await mail(tk, await emailOf(emp), { 'auto-submitted': 'auto-replied' });
      assert.equal((await read(tk.id)).status, status);
    }
  });

  await t.test('a workflow without a reopening step is respected', async () => {
    const { defaults } = await svc.getWorkflow();
    await svc.saveWorkflow({ transitions: { ...defaults, resolved: ['closed'] }, autoCloseResolvedDays: 2 });
    try {
      const emp = await person();
      const answered = await workable(emp);
      const quiet = await workable(emp);
      for (const tk of [answered, quiet]) {
        await move(tk.id, 'resolved');
        await age(tk.id, 3 * DAY);
      }
      await svc.addMyComment(answered.id, { body: 'Sorun suruyor' }, { email: await emailOf(emp) });
      assert.equal((await read(answered.id)).status, 'resolved');
      // F4: the answer is still there to be read, so the ticket is not shut over it.
      await svc.sweepAutoCloseResolved();
      assert.equal((await read(answered.id)).status, 'resolved');
      assert.equal((await read(quiet.id)).status, 'closed');
    } finally { await svc.resetWorkflow(); }
  });

  await t.test('staff notes and older replies do not hold back the automatic close', async () => {
    const { defaults } = await svc.getWorkflow();
    await svc.saveWorkflow({ transitions: defaults, autoCloseResolvedDays: 2 });
    try {
      const emp = await person();
      const tk = await workable(emp);
      await svc.addMyComment(tk.id, { body: 'Ek bilgi' }, { email: await emailOf(emp) });
      await query("UPDATE ticket_comments SET created_at = now() - interval '4 days' WHERE ticket_id = $1", [tk.id]);
      await move(tk.id, 'resolved');
      await age(tk.id, 3 * DAY);
      await svc.addComment(tk.id, { body: 'Kontrol ettim' }, ACTOR);
      await svc.addComment(tk.id, { body: 'Ic not', internal: true }, ACTOR);
      await svc.sweepAutoCloseResolved();
      assert.equal((await read(tk.id)).status, 'closed');
    } finally { await svc.resetWorkflow(); }
  });

  /* ------------------------------ F2: approvals ------------------------------ */

  const { rows: [tpl] } = await query(
    `INSERT INTO request_templates (name, approval_levels, enabled) VALUES ('Onayli', '["manager"]'::jsonb, true) RETURNING id`);
  async function awaiting() {
    const boss = await db.makeEmployee();
    const emp = await person();
    await query('UPDATE employees SET manager_employee_id = $2 WHERE id = $1', [emp.id, boss.id]);
    const tk = await svc.createTicket({ type: 'request', subject: 'Laptop', category: 'Donanim', impact: 'medium',
      urgency: 'medium', templateId: tpl.id, requesterEmployeeId: emp.id }, ACTOR);
    const row = await read(tk.id);
    assert.ok(row.approval_request_id, 'the approval opened');
    return { tk, emp, boss, request: row.approval_request_id };
  }
  const decide = (a, decision) => approvals.decide(a.request,
    { decision, note: 'QA', deciderEmployeeId: a.boss.id, deciderName: 'Amir' });

  await t.test('waiting for approval is not a breach anywhere', async () => {
    const a = await awaiting();
    const left = +(await read(a.tk.id)).resolve_due_at - Date.now();
    const before = (await svc.stats()).breached;
    await svc.addComment(a.tk.id, { body: 'Onay bekliyoruz' }, ACTOR);
    await age(a.tk.id, 10 * DAY);
    await svc.sweepSlaBreaches();
    assert.equal((await read(a.tk.id)).resolve_breached_at, null);
    assert.equal((await svc.getTicket(a.tk.id, ACTOR)).sla.resolve.state, 'paused');
    assert.equal((await svc.stats()).breached, before);
    assert.ok(!(await svc.listTickets({ queue: 'slaLate' })).some((x) => x.id === a.tk.id));

    await decide(a, 'approved');
    const row = await read(a.tk.id);
    assert.equal(row.sla_paused_at, null);
    near(+row.resolve_due_at - Date.now(), left, 'time left after approval');
    near(Number(row.sla_pause_ms), 10 * DAY, 'credited wait');
    assert.equal((await svc.getTicket(a.tk.id, ACTOR)).sla.resolve.state, 'due');
  });

  await t.test('moving the ticket about does not restart the clock while approval is out', async () => {
    const a = await awaiting();
    for (const s of ['open', 'pending']) await move(a.tk.id, s);
    await assert.rejects(move(a.tk.id, 'in_progress'), /waiting for approval/);
    assert.ok((await read(a.tk.id)).sla_paused_at);
    // Two overlapping waits are one stretch of time, ending with the later one.
    await age(a.tk.id, DAY);
    await decide(a, 'approved');
    assert.ok((await read(a.tk.id)).sla_paused_at, 'still waiting for the requester');
    await move(a.tk.id, 'in_progress');
    const row = await read(a.tk.id);
    assert.equal(row.sla_paused_at, null);
    near(Number(row.sla_pause_ms), DAY, 'counted once');
  });

  await t.test('approval asked for by hand stops the clock from that moment', async () => {
    const boss = await db.makeEmployee();
    const emp = await person();
    await query('UPDATE employees SET manager_employee_id = $2 WHERE id = $1', [emp.id, boss.id]);
    const tk = await workable(emp);
    await age(tk.id, HOUR);
    await svc.sendToApproval(tk.id, { level: 'manager' }, ACTOR);
    near(+(await read(tk.id)).sla_paused_at, Date.now(), 'pause start');
  });

  await t.test('a rejected request does not keep a running pause', async () => {
    const a = await awaiting();
    await decide(a, 'rejected');
    const row = await read(a.tk.id);
    assert.equal(row.status, 'cancelled');
    assert.equal(row.sla_paused_at, null);
  });

  await t.test('an approval that ended without telling the ticket is caught by the sweep', async () => {
    const a = await awaiting();
    await age(a.tk.id, 3 * DAY);
    await query("UPDATE approval_requests SET status = 'cancelled', decided_at = now() - interval '1 day' WHERE id = $1", [a.request]);
    await svc.sweepSlaBreaches();
    const row = await read(a.tk.id);
    assert.equal(row.sla_paused_at, null);
    near(Number(row.sla_pause_ms), 2 * DAY, 'credited up to the decision only');
  });

  await t.test('the upgrade stops the clock of requests that are already waiting', async () => {
    const a = await awaiting();
    await query('UPDATE tickets SET sla_paused_at = NULL WHERE id = $1', [a.tk.id]);
    await age(a.tk.id, 10 * DAY);
    await query("UPDATE approval_requests SET created_at = now() - interval '10 days' WHERE id = $1", [a.request]);
    await query('UPDATE tickets SET resolve_breached_at = now() WHERE id = $1', [a.tk.id]);
    const fs = require('node:fs');
    const dir = require('node:path').join(__dirname, '../../src/providers/postgres/migrations');
    await query(fs.readFileSync(require('node:path').join(dir, '137_approval_sla_pause.sql'), 'utf8'));
    const row = await read(a.tk.id);
    near(+row.sla_paused_at, Date.now() - 10 * DAY, 'since the request was made');
    assert.equal(row.resolve_breached_at, null, 'that breach was only the wait');
  });
});
