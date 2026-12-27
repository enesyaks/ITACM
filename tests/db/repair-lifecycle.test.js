/**
 * Card 004: what must still work around the repair, offboarding and sync rules.
 * The rules themselves are in scan001-inventory and qa001-rules; these cover the
 * paths the fix opened or could have broken. Every case ends on the invariant
 * device count = devices held, including the ones away in repair.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('repair, offboarding and sync together', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const http = await require('./helpers/http').startApp();
  t.after(() => http.close().then(() => db.teardown()));
  const { call, login, query } = http;
  const assets = require('../../src/providers/postgres/assetService');
  const repairs = require('../../src/providers/postgres/maintenanceService');
  const handover = require('../../src/providers/postgres/handoverService');
  const offboard = require('../../src/providers/postgres/offboardService');
  const sync = require('../../src/providers/postgres/syncService');
  const settings = require('../../src/providers/postgres/settingsService');
  const actor = db.IT_USER;

  const row = async (id) => (await query(
    'SELECT status, current_employee_id AS holder FROM assets WHERE id=$1', [id])).rows[0];
  const logRow = async (id) => (await query(
    'SELECT return_date IS NOT NULL AS closed, cost::float AS cost, resolution_note AS note FROM maintenance_logs WHERE id=$1', [id])).rows[0];
  const inRepair = async (person) => {
    const asset = await db.makeAsset();
    if (person) await handover.executeHandover({ employeeId: person.id, items: [{ assetId: asset.id }] }, actor);
    const log = await repairs.sendToRepair({ assetId: asset.id, serviceCompany: 'Servis', issueDescription: 'Ekran' }, actor);
    return { asset, log };
  };
  t.afterEach(async () => {
    const { rows } = await query(`SELECT e.full_name, e.active_asset_count AS counted, count(a.id)::int AS held
      FROM employees e LEFT JOIN assets a ON a.current_employee_id=e.id AND a.status IN ('Assigned','In Repair')
      GROUP BY e.id HAVING e.active_asset_count <> count(a.id)`);
    assert.deepEqual(rows, [], 'device count matches devices held');
  });

  await t.test('offboarding returns a device in repair; closing the repair stocks it', async () => {
    const person = await db.makeEmployee();
    const { asset, log } = await inRepair(person);
    await offboard.executeOffboard(person.id, { assets: [{ assetId: asset.id, action: 'return' }] }, actor);
    assert.deepEqual(await row(asset.id), { status: 'In Repair', holder: null });
    assert.equal((await repairs.closeRepair(log.id, {}, actor)).status, 'In Stock');
  });

  await t.test('offboarding transfers a device in repair; closing hands it to the new holder', async () => {
    const [person, next] = [await db.makeEmployee(), await db.makeEmployee()];
    const { asset, log } = await inRepair(person);
    await offboard.executeOffboard(person.id,
      { assets: [{ assetId: asset.id, action: 'reassign', toEmployeeId: next.id }] }, actor);
    assert.deepEqual(await row(asset.id), { status: 'In Repair', holder: next.id });
    await repairs.closeRepair(log.id, {}, actor);
    assert.deepEqual(await row(asset.id), { status: 'Assigned', holder: next.id });
  });

  await t.test('offboarding cannot scrap a device that is in repair', async () => {
    const person = await db.makeEmployee();
    const { asset } = await inRepair(person);
    await assert.rejects(offboard.executeOffboard(person.id,
      { assets: [{ assetId: asset.id, action: 'scrap' }] }, actor), { status: 409 });
    assert.deepEqual(await row(asset.id), { status: 'In Repair', holder: person.id });
  });

  await t.test('a device already held by a leaver goes to stock when its repair closes', async () => {
    const person = await db.makeEmployee();
    const { asset, log } = await inRepair(person);
    await query("UPDATE employees SET status='Inactive' WHERE id=$1", [person.id]); // left before this rule existed
    await repairs.closeRepair(log.id, {}, actor);
    assert.deepEqual(await row(asset.id), { status: 'In Stock', holder: null });
  });

  await t.test('a device in repair without a repair record can still be corrected', async () => {
    const asset = await db.makeAsset({ status: 'In Repair' });
    await assets.updateAsset(asset.id, { status: 'In Stock' }, actor);
    assert.equal((await row(asset.id)).status, 'In Stock');
  });

  await t.test('other fields of a device in repair stay editable', async () => {
    const { asset } = await inRepair(await db.makeEmployee());
    await assets.updateAsset(asset.id, { status: 'In Repair', location: 'Servis' }, actor);
    assert.equal((await row(asset.id)).status, 'In Repair');
  });

  const boss = await login('Portal');
  const desk = await login('Helpdesk', { managerId: boss.emp.id });
  const policy = (enabled) => settings.saveSettings({ approvals: { enabled, policy: { asset_scrap: ['manager'] } } });
  const closeAsScrap = (log, body = {}) => call(desk, 'PUT', `/api/maintenance/${log.id}/close`, { scrap: true, ...body });

  await t.test('approving a repair scrap closes the repair with its cost and note', async () => {
    await policy(true);
    const { asset, log } = await inRepair(await db.makeEmployee());
    const sent = await closeAsScrap(log, { cost: 75.5, resolutionNote: 'Anakart yandı' });
    assert.equal(sent.status, 202);
    assert.equal(sent.body.data.pendingApproval, true);
    assert.equal((await logRow(log.id)).closed, false);
    assert.equal((await closeAsScrap(log)).status, 409, 'a second request is refused');

    const decided = await call(boss, 'POST', `/api/me/approvals/${sent.body.data.request.id}/decide`, { decision: 'approved' });
    assert.equal(decided.status, 200, JSON.stringify(decided.body));
    assert.deepEqual(await row(asset.id), { status: 'Scrap', holder: null });
    assert.deepEqual(await logRow(log.id), { closed: true, cost: 75.5, note: 'Anakart yandı' });
  });

  await t.test('an approval for a repair that has since closed changes nothing', async () => {
    const { asset, log } = await inRepair();
    const sent = await closeAsScrap(log);
    // Not possible through the app any more; the request must still be harmless.
    await query('UPDATE maintenance_logs SET return_date=now() WHERE id=$1', [log.id]);
    await query("UPDATE assets SET status='In Stock' WHERE id=$1", [asset.id]);
    await repairs.sendToRepair({ assetId: asset.id, serviceCompany: 'Servis', issueDescription: 'Tekrar' }, actor);
    const decided = await call(boss, 'POST', `/api/me/approvals/${sent.body.data.request.id}/decide`, { decision: 'approved' });
    assert.equal(decided.status, 409);
    assert.equal((await row(asset.id)).status, 'In Repair');
  });

  await t.test('a repair cannot be closed while its scrap approval is pending', async () => {
    const person = await db.makeEmployee();
    const { asset, log } = await inRepair(person);
    const sent = await closeAsScrap(log);
    assert.equal(sent.status, 202);
    const close = () => call(desk, 'PUT', `/api/maintenance/${log.id}/close`, { scrap: false });
    assert.equal((await close()).status, 409);
    await policy(false); // switching the policy off does not settle an open request
    assert.equal((await closeAsScrap(log)).status, 409);
    await policy(true);
    assert.deepEqual(await row(asset.id), { status: 'In Repair', holder: person.id });

    const decided = await call(boss, 'POST', `/api/me/approvals/${sent.body.data.request.id}/decide`, { decision: 'rejected', note: 'Onarılabilir' });
    assert.equal(decided.status, 200, JSON.stringify(decided.body));
    assert.equal((await close()).status, 200);
    assert.deepEqual(await row(asset.id), { status: 'Assigned', holder: person.id });
  });

  await t.test('a scrap request opened before the repair does not block closing it', async () => {
    const asset = await db.makeAsset();
    assert.equal((await call(desk, 'PUT', `/api/assets/${asset.id}`, { status: 'Scrap' })).status, 202);
    const log = await repairs.sendToRepair({ assetId: asset.id, serviceCompany: 'Servis', issueDescription: 'Ekran' }, actor);
    assert.equal((await repairs.closeRepair(log.id, {}, actor)).status, 'In Stock');
  });

  await t.test('filing a scrap and closing the repair at once: exactly one wins', async () => {
    for (let i = 0; i < 8; i += 1) {
      const { asset, log } = await inRepair();
      const [scrap, close] = await Promise.all([
        closeAsScrap(log), call(desk, 'PUT', `/api/maintenance/${log.id}/close`, {}),
      ]);
      const pending = (await query(
        "SELECT 1 FROM approval_requests WHERE resource_ref=$1 AND status='pending'", [asset.id])).rowCount;
      const { closed } = await logRow(log.id);
      assert.equal(pending + Number(closed), 1, `scrap ${scrap.status}, close ${close.status}`);
    }
  });

  await t.test('two scrap reports at once open one request', async () => {
    const { asset, log } = await inRepair();
    const answers = await Promise.all([closeAsScrap(log), closeAsScrap(log)]);
    assert.deepEqual(answers.map((a) => a.status).sort(), [202, 409]);
    assert.equal((await query('SELECT 1 FROM approval_requests WHERE resource_ref=$1', [asset.id])).rowCount, 1);
  });

  await t.test('sync cannot scrap around the approval policy', async () => {
    const asset = await db.makeAsset();
    const feed = [{ assetTag: asset.asset_tag, status: 'Scrap', location: 'Depo 2' }];
    const held = await sync.syncAssets(feed, actor);
    assert.deepEqual([held.updated, held.errors], [1, []]);
    assert.deepEqual(held.statusKept, [{ index: 0, assetTag: asset.asset_tag, status: 'In Stock' }]);
    const { rows: [now] } = await query('SELECT status, location FROM assets WHERE id=$1', [asset.id]);
    assert.deepEqual(now, { status: 'In Stock', location: 'Depo 2' });

    await policy(false);
    const applied = await sync.syncAssets(feed, actor);
    assert.deepEqual([applied.statusKept, (await row(asset.id)).status], [[], 'Scrap']);
    await policy(true);
  });

  await t.test('sync cannot sell around the approval policy', async () => {
    const only = (type) => settings.saveSettings({ approvals: { enabled: true, policy: { [type]: ['manager'] } } });
    const asset = await db.makeAsset();
    const feed = [{ assetTag: asset.asset_tag, status: 'Sold', location: 'Depo 3' }];
    await only('asset_sale');
    const held = await sync.syncAssets(feed, actor);
    assert.deepEqual([held.updated, held.errors], [1, []]);
    assert.deepEqual(held.statusKept, [{ index: 0, assetTag: asset.asset_tag, status: 'In Stock' }]);
    const { rows: [now] } = await query('SELECT status, location FROM assets WHERE id=$1', [asset.id]);
    assert.deepEqual(now, { status: 'In Stock', location: 'Depo 3' });

    // Each status answers to its own policy.
    const other = await db.makeAsset();
    await sync.syncAssets([{ assetTag: other.asset_tag, status: 'Scrap' }], actor);
    assert.equal((await row(other.id)).status, 'Scrap');
    await only('asset_scrap');
    const applied = await sync.syncAssets(feed, actor);
    assert.deepEqual([applied.statusKept, applied.errors, (await row(asset.id)).status], [[], [], 'Sold']);
  });

  await t.test('a device sync adds for the first time may already be scrapped or sold', async () => {
    await settings.saveSettings({ approvals: { enabled: true, policy: { asset_sale: ['manager'], asset_scrap: ['manager'] } } });
    const result = await sync.syncAssets(['Scrap', 'Sold'].map((status) => (
      { assetTag: `FIRST-${status}`, serialNumber: `FIRST-SN-${status}`, status })), actor);
    assert.deepEqual([result.created, result.statusKept, result.errors], [2, [], []]);
    const { rows } = await query("SELECT status FROM assets WHERE asset_tag LIKE 'FIRST-%' ORDER BY status");
    assert.deepEqual(rows.map((r) => r.status), ['Scrap', 'Sold']);
    await policy(true);
  });

  await t.test('the device screen cannot open a scrap request for a device in repair', async () => {
    const { asset } = await inRepair();
    assert.equal((await call(desk, 'PUT', `/api/assets/${asset.id}`, { status: 'Scrap' })).status, 409);
    assert.equal((await query('SELECT 1 FROM approval_requests WHERE resource_ref=$1', [asset.id])).rowCount, 0);
  });

  await t.test('a bad cost is refused before an approval is opened', async () => {
    const { asset, log } = await inRepair();
    assert.equal((await closeAsScrap(log, { cost: -5 })).status, 400);
    assert.equal((await closeAsScrap({ id: 'nope' })).status, 404);
    assert.equal((await query('SELECT 1 FROM approval_requests WHERE resource_ref=$1', [asset.id])).rowCount, 0);
  });

  await t.test('without the policy a repair still closes as scrap at once', async () => {
    await policy(false);
    const { asset, log } = await inRepair(await db.makeEmployee());
    assert.equal((await closeAsScrap(log)).status, 200);
    assert.deepEqual(await row(asset.id), { status: 'Scrap', holder: null });
  });

  await t.test('sync keeps unsent fields, and an explicit status moves only free devices', async () => {
    const asset = await db.makeAsset();
    await query(`UPDATE assets SET location='Depo', category='Desktop', specs='{"cpu":"i7","ram":"32 GB"}' WHERE id=$1`, [asset.id]);
    const person = await db.makeEmployee();
    const { asset: away } = await inRepair(person);
    const result = await sync.syncAssets([
      { assetTag: asset.asset_tag, hostname: 'PC-9' },
      { assetTag: asset.asset_tag },
      { assetTag: away.asset_tag, status: 'In Stock' },
      { assetTag: 'NEW-1', serialNumber: 'NEW-SN-1' },
    ], actor);
    assert.deepEqual([result.updated, result.created, result.errors], [3, 1, []]);
    const { rows: [kept] } = await query('SELECT brand, category, location, specs FROM assets WHERE id=$1', [asset.id]);
    assert.deepEqual([kept.brand, kept.category, kept.location], ['Dell', 'Desktop', 'Depo']);
    assert.deepEqual([kept.specs.cpu, kept.specs.ram, kept.specs.hostname], ['i7', '32 GB', 'PC-9']);
    assert.deepEqual(await row(away.id), { status: 'In Repair', holder: person.id });
    const { rows: [fresh] } = await query("SELECT brand, category, status FROM assets WHERE asset_tag='NEW-1'");
    assert.deepEqual(fresh, { brand: 'Unknown', category: 'Laptop', status: 'In Stock' });
  });
});
