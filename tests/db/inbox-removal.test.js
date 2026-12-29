'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('personal inbox actions respect ownership, type and read state', db.skipReason ? { skip: db.skipReason } : {}, async t => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { call, query } = app;
  const hr = await app.login('HR');
  const portal = await app.login('Portal');
  const path = '/api/me/notifications';
  const add = async (who, type) => (await query(
    "INSERT INTO notifications(user_id,type,title) VALUES($1,$2,'Test') RETURNING id", [who.id, type])).rows[0].id;
  const request = async (who, method, suffix = '') => {
    const result = await call(who, method, path + suffix);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.data;
  };
  const first = await add(hr, 'approval_request');
  const other = await add(hr, 'verification');
  const theirs = await add(portal, 'approval_request');
  const filter = '?type=approval_request';
  assert.equal((await request(hr, 'GET', filter)).unread, 1);
  assert.equal((await request(hr, 'POST', '/read-all' + filter)).updated, 1);
  await request(portal, 'POST', '/read-all');
  await request(hr, 'POST', '/' + other + '/read');
  const fresh = await add(hr, 'approval_request');
  assert.equal((await request(hr, 'DELETE', '/' + theirs)).deleted, 0);
  assert.equal((await request(hr, 'DELETE', '/read' + filter)).deleted, 1);
  const list = await request(hr, 'GET');
  assert.equal(list.unread, 1);
  assert.equal(list.hasRead, true);
  assert.deepEqual(new Set(list.items.map(n => n.id)), new Set([fresh, other]));
  assert.equal((await request(hr, 'DELETE', '/' + first)).deleted, 0);
  assert.equal((await request(hr, 'DELETE', '/' + fresh)).deleted, 1);
  assert.equal((await request(hr, 'GET')).unread, 0);
  assert.equal((await request(portal, 'DELETE', '/' + theirs)).deleted, 1);
  assert.equal((await request(hr, 'DELETE', '/read')).deleted, 1);
});
