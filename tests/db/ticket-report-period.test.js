const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test(
  'agent, SLA and satisfaction reports include the entire last day and separate closures',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const { query } = require('../../src/providers/postgres/pool');
    const service = require('../../src/providers/postgres/ticketService');
    const { advancedReport } = require('../../src/providers/postgres/analyticsService');
    const {
      rows: [user],
    } = await query('SELECT id, username, email FROM users ORDER BY created_at LIMIT 1');
    const actor = { ...user, uid: user.id, role: 'Owner' };
    const period = { from: '2026-04-15', to: '2026-04-15' };
    const dayEnd = '2026-04-15 23:59:59.999999';
    async function example(resolved, closed, score) {
      const ticket = await service.createTicket({ subject: 'Device review' }, actor);
      await query(
        `UPDATE tickets SET created_at=$2::timestamptz-interval '2 hours',
    resolved_at=$2, closed_at=$3, status='closed', assignee_user_id=$4,
    csat_rating=$5, resolve_due_at=$2::timestamptz+interval '1 hour'
    WHERE id=$1`,
        [ticket.id, resolved, closed, user.id, score]
      );
      return ticket.id;
    }
    const last = await example(dayEnd, dayEnd, 5);
    const prior = await example('2026-04-14 20:00', '2026-04-15 00:00', 1);
    await example('2026-04-16 00:00', '2026-04-16 00:00', 2);
    const report = await service.report(period);
    assert.equal(report.volume.resolved, 1);
    assert.equal(report.volume.closed, 2);
    assert.equal(report.trend[0].resolved, 1);
    const [agent] = report.agents;
    assert.equal(agent.resolved, 1);
    assert.equal(agent.closed, 2);
    assert.equal(agent.avgResolutionHours, 2);
    assert.equal(agent.slaMeasured, 1);
    assert.equal(agent.slaCompliance, 100);
    assert.equal(agent.votes, 1);
    assert.equal(agent.csatAvg, 5);
    const detail = await service.agentReport({ ...period, userId: user.id });
    assert.deepEqual(
      detail.resolved.map((r) => r.id),
      [last]
    );
    assert.deepEqual(
      detail.closed.map((r) => r.id),
      [last, prior]
    );
    assert.equal((await service.slaDetail(period)).rows.length, 1);
    const advanced = await advancedReport({ ...period, sections: { serviceDesk: true } });
    assert.equal(advanced.csat.byAgent[0].avg, 5);
    assert.equal(advanced.csat.byAgent[0].votes, 1);
  }
);
