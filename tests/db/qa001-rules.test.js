/**
 * Card 001, business-rule finding AN 4.
 *
 * Each case states the CORRECT rule, so it fails until the finding is fixed.
 * Preconditions are asserted first with a "setup:" message: if one of those is
 * what fails, the test is broken, not the app.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('card 001 rules', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const http = await require('./helpers/http').startApp();
  t.after(() => http.close().then(() => db.teardown()));
  const { call, login, query } = http;
  const settings = require('../../src/providers/postgres/settingsService');
  const approvals = (enabled) => settings.saveSettings({
    approvals: { enabled, policy: { asset_scrap: ['manager'] } },
  });

  const boss = await login('Portal');
  const desk = await login('Helpdesk', { managerId: boss.emp.id });
  const assetStatus = async (id) => (await query('SELECT status FROM assets WHERE id=$1', [id])).rows[0].status;
  const openScrap = async (id) => (await query(
    "SELECT * FROM approval_requests WHERE type='asset_scrap' AND resource_ref=$1 ORDER BY created_at DESC LIMIT 1", [id])).rows[0];

  await t.test('AN4: scrapping through a repair asks for the same approval as the device screen', async () => {
    await approvals(true);
    const direct = await db.makeAsset();
    const viaScreen = await call(desk, 'PUT', `/api/assets/${direct.id}`, { status: 'Scrap' });
    assert.equal(viaScreen.status, 202, 'setup: the device screen holds the scrap for approval');
    assert.equal(await assetStatus(direct.id), 'In Stock', 'setup: held device is untouched');

    const asset = await db.makeAsset();
    const sent = await call(desk, 'POST', '/api/maintenance', { assetId: asset.id, serviceCompany: 'Servis', issueDescription: 'Ekran' });
    assert.equal(sent.status, 201, 'setup: repair opened');
    const closed = await call(desk, 'PUT', `/api/maintenance/${sent.body.data.id}/close`, { scrap: true, resolutionNote: 'Onarilamaz' });
    assert.ok(closed.status < 300, `setup: close answered ${closed.status}`);
    assert.deepEqual(
      { scrapped: (await assetStatus(asset.id)) === 'Scrap', approvalOpened: !!(await openScrap(asset.id)) },
      { scrapped: false, approvalOpened: true }
    );
  });
});
