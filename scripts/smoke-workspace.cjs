// Run with playwright-core and Chrome installed. No login or running server required.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.route('http://fixture.test/**', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<button id="btn-display"></button><div id="autoview"></div><div id="poview"></div><div id="modal-root"></div><div id="toast-root"></div>',
      })
    );
    await page.goto('http://fixture.test/');
    await page.evaluate(() => {
      window.AppConfig = { currency: 'TRY', departments: ['QA'], language: 'tr' };
      window.Auth = { profile: { uid: 'fixture' }, canIam: () => true };
      window.api = async (url) =>
        url.endsWith('/purchases')
          ? {
              items: [
                {
                  id: 'test',
                  item: 'Toner',
                  quantity: 3,
                  quotes: [
                    { vendor: 'A', total: 10, currency: 'TRY' },
                    { vendor: 'B', total: 5, currency: 'TRY' },
                  ],
                },
              ],
              budgets: [],
            }
          : {
              config: { stock: 5, enabled: false, rules:[],actions:{} },pending:[],
              alerts: [],
              issues: [],
              history: [],
              repairs: [],
              projection: [],
              week: { tickets: 1, handovers: 2, repairs: 3 },
              health: { latency: 1, rss: 65, backup: null },
            };
    });
    for (const f of ['i18n', 'money', 'ui', 'workspace'])
      await page.addScriptTag({ path: path.join(__dirname, '../public/js/' + f + '.js') });
    assert.deepEqual(errors, []);
    await page.evaluate(() => { window.Views={}; location.hash='#/automation'; });
    await page.addScriptTag({ path:path.join(__dirname,'../public/js/views/automation.js') });
    await page.evaluate(() => Views.automation(document.querySelector('#autoview')));
    assert.equal(await page.locator('.au-center input[name=stock]').inputValue(),'5');
    assert.equal(await page.locator('.ops-more[open]').count(),0);
    assert.equal(await page.locator('#ops-xlsx').count(),1);
    await page.addScriptTag({ path: require('node:path').join(__dirname,'../public/js/views/purchases.js') });
    await page.evaluate(() => Views.purchases(document.querySelector('#poview')));
    assert.equal(await page.locator('.modal .po-desk, .po-desk [data-action=budget], .po-metrics').count(),0);
    await page.fill('.po-tools input','nonexistent-product');
    await page.waitForSelector('.po-desk [data-empty]');
    await page.fill('.po-tools input','');
    // 'item' is also HTMLFormControlsCollection.item(). Exercise the real
    // browser serialization path so a numeric product code cannot disappear.
    await page.evaluate(() => {
      const original = window.api;
      window.api = async (url, opts) => {
        if (opts?.method === 'POST') {
          window.draft = opts.body;
          return { id: 'test' };
        }
        return original(url);
      };
    });
    await page.click('[data-action=create]');
    await page.fill('[name=item]', '10079');
    await page.fill('[name=quantity]', '2');
    await page.click('[form=modal-form]');
    await page.waitForSelector('[data-po=test][open]');
    assert.deepEqual(await page.evaluate(() => [draft.item, draft.quantity]), ['10079', 2]);
    assert.equal(await page.locator('[data-idx]').first().getAttribute('data-idx'), '1');
    await page.click('[data-action=quote]');
    assert.equal(await page.locator('input[name=total]').getAttribute('step'), '0.01');
    assert.deepEqual(errors, []);
    console.log('Workspace smoke passed');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
