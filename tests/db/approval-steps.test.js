/**
 * One approval decision counts once, for the step it was given on, and every
 * step has its own reminder and escalation clock (card 001, AN5 and AN7).
 *
 * AN5 goes through the real HTTP route. The "held" cases are deterministic: the
 * test keeps the row locked until the request has been authorised and is waiting,
 * and makes the competing change itself. The rounds after them repeat two truly
 * simultaneous requests ROUNDS times with nothing hooked in the app.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

const ROUNDS = 40;

test('approval steps', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  process.env.API_RATE_LIMIT = '100000';
  await db.setup();
  t.after(() => db.teardown());

  const { pool, query } = require('../../src/providers/postgres/pool');
  const approvals = require('../../src/providers/postgres/approvalService');
  const settings = require('../../src/providers/postgres/settingsService');
  const configure = (extra = {}) => settings.saveSettings({ approvals: { enabled: true, ...extra } });
  await configure();

  /** An employee with a non-admin login and a session token. */
  async function approver() {
    const person = await db.makeEmployee();
    const { rows: [user] } = await query(
      `INSERT INTO users (username, email, password_hash, role)
       SELECT email, email, 'unused', 'Portal' FROM employees WHERE id=$1 RETURNING id`, [person.id]);
    const token = require('jsonwebtoken').sign(
      { sub: user.id, jti: require('node:crypto').randomUUID() },
      process.env.JWT_SECRET, { issuer: 'itacm', expiresIn: '30m' });
    return { ...person, token };
  }
  const emp = (p) => `emp:${p.id}`;

  await t.test('AN5: simultaneous decisions', async (t5) => {
    const server = require('../../src/app').createApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    t5.after(() => new Promise((resolve) => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}/api/me/approvals`;
    const approve = (id, who) => fetch(`${base}/${id}/decide`, {
      method: 'POST',
      headers: { authorization: `Bearer ${who.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' }),
    }).then((r) => r.status);

    const [a, b, last] = [await approver(), await approver(), await approver()];

    /** Open a real license request on `levels`; approving it to the end assigns a seat. */
    async function open(levels) {
      const requester = await approver();
      const license = await db.makeLicense();
      const { request } = await approvals.createRequest({
        type: 'license_assign', requesterEmployeeId: requester.id, levels,
        payload: { licenseId: license.id, employeeId: requester.id, itUser: db.IT_USER },
      });
      const seats = async () => (await query(
        'SELECT count(*)::int AS n FROM license_assignments WHERE license_id=$1', [license.id])).rows[0].n;
      return { id: request.id, seats, licenseId: license.id, requester };
    }
    async function repeat(levels, callers, broken) {
      const bad = [];
      for (let i = 0; i < ROUNDS; i += 1) {
        const { id, seats } = await open(levels);
        // Two people never click on the same millisecond: the second request
        // leaves 0-9 ms after the first, while the first is still being served.
        const gap = i % 10;
        const http = await Promise.all(callers.map(async (c, n) => {
          if (n && gap) await new Promise((resolve) => setTimeout(resolve, gap));
          return approve(id, c);
        }));
        assert.ok(http.includes(200), `setup: at least one decision is accepted (${http})`);
        const r = await approvals.getRequest(id);
        if (broken(r)) bad.push({ gap, http, status: r.status, level: r.currentLevel, seats: await seats() });
      }
      assert.equal(bad.length, 0, `${bad.length}/${ROUNDS} rounds broke the rule, gaps ${bad.map((x) => x.gap)} ms, e.g. ${JSON.stringify(bad[0])}`);
    }

    await t5.test('control: one decision only moves the request to the second approver', async () => {
      const { id, seats } = await open([emp(a), emp(last)]);
      assert.equal(await approve(id, a), 200);
      const r = await approvals.getRequest(id);
      assert.deepEqual([r.status, r.currentLevel, r.approverEmployeeId, await seats()], ['pending', 1, last.id, 0]);
      assert.equal(await approve(id, a), 403, 'the same person again, one after the other, is refused');
    });

    /**
     * Send `callers` while the row is locked, wait until all of them are blocked
     * on it, apply `change` as the decision that got there first, then let go.
     */
    async function held(id, callers, change) {
      const lock = await pool.connect();
      try {
        await lock.query('BEGIN');
        await lock.query('SELECT 1 FROM approval_requests WHERE id=$1 FOR UPDATE', [id]);
        const sent = Promise.all(callers.map((c) => approve(id, c)));
        for (let i = 0; ; i += 1) {
          // Not on `lock`: inside a transaction this view keeps its first answer.
          const { rows: [w] } = await query(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'");
          if (w.n >= callers.length) break;
          assert.ok(i < 500, `setup: ${w.n}/${callers.length} requests reached the lock`);
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (change) await change(lock);
        await lock.query('COMMIT');
        return await sent;
      } finally {
        await lock.query('ROLLBACK').catch(() => {});
        lock.release();
      }
    }
    const toLastStep = (id) => (lock) => lock.query(
      `UPDATE approval_requests SET current_level=1, approver_employee_id=$2, approver_name=$3,
         step_state=NULL, step_mode=NULL WHERE id=$1`, [id, last.id, last.full_name]);

    for (const [name, levels] of [
      ['a double submit', [emp(a), emp(last)]],
      ['the second person of an any-step', [{ levels: [emp(a), emp(b)], mode: 'any' }, emp(last)]],
    ]) {
      await t5.test(`held: ${name} is refused once the step has moved on`, async () => {
        const { id, seats } = await open(levels);
        const http = await held(id, [a], toLastStep(id));
        const r = await approvals.getRequest(id);
        assert.deepEqual([http, r.status, r.currentLevel, r.approverEmployeeId, await seats()],
          [[409], 'pending', 1, last.id, 0]);
      });
    }

    await t5.test('held: an approval of an all-step keeps the one saved just before it', async () => {
      const { id } = await open([{ levels: [emp(a), emp(b)], mode: 'all' }, emp(last)]);
      const http = await held(id, [b], (lock) => lock.query(
        `UPDATE approval_requests SET step_state=jsonb_set(step_state,
           ARRAY[(SELECT (n-1)::text FROM jsonb_array_elements(step_state) WITH ORDINALITY x(e,n) WHERE e->>'employeeId'=$2),'status'],
           '"approved"') WHERE id=$1`, [id, a.id]));
      const r = await approvals.getRequest(id);
      assert.deepEqual([http, r.status, r.currentLevel, r.approverEmployeeId], [[200], 'pending', 1, last.id]);
    });

    await t5.test('held: a final decision sent three times is carried out and announced once', async () => {
      const { id, seats, requester } = await open([emp(a)]);
      const http = await held(id, [a, a, a]);
      const r = await approvals.getRequest(id);
      assert.deepEqual([http.sort(), r.status, r.history.length, await seats()], [[200, 409, 409], 'approved', 1, 1]);
      // The notice is sent after the response; give a second one time to show up.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const { rows } = await query(
        `SELECT n.id FROM notifications n JOIN users u ON u.id=n.user_id JOIN employees e ON lower(e.email)=lower(u.email)
          WHERE e.id=$1 AND n.type='approval_approved'`, [requester.id]);
      assert.equal(rows.length, 1);
    });

    await t5.test('a final decision that cannot be carried out leaves the request open for another try', async () => {
      const { id, seats, licenseId } = await open([emp(a)]);
      await query('UPDATE licenses SET used_seats=total_seats WHERE id=$1', [licenseId]);
      assert.equal(await approve(id, a), 409);
      const r = await approvals.getRequest(id);
      assert.deepEqual([r.status, r.history.length, await seats()], ['pending', 0, 0]);
      await query('UPDATE licenses SET used_seats=0 WHERE id=$1', [licenseId]);
      assert.equal(await approve(id, a), 200);
      assert.equal(await seats(), 1);
    });

    await t5.test('a request cannot be withdrawn while its final decision is being carried out', async () => {
      const { id, requester } = await open([emp(a)]);
      await query('UPDATE approval_requests SET deciding_at=now() WHERE id=$1', [id]);
      await assert.rejects(approvals.cancelByRequester(id, { requesterEmployeeId: requester.id }), { status: 409 });
      // Left behind by a crash: ignored after a while.
      await query("UPDATE approval_requests SET deciding_at=now()-interval '1 hour' WHERE id=$1", [id]);
      assert.equal(await approve(id, a), 200);
    });

    const skipped = (r) => r.status !== 'pending' || r.currentLevel !== 1;
    await t5.test('AN5a: a double submit by one approver does not pass the next step', () =>
      repeat([emp(a), emp(last)], [a, a], skipped));
    await t5.test('AN5b: two people of an any-step do not pass the next step', () =>
      repeat([{ levels: [emp(a), emp(b)], mode: 'any' }, emp(last)], [a, b], skipped));
    await t5.test('AN5c: two approvals of an all-step are both kept', () =>
      repeat([{ levels: [emp(a), emp(b)], mode: 'all' }, emp(last)], [a, b], skipped));
  });

  /** Let `interval` pass for a request by moving every stamp it has into the past. */
  const pass = (id, interval) => query(
    `UPDATE approval_requests SET created_at=created_at-$2::interval,
       step_started_at=step_started_at-$2::interval,
       last_reminded_at=last_reminded_at-$2::interval, escalated_at=escalated_at-$2::interval WHERE id=$1`, [id, interval]);

  /** A two-step request whose first step was approved 2 days 20 hours after opening. */
  async function secondStep() {
    const [requester, first, second, chief] = await Promise.all([1, 2, 3, 4].map(() => db.makeEmployee()));
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [second.id, chief.id]);
    const { request } = await approvals.createRequest({
      type: 'other', requesterEmployeeId: requester.id, levels: [emp(first), emp(second)],
    });
    await pass(request.id, '2 days 20 hours');
    await approvals.decide(request.id, { decision: 'approved', deciderEmployeeId: first.id });
    const now = await approvals.getRequest(request.id);
    assert.equal(now.approverEmployeeId, second.id, 'setup: second approver holds the request');
    await pass(request.id, '5 hours');
    return { id: request.id, second, chief };
  }

  await t.test('AN7a: a step is not escalated 5 hours after it began when the limit is 3 days', async () => {
    await configure({ escalateDays: 3 });
    const { id, second, chief } = await secondStep();
    await approvals.sweepEscalations();
    const holder = (await approvals.getRequest(id)).approverEmployeeId;
    assert.equal(holder, second.id, holder === chief.id ? 'escalated to the manager of the second approver' : holder);
  });

  await t.test('AN7b: a step is not reminded 5 hours after it began when the limit is 3 days', async () => {
    await configure({ reminderDays: 3 });
    const { id } = await secondStep();
    const stamp = async () => (await query('SELECT last_reminded_at AS at FROM approval_requests WHERE id=$1', [id])).rows[0].at;
    const before = await stamp();
    await approvals.sweepReminders();
    assert.deepEqual(await stamp(), before);
  });

  await t.test('AN7: the step is reminded and escalated once its own 3 days are over', async () => {
    await configure({ reminderDays: 3, escalateDays: 3 });
    const { id, second, chief } = await secondStep();
    await pass(id, '2 days 18 hours'); // 2 days 23 hours into the step
    await approvals.sweepReminders();
    await approvals.sweepEscalations();
    const early = await approvals.getRequest(id);
    assert.deepEqual([early.approverEmployeeId, early.lastRemindedAt], [second.id, null]);
    await pass(id, '2 hours');
    await approvals.sweepReminders();
    await approvals.sweepEscalations();
    const due = await approvals.getRequest(id);
    assert.equal(due.approverEmployeeId, chief.id);
    // No SMTP transport is configured in this fixture.
    assert.equal(due.lastRemindedAt, null);
  });

  await t.test('AN7: upgrading does not escalate a request that was already waiting', async () => {
    await configure({ escalateDays: 3 });
    const { id, second } = await secondStep();
    await query(`UPDATE approval_requests SET created_at=now()-interval '10 days',
      escalated_at=now()-interval '5 days', step_started_at=NULL WHERE id=$1`, [id]);
    await query(require('node:fs').readFileSync(
      require.resolve('../../src/providers/postgres/migrations/133_approval_step_clock.sql'), 'utf8'));
    await approvals.sweepEscalations();
    assert.equal((await approvals.getRequest(id)).approverEmployeeId, second.id);
  });
  await t.test('only a delivered reminder counts, concurrent sweeps claim it once', async t => {
    await configure({ reminderDays: 3 });
    const { id } = await secondStep();
    await pass(id, '4 days');
    const notifications = require('../../src/providers/postgres').notificationService;
    let calls = 0;
    t.mock.method(notifications, 'sendApprovalNotice', async request => {
      if (request.id !== id) return { skipped: true };
      calls++;
      return { sent: 1 };
    });
    const counts = await Promise.all([approvals.sweepReminders(), approvals.sweepReminders()]);
    assert.equal(counts[0] + counts[1], 1);
    assert.equal(calls, 1);
    assert.ok((await approvals.getRequest(id)).lastRemindedAt);
  });
});
