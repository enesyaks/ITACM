'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFile,spawn}=require('node:child_process');
const {promisify}=require('node:util');
const {HttpError}=require('../../utils/httpError');
const {query}=require('./pool');
const backup=require('./backupService');
const migration=require('./migrationService');
const mail=require('./notificationService');
const targets=require('./backupTarget');
const {dataRoot}=require('../../utils/docStorage');

const {pipeline}=require('node:stream/promises');
const {ListObjectsV2Command,GetObjectCommand}=require('@aws-sdk/client-s3');
const {maxPackageBytes:maxBytes,fitsPackage}=require('../../utils/packageLimit');
const large=p=>!fitsPackage(p.dbBytes+p.documentsBytes);
async function remote(revision,fn){
  const cfg=await targets.read();
  // The screen translates the code; other API clients read the sentence.
  if(!cfg.target||cfg.locked)throw HttpError.badRequest('recovery.remote',{code:'s3_not_configured',
    message:'S3 or MinIO is not configured. Set it up in the backup settings first.'});
  if(revision!==undefined&&revision!==cfg.revision)throw HttpError.conflict('backup.changed');
  let client;
  try{
    client=await targets.clientFor(cfg.target);
    return await fn(client,cfg.target.bucket,cfg.target.prefix?cfg.target.prefix+'/':'',cfg.revision);
  }catch(e){
    if(['NoSuchKey','NotFound'].includes(e?.name))throw HttpError.badRequest('recovery.invalid');
    throw targets.remoteFailure(e);
  }finally{client?.destroy();}
}
async function listRemote(){
  return remote(undefined,async(client,Bucket,prefix,revision)=>{
    const pairs=new Map();
    let token;
    const abortSignal=AbortSignal.timeout(45000);
    do{
      const page=await client.send(new ListObjectsV2Command({Bucket,Prefix:prefix+'itacm-',ContinuationToken:token}),{abortSignal});
      for(const obj of page.Contents||[]){
        const match=/^(itacm-[0-9T_-]+)\.(sql\.gz|documents\.tar\.gz)$/.exec(obj.Key.slice(prefix.length));
        if(!match||!(obj.Size>0))continue;
        const name=match[1]+'.sql.gz';
        const item=pairs.get(name)||{name,revision};
        if(match[2]==='sql.gz'){item.dbBytes=obj.Size;item.at=+obj.LastModified;}
        else item.documentsBytes=obj.Size;
        pairs.set(name,item);
      }
      token=page.NextContinuationToken;
    }while(token);
    return [...pairs.values()].filter(x=>x.dbBytes&&x.documentsBytes).map(x=>({...x,large:large(x)})).sort((a,b)=>b.at-a.at);
  });
}
async function download(name,revision,dir){
  if(!Number.isInteger(revision)||typeof name!=='string'||!/^itacm-[0-9T_-]+\.sql\.gz$/.test(name))
    throw HttpError.badRequest('recovery.invalid');
  return remote(revision,async(client,Bucket,prefix)=>{
    let left=maxBytes;
    const abortSignal=AbortSignal.timeout(600000);
    async function fetchFile(file){
      const result=await client.send(new GetObjectCommand({Bucket,Key:prefix+file}),{abortSignal});
      const dest=path.join(dir,file);
      if(!(result.ContentLength>0)||result.ContentLength>left){
        result.Body.destroy();throw HttpError.badRequest(result.ContentLength>left?'recovery.large':'recovery.invalid');
      }
      let bytes=0;
      await pipeline(result.Body,async function*(chunks){
        for await(const chunk of chunks){
          bytes+=chunk.length;
          if(bytes>result.ContentLength)throw HttpError.badRequest('recovery.invalid');
          yield chunk;
        }
      },fs.createWriteStream(dest,{flags:'wx',mode:0o600}),{signal:abortSignal});
      if(bytes!==result.ContentLength)throw HttpError.badRequest('recovery.invalid');
      left-=bytes;
      return dest;
    }
    return {name,sql:await fetchFile(name),docs:await fetchFile(name.replace('.sql.gz','.documents.tar.gz'))};
  });
}
function snapshot(name){
  if(typeof name!=='string'||!/^itacm-[0-9T_-]+\.sql\.gz$/.test(name))return null;
  const sql=path.join(backup.backupDir(),name);
  const docs=sql.replace(/\.sql\.gz$/,'.documents.tar.gz');
  const [db,files]=[sql,docs].map(f=>fs.lstatSync(f,{throwIfNoEntry:false}));
  if(!db?.isFile()||!files?.isFile()||!db.size||!files.size)return null;
  return {sql,docs,name,dbBytes:db.size,documentsBytes:files.size,at:db.mtimeMs};
}
function list(){
  return backup.listBackups().map(f=>snapshot(f.name)).filter(Boolean)
    .map(({name,at,dbBytes,documentsBytes})=>({name,at,dbBytes,documentsBytes,large:large({dbBytes,documentsBytes})}));
}
async function hash(file){
  const h=crypto.createHash('sha256');
  for await(const chunk of fs.createReadStream(file))h.update(chunk);
  return h.digest('hex');
}
async function inspectFiles(sql,docs){
  if(!await backup.verifyBackup(sql))throw HttpError.badRequest('recovery.invalid');
  const child=spawn('tar',['tzf',docs],{stdio:['ignore','pipe','ignore'],timeout:300000});
  const closed=new Promise(resolve=>{
    child.once('error',()=>resolve(false));
    child.once('close',code=>resolve(code===0));
  });
  let files=0,seen=false;
  try{
    for await(const name of require('node:readline').createInterface({input:child.stdout})){
      migration.assertSafeArchiveMembers([name],{requireDocumentsPrefix:true});
      seen=true;
      if(!name.endsWith('/'))files++;
    }
    if(!await closed||!seen)throw new Error();
  }catch{
    child.kill();
    throw HttpError.badRequest('recovery.invalid');
  }
  return {files,digest:await hash(sql)+await hash(docs)};
}
let busy=false;
async function prepare(name,digest,uid,revision){
  let dir;
  if(busy)throw HttpError.conflict('backup.wait');
  busy=true;
  try{
    if(revision!==undefined)dir=await fs.promises.mkdtemp(path.join(dataRoot(),'.recovery-'));
    const item=dir?await download(name,revision,dir):snapshot(name);
    if(!item)throw HttpError.badRequest('recovery.invalid');
    if(!dir&&large(item))throw HttpError.badRequest('recovery.large');
    if(digest===undefined)return await inspectFiles(item.sql,item.docs);
    if(typeof digest!=='string'||!/^[a-f0-9]{128}$/.test(digest))throw HttpError.badRequest('recovery.invalid');
    await query("INSERT INTO system_audit_log(action,actor_id,meta) VALUES ('backup.package_requested',$1,$2)",[uid,JSON.stringify({name,revision})]);
    const pkg=await migration.createExportPackage({...item,digest});
    if(fs.statSync(pkg.archivePath).size>maxBytes){
      migration.cleanupExportArtifacts(pkg);
      throw HttpError.badRequest('recovery.large');
    }
    return pkg;
  }finally{busy=false;if(dir)await fs.promises.rm(dir,{recursive:true,force:true});}
}

async function diagnostics(){
  const checks=[];
  async function check(id,test){
    const start=performance.now();
    let state='failed';
    try{state=(await test())?'ok':'warning';}catch{ /* keep raw service errors private */ }
    checks.push({id,state,ms:Math.round(performance.now()-start)});
  }
  await check('PostgreSQL',async()=>{await query('SELECT 1');return true;});
  await check('write',async()=>{
    const f=await fs.promises.mkdtemp(path.join(dataRoot(),'.probe-'));
    await fs.promises.rmdir(f);
    return true;
  });
  for(const bin of ['pg_dump','psql','tar'])await check(bin,async()=>{
    await promisify(execFile)(bin,['--version'],{timeout:4000});return true;
  });
  await check('SMTP',async()=>mail.hasMailTransport((await mail.getMailConfig()).smtp));
  await check('recent',async()=>{
    const cfg=await targets.view();
    const point=list()[0];
    return !cfg.locked && point && Date.now()-point.at<36*3600000 &&
      !['failed','partial'].includes(cfg.last?.outcome) &&
      (cfg.provider==='local'||Date.parse(cfg.last?.last_upload)>Date.now()-36*3600000);
  });
  return checks;
}
module.exports={listRemote,list,prepare,inspectFiles,diagnostics};
