/** Card 021: refusals reach the reader in their language, and the screens follow the same rules. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const text = require('../public/js/i18n');

const read = (file) => fs.readFileSync(require.resolve('../public/js/' + file), 'utf8');
const LANGS = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'ar', 'ja'];
const REFUSALS = {
  ticket_resolution_required: 'error.resolutionRequired', ticket_approval_pending: 'error.approvalPending',
  change_end_before_start: 'error.changeEnd', maintenance_asset_unknown: 'error.maintenanceAsset',
  maintenance_duplicate: 'error.maintenanceDuplicate',
};

test('every refusal of the desk rules has its own text in every language', () => {
  const api = read('api.js');
  for (const [code, key] of Object.entries(REFUSALS)) {
    assert.ok(api.includes(`${code}: '${key}'`), code);
    const all = LANGS.map((lang) => text(key, lang));
    assert.ok(all.every((x) => x && x !== key), key);
    assert.equal(new Set(all).size, LANGS.length, key);
  }
  for (const lang of LANGS) assert.match(text('error.maintenanceAsset', lang), /\{value\}/);
});

test('G24: the status list offers no start while an approval is out', () => {
  const source = read('views/tickets.js').match(/const mayMove = ([\s\S]*?);\n/)[1];
  const mayMove = new Function('transitions', `return ${source}`)({ open: ['in_progress', 'pending', 'resolved'] });
  for (const approval of ['pending', 'waiting']) {
    assert.equal(mayMove('open', 'in_progress', approval), false);
    assert.equal(mayMove('open', 'pending', approval), true);
    assert.equal(mayMove('in_progress', 'in_progress', approval), true, 'its own status stays in the list');
  }
  for (const approval of [null, 'approved']) assert.equal(mayMove('open', 'in_progress', approval), true);
});

test('G33: the “no step yet” line is hidden by something that hides', () => {
  const view = read('views/tickets.js');
  assert.ok(view.includes("class=\"rt-chain-empty\"${chain.length ? ' hidden' : ''}"));
  assert.ok(view.includes('empty.hidden = steps.length > 0'));
  assert.ok(!view.includes('is-hidden'), 'no style rule goes with that class');
});

test('G38: a form window shows a refusal that carries a code instead of a list', () => {
  const source = read('ui.js').match(/toast\((err\.message \+ \([\s\S]*?: ''\)), 'error'\)/)[1];
  const shown = new Function('err', `return ${source}`);
  assert.equal(shown({ message: 'Etiket yok', details: { code: 'maintenance_asset_unknown' } }), 'Etiket yok');
  assert.equal(shown({ message: 'Hata', details: [{ reason: 'dolu' }] }), 'Hata — dolu');
  assert.equal(shown({ message: 'Hata' }), 'Hata');
});
