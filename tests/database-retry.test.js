const test = require('node:test');
const assert = require('node:assert/strict');

test('a failed database startup can reconnect while concurrent attempts share one connection', async (t) => {
  const { pool } = require('../src/providers/postgres/pool');
  const connect = t.mock.method(pool, 'connect', async () => { throw new Error('starting'); });
  const { ensureDatabase } = require('../src/providers/postgres/migrate');
  await Promise.all([assert.rejects(ensureDatabase(), /starting/), assert.rejects(ensureDatabase(), /starting/)]);
  assert.equal(connect.mock.callCount(), 1);
  await assert.rejects(ensureDatabase(), /starting/);
  assert.equal(connect.mock.callCount(), 2);
});
