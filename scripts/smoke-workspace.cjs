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
        body: '<button id="btn-display"></button><button id="ws-ops"></button><button id="ws-purchases"></button><div id="modal-root"></div><div id="toast-root"></div>',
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
              config: { stock: 5, enabled: false },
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
    await page.evaluate(() => Workspace.operations());
    assert.equal(await page.locator('#ops-config input[name=stock]').inputValue(), '5');
    await page.evaluate(() => Workspace.purchases());
    await page.click('[data-po] summary');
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
