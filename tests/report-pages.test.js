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
