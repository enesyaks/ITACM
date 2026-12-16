const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');
test(
  'queued inventory imports are atomic and scoped to the initiating user',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const { query } = require('../../src/providers/postgres/pool');
    const svc = require('../../src/providers/postgres/importService');
    const {
      rows: [user],
    } = await query("SELECT id AS uid FROM users WHERE role='Owner' LIMIT 1");
    const rows = Array.from({ length: 510 }, (_, i) => ({
      brand: 'Brand',
      model: 'Model',
      serialNumber: 'serial-' + i,
    }));
    rows.push(rows[0]);
    const job = await svc.enqueue(rows, user);
    assert.equal(await svc.jobStatus(job.id, db.IT_USER), null);
    await Promise.all([svc.drainQueue(), svc.drainQueue()]);
    const done = await svc.jobStatus(job.id, user);
    assert.equal(done.state, 'done', JSON.stringify(done.result));
    assert.equal(done.result.imported, 510);
    assert.equal(done.result.errors.length, 1);
    const next = await svc.enqueue(rows, user);
    await svc.drainQueue();
    assert.equal((await svc.jobStatus(next.id, user)).state, 'failed');
    assert.equal((await query('SELECT count(*)::int AS n FROM assets')).rows[0].n, 510);
    assert.equal((await query('SELECT 1 FROM inventory_import_jobs WHERE payload IS NOT NULL')).rowCount, 0);
  }
);
