'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../public');
const source = fs.readFileSync(path.join(root, 'js/i18n.js'), 'utf8');

function audit() {
  const ctx = { window: {} };
  vm.runInNewContext(source.replace('  let current = null;', '  window.rows = D; let current = null;'), ctx);
  const { rows, I18N_LANGS } = ctx.window;
  const keys = [...source.matchAll(/^\s*['"]([\w.-]+)['"]:\s*L\(/gm)].map((m) => m[1]);
  const duplicates = keys.filter((k, i) => keys.indexOf(k) !== i);
  const references = new Set();
  for (const file of [
    'index.html',
    ...fs
      .readdirSync(path.join(root, 'js'), { recursive: true })
      .filter((f) => f.endsWith('.js') && !f.includes('vendor') && f !== 'i18n.js')
      .map((f) => 'js/' + f),
  ]) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const m of text.matchAll(
      /(?:\bt\(\s*|data-i18n(?:-ph|-title|-html)?=)['"]([a-zA-Z][\w-]*\.[\w.-]+[\w])['"](?:\s*\)|(?=[\s>]))/g
    ))
      references.add(m[1]);
  }
  const missing = [...references].filter((k) => !Object.hasOwn(rows, k));
  const tokens = (s) => (s.match(/\{[a-zA-Z0-9_]+\}/g) || []).sort().join(',');
  const placeholders = [],
    fallback = {};
  for (const lang of Object.keys(I18N_LANGS)) {
    fallback[lang] = 0;
    for (const [k, row] of Object.entries(rows)) {
      if (!row[lang]) fallback[lang]++;
      else if (tokens(row.en) !== tokens(row[lang])) placeholders.push(k + ':' + lang);
    }
  }
  // Highlight likely copied English text separately. Product names can be identical.
  const untranslated = Object.entries(rows)
    .filter(
      ([, row]) =>
        /[a-z]{3}/i.test(row.en) &&
        Object.keys(I18N_LANGS)
          .filter((lang) => !['en', 'tr'].includes(lang))
          .every((lang) => row[lang] === row.en)
    )
    .map(([key]) => key);
  return { keys: Object.keys(rows).length, duplicates, missing, placeholders, fallback, untranslated };
}
if (require.main === module) {
  const result = audit();
  console.log(JSON.stringify(result, null, 2));
  if (result.duplicates.length || result.placeholders.length || result.missing.length || Object.values(result.fallback).some(Boolean)) process.exitCode = 1;
}
module.exports = audit;
