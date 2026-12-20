'use strict';
const {withTransaction}=require('./pool');
const mail=require('./notificationService');

// One notification per incident, including across restarts and concurrent schedulers.
async function notify(outcome){
  const failure=['failed','partial'].includes(outcome);
  const incident=await withTransaction(async c=>{
    const {rows:[row]}=await c.query(`UPDATE backup_status SET alert_state=$1
      WHERE singleton AND alert_state IS DISTINCT FROM $1 AND outcome=$2
      RETURNING (SELECT language FROM app_settings WHERE id=1) AS lang`,
      [failure?outcome:null,outcome]);
    if(!row || !failure)return null;
    const tr=row.lang==='tr';
    const title=outcome==='partial'
      ?(tr?'Uzak yedek yüklenemedi':'Remote backup upload failed')
      :(tr?'Yedekleme başarısız':'Backup failed');
    const body=(outcome==='partial'
      ?(tr?'Yerel kopya korundu. Hedef bağlantısını kontrol edin.':'Local copy retained. Check the remote connection.')
      :(tr?'Disk alanını ve veritabanı araçlarını kontrol edin.':'Check disk space and database tools.'))+
      (tr?' Ayarlar → Sistem sağlığı ve depolama':' Settings → System health and storage');
    const {rows}=await c.query(`WITH sent AS (
      INSERT INTO notifications(user_id,type,title,body,link)
      SELECT id,'storage',$1,$2,'#/storage' FROM users WHERE role IN ('Owner','Admin') AND status='Active'
      RETURNING user_id)
      SELECT DISTINCT lower(trim(email)) email FROM users JOIN sent ON users.id=sent.user_id
      WHERE email IS NOT NULL`,[title,body]);
    return {title,body,rows};
  });
  if(!incident)return;
  const cfg=await mail.getMailConfig();
  if(!mail.hasMailTransport(cfg.smtp))return;
  for(const {email} of incident.rows){
    if(!/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(email))continue;
    await mail.sendMail({topic:'backup',to:email,subject:'ITACM · '+incident.title,text:incident.body},cfg)
      .catch(()=>console.warn('[backup] incident email failed'));
  }
}
module.exports={notify};
