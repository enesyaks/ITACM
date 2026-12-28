/** Card 020, texts from the server: a refusal carries a code, and the screen has a sentence for it. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const text = require('../public/js/i18n');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const LANGS = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'ar', 'ja'];

/** api.js as the page runs it, in one language, with a fixed answer from the server. */
function page(lang, answer) {
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  const ctx = vm.createContext({
    window: { dispatchEvent() {} }, localStorage: store, sessionStorage: store, Event: class {}, setTimeout,
    t: (key) => text(key, lang),
    fetch: async () => ({ ok: answer.status < 400, status: answer.status, headers: { get: () => null }, json: async () => answer.body }),
  });
  vm.runInContext(read('public/js/api.js') + ';this.out = { api, serverText, storedText };', ctx);
  return ctx.out;
}
const refused = (lang, status, body) => page(lang, { status, body: { success: false, ...body } })
  .api('/x').then(() => assert.fail('refused'), (err) => err);

test('a refusal with a code is shown in the reader’s language', async () => {
  const err = await refused('tr', 409, { error: 'An employee with email a@b.c already exists', details: { code: 'employee_exists', value: 'a@b.c' } });
  assert.equal(err.message, 'Bu e-postayla kayıtlı bir çalışan zaten var: a@b.c');
  assert.equal(err.status, 409);
  assert.equal(err.details.code, 'employee_exists');
});

test('words inside the sentence are translated, what people typed is not touched', async () => {
  let err = await refused('tr', 400, { error: 'x', details: { code: 'not_negative', field: 'cost' } });
  assert.match(err.message, /^Maliyet/);
  err = await refused('tr', 400, { error: 'x', details: { code: 'status_move', entity: 'ticket', from: 'new', to: 'closed' } });
  assert.ok(err.message.includes(text('tk.status.new', 'tr')) && err.message.includes(text('tk.status.closed', 'tr')), err.message);
  err = await refused('tr', 400, { error: 'x', details: { code: 'ticket_required_fields', fields: ['impact', 'assignee'] } });
  assert.ok(err.message.includes('Etki, Atanan'), err.message);
  err = await refused('tr', 409, { error: 'x', details: { code: 'name_exists', value: '$& {value} cost' } });
  assert.ok(err.message.includes('$& {value} cost'), err.message);
});

test('a refusal without a code, or with one this page does not know, keeps the server’s sentence', async () => {
  for (const details of [undefined, { code: 'from_a_newer_server' }, [{ reason: 'full' }]]) {
    assert.equal((await refused('tr', 400, { error: 'Something specific', details })).message, 'Something specific');
  }
});

test('G57/G71: rows and files refused one by one are translated too', async () => {
  const err = await refused('tr', 400, { error: 'x', details: { code: 'zimmet_no_forms', failures: [{ filename: 'a.pdf', reason: 'Too many pages (90, max 50)', code: 'pdf_pages', max: 50 }, { filename: 'b.pdf', reason: 'kept' }] } });
  assert.match(err.details.failures[0].reason, /50/);
  assert.doesNotMatch(err.details.failures[0].reason, /Too many/);
  assert.equal(err.details.failures[1].reason, 'kept');
  const plan = await page('tr', { status: 200, body: { success: true, data: { errors: [
    { row: 3, error: 'duplicate serialNumber "S1" in the file', code: 'file_duplicate', field: 'serialNumber', value: 'S1' }, { row: 4, error: 'kept' }] } } }).api('/x');
  assert.match(plan.errors[0].error, /Seri numarası.*S1/);
  assert.equal(plan.errors[1].error, 'kept');
});

test('every code the server sends has a sentence in every language, with the values it needs', () => {
  const files = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter((f) => f.endsWith('.js'));
  const known = read('public/js/api.js');
  // Read by the screens themselves, or shown on pages of their own.
  const elsewhere = ['csat_rated', 'csat_expired', 'duplicate_name', 'stale_edit'];
  const missing = new Set();
  let seen = 0;
  for (const file of files) {
    for (const [, code, rest] of read('src/' + file).matchAll(/\bcode: ?'([a-z_]+)'(.{0,200})/g)) {
      seen += 1;
      if (elsewhere.includes(code) || known.includes(`${code}: 'error.`) || known.includes(`'${code}'`)) continue;
      const said = text('srv.' + code, 'en');
      if (said === 'srv.' + code) { missing.add(code); continue; }
      for (const [, name] of said.matchAll(/\{(\w+)\}/g)) if (!new RegExp(`\\b${name}\\b`).test(rest)) missing.add(`${code} without ${name}`);
    }
  }
  assert.ok(seen > 60, String(seen));
  assert.deepEqual([...missing], []);
  const keys = [...read('public/js/i18n.js').matchAll(/^\s*'((?:srv|sto)\.[\w.]+)': L\(/gm)].map((m) => m[1]);
  assert.ok(keys.length > 60);
  for (const key of keys) {
    const all = LANGS.map((lang) => text(key, lang));
    assert.ok(all.every(Boolean), key);
    assert.ok(new Set(all).size >= 9, key + ' looks untranslated: ' + all.join(' | '));
  }
});

test('G32: history lines already stored in English are translated when shown', () => {
  const { storedText } = page('tr', { status: 200, body: {} });
  const same = ['INC-1 yazıcı bozuk', 'Sales team', '', 'linked by hand to something else'];
  for (const line of same) assert.equal(storedText(line), line);
  const lines = {
    'linked to INC-7': /INC-7/, 'INC-1, INC-2 linked to this ticket': /INC-1, INC-2/, 'unlinked from INC-7': /INC-7/,
    'unlinked from the other ticket': /./, 'INC-2 unlinked': /INC-2/, 'followed INC-7': /INC-7/, 'Auto-closed after 5 day(s) resolved': /5/,
    'closed as spam — bulk mail': /./, 'new → closed · spam (SLA cleared)': /./,
    'new → closed · spam (SLA cleared, erasing a recorded breach)': /./,
    'resolved — with INC-7': /INC-7/, 'Sent to Ayşe': /Ayşe/, 'assigned': /./, 'unassigned': /./,
    'Laptop: request approvals are switched off': /Laptop/, 'a@b.c added to the blocked senders list': /a@b\.c/,
    '5/5 · comment left': /5\/5/, 'SLA breach mail sent to a@b.c': /a@b\.c/,
    'Rule 1: category → Network, priority → urgent, assigned': /Rule 1: .*Network.*/,
    'Ayşe needs your approval.': /Ayşe/, 'Decided by Can.': /Can/, 'INC-9: Laptop — approved': /INC-9: Laptop/, 'INC-9: Laptop — rejected': /INC-9: Laptop/,
  };
  const english = /linked|follow|closed|spam|resolved|sent|assigned|switched|added|comment|breach|category|urgent|approval|approved|rejected|decided|cleared/i;
  for (const [line, keeps] of Object.entries(lines)) {
    const shown = storedText(line);
    assert.match(shown, keeps, line);
    assert.doesNotMatch(shown, english, line);
  }
});
