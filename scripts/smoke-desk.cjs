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
    const demoPassword = process.env.SEED_DEMO_PASSWORD || 'Demo123!';
    const helpdesk = await browser.newPage({ viewport: { width: 1192, height: 739 } });
    await helpdesk.goto(url.href);
    await helpdesk.fill('#login-form [name=email]', 'demo.helpdesk@example.com');
    await helpdesk.fill('#login-form [name=password]', demoPassword);
    await helpdesk.click('#login-btn');
    await helpdesk.waitForSelector('.location-ring');
    await visit(helpdesk, '#/tickets');
    await helpdesk.waitForSelector('#tk-new');
    assert.equal(await helpdesk.locator('#tk-report, .desk-config, #team18').count(), 0);
    assert.ok(await helpdesk.isVisible('#tk-calendar'));
    await helpdesk.close();
    const p = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    const errors = [];
    p.setDefaultTimeout(8000);
    p.on('pageerror', (err) => errors.push(err.message));
    await p.goto(url.href);
    await p.fill('#login-form [name=email]', 'demo.admin@example.com');
    await p.fill('#login-form [name=password]', demoPassword);
    await p.click('#login-btn');
    await p.waitForSelector('.location-ring');
    await p.addLocatorHandler(p.locator('#obn-due-later'), b=>b.click());
    await p.addLocatorHandler(p.locator('#sdob-skip'), (button) => button.click());
    // Read the demo, but keep this suite independent of writes or a real portal account.
    const posts = [];
    let saved;
    const group = { levels: ['manager', 'department'], mode: 'all' };
    await p.route('**/api/**', async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === '/api/request-templates') {
        if (req.method() === 'PUT') saved = req.postDataJSON();
        const data = saved?.items || [{ id: 'test', name: 'Laptop', approvalLevels: [group], enabled: true }];
        return route.fulfill({ json: { success: true, data } });
      }
      if (path.startsWith('/api/me/')) {
        let data = [];
        if (path === '/api/me/tickets')
          data = [
            {
              id: 'example',
              number: 'INC-1',
              subject: 'Printer',
              status: 'open',
              type: 'incident',
              priority: 'medium',
            },
          ];
        if (path === '/api/me/request-templates')
          data = [
            {
              id: 'example',
              name: 'Laptop',
              amountThreshold: 1000,
              approval: [{ approvers: ['Finance'], conditional: true }],
            },
          ];
        if (req.method() === 'POST') {
          posts.push(req.postDataJSON());
          data = { id: 'example' };
        }
        return route.fulfill({ json: { success: true, data } });
      }
      if (req.method() === 'PATCH' && path.startsWith('/api/tickets/')) {
        return route.fulfill({ status: 400, json: { success: false, message: 'Simulated failure' } });
      }
      if (req.method() !== 'GET') return route.abort();
      return route.continue();
    });
    await visit(p, '#/tickets');
    assert.equal(await p.locator('#tk-report, .desk-config, #team18').count(), 3);
    const dismiss = () => p.keyboard.press('Escape');
    const settings = async (selector) => {
      await p.click('.desk-config summary');
      await p.click(selector);
    };
    const noOverflow = async () =>
      assert.ok(
        await p.evaluate(() =>
          [...document.querySelectorAll('.modal-body,.modal,#view')].every(
            (e) => e.scrollWidth <= e.clientWidth + 2
          )
        )
      );
    await p.click('#tk-new');
    await p.click('#tk-c-save');
    assert.equal(await p.getAttribute('#tk-c-subject', 'aria-invalid'), 'true');
    await p.selectOption('#tk-c-urgency', 'high');
    await p.selectOption('#tk-c-impact', 'high');
    assert.ok(await p.isVisible('#tk-priority-preview .pill-rose'));
    await noOverflow();
    await dismiss();

    await p.locator('.tk-row .cell-title').first().click();
    await p.fill('#tk-d-comment', 'Draft');
    const prev = await p.inputValue('#tk-d-status');
    await p.selectOption('#tk-d-status', { index: 1 });
    await p.waitForFunction((s) => document.querySelector('#tk-d-status').value === s, prev);
    assert.equal(await p.inputValue('#tk-d-comment'), 'Draft');
    await noOverflow();
    await dismiss();
    const statusRequest = p.waitForRequest((req) => new URL(req.url()).searchParams.get('status') === 'open');
    await p.selectOption('#tk-f-status', 'exact-open');
    assert.equal(new URL((await statusRequest).url()).searchParams.has('open'), false);
    await p.selectOption('#tk-f-priority', 'high');
    await p.click('#tk-mode-board');
    await p.waitForSelector('.tk-board');
    assert.equal(await p.inputValue('#tk-f-priority'), 'high');
    await p.click('#tk-mode-list');
    assert.equal(await p.inputValue('#tk-f-status'), 'exact-open');
    await p.click('#desk-clear');
    await settings('#tk-templates');
    await p.fill('.rt-name', 'Updated');
    await p.click('#rt-save');
    await p.waitForSelector('#rt-save', { state: 'detached' });
    assert.deepEqual(saved.items[0].approvalLevels, [group]);
    assert.deepEqual(saved.removed, []);
    assert.equal(typeof saved.approvals.enabled, 'boolean');
    await settings('#tk-sla');
    await p.fill('#sla-high-resp', '0');
    assert.ok(await p.isDisabled('#sla-save'));
    await p.fill('#sla-high-resp', '30');
    await p.fill('#sla-high-res', '25');
    assert.ok(await p.isDisabled('#sla-save'));
    await p.fill('#sla-high-res', '180');
    assert.ok(await p.isEnabled('#sla-save'));
    await dismiss();

    await settings('#tk-workflow');
    await p.click('#wf-reset');
    await p.setViewportSize({ width: 390, height: 844 });
    await p.selectOption('#wf-from', 'new');
    for (const dest of ['open', 'in_progress', 'cancelled']) await p.click('[data-destination=' + dest + ']');
    assert.ok(await p.isDisabled('#wf-save'));
    await p.click('#wf-reset');
    await p.fill('#wf-autoclose', '2');
    await p.selectOption('#wf-from', 'resolved');
    await p.click('[data-destination=closed]');
    assert.ok(await p.isDisabled('#wf-save'));
    await p.click('#wf-reset');
    assert.ok(await p.isEnabled('#wf-save'));
    assert.equal(await p.inputValue('#wf-autoclose'), '0');
    await noOverflow();
    await dismiss();
    await p.click('#tk-calendar');
    await p.waitForSelector('[data-day]');
    const current = await p.innerText('#month-label');
    await p.click('[data-move="1"]');
    await p.waitForSelector('[data-day]');
    assert.notEqual(await p.innerText('#month-label'), current);
    await noOverflow();
    await dismiss();

    await p.evaluate(() => Views.myTickets(document.querySelector('#view')));
    await p.fill('#mine-q', 'NotFound');
    assert.equal(await p.innerText('#mine-count'), '0');
    await p.fill('#mine-q', 'Printer');
    assert.equal(await p.innerText('#mine-count'), '1');
    await p.click('#mtk-new');
    await p.click('[data-v=incident]');
    await p.fill('#mtk-c-subject', 'Test subject');
    await p.fill('#mtk-c-desc', 'Draft description');
    await p.click('#mtk-c-change');
    await p.click('[data-v="tpl:example"]');
    assert.equal(await p.inputValue('#mtk-c-subject'), 'Test subject');
    assert.equal(await p.inputValue('#mtk-c-desc'), 'Draft description');
    assert.match(await p.innerText('#mtk-approval-preview'), /Finance/);
    await p.fill('#mtk-c-amount', '-1');
    await p.click('#mtk-c-save');
    assert.equal(posts.length, 0);
    await p.fill('#mtk-c-amount', '320.50');
    assert.equal(await p.innerText('#mtk-approval-preview'), '');
    await noOverflow();
    await p.click('#mtk-c-save');
    await p.waitForSelector('#mtk-wiz', { state: 'detached' });
    assert.deepEqual(posts, [
      { templateId: 'example', subject: 'Test subject', description: 'Draft description', amount: 320.5 },
    ]);
    assert.deepEqual(errors, []);
    console.log('Service desk smoke passed');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
