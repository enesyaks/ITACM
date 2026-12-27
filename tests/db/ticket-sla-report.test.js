/**
 * What the service-desk reports count, and when.
 *
 * A figure must not flatter the desk by leaving tickets out, and a month that
 * has been reported must read the same later.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');
const http = require('./helpers/http');

test('service desk SLA reporting', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());

  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const { advancedReport } = require('../../src/providers/postgres/analyticsService');

  const { rows: [owner] } = await query('SELECT id, username, email FROM users ORDER BY created_at LIMIT 1');
  const ACTOR = { uid: owner.id, id: owner.id, username: owner.username, email: owner.email, role: 'Owner' };
  const read = async (id) => (await query('SELECT * FROM tickets WHERE id = $1', [id])).rows[0];
  const put = (id, cols) => query(
    `UPDATE tickets SET ${Object.keys(cols).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...Object.values(cols)]);
  const create = async (extra = {}) => svc.createTicket(
    { subject: 'Yazici', category: 'Donanim', impact: 'medium', urgency: 'medium', ...extra }, ACTOR);
  const at = (d, time) => `2026-0${d} ${time}`;
  const clear = () => query('DELETE FROM tickets');

  await t.test('F5: a ticket nobody answered in time counts against the first-response rate', async () => {
    const period = { from: '2026-04-15', to: '2026-04-15' };
    const base = { created_at: at('4-15', '08:00'), response_due_at: at('4-15', '10:00') };
    const answered = await create();
    await put(answered.id, { ...base, first_response_at: at('4-15', '09:00') });
    assert.equal((await svc.report(period)).sla.responseCompliance, 100);
    const silent = await create();
    await put(silent.id, base);
    assert.equal((await svc.report(period)).sla.responseCompliance, 50);
    // Answered at last, a day late: still that day's miss, not the next day's.
    await put(silent.id, { first_response_at: at('4-16', '09:00') });
    assert.equal((await svc.report(period)).sla.responseCompliance, 50);
    assert.equal((await svc.report({ from: '2026-04-16', to: '2026-04-16' })).sla.responseCompliance, null);

    // Not misses: solved before an answer was due, cancelled, or not due yet.
    const solved = await create();
    await put(solved.id, { ...base, status: 'resolved', resolved_at: at('4-15', '09:30') });
    const cancelled = await create();
    await put(cancelled.id, { ...base, status: 'cancelled' });
    const later = await create();
    await put(later.id, { response_due_at: new Date(Date.now() + 3600000) });
    assert.equal((await svc.report(period)).sla.responseCompliance, 50);
    const today = new Date().toISOString().slice(0, 10);
    assert.equal((await svc.report({ from: today, to: '2099-01-01' })).sla.responseCompliance, null);

    await put(silent.id, { first_response_at: null, response_breached_at: at('4-15', '10:01') });
    const row = (await svc.slaDetail(period)).rows.find((r) => r.number === silent.number);
    assert.equal(row.responseMet, false, 'the export agrees with the rate');
    await clear();
  });

  await t.test('F6: tickets closed by a problem or with their master are in the SLA report', async () => {
    const { rows: [problem] } = await query(
      "INSERT INTO problems (number, title) VALUES ('PRB-SLA', 'Kok neden') RETURNING id");
    const open = await create();
    const solved = await create();
    await put(open.id, { problem_id: problem.id });
    const earlier = new Date(Date.now() - 3600000);
    const master = await create();
    const follower = await create();
    await svc.linkTickets(master.id, [follower.id], ACTOR);
    await put(solved.id, { status: 'open' });
    assert.equal(await svc.closeForProblem(problem.id, 'QA'), 1);
    assert.ok((await read(open.id)).resolved_at);
    assert.equal((await svc.report()).volume.resolved, 1);

    const { defaults } = await svc.getWorkflow();
    await svc.saveWorkflow({ transitions: { ...defaults, new: ['closed', 'open'] } });
    try {
      await svc.updateTicket(master.id, { status: 'closed', assigneeUserId: owner.id }, ACTOR);
    } finally { await svc.resetWorkflow(); }
    const row = await read(follower.id);
    assert.equal(row.status, 'closed');
    assert.ok(row.resolved_at);
    // A resolution that is already recorded is kept.
    await put(solved.id, { problem_id: problem.id, resolved_at: earlier });
    await svc.closeForProblem(problem.id, 'QA');
    assert.equal(+(await read(solved.id)).resolved_at, +earlier);
    await clear();
  });

  await t.test('F8: reopening does not rewrite a period that was already reported', async () => {
    const period = { from: '2026-04-15', to: '2026-04-15' };
    const figures = async () => {
      const r = await svc.report(period);
      const a = await advancedReport({ ...period, sections: { serviceDesk: true } });
      const agent = await svc.agentReport({ ...period, userId: owner.id });
      const detail = (await svc.slaDetail(period)).rows.filter((x) => x.state === 'resolved').map((x) => [x.number, x.state, x.resolutionMet, x.resolutionHours]);
      return JSON.stringify([r.volume, r.sla, r.csat, r.trend, r.agents, a.sla, a.workload.daily, a.csat, detail,
        agent.resolved.map((x) => [x.id, x.resolvedAt, x.resolutionHours, x.slaMet]), agent.closed.map((x) => [x.id, x.closedAt])]);
    };
    const mk = async (due) => {
      const tk = await create();
      await put(tk.id, { status: 'closed', assignee_user_id: owner.id, created_at: at('4-15', '08:00'), sla_pause_ms: 1800000,
        first_response_at: at('4-15', '08:10'), response_due_at: at('4-15', '09:00'),
        resolve_due_at: due, resolved_at: at('4-15', '12:00'), closed_at: at('4-15', '13:00'), csat_rating: 4 });
      return tk;
    };
    const met = await mk(at('4-15', '14:00'));
    const missed = await mk(at('4-15', '10:00'));
    const before = await figures();
    for (const tk of [met, missed]) await svc.updateTicket(tk.id, { status: 'in_progress' }, ACTOR);
    assert.equal(await figures(), before, 'while the work goes on');
    for (const tk of [met, missed]) await svc.updateTicket(tk.id, { status: 'resolved' }, ACTOR);
    await svc.updateTicket(met.id, { status: 'closed' }, ACTOR);
    await svc.updateTicket(met.id, { status: 'in_progress' }, ACTOR);
    assert.equal(await figures(), before, 'after it was resolved and reopened again');
    const row = await read(met.id);
    assert.equal(row.reopened_count, 2);
    assert.equal(+row.first_resolved_at, +new Date('2026-04-15T12:00:00' + tz(row.first_resolved_at)));
    assert.equal((await read(missed.id)).reopened_count, 1);
    await clear();
  });

  await t.test('F10: average resolution time leaves out the waiting, like the export', async () => {
    const period = { from: '2026-04-15', to: '2026-04-15' };
    const tk = await create();
    await put(tk.id, { status: 'resolved', assignee_user_id: owner.id, created_at: at('4-15', '08:00'),
      sla_pause_ms: 3 * 3600000, resolve_due_at: at('4-15', '11:30'), resolved_at: at('4-15', '13:00') });
    const r = await svc.report(period);
    assert.equal(r.sla.avgResolutionHours, 2);
    assert.equal(r.agents[0].avgResolutionHours, 2);
    assert.equal(Number((await svc.agentReport({ ...period, userId: owner.id })).resolved[0].resolutionHours), 2);
    assert.equal((await advancedReport({ ...period, sections: { serviceDesk: true } })).sla.worst[0].resolutionHours, 2);
    assert.equal(Number((await svc.slaDetail(period)).rows[0].resolutionHours), 2);
    await clear();
  });

  await t.test('F10: the executive summary does not call a waiting ticket late', async () => {
    const { summary } = require('../../src/providers/postgres/executive');
    const late = async () => (await summary()).desk.reduce((n, r) => n + Number(r.late), 0);
    const ago = (h) => new Date(Date.now() - h * 3600000);
    const tk = await create();
    await put(tk.id, { status: 'pending', created_at: ago(9), resolve_due_at: ago(1), sla_paused_at: ago(2) });
    assert.equal(await late(), 0);
    await put(tk.id, { sla_paused_at: ago(0.5) });
    assert.equal(await late(), 1, 'missed before the wait began');
    await clear();
  });

  await t.test('F11: waiting stops the resolution clock only, also in the queues and the workload', async (t2) => {
    const app = await http.startApp();
    t2.after(() => app.close());
    const caller = await app.login('Owner');
    const ago = (h) => new Date(Date.now() - h * 3600000);
    const inQueue = async (queue, id) => (await svc.listTickets({ queue })).some((x) => x.id === id);
    const overdue = async () => (await app.call(caller, 'GET', '/api/tickets/workload'))
      .body.data.reduce((n, r) => n + r.overdue, 0);
    const tk = await create();
    // The answer fell due during the wait; the solution did not, the clock stood still.
    await put(tk.id, { status: 'pending', created_at: ago(9), sla_paused_at: ago(3), response_due_at: ago(1), resolve_due_at: ago(2) });
    assert.equal(await inQueue('slaLate', tk.id), true);
    assert.equal(await overdue(), 1);
    await put(tk.id, { first_response_at: ago(4) });
    assert.equal(await inQueue('slaLate', tk.id), false);
    assert.equal(await overdue(), 0);
    await put(tk.id, { first_response_at: null, response_due_at: ago(-0.5) });
    assert.equal(await inQueue('slaSoon', tk.id), true);
    await put(tk.id, { first_response_at: ago(4), resolve_due_at: ago(-0.5) });
    assert.equal(await inQueue('slaSoon', tk.id), false);
    await clear();
  });
});

/** The database reads the literals above in its own zone; compare in that one. */
function tz() {
  const off = -new Date('2026-04-15T12:00:00').getTimezoneOffset();
  const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${off < 0 ? '-' : '+'}${p(off / 60)}:${p(off % 60)}`;
}
