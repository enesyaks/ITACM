const test=require('node:test');
const assert=require('node:assert/strict');
const db=require('./helpers/db');
test('Delivery history and inbox',db.skipReason?{skip:db.skipReason}:{},async t=>{
  await db.setup();
  t.after(()=>db.teardown());
  const {query}=require('../../src/providers/postgres/pool');
  const history=require('../../src/providers/postgres/mailHistory');
  const inbox=require('../../src/providers/postgres/inappService');
  const fail=async()=>{throw new Error('password must not reach the log');};
  const msg={to:'staff@example.test',subject:'Example',text:'Hello',topic:'ticket'};
  await assert.rejects(history.track({...msg,topic:'access'},fail));
  await assert.rejects(history.track(msg,fail));
  const rows=await history.list();
  assert.equal(rows.find(r=>r.topic==='access').retry,false);
  const id=rows.find(r=>r.topic==='ticket').id;
  assert.ok(!JSON.stringify(rows).includes(msg.to));
  let calls=0;
  const retry=()=>history.retry(id,'ticket',db.IT_USER.uid,async m=>{
    assert.deepEqual(m,msg);calls++;return {sent:true};
  });
  const results=await Promise.allSettled([retry(),retry()]);
  assert.equal(calls,1);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await history.list()).find(r=>r.id===id).state,'sent');
  await assert.rejects(retry());
  const {rows:[u]}=await query("INSERT INTO users(username,email,password_hash,role) VALUES ('Inbox','inbox@test.local','x','Portal') RETURNING id");
  for(const type of ['ticket','handover'])await inbox.create({userId:u.id,type,title:type});
  const {rows:[batch]}=await query(`INSERT INTO verification_mail(event,source_id,recipient,ready_at)
    SELECT 'verification_start',$1,id,NULL FROM users LIMIT 2 RETURNING recipient`,[id]);
  await query(`INSERT INTO verification_mail(event,source_id,recipient,ready_at)
    VALUES ('verification_start',$1,gen_random_uuid(),NULL)`,[id]);
  await history.retry(id,'verification_start',u.id,null,batch.recipient);
  const remaining=await query('SELECT recipient FROM verification_mail WHERE source_id=$1 AND ready_at IS NULL',[id]);
  assert.ok(remaining.rowCount>=1);
  assert.ok(!remaining.rows.some(r=>r.recipient===batch.recipient));
  const filtered=await inbox.listForUser(u.id,{type:'ticket'});
  assert.equal(filtered.length,1);
  assert.equal(filtered[0].type,'ticket');
  assert.equal((await inbox.listForUser(db.IT_USER.uid,{type:'ticket'})).length,0);
});
