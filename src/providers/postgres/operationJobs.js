'use strict';
const {query}=require('./pool');
const {HttpError}=require('../../utils/httpError');

async function deliver(job){
  const subject='ITACM · '+job.title.replace(/[\r\n]/g,' ');
  if(job.action==='email'){
    const mail=require('./notificationService');
    const config=await mail.getMailConfig();
    const {rows}=await query("SELECT DISTINCT lower(trim(email)) email FROM users WHERE status='Active' AND role='Owner'");
    const to=rows.map(row=>row.email).filter(s=>s&&/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(s));
    if(!to.length||!mail.hasMailTransport(config.smtp))throw new Error('Mail unavailable');
    await mail.sendMail({topic:'operations',to,blindCopy:true,subject,text:subject+'\n\n'+job.summary},config);
  }else{
    // Reusing the job UUID prevents another ticket after an interrupted delivery.
    if((await query('SELECT 1 FROM tickets WHERE id=$1',[job.id])).rowCount)return;
    const {rows:[settings]}=await query('SELECT ticketing_enabled FROM app_settings WHERE id=1');
    if(!settings.ticketing_enabled)throw new Error('Service Desk disabled');
    await require('./ticketService').createTicket({
      type:'request',subject,description:job.summary,assetId:job.asset_id
    },{username:'ITACM',role:'Owner'},{operationId:job.id});
  }
}

async function drain(retryId){
  // Never retry an ambiguous SMTP delivery automatically.
  await query("UPDATE operation_jobs SET state='failed' WHERE state='running' AND updated_at<now()-interval '30 minutes'");
  for(let n=0;n<36;n++){
    const {rows:[job]}=await query(`UPDATE operation_jobs SET state='running',updated_at=now()
      WHERE id=(SELECT id FROM operation_jobs WHERE
        (($1::uuid IS NULL AND state='queued') OR (id=$1 AND state='failed'))
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,[retryId||null]);
    if(!job){
      if(retryId)throw HttpError.conflict('ops.changed');
      break;
    }
    let state='done';
    try{await deliver(job);}catch{state='failed';}
    await query('UPDATE operation_jobs SET state=$2,updated_at=now() WHERE id=$1',[job.id,state]);
    if(retryId)return state;
  }
}
module.exports={drain};
