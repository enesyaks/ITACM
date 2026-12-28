/** Card 020 wave B3 (009 G43-G74): windows that stayed English, and stored audit summaries read in the reader's language. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const text = require('../public/js/i18n');
const { TEMPLATE_LABELS } = require('../src/utils/emailTemplates');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const LANGS = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'ar', 'ja'];

function page(lang) {
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  const ctx = vm.createContext({
    window: { dispatchEvent() {}, addEventListener() {} }, document: { addEventListener() {} }, localStorage: store, sessionStorage: store,
    Event: class {}, setTimeout, Views: {}, i18nLang: () => lang, Intl, console,
    t: (key) => text(key, lang),
    roleLabel: (role) => text('role.' + role, lang),
  });
  for (const file of ['api', 'money', 'ui', 'views/audit']) vm.runInContext(read(`public/js/${file}.js`), ctx);
  return vm.runInContext('({ auditText, auditHeadline, auditPlace, auditFieldLabel, currencyOptionsForSelect, tx, designName, STATUS_I18N })', ctx);
}

const SUMMARIES = {
  'Sign-in: a@b.co': 'Giriş yapıldı: a@b.co',
  'Sign-in · a@b.co · 10.0.0.1': 'Giriş yapıldı: a@b.co · 10.0.0.1',
  'Created asset HW-1042': 'Cihaz eklendi: HW-1042',
  'Created asset': 'Cihaz eklendi',
  'Updated placement HW-1': 'Cihazın yeri ya da sorumlusu değişti: HW-1',
  'Role → Helpdesk': 'Rol değişti: Destek ekibi',
  'Completed onboarding zimmet': 'İşe başlama zimmeti tamamlandı',
  'Scheduled onboarding for Ada Yılmaz': 'İşe başlama planlandı: Ada Yılmaz',
  'Executed handover (zimmet)': 'Zimmet',
  'Handover · Ada Yılmaz': 'Zimmet: Ada Yılmaz',
  'Assigned software license': 'Lisans atandı',
  'Assigned Adobe CC': 'Lisans atandı: Adobe CC',
  'Imported inventory from Excel/CSV (12 row(s) submitted)': 'Envanter Excel/CSV’den aktarıldı (12 satır)',
  'HR offboard request for Ada Yılmaz effective 2026-08-01': 'İK talebi (işten çıkış): Ada Yılmaz · 2026-08-01',
  'HR onboard request for Can Aras (can@b.co) on 2026-08-01': 'İK talebi (işe başlama): Can Aras (can@b.co) · 2026-08-01',
  'Opened INC-1042: Created asset is broken': 'INC-1042 açıldı: Created asset is broken',
  'Linked INC-2, INC-3 to INC-1': 'INC-2, INC-3, INC-1 talebine bağlandı',
  'INC-2, INC-3 closed with INC-1': 'INC-2, INC-3: Kapandı, INC-1 ile birlikte',
  'Account locked after 5 failed login attempts: a@b.co': '5 hatalı girişten sonra hesap kilitlendi: a@b.co',
  'Database backup created and verified (1.4 MB)': 'Yedek alındı ve doğrulandı (1.4 MB)',
  'Backup failed': 'Yedekleme başarısız',
  'Offboarded Ada Yılmaz → Inactive': 'İşten çıkış tamamlandı, pasif yapıldı: Ada Yılmaz',
  'Directory sync changed a@b.co from Viewer to Admin': 'Dizin eşitleme a@b.co hesabının rolünü değiştirdi: İzleyici → Yönetici',
  'Ada Yılmaz · employee.handover.applied': 'Ekip devredildi: Ada Yılmaz',
  '→ Admin · a@b.co': 'Rol değişti: Yönetici · a@b.co',
  'portal_access_revoked · a@b.co': 'Portal erişimi kaldırıldı · a@b.co',
  'new Owner; a@b.co stepped down to Admin · c@d.co': 'Sahip oldu; a@b.co artık Yönetici · c@d.co',
};
const NOTES = {
  'In Stock → Sold · HW-1': 'Stokta → Satıldı · HW-1',
  'brand: Dell → HP · U start: 3 → 5 · linked licenses updated': 'Marka: Dell → HP · ilk U: 3 → 5 · bağlı lisanslar değişti',
  'Offboard transfer to Can Aras · good condition · HW-1': 'İşten çıkışta Can Aras kişisine devredildi · good condition · HW-1',
  'Offboard cleared responsible (was Can Aras) · HW-1': 'Sorumlu kaldırıldı (önceki: Can Aras) · HW-1',
  'Onboarding reserve · In Stock → Reserved': 'İşe başlama için ayrıldı · Stokta → Rezerve',
  'Returned from TeknoServis. New screen': 'TeknoServis servisinden döndü. New screen',
  'Approved sale · Price: 250 · Buyer: Ada': 'Satış onaylandı · fiyat: 250 · alan kişi: Ada',
};

test('stored audit summaries are read in Turkish, with names and numbers kept', () => {
  const { auditText } = page('tr');
  for (const [raw, shown] of Object.entries(SUMMARIES)) assert.equal(auditText(raw, 'system'), shown);
  for (const [raw, shown] of Object.entries(NOTES)) assert.equal(auditText(raw, 'asset_history'), shown);
});

test('every known summary changes in every language, and never shows an open slot', () => {
  for (const lang of LANGS) {
    const { auditText } = page(lang);
    for (const [bucket, rows] of [['system', SUMMARIES], ['asset_history', NOTES]]) for (const raw of Object.keys(rows)) {
      const shown = auditText(raw, bucket);
      assert.doesNotMatch(shown, /\{\d\}|aud\.|undefined|[:：]\s*$/, `${lang}: ${raw} -> ${shown}`);
      if (lang !== 'en') assert.notEqual(shown, raw, `${lang}: ${raw}`);
    }
  }
});

test('what people typed, and lines from a newer server, stay as stored', () => {
  const { auditText } = page('tr');
  for (const raw of ['Something new happened', 'Screen scratched: top left', 'a → b', '$& {1}', '']) assert.equal(auditText(raw, 'system'), raw);
  for (const raw of ['Assigned to Bob by mistake', 'Updated asset label', 'Opened A-1: box']) assert.equal(auditText(raw, 'asset_history'), raw);
  assert.equal(auditText('Created asset $&{1}', 'system'), 'Cihaz eklendi: $&{1}');
});

test('buckets, currencies and handover designs have names in every language', () => {
  const { designs } = require('../public/js/handover-studio');
  for (const lang of LANGS) {
    const p = page(lang);
    for (const b of ['system', 'asset_history', 'line_history', 'login', 'user_admin', 'handover', 'license', 'documents']) assert.doesNotMatch(p.auditPlace(b), /_|\.\w/, `${lang} ${b}`);
    for (const d of designs) assert.equal(p.designName(d), text('dsg.' + d.id.slice(3), lang));
    if (lang !== 'en') assert.ok(!p.currencyOptionsForSelect('TRY').some((o) => o.label.includes('Turkish Lira')), lang);
  }
  assert.equal(page('tr').designName(designs[0]), 'Kurumsal');
});

test('every email template name is translated; the API label is untouched', () => {
  for (const key of Object.keys(TEMPLATE_LABELS)) {
    if (/^(handover_(reminder|confirm|accepted|disputed)|license_|equipment_|verification_)/.test(key)) continue;
    const names = LANGS.map((lang) => text('tpl.' + key, lang));
    assert.equal(new Set(names).size, LANGS.length, key);
  }
  assert.match(TEMPLATE_LABELS.onboarding_welcome, /welcome email/);
});

test('each permission, action and guide text has a sentence in every language', () => {
  const src = read('public/js/views/users.js');
  const { getIamSchema } = require('../src/providers/postgres/permissionService');
  const { resources, actions } = getIamSchema();
  const keys = [...src.matchAll(/'((?:ig|iam)\.[\w.]+[a-z])'/g)].map((m) => m[1]);
  const labels = Object.fromEntries([...src.match(/RESOURCE_LABELS = \{([\s\S]*?)\};/)[1].matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]));
  keys.push(...actions.map((a) => 'iam.a.' + a), ...resources.map((r) => labels[r] || 'iam.resource.' + r));
  keys.push(...[...src.matchAll(/\{ key: '(\w+)', icon/g)].map((m) => `ig.${m[1]}.lead`));
  for (const key of new Set(keys)) for (const lang of LANGS) {
    assert.notEqual(text(key, lang), key, key);
    assert.ok(text(key, lang), `${key} ${lang}`);
  }
});

test('G43-G49, G72, G73: the named windows hold no English of their own', () => {
  const app = read('public/js/app.js');
  const part = (name) => { const at = app.indexOf(`function ${name}(`); return app.slice(at, app.indexOf('\n}\n', at)); };
  const windows = {
    search: part('globalSearch'), bell: part('showNotifications'), profile: part('showAccountSecurity'), brand: part('showSettings'),
    users: read('public/js/views/users.js'), integrations: read('public/js/views/integrations.js'), org: read('public/js/views/org.js'),
  };
  // Product and protocol names are the same in every language.
  const names = /^(?:DATA_DIR|Ollama|DeepSeek|OpenAI|Webhooks|URL|HTML|SSO|Cmd\/Ctrl\+J|Microsoft|Google|Authorization: Bearer.*|X-[\w-]+|LDAP.*|Active Directory|OpenLDAP.*|Issuer URL)$/;
  for (const [name, src] of Object.entries(windows)) {
    assert.ok(src.length > 500, name);
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const found = [
      ...[...code.matchAll(/<(?:h\d|p|label|button|option|strong|th|span|div|small|legend|summary)\b[^<>]*>\s*([A-Z][A-Za-z'’,. /&()-]{2,}?)\s*(?=[<$])/g)].map((m) => m[1].trim()),
      ...[...code.matchAll(/(?:toast|new Error)\(\s*[`']([A-Z][^`']*)/g)].map((m) => m[1]),
      ...[...code.matchAll(/(?:title|label|submitLabel): [`']([A-Z][a-z][^`']*)/g)].map((m) => m[1]),
      ...[...code.matchAll(/esc\('([A-Z][a-z]+(?: [\w-]+)+)'\)/g)].map((m) => m[1]),
      ...[...code.matchAll(/(?:title|aria-label)="([A-Z][a-z][^"$]*)"/g)].map((m) => m[1]),
    ].filter((s) => !names.test(s));
    assert.deepEqual(found, [], name);
  }
});
