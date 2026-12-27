/**
 * Card 001, findings AN1, AN2, AN3, AN6.
 *
 * Each case states the correct rule, so it fails until the finding is fixed.
 * Preconditions are asserted separately ("setup:") so a broken fixture is never
 * mistaken for the finding.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('scan 001: inventory rules', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());

  const { query } = require('../../src/providers/postgres/pool');
  const assets = require('../../src/providers/postgres/assetService');
  const repairs = require('../../src/providers/postgres/maintenanceService');
  const handover = require('../../src/providers/postgres/handoverService');
  const offboard = require('../../src/providers/postgres/offboardService');
  const sync = require('../../src/providers/postgres/syncService');
  const actor = db.IT_USER;

  const assetRow = async (id) => (await query(
    `SELECT status, current_employee_id AS holder, brand, model FROM assets WHERE id=$1`, [id])).rows[0];
  const slots = async (id) => (await query(
    'SELECT active_asset_count AS n FROM employees WHERE id=$1', [id])).rows[0].n;
  const openRepairs = async (id) => (await query(
    'SELECT count(*)::int AS n FROM maintenance_logs WHERE asset_id=$1 AND return_date IS NULL', [id])).rows[0].n;

  /** A device handed over to a person; optionally as a loan, optionally sent to repair. */
  async function held({ loanDue, repair = false } = {}) {
    const person = await db.makeEmployee();
    const asset = await db.makeAsset();
    await handover.executeHandover({ employeeId: person.id, items: [{ assetId: asset.id }], loanDue }, actor);
    const log = repair ? await repairs.sendToRepair(
      { assetId: asset.id, serviceCompany: 'Servis', issueDescription: 'Ekran' }, actor) : null;
    assert.deepEqual(
      { ...(await assetRow(asset.id)), slots: await slots(person.id) },
      { status: repair ? 'In Repair' : 'Assigned', holder: person.id, brand: 'Dell', model: 'Latitude 5400', slots: 1 },
      'setup: device is held');
    return { person, asset, log };
  }
  const syncOne = async (item) => {
    const r = await sync.syncAssets([item], actor);
    assert.deepEqual([r.updated, r.errors], [1, []], 'setup: the sync row was applied as an update');
  };

  /* ------------------------------ AN1 ------------------------------ */

  await t.test('AN1a: sync without status leaves an assigned device with its holder', async () => {
    const { person, asset } = await held();
    await syncOne({ assetTag: asset.asset_tag, brand: 'Dell', model: 'Latitude 5400', hostname: 'PC-1' });
    const { status, holder } = await assetRow(asset.id);
    assert.deepEqual({ status, holder, slots: await slots(person.id) },
      { status: 'Assigned', holder: person.id, slots: 1 });
  });

  await t.test('AN1b: sync without status does not close a loan', async () => {
    const due = new Date(Date.now() + 7 * 86400e3).toISOString().slice(0, 10);
    const { asset } = await held({ loanDue: due });
    const open = async () => (await query(
      'SELECT count(*)::int AS n FROM asset_loans WHERE asset_id=$1 AND returned IS NULL', [asset.id])).rows[0].n;
    assert.equal(await open(), 1, 'setup: loan is open');
    await syncOne({ assetTag: asset.asset_tag, brand: 'Dell', model: 'Latitude 5400' });
    assert.equal(await open(), 1);
  });

  await t.test('AN1c: sync without status leaves a device under repair in repair', async () => {
    const { asset } = await held({ repair: true });
    await syncOne({ assetTag: asset.asset_tag, brand: 'Dell', model: 'Latitude 5400' });
    assert.equal((await assetRow(asset.id)).status, 'In Repair');
  });

  await t.test('AN1d: sync without brand and model keeps the stored ones', async () => {
    const asset = await db.makeAsset();
    await syncOne({ assetTag: asset.asset_tag, hostname: 'PC-2' });
    const { brand, model } = await assetRow(asset.id);
    assert.deepEqual({ brand, model }, { brand: 'Dell', model: 'Latitude 5400' });
  });

  /* ------------------------------ AN2 ------------------------------ */

  for (const status of ['Scrap', 'In Stock']) {
    await t.test(`AN2: a device under repair cannot be set to ${status} outside repair closing`, async () => {
      const { person, asset, log } = await held({ repair: true });
      const error = await assets.updateAsset(asset.id, { status }, actor).then(() => null, (e) => e);
      const after = await assetRow(asset.id);
      const close = await repairs.closeRepair(log.id, {}, actor).then(() => 'closed', (e) => e.status);
      assert.deepEqual(
        { rejected: error?.status ?? null, status: after.status, close },
        { rejected: 409, status: 'In Repair', close: 'closed' },
        `after the edit: holder kept=${after.holder === person.id}, slots=${await slots(person.id)}, open repairs=${await openRepairs(asset.id)}`);
    });
  }

  await t.test('AN2: an approved scrap does not leave the repair record open', async () => {
    const { asset } = await held({ repair: true });
    // Refusing the replay and closing the repair with it are both acceptable.
    await offboard.replayApproved('asset_scrap', { assetId: asset.id, itUser: actor }, { name: 'Boss' }).catch(() => {});
    const { status } = await assetRow(asset.id);
    assert.equal(await openRepairs(asset.id), status === 'In Repair' ? 1 : 0, `device is ${status}`);
  });

  /* ------------------------------ AN3 ------------------------------ */

  await t.test('AN3a: the offboarding checklist shows a device that is in repair', async () => {
    const { person, asset } = await held({ repair: true });
    const list = await offboard.getOffboardingChecklist(person.id);
    assert.deepEqual(list.assets.map((a) => a.id), [asset.id]);
  });

  await t.test('AN3b: a leaver never ends up holding a device that came back from repair', async () => {
    const { person, asset, log } = await held({ repair: true });
    // Refusing the exit is acceptable; so is letting it through and restocking later.
    await offboard.executeOffboard(person.id, {}, actor).catch((e) => assert.equal(e.status, 409));
    await repairs.closeRepair(log.id, {}, actor);
    const { status, holder } = await assetRow(asset.id);
    const employee = (await query('SELECT status FROM employees WHERE id=$1', [person.id])).rows[0].status;
    assert.ok(!(employee === 'Inactive' && holder === person.id),
      `employee is ${employee}, device is ${status} to them, slots=${await slots(person.id)}`);
  });

  /* ------------------------------ AN6 ------------------------------ */

  await t.test('AN6: sync without status does not reactivate a leaver', async () => {
    const email = 'leaver@test.local';
    const person = await db.makeEmployee({ email, fullName: 'Leaver', status: 'Inactive' });
    const r = await sync.syncEmployees([{ email, fullName: 'Leaver' }]);
    assert.deepEqual([r.updated, r.errors], [1, []], 'setup: the sync row was applied as an update');
    assert.equal((await query('SELECT status FROM employees WHERE id=$1', [person.id])).rows[0].status, 'Inactive');
  });
});
