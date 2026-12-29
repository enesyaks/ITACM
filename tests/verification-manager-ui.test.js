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

test('items nobody could be asked about are not counted as answers or issues', async () => {
  const round = { id: 'r', plan: 'p', audience_type: 'equipment_manager', kinds: ['assets'], started: '2027-01-01', due: '2027-01-10', channel: 'app', months: 0,
    total: 10, done: 7, returned: 1, unrouted: 4, issues: 5, expired: 0, finished: false };
  const panel = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
  const host = { innerHTML: '', querySelector: () => panel, querySelectorAll: () => [] };
  const context = vm.createContext({
    t: (k) => k, i18nLang: () => 'tr', esc: String, AppConfig: {}, Auth: { canIam: () => true }, location: { hash: '' }, URLSearchParams,
    api: async () => ({ rounds: [round], issues: [], scope: null, mailReady: false }),
  });
  vm.runInContext(read('verification.js') + ';this.V=Verification', context);
  await context.V.admin({ querySelector: (s) => (s === '[data-verify-admin]' ? host : null) }, true);
  await new Promise(setImmediate);
  assert.match(panel.innerHTML, /<strong>2\/5<\/strong>vf\.progress/);
  assert.match(panel.innerHTML, /40% · 2 \/ 5 vf\.progress · 1 vf\.issues · 1 vf\.returned · 4 vf\.unrouted/);
});

test('unused license: inform the holder that IT must reclaim the seat', async ()=>{
  const s=screen((url,opts)=>opts?{result:'unused'}:{receipts:[],history:[],checks:[item('seat','license')]});
  await s.mine();
  await s.answer('seat','unused');
  assert.deepEqual(s.toasts,['vf.unusedSent']);
});

test('license dashboard: require permission and confirmation, refresh after reclaim',async()=>{
  let allowed=false,confirmed=false,posts=0;
  const issue={id:'seat',name:'Holder',note:'Zoom Pro',department:'IT',kind:'license',result:'unused',at:new Date(),actionable:true};
  const btn={dataset:{v:'reclaimSeat'},parentElement:{dataset:{id:'seat'}}};
  const panel={querySelectorAll:s=>s==='[data-v]'?[btn]:[]};
  const host={querySelector:()=>panel,querySelectorAll:()=>[]};
  const context=vm.createContext({
    Auth:{canIam:(_,action)=>action==='read'||(allowed&&action==='unassign')},
    location:{hash:''},URLSearchParams,t:k=>k,esc:String,i18nLang:()=>'tr',toast(){},
    confirmAction:async(action,opts)=>{
      assert.equal(action,'reclaimSeat');
      assert.equal(opts.name,'Zoom Pro');
      assert.equal(opts.sub[0],'Holder');
      return confirmed&&opts.run();
    },
    api:async(url,opts)=>{
      if(!opts)return {rounds:[],issues:[issue]};
      assert.equal(url,'/licenses/verification/seat/reclaim');
      assert.equal(opts.method,'POST');
      posts++;
      issue.actionable=false;issue.revoked=new Date();
      return {softwareName:'Zoom Pro'};
    }
  });
  vm.runInContext(read('verification.js')+';this.V=Verification',context);
  const render=()=>context.V.admin({querySelector:()=>host},true);
  await render();
  assert.doesNotMatch(panel.innerHTML,/data-v="reclaimSeat"/);
  allowed=true;
  await render();
  assert.match(panel.innerHTML,/data-v="reclaimSeat"/);
  await btn.onclick();
  assert.equal(posts,0);
  confirmed=true;
  await btn.onclick();
  assert.equal(posts,1);
  assert.match(panel.innerHTML,/vf.reclaimedSeat/);
  assert.doesNotMatch(panel.innerHTML,/data-v="reclaimSeat"/);
});
