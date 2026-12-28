'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };

/** Browser tabs sharing one BroadcastChannel; counts the streams they keep open. */
function browser() {
  const channels = new Set();
  const live = new Set();
  let clock = 1000;
  class Channel {
    constructor() { channels.add(this); }
    postMessage(data) { const from = this; queueMicrotask(() => channels.forEach((c) => c !== from && c.onmessage?.({ data }))); }
    close() { channels.delete(this); }
  }
  const tab = (uid = 'u1', { shared = true } = {}) => {
    const events = {}, timers = [];
    const state = { refreshed: 0, writers: [] };
    const ctx = vm.createContext({
      BroadcastChannel: shared ? Channel : undefined,
      AbortController, TextDecoderStream, ReadableStream, console,
      Date: { now: () => clock += 1 }, Math,
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
      setInterval: (fn, ms) => { timers.push({ fn, ms, every: true }); return timers.length; }, clearInterval() {},
      addEventListener: (name, fn) => { (events[name] ||= []).push(fn); },
      Auth: { token: 't-' + uid, profile: { uid } },
      fetch: async (url, { signal }) => {
        assert.equal(url, '/api/me/notifications/stream');
        const entry = {};
        live.add(entry);
        signal.addEventListener('abort', () => live.delete(entry));
        const body = new ReadableStream({ start(c) { state.push = (s) => c.enqueue(new TextEncoder().encode(s)); state.end = () => { live.delete(entry); c.close(); }; signal.addEventListener('abort', () => { try { c.error(new Error('aborted')); } catch { /* closed */ } }); } });
        return { ok: true, body };
      },
    });
    vm.runInContext(read('live-inbox.js') + ';this.LiveInbox=LiveInbox;', ctx);
    const start = () => ctx.LiveInbox.start(async () => { state.refreshed += 1; });
    start();
    return Object.assign(state, {
      inbox: ctx.LiveInbox, start,
      fire: (name, e = {}) => (events[name] || []).forEach((fn) => fn(e)),
      later: (ms) => timers.filter((x) => x.ms <= ms && !x.done).forEach((x) => { if (!x.every) x.done = true; x.fn(); }),
    });
  };
  return { tab, live, pass: (ms) => { clock += ms; } };
}

test('leaving a page closes its live stream, and coming back opens it again', async () => {
  const { tab, live } = browser();
  const a = tab('u1', { shared: false });
  await settle();
  assert.equal(live.size, 1);
  a.fire('pagehide', { persisted: true });
  await settle();
  assert.equal(live.size, 0);
  a.fire('pageshow', { persisted: true });
  await settle();
  assert.equal(live.size, 1);
});

test('eight tabs of one person share one stream and all hear about news', async () => {
  const { tab, live } = browser();
  const tabs = [];
  for (let i = 0; i < 8; i += 1) { tabs.push(tab()); await settle(); }
  assert.equal(live.size, 1);
  const before = tabs.map((x) => x.refreshed);
  tabs[7].push('data: refresh\n\n');
  await settle();
  assert.deepEqual(tabs.map((x, i) => x.refreshed - before[i]), Array(8).fill(1));
  assert.ok(tabs.every((x) => x.inbox.live));
});

test('tabs opened at the same moment still end up with exactly one stream', async () => {
  const { tab, live } = browser();
  for (let i = 0; i < 4; i += 1) tab();
  await settle();
  assert.equal(live.size, 1);
});

test('another tab takes over when the one with the stream closes or dies silently', async () => {
  const { tab, live, pass } = browser();
  const a = tab(); await settle();
  const b = tab(); await settle();
  b.fire('pagehide');
  await settle(); a.later(1000); await settle();
  assert.equal(live.size, 1);
  assert.equal(a.inbox.live || false, false, 'waits for the first word of the new stream');
  a.push('data: ready\n\n'); await settle();
  assert.equal(a.inbox.live, true);

  const c = tab(); await settle();
  live.clear(); // c crashed: no goodbye
  pass(90000); a.later(20000); await settle();
  assert.equal(live.size, 1);
  assert.ok(c);
});

test('two people signed in on two tabs keep a stream each; signing out closes it', async () => {
  const { tab, live } = browser();
  const a = tab('u1'); const b = tab('u2');
  await settle();
  assert.equal(live.size, 2);
  a.inbox.stop();
  await settle();
  assert.equal(live.size, 1);
  assert.ok(b);
});

test('only a refused session signs the person out on reload; an outage keeps it', () => {
  const app = read('app.js');
  const src = app.match(/function sessionRefused[\s\S]*?\n}/)?.[0];
  assert.ok(src, 'sessionRefused is missing');
  const refused = vm.runInNewContext(`(${src})`);
  for (const status of [401, 403, 404]) assert.equal(refused({ status }), true, String(status));
  for (const err of [{ status: 503 }, { status: 500 }, { status: 502 }, { status: 429 }, { status: 408 }, new TypeError('Failed to fetch')]) {
    assert.equal(refused(err), false, String(err.status || err.name));
  }
  assert.doesNotMatch(app, /catch \{ Auth\.clear\(\); \}/);
});

test('a database outage does not open the first-run wizard', () => {
  const rule = read('app.js').match(/First run → onboarding wizard\.[\s\S]*?if \((.*)\) \{/)[1];
  const opens = (AppConfig) => vm.runInNewContext(rule, { AppConfig });
  assert.equal(opens({ onboarded: false, configError: null }), true);
  assert.equal(opens({ onboarded: true, configError: null }), false);
  // With the database away the server cannot know and answers "not set up".
  assert.equal(opens({ onboarded: false, configError: 'Database unavailable' }), false);
});

test('changing another Hardware filter keeps the chosen company', () => {
  const src = read('views/assets.js');
  const cur = src.slice(src.indexOf('const cur = () => ({'), src.indexOf('});', src.indexOf('const cur = () => ({')));
  const read1 = src.slice(0, src.indexOf('const cur = () => ({'));
  for (const [, key] of read1.matchAll(/csvList\(params\.(\w+)\)/g)) assert.match(cur, new RegExp(`\\b${key}:`), key);
});
