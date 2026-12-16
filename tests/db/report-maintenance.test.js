const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('maintenance and handover pages respect company and break date ties consistently', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const { listMaintenanceLogs } = require('../../src/providers/postgres/maintenanceService');
  const company = await db.makeCompany();
  const first = await db.makeAsset({ companyId: company.id });
  const second = await db.makeAsset({ companyId: (await db.makeCompany()).id });
  const third = await db.makeAsset();
  for (const asset of [first, first, second, third]) {
    await query(`INSERT INTO maintenance_logs (asset_id, asset_tag, service_company, issue_description, sent_date)
                 VALUES ($1, $2, 'Repair', 'Screen', '2026-01-01')`, [asset.id, asset.asset_tag]);
  }
  const scope = { companyId: company.id, open: true };
  const all = await listMaintenanceLogs(scope);
  assert.deepEqual(all.map((log) => log.assetId), [first.id, first.id]);
  assert.deepEqual(await listMaintenanceLogs({ ...scope, limit: 1, offset: 1 }), all.slice(1));
  assert.equal((await listMaintenanceLogs({ companyId: 'none' }))[0].assetId, third.id);
  assert.equal((await listMaintenanceLogs()).length, 4);

  const { listHandovers } = require('../../src/providers/postgres/handoverService');
  const person = await db.makeEmployee();
  await query(`INSERT INTO handovers (employee_id, employee_name, it_user_id, items, company_id)
               SELECT $1, 'Example', 'tester', '[]', $2 FROM generate_series(1, 201)`, [person.id, company.id]);
  const receipts = await listHandovers({ companyId: company.id, limit: 200 });
  const last = await listHandovers({ companyId: company.id, limit: 200, offset: 200 });
  assert.equal(receipts.length, 200);
  assert.equal(last.length, 1);
  assert.ok(!receipts.some((row) => row.id === last[0].id));
});
