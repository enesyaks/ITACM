// Run against a local demo seeded with npm run seed:all. Requires Chrome and playwright-core.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

async function visit(page, hash) {
  const generation = await page.locator('#view').getAttribute('data-nav-gen');
  const changed = await page.evaluate((target) => {
    if (location.hash === target) return false;
    location.hash = target;
    return true;
  }, hash);
  if (changed)
    await page.waitForFunction((prev) => document.querySelector('#view').dataset.navGen !== prev, generation);
  await page.locator('#view .view-loading').waitFor({ state: 'hidden' });
  await page.locator('#view :is(h1,h2,h3)').first().waitFor({ state: 'attached' });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('#view .error-state,#view .view-error').count(), 0, hash);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    hash + ' at ' + page.viewportSize().width
  );
}

(async () => {
  const url = new URL(process.env.ITACM_DEMO_URL || 'http://127.0.0.1:43876/');
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    const errors = [];
    p.setDefaultTimeout(8000);
    p.on('pageerror', (err) => errors.push(err.message));
    await p.goto(url.href);
    await p.fill('#login-form [name=email]', 'demo.admin@example.com');
    await p.fill('#login-form [name=password]', process.env.SEED_DEMO_PASSWORD || 'Demo123!');
    await p.click('#login-btn');
    await p.waitForSelector('.location-ring');
    await p.addLocatorHandler(p.locator('#obn-due-later'), b=>b.click());
    await p.addLocatorHandler(p.locator('#sdob-skip'), (button) => button.click());
    await p.click('[data-dist]');
    await p.waitForSelector('.modal');
    await p.keyboard.press('Escape');
    await p.click('.tint-amber .metric-open');
    await p.waitForSelector('#asset-new');
    assert.equal(new URLSearchParams(p.url().split('?')[1]).get('status'), 'In Repair');
    // Verify the confirmation flow using simulated responses only.
    await visit(p, '#/assets?status=Assigned');
    const choices = p.locator('input[data-sel]');
    await choices.nth(0).check();
    await choices.nth(1).check();
    assert.ok(await p.locator('#sel-all').evaluate((el) => el.indeterminate));
    await p.click('#bulk-repair');
    assert.equal(await p.locator('.bulk-preview li').count(), 2);
    await p.keyboard.press('Escape');
    await p.click('#bulk-return');
    assert.equal(await p.locator('.bulk-preview li').count(), 2);
    let requests = 0;
    const mock = (route) => {
      requests++;
      return route.fulfill({ json: { success: true, data: { pendingApproval: requests === 2 } } });
    };
    const readOnly = (route) => (route.request().method() === 'GET' ? route.continue() : route.abort());
    await p.route('**/*', readOnly);
    await p.route('**/api/assets/*/return', mock);
    await p.click('button[form="bulk-fields"]');
    assert.equal(requests,0);
    await p.fill('#bulk-fields [name=reason]','QA return');
    await p.click('button[form="bulk-fields"]');
    await p.waitForSelector('.modal-body strong + p');
    const download=p.waitForEvent('download');
    await p.click('[data-batch-csv]');
    const report=require('node:fs').readFileSync(await (await download).path(),'utf8');
    assert.equal(report.trim().split('\n').length,3);
    assert.match(report,/QA return/);
    assert.equal(requests, 2);
    assert.match(await p.locator('.modal-body strong + p').innerText(), /1$/);
    await p.keyboard.press('Escape');
    await p.unroute('**/api/assets/*/return', mock);
    await p.unroute('**/*', readOnly);
    await p.waitForSelector('#asset-new');
    await visit(p, '#/licenses');
    await p.click('#lic-new');
    await p.waitForSelector('#lic-contact input[type=hidden]', { state: 'attached' });
    await p.keyboard.press('Escape');
    await visit(p, '#/network');
    await p.locator('input[data-sel]').first().check();
    await p.click('#bulk-place');
    await p.waitForSelector('#bulk-fields [data-owner] input[type=hidden]', { state: 'attached' });
    await p.keyboard.press('Escape');
    await p.fill('#net-search', 'NoSuchAsset-QA');
    await p.waitForSelector('#bulk-place', { state: 'detached' });
    await visit(p, '#/tickets');
    await p.locator('.tk-sel').first().check();
    await p.locator('.tk-sel').nth(1).check();
    await p.selectOption('#tk-bulk-priority', { index: 1 });
    assert.equal(await p.locator('.bulk-preview li').count(), 2);
    await p.keyboard.press('Escape');
    await p.click('#tk-report');
    await p.waitForSelector('#tkr-csv');
    if (await p.locator('tr[data-agent] button').count()) {
      await p.locator('tr[data-agent] button').first().click();
      await p.waitForSelector('.modal-stacked');
      await p.keyboard.press('Escape');
    }
    await p.keyboard.press('Escape');
    await visit(p, '#/employees');
    const employee = p
      .locator('tr.emp-row')
      .filter({ has: p.locator('.badge-count', { hasText: /[1-9]/ }) })
      .first();
    await employee.click();
    await p.click('#emp-offboard');
    await p.waitForSelector('#ob-checklist');
    const n = await p.locator('tr[data-ob-row]').count();
    assert.ok(n > 0);
    await p.evaluate(() => {
      window.print = () => {};
    });
    await p.click('#ob-checklist');
    assert.equal(await p.locator('.return-sheet tbody tr').count(), n);
    await p.emulateMedia({ media: 'print' });
    assert.ok(await p.locator('.return-sheet').isVisible());
    assert.equal(await p.locator('#ob-submit').isVisible(), false);
    await p.emulateMedia({ media: 'screen' });
    await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    assert.equal(await p.locator('.return-sheet').count(), 0);
    await p.keyboard.press('Escape');
    await p.focus('#nav-filter input');
    assert.ok(
      await p.locator('#nav-filter input').evaluate((input) => {
        const style = getComputedStyle(input);
        return style.boxShadow === 'none' && style.outlineStyle === 'none' && style.borderTopWidth === '0px';
      })
    );
    await visit(p, '#/network');
    await p.click('[data-net-view=topo]');
    await p.waitForSelector('.net-topo-node text');
    await p.evaluate(() => document.fonts.ready);
    assert.ok(
      await p
        .locator('.net-topo-node text')
        .evaluateAll((lines) =>
          lines.every(
            (line) =>
              line.getComputedTextLength() <=
              Number(line.closest('g.net-topo-node').querySelector('rect').getAttribute('width')) - 27
          )
        )
    );
    await p.setViewportSize({ width: 390, height: 844 });
    await visit(p, '#/assets');
    await p.click('#asset-new');
    await p.locator('.device-index button:visible').last().click();
    assert.ok(await p.locator('.modal').evaluate((m) => m.scrollWidth <= m.clientWidth + 1));
    await p.keyboard.press('Escape');
    await visit(p, '#/catalog');
    await p.selectOption('#cat-section', 'v-lifespans');
    await p.waitForSelector('#lc-save');
    await p.selectOption('#cat-section', 'v-models');
    await p.fill('#cat-find', 'Dell');
    assert.match(await p.innerText('#cat-matches'), /^\s*[1-9]/);
    await p.fill('#cat-find', 'nonexistent-qa-item');
    assert.match(await p.innerText('#cat-matches'), /^\s*0/);
    await visit(p, '#/reports');
    await p.click('[data-rep-tab=custom]');
    assert.doesNotMatch(await p.innerText('#rep-panel-custom'), /crb\.(filt|col)\./);
    const person = p.locator('.person-option').first();
    const name = await person.locator('strong').innerText();
    await person.locator('input').click();
    await p.fill('.people-picker input[type=search]', 'nonexistent-qa-person');
    assert.equal(await p.locator('.person-selection button').count(), 1);
    await p.click('#crb-generate');
    await p.waitForSelector('#report-result tbody tr');
    assert.ok((await p.locator('#report-result tbody tr').allTextContents()).every((row) => row.includes(name)));
    await p.click('.person-selection button');
    assert.equal(await p.inputValue('[data-filter=assignment]'), '');
    assert.equal(await p.locator('#report-result tbody').count(), 0);
    await p.click('#crb-none');
    assert.ok(await p.isDisabled('#crb-generate'));
    await p.selectOption('#crb-source', 'employees');
    assert.ok(await p.isEnabled('#crb-generate'));
    assert.equal(await p.locator('.people-picker').count(), 0);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const routes = await p.locator('#nav a[data-route]').evaluateAll((els) => els.map((el) => el.hash));
    assert.ok(routes.length);
    for (const width of [1440, 390, 320, 768, 1024, 1190]) {
      await p.setViewportSize({ width, height: 900 });
      const checks = [1440, 390].includes(width)
        ? routes
        : ['#/dashboard', '#/assets', '#/employees', '#/org', '#/tickets'];
      for (const route of checks) await visit(p, route);
      console.log(width, checks.length, 'views passed');
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
