/** The S3 / MinIO button without a target: the screen shows a sentence, never the key. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const text = require('../public/js/i18n');

test('a missing S3 target is explained in every workspace language', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/js/views/recovery.js'), 'utf8');
  const seen = new Set();
  for (const lang of ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'ar', 'ja']) {
    const parts = {};
    const host = { dataset: {}, querySelector: (s) => (parts[s] ||= { dataset: {}, replaceChildren() {}, childElementCount: 0 }) };
    const ctx = vm.createContext({ t: (key) => text(key, lang), esc: (s) => String(s), host,
      api: async () => { throw new Error('recovery.remote'); } });
    vm.runInContext(`${source}\nmountRecovery(host, true, String, String);`, ctx);
    parts['[data-remote]'].onclick();
    await new Promise((r) => setImmediate(r));
    const shown = parts['[data-flow]'].innerHTML;
    assert.match(shown, /S3.*MinIO/, lang);
    assert.doesNotMatch(shown, /recovery\./, lang);
    seen.add(shown);
  }
  assert.equal(seen.size, 12);
});
