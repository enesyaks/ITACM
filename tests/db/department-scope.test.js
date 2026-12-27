/**
 * Department scope on every other way a receipt or a person's name leaves the
 * server: dashboard, evidence PDF, confirmation screen, onboarding, and a
 * directory sync that must not lift the group carrying the scope.
 *
 * The usual caller here reads all employees but may see receipts of IT only.
 * All identities are invented.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const db = require('./helpers/db');

test('department scope', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close().then(() => db.teardown()));
  const { call, login, group, query } = app;

  const IT = ['department', ['it']]; // spelled unlike the employee rows on purpose
  const staff = [['dashboard', 'read'], ['handover', 'read'], ['handover', 'update'], ['onboarding', 'read'], ['onboarding', 'update'], ['asset', 'read']];
  const as = async (...entries) => login('Helpdesk', { groupId: await group(entries) });
  const receiptsOfIt = await as(...staff, ['employee', 'read'], ['employee', 'view_handover', ...IT]);
  const peopleOfIt = await as(...staff, ['employee', 'read', ...IT], ['employee', 'view_handover', ...IT]);
  const everyone = await login('Helpdesk');
  const has = (res, name) => JSON.stringify(res.body).includes(name);

  /** A person with a portal login and one digital receipt for a device they hold. */
  const holder = async (department, fullName, { age = '0 days', state = 'pending' } = {}) => {
    const who = await login('Portal');
    await query('UPDATE employees SET full_name=$2, department=$3 WHERE id=$1', [who.emp.id, fullName, department]);
    const asset = await db.makeAsset({ status: 'Assigned' });
    await query('UPDATE assets SET current_employee_id=$2, current_employee_name=$3 WHERE id=$1', [asset.id, who.emp.id, fullName]);
    const { rows: [h] } = await query(
      `INSERT INTO handovers (employee_id, employee_name, it_user_id, items, delivery_mode, transaction_date, ack_at, ack_name, disputed_at, dispute_reason, response_user, ack_token)
       VALUES ($1,$2,'x',$3,'digital',now()-$4::interval,
         CASE WHEN $5='acked' THEN now() END, CASE WHEN $5='acked' THEN $2 END,
         CASE WHEN $5='disputed' THEN now() END, CASE WHEN $5='disputed' THEN 'wrong device' END, $6,
         CASE WHEN $5='pending' THEN gen_random_uuid()::text END) RETURNING id`,
      [who.emp.id, fullName, JSON.stringify([{ assetId: asset.id, assetTag: asset.asset_tag, brand: 'Dell', model: 'X' }]), age, state, state === 'pending' ? null : who.id]);
    return { ...who, handover: h.id, asset };
  };

  await t.test('RV1: the dashboard shows the latest receipts of the caller\'s own departments', async () => {
    await holder('IT', 'Panel Yakin', { age: '2 days' });
    for (let i = 0; i < 6; i += 1) await holder('Finans', `Panel Uzak ${i}`);
    const stats = (who) => call(who, 'GET', '/api/dashboard/stats');
    // Together, because the raw queries are shared between concurrent requests.
    const [scoped, open, again] = await Promise.all([stats(receiptsOfIt), stats(everyone), stats(peopleOfIt)]);
    const names = (res) => res.body.data.recentHandovers.map((r) => r.employee);
    assert.equal(scoped.status, 200, 'setup: the dashboard opens');
    assert.deepEqual({ receiptsOfIt: names(scoped), peopleOfIt: names(again) }, { receiptsOfIt: ['Panel Yakin'], peopleOfIt: ['Panel Yakin'] });
    assert.equal(names(open).length, 5);
    assert.equal(names(open).every((n) => n.startsWith('Panel Uzak')), true, 'unscoped staff keep the five newest');
    assert.deepEqual(names(await stats(await as(['dashboard', 'read'], ['employee', 'read']))), [], 'no handover grant, no receipts');
  });

  await t.test('RV2: the evidence PDF follows the receipt scope', async () => {
    const far = await holder('Finans', 'Kanit Uzak', { state: 'acked' });
    const near = await holder('IT', 'Kanit Yakin', { state: 'acked' });
    const get = async (who, h, tail = '/evidence') => (await call(who, 'GET', `/api/handovers/${h.handover}${tail}`)).status;
    assert.equal(await get(everyone, far), 200, 'setup: the evidence exists');
    assert.equal(await get(receiptsOfIt, far, ''), 403, 'setup: the receipt itself is refused');
    assert.deepEqual({ far: await get(receiptsOfIt, far), near: await get(receiptsOfIt, near), nearByPeople: await get(peopleOfIt, near) },
      { far: 403, near: 200, nearByPeople: 200 });
  });

  await t.test('RV4: the confirmation screen follows the receipt scope', async () => {
    const farOpen = await holder('Finans', 'Teyit Uzak');
    const farDispute = await holder('Finans', 'Itiraz Uzak', { state: 'disputed' });
    const nearOpen = await holder('IT', 'Teyit Yakin');
    await holder('IT', 'Itiraz Yakin', { state: 'disputed' });
    const plan = async (department) => {
      const r = await call(everyone, 'POST', '/api/handovers/verification', { months: 0, departments: [department] });
      assert.equal(r.status, 200, `setup: check started (${JSON.stringify(r.body)})`);
    };
    await plan('Finans');
    await plan('IT');
    const round = async (d) => (await query(
      'SELECT r.id, p.id AS plan FROM verification_rounds r JOIN verification_plans p ON p.id=r.plan_id WHERE p.department=$1', [d])).rows[0];
    const far = await round('Finans');
    const near = await round('IT');

    const all = await call(everyone, 'GET', '/api/handovers/verification');
    for (const n of ['Teyit Uzak', 'Itiraz Uzak']) assert.equal(has(all, n), true, `setup: ${n} is listed for unscoped staff`);

    for (const who of [receiptsOfIt, peopleOfIt]) {
      const list = await call(who, 'GET', '/api/handovers/verification');
      assert.equal(list.status, 200);
      for (const n of ['Teyit Uzak', 'Itiraz Uzak']) assert.equal(has(list, n), false, n);
      for (const n of ['Teyit Yakin', 'Itiraz Yakin']) assert.equal(has(list, n), true, n);
      assert.deepEqual(list.body.data.rounds.map((r) => r.department), ['IT']);
      assert.equal(has(await call(who, 'GET', `/api/handovers/verification/${far.id}`), 'Teyit Uzak'), false);
      assert.equal(has(await call(who, 'GET', `/api/handovers/verification/${near.id}`), 'Teyit Yakin'), true);
    }
    const who = receiptsOfIt;
    const got = {
      remind: (await call(who, 'POST', `/api/handovers/verification/${farOpen.handover}/remind`, {})).status,
      decide: (await call(who, 'POST', `/api/handovers/verification/${farDispute.handover}/decision`, { action: 'resend', note: 'x', version: 0 })).status,
      start: (await call(who, 'POST', '/api/handovers/verification', { months: 0, departments: ['Finans'] })).status,
      startAll: (await call(who, 'POST', '/api/handovers/verification', { months: 0 })).status,
      channel: (await call(who, 'PUT', `/api/handovers/verification/${far.plan}`, { channel: 'app' })).status,
      stop: (await call(who, 'DELETE', `/api/handovers/verification/${far.plan}`)).status,
      remindOwn: (await call(who, 'POST', `/api/handovers/verification/${nearOpen.handover}/remind`, {})).status,
    };
    assert.deepEqual(got, { remind: 409, decide: 409, start: 403, startAll: 403, channel: 404, stop: 404, remindOwn: 200 });
  });

  await t.test('onboarding names follow the employee scope, on the dashboard and in the module', async () => {
    const hire = async (department, fullName) => {
      const e = await db.makeEmployee({ department, fullName });
      const { rows: [o] } = await query("INSERT INTO employee_onboardings (employee_id, start_date) VALUES ($1, CURRENT_DATE) RETURNING id", [e.id]);
      return { id: o.id, employee: e.id };
    };
    const far = await hire('Finans', 'Yeni Uzak');
    const near = await hire('IT', 'Yeni Yakin');
    const [scoped, open, light] = await Promise.all(
      [peopleOfIt, everyone, await as(['dashboard', 'read'])].map((who) => call(who, 'GET', '/api/dashboard/stats')));
    const seen = (res) => ['Yeni Uzak', 'Yeni Yakin'].map((n) => has(res, n));
    assert.deepEqual({ scoped: seen(scoped), open: seen(open), light: seen(light) },
      { scoped: [false, true], open: [true, true], light: [false, false] });
    assert.equal(light.body.data.alerts.onboardingDueCount, 2, 'the summary count stays');

    assert.deepEqual(seen(await call(peopleOfIt, 'GET', '/api/onboardings')), [false, true]);
    assert.deepEqual(seen(await call(everyone, 'GET', '/api/onboardings')), [true, true]);
    assert.deepEqual(seen(await call(peopleOfIt, 'GET', `/api/onboardings?employeeId=${far.employee}`)), [false, false]);
    assert.equal((await call(peopleOfIt, 'GET', `/api/onboardings/${far.id}`)).status, 403);
    assert.equal((await call(peopleOfIt, 'GET', `/api/onboardings/${far.id}/email-recipients`)).status, 403);
    assert.equal((await call(peopleOfIt, 'POST', `/api/onboardings/${far.id}/cancel`)).status, 403);
    assert.equal((await call(peopleOfIt, 'GET', `/api/onboardings/${near.id}`)).status, 200);
    assert.equal((await call(everyone, 'GET', `/api/onboardings/${far.id}`)).status, 200);
  });

  await t.test('the dashboard names a device holder only to callers who may read devices', async () => {
    const far = await holder('Finans', 'Cihaz Sahibi', { age: '9 days' });
    await query("UPDATE assets SET purchase_date=now()-interval '20 years', lifecycle_months=12 WHERE id=$1", [far.asset.id]);
    const eol = async (who) => (await call(who, 'GET', '/api/dashboard/stats')).body.data.alerts.eolOverdue
      .find((a) => a.id === far.asset.id)?.currentEmployee?.fullName;
    assert.equal(await eol(everyone), 'Cihaz Sahibi');
    assert.equal(await eol(await as(['dashboard', 'read'])), undefined);
  });

  await t.test('RV3: a role change by the Entra sync keeps a restricting group', async (s) => {
    const graph = require('../../src/utils/entraGraph');
    const { SYSTEM_GROUPS } = require('../../src/providers/postgres/permissionService');
    const owner = await login('Owner');
    const [helpdesk, viewer] = [randomUUID(), randomUUID()];
    const person = (n) => ({ id: randomUUID(), userType: 'Member', accountEnabled: true, mail: `${n}@example.org`, displayName: n });
    const [kept, dropped] = [person('kept'), person('dropped')];
    let groups = new Map([[kept.id, 'Viewer'], [dropped.id, 'Helpdesk']]);
    s.mock.method(graph, 'load', async () => ({ rows: [kept, dropped], cursor: 'c', full: true, groups }));
    s.mock.method(graph, 'managers', async () => new Map());
    const saved = await call(owner, 'PUT', '/api/integrations/entra', {
      tenant: randomUUID(), clientId: randomUUID(), enabled: true, login: false, portal: true, photos: false, clientSecret: 'not-a-live-secret',
      redirectUri: 'https://lab.example.org/api/auth/sso/callback',
      rules: [{ id: helpdesk, role: 'Helpdesk' }, { id: viewer, role: 'Viewer' }],
    });
    assert.equal(saved.status, 200, `setup: saved (${JSON.stringify(saved.body)})`);
    const sync = async () => {
      const r = await call(owner, 'POST', '/api/integrations/entra/sync', {});
      assert.equal(r.status, 200, `setup: synced (${JSON.stringify(r.body)})`);
      return r.body.data;
    };
    await sync();
    const custom = await group([['dashboard', 'read']]);
    const place = (p, g) => query('UPDATE users SET permission_group_id=$2 WHERE email=$1', [p.mail, g]);
    await place(kept, custom);
    await place(dropped, SYSTEM_GROUPS.HELPDESK);

    groups = new Map([[kept.id, 'Helpdesk'], [dropped.id, 'Viewer']]);
    assert.equal((await sync()).roles, 2, 'setup: both roles changed');
    const after = async (p) => (await query('SELECT role, permission_group_id AS g, sessions_revoked_at IS NOT NULL AS revoked FROM users WHERE email=$1', [p.mail])).rows[0];
    assert.deepEqual({ kept: await after(kept), dropped: await after(dropped) }, {
      kept: { role: 'Helpdesk', g: custom, revoked: true }, dropped: { role: 'Viewer', g: null, revoked: true },
    });
  });
});
