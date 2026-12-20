const test=require('node:test');
const assert=require('node:assert/strict');
const db=require('./helpers/db');

test('Backup history keeps 12 results, scopes upload success and excludes credentials',db.skipReason?{skip:db.skipReason}:{},async t=>{
  await db.setup();
  t.after(()=>db.teardown());
  const target=require('../../src/providers/postgres/backupTarget');
  const info={started:Date.now(),scheduled:true,provider:'minio',revision:0,secretKey:'never-stored'};
  await target.record('remoteOk',info);
  await target.record('running',info);
  const first=(await target.view()).last;
  assert.ok(first.last_upload);
  assert.equal(first.history.length,1);
  for(let bytes=1;bytes<=13;bytes++)await target.record('partial',{...info,bytes});
  const recent=(await target.view()).last;
  assert.deepEqual(recent.last_upload,first.last_upload);
  assert.equal(recent.history.length,12);
  assert.equal(recent.history[0].bytes,13);
  assert.equal(recent.history[11].bytes,2);
  assert.ok(!JSON.stringify(recent).includes('never-stored'));
  await target.configure({provider:'local',enabled:false,hour:3,keep:7,revision:0});
  assert.equal((await target.view()).last.last_upload,null);
});
