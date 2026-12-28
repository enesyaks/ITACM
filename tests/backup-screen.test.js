/** Card 031 E1: the backup screen must work before the first backup exists. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const text = require('../public/js/i18n');

/** Mounts the screen for a server answer and records what its buttons send. */
async function mount(last, extra = {}) {
  const cfg = { provider: 'local', enabled: false, hour: 2, keep: 7, zone: 'UTC', revision: 1, running: false, locked: false,
    endpoint: '', region: '', bucket: '', prefix: '', last, ...extra };
  const sent = [], asked = [];
  const make = (fields) => {
    const classes = new Set();
    return { textContent: '', dataset: {}, parentElement: {}, classes, classList: { toggle: (name, on) => classes[on ? 'add' : 'delete'](name) }, ...fields };
  };
  const parts = { '[data-probe]': make(), '[data-start]': make(), output: make(), '[data-status]': make(), fieldset: make() };
  parts.fieldset.querySelector = () => make();
  const elements = Object.fromEntries(['endpoint', 'region', 'bucket', 'prefix', 'accessKey', 'secretKey', 'hour', 'keep', 'provider']
    .map((k) => [k, make({ value: String(cfg[k] ?? '') })]));
  elements.enabled = { checked: true };
  const form = { elements, reportValidity: () => true, querySelector: (sel) => parts[sel],
    querySelectorAll: (sel) => (sel === 'button' ? [parts['[data-probe]'], parts['[data-start]']] : []) };
  const host = { isConnected: true, dataset: {}, textContent: '', innerHTML: '', querySelector: () => form };
  const ctx = vm.createContext({
    t: (k) => text(k, 'en'), i18nLang: () => 'en', esc: String, Intl, toast() {}, setTimeout() {},
    document: { querySelector: () => null }, Views: { storage: async () => {} },
    api: async (url, options) => { if (!options) return cfg; sent.push([options.method, url, options.body]); return {}; },
    confirmAction: async (id) => { asked.push(id); return false; },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/views/backup-settings.js'), 'utf8'), ctx);
  await ctx.mountBackupSettings(host);
  return { form, sent, asked, run: parts['[data-start]'], status: parts['[data-status]'] };
}
const settle = () => new Promise((done) => setImmediate(done));

for (const [name, last] of [['no record', null], ['a record without a run', { updated_at: '2026-12-01T10:00:00Z', history: [] }]]) {
  test(`The backup screen opens and its buttons work with ${name}`, async () => {
    const screen = await mount(last);
    assert.match(screen.status.textContent, /^—/);
    assert.equal(screen.run.disabled, false);
    screen.run.onclick();
    await settle();
    assert.deepEqual(screen.asked, ['backup']);
    assert.deepEqual(screen.sent, []);
    screen.form.onsubmit({ preventDefault() {} });
    await settle();
    assert.equal(screen.sent.length, 1);
    assert.deepEqual(screen.sent[0].slice(0, 2), ['PUT', '/storage/backup']);
    assert.equal(screen.sent[0][2].enabled, true);
  });
}

test('The last run still explains itself, and a running one says so', async () => {
  const run = { outcome: 'localOk', large: true, at: '2026-12-01T10:00:00Z', provider: 'local' };
  const last = { outcome: 'localOk', updated_at: run.at, history: [run] };
  const done = await mount(last);
  assert.ok(done.status.textContent.startsWith(text('backup.large', 'en')));
  assert.ok(done.status.classes.has('bk-error'));
  const busy = await mount(null, { running: true });
  assert.equal(busy.status.textContent, text('backup.running', 'en'));
});
