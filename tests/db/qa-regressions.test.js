const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('Inventory safeguards', db.skipReason ? { skip: db.skipReason } : {}, async t => {
  process.env.API_RATE_LIMIT = '2';
  process.env.RATE_LIMIT_TRUSTED_CIDRS = '';
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const repairs = require('../../src/providers/postgres/maintenanceService');
  const stock = require('../../src/providers/postgres/consumableService');
  const licenses = require('../../src/providers/postgres/licenseService');
  const assets = require('../../src/providers/postgres/assetService');
  const actor = db.IT_USER;
  const repair = (assetId, cost) => repairs.sendToRepair({
    assetId, serviceCompany: 'Test', issueDescription: 'Screen', cost,
  }, actor);

  await t.test('API rate limits return JSON with a retry interval', async () => {
    const server = require('../../src/app').createApp().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    try {
      const url = 'http://127.0.0.1:' + server.address().port + '/api/config';
      for (let i = 0; i < 2; i++) assert.equal((await fetch(url)).status, 200);
      const response = await fetch(url);
      assert.equal(response.status, 429);
      assert.ok(Number(response.headers.get('retry-after')) > 0);
      assert.equal((await response.json()).success, false);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  await t.test('Unavailable assets never enter repair or acquire a history entry', async () => {
    for (const status of ['Sold', 'Reserved', 'Scrap', 'In Repair']) {
      const { id } = await db.makeAsset({ status });
      await assert.rejects(repair(id), { status: 409 });
      const result = await query(
        'SELECT status FROM assets WHERE id=$1 AND NOT EXISTS (SELECT FROM maintenance_logs WHERE asset_id=$1) AND NOT EXISTS (SELECT FROM asset_history WHERE asset_id=$1)', [id]);
      assert.equal(result.rows[0]?.status, status);
    }
  });

  await t.test('A legacy repair cannot silently return unavailable equipment to stock', async () => {
    const asset = await db.makeAsset();
    const { id } = await repair(asset.id);
    for (const previous of ['Sold', 'Reserved', null]) {
      await query('UPDATE maintenance_logs SET previous_status=$1 WHERE id=$2', [previous, id]);
      await assert.rejects(repairs.closeRepair(id, {}, actor), { status: 409 });
      assert.equal((await repairs.getLog(id)).returnDate, null);
      assert.equal((await query('SELECT status FROM assets WHERE id=$1', [asset.id])).rows[0].status, 'In Repair');
    }
  });

  await t.test('Cost validation is atomic at intake and close, including zero cost', async () => {
    const { id } = await db.makeAsset();
    for (const cost of [-500, 'bad', 1e10]) await assert.rejects(repair(id, cost), { status: 400 });
    const log = await repair(id, 12.5);
    await assert.rejects(repairs.closeRepair(log.id, { cost: '-500' }, actor), { status: 400 });
    assert.equal(Number((await repairs.getLog(log.id)).cost), 12.5);
    assert.equal((await repairs.closeRepair(log.id, { cost: 0 }, actor)).status, 'In Stock');
    assert.equal(Number((await repairs.getLog(log.id)).cost), 0);
  });

  await t.test('Assigned equipment returns to its holder after a legitimate repair', async () => {
    const employee = await db.makeEmployee();
    const asset = await db.makeAsset();
    const handover = require('../../src/providers/postgres/handoverService');
    await handover.executeHandover({ employeeId: employee.id, items: [{ assetId: asset.id }] }, actor);
    const log = await repair(asset.id);
    assert.equal((await repairs.closeRepair(log.id, {}, actor)).status, 'Assigned');
    assert.equal((await query('SELECT current_employee_id FROM assets WHERE id=$1', [asset.id])).rows[0].current_employee_id, employee.id);
  });

  await t.test('Stock creation and edits enforce the same constraints and low-stock flag', async () => {
    const c = await stock.createConsumable({ itemName: '  QA  ', totalStock: 0, minimumStockAlertLevel: 0 });
    assert.equal(c.itemName, 'QA');
    for (const fields of [{ itemName: '   ' }, { totalStock: -1 }, { totalStock: 1.5 },
      { totalStock: 2147483648 }, { minimumStockAlertLevel: -1 }, { minimumStockAlertLevel: 'bad' }]) {
      await assert.rejects(stock.createConsumable({ itemName: 'QA', ...fields }), { status: 400 });
      await assert.rejects(stock.updateConsumable(c.id, fields), { status: 400 });
    }
    assert.equal((await stock.listConsumables()).find(x => x.id === c.id).lowStock, false);
    assert.equal((await stock.updateConsumable(c.id, { minimumStockAlertLevel: 2, totalStock: 2 })).lowStock, true);
    assert.equal((await stock.adjustStock(c.id, 1)).lowStock, false);
  });

  await t.test('Expiry blocks new claims but preserves existing links, removal and renewal', async () => {
    const { id } = await db.makeLicense({ totalSeats: 5 });
    const asset = await db.makeAsset();
    const person = await db.makeEmployee();
    const other = await db.makeEmployee();
    await query("UPDATE licenses SET expiration_date=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' WHERE id=$1", [id]);
    const assignment = await licenses.assignLicense(id, person.id, actor);
    await assets.updateAsset(asset.id, { licenseIds: [id] }, actor);
    await query("UPDATE licenses SET expiration_date=now()-interval '2 days' WHERE id=$1", [id]);
    assert.equal((await licenses.getLicense(id)).lifecycle, 'expired');
    await assert.rejects(licenses.assignLicense(id, other.id, actor), { status: 409 });
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [other.id, person.id]);
    await require('../../src/providers/postgres/settingsService').saveSettings({
      approvals: { enabled: true, policy: { license_assign: ['manager'] } },
    });
    const approvals = require('../../src/providers/postgres/approvalService');
    const request = () => approvals.createRequest({
      type: 'license_assign', requesterEmployeeId: other.id, payload: { licenseId: id, employeeId: other.id },
    });
    await assert.rejects(request(), { status: 409, details: { code: 'license_expired' } });
    await assert.rejects(licenses.adjustSeats(id, 1), { status: 409 });
    await assert.rejects(licenses.assertCanLinkAsset(null, id), { status: 409 });
    await assets.updateAsset(asset.id, { licenseIds: [id], model: 'Updated' }, actor);
    assert.equal((await licenses.getLicense(id)).linkedAssets, 1);
    await assets.updateAsset(asset.id, { licenseIds: [] }, actor);
    await licenses.revokeAssignment(assignment.id, actor);
    await licenses.renewLicense(id, { expirationDate: '2099-12-31' }, actor);
    const pending = await request();
    assert.equal(pending.required, true);
    await assert.rejects(licenses.assignLicense(id, other.id, actor),
      { status: 409, details: { code: 'license_approval_pending' } });
    await approvals.cancel(pending.request.id);
    await licenses.assignLicense(id, other.id, actor);
    assert.equal((await licenses.getLicense(id)).usedSeats, 1);
  });
});
