const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function reports(api) {
  const ctx = vm.createContext({ Views: {}, t: (key) => key, fmtMoney: String, fmtDate: String });
  for (const name of ['api', 'views/catalog-reports']) {
    vm.runInContext(fs.readFileSync(require.resolve('../public/js/' + name), 'utf8'), ctx);
  }
  ctx.api = api;
  vm.runInContext('Auth.canIamOp = () => true', ctx);
  return ctx;
}

test('status and category totals include reserved and sold assets beyond the first page', async () => {
  const calls = [];
  const ctx = reports(async (path) => {
    calls.push(path);
    const items = path.endsWith('offset=0')
      ? Array(2000).fill({ category: 'Laptop', status: 'Assigned' })
      : [{ category: 'Laptop', status: 'Sold' }, { category: 'Laptop', status: 'Reserved' }];
    return { items, total: 2002 };
  });
  ctx.setReportCompany('acme');
  const statuses = await ctx.buildReport('by-status');
  assert.deepEqual(calls, ['/assets?companyId=acme&limit=2000&offset=0', '/assets?companyId=acme&limit=2000&offset=2000']);
  assert.equal(statuses.rows.reduce((sum, row) => sum + row[1], 0), 2002);
  const categories = await ctx.buildReport('by-category');
  for (const status of ['Sold', 'Reserved']) {
    assert.equal(categories.rows[0][categories.cols.indexOf(status)], 1);
  }
});

test('maintenance preserves company on every page and propagates a failed page', async () => {
  const ctx = reports(async (path) => {
    assert.match(path, /^\/maintenance\?companyId=acme&limit=2000&offset=/);
    return path.endsWith('offset=0') ? Array(2000).fill({}) : [{ id: 'last' }];
  });
  ctx.setReportCompany('acme');
  assert.equal((await ctx.reportMaintenance())[2000].id, 'last');
  ctx.api = async (path) => {
    if (path.endsWith('offset=0')) return Array(2000).fill({});
    throw new Error('page failed');
  };
  await assert.rejects(ctx.reportMaintenance(), /page failed/);
});

test('handover reports follow the 200 receipt page size and retain the selected company', async () => {
  const ctx = reports(async (path) => {
    assert.match(path, /^\/handovers\?companyId=acme&limit=200&offset=/);
    return path.endsWith('offset=0') ? Array(200).fill({}) : [{}];
  });
  ctx.fmtDateTime = String;
  ctx.setReportCompany('acme');
  assert.equal((await ctx.buildReport('handovers')).rows.length, 201);
});

test('a backend ignoring offset cannot repeat the first page indefinitely', async () => {
  const ctx = reports(async () => Array(2000).fill({ id: 'same' }));
  await assert.rejects(ctx.reportMaintenance(), /error.crashMsg/);
});

test('read-only users get a report table without print or CSV listeners', () => {
  const ctx = reports();
  ctx.esc = String;
  ctx.$ = () => null;
  vm.runInContext('Auth.canIam = () => false', ctx);
  const slot = { scrollIntoView() {} };
  ctx.showReportResult(slot, 'Inventory', { summary: '1', cols: ['Model'], rows: [['Test laptop']] });
  assert.match(slot.innerHTML, /<td>Test laptop<\/td>/);
  assert.doesNotMatch(slot.innerHTML, /rep-print|rep-csv/);
});

test('in-place inventory search does not carry its text into a new filter view', () => {
  const ctx = vm.createContext({ window: {}, setTimeout: fn => fn(), clearTimeout() {} });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/ui.js'), 'utf8'), ctx);
  const input = {
    id: 'asset-search', value: 'Laptop', isConnected: true,
    addEventListener(name, fn) { this[name] = fn; },
  };
  const terms = [];
  const options = { inPlace: true, getValue: () => '', apply: term => terms.push(term) };
  ctx.bindDebouncedSearch(input, options);
  input.input();
  assert.deepEqual(terms, ['Laptop']);
  assert.equal(ctx.window.__itacmSearchFocus, undefined);
  const next = { ...input, value: '' };
  ctx.bindDebouncedSearch(next, options);
  assert.equal(next.value, '');
});

for (const name of ['assets', 'licenses']) {
  test(name + ' discards a delayed response after the shared view changes route', async () => {
    const el = { dataset: { navGen: '1' }, querySelector: () => ({}), innerHTML: 'next page' };
    const ctx = vm.createContext({
      Views: {}, URLSearchParams, csvList: () => [], isStaleView: () => false,
      Companies: { load: async () => {}, list: () => [] },
      Auth: { canIam: () => true, canIamOp: () => true }, t: key => key,
      Purchasing: { buys: () => true }, Renewal: { months: () => '' },
      api: async path => {
        el.dataset.navGen = '2';
        return path.startsWith('/assets?') ? { items: [], total: 0 } : [];
      },
    });
    vm.runInContext(fs.readFileSync(require.resolve('../public/js/views/' + name), 'utf8'), ctx);
    await ctx.Views[name](el);
    assert.equal(el.dataset.navGen, '2');
    assert.equal(el.innerHTML, 'next page');
  });
}

test('portal lists retry a transient transport failure only once, never a write, HTTP error or stale session', async () => {
  let calls = 0;
  const ctx = vm.createContext({
    setTimeout: fn => fn(),
    fetch: async () => { calls++; throw new TypeError('offline'); },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/api.js'), 'utf8'), ctx);
  const read = {method:'GET'};
  await assert.rejects(ctx.fetchPortalRead('/me/tickets',read),/offline/);
  assert.equal(calls,2);
  await assert.rejects(ctx.fetchPortalRead('/me/tickets',{method:'POST'}),/offline/);
  await assert.rejects(ctx.fetchPortalRead('/me/zimmet',read,()=>false),/offline/);
  await assert.rejects(ctx.fetchPortalRead('/auth/login',read),/offline/);
  assert.equal(calls,5);
  ctx.fetch = async () => { calls++; return {status:429}; };
  assert.equal((await ctx.fetchPortalRead('/me/notifications',read)).status,429);
  assert.equal(calls,6);
  ctx.fetch = async () => { if (++calls===7) throw new TypeError('offline'); return {status:200}; };
  assert.equal((await ctx.fetchPortalRead('/me/verification?limit=1',read)).status,200);
  assert.equal(calls,8);
});
