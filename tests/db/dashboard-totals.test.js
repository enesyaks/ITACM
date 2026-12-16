const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('dashboard counts all matches even when previews are limited', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const { getDashboardStats } = require('../../src/providers/postgres/dashboardService');
  const empty = await getDashboardStats();
  assert.equal(empty.alerts.expiredLicenseCount, 0);
  assert.equal(empty.alerts.onboardingDueCount, 0);
  await query(`INSERT INTO licenses (software_name, license_key, total_seats, expiration_date)
               SELECT 'App', 'test-' || i, 1, now() - interval '1 day' FROM generate_series(1, 53) i`);
  await query(`WITH people AS (
                 INSERT INTO employees (full_name, email)
                 SELECT 'Person ' || i, i || '@test.local' FROM generate_series(1, 55) i RETURNING id
               )
               INSERT INTO employee_onboardings (employee_id, start_date) SELECT id, CURRENT_DATE FROM people`);
  const { alerts } = await getDashboardStats();
  assert.equal(alerts.expiredLicenses.length, 50);
  assert.equal(alerts.expiredLicenseCount, 53);
  assert.equal(alerts.onboardingDue.length, 20);
  assert.equal(alerts.onboardingDueCount, 55);
  assert.equal(alerts.onboardingScheduled.length, 50);
  assert.equal(alerts.onboardingScheduledCount, 55);
});
