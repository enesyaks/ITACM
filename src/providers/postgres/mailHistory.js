'use strict';
const {query}=require('./pool');
const {encryptSecret,decryptSecret}=require('../../utils/secretCrypto');
const {HttpError}=require('../../utils/httpError');
const {describe}=require('../../utils/mailFailure');
const {isUuid}=require('./rowMapper');

/**
 * Mail that is stored and sent again on its own. Everything else is tried once:
 * passwords and invitations ('access', 'email'), because their sender is told at
 * once and the link or password is replaced; reports, backup and operations
 * mail, because those queues do their own retrying.
 */
const QUEUED=new Set(['ticket','reply','resolution','sla','hr','approval','digest','handover']);
// Minutes until attempt 2, 3 ...: seven attempts over about ten hours.
const DELAYS=[1,5,15,60,180,360];
const LEASE="now()+interval '15 minutes'";
const MAX_PAYLOAD=4*1024*1024;
const MAX_PER_DRAIN=50;

/* ------------------------------- stored form ------------------------------- */

// Ticket files stay where they are and are read again at sending time; only the
// logo and the like travel inside the encrypted payload.
function pack(message){
  const attachments=message.attachments?.map(({content,...a})=>
    a.docId||content===undefined?a:{...a,b64:Buffer.from(content).toString('base64')});
  const raw=JSON.stringify(attachments?{...message,attachments}:message);
  return raw.length<=MAX_PAYLOAD?encryptSecret(raw):null;
}
async function unpack(payload){
  const message=JSON.parse(decryptSecret(payload));
  if(!message.attachments)return message;
  const attachments=[];
  for(const {b64,...a} of message.attachments){
    if(!a.docId){attachments.push(b64===undefined?a:{...a,content:Buffer.from(b64,'base64')});continue;}
    // A file withdrawn or made internal since must not leave with the reply.
    const {rowCount}=await query('SELECT 1 FROM ticket_documents WHERE id=$1 AND internal=false AND staff_only=false',[a.docId]);
    if(!rowCount)continue;
    try{attachments.push({...a,content:(await require('./documentService').getTicketDoc(a.docId)).buffer});}
    catch{/* a file that will not load must not lose the reply */}
  }
  return {...message,attachments};
}

/* --------------------------------- sending --------------------------------- */

/**
 * Settle one attempt. `row.attempts` is the fencing token: whoever claimed the
 * row last owns it, and a slower holder can neither send nor write a result.
 */
function settle(row,set,values=[]){
  return query(`UPDATE outgoing_mail SET updated_at=now(),${set} WHERE id=$1 AND attempts=$2 AND state='queued'`,
    [row.id,row.attempts,...values]).catch(()=>{});
}

/** Runs just before the first byte of the body leaves; throwing stops the send. */
const claimBody=row=>async()=>{
  let result;
  try{
    result=await query(`UPDATE outgoing_mail SET handed_at=now()
      WHERE id=$1 AND attempts=$2 AND state='queued' AND handed_at IS NULL`,[row.id,row.attempts]);
  }catch(err){throw Object.assign(err,{failure:{code:'DATABASE',temporary:true}});}
  if(!result.rowCount)throw Object.assign(new Error('Another worker took this message'),{superseded:true});
};

const label=f=>(f.unconfirmed?'UNCONFIRMED ':'')+f.code;

async function attempt(row,message,send,{automatic}){
  let result;
  try{
    result=await send(message,{id:row.id,onBody:claimBody(row)});
  }catch(err){
    if(err.superseded)throw err;
    const failure=err.failure||describe(err);
    const code=label(failure);
    const delay=automatic&&failure.temporary&&row.payload?DELAYS[row.attempts-1]:null;
    if(delay){
      await settle(row,"error_code=$3,handed_at=NULL,next_at=now()+make_interval(mins=>$4)",[code,delay]);
    }else{
      await settle(row,"state='failed',error_code=$3,next_at=NULL",[code]);
    }
    require('./integrationHealth').observe('smtp',true).catch(()=>{});
    if(delay)return {queued:true,reason:err.message,code,network:!!failure.network};
    throw err;
  }
  // Some addresses were told "later" while the rest accepted: only those wait.
  const later=result?.deferred;
  const delay=later?.length&&automatic&&row.payload?DELAYS[row.attempts-1]:null;
  if(delay){
    await settle(row,"payload=$3,recipients=$4,error_code=$5,handed_at=NULL,next_at=now()+make_interval(mins=>$6)",
      [pack({...message,to:later}),later.length,'DEFERRED',delay]);
  }else{
    const refused=(result?.refused||0)+(later?.length||0);
    await settle(row,"state='sent',payload=NULL,next_at=NULL,error_code=$3",[refused?`REFUSED ${refused}`:null]);
  }
  require('./integrationHealth').observe('smtp',false).catch(()=>{});
  return result;
}

/** Narrow the message to the people who may still have it. */
async function forAudience(message){
  if(!message.audience)return message;
  const to=await require('./mailAudience').allowed(message);
  if(!to.length)return null;
  return {...message,to:Array.isArray(message.to)?to:to[0]};
}

const NO_ACCESS='the recipient no longer has access';

/**
 * Send now, and keep a record. Resolves to {queued:true} when a temporary
 * failure will be retried; rejects when nothing more will happen by itself.
 */
