'use strict';
// What IT closes in the verification screens, deleting a department that still
// has a budget, and who may be picked as the requester of a purchase.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8');
const tick = () => new Promise(setImmediate);
const record = (id, kind, result, more = {}) => ({ id, kind, result, label: id + ' · Dell', name: 'Ayşe <b>', department: 'IT', reviewer: null, at: '2027-01-02', ...more });

async function desk(review, { seats = false, manage = true, fail } = {}) {
  const calls = [], toasts = [], confirms = [], buttons = [];
  const panel = {
    html: '',
    set innerHTML(v) {
      this.html = v; buttons.length = 0;
      for (const [, id] of v.matchAll(/data-looked="([^"]*)"/g)) buttons.push({ dataset: { looked: id }, disabled: false });
    },
    get innerHTML() { return this.html; },
    querySelectorAll: (s) => (s === '[data-looked]' ? buttons : []), querySelector: () => null,
  };
  const tab = { dataset: { v: 'desk' }, classList: { toggle() {} }, setAttribute() {}, click() { this.onclick(); } };
  const host = { innerHTML: '', querySelector: (s) => (s === '[data-dashboard]' ? panel : tab), querySelectorAll: () => (seats ? [] : [tab]) };
  const context = vm.createContext({
    t: (k) => k, i18nLang: () => 'en', esc: (v) => String(v ?? '').replace(/</g, '&lt;'), AppConfig: {}, URLSearchParams,
    Auth: { canIam: (r, a) => a === 'read' || manage }, location: { hash: '#/handover?verification=1' }, toast: (m) => toasts.push(m),
    confirmAction: async (id, o) => { confirms.push(id); return o.run(); },
    api: async (url, o) => {
      calls.push([url, o?.body]);
      if (o && fail) throw Object.assign(new Error('Record not found'), { status: fail });
      return o ? { count: o.body.ids.length } : { rounds: [], issues: [], scope: null, mailReady: false, review };
    },
  });
  vm.runInContext(read('verification.js') + ';this.V=Verification', context);
  const el = { querySelector: (s) => (s === '[data-verify-admin]' ? host : s === '.ho-grid' ? { style: {} } : null) };
  await context.V.admin(el, seats);
  await tick();
  return { html: () => panel.html, calls, toasts, confirms, click: async (id) => { await buttons.find((b) => b.dataset.looked === id).onclick(); await tick(); } };
}

test('devices and lines nobody confirmed are listed with their reason, and one can be closed', async () => {
  const s = await desk({ total: 2, items: [record('a', 'assets_manager', 'notMine', { reviewer: 'Can' }), record('l', 'mobile_lines_manager', 'unrouted')] });
  assert.match(s.html(), /vf\.toReview/);
  assert.match(s.html(), /vf\.notTeam/);
  assert.match(s.html(), /vf\.unrouted/);
  assert.match(s.html(), /vf\.responder · Can/);
  assert.ok(s.html().includes('Ayşe &lt;b>') && !s.html().includes('Ayşe <b>'));
  await s.click('a');
  assert.deepEqual(JSON.parse(JSON.stringify(s.calls[1])), ['/handovers/verification/review', { ids: ['a'] }]);
  assert.equal(s.calls.length, 3, 'the list is read again');
  assert.equal(s.confirms.length, 0);
});

test('licenses use their own wording and address; closing all asks first', async () => {
  const s = await desk({ total: 240, items: [record('a', 'license', 'notMine'), record('b', 'license_manager', 'notMine'), ...['c', 'd', 'e', 'f'].map((id) => record(id, 'license', 'notMine'))] }, { seats: true });
  assert.match(s.html(), /vf\.notMine/);
  assert.match(s.html(), /vf\.teamWrong/);
  assert.match(s.html(), /vf\.newest/);
  assert.doesNotMatch(s.html(), /old\.more/, 'that text speaks of devices');
  await s.click('all');
  assert.deepEqual(s.confirms, ['looked']);
  assert.deepEqual(JSON.parse(JSON.stringify(s.calls[1])), ['/licenses/verification/review', { ids: ['a', 'b', 'c', 'd', 'e', 'f'] }]);
});

test('someone who may only read sees the list without buttons; an empty list shows nothing', async () => {
  const s = await desk({ total: 1, items: [record('a', 'assets_manager', 'notMine')] }, { manage: false });
  assert.match(s.html(), /vf\.toReview/);
  assert.doesNotMatch(s.html(), /data-looked/);
  assert.doesNotMatch((await desk({ total: 0, items: [] })).html(), /vf\.toReview/);
});

test('a record that is gone is explained and the list is read again', async () => {
  const s = await desk({ total: 1, items: [record('a', 'assets_manager', 'notMine')] }, { fail: 404 });
  await s.click('a');
  assert.deepEqual(s.toasts, ['vf.reviewGone']);
  assert.equal(s.calls.length, 3);
});

