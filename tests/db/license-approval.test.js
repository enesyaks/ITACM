'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('license assignment is direct unless IT opts into approval', db.skipReason ? { skip: db.skipReason } : {}, async t => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { call, query } = app;
  const it = await app.login('Admin');
  const manager = await app.login('Portal');
  const holder = await app.login('Portal', { managerId: manager.emp.id });
  const configure = enabled => query('UPDATE app_settings SET approvals=$1::jsonb WHERE id=1',
    [JSON.stringify({enabled, policy:{license_assign:['manager']}})]);
  await configure(true);
  const assign = (lic, requestApproval, employeeId = holder.emp.id) =>
    call(it,'POST','/api/licenses/'+lic.id+'/assign',{ employeeId, requestApproval });
  const used = async lic => (await query('SELECT used_seats FROM licenses WHERE id=$1',[lic.id])).rows[0].used_seats;
  const direct = await db.makeLicense();
  assert.equal((await assign(direct)).status,201);
  assert.equal(await used(direct),1);
  assert.equal((await query("SELECT id FROM approval_requests WHERE type='license_assign'")).rowCount,0);
  assert.equal((await assign(direct,true)).status,409);

  const lic = await db.makeLicense();
  const pair = await Promise.all([assign(lic,true),assign(lic,true)]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[202,409]);
  const {request, pendingApproval} = pair.find(r=>r.status===202).body.data;
  assert.equal(pendingApproval,true);
  assert.equal(request.summary,lic.software_name);
  assert.equal(request.requesterName,holder.emp.full_name);
  assert.equal(request.approverEmployeeId,manager.emp.id);
  assert.equal((await assign(lic,false)).status,409);
  assert.equal(await used(lic),0);
  const approved = await call(manager,'POST','/api/me/approvals/'+request.id+'/decide',{decision:'approved'});
  assert.equal(approved.status,200);
  assert.equal(await used(lic),1);

  const blocked = await db.makeLicense();
  assert.equal((await assign(blocked,'true')).status,400);
  assert.equal((await assign(blocked,true,manager.emp.id)).status,409);
  for (const role of ['HR', 'Portal', 'Admin']) {
    const approver = await app.login(role);
    const employee = await app.login('Portal', { managerId: approver.emp.id });
    const result = await assign(await db.makeLicense(), true, employee.emp.id);
    assert.equal(result.status, 202);
    const { id, summary } = result.body.data.request;
    // In-app delivery happens after the assignment transaction commits.
    let notice;
    for (let attempt = 0; attempt < 50 && !notice; attempt++) {
      const feed = await call(approver, 'GET', '/api/me/notifications');
      notice = feed.body.data.items.find(n => n.type === 'approval_request' && n.title === summary);
      if (!notice) await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(notice?.link, '#/approvals?open=' + id, role);
    const route = role === 'Admin' ? '/api/approvals/pending' : '/api/me/approvals/pending';
    assert.ok((await call(approver, 'GET', route)).body.data.some(a => a.id === id));
    assert.ok(!(await call(holder, 'GET', '/api/me/approvals/pending')).body.data.some(a => a.id === id));
  }
  await configure(false);
  assert.equal((await assign(blocked,true)).status,409);
  assert.equal(await used(blocked),0);
  assert.equal((await assign(blocked,false)).status,201);
});
