'use strict';
const {query}=require('./pool');
const {HttpError}=require('../../utils/httpError');
const reports={
  licenses:"SELECT status,count(*)::int AS total FROM licenses WHERE expiration_date<current_date+31 GROUP BY status",
  repairs:"SELECT CASE WHEN return_date IS NULL THEN 'Open' ELSE 'Returned' END AS status,count(*)::int AS total FROM maintenance_logs GROUP BY 1",
  handover:"SELECT CASE WHEN ack_at IS NULL THEN 'Awaiting receipt' ELSE 'Confirmed' END AS status,count(*)::int AS total FROM handovers WHERE ack_at IS NOT NULL OR ack_token IS NOT NULL GROUP BY 1",
  backup:"SELECT item->>'outcome' AS status,count(*)::int AS total FROM backup_status CROSS JOIN LATERAL jsonb_array_elements(history) item GROUP BY 1",
  assets:"SELECT status,count(*)::int AS total FROM assets GROUP BY status ORDER BY status",
  tickets:"SELECT status,count(*)::int AS total FROM tickets GROUP BY status ORDER BY status",
  warranty:"SELECT CASE WHEN warranty_end_date<current_date THEN 'Expired' ELSE 'Next 30 days' END AS status,count(*)::int AS total FROM assets WHERE status NOT IN ('Sold','Scrap') AND warranty_end_date<current_date+31 GROUP BY 1",
  stock:"SELECT CASE WHEN total_stock=0 THEN 'Empty' ELSE 'Below threshold' END AS status,count(*)::int AS total FROM consumables WHERE total_stock<=minimum_stock_alert_level GROUP BY 1"
};
function next(hour,frequency,now=new Date()){
  const date=new Date(now);
  date.setUTCHours(hour,0,0,0);
  if(date<=now)date.setUTCDate(date.getUTCDate()+1);
  if(frequency==='weekly')date.setUTCDate(date.getUTCDate()+(8-date.getUTCDay())%7);
  return date;
}
async function schedule(uid,body){
  const {hour,frequency,report,format}=body;
  if(!Number.isInteger(hour)||hour<0||hour>23||!['daily','weekly'].includes(frequency)||
    !Object.hasOwn(reports,report)||!['pdf','xlsx'].includes(format))throw HttpError.badRequest('Invalid schedule');
  await query(`INSERT INTO report_schedules(user_id,report,format,frequency,hour,next_at)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[uid,report,format,frequency,hour,next(hour,frequency)]);
}
async function file(report,format){
  const {rows}=await query(reports[report]);
  const date=new Date().toISOString().slice(0,10);
  const title='ITACM / '+report+' / '+date;
  if(format==='xlsx'){
    const book=new (require('@andreeewill/exceljs').Workbook)();
    const sheet=book.addWorksheet(report);
    sheet.addRows([[title],['Status','Total'],...rows.map(r=>[r.status,r.total])]);
    sheet.getColumn(1).width=40;
    sheet.getRow(2).font={bold:true};
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  const pdf=new (require('pdfkit'))({size:'A4'});
  const chunks=[];
  const buffer=new Promise((resolve,reject)=>pdf.on('data',c=>chunks.push(c)).on('end',()=>resolve(Buffer.concat(chunks))).on('error',reject));
  pdf.fontSize(21).fillColor('#283677').text(title).moveDown();
  for(const row of rows)pdf.fontSize(13).fillColor('#23304d').text(row.status+'     '+row.total).moveDown(.6);
  pdf.end();
  return buffer;
}
async function drain(){
  const {rows}=await query(`SELECT s.*,u.email,u.role,u.permission_group_id AS "permissionGroupId",u.custom_constraints AS "customConstraints" FROM report_schedules s JOIN users u ON u.id=s.user_id
    WHERE s.next_at<=now() AND u.status='Active' ORDER BY next_at LIMIT 10`);
  for(const r of rows){
    const claimed=await query(`UPDATE report_schedules SET next_at=$2,last_at=now(),last_state='running'
      WHERE id=$1 AND next_at<=now()`,[r.id,next(r.hour,r.frequency)]);
    if(!claimed.rowCount)continue;
    let state='done';
    try{
      // A schedule must not keep delivering after a group change or revocation.
      const {checkPermission}=require('./permissionService');
      const actor={uid:r.user_id,role:r.role,permissionGroupId:r.permissionGroupId,customConstraints:r.customConstraints};
      for(const [resource,action] of [['report_schedule','manage'],['report','read'],['report','export']]){
        if(!await checkPermission(actor,resource,action))throw Error('Schedule permission revoked');
      }
      if(!/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(r.email))throw Error('Invalid recipient');
      await require('./notificationService').sendMail({topic:'reports',to:r.email,subject:'ITACM · '+r.report,
        text:'ITACM · '+r.report,attachments:[{filename:r.report+'.'+r.format,content:await file(r.report,r.format)}]});
    }catch{state='failed';}
    await query('UPDATE report_schedules SET last_state=$2 WHERE id=$1',[r.id,state]);
  }
}
module.exports={file,next,schedule,drain};
