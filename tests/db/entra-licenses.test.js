const test = require('node:test'),
  assert = require('node:assert/strict'),
  db = require('./helpers/db'),
  { randomUUID: id } = require('node:crypto');
test(
  'Group scope, Microsoft 365 assignments, cost and scope removal',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const health = require('../../src/providers/postgres/integrationHealth'),
      { query } = require('../../src/providers/postgres/pool');
    await query('UPDATE app_settings SET ticketing_enabled=true WHERE id=1');
    await health.configure({ enabled: true });
    for (let i = 0; i < 5; i++) await health.observe('inbound', true);
    assert.equal((await health.status()).results[0].failures, 5);
    assert.equal((await query("SELECT * FROM operation_jobs WHERE kind='integration'")).rowCount, 1);
    const jobs = require('../../src/providers/postgres/operationJobs');
    await jobs.drain();
    await jobs.drain();
    assert.equal((await query("SELECT t.id FROM tickets t JOIN operation_jobs j ON j.id=t.id WHERE j.kind='integration'")).rowCount, 1);
    await health.observe('inbound', false);
    assert.equal((await health.status()).results[0].failures, 0);
    assert.equal((await query("SELECT * FROM notifications WHERE type='integration'")).rowCount, 2);
    const s = require('../../src/providers/postgres/entraService'),
      graph = require('../../src/utils/entraGraph'),
      employees = require('../../src/providers/postgres/employeeService');
    const settings = {
      tenant: id(),
      clientId: id(),
      clientSecret: 'fixture',
      enabled: true,
      licenses: true,
      scoped: true,
    };
    await assert.rejects(s.save(settings, 'test'));
    await s.save({ ...settings, rules: [{ id: id(), role: 'Viewer' }] }, 'test');
    const a = id(),
      b = id(),
      sku = id(),
      groups = new Map([[a, 'Viewer']]);
    t.mock.method(graph, 'load', async () => ({
      cursor: 'fixture',
      full: true,
      groups,
      rows: [a, b].map((id) => ({
        id,
        mail: id + '@example.org',
        displayName: id,
        userType: 'Member',
        accountEnabled: true,
      })),
      skus: [{ id: sku, name: 'E3', used: 2, total: 7 }],
      assignments: new Map([
        [a, [sku]],
        [b, [sku]],
      ]),
    }));
    t.mock.method(graph, 'managers', async () => new Map());
    assert.equal((await s.run({ preview: true })).created, 1);
    assert.equal((await s.overview()).inventory.length, 0);
    assert.equal((await s.run()).created, 1);
    assert.equal((await s.directory()).length, 1);
    await s.price({ id: sku, price: 15, currency: 'EUR' }, 'test');
    const row = (await s.overview()).inventory[0];
    assert.equal(row.people.length, 1);
    assert.equal(row.price, 15);
    assert.deepEqual((await employees.getEmployee(row.people[0].id, true)).entraProducts, ['E3']);
    assert.equal((await employees.getEmployee(row.people[0].id)).entraProducts, undefined);
    groups.clear();
    await s.run();
    assert.equal((await s.directory()).length, 0);
    assert.equal((await s.overview()).inventory[0].people.length, 0);
    assert.equal((await employees.getEmployee(row.people[0].id)).status, 'Active');
  },
);
