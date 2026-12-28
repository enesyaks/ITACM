/**
 * Device and line campaigns answered by the holder's manager: the license rules
 * for who is asked, the equipment rules for what an answer does.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('managers verify the devices and lines of their team', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const v = require('../../src/providers/postgres/verificationService');
  const handovers = require('../../src/providers/postgres/handoverService');
  await query('UPDATE app_settings SET ticketing_enabled = true WHERE id = 1');
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close());

  const admin = await app.login('Admin');
  let n = 0;
  /** An active employee with a portal login. `caller` is what the service sees. */
  async function person(department, managerId = null) {
    const p = await app.login('Portal', { managerId });
    await query('UPDATE employees SET department = $2, full_name = $3 WHERE id = $1', [p.emp.id, department, `Kisi ${n += 1}`]);
    return { ...p, name: `Kisi ${n}`, caller: { ...p.user, role: 'Portal' } };
  }
  const setManager = (who, boss) => query('UPDATE employees SET manager_employee_id = $2 WHERE id = $1', [who.emp.id, boss && boss.emp.id]);
  async function give(who) {
    const [asset, line] = [await db.makeAsset({ status: 'Assigned' }), await db.makeLine()];
    await query('UPDATE assets SET current_employee_id = $2 WHERE id = $1', [asset.id, who.emp.id]);
    await query('UPDATE mobile_lines SET current_employee_id = $2 WHERE id = $1', [line.id, who.emp.id]);
    return { asset, line };
  }
  /** A department of its own, so that campaigns never meet. */
  async function team() {
    const department = `Ekip ${n += 1}`;
    const top = await person(department);
    const boss = await person(department, top.emp.id);
    const holder = await person(department, boss.emp.id);
    return { department, top, boss, holder, ...(await give(holder)) };
  }
  const start = (tm, extra = {}) => v.start({ months: 0, departments: [tm.department], reviewBy: 'manager', ...extra }, admin.user);
  const checks = async (who) => (await v.mine(who.caller)).checks;
  const roundOf = async (tm) => (await v.dashboard()).rounds.find((r) => r.department === tm.department);
  const rows = async (tm) => v.detail((await roundOf(tm)).id);
  const results = async (tm) => (await rows(tm)).map((r) => r.result).sort();

  await t.test('the manager is asked and answers for the team, not the holder', async () => {
    const tm = await team();
    assert.equal((await start(tm)).count, 2);
    assert.equal((await checks(tm.holder)).length, 0);
    const asked = await checks(tm.boss);
    assert.deepEqual(asked.map((c) => [c.kind, c.holder]).sort(), [['assets_manager', tm.holder.name], ['mobile_lines_manager', tm.holder.name]]);
    const [device, phone] = ['assets_manager', 'mobile_lines_manager'].map((k) => asked.find((c) => c.kind === k));
    for (const who of [tm.holder, tm.top]) await assert.rejects(v.answer(device.id, { result: 'held' }, who.caller), { status: 409 });
    for (const result of ['using', 'unused', 'accept']) await assert.rejects(v.answer(device.id, { result }, tm.boss.caller));
    await v.answer(device.id, { result: 'held' }, tm.boss.caller);
    await v.answer(phone.id, { result: 'notMine' }, tm.boss.caller);
    assert.deepEqual(await results(tm), ['held', 'notMine']);
    assert.ok((await rows(tm)).every((r) => r.reviewer === tm.boss.name && r.name === tm.holder.name));

    const { rows: [line] } = await query('SELECT current_employee_id FROM mobile_lines WHERE id = $1', [tm.line.id]);
    assert.equal(line.current_employee_id, tm.holder.emp.id, 'nothing is taken back by itself');
    const listed = (await v.dashboard()).issues.filter((i) => i.name === tm.holder.name);
    assert.deepEqual(listed.map((i) => [i.result, i.reviewer, i.review_ticket]), [['notMine', tm.boss.name, null]]);
    const round = await roundOf(tm);
    assert.deepEqual([round.audience_type, round.kinds, round.total, round.done, round.issues], ['equipment_manager', ['assets', 'mobile_lines'], 2, 2, 1]);
    const { history } = await v.mine(tm.boss.caller);
    assert.ok(history.length === 2 && history.every((h) => h.team && h.label.startsWith(tm.holder.name)));
  });

  await t.test("a manager's own device goes to their own manager", async () => {
    const tm = await team();
    const own = await give(tm.boss);
    await start(tm, { kinds: ['assets'] });
    const above = await checks(tm.top);
    assert.deepEqual(above.map((c) => c.holder), [tm.boss.name]);
    assert.ok(above[0].label.includes(own.asset.asset_tag));
    assert.deepEqual((await checks(tm.boss)).map((c) => c.holder), [tm.holder.name]);
    await assert.rejects(v.answer(above[0].id, { result: 'held' }, tm.boss.caller), { status: 409 });
    await v.answer(above[0].id, { result: 'held' }, tm.top.caller);
  });

  await t.test('what to ask: devices, lines or both, for either audience', async () => {
    const tm = await team();
    assert.equal((await start(tm, { kinds: ['mobile_lines'] })).count, 1);
    assert.deepEqual((await checks(tm.boss)).map((c) => c.kind), ['mobile_lines_manager']);
    const other = await team();
    await v.start({ months: 0, departments: [other.department], kinds: ['assets'] }, admin.user);
    assert.deepEqual((await checks(other.holder)).map((c) => c.kind), ['assets']);
    for (const kinds of [[], ['license'], 'assets', [null]]) await assert.rejects(start(await team(), { kinds }), { status: 400 });
    await assert.rejects(start(await team(), { reviewBy: 'nobody' }), { status: 400 });
  });

  await t.test('team lead and department head stand in, as for licenses', async () => {
    const department = `Ekip ${n += 1}`;
    const [head, lead, a, b] = [await person(department), await person(department), await person(department), await person(department)];
    const { rows: [d] } = await query('INSERT INTO departments (name, manager_employee_id) VALUES ($1, $2) RETURNING id', [department, head.emp.id]);
    const { rows: [group] } = await query('INSERT INTO teams (name, department_id, lead_employee_id) VALUES ($1, $2, $3) RETURNING id', [department, d.id, lead.emp.id]);
    await query('UPDATE employees SET team_id = $2 WHERE id = $1', [a.emp.id, group.id]);
    for (const who of [a, b]) await give(who);
    await start({ department }, { kinds: ['assets'] });
    assert.deepEqual((await checks(lead)).map((c) => c.holder), [a.name]);
    assert.deepEqual((await checks(head)).map((c) => c.holder), [b.name]);
  });

  await t.test('what cannot be routed is listed before the launch and stays visible after it', async () => {
    const tm = await team();
    const lost = await person(tm.department);
    const own = await give(lost);
    const preview = await v.start({ months: 0, departments: [tm.department], reviewBy: 'manager' }, admin.user, null, false, true);
    assert.deepEqual([preview.recipients, preview.assigned, preview.unrouted], [1, 2, 2]);
    assert.deepEqual(preview.unroutedItems.map((i) => [i.kind, i.name, i.department]).sort(),
      [['assets', lost.name, tm.department], ['mobile_lines', lost.name, tm.department]]);
    assert.ok(preview.unroutedItems.some((i) => i.label.includes(own.asset.asset_tag)));
    assert.equal(await roundOf(tm), undefined, 'a preview starts nothing');
    await start(tm);
    const round = await roundOf(tm);
    assert.deepEqual([round.total, round.unrouted], [4, 2]);
    assert.equal((await v.dashboard()).issues.filter((i) => i.result === 'unrouted' && i.name === lost.name).length, 2);
    const again = await v.start({ months: 0, departments: [tm.department], reviewBy: 'manager' }, admin.user, null, false, true);
    assert.equal(again.assigned, 0, 'open questions are not asked twice');
  });

  await t.test('a new manager ends the question; the old link answers nothing', async () => {
    const tm = await team();
    await start(tm);
    const old = await checks(tm.boss);
    await setManager(tm.holder, tm.top);
    assert.equal((await checks(tm.boss)).length, 0);
    for (const c of old) {
      for (const body of [{ result: 'held' }, { result: 'notMine' }, { result: 'missing', note: 'Yok' }]) {
        await assert.rejects(v.answer(c.id, body, tm.boss.caller), { status: 409 });
      }
    }
    assert.equal((await query('SELECT 1 FROM tickets WHERE requester_employee_id = $1', [tm.boss.emp.id])).rowCount, 0);
    await v.sweep();
    assert.deepEqual(await results(tm), ['unrouted', 'unrouted']);
    assert.equal((await start(tm)).count, 2, 'the next campaign asks the new manager');
    assert.equal((await checks(tm.top)).length, 2);
  });

  await t.test('returned or handed over while the question is open', async () => {
    const tm = await team();
    await start(tm);
    const [device, phone] = ['assets_manager', 'mobile_lines_manager'];
    const asked = await checks(tm.boss);
    const mate = await person(tm.department, tm.boss.emp.id);
    await query("UPDATE assets SET current_employee_id = NULL, status = 'In Stock' WHERE id = $1", [tm.asset.id]);
    await query('UPDATE mobile_lines SET current_employee_id = $2 WHERE id = $1', [tm.line.id, mate.emp.id]);
    assert.equal((await checks(tm.boss)).length, 0);
    for (const kind of [device, phone]) {
      await assert.rejects(v.answer(asked.find((c) => c.kind === kind).id, { result: 'held' }, tm.boss.caller), { status: 409 });
    }
    assert.deepEqual(await results(tm), ['returned', 'returned']);
  });

  await t.test('it still closes after a restart, which applies schema.sql again', async () => {
    const tm = await team();
    await start(tm, { kinds: ['assets'] });
    const { readFileSync } = require('node:fs');
    await query(readFileSync(require.resolve('../../src/providers/postgres/schema.sql'), 'utf8'));
    await query('UPDATE assets SET current_employee_id = NULL WHERE id = $1', [tm.asset.id]);
    assert.deepEqual(await results(tm), ['returned']);
  });

  await t.test('a return and an answer at the same moment leave one outcome', async () => {
    const tm = await team();
    await start(tm, { kinds: ['assets'] });
    const [c] = await checks(tm.boss);
    const out = await Promise.allSettled([
      v.answer(c.id, { result: 'held' }, tm.boss.caller),
      query('UPDATE assets SET current_employee_id = NULL WHERE id = $1', [tm.asset.id]),
    ]);
    assert.equal(out[1].status, 'fulfilled');
    assert.deepEqual(await results(tm), [out[0].status === 'fulfilled' ? 'held' : 'returned']);
  });

  await t.test('missing and damaged need a reason and open one ticket', async () => {
    const tm = await team();
    await start(tm);
    const asked = await checks(tm.boss);
    const device = asked.find((c) => c.kind === 'assets_manager');
    await assert.rejects(v.answer(device.id, { result: 'missing' }, tm.boss.caller), { status: 400 });
    const out = await db.race([1, 2].map(() => () => v.answer(device.id, { result: 'missing', note: 'Cantada yok' }, tm.boss.caller)));
    assert.deepEqual([out.ok.length, out.failed.length, out.failed[0].status], [1, 1, 409]);
    const { rows: opened } = await query('SELECT id, subject, description, requester_employee_id FROM tickets WHERE asset_id = $1', [tm.asset.id]);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].id, out.ok[0].ticket);
    assert.equal(opened[0].requester_employee_id, tm.boss.emp.id, 'the one who reported it can follow it');
    assert.ok(opened[0].description.includes(tm.holder.name) && opened[0].description.includes('Cantada yok'));
    const phone = await v.answer(asked.find((c) => c.kind === 'mobile_lines_manager').id, { result: 'damaged', note: 'SIM bozuk' }, tm.boss.caller);
    assert.ok(phone.ticket);
    assert.ok((await rows(tm)).every((r) => r.number));
  });

  await t.test('two different answers at once: the first one stands', async () => {
    const tm = await team();
    await start(tm, { kinds: ['assets'] });
    const [c] = await checks(tm.boss);
    const out = await db.race(['held', 'notMine'].map((result) => () => v.answer(c.id, { result }, tm.boss.caller)));
    assert.equal(out.ok.length, 1);
    assert.deepEqual(await results(tm), [out.ok[0].result]);
  });

  await t.test("the manager's answer is not the holder's signature, nor their own check", async () => {
    const tm = await team();
    const asset = await db.makeAsset();
    const signed = await handovers.executeHandover({ deliveryMode: 'digital', employeeId: tm.holder.emp.id, items: [{ assetId: asset.id }] }, admin.user);
    await start(tm, { kinds: ['assets'] });
    await v.start({ months: 0, departments: [tm.department], kinds: ['assets'] }, admin.user);
    for (const c of await checks(tm.boss)) await v.answer(c.id, { result: 'held' }, tm.boss.caller);
    const mine = await v.mine(tm.holder.caller);
    assert.deepEqual(mine.receipts.map((r) => r.id), [signed.handoverId]);
    assert.equal(mine.checks.length, 2, 'their own campaign is still open');
    assert.equal((await v.currentReceipts(tm.holder.emp.id)).find((r) => r.id === asset.id).ackAt, null);
  });

  await t.test('reminder, expiry and escalation run on the same engine', async () => {
    const tm = await team();
    await start(tm);
    const notes = async (who, title) => (await query('SELECT 1 FROM notifications WHERE user_id = $1 AND title = $2', [who.id, title])).rowCount;
    assert.equal(await notes(tm.boss, 'equipment_manager'), 1);
    const round = await roundOf(tm);
    await query("UPDATE verification_rounds SET started = now() - interval '4 days', due = now() + interval '1 day' WHERE id = $1", [round.id]);
    await v.sweep();
    await v.sweep();
    assert.deepEqual([await notes(tm.boss, 'verification_reminder'), await notes(tm.holder, 'verification_reminder')], [1, 0]);
    const [c] = await checks(tm.boss);
    await query("UPDATE verification_rounds SET due = now() - interval '1 minute' WHERE id = $1", [round.id]);
    await assert.rejects(v.answer(c.id, { result: 'held' }, tm.boss.caller), { status: 409 });
    await v.sweep();
    assert.deepEqual(await results(tm), ['expired', 'expired']);
    assert.equal(await notes(tm.boss, 'verification_overdue'), 0, 'the manager is not told to chase the holder for their own answer');
  });

  await t.test('by email the manager reads about the team', async () => {
    const mail = require('../../src/providers/postgres/notificationService');
    const queue = require('../../src/providers/postgres/verificationMail');
    const sent = [];
    t.mock.method(mail, 'getMailConfig', async () => ({ companyName: 'Example', notify: { enabled: true, appUrl: 'https://example.test' }, smtp: { host: 'smtp.example.test' } }));
    t.mock.method(mail, 'sendMail', async (msg) => sent.push(msg));
    const [tm, moved] = [await team(), await team()];
    await start(tm, { channel: 'email' });
    await start(moved, { channel: 'email' });
    await setManager(moved.holder, moved.top);
    await queue.drain();
    assert.deepEqual(sent.map((m) => [m.to, m.topic]), [[tm.boss.email, 'equipment_manager']], 'a former manager gets nothing');
    assert.match(sent[0].text, /team/i);
  });

  await t.test('schedules: old plans and separate questions do not block each other', async () => {
    const tm = await team();
    const soon = new Date(Date.now() + 86400000).toISOString();
    const every = (extra) => v.start({ months: 3, departments: [tm.department], startAt: soon, ...extra }, admin.user);
    // As a plan saved before this version: only the columns it knew.
    await query(`INSERT INTO verification_plans (department, departments, months, created_by, next_run) VALUES ($1, ARRAY[$1], 3, $2, now())`,
      [tm.department, admin.id]);
    await assert.rejects(every({}), { status: 409 });
    await every({ reviewBy: 'manager', kinds: ['assets'] });
    await assert.rejects(every({ reviewBy: 'manager' }), { status: 409 });
    await every({ reviewBy: 'manager', kinds: ['mobile_lines'] });
    assert.deepEqual((await v.dashboard()).scheduled.filter((p) => p.department === tm.department && p.audience_type === 'equipment_manager')
      .map((p) => p.kinds.join()).sort(), ['assets', 'mobile_lines']);
    await v.sweep();
    assert.deepEqual((await checks(tm.holder)).map((c) => [c.kind, c.holder]).sort(), [['assets', null], ['mobile_lines', null]]);
    const old = await roundOf(tm);
    assert.deepEqual([old.audience_type, old.total, !!old.next_run], ['equipment', 2, true]);
    await query("UPDATE verification_plans SET next_run = now() WHERE audience_type = 'equipment_manager' AND department = $1", [tm.department]);
    await v.sweep();
    assert.equal((await checks(tm.boss)).length, 2);
  });

  await t.test('permissions, scope and the two campaign screens', async () => {
    const [near, far] = [await team(), await team()];
    const scoped = await app.login('Helpdesk', { groupId: await app.group([
      ['employee', 'read', 'department', [near.department]], ['handover', 'read'], ['handover', 'update']]) });
    const reader = await app.login('Helpdesk', { groupId: await app.group([['employee', 'read'], ['handover', 'read']]) });
    const body = (tm) => ({ months: 0, departments: [tm.department], reviewBy: 'manager' });
    const post = (who, path, tm) => app.call(who, 'POST', `/api/handovers/verification${path}`, body(tm));
    for (const path of ['/preview', '']) {
      assert.equal((await post(reader, path, near)).status, 403, `read only ${path}`);
      assert.equal((await post(near.boss, path, near)).status, 403, `portal ${path}`);
      assert.equal((await post(scoped, path, far)).status, 403, `out of scope ${path}`);
    }
    const preview = await post(scoped, '/preview', near);
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body.data, { recipients: 1, assigned: 2, unrouted: 0, unroutedItems: [] });
    assert.equal((await post(scoped, '', near)).status, 200);
    assert.equal((await post(admin, '', far)).status, 200);

    const seen = (await app.call(scoped, 'GET', '/api/handovers/verification')).body.data.rounds.map((r) => r.department);
    assert.deepEqual(seen, [near.department]);
    const farRound = await roundOf(far);
    assert.deepEqual((await app.call(scoped, 'GET', `/api/handovers/verification/${farRound.id}`)).body.data, []);
    assert.equal((await app.call(scoped, 'DELETE', `/api/handovers/verification/${farRound.plan}`)).status, 404);
    // The license screen has its own permission and never lists these.
    const licenses = (await app.call(admin, 'GET', '/api/licenses/verification')).body.data;
    assert.equal(licenses.rounds.length + licenses.issues.length, 0);
    assert.deepEqual((await app.call(admin, 'GET', `/api/licenses/verification/${farRound.id}`)).body.data, []);
    assert.equal((await app.call(admin, 'DELETE', `/api/licenses/verification/${farRound.plan}`)).status, 404);

    const inbox = (await app.call(near.boss, 'GET', '/api/me/verification')).body.data.checks;
    assert.deepEqual([...new Set(inbox.map((c) => c.holder))], [near.holder.name]);
    assert.equal((await app.call(far.boss, 'POST', `/api/me/verification/${inbox[0].id}`, { result: 'held' })).status, 409);
    assert.equal((await app.call(near.boss, 'POST', `/api/me/verification/${inbox[0].id}`, { result: 'held' })).status, 200);
  });

  await t.test('the calendar shows them with the other equipment campaigns', async () => {
    const tm = await team();
    await start(tm);
    const day = (d) => d.toISOString().slice(0, 10);
    const list = await require('../../src/providers/postgres/itCalendar').events(admin.user,
      { start: day(new Date()), end: day(new Date(Date.now() + 20 * 86400000)) });
    assert.ok(list.some((e) => e.kind === 'campaign' && e.title === tm.department));
  });
});
