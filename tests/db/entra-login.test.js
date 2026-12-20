const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');
const { randomUUID: id } = require('node:crypto');
test(
  'Microsoft sign-in selects a tenant, issues a one-time portal handoff and keeps management owner-only',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const service = require('../../src/providers/postgres/entraService');
    const oidc = require('../../src/utils/oidc');
    const graph = require('../../src/utils/entraGraph');
    const { query } = require('../../src/providers/postgres/pool');
    await query('UPDATE app_settings SET onboarded=true');
    const app = require('../../src/app').createApp();
    const server = app.listen(0, '127.0.0.1');
    await require('node:events').once(server, 'listening');
    t.after(() => server.close());
    const api = 'http://127.0.0.1:' + server.address().port + '/api';
    const tenant = id(),
      oid = id(),
      clientId = id();
    await service.save(
      {
        tenant,
        clientId,
        clientSecret: 'secret-for-test',
        enabled: true,
        login: true,
        portal: true,
        redirectUri: 'https://example.org/api/auth/sso/callback',
      },
      'Owner',
    );
    t.mock.method(graph, 'load', async () => ({
      full: true,
      rows: [
        { id: oid, displayName: 'Demo', accountEnabled: true, userType: 'Member', mail: 'demo@example.org' },
      ],
      groups: new Map(),
      cursor: 'delta',
    }));
    t.mock.method(graph, 'managers', async () => new Map());
    await service.run();
    const cfg = await (await fetch(api + '/config')).json();
    assert.equal(cfg.data.entraEnabled, true);
    assert.ok(!JSON.stringify(cfg).includes('secret-for-test'));
    t.mock.method(oidc, 'beginAuth', async (c) => ({
      url: c.issuer,
      codeVerifier: 'verifier',
      state: 'test',
      nonce: 'fixture',
    }));
    t.mock.method(oidc, 'completeAuth', async (c, url, stash) => {
      assert.equal(stash.microsoft, true);
      assert.equal(stash.nonce, 'fixture');
      return { oid, tid: tenant, sub: 'subject', iss: c.issuer };
    });
    const start = await fetch(api + '/auth/sso/start?provider=entra', { redirect: 'manual' });
    assert.equal(start.headers.get('location'), 'https://login.microsoftonline.com/' + tenant + '/v2.0');
    const callback = await fetch(api + '/auth/sso/callback?code=fixture&state=test', {
      redirect: 'manual',
      headers: { cookie: start.headers.get('set-cookie').split(';')[0] },
    });
    const ticket = callback.headers.get('location').split('#sso_ticket=')[1];
    assert.ok(ticket);
    const exchange = () =>
      fetch(api + '/auth/sso/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket }),
      });
    const { data } = await (await exchange()).json();
    assert.ok(data?.token);
    assert.equal((await exchange()).ok, false);
    const response = await fetch(api + '/integrations/entra', {
      headers: { Authorization: 'Bearer ' + data.token },
    });
    assert.equal(response.status, 403);
  },
);
