'use strict';
// 008: many ageing devices in one draft, and what happens to them on delivery.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./helpers/db');

test('devices renewed through purchasing (008)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { query, call } = app;
  const org = require('../../src/providers/postgres/orgService');
  await query(`UPDATE app_settings SET approvals='{"enabled":true}', renewals_enabled=true, currency='TRY'`);
  const boss = await app.login('Portal');
  await org.addDepartment('Sales', boss.emp.id);
  await org.addDepartment('Ops', boss.emp.id);
  const owner = await app.login('Owner');
  const requester = await db.makeEmployee({ department: 'Sales' });
  const fromOps = await db.makeEmployee({ department: 'Ops' });
  let n = 0;

  const po = async (body, status = 200, who = owner) => {
    const res = await call(who, 'POST', '/api/dashboard/purchases', body);
    assert.equal(res.status, status, JSON.stringify(res.body));
    return status === 200 ? res.body.data : res.body;
  };
  const list = async (who = owner) => (await call(who, 'GET', '/api/dashboard/purchases')).body.data;
  const item = async (id) => (await list()).items.find((p) => p.id === id);
  const old = async (department, extra = {}) => {
    const asset = await db.makeAsset(extra);
    await query("UPDATE assets SET purchase_date=now()-interval '10 years' WHERE id=$1", [asset.id]);
    if (department) {
      const holder = await db.makeEmployee({ department });
      await query("UPDATE assets SET status='Assigned',current_employee_id=$2,current_employee_name='H' WHERE id=$1", [asset.id, holder.id]);
      await query('UPDATE employees SET active_asset_count=1 WHERE id=$1', [holder.id]);
      asset.holder = holder.id;
    }
    return asset;
  };
  const renew = (assets, extra = {}, status = 200, who = owner) =>
    po({ action: 'renew', item: 'New laptop', assetIds: assets.map((a) => a.id), ...extra }, status, who);
  const ordered = async (id, who = requester, total = 900) => {
    await po({ action: 'quote', id, vendor: 'Supply', total, currency: 'TRY' });
    await po({ action: 'submit', id, index: 0, requester: who.id });
    const { approvalId } = await item(id);
    const res = await call(boss, 'POST', `/api/me/approvals/${approvalId}/decide`, { decision: 'approved' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await po({ action: 'order', id });
  };
  const receive = (id, units, extra = {}, status = 200) => po({
    action: 'receive', id, units, invoice: 'INV', brand: 'Acme', model: 'One', category: 'Laptop',
    serials: Array.from({ length: units }, () => 'REN-' + String(++n).padStart(4, '0')), ...extra,
  }, status);
  const asset = async (id) => (await call(owner, 'GET', '/api/assets/' + id)).body.data;
  const renewalList = async () => (await call(owner, 'GET', '/api/assets/renewals')).body.data;

  await t.test('one draft per department; devices without one are asked about', async () => {
    const a = await old('Sales'), b = await old('Sales'), c = await old('Ops'), stock = await old(null);
    const refused = await renew([a, b, c, stock], {}, 400);
    assert.equal(refused.details.code, 'renewal_department_required');
    assert.deepEqual(refused.details.assets.map((x) => x.id), [stock.id]);
    assert.equal((await query('SELECT 1 FROM purchase_drafts')).rowCount, 0);
    assert.equal((await renew([stock], { departments: { [stock.id]: 'Nowhere' } }, 400)).details.code, 'name_missing');
    assert.equal((await renew([a], { departments: { [a.id]: 'Ops' } }, 400)).details.code, 'renewal_department_fixed');

    const { drafts } = await renew([a, b, c, stock], { departments: { [stock.id]: 'Ops' } });
    assert.deepEqual(drafts.map((d) => [d.department, d.quantity]), [['Ops', 2], ['Sales', 2]]);
    const sales = await item(drafts[1].id);
    assert.equal(sales.quantity, 2);
    assert.deepEqual(sales.renewals.map((r) => r.assetId).sort(), [a.id, b.id].sort());
    assert.equal((await asset(a.id)).renewal.state, 'draft');
    // The lists filter by department and ask for one only where it is missing.
    const listed = (await call(owner, 'GET', '/api/assets?limit=200')).body.data.items;
    assert.deepEqual([a, c, stock].map((x) => listed.find((y) => y.id === x.id).department), ['Sales', 'Ops', null]);

    // The devices decide whose money it is; only someone from there can ask for it.
    await po({ action: 'quote', id: sales.id, vendor: 'V', total: 10, currency: 'TRY' });
    assert.equal((await po({ action: 'preview', id: sales.id, index: 0, requester: fromOps.id }, 400)).details.code, 'requester_department');
    const preview = await po({ action: 'preview', id: sales.id, index: 0, requester: requester.id });
    assert.equal(preview.department, 'Sales');
    await po({ action: 'submit', id: sales.id, index: 0, requester: requester.id });
    assert.equal((await item(sales.id)).department, 'Sales');
  });

  await t.test('a device is in one open draft at a time, whichever door is used', async () => {
    const a = await old('Sales'), b = await old('Sales');
    const legacy = () => call(owner, 'POST', '/api/dashboard/purchases', { action: 'create', item: 'One', quantity: 1, renewalAssetId: a.id })
      .then((r) => { if (r.status !== 200) throw new Error(String(r.status)); return r.body.data; });
    const { ok, failed } = await db.race([() => renew([a, b]), () => renew([b, a]), legacy, () => renew([a])]);
    assert.equal(ok.length, 1);
    assert.equal(failed.length, 3);
    const { rows } = await query('SELECT count(*)::int n FROM purchase_renewals WHERE asset_id=$1', [a.id]);
    assert.equal(rows[0].n, 1);
    const { rows: [link] } = await query('SELECT draft_id FROM purchase_renewals WHERE asset_id=$1', [a.id]);
    const again = await renew([a], {}, 409);
    assert.equal(again.details.code, 'renewal_in_draft');
    await po({ action: 'cancel', id: link.draft_id });
    assert.equal((await asset(a.id)).renewal, null);
    await renew([a]);
  });

  await t.test('sold devices, repeats and other people\'s devices are refused', async () => {
    const a = await old('Sales'), gone = await old(null, { status: 'Sold' });
    assert.equal((await renew([gone], { departments: { [gone.id]: 'Ops' } }, 400)).details.code, 'renewal_closed');
    await renew([a, a], {}, 400);
    await renew([], {}, 400);
    const narrow = await app.login('Helpdesk', { groupId: await app.group([
      ['dashboard', 'read'], ['procurement', 'manage'], ['asset', 'read', 'department', ['Ops']]]) });
    await renew([a], {}, 403, narrow);
    await renew([await old('Ops')], {}, 200, narrow);
  });

  await t.test('part of an order: the receiver names the devices being replaced', async () => {
    const three = [await old('Sales'), await old('Sales'), await old('Sales')];
    const { drafts: [{ id }] } = await renew(three);
    await ordered(id);
    assert.equal((await asset(three[0].id)).renewal.state, 'ordered');
    assert.equal((await receive(id, 2, {}, 400)).details.code, 'renewal_choose_replaced');
    await receive(id, 2, { replaces: [three[2].id] }, 400);
    await receive(id, 2, { replaces: [three[2].id, three[2].id] }, 400);
    await receive(id, 2, { replaces: [three[2].id, (await old('Ops')).id] }, 400);
    assert.equal((await item(id)).receivedQuantity, 0);

    await receive(id, 2, { replaces: [three[2].id, three[0].id] });
    const { rows } = await query(`SELECT r.asset_id,a.serial_number FROM purchase_renewals r JOIN assets a ON a.id=r.replaced_by
      WHERE r.draft_id=$1 ORDER BY a.serial_number`, [id]);
    assert.deepEqual(rows.map((r) => r.asset_id), [three[2].id, three[0].id]);
    const ids = (await renewalList()).assets.map((a) => a.id);
    assert.ok(!ids.includes(three[0].id) && ids.includes(three[1].id));
    assert.equal((await renewalList()).assets.find((a) => a.id === three[1].id).renewal.state, 'ordered');
    assert.equal((await renew([three[0]], {}, 409)).details.code, 'renewal_in_draft');
    await receive(id, 1); // one left on both sides, nothing to choose
    assert.ok((await item(id)).receivedAt);
    assert.equal((await query('SELECT 1 FROM purchase_renewals WHERE draft_id=$1 AND replaced_at IS NULL', [id])).rowCount, 0);
  });

  await t.test('the older one-device call still works and carries its department', async () => {
    const a = await old('Sales'), stock = await old(null);
    const create = (x) => po({ action: 'create', item: 'One', quantity: 1, renewalAssetId: x.id });
    const { id } = await create(a);
    assert.equal((await item(id)).department, 'Sales');
    await ordered(id);
    assert.equal((await item(id)).department, 'Sales');
    await po({ action: 'receive', id, units: 1, invoice: 'INV', assetTag: a.asset_tag }, 400);
    await po({ action: 'receive', id, units: 1, invoice: 'INV', assetTag: (await db.makeAsset()).asset_tag });
    assert.equal((await asset(a.id)).renewal.state, 'replaced');
    const second = await create(stock); // no device department: the requester's, as before
    await ordered(second.id, fromOps);
    assert.equal((await item(second.id)).department, 'Ops');
  });

  await t.test('two receipts at once cannot replace the same device', async () => {
    const pair = [await old('Sales'), await old('Sales')];
    const { drafts: [{ id }] } = await renew(pair);
    await ordered(id);
    const { ok } = await db.race([1, 2].map(() => () => receive(id, 1, { replaces: [pair[0].id] })));
    assert.equal(ok.length, 1);
    assert.equal((await item(id)).receivedQuantity, 1);
  });

  await t.test('assign the new one, take the old one back, dispose: the existing flows close it', async () => {
    const a = await old('Sales');
    const { drafts: [{ id }] } = await renew([a]);
    await ordered(id);
    await receive(id, 1);
    const step = async () => (await list()).replacements.find((r) => r.assetId === a.id);
    let row = await step();
    assert.equal(row.nextStep, 'assign');
    assert.equal(row.holderId, a.holder);
    const { executeHandover } = require('../../src/providers/postgres/handoverService');
    await executeHandover({ employeeId: a.holder, items: [{ assetId: row.newAssetId }] }, owner.user);
    assert.equal((await step()).nextStep, 'return');
    assert.equal((await call(owner, 'POST', `/api/assets/${a.id}/return`, {})).status, 200);
    assert.equal((await step()).nextStep, 'dispose');
    await query("UPDATE assets SET status='Scrap' WHERE id=$1", [a.id]);
    assert.equal(await step(), undefined);
  });

  await t.test('names in the closing list follow the asset permission', async () => {
    const a = await old('Sales');
    const { drafts: [{ id }] } = await renew([a]);
    await ordered(id);
    await receive(id, 1);
    const blind = await app.login('Helpdesk', { groupId: await app.group([['dashboard', 'read'], ['procurement', 'manage']]) });
    assert.deepEqual((await list(blind)).replacements, []);
  });

  await t.test('one definition of due: the panel, the list and the renewal list agree', async () => {
    const dashboard = require('../../src/providers/postgres/dashboardService');
    const due = async () => {
      const items = (await call(owner, 'GET', '/api/assets?limit=2000')).body.data.items.filter((a) => a.renewalDue).map((a) => a.id).sort();
      const panel = JSON.stringify(await dashboard.getDashboardStats(owner.user));
      const count = (key) => Number(new RegExp(`"${key}":(\\d+)`).exec(panel)[1]);
      const renewals = (await renewalList()).assets.filter((a) => a.due).map((a) => a.id).sort();
      return { items, renewals, panel: count('eolOverdueCount') + count('eolSoonCount') };
    };
    const soon = await old(null);
    await query("UPDATE assets SET purchase_date=now()-interval '1 day'*(30.4375*95),lifecycle_months=100 WHERE id=$1", [soon.id]);
    const fresh = await old(null);
    await query('UPDATE assets SET purchase_date=now() WHERE id=$1', [fresh.id]);
    const all = await due();
    assert.ok(all.items.includes(soon.id) && !all.items.includes(fresh.id));
    assert.deepEqual(all.renewals, all.items);
    assert.equal(all.panel, all.items.length);
  });

  await t.test('upgrade from 1.24.0 copies the single links and keeps the column', async () => {
    const file = path.join(__dirname, '../../src/providers/postgres/migrations/142_purchase_renewals.sql');
    const [open, done, dropped] = [await old('Sales'), await old('Sales'), await old('Sales')];
    const fresh = await db.makeAsset();
    await query('DROP TABLE purchase_renewals');
    await query('ALTER TABLE purchase_drafts DROP COLUMN device_department');
    await query(`INSERT INTO purchase_drafts(item,quantity,renewal_asset_id,received_at,received_quantity,asset_id,cancelled_at)
      VALUES('open',1,$1,null,0,null,null),('done',1,$2,now(),1,$4,null),('again',1,$2,null,0,null,null),('dropped',1,$3,null,0,null,now())`,
    [open.id, done.id, dropped.id, fresh.id]);
    const before = (await query('SELECT * FROM purchase_drafts ORDER BY id')).rows;
    await query(fs.readFileSync(file, 'utf8'));
    await query(fs.readFileSync(file, 'utf8')); // harmless when repeated
    const link = async (id) => (await query(`SELECT p.item,r.replaced_by,r.replaced_at IS NOT NULL replaced,r.released_at IS NOT NULL released
      FROM purchase_renewals r JOIN purchase_drafts p ON p.id=r.draft_id WHERE r.asset_id=$1 ORDER BY p.item`, [id])).rows;
    assert.deepEqual(await link(open.id), [{ item: 'open', replaced_by: null, replaced: false, released: false }]);
    assert.deepEqual(await link(done.id), [
      { item: 'again', replaced_by: null, replaced: false, released: false },
      { item: 'done', replaced_by: fresh.id, replaced: true, released: false }]);
    assert.equal((await link(dropped.id))[0].released, true);
    const after = (await query('SELECT * FROM purchase_drafts ORDER BY id')).rows.map(({ device_department, ...p }) => p);
    assert.deepEqual(after, before.map(({ device_department, ...p }) => p));
    assert.equal((await asset(done.id)).renewal.state, 'draft'); // the open draft wins over the old delivery
  });
});
