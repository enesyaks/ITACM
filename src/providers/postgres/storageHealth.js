'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {query,withTransaction}=require('./pool');
const {dataRoot}=require('../../utils/docStorage');
const {HttpError}=require('../../utils/httpError');
const backup=require('./backupService');

const tables=['handover','maintenance','ticket','kb','contract','license','provider'];
const refs=tables.map(k=>`SELECT storage_path FROM ${k}_documents WHERE storage_path IS NOT NULL`).join(' UNION ALL ');
function level(p){return p>=90?90:p>=80?80:0;}
async function disk(){
  await fs.mkdir(dataRoot(),{recursive:true});
  const s=await fs.statfs(dataRoot());
  const total=s.blocks*s.bsize,free=s.bavail*s.bsize;
  return {total,free,percent:Math.floor(100*(total-free)/total)};
}
async function sample(){
  const d=await disk(),next=level(d.percent);
  await withTransaction(async c=>{
    await c.query('INSERT INTO storage_daily(bytes,free) VALUES ($1,$2) ON CONFLICT(day) DO UPDATE SET bytes=excluded.bytes,free=excluded.free',[d.total-d.free,d.free]);
    const {rows:[policy]}=await c.query('SELECT alert FROM storage_policy FOR UPDATE');
    if(policy.alert===next)return;
    await c.query('UPDATE storage_policy SET alert=$1',[next]);
    if(next>policy.alert)await c.query(`INSERT INTO notifications(user_id,type,title,body,link)
      SELECT id,'storage',$1,$2,'#/storage' FROM users WHERE role IN ('Owner','Admin') AND status='Active'`,
      ['ITACM · Disk '+d.percent+'%',Math.floor(d.free/1048576)+' MiB available']);
  });
}
async function update(input,uid){
  const values=['read_days','unread_days','mail_days'].map(k=>input?.[k]);
  if(values.some((v,i)=>!Number.isInteger(v)||v<7||v>(i===1?730:365))||values[1]<values[0])
    throw HttpError.badRequest('Invalid retention period');
  await withTransaction(async c=>{
    await c.query('UPDATE storage_policy SET read_days=$1,unread_days=$2,mail_days=$3',values);
    await c.query("INSERT INTO system_audit_log(action,actor_id,meta) VALUES ('storage.policy',$1,$2)",[uid,JSON.stringify({days:values})]);
  });
}
let active,last;
async function inspect(){
  const groups={},orphans=[];
  let bytes=0,count=0,orphanCount=0,orphanBytes=0;
  const pending=[];
  async function check(){
    if(!pending.length)return;
    const {rows}=await query(`SELECT storage_path FROM (${refs}) d WHERE storage_path=ANY($1::text[])`,[pending.map(x=>x.file)]);
    const known=new Set(rows.map(r=>r.storage_path));
    for(const x of pending.splice(0))if(!known.has(x.file)){
      orphanCount++;orphanBytes+=x.size;
      if(orphans.length<50)orphans.push(x.file);
    }
  }
  async function walk(dir){
    const root=path.join(dataRoot(),dir);
    let entries;
    try{entries=await fs.opendir(root);}catch(e){if(e.code==='ENOENT')return;throw e;}
    for await(const f of entries){
      const file=dir+'/'+f.name;
      if(f.isDirectory())await walk(file);
      if(!f.isFile())continue;
      const st=await fs.lstat(path.join(dataRoot(),file)).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(!st?.isFile())continue;
      const k=tables.includes(file.split('/')[1])?file.split('/')[1]:'other';
      groups[k]=(groups[k]||0)+st.size;bytes+=st.size;count++;
      if(st.mtimeMs<Date.now()-86400000)pending.push({file,size:st.size});
      if(pending.length>=500)await check();
    }
  }
  await walk('documents');await check();
  return last={at:Date.now(),bytes,count,groups,orphans,orphanCount,orphanBytes};
}
function scan(){
  if(!active)active=inspect().finally(()=>{active=null;});
  return active;
}
async function overview(){
  const start=performance.now();
  const {pool}=require('./pool');
  await query('SELECT 1');
  const runtime={dbMs:Math.ceil(performance.now()-start),queue:pool.waitingCount,rss:process.memoryUsage().rss,minutes:Math.floor(process.uptime()/60)};
  const [volume,policy,db,history]=await Promise.all([disk(),query('SELECT * FROM storage_policy'),
    query("SELECT pg_database_size(current_database())::float8 AS bytes,pg_total_relation_size('system_audit_log')::float8 AS audit"),
    query("SELECT day::text,bytes::float8 FROM storage_daily WHERE day>=current_date-365 ORDER BY day")]);
  if(!last&&!active)scan().catch(err=>console.warn('[storage] scan',err.message));
  const schedule=await require('./backupTarget').read();
  const files=backup.listBackups();
  let size=0,latest=null;
  for(const f of files){
    size+=f.bytes;
    const docs=await fs.stat(f.path.replace('.sql.gz','.documents.tar.gz')).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(docs){size+=docs.size;latest??=f.mtimeMs;}
  }
  return {volume,runtime,policy:policy.rows[0],db:db.rows[0],history:history.rows,scan:last,scanning:Boolean(active),
    backups:{size,latest,enabled:schedule.enabled,keep:schedule.keep}};
}
module.exports={sample,scan,overview,update,level};
