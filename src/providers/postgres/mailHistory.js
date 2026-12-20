'use strict';
const {query}=require('./pool');
const {encryptSecret,decryptSecret}=require('../../utils/secretCrypto');
const {HttpError}=require('../../utils/httpError');
const {isUuid}=require('./rowMapper');

async function track(message,send,id=null){
  const {topic='email',to}=message;
  if(!id){
    try{
      const result=await query(`INSERT INTO outgoing_mail(state,recipients,topic)
        VALUES('queued',$1,$2) RETURNING id`,[Array.isArray(to)?to.length:1,topic]);
      id=result.rows[0].id;
    }catch{return send();} // delivery remains available during migration
  }
  try{
    const result=await send();
    await query("UPDATE outgoing_mail SET state='sent',updated_at=now(),payload=NULL,error_code=NULL WHERE id=$1",[id]).catch(()=>{});
    require('./integrationHealth').observe('smtp',false).catch(()=>{});
    return result;
  }catch(err){
    // Only explicit non-credential templates may be replayed. No drafts, attachments or login links.
    let payload=null;
    if(['ticket','sla','hr','approval'].includes(topic)&&!message.attachments?.length){
      const raw=JSON.stringify(message);
      if(raw.length<250000)payload=encryptSecret(raw);
    }
    const code=String(err.code||err.status||'SMTP').slice(0,32);
    await query("UPDATE outgoing_mail SET state='failed',updated_at=now(),error_code=$2,payload=$3 WHERE id=$1",[id,code,payload]).catch(()=>{});
    require('./integrationHealth').observe('smtp',true).catch(()=>{});
    throw err;
  }
}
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
  const {rows:[job]}=await query(`UPDATE outgoing_mail SET state='queued',attempts=attempts+1,
    updated_at=now(),retried_by=$2 WHERE id=$1 AND topic=$3 AND payload IS NOT NULL AND state='failed'
    AND created_at>now()-interval '24 hours' RETURNING payload`,[id,uid,topic]);
  if(!job)throw HttpError.conflict('Message unavailable');
  let msg;
  try{msg=JSON.parse(decryptSecret(job.payload));}
  catch{
    await query("UPDATE outgoing_mail SET state='failed',error_code='EXPIRED',payload=NULL WHERE id=$1",[id]);
    throw HttpError.conflict('Expired message');
  }
  await track(msg,()=>send(msg),id);
}
async function prune(){
  await query("DELETE FROM outgoing_mail USING storage_policy WHERE created_at<now()-make_interval(days=>mail_days)");
  await query("UPDATE outgoing_mail SET payload=NULL WHERE payload IS NOT NULL AND created_at<now()-interval '24 hours'");
}
module.exports={track,list,retry,prune};
