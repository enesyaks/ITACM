// Run only against the disposable fixture in storage-load.sql.
const assert=require('node:assert/strict');
const jwt=require('jsonwebtoken');
const {randomUUID}=require('node:crypto');
const url=new URL(process.env.DATABASE_URL);
assert.equal(url.hostname,'127.0.0.1');
assert.equal(url.pathname,'/itacm_storage_bench');
const {pool}=require('../src/providers/postgres/pool');
const app=require('../src/app').createApp();
const server=app.listen(0,'127.0.0.1');
async function run(){
  const {rows}=await pool.query("SELECT id,email,role FROM users WHERE email LIKE 'test%@bench.invalid'");
  assert.equal(rows.length,100);
  const tokens=rows.map(u=>jwt.sign({sub:u.id,email:u.email,role:u.role,jti:randomUUID()},process.env.JWT_SECRET,{issuer:'itacm',expiresIn:'10m'}));
  const results={};let errors=0,peak=0;
  const monitor=setInterval(()=>{peak=Math.max(peak,process.memoryUsage().rss);},50);
  monitor.unref();
  const paths=['assets?limit=25','tickets?limit=25','storage','audit?limit=25','me/notifications?limit=20'];
  const start=performance.now();
  async function request(path,i){
    const t=performance.now();
    try{
      const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{headers:{Authorization:'Bearer '+tokens[i]},signal:AbortSignal.timeout(60000)});
      const body=await res.arrayBuffer();
      if(path.endsWith('/pdf'))assert.equal(Buffer.from(body).subarray(0,4).toString(),'%PDF');
      else if(res.ok)assert.equal(JSON.parse(Buffer.from(body).toString()).success,true);
      if(!res.ok||!body.byteLength)throw Error(res.status+' '+Buffer.from(body).toString().slice(0,90));
      (results[path]??=[]).push(performance.now()-t);
    }catch(e){if(errors++<4)console.error(path,e.message);}
  }
  await Promise.all(tokens.map(async(_,i)=>{
    for(let j=0;j<paths.length;j++)await request(paths[(j+i)%paths.length],i);
  }));
  console.error('mixed elapsed ms',Math.round(performance.now()-start));
  const id=(await pool.query('SELECT id FROM handovers LIMIT 1')).rows[0].id;
  for(const path of ['dashboard/stats','tickets/report','handovers/'+id+'/pdf'])
    await Promise.all(tokens.slice(0,4).map((_,i)=>request(path,i)));
  for(const [key,ms] of Object.entries(results)){
    ms.sort((a,b)=>a-b);
    console.error(key.replace(/handovers\/[^/]+/,'handovers/:id'),ms.length,'p50 p95 max',...[.5,.95,1].map(q=>Math.round(ms[Math.ceil(q*ms.length)-1])));
  }
  clearInterval(monitor);console.error('errors',errors,'peak RSS MiB',Math.round(peak/1048576));
  assert.equal(errors,0);
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{server.close();await pool.end();});
