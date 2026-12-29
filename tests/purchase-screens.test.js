'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../public/js');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function load({ iam = [], perms = [] } = {}) {
  const text = require('../public/js/i18n');
  const ctx = vm.createContext({
    Auth: { canIam: (r, a) => iam.includes(`${r}:${a}`), can: (p) => perms.includes(p) },
    AppConfig: { currency: 'TRY' }, t: (k) => text(k, 'en'), i18nLang: () => 'en',
    esc: (s) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`),
    fmtMoney: (n, c = 'TRY') => `${n} ${c}`, appCurrency: () => 'TRY', fmtDate: (d) => d,
    iconChip: () => '', lifecycleInfo: (x) => x.lifecycle,
  });
  vm.runInContext(read('purchase-flow.js') + ';this.Purchasing=Purchasing;this.Renewal=Renewal;', ctx);
  return ctx;
}
const plain = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const base = { department: 'IT', year: 2027, currency: 'TRY', total: 540, pending: 0, approved: 0, ordered: 100 };

test('A purchase without a budget says so and shows no zero balance', () => {
  const ctx = load();
  const text = plain(ctx.purchaseBalance({ ...base, budget: null, remaining: null, after: null, afterPending: null, over: false }));
  assert.match(text, /No matching budget/);
  assert.doesNotMatch(text, /Remaining budget|After this order|\b0 TRY/);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.balanceRows({ ...base, budget: null }))), [['Department budget', 'No matching budget']]);
  assert.equal(ctx.purchaseBalance(null), '');
});

test('The balance lists each part and warns only when the budget is exceeded', () => {
  const ctx = load();
  const over = { ...base, budget: 600, pending: 30, approved: 0, remaining: 500, after: -40, afterPending: -70, over: true };
  const text = plain(ctx.purchaseBalance(over));
  for (const part of ['600 TRY', 'Awaiting approval', '30 TRY', '-100 TRY', 'Remaining budget 500 TRY', 'This order -540 TRY', 'After this order -40 TRY', '40 TRY over budget', '-70 TRY is left']) assert.ok(text.includes(part), part);
  assert.match(ctx.balanceRows(over)[1][1], /-40 TRY · 40 TRY over budget/);
  assert.doesNotMatch(ctx.purchaseBalance({ ...over, after: 10, over: false }), /po-alert/);
});

test('The renewal filter counts the months, past life and the last tenth, but not replaced devices', () => {
  const { dueForRenewal } = load();
  const device = (monthsLeft, extra = {}) => ({ status: 'Assigned', lifecycle: { monthsLeft }, ...extra });
  assert.equal(dueForRenewal(device(-3), '12'), true);
  assert.equal(dueForRenewal(device(11), '12'), true);
  assert.equal(dueForRenewal(device(12), '12'), false);
  assert.equal(dueForRenewal(device(12), '24'), true);
  assert.equal(dueForRenewal(device(14, { renewalDue: true }), '12'), true);
  assert.equal(dueForRenewal(device(null), '36'), false);
  assert.equal(dueForRenewal(device(-3, { status: 'Sold' }), '12'), false);
  assert.equal(dueForRenewal(device(-3, { renewal: { state: 'replaced' } }), '12'), false);
});

test('Tiles leave out devices already in purchasing and never mix currencies', () => {
  const { Renewal } = load({ perms: ['canViewAssetCosts'] });
  const items = [{ id: 'a', cost: 0 }, { id: 'b', cost: 200 }, { id: 'c', cost: 999, renewal: { state: 'ordered' } }];
  const budgets = [{ department: 'IT', currency: 'TRY', available: 300 }, { department: 'IT', currency: 'USD', available: 50 }, { department: 'HR', currency: 'TRY', available: 9000 }];
  const show = (options) => plain(Renewal.tiles(items, { months: '12', department: 'IT', prices: new Map([['a', 300]]), budgets, ...options }));
  const text = show();
  assert.match(text, /500 TRY/);
  assert.match(text, /1 already in purchasing/);
  assert.match(text, /300 TRY Estimate is 200 TRY higher 50 USD/);
  assert.match(show({ department: '' }), /Choose a department/);
  assert.match(show({ department: 'Legal' }), /No matching budget/);
  assert.doesNotMatch(show({ budgets: null }), /Remaining budget/);
});

test('Old addresses lead to Purchasing', () => {
  const { movedAddress } = load();
  assert.equal(movedAddress('#/renewals'), '#/purchases?tab=budget');
  assert.equal(movedAddress('#/assets', { purchases: '1', open: 'x' }), '#/purchases?open=x');
  assert.equal(movedAddress('#/dashboard', { purchases: '1' }), '#/purchases');
  assert.equal(movedAddress('#/assets', { search: 'a' }), null);
});

test('Purchasing opens for buyers and for whoever may read a budget', () => {
  const who = (options) => { const { Purchasing } = load(options); return [Purchasing.buys(), Purchasing.seesBudgets()]; };
  assert.deepEqual(who({ iam: ['dashboard:read', 'procurement:manage'] }), [true, true]);
  assert.deepEqual(who({ perms: ['viewRenewals'] }), [false, true]);
  assert.deepEqual(who({ iam: ['procurement:manage'] }), [false, false]);
});

test('The renewal module switch and its page are gone; every step for an old device has a way on', () => {
  const app = read('app.js');
  assert.doesNotMatch(app, /set-renewals|renewalsEnabled|'#\/renewals':/);
  const page = read('views/purchases.js');
  for (const step of ['assign', 'return', 'dispose', 'disposing']) assert.match(page, new RegExp(`${step}: [A-Za-z(]`), step);
  for (const file of ['views/approvals.js', 'views/my-tickets.js']) assert.match(read(file), /purchaseBalance\((r|a)\.balance\)/, file);
  assert.match(read('views/tickets.js'), /\.\.\.balanceRows\(a\.balance\)/);
});

test('offer comparison preserves vendor indices, prices, descriptions and files', () => {
  const ctx = load();
  const offers = [300, 120, 440, 90].map((total,i) => ({vendor:'Supplier '+i, total, currency:'TRY'}));
  offers[1].description = '<notes>';
  offers[1].document = {id:'doc',filename:'price.pdf'};
  offers[1].extraDocuments = [{id:'terms',filename:'terms.pdf'}];
  const request = {currentLevel:0,payload:{offers,snapshot:{quantity:2},requestDescription:'General <info>'}};
  const table = ctx.offerComparison(request, 'detail');
  assert.equal((table.match(/name="previewOffer"/g)||[]).length,4);
  assert.match(table,/General &#60;info&#62;[\s\S]*<table/);
  assert.doesNotMatch(table,/Remaining budget|After this order/);
  assert.match(table,/60 TRY/);
  assert.match(table,/&#60;notes&#62;/);
  assert.match(table,/price\.pdf.*?terms\.pdf/s);
  assert.match(table,/Lowest price/);
  assert.doesNotMatch(table,/ checked/);
  assert.match(ctx.offerComparison(request,true,0),/name="offer" value="0" checked/);
  offers[2].currency = 'USD';
  assert.doesNotMatch(ctx.offerComparison(request,true),/Lowest price/);
  request.currentLevel = 1;
  assert.doesNotMatch(ctx.offerComparison(request,'detail'),/type="radio"/);
});
