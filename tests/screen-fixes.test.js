/** Card 020, waves C and C2: screen faults that can be checked without a browser. */
process.env.TZ = 'Europe/Istanbul';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const text = require('../public/js/i18n');

const LANGS = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'ar', 'ja'];
const root = path.join(__dirname, '../public');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

/** The few parts of a page that openModal and confirmModal touch. */
function page() {
  const nodes = new Map();
  const element = (id) => ({
    id, children: [], isConnected: false, innerHTML: '', className: '', style: {}, listeners: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute() {}, removeAttribute() {}, focus() {}, closest: () => null,
    parts: {},
    querySelector(sel) { return (this.parts[sel] ||= element(sel)); },
    querySelectorAll: () => [],
    appendChild(child) { child.isConnected = true; child.parent = this; this.children.push(child); },
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); },
    get firstElementChild() { return this.children[0] || null; },
    get lastElementChild() { return this.children.at(-1) || null; },
  });
  const modals = element('#modal-root');
  nodes.set('#modal-root', modals);
  const body = element('body');
  const document = {
    body, documentElement: element('html'), activeElement: body, hidden: false,
    querySelector: (sel) => { if (!nodes.has(sel)) nodes.set(sel, element(sel)); return nodes.get(sel); },
    querySelectorAll: () => [], getElementById: () => null, createElement: element,
    addEventListener() {}, removeEventListener() {},
  };
  const ctx = {
    document, console, setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, navigator: {}, location: { hash: '' },
    addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} },
    MutationObserver: class { observe() {} }, t: (k) => k, i18nLang: () => 'tr', Views: {}, Auth: {}, AppConfig: {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('js/ui.js'), ctx);
  return { ctx, modals, run: (code) => vm.runInContext(code, ctx) };
}

test('G10: a window opened by a confirmed action stays open', async () => {
  for (const stack of [false, true]) {
    const { ctx, modals, run } = page();
    ctx.stack = stack;
    run("confirmModal('sure?', () => { result = openModal({ title: 'result', body: '', stack }); })");
    const question = modals.lastElementChild;
    await question.parts['#confirm-yes'].listeners.click();
    assert.equal(question.isConnected, false);
    assert.deepEqual(modals.children, [ctx.result]);
  }
});

test('G14, G39: a dismissed question reports no, an accepted one does not', async () => {
  const { ctx, modals, run } = page();
  ctx.said = [];
  run("confirmModal('sure?', () => said.push('yes'), { onCancel: () => said.push('no') }); closeModal();");
  run("confirmModal('sure?', () => said.push('yes'), { onCancel: () => said.push('no') });");
  await modals.lastElementChild.parts['#confirm-yes'].listeners.click();
  assert.deepEqual(ctx.said, ['no', 'yes']);
});

test('G5, G6: no inline event handlers, which the content policy blocks', () => {
  const files = fs.readdirSync(path.join(root, 'js'), { recursive: true }).filter((f) => f.endsWith('.js') && !f.startsWith('vendor'));
  for (const f of files) {
    assert.doesNotMatch(read('js/' + f), /<[a-z][^<>]*\son[a-z]+="/, f);
  }
});

test('G9: the stock count screen does not hide the shared badge()', () => {
  assert.doesNotMatch(read('js/views/lines-import.js'), /function badge\(/);
});

test('G25: the approvals message names the real place in every language', () => {
  for (const lang of LANGS) {
    const { ctx, run } = page();
    ctx.t = (k) => text(k, lang);
    const message = run('approvalsOffText()');
    for (const key of ['nav.tickets', 'common.settings', 'rt.title', 'rt.enableApprovals']) {
      assert.ok(message.includes(text(key, lang)), `${lang} ${key}`);
    }
    assert.ok(!message.includes('{path}'), lang);
  }
});

test('G27, G28: service desk times are local, not UTC', () => {
  const { ctx, run } = page();
  vm.runInContext(read('js/views/tickets.js'), ctx);
  vm.runInContext(read('js/views/changes.js'), ctx);
  assert.equal(run("deskTime('2026-12-27T23:27:00.000Z')"), '28.12.2026 02:27');
  assert.equal(run("chDt('2026-12-27T23:27:00.000Z')"), '28.12.2026 02:27');
  for (const f of ['tickets', 'problems', 'changes', 'kb']) {
    assert.doesNotMatch(read(`js/views/${f}.js`), /String\([^)]*At[^)]*\)(\.replace\('T', ' '\))?\.slice\(0, 1[06]\)/, f);
  }
});

test('G29: a refused change status is explained in the reader’s language', () => {
  const { ctx, run } = page();
  ctx.t = (k) => text(k, 'tr');
  vm.runInContext(read('js/views/changes.js'), ctx);
  const say = (message) => { ctx.err = { message }; return run("chRefusal(err, 'draft', 'completed')"); };
  assert.equal(say('Cannot move a change from "draft" to "completed"'), 'Değişiklik “Taslak” durumundan “Tamamlandı” durumuna geçirilemez.');
  assert.match(say('Only standard changes can be scheduled without approval'), /onaysız planlanabilir/);
  assert.match(say('Use the approve/reject action for approval decisions'), /Onayla ya da Reddet/);
  assert.equal(say('anything else'), 'anything else');
});
