'use strict';
// 008: the six rules decided for renewals and budgets, and disposal in progress.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('renewal and budget rules (008)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { query, call } = app;
  const org = require('../../src/providers/postgres/orgService');
  // An installation that never turned the old module on.
  await query(`UPDATE app_settings SET approvals='{"enabled":true}', renewals_enabled=false, currency='TRY'`);
  const year = new Date().getFullYear();
  const owner = await app.login('Owner');
  const boss = await app.login('Portal');
  for (const name of ['Sales', 'Ops']) await org.addDepartment(name, boss.emp.id);
  const po = async (body, status = 200, who = owner) => {
    const res = await call(who, 'POST', '/api/dashboard/purchases', body);
    assert.equal(res.status, status, JSON.stringify(res.body));
    return status === 200 ? res.body.data : res.body;
  };
  const budget = (who, department, amount = 1000) => call(who, 'POST', '/api/dashboard/budgets', { department, year, currency: 'TRY', amount });
  const purchases = async (who = owner) => (await call(who, 'GET', '/api/dashboard/purchases')).body.data;
  const item = async (id) => (await purchases()).items.find((p) => p.id === id);
  const old = async (department, extra = {}) => {
    const asset = await db.makeAsset(extra);
    await query("UPDATE assets SET purchase_date=now()-interval '10 years' WHERE id=$1", [asset.id]);
    if (department) {
      asset.holder = (await db.makeEmployee({ department })).id;
      await query("UPDATE assets SET status='Assigned',current_employee_id=$2,current_employee_name='H' WHERE id=$1", [asset.id, asset.holder]);
      await query('UPDATE employees SET active_asset_count=1 WHERE id=$1', [asset.holder]);
    }
    return asset;
  };
  const replaced = async (department) => {
    const asset = await old(department);
    const { id } = await po({ action: 'renew', item: 'Laptop', assetIds: [asset.id] });
    await po({ action: 'quote', id, vendor: 'V', total: 10, currency: 'TRY' });
    await po({ action: 'submit', id, index: 0, requester: asset.holder });
    const { approvalId } = await item(id);
    assert.equal((await call(boss, 'POST', `/api/me/approvals/${approvalId}/decide`, { decision: 'approved' })).status, 200);
    await po({ action: 'order', id });
    await po({ action: 'receive', id, units: 1, invoice: 'I', brand: 'A', model: 'B', category: 'Laptop', serials: ['RULE-' + id.slice(0, 8)] });
    return { ...asset, draftId: id };
  };
  const device = async (id) => (await call(owner, 'GET', '/api/assets/' + id)).body.data;

  await t.test('1. it works where the module was off, for the same people as before', async () => {
    const admin = await app.login('Admin');
    const grouped = await app.login('Admin', { groupId: await app.group([['dashboard', 'read']]) });
    const buyer = await app.login('Helpdesk', { groupId: await app.group([['dashboard', 'read'], ['procurement', 'manage'], ['asset', 'read']]) });
    const helpdesk = await app.login('Helpdesk');
    const portal = await app.login('Portal');
    for (const [who, status] of [[owner, 200], [admin, 200], [buyer, 200], [grouped, 403], [helpdesk, 403], [portal, 403]]) {
      assert.equal((await budget(who, 'Sales')).status, status);
      assert.equal((await call(who, 'GET', '/api/dashboard/budgets?year=' + year)).status, status);
    }
    assert.equal((await call(admin, 'GET', '/api/dashboard/purchases')).status, 403, 'an Admin still does not buy');
    assert.equal((await call(admin, 'GET', '/api/assets/renewals')).status, 200);
    assert.equal((await call(helpdesk, 'GET', '/api/assets/renewals')).status, 403);
    const a = await old('Sales');
    assert.equal((await call(admin, 'POST', '/api/assets/renewals', { id: a.id, price: 5 })).status, 200);
    await po({ action: 'renew', item: 'Laptop', assetIds: [a.id] }, 200, buyer);
    await po({ action: 'create', item: 'Laptop', quantity: 1, renewalAssetId: (await old('Sales')).id });
  });

  await t.test('1. older pages still send and read the switch; it changes nothing', async () => {
    const settings = require('../../src/providers/postgres/settingsService');
    assert.equal((await settings.getSettings()).renewalsEnabled, true);
    const res = await call(owner, 'PUT', '/api/settings', { renewalsEnabled: false, currency: 'TRY' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await call(owner, 'GET', '/api/assets/renewals')).status, 200);
  });

  const extra = await app.login('Portal'), strict = await app.login('Portal');
  const rules = async () => (await query('SELECT rules FROM center_policy WHERE id=1')).rows[0].rules;
  const rule = (department, who, amount) => ({ id: require('node:crypto').randomUUID(), department, employee: who.emp.id, name: 'X', currency: 'TRY', amount });

  await t.test('2. merging keeps both extra-approver rules and the order of the others', async () => {
    for (const name of ['From', 'Into']) await org.addDepartment(name, boss.emp.id);
    const before = [rule('', strict, 9000), rule('From', extra, 50), rule('Into', strict, 500), rule('Sales', extra, 7)];
    await query('UPDATE center_policy SET rules=$1 WHERE id=1', [JSON.stringify(before)]);
    await db.makeEmployee({ department: 'From' });
    const person = await db.makeEmployee({ department: 'Into' });
    await org.removeDepartment('From', { reassignTo: 'Into' });
    assert.deepEqual(await rules(), before.map((r) => (r.department === 'From' ? { ...r, department: 'Into' } : r)));
    const steps = async (total) => {
      const { id } = await po({ action: 'create', item: 'Chair', quantity: 1 });
      await po({ action: 'quote', id, vendor: 'V', total, currency: 'TRY' });
      return (await po({ action: 'preview', id, index: 0, requester: person.id })).steps.length;
    };
    assert.deepEqual([await steps(10), await steps(100), await steps(600)], [1, 2, 3]);
    const { rows: [log] } = await query("SELECT meta FROM system_audit_log WHERE action='budget.merge' AND meta->>'from'='From'");
    assert.equal(log.meta.rules, 1);
  });

  await t.test('2. a submission prepared before the merge cannot skip the moved rule', async () => {
    for (const name of ['Late', 'Target']) await org.addDepartment(name, boss.emp.id);
    await query('UPDATE center_policy SET rules=$1 WHERE id=1', [JSON.stringify([rule('Late', extra, 50)])]);
    const person = await db.makeEmployee({ department: 'Target' });
    const { id } = await po({ action: 'create', item: 'Chair', quantity: 1 });
    await po({ action: 'quote', id, vendor: 'V', total: 100, currency: 'TRY' });
    const approvals = require('../../src/providers/postgres/approvalService');
    const create = approvals.createRequest;
    t.mock.method(approvals, 'createRequest', async (...args) => { const plan = await create(...args); await org.removeDepartment('Late', { reassignTo: 'Target' }); return plan; });
    const refused = await po({ action: 'submit', id, index: 0, requester: person.id }, 409);
    approvals.createRequest.mock.restore();
    assert.equal(refused.details.code, 'purchase_route_changed');
    await po({ action: 'submit', id, index: 0, requester: person.id });
    const { rows: [request] } = await query('SELECT levels FROM approval_requests a JOIN purchase_drafts p ON p.approval_id=a.id WHERE p.id=$1', [id]);
    assert.equal(request.levels.length, 2);
    await query("UPDATE center_policy SET rules='[]' WHERE id=1");
  });

  await t.test('3. a shared budget is not carried into the merged department', async () => {
    for (const name of ['Shared', 'Bigger']) await org.addDepartment(name, extra.emp.id);
    const { rows: [d] } = await query("SELECT id FROM departments WHERE name='Shared'");
    assert.equal((await call(owner, 'POST', '/api/assets/renewals/access', { user: extra.id, department: d.id, enabled: true })).status, 200);
    await budget(owner, 'Shared', 10);
    await budget(owner, 'Bigger', 90);
    const read = () => call(extra, 'GET', '/api/me/renewals/report?year=' + year);
    assert.equal((await read()).status, 200, JSON.stringify((await read()).body));
    assert.deepEqual((await read()).body.data.rows.map((r) => r.department), ['Shared']);
    await org.removeDepartment('Shared', { reassignTo: 'Bigger' });
    assert.equal((await read()).status, 403);
    const { rows: [log] } = await query("SELECT meta FROM system_audit_log WHERE action='budget.merge' AND meta->>'from'='Shared'");
    assert.deepEqual(log.meta.shares, [extra.id], 'who to share it with again');
  });

  await t.test('4. a department with a budget or an open purchase is moved, not dropped', async () => {
    const drop = (name, reassignTo) => call(owner, 'DELETE', '/api/catalog/departments/' + encodeURIComponent(name), reassignTo ? { reassignTo } : undefined);
    const refused = async (name) => {
      const res = await drop(name);
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.deepEqual([res.body.details.code, res.body.details.value], ['department_has_purchases', name]);
    };
    for (const name of ['Money', 'Order', 'Closed', 'Empty']) await org.addDepartment(name);
    await budget(owner, 'Money', 5);
    await query("INSERT INTO purchase_drafts(item,quantity,department) VALUES('Open',1,'Order')");
    await query(`INSERT INTO purchase_drafts(item,quantity,department,received_at,cancelled_at)
      VALUES('Done',1,'Closed',now(),null),('Dropped',1,'Closed',null,now())`);
    await refused('Money');
    await refused('Order');
    for (const name of ['Closed', 'Empty']) assert.equal((await drop(name)).status, 200, name);
    for (const name of ['Money', 'Order']) assert.equal((await drop(name, 'Ops')).status, 200, name);
    assert.equal((await query("SELECT 1 FROM purchase_drafts WHERE department='Ops' AND item='Open'")).rowCount, 1);
    // Setting a budget at the same moment: it is either refused or moved along, never left behind.
    for (let i = 0; i < 5; i += 1) {
      await org.addDepartment('Race ' + i);
      await Promise.all([drop('Race ' + i), budget(owner, 'Race ' + i, 5)]);
      const { rows } = await query(`SELECT b.department FROM purchase_budgets b LEFT JOIN departments d ON d.name=b.department WHERE d.id IS NULL`);
      assert.deepEqual(rows, []);
    }
  });

  await t.test('5. kept in use: the old device can be renewed again', async () => {
    const a = await replaced('Sales');
    const waiting = async () => (await purchases()).replacements.some((r) => r.assetId === a.id);
    const renewals = async () => (await call(owner, 'GET', '/api/assets/renewals')).body.data.assets.some((x) => x.id === a.id);
    assert.deepEqual([await waiting(), await renewals(), (await device(a.id)).renewalDue], [true, false, false]);
    const keep = (id, status, who) => po({ action: 'keep', assetId: id }, status, who);
    const blind = await app.login('Helpdesk', { groupId: await app.group([['dashboard', 'read'], ['procurement', 'manage'], ['asset', 'read', 'department', ['Ops']]]) });
    await keep(a.id, 403, blind);
    await keep(a.id, 403, await app.login('Admin'));
    const { ok, failed } = await db.race([1, 2].map(() => () => call(owner, 'POST', '/api/dashboard/purchases', { action: 'keep', assetId: a.id })
      .then((r) => { if (r.status !== 200) throw r; return r; })));
    assert.deepEqual([ok.length, failed.length, failed[0].status, failed[0].body.details.code], [1, 1, 409, 'renewal_not_replaced']);
    assert.deepEqual([await waiting(), await renewals(), (await device(a.id)).renewalDue, (await device(a.id)).renewal], [false, true, true, null]);
    assert.equal((await query("SELECT 1 FROM system_audit_log WHERE action='renewal.keep'")).rowCount, 1);
    // The delivery stays in the history of the first purchase.
    assert.ok((await item(a.draftId)).renewals[0].replacedBy);
    const { id } = await po({ action: 'renew', item: 'Laptop', assetIds: [a.id] });
    assert.equal((await device(a.id)).renewal.draftId, id);
    await keep(a.id, 409);
    await keep('nothing', 400);
  });

  await t.test('6. the filter fields are there for network devices and servers', async () => {
    const [server, sw] = [await old('Ops', { category: 'Server' }), await old(null, { category: 'Network' })];
    const { items } = (await call(owner, 'GET', '/api/assets?categories=Network,Server&limit=500')).body.data;
    for (const [id, department] of [[server.id, 'Ops'], [sw.id, null]]) {
      const row = items.find((x) => x.id === id);
      assert.deepEqual([row.renewalDue, row.department, row.renewal], [true, department, null]);
      assert.ok(row.lifecycle.monthsLeft < 0);
    }
    const { drafts } = await po({ action: 'renew', item: 'Switch', assetIds: [server.id, sw.id], departments: { [sw.id]: 'Sales' } });
    assert.equal(drafts.length, 2);
  });

  await t.test('a device being wiped cannot be scrapped, and the reason is told', async () => {
    const start = async (state = 'pending') => {
      const a = await db.makeAsset();
      await query("INSERT INTO asset_wipes(asset_id,state,purpose,owner_id,serial) VALUES($1,$2,'Scrap',$3,$4)", [a.id, state, owner.id, a.serial_number]);
      return a;
    };
    const put = (a, body) => call(owner, 'PUT', '/api/assets/' + a.id, body);
    const refused = (res, code) => assert.deepEqual([res.status, res.body.details?.code], [409, code]);
    const a = await start();
    refused(await put(a, { status: 'Scrap' }), 'disposal_pending');
    refused(await put(a, { serialNumber: 'OTHER-1' }), 'disposal_pending');
    assert.equal((await put(a, { notes: 'still editable' })).status, 200);
    // With an approval policy no request is opened that could never be carried out.
    await query(`UPDATE app_settings SET approvals='{"enabled":true,"policy":{"asset_scrap":["manager"],"asset_sale":["manager"]}}'`);
    refused(await put(a, { status: 'Scrap' }), 'disposal_pending');
    assert.equal((await query('SELECT 1 FROM approval_requests WHERE resource_ref=$1', [a.id])).rowCount, 0);
    await query(`UPDATE app_settings SET approvals='{"enabled":true}'`);
    assert.equal((await put(await start('verified'), { status: 'Scrap' })).status, 200);
    await query('UPDATE app_settings SET require_wipe=true');
    refused(await put(await db.makeAsset(), { status: 'Scrap' }), 'disposal_evidence');
    await query('UPDATE app_settings SET require_wipe=false');
  });
});
