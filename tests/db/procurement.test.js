const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');
test(
  'procurement from low stock to one approved receipt',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const { query } = require('../../src/providers/postgres/pool');
    const po = require('../../src/providers/postgres/procurementService');
    const settings = require('../../src/providers/postgres/settingsService');
    const ops = require('../../src/providers/postgres/operationsService');
    const approvals = require('../../src/providers/postgres/approvalService');
    const org = require('../../src/providers/postgres/orgService');
    await settings.saveSettings({ approvals: { enabled: true } });
    const boss = await db.makeEmployee(),
      emp = await db.makeEmployee({ department: 'QA' });
    await query("INSERT INTO consumables(item_name,total_stock,minimum_stock_alert_level) VALUES ('Toner',2,5)");
    await ops.save({ enabled: true });
    await Promise.all([ops.run(), ops.run()]);
    const { items } = await po.list();
    assert.equal(items.length, 1);
    const { id } = items[0];
    assert.equal(items[0].quantity, 3);
    await po.change({ action: 'quote', id, vendor: 'Supply', total: '250.25', currency: 'TRY' });
    const submit = { action: 'submit', index: 0, requester: emp.id, id };
    await assert.rejects(po.change(submit), /manager/);
    await org.addDepartment('QA', boss.id);
    const finance=await db.makeEmployee();
    await query("UPDATE center_policy SET rules=$1::jsonb WHERE id=1",[JSON.stringify([{employee:finance.id,department:'QA',amount:250,currency:'TRY'}])]);
    await po.change({
      action: 'budget',
      department: 'QA',
      year: new Date().getFullYear(),
      currency: 'TRY',
      amount: 1000,
    });
    await po.change(submit);
    await assert.rejects(po.change({ action: 'order', id }));
    const req = (await po.list()).items[0];
    await approvals.decide(req.approvalId, { decision: 'approved', deciderEmployeeId: boss.id });
    assert.equal((await approvals.getRequest(req.approvalId)).approverEmployeeId,finance.id);
    await assert.rejects(po.change({action:'order',id}));
    await approvals.decide(req.approvalId,{decision:'approved',deciderEmployeeId:finance.id});
    await po.change({action:'revise',id,approvalId:req.approvalId});
    assert.equal((await approvals.getRequest(req.approvalId)).status,'cancelled');
    await assert.rejects(po.change({action:'order',id}));
    await po.change(submit);
    const revision=(await po.list()).items[0];
    assert.notEqual(revision.approvalId,req.approvalId);
    for(const approver of [boss,finance])await approvals.decide(revision.approvalId,{decision:'approved',deciderEmployeeId:approver.id});
    const forecast=(await po.list()).budgets[0];
    assert.equal(+forecast.committed,0);
    assert.equal(+forecast.approvedUnordered,250.25);
    await po.change({ action: 'order', id,expected:'2028-01-19' });
    const deliveries=await require('../../src/providers/postgres/itCalendar').events({role:'Owner'},{start:'2028-01-19',end:'2028-01-19'});
    assert.ok(deliveries.some(e=>e.id===id&&e.kind==='delivery'));
    assert.equal(+(await po.list()).budgets[0].approvedUnordered,0);
    await po.change({action:'receive',units:1,invoice:'PART',id});
    const partial=(await po.list()).items.find(x=>x.id===id);
    assert.equal(partial.receivedQuantity,1);
    assert.equal(partial.receivedAt,null);
    await assert.rejects(po.change({action:'receive',units:3,invoice:'OVER',id}));
    const receive = () => po.change({ action: 'receive', invoice: 'INV1', id });
    const results = await Promise.allSettled([receive(), receive()]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(+(await po.list()).budgets[0].committed, 250.25);
    assert.equal(
      +(await query("SELECT total_stock FROM consumables WHERE item_name='Toner'")).rows[0].total_stock,
      5
    );
  }
);