function department({ people = 0, refuse = '', others = ['Ops'] }) {
  const windows = [], sent = [], toasts = [];
  const src = read('views/catalog-reports.js').match(/async function deleteDepartment[\s\S]*?\n}/)?.[0];
  assert.ok(src, 'deleteDepartment is missing');
  const run = vm.runInNewContext(`(${src})`, {
    t: (k) => k, toast: (m) => toasts.push(m), encodeURIComponent,
    api: async (url, o) => {
      if (!o) return { total: people };
      sent.push(o.body);
      if (refuse && !o.body) throw Object.assign(new Error('has a budget'), { status: 400, details: { code: refuse } });
      return others;
    },
    confirmAction: async (id, o) => { windows.push(o); return o.run(o.select?.options[0].value); },
  });
  return { run: () => run('IT', others, () => {}), windows, sent, toasts };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test('a department without people but with a budget asks where to move it', async () => {
  const d = department({ refuse: 'department_has_purchases' });
  assert.deepEqual(plain(await d.run()), ['Ops']);
  assert.deepEqual(d.windows.map((w) => !!w.select), [false, true]);
  assert.equal(d.windows[1].sub, 'has a budget');
  assert.deepEqual(plain(d.sent.at(-1)), { reassignTo: 'Ops' });
});

test('teams without people are moved the same way', async () => {
  const d = department({ refuse: 'department_has_teams' });
  assert.deepEqual(plain(await d.run()), ['Ops']);
  assert.equal(!!d.windows[1].select, true);
});

test('people are moved at once; an empty department is deleted in one step', async () => {
  const full = department({ people: 3 });
  await full.run();
  assert.deepEqual([full.windows.length, !!full.windows[0].select], [1, true]);
  const empty = department({});
  await empty.run();
  assert.deepEqual([empty.windows.length, !!empty.windows[0].select], [1, false]);
});

test('with no other department there is nowhere to move a budget to', async () => {
  const d = department({ refuse: 'department_has_purchases', others: [] });
  assert.equal(await d.run(), false);
  assert.deepEqual(d.toasts, ['dept.needOther']);
});

test('only people of the paying department are offered as requester', () => {
  const ctx = vm.createContext({ encodeURIComponent });
  vm.runInContext(read('purchase-flow.js') + ';this.f=requesterSource', ctx);
  const fixed = ctx.f({ deviceDepartment: true, department: 'R&D' });
  assert.equal(fixed.searchUrl, '/employees?status=Active&department=R%26D');
  assert.equal(fixed.filterEmployee({ department: 'R&D' }), true);
  assert.equal(fixed.filterEmployee({ department: 'Ops' }), false);
  // The server reads a comma as a list, so such a name is matched here instead.
  assert.equal(ctx.f({ deviceDepartment: true, department: 'A, B' }).searchUrl, '/employees?status=Active');
  assert.deepEqual(plain(ctx.f({ deviceDepartment: false, department: 'IT' })), {});
});

test('an old device the receiver may not see keeps its number, not a blank', () => {
  const ctx = vm.createContext({ t: (k) => k, esc: (v) => String(v ?? '').replace(/</g, '&lt;') });
  vm.runInContext(read('purchase-flow.js') + ';this.f=oldDeviceChoices', ctx);
  const html = ctx.f([
    { assetId: 'a', tag: 'IT-1', model: 'Dell <b>', replacedAt: '2027-01-01' },
    { assetId: 'b', tag: 'IT-2', model: 'Dell <b>' },
    { assetId: 'c', tag: null, model: null }, { assetId: 'd', tag: null, model: null }]);
  assert.deepEqual([...html.matchAll(/value="(\w)"/g)].map((m) => m[1]), ['b', 'c', 'd']);
  // The number is the place in the purchase: the same for everyone, and after a first delivery too.
  assert.deepEqual([...html.matchAll(/<small>(\d)\.<\/small>/g)].map((m) => m[1]), ['2', '3', '4']);
  assert.equal(html.match(/old\.hidden\b/g).length, 2);
  assert.equal(html.match(/old\.hiddenInfo/g).length, 1);
  assert.ok(!html.includes('null') && !html.includes('<b>D') && html.includes('Dell &lt;b>'));
  assert.doesNotMatch(ctx.f([{ assetId: 'a', tag: 'IT-1', model: 'x' }, { assetId: 'b', tag: 'IT-2', model: 'x' }]), /old\.hidden/);
});

test('refreshing the onboarding count leaves the unread count alone', async () => {
  const make = (id) => ({ id, className: '', textContent: '', dataset: {}, hidden: false, classList: {
    set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, on) { on ? this.set.add(c) : this.set.delete(c); } } });
  const unread = Object.assign(make('notif-badge'), { className: 'notif-badge', textContent: '3' });
  const kids = [unread];
  const btn = { title: '', appendChild: (x) => kids.push(x), removeAttribute() { this.title = ''; },
    querySelector: (s) => kids.find((x) => s.split('.').slice(1).every((c) => x.className.split(' ').includes(c))) || null };
  let alerts = { onboardingDueCount: 0, onboardingScheduledCount: 0 };
  const src = read('views/onboarding.js').match(/async function refreshOnboardingBell[\s\S]*?\n}/)[0];
  const run = vm.runInNewContext(`(${src})`, { document: { getElementById: () => btn, createElement: () => make() },
    Auth: { profile: {} }, t: (k) => k + ' {n}', api: async () => ({ alerts }) });
  const same = () => { assert.equal(unread.textContent, '3'); assert.equal(unread.classList.set.size, 0); };
  await run(); same();
  alerts = { onboardingDueCount: 12, onboardingScheduledCount: 1 };
  await run(); same();
  assert.equal(kids.length, 2);
  assert.equal(kids[1].textContent, '9+');
  assert.equal(btn.title, 'emp.onboardDueBell 12');
  alerts = { onboardingDueCount: 0, onboardingScheduledCount: 0 };
  await run(); same();
  assert.ok(kids[1].classList.set.has('hidden'));
  assert.equal(btn.title, '');
});
