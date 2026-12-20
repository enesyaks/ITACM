'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const { randomUUID: id } = require('node:crypto');
const graph = require('../src/utils/entraGraph');
const config = { tenant: id(), clientId: id(), clientSecret: 'fixture', rules: [] };
const root = 'https://graph.microsoft.com/v1.0/';
const json = (o) => Response.json(o);
test('Graph follows pagination, retains first group priority and renews expired cursors', async (t) => {
  const oid = id(),
    next = root + 'users/delta?$skiptoken=next',
    cursor = root + 'users/delta?$deltatoken=latest';
  const rules = [
    { id: id(), role: 'Viewer' },
    { id: id(), role: 'Admin' },
  ];
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(opts.redirect, 'error');
    if (url.startsWith('https://login.microsoftonline.com/')) return json({ access_token: 'fixture' });
    assert.equal(opts.headers.Authorization, 'Bearer fixture');
    if (url.includes('/members')) {
      assert.ok(url.includes('/members/microsoft.graph.user?$select=id&$count=true'));
      assert.equal(opts.headers.ConsistencyLevel,'eventual');
      return json({ value: [{ id: oid }] });
    }
    if (url.endsWith('expired')) return new Response('', { status: 410 });
    if (url === next)
      return json({ value: [{ id: oid, department: 'Second page' }], '@odata.deltaLink': cursor });
    return json({ value: [{ id: oid }], '@odata.nextLink': next });
  });
  const r = await graph.load({ ...config, rules, cursor: root + 'users/delta?expired' });
  assert.equal(r.groups.get(oid), 'Viewer');
  assert.equal(r.rows.length, 2);
  assert.equal(r.cursor, cursor);
  assert.equal(r.full, true);
});
test('Graph refuses redirects outside Microsoft and incomplete responses', async (t) => {
  const mock = t.mock.method(global, 'fetch', async (url) =>
    url.includes('login.microsoftonline')
      ? json({ access_token: 'fixture' })
      : json({ value: [], '@odata.nextLink': 'https://example.org/' }),
  );
  await assert.rejects(graph.load(config), /Invalid Graph URL/);
  assert.equal(mock.mock.callCount(), 2);
  mock.mock.mockImplementation(async () => json({ responses: [] }));
  await assert.rejects(graph.managers('fixture', [id()]), /Incomplete/);
});
test('Graph batches twenty managers and treats missing photos as empty', async (t) => {
  const ids = Array.from({ length: 41 }, () => id());
  const mock = t.mock.method(global, 'fetch', async (url, o) => {
    if (url.includes('/photos/')) return new Response(null, { status: 404 });
    const { requests } = JSON.parse(o.body);
    assert.ok(requests.length <= 20);
    return json({ responses: requests.map((x) => ({ id: x.id, status: 404 })) });
  });
  assert.equal((await graph.managers('fixture', ids)).size, 41);
  assert.equal(mock.mock.callCount(), 3);
  assert.equal(await graph.photo('fixture', ids[0]), null);
});
test('schedule uses UTC and never repeats within the same window', () => {
  const { due } = require('../src/providers/postgres/entraService');
  const d = new Date('2026-12-01T07:20:00Z');
  const cfg = { enabled: true, schedule: 'daily', hour: 7 };
  assert.ok(due(cfg, d));
  assert.ok(!due({ ...cfg, hour: 8 }, d));
  assert.ok(!due({ ...cfg, last: d.toISOString() }, d));
  assert.ok(!due({ ...cfg, schedule: 'hourly', last: d.toISOString() }, d));
  assert.ok(!due({ ...cfg, enabled: false }, d));
});
test('certificate credentials use the matching public certificate and PS256', async (t) => {
  const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'itacm-cert-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  require('node:child_process').execFileSync(
    'openssl',
    [
      'req',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-x509',
      '-days',
      '1',
      '-subj',
      '/CN=fixture',
      '-keyout',
      'key',
      '-out',
      'cert',
    ],
    { cwd: dir, stdio: 'ignore' },
  );
  const c = {
    ...config,
    cert: fs.readFileSync(path.join(dir, 'cert'), 'utf8'),
    clientSecret: fs.readFileSync(path.join(dir, 'key'), 'utf8'),
  };
  assert.throws(() => graph.certificate({ ...c, clientSecret: 'wrong' }));
  t.mock.method(global, 'fetch', async (url, params) => {
    if (url.includes('/token')) {
      const assertion = params.body.get('client_assertion');
      const token = require('jsonwebtoken').verify(assertion, c.cert, {
        algorithms: ['PS256'],
        audience: url,
        complete: true,
      });
      assert.equal(token.header['x5t#S256'], graph.certificate(c).thumb);
      assert.equal(token.payload.iss, c.clientId);
      assert.equal(params.body.has('client_secret'), false);
      return json({ access_token: 'fixture' });
    }
    return json({ value: [{ id: id(), accountEnabled: true }] });
  });
  assert.ok((await graph.load(c, true)).ok);
});
test('License opt-in uses only subscriptions and user endpoints', async (t) => {
  const sku = id(),
    user = id();
  t.mock.method(global, 'fetch', async (url) => {
    if (url.startsWith('https://login.microsoftonline.com/')) return json({ access_token: 'fixture' });
    if (url.startsWith(root + 'subscribedSkus?'))
      return json({
        value: [{ skuId: sku, skuPartNumber: 'E3', prepaidUnits: { enabled: 3 }, consumedUnits: 1 }],
      });
    if (url === root + 'users?$select=id,assignedLicenses')
      return json({ value: [{ id: user, assignedLicenses: [{ skuId: sku }] }] });
    assert.ok(url.startsWith(root + 'users/delta?'));
    return json({ value: [], '@odata.deltaLink': root + 'users/delta?next' });
  });
  const result = await graph.load({ ...config, licenses: true });
  assert.deepEqual(result.assignments.get(user), [sku]);
  assert.equal(result.skus[0].total, 3);
});
