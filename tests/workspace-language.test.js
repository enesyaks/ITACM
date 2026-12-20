const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const audit = require('../scripts/check-translations');

test('language keys exist and localized substitutions match English', () => {
  const result = audit();
  assert.ok(result.keys > 2500);
  for (const [lang, count] of Object.entries(result.fallback)) assert.equal(count, 0, lang);
  for (const k of ['duplicates', 'missing', 'placeholders', 'untranslated']) assert.deepEqual(result[k], []);
});

test('all locales, region fallback, direction and reverting to organization language', () => {
  const values = new Map();
  const document = { documentElement: {} };
  const ctx = {
    window: {},
    AppConfig: { language: 'tr-TR' },
    document,
    localStorage: {
      getItem: (k) => values.get(k),
      setItem: (k, v) => values.set(k, v),
      removeItem: (k) => values.delete(k),
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/i18n.js'), 'utf8'), ctx);
  const i = ctx.window;
  assert.equal(i.refreshLang(), 'tr');
  assert.equal(i.t('mtk.apMissing'), 'Onaylayıcı bekleniyor');
  for (const code of Object.keys(i.I18N_LANGS)) {
    i.setLang(code, { reload: false });
    assert.equal(i.refreshLang(), code);
    assert.equal(document.documentElement.dir, code === 'ar' ? 'rtl' : 'ltr');
    assert.ok(i.t('ws.display'));
    if (code !== 'en') {
      assert.notEqual(i.t('po.title'), 'Purchasing');
      assert.notEqual(i.t('po.vendor'), 'Vendor');
    }
  }
  i.setLang('', { reload: false });
  assert.equal(i.i18nLang(), 'tr');
});
