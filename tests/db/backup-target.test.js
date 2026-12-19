const test=require('node:test');
const assert=require('node:assert/strict');
const db=require('./helpers/db');
test('Backup secrets remain bound to the tested destination',db.skipReason?{skip:db.skipReason}:{},async t=>{
  await db.setup();
  t.after(()=>db.teardown());
  const target=require('../../src/providers/postgres/backupTarget');
  const {S3Client}=require('@aws-sdk/client-s3');
  const mock=t.mock.method(S3Client.prototype,'send',async cmd=>{
    assert.equal(cmd.constructor.name,'HeadBucketCommand');
    return {};
  });
  const cfg={enabled:true,hour:2,keep:7,revision:0,provider:'minio',endpoint:'https://1.1.1.1',
    bucket:'test-bucket',region:'us-east-1',accessKey:'test-key',secretKey:'fixture-secret'};
  for(const ip of ['127.0.0.1','169.254.169.254','::1','::ffff:127.0.0.1'])assert.equal(target.permitted(ip,cfg.endpoint,'minio'),false);
  await assert.rejects(target.configure({...cfg,endpoint:'http://1.1.1.1'}));
  await target.configure(cfg,true);
  assert.equal((await target.view()).revision,0);
  await target.configure(cfg);
  const view=await target.view();
  assert.equal(view.accessKey,undefined);
  assert.equal(view.secretKey,undefined);
  assert.equal((await target.read()).target.secretKey,cfg.secretKey);
  await assert.rejects(target.configure({...view,bucket:'another-bucket'}));
  await assert.rejects(target.configure(cfg));
  assert.equal(mock.mock.callCount(),2);
});
