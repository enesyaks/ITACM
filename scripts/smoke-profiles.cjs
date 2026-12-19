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
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    p.setDefaultTimeout(8000);
    p.on('pageerror', (err) => errors.push(err.message));
    await p.goto(url.href);
    await p.fill('#login-form [name=email]', 'demo.admin@example.com');
    await p.fill('#login-form [name=password]', process.env.SEED_DEMO_PASSWORD || 'Demo123!');
    await p.click('#login-btn');
    await p.waitForSelector('.location-ring');
    await p.addLocatorHandler(p.locator('#obn-due-later'), b=>b.click());

    const go=async n=>{await visit(p,'#/'+n);};

    await p.addLocatorHandler(p.locator('#sdob-skip'),b=>b.click());
    for (const [route,sel] of [['assets','tr.asset-row .cell-title'],['employees','tr:has(.badge-count:not(.zero)) [data-assets]:visible']]){
      await p.setViewportSize({width:1440,height:995});await go(route);
      await p.locator(sel).first().click();await p.waitForSelector('.p360');
      for(const width of [1440,390,320]){
        await p.setViewportSize({width,height:width>400?995:844});
        await p.locator('.p360-tabs button').first().click();
        const tabs=p.locator('.p360-tabs button');
        for(let i=0;i<await tabs.count();i++){
          await tabs.nth(i).click();
          const overflow=await p.evaluate(()=>[...document.querySelectorAll('.p360,.modal-body,.p360 [role=tabpanel]:not([hidden]),.modal-foot')].map(x=>x.scrollWidth-x.clientWidth));
          assert.ok(overflow.every(x=>x<=2), [route,width,i,overflow].join(' '));
          assert.equal(await p.locator('.p360 [role=tabpanel]:visible').count(),1);
        }
        await p.keyboard.press('Home');
        assert.equal(await tabs.first().getAttribute('aria-selected'),'true');
      }
      if(route==='employees'){
        await p.locator('[data-target=emp-assigned-assets]').click();
        const table = p.locator('#emp-assigned-assets .table-wrap');
        assert.ok(await table.evaluate(el => el.scrollWidth <= el.clientWidth+2));
        const search = p.locator('.p360-search input');
        if (await search.count()) {
          const serial = await table.locator('tbody td:nth-child(3)').first().innerText();
          await search.fill('no-matches-in-demo');
          await p.locator('#emp-assigned-assets [role=status]').waitFor();
          await search.fill(serial);
          await table.locator('button.th-sort').first().click();
          assert.equal(await table.locator('tbody td:nth-child(3)').first().innerText(),serial);
        }
        await p.locator('[data-device]').first().click();await p.waitForSelector('.p360-device');
        await p.keyboard.press('Escape');await p.waitForSelector('.p360-device',{state:'detached'});
      }else{
        await p.locator('[data-target=asset-person]').click();await p.waitForSelector('.p360-person');
        await p.keyboard.press('Escape');await p.waitForSelector('.p360-person',{state:'detached'});
      }
      await p.keyboard.press('Escape');console.log('ok',route)
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
