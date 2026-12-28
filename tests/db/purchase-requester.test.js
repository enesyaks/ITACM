'use strict';
// 008: the person asking belongs to the department that pays, from the draft to the approval.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('who may ask for a purchase and who sees its budget (008)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { query, call } = app;
  const org = require('../../src/providers/postgres/orgService');
  await query(`UPDATE app_settings SET approvals='{"enabled":true}', renewals_enabled=true, currency='TRY'`);
  const [salesBoss, opsBoss] = [await app.login('Portal'), await app.login('Portal')];
  await org.addDepartment('Sales', salesBoss.emp.id);
  await org.addDepartment('Ops', opsBoss.emp.id);
  await query("UPDATE employees SET department='Sales' WHERE id=$1", [salesBoss.emp.id]);
  await query("UPDATE employees SET department='Ops' WHERE id=$1", [opsBoss.emp.id]);
  const owner = await app.login('Owner');
  const po = async (body, status = 200, who = owner) => {
    const res = await call(who, 'POST', '/api/dashboard/purchases', body);
    assert.equal(res.status, status, JSON.stringify(res.body));
    return status === 200 ? res.body.data : res.body;
  };
  for (const department of ['Sales', 'Ops']) await po({ action: 'budget', department, year: new Date().getFullYear(), currency: 'TRY', amount: 1000 });
  const move = (person, department) => query('UPDATE employees SET department=$2 WHERE id=$1', [person.id, department]);
  const held = async (department) => {
    const [asset, holder] = [await db.makeAsset(), await db.makeEmployee({ department })];
    await query("UPDATE assets SET status='Assigned',current_employee_id=$2,current_employee_name='H' WHERE id=$1", [asset.id, holder.id]);
    return asset;
  };
  const items = async (who = owner) => (await call(who, 'GET', '/api/dashboard/purchases')).body.data.items;
  const item = async (id, who) => (await items(who)).find((p) => p.id === id);
  const waiting = async (who) => (await call(who, 'GET', '/api/me/approvals/pending')).body.data;
  const quote = (id) => po({ action: 'quote', id, vendor: 'V', total: 100, currency: 'TRY' });
  const forDevices = async (department, count = 1) => {
    const assets = [];
    for (let i = 0; i < count; i += 1) assets.push(await held(department));
    const { drafts: [{ id }] } = await po({ action: 'renew', item: 'Laptop', assetIds: assets.map((a) => a.id) });
    await quote(id);
    return { id, assets };
  };

  await t.test('another department cannot ask for, approve or see it', async () => {
    const { id } = await forDevices('Sales');
    const outsider = await db.makeEmployee({ department: 'Ops' });
    for (const action of ['preview', 'submit']) {
      const refused = await po({ action, id, index: 0, requester: outsider.id }, 400);
      assert.equal(refused.details.code, 'requester_department');
      assert.equal(refused.details.value, 'Sales');
      assert.equal(refused.details.balance, undefined);
    }
    assert.deepEqual([(await waiting(opsBoss)).length, (await waiting(salesBoss)).length], [0, 0]);
    const insider = await db.makeEmployee({ department: 'Sales' });
    await po({ action: 'submit', id, index: 0, requester: insider.id });
    assert.equal((await waiting(opsBoss)).length, 0);
    assert.equal((await waiting(salesBoss))[0].balance.department, 'Sales');
  });

  await t.test('moving after the draft: the submission is checked again', async () => {
    const { id } = await forDevices('Sales');
    const person = await db.makeEmployee({ department: 'Sales' });
    await po({ action: 'preview', id, index: 0, requester: person.id });
    await move(person, 'Ops');
    assert.equal((await po({ action: 'submit', id, index: 0, requester: person.id }, 400)).details.code, 'requester_department');
    assert.equal((await item(id)).approvalId, null);
  });

  await t.test('moving while it is being submitted changes nothing halfway', async () => {
    const approvals = require('../../src/providers/postgres/approvalService');
    const create = approvals.createRequest;
    const attempt = async (id, person) => {
      // After the approvers were found, before the purchase is written.
      t.mock.method(approvals, 'createRequest', async (...args) => { const plan = await create(...args); await move(person, 'Ops'); return plan; });
      const refused = await po({ action: 'submit', id, index: 0, requester: person.id }, 409);
      approvals.createRequest.mock.restore();
      assert.equal(refused.details.code, 'purchase_route_changed');
      assert.equal((await item(id)).approvalId, null);
    };
    await attempt((await forDevices('Sales')).id, await db.makeEmployee({ department: 'Sales' }));
    const { id } = await po({ action: 'create', item: 'Chair', quantity: 1 });
    await quote(id);
    await attempt(id, await db.makeEmployee({ department: 'Sales' }));
  });

  await t.test('moving after the submission: the asked department still pays and decides', async () => {
    const person = await db.makeEmployee({ department: 'Sales' });
    const { id } = await po({ action: 'create', item: 'Desk', quantity: 1 });
    await quote(id);
    await po({ action: 'submit', id, index: 0, requester: person.id });
    await move(person, 'Ops');
    assert.equal((await waiting(opsBoss)).length, 0);
    const request = (await waiting(salesBoss)).find((a) => a.payload.purchaseId === id);
    assert.equal(request.balance.department, 'Sales');
    assert.equal((await call(salesBoss, 'POST', `/api/me/approvals/${request.id}/decide`, { decision: 'approved' })).status, 200);
    await po({ action: 'order', id });
    assert.equal((await item(id)).department, 'Sales');
  });

  await t.test('an approver sees only the budget of a department that is theirs', async () => {
    // The manager of the person asking sits elsewhere: still their own team's budget.
    const direct = await app.login('Portal');
    await query("UPDATE employees SET department='Board' WHERE id=$1", [direct.emp.id]);
    const person = await db.makeEmployee({ department: 'Sales' });
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [person.id, direct.emp.id]);
    const { id } = await po({ action: 'create', item: 'Lamp', quantity: 1 });
    await quote(id);
    await po({ action: 'submit', id, index: 0, requester: person.id });
    const seen = async () => (await waiting(direct)).find((a) => a.payload.purchaseId === id);
    assert.equal((await seen()).balance.department, 'Sales');
    // Once that person leaves, Sales is no longer theirs; the request itself stays.
    await move(person, 'Ops');
    assert.equal((await seen()).balance ?? null, null);
    assert.ok(await seen());
  });

  await t.test('devices behind a purchase follow the asset permission', async () => {
    const { id, assets } = await forDevices('Sales', 2);
    const person = await db.makeEmployee({ department: 'Sales' });
    await po({ action: 'submit', id, index: 0, requester: person.id });
    const request = (await waiting(salesBoss)).find((a) => a.payload.purchaseId === id);
    await call(salesBoss, 'POST', `/api/me/approvals/${request.id}/decide`, { decision: 'approved' });
    await po({ action: 'order', id });
    const buyer = (...grants) => app.group([['dashboard', 'read'], ['procurement', 'manage'], ...grants]).then((groupId) => app.login('Helpdesk', { groupId }));
    const tags = assets.map((a) => a.asset_tag);
    const blind = await buyer(['asset', 'create']);
    const narrow = await buyer(['asset', 'read', 'department', ['Ops']]);
    for (const who of [blind, narrow]) {
      const { renewals } = await item(id, who);
      assert.deepEqual(renewals.map((r) => r.assetId).sort(), assets.map((a) => a.id).sort(), 'the number and the choice stay');
      assert.ok(renewals.every((r) => r.tag === null && r.model === null));
    }
    const refused = await po({ action: 'receive', id, units: 1, invoice: 'I', brand: 'A', model: 'B', category: 'Laptop', serials: ['REQ-1'] }, 400, blind);
    assert.equal(refused.details.code, 'renewal_choose_replaced');
    assert.ok(tags.every((tag) => !JSON.stringify(refused).includes(tag)));
    const { renewals } = await item(id, await buyer(['asset', 'read', 'department', ['Sales']]));
    assert.deepEqual(renewals.map((r) => r.tag).sort(), [...tags].sort());
    assert.deepEqual(Object.keys(renewals[0]).sort(), ['assetId', 'model', 'replacedAt', 'replacedBy', 'tag']);
  });

  await t.test('the department shown on a device does not open it to a department-bound group', async () => {
    const asset = await held('Sales');
    const groupId = await app.group([['asset', 'read'], ['asset', 'update', 'department', ['Sales']], ['asset', 'unassign', 'department', ['Sales']]]);
    const bound = await app.login('Helpdesk', { groupId });
    assert.equal((await call(bound, 'GET', '/api/assets/' + asset.id)).body.data.department, 'Sales');
    assert.equal((await call(bound, 'PUT', '/api/assets/' + asset.id, { notes: 'x' })).status, 403);
    assert.equal((await call(bound, 'POST', `/api/assets/${asset.id}/return`, {})).status, 403);
  });
});
