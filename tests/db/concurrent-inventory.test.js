const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('Concurrent inventory changes', db.skipReason ? { skip: db.skipReason } : {}, async t => {
  await db.setup();
  t.after(() => db.teardown());
  const stock = require('../../src/providers/postgres/consumableService');
  const licenses = require('../../src/providers/postgres/licenseService');
  const assets = require('../../src/providers/postgres/assetService');

  const { query } = require('../../src/providers/postgres/pool');
  await t.test('concurrent dashboard callers retain their own permissions and later reads see commits', async () => {
    const { getDashboardStats } = require('../../src/providers/postgres/dashboardService');
    const [owner, restricted] = await Promise.all([
      getDashboardStats({role:'Owner'}),
      getDashboardStats({role:'Viewer',permissionGroupId:require('node:crypto').randomUUID()}),
    ]);
    assert.ok(owner.fleetValue);
    assert.equal(restricted.fleetValue,null);
    await db.makeAsset();
    assert.equal((await getDashboardStats()).assets.total,owner.assets.total+1);
  });
  await t.test('portal requests recheck employment and logout for every session', async () => {
    const auth = require('../../src/providers/postgres/authProvider');
    const person = await db.makeEmployee();
    const {rows:[user]} = await query(`INSERT INTO users(username,email,password_hash,role)
      SELECT full_name,email,'unused','Portal' FROM employees WHERE id=$1 RETURNING id`,[person.id]);
    const token = require('jsonwebtoken').sign({sub:user.id,jti:require('node:crypto').randomUUID()},
      process.env.JWT_SECRET,{issuer:'itacm',expiresIn:'5m'});
    const session = await auth.verifyToken(token);
    assert.equal(session.uid,user.id);
    await query("UPDATE employees SET status='Inactive' WHERE id=$1",[person.id]);
    await assert.rejects(auth.verifyToken(token),{status:403});
    await query("UPDATE employees SET status='Active' WHERE id=$1",[person.id]);
    await auth.logout(session);
    await assert.rejects(auth.verifyToken(token),{status:401});
  });
  await t.test('stale stock correction cannot undo a receipt', async () => {
    const {id} = await stock.createConsumable({itemName:'Cable', totalStock:0});
    await stock.adjustStock(id,7);
    await assert.rejects(stock.updateConsumable(id,{totalStock:0,expectedStock:0}),{status:409});
    assert.equal((await stock.updateConsumable(id,{itemName:'USB cable'})).totalStock,7);
    assert.equal((await stock.updateConsumable(id,{totalStock:5,expectedStock:7})).totalStock,5);
  });
  await t.test('independent patches merge, stale full forms conflict', async () => {
    const {id} = await db.makeLicense();
    const before = await licenses.getLicense(id);
    await Promise.all([licenses.updateLicense(id,{softwareName:'Office'}),licenses.updateLicense(id,{vendor:'New vendor'})]);
    const after = await licenses.getLicense(id);
    assert.equal(after.softwareName,'Office');
    assert.equal(after.vendor,'New vendor');
    assert.ok(before.editVersion);
    await assert.rejects(licenses.updateLicense(id,{softwareName:'Old',editVersion:before.editVersion}),{status:409});
    await licenses.updateLicense(id,{softwareName:'Latest',editVersion:after.editVersion});
  });
  await t.test('device and employee seats cannot be overbooked or released manually', async () => {
    const {id} = await db.makeLicense({totalSeats:2});
    const device = await db.makeAsset();
    const person = await db.makeEmployee();
    await assets.updateAsset(device.id,{licenseIds:[id]},db.IT_USER);
    await licenses.assignLicense(id,person.id,db.IT_USER);
    await assert.rejects(licenses.adjustSeats(id,1),{status:409});
    await assert.rejects(licenses.adjustSeats(id,-1),{status:409});
    await assert.rejects(licenses.updateLicense(id,{totalSeats:1}),{status:409});
  });
  await t.test('opposite license order on distinct devices does not deadlock', async () => {
    const ids = await Promise.all([1,2].map(async ()=>(await db.makeLicense({totalSeats:6})).id));
    const devices = await Promise.all(Array.from({length:6},()=>db.makeAsset()));
    const results = await Promise.allSettled(devices.map((d,i)=>assets.updateAsset(d.id,{licenseIds:i%2?ids:[...ids].reverse()},db.IT_USER)));
    assert.deepEqual(results.filter(r=>r.status==='rejected').map(r=>r.reason.message),[]);
    for (const id of ids) assert.equal((await licenses.getLicense(id)).linkedAssets,6);
  });
});
