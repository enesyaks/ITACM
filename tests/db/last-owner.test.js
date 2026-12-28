/** Card 020, G39: the workspace never ends up without an active Owner. */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('the last Owner', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const http = await require('./helpers/http').startApp();
  t.after(() => http.close().then(() => db.teardown()));
  const { call, login, query } = http;
  const only = async (...keep) => {
    await query("UPDATE users SET role='Viewer', permission_group_id=NULL WHERE role='Owner'");
    await query("UPDATE users SET role='Owner', status='Active', permission_group_id=NULL WHERE id = ANY($1::uuid[])", [keep.map((u) => u.id)]);
  };
  const owners = async () => (await query("SELECT count(*)::int n FROM users WHERE role='Owner' AND status='Active'")).rows[0].n;
  const setRole = (who, target, role) => call(who, 'PUT', `/api/auth/users/${target.id}/role`, { role });
  const a = await login('Owner');
  const b = await login('Owner');

  await t.test('cannot give up the Owner role, for any other role', async () => {
    await only(a);
    for (const role of ['Viewer', 'Admin', 'Helpdesk', 'HR', 'Portal']) {
      const r = await setRole(a, a, role);
      assert.equal(r.status, 409, role);
      assert.equal(r.body.details?.code, 'last_owner');
    }
    assert.equal(await owners(), 1);
    assert.equal((await setRole(a, a, 'Owner')).status, 200, 'keeping the role is no change');
  });

  await t.test('a disabled Owner does not count as another Owner', async () => {
    await only(a, b);
    await query("UPDATE users SET status='Disabled' WHERE id=$1", [b.id]);
    assert.equal((await setRole(a, a, 'Admin')).status, 409);
    assert.equal((await setRole(a, b, 'Admin')).status, 200, 'the disabled one can be demoted');
  });

  await t.test('one of two Owners can be moved to another role', async () => {
    await only(a, b);
    assert.equal((await setRole(a, b, 'Admin')).status, 200);
    await only(a, b);
    assert.equal((await setRole(a, a, 'Viewer')).status, 200, 'also their own');
    assert.equal(await owners(), 1);
  });

  // Each race gets two new Owners per round. Disabling somebody ends their session,
  // so reused callers would answer 401 and never reach the rule being tested.
  const disable = (who, target) => call(who, 'PUT', `/api/auth/users/${target.id}/status`, { status: 'Disabled' });
  const races = {
    'both step down': (x, y) => [setRole(x, x, 'Viewer'), setRole(y, y, 'Viewer')],
    'each demotes the other': (x, y) => [setRole(x, y, 'Viewer'), setRole(y, x, 'Viewer')],
    'each disables the other': (x, y) => [disable(x, y), disable(y, x)],
    'one deletes the other, who steps down': (x, y) => [setRole(y, y, 'Viewer'), call(x, 'DELETE', `/api/auth/users/${y.id}`)],
    'one deletes the other and steps down': (x, y) => [setRole(x, x, 'Viewer'), call(x, 'DELETE', `/api/auth/users/${y.id}`)],
  };
  for (const [name, race] of Object.entries(races)) {
    await t.test(`at the same moment: ${name}`, async () => {
      for (let i = 1; i <= 8; i += 1) {
        const x = await login('Owner');
        const y = await login('Owner');
        await only(x, y);
        const answers = await Promise.all(race(x, y));
        const said = `round ${i}: ${JSON.stringify(answers.map((r) => [r.status, r.body.error]))}`;
        assert.equal(await owners(), 1, said);
        assert.ok(answers.some((r) => r.status === 200), said);
      }
    });
  }
});
