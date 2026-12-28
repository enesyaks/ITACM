'use strict';
// 023: a received device carries the price that was paid for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('purchase price reaches the received device (023)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const po = require('../../src/providers/postgres/procurementService');
  const boss = await db.makeEmployee(), emp = await db.makeEmployee();
  await query("UPDATE app_settings SET currency='TRY' WHERE id=1");
  let n = 0;

  // An approved, ordered purchase; the approval steps have their own test.
  const ordered = async (quantity, total, currency = 'TRY') => {
    const { id } = await po.change({ action: 'create', item: 'Laptop', quantity });
    await po.change({ action: 'quote', id, vendor: 'Supply', total, currency });
    const { rows: [a] } = await query(`INSERT INTO approval_requests(type,status,requester_employee_id,approver_employee_id)
      VALUES('purchase_request','approved',$1,$2) RETURNING id`, [emp.id, boss.id]);
    await query('UPDATE purchase_drafts SET selected=0,approval_id=$2,ordered_at=now() WHERE id=$1', [id, a.id]);
    return id;
  };
  const receive = (id, count) => po.change({
    action: 'receive', id, units: count, invoice: 'INV', brand: 'Acme', model: 'One', category: 'Laptop',
    serials: Array.from({ length: count }, () => 'PRICE-' + ++n),
  }, null);
  const link = (id, assetTag) => po.change({ action: 'receive', id, units: 1, invoice: 'INV', assetTag }, null);
  const costs = async (id) => (await query(`SELECT a.cost FROM purchase_receipts r JOIN assets a ON a.id=r.asset_id
    WHERE r.draft_id=$1 ORDER BY a.asset_tag`, [id])).rows.map((r) => r.cost);
  const existing = async (cost) => (await query(`INSERT INTO assets(asset_tag,serial_number,brand,model,category,cost,qr_code_string)
    VALUES($1,$1,'Acme','Old','Laptop',$2,$1) RETURNING id,asset_tag`, ['OLD-' + ++n, cost])).rows[0];
  const cost = async (id) => (await query('SELECT cost FROM assets WHERE id=$1', [id])).rows[0].cost;
  const notes = async (id) => (await query(`SELECT notes FROM asset_history WHERE asset_id=$1 AND action_type='updated'`, [id])).rows.map((r) => r.notes);

  await t.test('the total is shared out and the last device takes the cents', async () => {
    const id = await ordered(3, '100.00');
    await receive(id, 3);
    assert.deepEqual(await costs(id), ['33.33', '33.33', '33.34']);
  });
  await t.test('partial deliveries still add up to the total', async () => {
    const id = await ordered(3, '100.01');
    await receive(id, 2);
    assert.deepEqual(await costs(id), ['33.33', '33.33']);
    await receive(id, 1);
    assert.deepEqual(await costs(id), ['33.33', '33.33', '33.35']);
  });
  await t.test('an existing device without a price gets it, with a history line', async () => {
    const asset = await existing(0), id = await ordered(1, '2500.50');
    await link(id, asset.asset_tag);
    assert.equal(await cost(asset.id), '2500.50');
    assert.match((await notes(asset.id)).join(), /2500\.50 TRY/);
  });
  await t.test('a price somebody typed is kept', async () => {
    const asset = await existing(1999.99), id = await ordered(1, '2500');
    await link(id, asset.asset_tag);
    assert.equal(await cost(asset.id), '1999.99');
  });
  await t.test('another currency is noted, never converted', async () => {
    const id = await ordered(2, '1001.01', 'USD');
    await receive(id, 1);
    const asset = await existing(0);
    await link(id, asset.asset_tag);
    const { rows: [first] } = await query("SELECT asset_id FROM purchase_receipts WHERE draft_id=$1 AND asset_id<>$2", [id, asset.id]);
    assert.equal(await cost(first.asset_id), '0.00');
    assert.equal(await cost(asset.id), '0.00');
    assert.match((await notes(first.asset_id)).join(), /500\.50 USD/);
    assert.match((await notes(asset.id)).join(), /500\.51 USD/);
  });
  await t.test('a price too large for the cost column does not block the delivery', async () => {
    const id = await ordered(1, '20000000000');
    await receive(id, 1);
    assert.deepEqual(await costs(id), ['0.00']);
  });
});