async function track(original,send){
  const message=await forAudience(original);
  if(!message)return {skipped:true,reason:NO_ACCESS};
  const {topic='email',to}=message;
  let row;
  try{
    // Stored before the first attempt, so a restart in the middle loses nothing.
    const payload=QUEUED.has(topic)?pack(message):null;
    const {rows}=await query(`INSERT INTO outgoing_mail(state,recipients,topic,payload,next_at)
      VALUES('queued',$1,$2,$3,CASE WHEN $3::text IS NULL THEN NULL ELSE ${LEASE} END) RETURNING id,attempts`,
    [Array.isArray(to)?to.length:1,topic,payload]);
    row={...rows[0],payload};
  }catch{return send(message,{});} // delivery remains available during migration
  try{return await attempt(row,message,send,{automatic:true});}
  catch(err){
    // The queue took it over while this attempt was stuck; its outcome is reported there.
    if(err.superseded)return {queued:true,reason:err.message,code:'TAKEN'};
    throw err;
  }
}

/** Tell the desk how a mail that was left to the queue ended. */
async function report(message,ok,code){
  try{await require('./notificationService').mailSettled(message,ok,code);}
  catch(err){console.warn('[mail] outcome not recorded:',err.message);}
}

let draining=false;
/** Scheduler entry: send what is due. Safe to run on several servers at once. */
async function drain(send){
  if(draining)return 0;
  draining=true;
  let sent=0;
  try{
    // Abandoned attempts whose body had started to leave, and mail that is too old.
    const {rows:over}=await query(`UPDATE outgoing_mail SET state='failed',updated_at=now(),next_at=NULL,
        error_code=CASE WHEN handed_at IS NOT NULL THEN 'UNCONFIRMED RESTART' ELSE COALESCE(error_code,'EXPIRED') END
      WHERE state='queued' AND next_at<=now() AND (handed_at IS NOT NULL OR attempts>$1 OR created_at<now()-interval '24 hours')
      RETURNING payload,error_code`,[DELAYS.length]);
    for(const row of over){
      const message=await unpack(row.payload).catch(()=>null);
      if(message)await report(message,false,row.error_code);
    }
    for(let i=0;i<MAX_PER_DRAIN;i++){
      const {rows:[row]}=await query(`UPDATE outgoing_mail SET attempts=attempts+1,updated_at=now(),next_at=${LEASE}
        WHERE id=(SELECT id FROM outgoing_mail WHERE state='queued' AND next_at<=now() AND handed_at IS NULL
          ORDER BY next_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id,attempts,payload`);
      if(!row)break;
      let message;
      try{message=await unpack(row.payload);}
      catch{await settle(row,"state='failed',error_code='UNREADABLE',payload=NULL,next_at=NULL");continue;}
      const current=await forAudience(message);
      if(!current){
        await settle(row,"state='failed',error_code='NO_ACCESS',payload=NULL,next_at=NULL");
        continue;
      }
      try{
        const result=await attempt(row,current,send,{automatic:true});
        if(!result?.queued){sent++;await report(current,true);}
        // Nobody answers: the rest would only wait for the same timeout.
        else if(result.network)break;
      }catch(err){
        if(!err.superseded)await report(current,false,label(err.failure||describe(err)));
      }
    }
  }finally{draining=false;}
  return sent;
}

/* --------------------------------- history --------------------------------- */

async function list(){
  const {rows}=await query(`SELECT id,topic,recipients,state,attempts,updated_at AS at,error_code AS error,
    payload IS NOT NULL AND created_at>now()-interval '24 hours' AND state='failed' AS retry,NULL::uuid AS recipient
    FROM outgoing_mail UNION ALL
    SELECT source_id,event,1,CASE WHEN ready_at IS NULL THEN 'failed' ELSE 'queued' END,attempts,created_at,NULL,ready_at IS NULL AND created_at>now()-interval '2 days',recipient
    FROM verification_mail ORDER BY at DESC LIMIT 200`);
  return rows;
}
async function retry(id,topic,uid,send,recipient){
  if(!isUuid(id))throw HttpError.badRequest('Invalid message');
  if(recipient){
    if(!isUuid(recipient))throw HttpError.badRequest('Invalid recipient');
    const result=await query(`UPDATE verification_mail SET attempts=0,ready_at=now()
      WHERE source_id=$1 AND event=$2 AND recipient=$3 AND ready_at IS NULL AND created_at>now()-interval '2 days'`,[id,topic,recipient]);
    if(!result.rowCount)throw HttpError.conflict('Message unavailable');
    await require('./verificationMail').drain();
    return;
  }
  const {rows:[row]}=await query(`UPDATE outgoing_mail SET state='queued',attempts=attempts+1,
    updated_at=now(),retried_by=$2,handed_at=NULL,next_at=${LEASE} WHERE id=$1 AND topic=$3 AND payload IS NOT NULL AND state='failed'
    AND created_at>now()-interval '24 hours' RETURNING id,attempts,payload`,[id,uid,topic]);
  if(!row)throw HttpError.conflict('Message unavailable');
  let message;
  try{message=await unpack(row.payload);}
  catch{
    await settle(row,"state='failed',error_code='EXPIRED',payload=NULL,next_at=NULL");
    throw HttpError.conflict('Expired message');
  }
  const current=await forAudience(message);
  if(!current){
    await settle(row,"state='failed',error_code='NO_ACCESS',payload=NULL,next_at=NULL");
    throw HttpError.conflict('The recipient no longer has access');
  }
  await attempt(row,current,send,{automatic:false});
  await report(current,true);
}
async function prune(){
  await query("DELETE FROM outgoing_mail USING storage_policy WHERE created_at<now()-make_interval(days=>mail_days)");
  await query("UPDATE outgoing_mail SET payload=NULL WHERE payload IS NOT NULL AND state<>'queued' AND created_at<now()-interval '24 hours'");
}
module.exports={track,drain,list,retry,prune,DELAYS};
