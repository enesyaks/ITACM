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

/** The few parts of a page that openModal and confirmAction touch. */
function page() {
  const nodes = new Map();
  const element = (id) => ({
    id, children: [], isConnected: false, innerHTML: '', className: '', style: {}, listeners: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, focus() { this.focused = true; }, closest: () => null,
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

/** Opens a confirmation; `ok()` presses its button, `part(sel)` is an element in it. */
function ask(id, options, setup = '') {
  const { ctx, modals, run } = page();
  ctx.options = options;
  if (setup) run(setup);
  ctx.answers = [];
  run(`confirmAction('${id}', options).then((v) => answers.push(v))`);
  const win = modals.lastElementChild;
  const part = (sel) => win.parts[sel];
  return { ctx, modals, run, win, part, answers: ctx.answers, ok: () => part('[data-cfm-ok]').listeners.click() };
}
const refused = (message, status) => Object.assign(new Error(message), { status });

test('G10: a window opened by a confirmed action stays open', async () => {
  for (const stack of [false, true]) {
    const q = ask('doc', { name: 'a.pdf', run: async () => {} });
    q.ctx.stack = stack;
    await q.ok();
    assert.equal(q.win.isConnected, false);
    q.run("result = openModal({ title: 'result', body: '', stack })");
    assert.deepEqual(q.modals.children, [q.ctx.result]);
  }
});

test('G14, G39: a dismissed question answers no, an accepted one what its work returned', async () => {
  const sent = [];
  const no = ask('doc', { name: 'a.pdf', run: () => sent.push('no') });
  no.run('closeModal()');
  await new Promise(setImmediate);
  assert.deepEqual(no.answers, [false]);
  const yes = ask('doc', { name: 'a.pdf', run: async () => { sent.push('yes'); } });
  await yes.ok();
  await new Promise(setImmediate);
  assert.deepEqual(yes.answers, [true]);
  const value = ask('doc', { name: 'a.pdf', run: async () => ({ id: 7 }) });
  await value.ok();
  await new Promise(setImmediate);
  assert.equal(value.answers[0].id, 7);
  assert.deepEqual(sent, ['yes']);
});

test('025: a second click while the work runs sends nothing', async () => {
  let sent = 0;
  let finish;
  const q = ask('userDel', { name: 'Ada', run: () => { sent += 1; return new Promise((done) => { finish = done; }); } });
  const first = q.ok();
  q.ok();
  assert.equal(q.part('[data-cfm-ok]').disabled, true);
  assert.equal(q.part('.modal-foot [data-close]').disabled, true);
  assert.equal(q.part('.modal-head [data-close]').focused, true, 'focus stays inside the window');
  assert.match(q.part('[data-cfm-ok]').innerHTML, /btn-spin.*cf\.w\.del/);
  finish();
  await first;
  assert.equal(sent, 1);
});

test('025: an error keeps the window and the written reason; trying again works', async () => {
  const seen = [];
  const q = ask('reject', { name: 'Laptop', reason: { max: 1000 }, run: async (why) => {
    seen.push(why);
    if (seen.length === 1) throw refused('Server is away', 503);
  } });
  const field = q.part('[data-cfm-value]');
  field.value = '  ';
  await q.ok();
  assert.deepEqual(seen, [], 'an empty reason is not sent');
  assert.equal(field.attrs['aria-invalid'], 'true');
  field.value = ' No budget ';
  await q.ok();
  assert.equal(q.win.isConnected, true);
  assert.equal(field.value, ' No budget ');
  assert.equal(field.disabled, false);
  assert.equal(q.part('.cfm-error').hidden, false);
  assert.match(q.part('.cfm-error').innerHTML, /Server is away/);
  assert.equal(q.part('[data-cfm-ok]').textContent, 'cf.retry');
  assert.deepEqual(q.answers, []);
  await q.ok();
  assert.deepEqual(seen, ['No budget', 'No budget']);
  assert.equal(q.win.isConnected, false);
});

test('025: when somebody else was faster only Close is left, and the list is read again', async () => {
  for (const err of [refused('Already decided', 409), refused('Not found', 404)]) {
    let fresh = 0;
    const q = ask('request', { name: 'Laptop', refresh: () => { fresh += 1; }, run: async () => { throw err; } });
    let removed = false;
    q.part('[data-cfm-ok]').remove = () => { removed = true; };
    await q.ok();
    assert.equal(removed, true);
    assert.equal(q.part('.modal-foot [data-close]').textContent, 'common.close');
    assert.equal(fresh, 0);
    q.run('closeModal()');
    await new Promise(setImmediate);
    assert.equal(fresh, 1);
    assert.deepEqual(q.answers, [false]);
  }
});

test('025: closing the window while the work runs does not lose its result', async () => {
  let finish;
  const q = ask('doc', { name: 'a.pdf', run: () => new Promise((done) => { finish = done; }) });
  const work = q.ok();
  q.run('closeModal()');
  assert.deepEqual(q.answers, []);
  finish({ ok: 1 });
  await work;
  await new Promise(setImmediate);
  assert.equal(q.answers[0].ok, 1);
});

test('025: focus starts on the safe choice, and on the reason when one is asked', () => {
  const run = async () => {};
  assert.equal(ask('userDel', { name: 'Ada', run }).part('.modal-foot [data-close]').focused, true);
  assert.equal(ask('backup', { name: 'Backup', run }).part('[data-cfm-ok]').focused, true);
  assert.equal(ask('reject', { name: 'Laptop', reason: { max: 500 }, run }).part('[data-cfm-value]').focused, true);
});

test('025: every question has all its texts in twelve languages, and every one asked exists', () => {
  const { run } = page();
  const all = run('CONFIRMS');
  for (const [id, [kind, , busy, bullets, undo, extra = {}]] of Object.entries(all)) {
    assert.match(kind, /^(plain|caution|final)$/, id);
    const lines = Array.isArray(bullets) ? bullets : Array.from({ length: bullets }, (_, i) => `cf.${id}.${i + 1}`);
    const keys = [`cf.${id}.t`, ...lines];
    if (undo !== null) keys.push(undo || `cf.${id}.u`);
    if (busy) keys.push('cf.w.' + busy, extra.ok || `cf.${id}.ok`);
    for (const key of keys) for (const lang of LANGS) assert.notEqual(text(key, lang), key, `${key} ${lang}`);
  }
  const code = scripts().map(read).join('\n');
  for (const [, id] of code.matchAll(/confirmAction\('(\w+)'/g)) assert.ok(all[id], id);
  for (const id of Object.keys(all)) {
    const uses = code.split(new RegExp(`'${id}'`)).length - 1;
    assert.ok(uses > 0, `${id} is asked nowhere`);
  }
  assert.doesNotMatch(code, /\b(confirmModal|askConfirm|askReason|confirmLifecycle|confirmApproval)\b/);
});

test('025: every attachment asks before it is deleted', () => {
  for (const file of ['tickets', 'kb', 'employees', 'providers', 'licenses', 'catalog-reports']) {
    const code = read(`js/views/${file}.js`);
    const at = [...code.matchAll(/confirmAction\('doc'/g)];
    assert.ok(at.length > 0, file);
    for (const m of at) assert.match(code.slice(m.index, m.index + 400), /run: \(\) => api\([^\n]*method: 'DELETE'/, file);
  }
  assert.doesNotMatch(read('js/views/tickets.js'), /try \{ await api\('\/tickets\/documents/);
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
    ctx.AppConfig.ticketingEnabled = true;
    const message = run('approvalsOffText()');
    for (const key of ['nav.tickets', 'common.settings', 'rt.title', 'rt.enableApprovals']) {
      assert.ok(message.includes(text(key, lang)), `${lang} ${key}`);
    }
    assert.ok(!message.includes('{path}'), lang);
    assert.ok(!message.includes(text('int.ticketing.toggle', lang)), lang);
  }
});

test('031 T1: with the Service Desk module off, the message first says where to turn it on', () => {
  for (const lang of LANGS) {
    const { ctx, run } = page();
    ctx.t = (k) => text(k, lang);
    ctx.AppConfig.ticketingEnabled = false;
    const message = run('approvalsOffText()');
    const place = (...keys) => message.indexOf(keys.map((k) => text(k, lang)).join(' › '));
    const module = place('nav.integrations', 'int.ticketing.title', 'int.ticketing.toggle');
    const approvals = place('nav.tickets', 'common.settings', 'rt.title', 'rt.enableApprovals');
    assert.ok(module > 0 && approvals > module, `${lang}: ${message}`);
    assert.doesNotMatch(message, /\{\w+\}/, lang);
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

/* ---- Wave D ---- */
const scripts = () => ['js', 'js/views'].flatMap((dir) => fs.readdirSync(path.join(root, dir))
  .filter((f) => f.endsWith('.js')).map((f) => `${dir}/${f}`));

test('no browser dialog is left: every question uses the app window (G68, G69)', () => {
  for (const file of scripts()) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    assert.doesNotMatch(code, /(?<![\w$.])(?:window\.)?(?:confirm|prompt|alert)\(/, file);
  }
});

test('dark theme: no fixed white surface and no unreadable pair in app.css (G40, G56, G65-G67, 011)', () => {
  const css = read('css/app.css');
  // Paper, logos and the drawings of the first-run guide stay white in both themes.
  const paper = /login|logo|\.ob-(mock|help|kpi|tr|mod-map|topo)|receipt|preview-paper|asset-label|doc-|dv-qr|iam-shot|onb-dot|toast|\.dv-(life|note)|audit-fact\.tone|af-u-clash/;
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const name = selector.replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (!paper.test(name)) assert.doesNotMatch(body, /background(-color)?:\s*#fff(fff)?\s*(;|$)/, name);
    if (/background:\s*var\(--primary-container\)/.test(body)) assert.doesNotMatch(body, /(^|[;\s])color:\s*var\(--primary\)/, name);
  }
  assert.match(css, /\.toast-error \{ background: var\(--danger-fill\)/);
  assert.doesNotMatch(read('css/workspace.css'), /\.btn-danger\)?\s*\{\s*color:\s*white/);
});

test('a solved ticket keeps its reply box in the portal, a closed one does not (S1)', () => {
  const code = read('js/views/my-tickets.js');
  assert.match(code, /const canReply = open \|\| tk\.status === 'resolved';/);
  assert.match(code, /\$\{canReply \? `\$\{open \? '' : `<p class="cell-sub" id="mtk-reopen-note">/);
  assert.match(code, /foot: `\$\{canReply \?/);
});

test('a past start date is asked about before it is sent (S4)', async () => {
  const code = read('js/views/onboarding.js');
  const cut = (name) => { const at = code.indexOf(`function ${name}(`); return code.slice(at, code.indexOf('\n}\n', at) + 2); };
  const asked = [];
  const ctx = { fmtDate: (d) => d, confirmAction: async (id, options) => { asked.push([id, options.vars.date]); return false; } };
  vm.runInNewContext(`${cut('todayISO')}\nasync ${cut('askPastStart')}\nthis.ask = askPastStart; this.today = todayISO;`, ctx);
  let sent = 0;
  const send = async () => { sent += 1; return { id: 1 }; };
  assert.equal((await ctx.ask(ctx.today(), 'Ada', send)).id, 1);
  assert.equal((await ctx.ask('2999-01-01', 'Ada', send)).id, 1);
  assert.equal(asked.length, 0);
  assert.equal(await ctx.ask('2020-01-01', 'Ada', send), false);
  assert.deepEqual([...asked[0]], ['pastStart', '2020-01-01']);
  assert.equal(sent, 2);
  assert.match(code, /await askPastStart\([\s\S]{0,120}?\(\) => api\('\/onboardings', \{ method: 'POST'/);
  assert.match(read('js/views/hr.js'), /await askPastStart\([\s\S]{0,60}?\(\) => api\('\/hr\/onboard-requests'/);
});

test('the new texts exist in all twelve languages', () => {
  for (const key of ['mtk.replyReopens', 'mail.recipients', 'mail.kind.ticket', 'mail.kind.resolution',
    'mail.kind.access', 'mail.kind.backup', 'mail.kind.onboarding', 'mail.kind.reports', 'mail.kind.test']) {
    for (const lang of LANGS) assert.notEqual(text(key, lang), key, `${key} ${lang}`);
  }
  for (const lang of LANGS) {
    assert.match(text('cf.pastStart.1', lang), /\{date\}/);
    assert.match(text('mail.recipients', lang), /\{n\}/);
  }
});

test('the reporting chart scrolls to the card it is drawn with (G63)', () => {
  const code = read('js/views/org.js');
  assert.match(code, /class="org-tree-wrap"/);
  assert.match(code, /const chart = el\.querySelector\('\.org-tree-wrap'\)/);
});

test('refusals fetched without api() are shown in the reader\u2019s language too (server texts)', () => {
  for (const file of scripts()) {
    if (/ack\.js|activate\.js|js\/api\.js/.test(file)) continue; // stand-alone pages, and api() itself
    assert.doesNotMatch(read(file), /new Error\([^\n]*(?:json|\bj|\)\))\.error\s*(?:\|\||\))/, file);
  }
});

test('a mail failure is explained first, the technical cause follows', () => {
  const code = read('js/ui.js');
  const at = code.indexOf('function mailNotSentText(');
  const ctx = { t: (key) => key };
  vm.runInNewContext(`${code.slice(at, code.indexOf('\n}\n', at) + 2)}\nthis.why = mailNotSentText;`, ctx);
  assert.equal(ctx.why({ emailStatus: 'failed', emailError: 'ECONNREFUSED' }), 'emp.grantEmailFailed (ECONNREFUSED)');
  assert.equal(ctx.why({ emailStatus: 'skipped' }), 'emp.grantSmtpOff');
  for (const file of ['js/views/users.js', 'js/views/employees.js']) assert.match(read(file), /mailNotSentText\(r\)/, file);
});

test('approving a change asks first', () => {
  assert.match(read('js/views/changes.js'), /'#ch-approve', ov\)\?\.addEventListener\('click', async \(\) => \{[\s\S]*?await confirmAction\('change'[\s\S]*?run: \(\) => decide\('approve'\)/);
});

test('025: an approval shows the currency of the request, and none when the request has none', () => {
  const { ctx, run } = page();
  ctx.AppConfig = { currency: 'TRY' };
  ctx.t = (key) => text(key, 'tr');
  run(read('js/money.js'));
  const cases = [
    [{ amount: 1000.5, snapshot: { currency: 'USD', total: 1000.5 } }, 'USD', /\$1\.000,5/],
    [{ amount: 1000.5, snapshot: { currency: 'EUR', total: 1000.5 } }, 'EUR', /€1\.000,5/],
    [{ amount: 1000.5, snapshot: { currency: 'TRY', total: 1000.5 } }, 'TRY', /₺1\.000,5/],
    [{ amount: 20, currency: 'EUR' }, 'EUR', /€20/],
  ];
  for (const [payload, code, value] of cases) {
    ctx.payload = payload;
    const [label, shown] = run('requestAmount(payload)');
    assert.equal(label, `Tahmini tutar (${code})`);
    assert.match(shown, value);
  }
  for (const lang of LANGS) {
    ctx.t = (key) => text(key, lang);
    ctx.payload = { amount: 1000.5 };
    const [label, shown] = run('requestAmount(payload)');
    assert.doesNotMatch(label + shown, /[₺$€()（）]|TRY/, lang);
    assert.ok(label.trim() && /\d/.test(shown), lang);
  }
  ctx.payload = { ticketId: 1, amount: null };
  assert.equal(run('requestAmount(payload)'), null);
  assert.equal(run('requestAmount(undefined)'), null);
  for (const file of ['tickets', 'approvals', 'my-tickets']) {
    const code = read(`js/views/${file}.js`);
    assert.match(code, /requestAmount\(/, file);
    assert.doesNotMatch(code, /'TRY'/, file);
  }
});

test('025: work that cannot be undone on the server does not lock the reader in', async () => {
  let left = 0;
  const q = ask('zimDrop', { name: 'a.pdf', leave: { label: 'Leave', run: () => { left += 1; } }, run: async () => { throw refused('Server is away', 500); } });
  const leave = q.part('[data-cfm-leave]');
  assert.match(q.win.innerHTML, /data-cfm-leave hidden/);
  await q.ok();
  assert.equal(leave.hidden, false);
  assert.equal(q.win.isConnected, true);
  leave.listeners.click();
  await new Promise(setImmediate);
  assert.equal(left, 1);
  assert.equal(q.win.isConnected, false);
  assert.deepEqual(q.answers, [false]);
});

test('025: every question that can turn out outdated reads its screen again', () => {
  // These two keep a form open underneath; what was typed there must survive.
  const form = ['pastStart', 'sameName'];
  for (const file of scripts().filter((f) => !/ui\.js$|i18n/.test(f))) {
    const code = read(file);
    for (const m of code.matchAll(/confirmAction\(/g)) {
      let i = m.index + m[0].length;
      for (let depth = 1; depth; i += 1) depth += { '(': 1, ')': -1 }[code[i]] || 0;
      const call = code.slice(m.index, i);
      if (!/\brun\b/.test(call) || form.some((id) => call.includes(`'${id}'`))) continue;
      assert.match(call, /refresh|\.\.\.opts/, `${file}: ${call.slice(0, 80)}`);
    }
  }
});

test('025: windows name a role in the reader\'s language', () => {
  const users = read('js/views/users.js');
  assert.match(users, /sub: \[email, roleLabel\(role\)\]/);
  assert.doesNotMatch(users, /sub: \[email, role\]/);
  assert.match(users, /roleLabel\(from\)\} → \$\{roleLabel\(to\)/);
  assert.match(read('js/views/entra.js'), /\[p\.match\?\.label, roleLabel\(p\.match\?\.role\)\]/);
  for (const key of ['t', '1', 'u', 'ok']) for (const lang of LANGS) assert.doesNotMatch(text(`cf.ownerOff.${key}`, lang), /Owner/, lang);
});

test('025: reading the screen again starts once the outdated window is gone', async () => {
  const q = ask('sell', { name: 'Laptop', run: async () => { throw refused('Sold', 409); } });
  q.ctx.options.refresh = () => { q.left = q.modals.children.length; };
  q.run("confirmAction('sell', options)");
  const win = q.modals.lastElementChild;
  await win.parts['[data-cfm-ok]'].listeners.click();
  const before = q.modals.children.length;
  q.run('closeModal()');
  await new Promise(setImmediate);
  assert.equal(q.left, before - 1);
});
