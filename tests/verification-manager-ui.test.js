'use strict';
// Device and line checks answered by a manager: what each answer is called,
// what is asked again, and what happens when the item moved on meanwhile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8');

/** Runs the real screen with a tiny page around it. */
function screen(replies) {
  const calls = [], toasts = [], modals = [];
  const buttons = [];
  const el = {
    html: '', isConnected: true, closest: () => null,
    set innerHTML(v) {
      this.html = v; buttons.length = 0;
      for (const [, id, name, body] of v.matchAll(/<div class="vf-actions[^"]*" data-id="([^"]*)" data-name="([^"]*)">([\s\S]*?)<\/div>/g))
        for (const [, result] of body.matchAll(/data-v="(\w+)"/g)) buttons.push({ dataset: { v: result }, parentElement: { dataset: { id, name } } });
    },
    get innerHTML() { return this.html; },
    querySelectorAll: () => buttons,
  };
  const context = vm.createContext({
    t: (k) => k, i18nLang: () => 'tr', AppConfig: { ticketingEnabled: true }, closeModal() {}, Date, Map, Promise, String,
    esc: (v) => String(v ?? '').replace(/</g, '&lt;'),
    toast: (text) => toasts.push(text),
    openModal: (m) => modals.push(m),
    api: async (url, opts) => { calls.push([url, opts?.body]); const r = replies(url, opts); if (r instanceof Error) throw r; return r; },
  });
  vm.runInContext(read('verification.js') + ';this.V=Verification', context);
  const answer = async (id, result, note) => {
    buttons.find((b) => b.parentElement.dataset.id === id && b.dataset.v === result).onclick();
    const save = {}, area = note === undefined ? null : { value: note, focus() {} };
    modals.at(-1).onMount({ isConnected: true, querySelector: (s) => (s === 'textarea' ? area : save) });
    await save.onclick();
    return modals.at(-1);
  };
  return { el, calls, toasts, answer, mine: () => context.V.mine(el), buttons };
}
const item = (id, kind, holder = null) => ({ id, kind, holder, label: id + ' · Dell', due: '2027-01-10T00:00:00Z' });

test('a manager sees the holder and the four answers; own items keep three', async () => {
  const s = screen(() => ({ receipts: [], history: [], checks: [item('a', 'assets_manager', 'Ayşe <b>'), item('l', 'mobile_lines_manager', 'Ayşe <b>'), item('o', 'assets')] }));
  await s.mine();
  const of = (id) => s.buttons.filter((b) => b.parentElement.dataset.id === id).map((b) => b.dataset.v);
  assert.deepEqual(of('a'), ['held', 'missing', 'damaged', 'notMine']);
  assert.deepEqual(of('l'), of('a'));
  assert.deepEqual(of('o'), ['held', 'missing', 'damaged']);
  assert.ok(s.el.html.includes('Ayşe &lt;b>') && !s.el.html.includes('Ayşe <b>'));
  assert.ok(s.el.html.includes('vf.notTeam') && s.el.html.includes('vf.lost') && s.el.html.includes('vf.missing'));
});

test('"not in my team" needs no note, a missing item does', async () => {
  const s = screen((url, opts) => (opts ? { result: opts.body.result } : { receipts: [], history: [], checks: [item('a', 'assets_manager', 'Ayşe')] }));
  await s.mine();
  assert.match((await s.answer('a', 'notMine')).body, /vf\.notTeamInfo/);
  assert.equal(s.calls.at(-2)[1].result, 'notMine');
  const before = s.calls.length;
  await s.answer('a', 'missing', '  ');
  assert.equal(s.calls.length, before, 'nothing is sent without a note');
  await s.answer('a', 'missing', 'Metro');
  assert.equal(s.calls.at(-2)[1].note, 'Metro');
});

test('an item that moved on is explained and the list is read again', async () => {
  let gone = false;
  const s = screen((url, opts) => {
    if (opts) { gone = true; return Object.assign(new Error('Already answered or no longer assigned'), { status: 409 }); }
    return { receipts: [], history: [], checks: gone ? [] : [item('a', 'assets_manager', 'Ayşe')] };
  });
  await s.mine();
  await s.answer('a', 'held');
  assert.deepEqual(s.toasts, ['vf.gone']);
  assert.equal(s.el.html, '');
});

test('the answers in the history follow the kind of check', async () => {
  const at = '2027-01-01T00:00:00Z';
  const s = screen(() => ({ receipts: [], checks: [], history: [
    { id: '1', at, label: 'x', result: 'notMine', kind: 'license_manager' }, { id: '2', at, label: 'y', result: 'notMine', kind: 'assets_manager' },
    { id: '3', at, label: 'z', result: 'notMine', kind: 'license' }] }));
  await s.mine();
  assert.deepEqual([...s.el.html.matchAll(/vf\.(teamWrong|notTeam|notMine)\b/g)].map((m) => m[1]), ['teamWrong', 'notTeam', 'notMine']);
});
