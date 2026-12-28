/** Card 020, wave A: the parts of G15 and G20 that are decided in the browser. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const text = require('../public/js/i18n');

const LANGS = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'ar', 'ja'];
const load = (file, ctx) => {
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/views/' + file), 'utf8'), ctx);
  return ctx;
};
const iso = (offset) => {
  const d = new Date(Date.now() + offset * 86400000);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
};

test('G15: the default count name is in the reader’s language with their own date', () => {
  for (const lang of LANGS) {
    const ctx = load('lines-import.js', { Views: {}, t: (k) => text(k, lang), fmtDate: (d) => d.toLocaleDateString(lang) });
    const name = vm.runInContext('defaultCountName()', ctx);
    assert.ok(name.includes(new Date().toLocaleDateString(lang)), name);
    if (lang !== 'en') assert.ok(!name.includes('Stock count'), name);
  }
});

/** Opens the window with these scheduled people and returns what it asked for and drew. */
async function openWindow(people, options) {
  const host = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
  const seen = { paths: [] };
  const ctx = load('onboarding.js', {
    Views: {}, console, setTimeout,
    Auth: { token: 'x', canIamOp: () => true, canIam: () => true, profile: { uid: 'u' } },
    localStorage: { getItem: () => null, setItem() {} },
    location: { hash: '#/dashboard' },
    document: { querySelector: () => null, getElementById: () => null },
    t: (k) => k, esc: String, badge: (s) => `badge:${s}`, fmtDate: (d) => `date:${String(d).slice(0, 10)}`,
    $: (sel) => (sel === '#obn-due-body' ? host : null),
    localDay: () => iso(0), toast() {},
    api: async (path) => {
      seen.paths.push(path);
      if (path.includes('due=1')) return people.filter((p) => p.startDate <= iso(0));
      if (path.includes('?')) return people;
      return people.find((p) => path.endsWith(p.id));
    },
    openModal: (m) => { seen.title = m.title; seen.overlay = {}; try { m.onMount(seen.overlay); } catch { /* buttons are not drawn here */ } },
  });
  ctx.options = options;
  await vm.runInContext('openOnboardingDueModal(options)', ctx);
  await new Promise((r) => setTimeout(r, 20));
  return { ...seen, html: host.innerHTML };
}
const person = (id, offset) => ({ id, startDate: iso(offset), status: 'scheduled', employee: { fullName: `Kişi ${id}` }, items: [] });

test('G20: opening someone who starts later does not say “today” or list the others', async () => {
  const w = await openWindow([person('gec', -1), person('ileri', 12), person('ileri2', 20)], { force: true, focusId: 'ileri' });
  assert.equal(w.title, 'dash.schedOnboard');
  assert.match(w.html, /Kişi ileri/);
  assert.doesNotMatch(w.html, /Kişi gec|Kişi ileri2|emp\.onboardDueHint/);
  assert.match(w.html, new RegExp('date:' + iso(12)));
  assert.doesNotMatch(w.html, /badge:scheduled/);
});

test('G20: the due window lists only people starting today or earlier', async () => {
  for (const options of [{ force: true }, { force: true, focusId: 'bugun' }, {}]) {
    const w = await openWindow([person('gec', -1), person('bugun', 0), person('ileri', 12)], options);
    assert.equal(w.title, 'emp.onboardDueTitle');
    assert.match(w.html, /Kişi gec/);
    assert.match(w.html, /Kişi bugun/);
    assert.match(w.html, /emp\.onboardDueHint/);
    assert.doesNotMatch(w.html, /Kişi ileri/);
  }
});
