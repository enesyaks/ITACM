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
    const writes = [];
    let active = true,
      read = false;
    const tk = {
      id: 'example',
      number: 'INC-1042',
      subject: 'Laptop',
      status: 'open',
      priority: 'medium',
      type: 'incident',
      createdAt: new Date().toISOString(),
      description: 'Support request',
      comments: [{ authorName: 'Helpdesk', body: 'A'.repeat(125), createdAt: new Date().toISOString() }],
    };
    await p.route('**/api/**', async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      const success = (data) => route.fulfill({ json: { success: true, data } });
      if (req.method() !== 'GET') {
        writes.push(req.method() + ' ' + path);
        if (path === '/api/auth/users/demo-portal/status' && req.method() === 'PUT') {
          active = req.postDataJSON().status === 'Active';
          return success({});
        }
        if (path === '/api/me/notifications/example/read') {
          read = true;
          return success({});
        }
        return route.abort();
      }
      if (/^\/api\/employees\/[a-f0-9-]{36}$/.test(path)) {
        const res = await route.fetch(),
          obj = await res.json();
        Object.assign(obj.data, { portalUserId: 'demo-portal', hasPortalAccess: active, status: 'Active' });
        return route.fulfill({ json: obj });
      }
      if (path === '/api/me/notifications')
        return success({
          unread: read ? 0 : 1,
          items: [
            {
              id: 'example',
              title: 'INC-1042 · assigned to you',
              type: 'ticket_assigned',
              createdAt: tk.createdAt,
              readAt: read ? tk.createdAt : null,
            },
          ],
        });
      if (path.startsWith('/api/me/'))
        return success(path === '/api/me/tickets/example' ? tk : path === '/api/me/tickets' ? [tk] : []);
      return route.continue();
    });
    await visit(p, '#/providers');
    await p.fill('#pc-find', 'zz-no-provider');
    assert.equal(await p.locator('[data-open-provider]:visible').count(), 0);
    await p.click('[data-pc-filter="Expiring"]');
    await p.waitForSelector('[data-view-contract]');
    assert.equal(await p.inputValue('#pc-c-status'), 'Expiring');
    await p.locator('[data-view-contract]').first().click();
    await p.waitForSelector('.ops-fields');
    await p.evaluate(() => closeModal());
    await visit(p, '#/maintenance');
    if (await p.locator('.mnt-row:not(.is-done)').count()) {
      const first = p.locator('.mnt-row:not(.is-done)').first();
      const tag = await first.locator('.mono').first().innerText();
      await p.fill('#mnt-find', tag);
      assert.ok(await first.isVisible());
    }
    await visit(p, '#/employees');
    await p.locator('[data-assets]:visible').first().click();
    for (const expected of [false, true]) {
      await p.click('#emp-access-status');
      await p.click('#confirm-yes');
      await p.waitForSelector('#emp-access-status');
      assert.equal(active, expected);
    }
    await p.evaluate(() => closeModal());
    await p.click('#btn-notifications');
    await p.waitForSelector('#notif-feed');
    assert.equal(read, false);
    await p.click('#notif-feed');
    await p.click('.ops-feed [data-unread=true]');
    await p.click('.ops-feed .ops-note.is-unread');
    await p.waitForSelector('.ops-feed .ops-note:not(.is-unread)');
    assert.ok(read);
    await p.evaluate(() => showSettings());
    for (const preset of await p.locator('[data-roll]').all()) {
      await preset.click();
      const decoded = await p.locator('#lbl-preview .al-bc').evaluate(async (el) => {
        const image = await loadHtmlImage(
          'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(el.querySelector('svg').outerHTML)
        );
        const canvas = document.createElement('canvas');
        canvas.width = Math.round((el.clientWidth * 203) / 96);
        canvas.height = Math.round((el.clientHeight * 203) / 96);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        return decodeCanvasWithZXing(await loadZXing(), canvas);
      });
      assert.equal(decoded, 'IT-1042');
      assert.ok(
        await p
          .locator('#lbl-preview .asset-label')
          .evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && !!e.querySelector('svg'))
      );
    }
    await p.evaluate(() => closeModal());
    await p.evaluate(() => Views.myTickets(document.querySelector('#view'), { open: 'example' }));
    await p.waitForSelector('#ops-jump');
    for (const width of [1440, 390, 320]) {
      await p.setViewportSize({ width, height: 845 });
      assert.ok(
        await p.locator('.ops-ticket').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
        'ticket width ' + width
      );
      await p.click('#ops-jump');
      assert.equal(await p.evaluate(() => document.activeElement.id), 'mtk-d-comment');
    }
    assert.deepEqual(writes, [
      'PUT /api/auth/users/demo-portal/status',
      'PUT /api/auth/users/demo-portal/status',
      'POST /api/me/notifications/example/read',
    ]);
    assert.deepEqual(errors, []);
    console.log(
      'PASS providers, contracts, portal access, notifications, roll sizes, portal ticket at three widths'
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
