'use strict';
// 029: a database that accepts connections and then says nothing must not hold up
// the login page, nor may the checks that find out use up the connection pool.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const GENERAL = 'The server cannot answer right now. Try again shortly.';
// PostgreSQL messages: signed in, ready, one command done.
const message = (type, body) => { const b = Buffer.alloc(5 + body.length); b.write(type); b.writeInt32BE(4 + body.length, 1); body.copy(b, 5); return b; };
const ready = message('Z', Buffer.from('I'));
const signedIn = Buffer.concat([message('R', Buffer.alloc(4)), ready]);
const tooMany = message('E', Buffer.from('SFATAL\0C53300\0Msorry, too many clients already\0\0'));
const done = Buffer.concat([message('C', Buffer.from('SELECT 1\0')), ready]);

test('a frozen database', async (t) => {
  let mode = 'silent';
  const sockets = new Set();
  const database = net.createServer((s) => {
    let greeted = false;
    sockets.add(s);
    s.on('close', () => sockets.delete(s)).on('error', () => {}).on('data', () => {
      if (mode === 'silent') return;
      if (mode === 'full') { s.end(tooMany); return; }
      s.write(greeted ? done : signedIn);
      greeted = true;
    });
  });
  await new Promise((r) => database.listen(0, '127.0.0.1', r));
  process.env.DATABASE_URL = `postgres://hidden_user:x@127.0.0.1:${database.address().port}/hidden_db`;
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'itacm-frozen-'));
  process.env.JWT_SECRET = 'fixture-secret-'.padEnd(40, 'x');
  const { pool, ping } = require('../src/providers/postgres/pool');
  const server = require('../src/app').createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => {
    server.closeAllConnections(); server.close(); database.close();
    for (const s of sockets) s.destroy();
    fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
  });
  t.mock.method(console, 'error', () => {});
  const get = async (url) => {
    const started = Date.now();
    const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { signal: AbortSignal.timeout(5000) });
    return { status: res.status, body: await res.json(), ms: Date.now() - started };
  };
  const refused = async (count) => {
    for (const r of await Promise.all(Array.from({ length: count }, () => get('/api/config')))) {
      assert.equal(r.status, 200);
      assert.equal(r.body.data.configError, GENERAL);
      assert.ok(r.ms < 3000, `answered after ${r.ms} ms`);
    }
  };

  await t.test('silent from the first connection on', async () => {
    await refused(12);
    assert.equal((await get('/api/health')).status, 503);
    assert.equal(pool.totalCount, 1, 'all checks share one connection');
    assert.equal(pool.waitingCount, 0, 'nothing is left in the queue');
  });

  await t.test('it answers again after the stuck connection is gone', async () => {
    mode = 'answers';
    for (const s of sockets) s.destroy();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await ping(), true);
  });

  await t.test('silent on a connection that worked', async () => {
    mode = 'silent';
    await refused(12);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(pool.totalCount, 0, 'the stuck connection is closed, not kept');
    assert.equal(pool.waitingCount, 0);
    mode = 'answers';
    assert.equal(await ping(), true);
  });

  await t.test('silent while every connection is in use', async () => {
    const held = [];
    while (held.length < pool.options.max) held.push(await pool.connect());
    mode = 'silent';
    const before = sockets.size;
    await refused(12);
    assert.equal((await get('/api/health')).status, 503);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(pool.waitingCount, 0, 'no check waits in the queue');
    assert.equal(sockets.size, before, 'the check closed its own connection');
    mode = 'full';
    assert.equal(await ping(), true, '"too many clients" is an answer too');
    mode = 'answers';
    for (const c of held) c.release();
    assert.equal(await ping(), true);
  });

  await t.test('a connection that is never completed is given up', async () => {
    const { Client } = pool;
    assert.ok(new Client({})._connectionTimeoutMillis > 0);
    assert.ok(require('../src/utils/outage').isOutage(new Error('timeout expired')), 'and the caller gets a 503');
  });
});
