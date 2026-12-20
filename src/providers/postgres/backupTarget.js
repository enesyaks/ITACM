'use strict';
const fs=require('node:fs');
const path=require('node:path');
const dns=require('node:dns').promises;
const https=require('node:https');
const ip=require('ipaddr.js');
const {HttpError}=require('../../utils/httpError');
const {encryptSecret,decryptSecret}=require('../../utils/secretCrypto');
const {query}=require('./pool');
const config=require('../../config');

function invalid(){throw HttpError.badRequest('backup.invalid');}
function field(value,pattern,max=128){
  if(typeof value!=='string'||value.length>max||!pattern.test(value))invalid();
  return value;
}
function destination(input,previous){
  const {provider}=input;
  if(provider==='local')return null;
  if(!['s3','minio'].includes(provider))invalid();
  const region=field(input.region,/^[a-z0-9][a-z0-9-]{0,62}$/);
  const bucket=field(input.bucket,/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/);
  if(bucket.includes('..')||ip.isValid(bucket))invalid();
  const prefix=field(input.prefix??'',/^[a-zA-Z0-9_/.-]*$/,256).replace(/^\/+|\/+$/g,'');
  if(prefix.split('/').some(p=>p==='.'||p==='..'))invalid();
  let origin='https://s3.'+region+(region.startsWith('cn-')?'.amazonaws.com.cn':'.amazonaws.com');
  if(provider==='minio'){
    const raw=field(input.endpoint,/^https:\/\/[a-zA-Z0-9.-]+(:[0-9]+)?\/?$/,300);
    try{origin=new URL(raw).origin;}catch{invalid();}
  }
  const endpoint=new URL(origin);
  if(!endpoint.hostname||endpoint.hostname.endsWith('.')||endpoint.port==='0')invalid();
  const target={provider,region,bucket,prefix,endpoint:origin};
  if(!input.accessKey&&!input.secretKey){
    if(!previous||Object.keys(target).some(k=>target[k]!==previous[k]))throw HttpError.badRequest('backup.reenter');
    return previous;
  }
  return {...target,accessKey:field(input.accessKey,/^[!-~]{3,128}$/),secretKey:field(input.secretKey,/^[!-~]{8,512}$/,512)};
}
function permitted(address,endpoint,provider){
  const addr=ip.process(address);
  const kind=addr.range();
  if(kind==='unicast')return true;
  const allowed=(process.env.MINIO_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);
  return provider==='minio'&&['private','uniqueLocal'].includes(kind)&&allowed.includes(endpoint);
}
async function clientFor(target){
  const url=new URL(target.endpoint);
  const addresses=await dns.lookup(url.hostname,{all:true});
  if(!addresses.length||addresses.some(a=>!permitted(a.address,url.origin,target.provider)))
    throw HttpError.badRequest('backup.blocked');
  // Pin the validated address for the entire operation, including multipart requests.
  const agent=new https.Agent({keepAlive:true,rejectUnauthorized:true,maxSockets:3,
    lookup(host,options,cb){
      if(host!==url.hostname)return cb(new Error('Unexpected host'));
      const first=addresses[0];
      if(options.all)return cb(null,[first]);
      cb(null,first.address,first.family);
    }});
  const {S3Client}=require('@aws-sdk/client-s3');
  const {NodeHttpHandler}=require('@smithy/node-http-handler');
  const client=new S3Client({
    region:target.region,endpoint:url.origin,forcePathStyle:true,followRegionRedirects:false,
    useArnRegion:false,maxAttempts:2,credentials:{accessKeyId:target.accessKey,secretAccessKey:target.secretKey},
    requestHandler:new NodeHttpHandler({httpsAgent:agent,connectionTimeout:5000,socketTimeout:45000})
  });
  client.middlewareStack.add(next=>async args=>{
    const r=args.request;
    if(r.protocol!=='https:'||r.hostname!==url.hostname||Number(r.port||443)!==Number(url.port||443))throw new Error('Unexpected endpoint');
    return next(args);
  },{step:'build',name:'checkBackupEndpoint'});
  return client;
}
async function test(target){
  if(!target)invalid();
  let client;
  try{
    const {HeadBucketCommand}=require('@aws-sdk/client-s3');
    client=await clientFor(target);
    await client.send(new HeadBucketCommand({Bucket:target.bucket}),{abortSignal:AbortSignal.timeout(10000)});
  }catch(err){
    if(err instanceof HttpError)throw err;
    throw HttpError.badGateway('backup.failed');
  }finally{client?.destroy();}
}
async function uploadPair(target,files){
  const {Upload}=require('@aws-sdk/lib-storage');
  const client=await clientFor(target);
  try{
    for(const file of files){
      const body=fs.createReadStream(file);
      try{
        const Key=[target.prefix,path.basename(file)].filter(Boolean).join('/');
        const partSize=Math.max(8*1024**2,Math.ceil(fs.statSync(file).size/9999));
        await new Upload({client,queueSize:2,partSize,leavePartsOnError:false,
          params:{Bucket:target.bucket,Key,Body:body,ContentType:'application/gzip'}}).done();
      }finally{body.destroy();}
    }
  }finally{client.destroy();}
}
async function read(){
  const {rows:[row]}=await query('SELECT * FROM backup_policy');
  if(!row)return {enabled:config.backup.enabled,hour:config.backup.hour,keep:config.backup.keep,revision:0,target:null};
  const target=row.destination?JSON.parse(decryptSecret(row.destination)||'null'):null;
  return {enabled:row.enabled,hour:row.hour,keep:row.keep,revision:row.revision,target,locked:!!row.destination&&!target};
}
async function view(){
  const {target,...data}=await read();
  const {rows:[last]}=await query('SELECT outcome,updated_at,history,CASE WHEN upload_revision=$1 THEN last_upload END AS last_upload FROM backup_status',[data.revision]);
  const {provider='local',bucket='',region='us-east-1',prefix='itacm',endpoint=''}=target||{};
  return {...data,last,provider,bucket,region,prefix,endpoint:provider==='minio'?endpoint:'',
    zone:Intl.DateTimeFormat().resolvedOptions().timeZone};
}
async function configure(input,probe=false){
  const prev=await read();
  if(input?.revision!==prev.revision)throw HttpError.conflict('backup.changed');
  const target=destination(input,prev.target);
  const {enabled,hour,keep}=input;
  if(!probe&&(typeof enabled!=='boolean'||!Number.isInteger(hour)||hour<0||hour>23||!Number.isInteger(keep)||keep<1||keep>365))invalid();
  if(target||probe)await test(target);
  if(probe)return true;
  const values=[enabled,hour,keep,target?encryptSecret(JSON.stringify(target)):null];
  const result=prev.revision===0?
    await query('INSERT INTO backup_policy(enabled,hour,keep,destination) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',values):
    await query('UPDATE backup_policy SET enabled=$1,hour=$2,keep=$3,destination=$4,revision=revision+1 WHERE revision=$5',[...values,prev.revision]);
  if(!result.rowCount)throw HttpError.conflict('backup.changed');
  return true;
}
async function record(outcome, {revision,provider,scheduled,started,bytes}={}){
  // Never persist the destination, credentials, file paths or raw error messages here.
  const entry=outcome==='running'?[]:[{
    outcome, provider, scheduled, revision, bytes,
    at:new Date().toISOString(), durationMs:Math.max(0,Date.now()-started)
  }];
  await query(`INSERT INTO backup_status(outcome,history,last_upload,upload_revision)
    VALUES ($1,$2::jsonb,CASE WHEN $1='remoteOk' THEN now() END,
            CASE WHEN $1='remoteOk' THEN $3::integer END)
    ON CONFLICT(singleton) DO UPDATE SET outcome=excluded.outcome,updated_at=now(),
      history=(excluded.history || backup_status.history) - 12,
      last_upload=COALESCE(excluded.last_upload,backup_status.last_upload),
      upload_revision=COALESCE(excluded.upload_revision,backup_status.upload_revision)`,
    [outcome,JSON.stringify(entry),revision]);
}
module.exports={clientFor,read,view,configure,destination,permitted,uploadPair,record,test};
