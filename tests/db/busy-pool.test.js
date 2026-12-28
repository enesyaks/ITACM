/**
 * Card 033: every connection in use for longer than the two-second check is a busy
 * moment, not an outage. The login page then waits for its turn.
 *
 * Run: npm run test:db
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

test('a full connection pool is not an outage', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const { pool } = require('../../src/providers/postgres/pool');
  const server = require('../../src/app').createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const held = [];
  const release = () => { for (const c of held.splice(0)) c.release(); };
  t.after(async () => { release(); server.closeAllConnections(); server.close(); await db.teardown(); });
  const get = async (url) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { signal: AbortSignal.timeout(10000) });
    return { status: res.status, body: await res.json() };
  };

  while (held.length < pool.options.max) held.push(await pool.connect());
  const answers = Promise.all(Array.from({ length: 5 }, () => get('/api/config')));
  const health = await get('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.db.connected, true);
  await new Promise((r) => setTimeout(r, 2500));
  release();
  for (const r of await answers) {
    assert.equal(r.body.data.configError, null);
    assert.equal(r.body.data.companyName !== undefined, true);
  }
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()");
  assert.ok(rows[0].n <= pool.options.max, `${rows[0].n} connections left open`);
});
