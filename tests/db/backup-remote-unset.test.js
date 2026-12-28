/** Without an S3 or MinIO target, asking for its backups must say what is missing. */
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');
const http = require('./helpers/http');

test('S3 backups without a target', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await http.startApp();
  t.after(async () => { await app.close(); await db.teardown(); });

  const res = await app.call(await app.login('Owner'), 'GET', '/api/storage/backup/remote');
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'recovery.remote', 'the key the screen translates');
  assert.equal(res.body.details.code, 's3_not_configured');
  assert.match(res.body.details.message, /^S3 or MinIO is not configured/);
});
