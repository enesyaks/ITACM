'use strict';
// 008: one budget balance, the same figure on the quote, the approval and the order.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('budget balance and who may set a budget (008)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { query, call } = app;
  const org = require('../../src/providers/postgres/orgService');
  const year = (await query('SELECT extract(year FROM now())::int AS y')).rows[0].y;
  await query(`UPDATE app_settings SET approvals='{"enabled":true}', renewals_enabled=true, currency='TRY'`);
  for (const name of ['Sales', 'Ops', 'Finance', 'Old', 'New']) await org.addDepartment(name);

  const owner = await app.login('Owner');
  const boss = await app.login('Portal');
  await query("UPDATE departments SET manager_employee_id=$1 WHERE name IN ('Sales','Ops')", [boss.emp.id]);
  const person = (department) => db.makeEmployee({ department });
  const seller = await person('Sales');
  const buyers = await app.group([['dashboard', 'read'], ['procurement', 'manage']]);
  const buyer = await app.login('Helpdesk', { groupId: buyers });
  const admin = await app.login('Admin');

  const po = async (who, body, status = 200) => {
    const res = await call(who, 'POST', '/api/dashboard/purchases', body);
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const budgets = async (who = owner) => (await call(who, 'GET', `/api/dashboard/budgets?year=${year}`)).body.data;
  const row = async (department, currency = 'TRY') =>
    (await budgets()).rows.find((r) => r.department === department && r.currency === currency);
  const item = async (id) => (await call(owner, 'GET', '/api/dashboard/purchases')).body.data.items.find((p) => p.id === id);
  const setBudget = (department, amount, currency = 'TRY', who = buyer) =>
    call(who, 'POST', '/api/dashboard/budgets', { department, year, currency, amount });
  const quoted = async (total, currency = 'TRY') => {
    const { id } = await po(buyer, { action: 'create', item: 'Chair', quantity: 2 });
    await po(buyer, { action: 'quote', id, vendor: 'Supply', total, currency });
    return id;
  };
  const approve = async (id) => {
    const { approvalId } = await item(id);
    const res = await call(boss, 'POST', `/api/me/approvals/${approvalId}/decide`, { decision: 'approved' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };
  const pick = (b) => ({ budget: b.budget, remaining: b.remaining, after: b.after, over: b.over });

  await t.test('quote, approval and order carry one and the same balance', async () => {
    assert.equal((await setBudget('Sales', 1000)).status, 200);
    const id = await quoted(300);
    const preview = await po(buyer, { action: 'preview', id, index: 0, requester: seller.id });
    const expected = { budget: 1000, remaining: 1000, after: 700, over: false };
    assert.equal(preview.balance.department, 'Sales');
    assert.deepEqual(pick(preview.balance), expected);

    assert.deepEqual(pick((await po(buyer, { action: 'submit', id, index: 0, requester: seller.id })).balance), expected);
    let sales = await row('Sales');
    assert.deepEqual([sales.pending, sales.approved, sales.ordered, sales.available], [300, 0, 0, 1000]);

    const waiting = (await call(boss, 'GET', '/api/me/approvals/pending')).body.data;
    assert.deepEqual(pick(waiting.find((a) => a.payload.purchaseId === id).balance), expected);
    assert.deepEqual(pick((await approve(id)).balance), expected);
    assert.deepEqual(pick((await item(id)).balance), expected);
    sales = await row('Sales');
    assert.deepEqual([sales.pending, sales.approved, sales.ordered, sales.available], [0, 300, 0, 700]);

    assert.deepEqual(pick((await po(buyer, { action: 'order', id })).balance), expected);
    sales = await row('Sales');
    assert.deepEqual([sales.pending, sales.approved, sales.ordered, sales.actual, sales.available], [0, 0, 300, 0, 700]);
  });

  await t.test('two purchases waiting together are visible to each other', async () => {
    await setBudget('Ops', 500);
    const operator = await person('Ops');
    const first = await quoted(400), second = await quoted(400);
    await po(buyer, { action: 'submit', id: first, index: 0, requester: operator.id });
    const { balance } = await po(buyer, { action: 'preview', id: second, index: 0, requester: operator.id });
    assert.equal(balance.pending, 400);
    assert.equal(balance.after, 100);
    assert.equal(balance.afterPending, -300);
    await po(buyer, { action: 'submit', id: second, index: 0, requester: operator.id });
    await approve(first);
    await approve(second);
    // The order is worked out again and only warns.
    assert.equal((await po(buyer, { action: 'order', id: first })).balance.over, true);
    const late = await po(buyer, { action: 'order', id: second });
    assert.deepEqual(pick(late.balance), { budget: 500, remaining: 100, after: -300, over: true });
  });

  await t.test('orders placed at the same moment do not both miss the other', async () => {
    await setBudget('Finance', 500);
    const clerk = await person('Finance');
    await query("UPDATE departments SET manager_employee_id=$1 WHERE name='Finance'", [boss.emp.id]);
    const ids = [];
    for (let i = 0; i < 2; i += 1) {
      const id = await quoted(200);
      await po(buyer, { action: 'submit', id, index: 0, requester: clerk.id });
      await approve(id);
      ids.push(id);
    }
    const placed = await Promise.all(ids.map((id) => po(buyer, { action: 'order', id })));
    assert.deepEqual(placed.map((p) => p.balance.after), [100, 100]);
    assert.deepEqual(placed.map((p) => p.balance.ordered).sort(), [0, 200]);
  });

  await t.test('currencies stay apart and no budget is not a zero budget', async () => {
    const id = await quoted(50, 'USD');
    const { balance } = await po(buyer, { action: 'preview', id, index: 0, requester: seller.id });
    assert.deepEqual(pick(balance), { budget: null, remaining: null, after: null, over: false });
    assert.equal((await row('Sales')).available, 700);
  });

  await t.test('writing goes with purchasing, or with an unrestricted Admin', async () => {
    assert.equal((await setBudget('Sales', 1000, 'TRY', admin)).status, 200);
    assert.equal((await call(admin, 'POST', '/api/assets/renewals/budget', { department: 'Sales', year, currency: 'TRY', amount: 1000 })).status, 200);
    assert.equal((await call(admin, 'GET', '/api/dashboard/purchases')).status, 403);
    assert.equal((await call(admin, 'POST', '/api/dashboard/purchases', { action: 'create', item: 'X', quantity: 1 })).status, 403);
    assert.equal((await setBudget('Sales', 1000, 'TRY', await app.login('Helpdesk'))).status, 403);
    assert.equal((await setBudget('Sales', 1, 'TRY', boss)).status, 403);
    const narrowed = await app.login('Admin', { groupId: await app.group([['dashboard', 'read'], ['asset', 'read']]) });
    assert.equal((await setBudget('Sales', 1, 'TRY', narrowed)).status, 403);
    assert.equal((await budgets(buyer)).canEdit, true);
  });

  await t.test('a shared manager reads only their department and cannot write', async () => {
    const { rows: [d] } = await query("SELECT id FROM departments WHERE name='Sales'");
    assert.equal((await call(boss, 'GET', `/api/me/renewals/report?year=${year}`)).status, 403);
    await query('INSERT INTO renewal_access(user_id,employee_id,department_id) VALUES($1,$2,$3)', [boss.id, boss.emp.id, d.id]);
    const { status, body } = await call(boss, 'GET', `/api/me/renewals/report?year=${year}`);
    assert.equal(status, 200);
    assert.deepEqual([...new Set(body.data.rows.map((r) => r.department))], ['Sales']);
    assert.ok(body.data.rows.every((r) => r.items.length === 0));
  });

  await t.test('an approval shows its budget to the approver, not to every Admin', async () => {
    const id = await quoted(10);
    await po(buyer, { action: 'submit', id, index: 0, requester: seller.id });
    const seen = async (who) => (await call(who, 'GET', '/api/approvals/pending')).body.data.find((a) => a.payload.purchaseId === id);
    const narrowed = await app.login('Admin', { groupId: await app.group([['dashboard', 'read']]) });
    assert.ok((await seen(owner)).balance);
    assert.equal((await seen(narrowed)).balance, undefined);
  });

  await t.test('merging departments carries budgets and purchases along', async () => {
    await setBudget('Old', 100);
    await setBudget('Old', 40, 'USD');
    await setBudget('New', 250);
    const member = await person('Old');
    await query("UPDATE departments SET manager_employee_id=$1 WHERE name IN ('Old','New')", [boss.emp.id]);
    const id = await quoted(60);
    await po(buyer, { action: 'submit', id, index: 0, requester: member.id });
    await approve(id);
    await org.removeDepartment('Old', { reassignTo: 'New' });
    const merged = await row('New');
    assert.deepEqual([merged.planned, merged.approved, merged.available], [350, 60, 290]);
    assert.equal((await row('New', 'USD')).planned, 40);
    assert.equal(await row('Old'), undefined);
    assert.equal((await item(id)).department, 'New');
    const { rows: [log] } = await query("SELECT meta FROM system_audit_log WHERE action='budget.merge'");
    assert.equal(log.meta.from, 'Old');
    assert.deepEqual(log.meta.budgets.map((b) => +b.amount).sort((a, b) => a - b), [40, 100]);
  });

  await t.test('a merge and a submission at the same moment leave nothing behind', async () => {
    for (let i = 0; i < 5; i += 1) {
      const from = 'Gone ' + i;
      await org.addDepartment(from, boss.emp.id);
      const member = await person(from), id = await quoted(5);
      await db.race([
        () => org.removeDepartment(from, { reassignTo: 'New' }),
        () => po(buyer, { action: 'submit', id, index: 0, requester: member.id }),
        () => setBudget(from, 7),
      ]);
      const left = await query(`SELECT department FROM purchase_drafts WHERE department=$1
        UNION ALL SELECT department FROM purchase_budgets WHERE department=$1`, [from]);
      assert.equal(left.rowCount, 0, from);
    }
  });
});
