'use strict';
// Run through storage-load.sh --soak in a disposable fixture only.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const jwt=require('jsonwebtoken');
const url=new URL(process.env.DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');
assert.equal(url.pathname,'/itacm_storage_bench');
const {pool,query}=require('../src/providers/postgres/pool');
const {MAX_BYTES}=require('../src/utils/uploadGuard');
const inbox=require('../src/providers/postgres/inappService');
const audit=require('../src/providers/postgres/auditService');
const docs=require('../src/providers/postgres/documentService');
const server=require('../src/app').createApp().listen(0,'127.0.0.1');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const stats={writes:0,uploads:0,rejected:0,duplicates:0,peakMiB:0};
const writes=[],uploads=[];
async function run(){
  const {rows:users}=await query("SELECT id,email,role FROM users WHERE email LIKE 'test%@bench.invalid'");
  assert.equal(users.length,100);
  const {rows:employees}=await query('SELECT id FROM employees LIMIT 200');
  const tokens=users.map(u=>jwt.sign({sub:u.id,email:u.email,role:u.role,jti:randomUUID()},process.env.JWT_SECRET,{issuer:'itacm',expiresIn:'30m'}));
  const start=performance.now();
  const end=start+600000;
  const m=setInterval(()=>{stats.peakMiB=Math.max(stats.peakMiB,Math.round(process.memoryUsage().rss/1048576));},50);
  m.unref();
  const progress=setInterval(()=>console.error('seconds',Math.round((performance.now()-start)/1000),stats),60000);
  progress.unref();
  async function upload(i,extra=0){
    const t=performance.now();
    const buf=Buffer.alloc(MAX_BYTES+extra,32);
    buf.write('%PDF-1.4\n% fixture '+i+'\n');
    buf.write('%%EOF',buf.length-5);
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/employees/'+employees[i%200].id+'/documents',{
      method:'POST',headers:{Authorization:'Bearer '+tokens[i%100],'Content-Type':'application/json'},
      body:JSON.stringify({filename:'test.pdf',base64:buf.toString('base64')}),signal:AbortSignal.timeout(30000)});
    const body=await res.json();
    if(extra){assert.equal(res.status,400);assert.match(body.error,/8MB/);stats.rejected++;return;}
    assert.ok(res.ok,JSON.stringify(body).slice(0,160));
    const file=await docs.getDocument(body.data.id);
    assert.ok(file.buffer.equals(buf));
    if(body.data.duplicate)stats.duplicates++;else stats.uploads++;
    uploads.push(performance.now()-t);
  }
  async function batches(){
    await upload(0,1);
    for(let i=0;performance.now()<end;i++){
      const t=performance.now();
      await Promise.all([upload(i),upload(i),upload(i+200)]);
      await sleep(Math.max(0,Math.min(5000-(performance.now()-t),end-performance.now())));
    }
  }
  async function writer(i){
    let j=0;
    while(performance.now()<end){
      const t=performance.now(),user=users[(j+i)%100];
      const result=i%2?await inbox.create({userId:user.id,title:'soak '+j,type:'bench'}):
        await audit.logEvent({action:'bench.write',actorId:user.id,summary:'test '+j});
      assert.ok(result);
      writes.push(performance.now()-t);stats.writes++;j++;
      await sleep(20);
    }
  }
  await Promise.all([batches(),...Array.from({length:10},(_,i)=>writer(i))]);
  clearInterval(m);clearInterval(progress);
  const {rows:[counts]}=await query("SELECT (SELECT count(*) FROM notifications WHERE type='bench')+(SELECT count(*) FROM system_audit_log WHERE action='bench.write') AS n, (SELECT count(*) FROM handover_documents) AS files");
  assert.equal(Number(counts.n),stats.writes);
  assert.equal(Number(counts.files),stats.uploads);
  assert.equal(stats.uploads,stats.duplicates*2);
  for(const samples of [writes,uploads]){
    samples.sort((a,b)=>a-b);
    console.error(samples.length,'p50 p95 p99 max ms',...[.5,.95,.99,1].map(q=>Math.round(samples[Math.ceil(samples.length*q)-1])));
  }
  console.error('verified',stats,Math.round((performance.now()-start)/1000),'seconds');
}
run().catch(e=>{console.error(e);process.exit(1);}).finally(async()=>{server.close();await pool.end();});
