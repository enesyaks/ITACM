const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('dashboard queues', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const hr = require('../../src/providers/postgres/hrRequestService');
  await t.test('ninth pending request can be read in event date order', async () => {
    await query(`INSERT INTO hr_requests (type, full_name, email, event_date)
      SELECT 'onboard', 'Hire ' || i, i || '@test.local', CURRENT_DATE + i
      FROM generate_series(9, 1, -1) i`);
    const options = { status: 'pending', sort: 'eventDate', limit: 8 };
    const first = await hr.listRequests(options);
    const last = await hr.listRequests({ ...options, offset: 8 });
    assert.equal(first.length, 8);
    assert.equal(first[0].fullName, 'Hire 1');
    assert.equal(last.length, 1);
    assert.equal(last[0].fullName, 'Hire 9');
  });
  await t.test('reserved equipment has the same end of life on the dashboard and its asset record', async () => {
    const asset = await db.makeAsset({ status: 'Reserved' });
    await query("UPDATE assets SET purchase_date = now() - interval '2 years', lifecycle_months=12 WHERE id=$1", [asset.id]);
    const { alerts } = await require('../../src/providers/postgres/dashboardService').getDashboardStats();
    const { items } = await require('../../src/providers/postgres/assetService').listAssets();
    assert.equal(items[0].lifecycle.overdue, true);
    assert.equal(alerts.eolOverdue[0].eolDate, items[0].lifecycle.eol);
  });
});
