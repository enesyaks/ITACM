const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('onboarding is atomic from HR acceptance through delivery', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const hr = require('../../src/providers/postgres/hrRequestService');
  const onboarding = require('../../src/providers/postgres/onboardingService');
  const one = async (sql, params) => (await query(sql, params)).rows[0];
  const owner = await one('SELECT id, username, email FROM users LIMIT 1');
  const user = { ...owner, uid: owner.id, role: 'Owner' };
  const req = await hr.createOnboardRequest({
    personalEmail: 'private@example.org', fullName: 'Test Employee', email: 'hire@test.local', eventDate: '2026-12-15',
    items: [{ category: 'Laptop', qty: 1 }],
  }, user);
  const accept = () => hr.acknowledgeRequest(req.id, user, {});
  const readRequest = () => one('SELECT * FROM hr_requests WHERE id = $1', [req.id]);
  // Fail the very last write in each transaction on this scratch database only.
  await query(`CREATE FUNCTION reject_link() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'test forced rollback'; END $$`);
  async function failWrite(column, fn) {
    await query(`CREATE TRIGGER reject_write BEFORE UPDATE OF ${column} ON hr_requests
                  FOR EACH ROW EXECUTE FUNCTION reject_link()`);
    try { await assert.rejects(fn, /test forced rollback/); }
    finally { await query('DROP TRIGGER reject_write ON hr_requests'); }
  }

  await t.test('failed HR link leaves the request pending and no orphan employee or plan', async () => {
    await failWrite('onboarding_id', accept);
    assert.equal((await readRequest()).status, 'pending');
    assert.equal(await one('SELECT id FROM employees WHERE email=$1', [req.email]), undefined);
    assert.equal(await one('SELECT id FROM employee_onboardings'), undefined);
  });
  await accept();
  const id = (await readRequest()).onboarding_id;
  const asset = await db.makeAsset();
  const line = await db.makeLine();
  const plan = await onboarding.addItems(id, {
    assets: [{ assetId: asset.id, conditionNote: 'new' }], lines: [{ lineId: line.id }],
  }, user);
  const complete = () => onboarding.completeOnboarding(id, {}, user);
  const readLine = () => one('SELECT * FROM mobile_lines WHERE id=$1', [line.id]);
  const readEmployee = () => one('SELECT * FROM employees WHERE id=$1', [plan.employeeId]);
  await t.test('failed fulfillment rolls back receipt, assignments, history and counters', async () => {
    await failWrite('fulfilled_handover_id', complete);
    assert.equal((await onboarding.getOnboarding(id)).status, 'scheduled');
    assert.equal((await readRequest()).fulfilled_at, null);
    assert.equal((await one('SELECT status FROM assets WHERE id=$1', [asset.id])).status, 'Reserved');
    assert.equal((await readEmployee()).active_asset_count, 0);
    assert.equal((await readLine()).reserved_for_employee_id, plan.employeeId);
    assert.equal((await readLine()).current_employee_id, null);
    assert.equal(await one('SELECT id FROM handovers'), undefined);
    assert.equal((await one('SELECT count(*)::int AS n FROM asset_history WHERE asset_id=$1', [asset.id])).n, 1);
  });
  await t.test('two completions produce exactly one receipt with both items', async () => {
    const { ok, failed } = await db.race([complete, complete]);
    assert.equal(ok.length, 1);
    assert.equal(failed[0].status, 409);
    const { handover, onboarding: done } = ok[0];
    assert.equal(done.status, 'completed');
    assert.equal(done.handoverId, handover.handoverId);
    assert.equal(handover.itemCount, 2);
    assert.equal((await readRequest()).fulfilled_handover_id, handover.handoverId);
    assert.equal((await readLine()).current_employee_id, plan.employeeId);
    assert.equal((await readLine()).reserved_for_employee_id, null);
    assert.equal((await readEmployee()).active_asset_count, 1);
    assert.equal((await one('SELECT count(*)::int AS n FROM handovers')).n, 1);
  });
  await t.test('a manually scheduled plan needs no HR request', async () => {
    const employee = await db.makeEmployee();
    const laptop = await db.makeAsset();
    const manual = await onboarding.createOnboarding({
      employeeId: employee.id, startDate: '2026-12-15', assets: [{ assetId: laptop.id }],
    }, user);
    const result = await onboarding.completeOnboarding(manual.id, {}, user);
    assert.equal(result.onboarding.status, 'completed');
    assert.equal(result.onboarding.hrRequest, null);
  });
});
