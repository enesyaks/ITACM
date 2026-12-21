const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('Purchase draft, routing, independent approval and two tagged deliveries',
  db.skipReason ? { skip: db.skipReason } : {}, async t => {
    await db.setup();
    t.after(() => db.teardown());
    const { query } = require('../../src/providers/postgres/pool');
    const purchase = require('../../src/providers/postgres/procurementService');
    const approval = require('../../src/providers/postgres/approvalService');
    const owner = (await query("SELECT id FROM users WHERE role='Owner'")).rows[0];
    const employee = await db.makeEmployee();
    const manager = await db.makeEmployee({ fullName: 'Team lead' });
    const create = quantity => purchase.change({ action:'create', item:'10079', quantity });
    await assert.rejects(create(0));
    await assert.rejects(create(1.5));
    await assert.rejects(purchase.change({action:'create',quantity:2}));
    const { id } = await create(2);
    const change = (action, fields = {}) => purchase.change({ action, id, ...fields });
    const draft = async () => (await purchase.list()).items.find(row => row.id === id);
    assert.equal((await draft()).item, '10079');
    await assert.rejects(change('order'));
    await change('quote', { vendor:'Supplier', total:1200, currency:'TRY' });
    const year=(await draft()).budgetYear;
    await query("INSERT INTO departments(name) VALUES('IT') ON CONFLICT DO NOTHING");
    for (const [currency,fiscalYear] of [['TRY',year],['USD',year],['TRY',year-1]])
      await purchase.change({action:'budget',department:'IT',year:fiscalYear,currency,amount:50000});
    const balance=async (ordered,planned)=>{
      const {budgets}=await purchase.list();
      for(const b of budgets){
        const matches=b.currency==='TRY' && b.fiscalYear===year && b.department==='IT';
        assert.equal(+b.committed,matches?ordered:0);
        assert.equal(+b.approvedUnordered,matches?planned:0);
      }
      assert.equal(budgets.find(b=>b.currency==='TRY' && b.fiscalYear===year).amount-ordered,50000-ordered);
    };
    await balance(0,0);
    const fields = { requester:employee.id, index:0 };
    await assert.rejects(change('preview',fields));
    await query('UPDATE employees SET manager_employee_id=$1 WHERE id=$2',[manager.id,employee.id]);
    await query("UPDATE app_settings SET approvals='{\"enabled\":true}'");
    assert.deepEqual((await change('preview',fields)).steps,[['Team lead']]);
    assert.equal((await change('preview',fields)).department,'IT');
    assert.equal((await draft()).approvalId,null);
    await change('submit',fields);
    await assert.rejects(change('submit',fields));
    const request = (await draft()).approvalId;
    const decide = deciderEmployeeId => approval.decide(request,{
      deciderEmployeeId,decision:'approved',deciderUserId:owner.id,deciderName:'Team lead',
    });
    await assert.rejects(decide(employee.id));
    await balance(0,0);
    await decide(manager.id);
    await balance(0,1200);
    await assert.rejects(change('order',{approvalId:employee.id}));
    await change('order',{approvalId:request});
    await balance(1200,0);
    const first = await db.makeAsset(), second = await db.makeAsset();
    const receive = (asset,units=1) => change('receive',{units,invoice:'A-1',assetTag:asset.asset_tag});
    await assert.rejects(receive(first,2));
    await assert.rejects(change('receive',{units:1,invoice:'Empty'}),/Asset required/);
    for (const status of ['Sold','Assigned','In Repair','Scrap','Reserved']) {
      const unavailable=await db.makeAsset({status});
      await assert.rejects(receive(unavailable),/unavailable/);
    }
    await receive(first);
    await balance(1200,0);
    await assert.rejects(receive(first),/already received/);
    assert.equal((await draft()).receivedQuantity,1);
    await receive(second);
    await balance(1200,0);
    assert.equal((await draft()).receivedQuantity,2);
    assert.ok((await draft()).receivedAt);
    await assert.rejects(receive(second));
    const batchId=(await create(4)).id;
    const batch=(action,fields={})=>purchase.change({action,id:batchId,...fields});
    await batch('quote',{vendor:'Vendor',total:900,currency:'TRY'});
    await batch('submit',fields);
    const approvalId=(await purchase.list()).items.find(x=>x.id===batchId).approvalId;
    await approval.decide(approvalId,{decision:'approved',deciderEmployeeId:manager.id});
    await batch('order');
    const input={invoice:'INV',brand:'TEST',model:'M1',category:'Monitor',location:'Depot',warranty:'2030-01-01'};
    const deliver=(serials,extra={})=>batch('receive',{...input,serials,...extra});
    await assert.rejects(deliver(['QA1',' qa1 ']));
    await assert.rejects(deliver(['ITACPRO|ASSET|IT-1234']));
    await assert.rejects(deliver([' ']));
    await assert.rejects(deliver(['QA1'],{assetTag:first.asset_tag}));
    await assert.rejects(deliver(['QA1','QA2'],{units:3}));
    await assert.rejects(deliver(['QA1','QA2'],{category:'Server'}));
    await assert.rejects(deliver(['QA1','QA2','QA3','QA4','QA5']));
    const rid=require('node:crypto').randomUUID();
    await deliver([' QA1 ','QA2'],{requestId:rid});
    await assert.rejects(deliver(['QA3','qa2']));
    await assert.rejects(deliver(['QA3'],{requestId:rid}),/already recorded/);
    assert.equal((await query("select count(*)::int n from assets where serial_number='QA3'")).rows[0].n,0);
    const results=await Promise.allSettled([deliver(['QA3','QA4']),deliver(['QA5','QA6'])]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    const received=(await purchase.list()).items.find(x=>x.id===batchId);
    assert.ok(received.receivedAt);
    assert.equal(received.receivedQuantity,4);
    assert.equal(new Set(received.receipts.map(x=>x.tag)).size,4);
    const records=await query(`SELECT a.* FROM purchase_receipts r JOIN assets a ON r.asset_id=a.id
      JOIN asset_history h ON h.asset_id=a.id AND h.action_type='created' WHERE r.draft_id=$1`,[batchId]);
    assert.equal(records.rows.length,4);
    for(const row of records.rows){
      assert.equal(row.status,'In Stock');
      assert.ok(row.company_id && row.warranty_end_date && row.purchase_date);
      assert.equal(row.location,'Depot');
      assert.ok(row.qr_code_string.endsWith(row.asset_tag));
    }
    const bulk=(await create(100)).id;
    const op=(action,values={})=>purchase.change({action,id:bulk,...values});
    await op('quote',{vendor:'Bulk',total:10000,currency:'TRY'});
    await op('submit',fields);
    const req=(await purchase.list()).items.find(x=>x.id===bulk).approvalId;
    await approval.decide(req,{decision:'approved',deciderEmployeeId:manager.id});
    await op('order');
    const serials=Array.from({length:100},(_,i)=>'BATCH-'+i);
    const [normal]=await Promise.all([
      require('../../src/providers/postgres/assetService').createAsset({...input,serialNumber:'NORMAL'}),
      op('receive',{...input,serials})
    ]);
    const all=(await purchase.list()).items.find(x=>x.id===bulk);
    assert.equal(all.receivedQuantity,100);
    assert.equal(new Set([normal.assetTag,...all.receipts.map(r=>r.tag)]).size,101);
  });
