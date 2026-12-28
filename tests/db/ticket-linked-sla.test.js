/**
 * One problem reported four times is one missed target, not four.
 *
 * A ticket linked to another is worked through its master, so only the master is
 * measured. The linked ones still count as work that came in and was finished.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

test('linked tickets and the SLA', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());

  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const { advancedReport } = require('../../src/providers/postgres/analyticsService');
  const { summary } = require('../../src/providers/postgres/executive');

  const { rows: [owner] } = await query('SELECT id, username, email FROM users ORDER BY created_at LIMIT 1');
  const ACTOR = { uid: owner.id, id: owner.id, username: owner.username, email: owner.email, role: 'Owner' };
  const put = (id, cols) => query(
    `UPDATE tickets SET ${Object.keys(cols).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...Object.values(cols)]);
  const ago = (h) => new Date(Date.now() - h * 3600000);
  async function pair(cols) {
    await query('DELETE FROM tickets');
    const [master, follower] = [await svc.createTicket({ subject: 'Yazici' }, ACTOR), await svc.createTicket({ subject: 'Yazici' }, ACTOR)];
    await svc.linkTickets(master.id, [follower.id], ACTOR);
    for (const tk of [master, follower]) await put(tk.id, { assignee_user_id: owner.id, created_at: ago(9), ...cols });
    return { master, follower };
  }
  const desk = async (key) => (await summary()).desk.reduce((n, r) => n + Number(r[key]), 0);

  await t.test('only the master is flagged when both run late', async () => {
    const { master, follower } = await pair({ response_due_at: ago(3), resolve_due_at: ago(1) });
    assert.equal((await svc.stats()).breached, 1);
    assert.equal(await desk('late'), 1);
    assert.deepEqual((await svc.slaDetail()).rows.map((r) => r.number), [master.number]);
    assert.equal(await svc.sweepSlaBreaches(), 2, 'one ticket, both clocks');
    const { rows: [row] } = await query('SELECT response_breached_at, resolve_breached_at FROM tickets WHERE id = $1', [follower.id]);
    assert.deepEqual(row, { response_breached_at: null, resolve_breached_at: null });

    await svc.unlinkTicket(master.id, follower.id, ACTOR);
    assert.equal(await svc.sweepSlaBreaches(), 2, 'on its own again, it is measured again');
  });

  await t.test('compliance is measured on the master, volume on both', async () => {
    const { master, follower } = await pair({ status: 'resolved', resolved_at: ago(2), first_response_at: ago(8),
      response_due_at: ago(7), resolve_due_at: ago(1) });
    // Late in every way; as a ticket of its own it would halve the rates.
    await put(follower.id, { first_response_at: ago(6), resolve_due_at: ago(5) });
    const r = await svc.report();
    assert.equal(r.volume.resolved, 2);
    assert.equal(r.sla.responseCompliance, 100);
    assert.equal(r.sla.resolutionCompliance, 100);
    assert.equal(r.agents[0].resolved, 2);
    assert.equal(r.agents[0].slaMeasured, 1);
    assert.equal(r.agents[0].slaCompliance, 100);
    assert.equal((await svc.stats()).slaCompliance, 100);
    assert.deepEqual((await svc.slaDetail()).rows.map((x) => x.number), [master.number]);
    assert.equal(await desk('measured'), 1);
    assert.equal(await desk('late'), 0);

    const { sla } = await advancedReport({ sections: { serviceDesk: true } });
    for (const slice of [sla.byPriority, sla.byCategory, sla.byAgent]) {
      const { resolved, measurable, met, compliance, avgOverMinutes } = slice[0];
      assert.deepEqual({ resolved, measurable, met, compliance, avgOverMinutes },
        { resolved: 2, measurable: 1, met: 1, compliance: 100, avgOverMinutes: null });
    }
    assert.deepEqual(sla.worst, []);
  });

  await t.test('the daily figures of the advanced report count every ticket once', async () => {
    await query('DELETE FROM tickets');
    const day = '2026-04-15';
    for (const [created, resolved] of [[day, day], [day, day], [day, '2026-04-16']]) {
      const tk = await svc.createTicket({ subject: 'Ekran' }, ACTOR);
      await put(tk.id, { status: 'resolved', created_at: `${created} 10:00`, resolved_at: `${resolved} 12:00` });
    }
    const { workload } = await advancedReport({ from: day, to: '2026-04-17', sections: { serviceDesk: true } });
    assert.deepEqual(workload.daily, [
      { date: day, opened: 3, resolved: 2, backlog: 1 },
      { date: '2026-04-16', opened: 0, resolved: 1, backlog: 0 },
      { date: '2026-04-17', opened: 0, resolved: 0, backlog: 0 },
    ]);
    assert.equal(workload.netBacklog, 0);
  });
});
