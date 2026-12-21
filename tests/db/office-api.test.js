const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('office API quotas are finite and scoped to the matching address', db.skipReason ? {skip:db.skipReason} : {}, async t => {
  process.env.API_RATE_LIMIT='1';
  process.env.OFFICE_API_RATE_LIMIT='2';
  process.env.RATE_LIMIT_TRUSTED_CIDRS='';
  process.env.OFFICE_API_CIDRS='127.0.0.1/32';
  await db.setup();
  t.after(()=>db.teardown());
  const {createApp}=require('../../src/app');
  const config=require('../../src/config');
  for (const [cidrs,limit] of [[['127.0.0.1/32'],2],[['192.0.2.2/32'],1],[[],1]]) {
    config.security.officeCidrs=cidrs;
    const server=createApp().listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    try {
      const url='http://127.0.0.1:'+server.address().port+'/api/config';
      for(let n=0;n<limit;n++)assert.equal((await fetch(url)).status,200);
      const response=await fetch(url);
      assert.equal(response.status,429);
      assert.ok(Number(response.headers.get('Retry-After'))>0);
    } finally {
      await new Promise(resolve=>server.close(resolve));
    }
  }
});
