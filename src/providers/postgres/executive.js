'use strict';
const {query}=require('./pool');
async function summary(){
  const {rows:[totals]}=await query(`SELECT currency,
    (SELECT coalesce(sum(cost),0) FROM assets WHERE status NOT IN ('Sold','Scrap')) AS hardware,
    (SELECT count(*) FROM employees WHERE status='Active') AS people,
    (SELECT count(*) FROM users WHERE status='Active' AND NOT mfa_enabled) AS unprotected,
    (SELECT count(*) FROM approval_requests WHERE status='pending' AND created_at<now()-interval '7 days') AS waiting,
    (SELECT count(*) FROM assets WHERE warranty_end_date BETWEEN current_date AND current_date+30 AND status NOT IN ('Sold','Scrap')) AS expiring
    FROM app_settings WHERE id=1`);
  const {rows:departments}=await query(`SELECT coalesce(e.department,'—') AS label,sum(a.cost) AS amount,count(*) AS units
    FROM assets a LEFT JOIN employees e ON e.id=a.current_employee_id WHERE a.status NOT IN ('Sold','Scrap')
    GROUP BY 1 ORDER BY sum(a.cost) DESC NULLS LAST`);
  const {rows:months}=await query(`SELECT to_char(m,'YYYY-MM') AS label,
    (SELECT coalesce(sum(cost),0) FROM assets WHERE purchase_date>=m AND purchase_date<m+interval '1 month') AS assets,
    (SELECT coalesce(sum(cost),0) FROM maintenance_logs WHERE sent_date>=m AND sent_date<m+interval '1 month') AS repairs
    FROM generate_series(date_trunc('month',now())-interval '5 months',date_trunc('month',now()), interval '1 month') m`);
  const {rows:licenses}=await query(`SELECT coalesce(purchase_currency,'—') AS label,
    sum(purchase_amount*greatest(0,total_seats-used_seats)/nullif(total_seats,0)) AS idle,
    sum(purchase_amount) FILTER(WHERE expiration_date BETWEEN current_date AND current_date+90) AS renewal
    FROM licenses WHERE cancelled_at IS NULL AND purchase_amount IS NOT NULL AND (expiration_date IS NULL OR expiration_date>=current_date) GROUP BY 1`);
  const own=`((t.alone_resolved_at IS NOT NULL AND t.status IN ('resolved','closed')) OR ${require('./ticketService').measuredNow('t')})`;
  const {rows:desk}=await query(`SELECT coalesce(u.username,'—') AS label,count(*) AS volume,
    count(*) FILTER(WHERE t.resolved_at IS NOT NULL) AS resolved,
    count(*) FILTER(WHERE ${own} AND t.resolve_due_at IS NOT NULL) AS measured,
    count(*) FILTER(WHERE ${own} AND t.resolve_due_at IS NOT NULL AND (t.resolve_breached_at IS NOT NULL OR coalesce(t.resolved_at,t.closed_at,t.sla_paused_at,now())>t.resolve_due_at)) AS late
    FROM tickets t LEFT JOIN users u ON t.assignee_user_id=u.id WHERE t.created_at>=now()-interval '30 days' AND lower(t.status) NOT IN ('cancelled','canceled')
    GROUP BY 1 ORDER BY count(*) DESC`);
  return {totals,departments,months,licenses,desk};
}
async function pdf(){
  const d=await summary(),t=d.totals;
  const doc=new (require('pdfkit'))({size:'A4',margin:48});
  const chunks=[];
  const done=new Promise((resolve,reject)=>doc.on('data',x=>chunks.push(x)).on('end',()=>resolve(Buffer.concat(chunks))).on('error',reject));
  doc.fontSize(10).fillColor('#5146d9').text('ITACM     /     '+new Date().toISOString().slice(0,10)).moveDown();
  doc.fontSize(24).fillColor('#142540').text('Executive overview').moveDown();
  const line=s=>doc.fontSize(11).fillColor('#213659').text(s).moveDown(.5);
  const section=s=>doc.moveDown().fontSize(14).fillColor('#5146d9').text(s).moveDown(.5);
  line('Hardware acquisition value     '+t.hardware+' '+t.currency+'     /     Active employees     '+t.people);
  line('MFA off     '+t.unprotected+'     /     Approvals over 7 days     '+t.waiting+'     /     Warranty due     '+t.expiring);
  section('Hardware purchases and repair costs · '+t.currency);
  for(const r of d.months)line(r.label+'      '+r.assets+'     /     '+r.repairs);
  section('Licenses · unallocated estimate and upcoming 90 days');
  for(const r of d.licenses)line(r.label+'     '+Number(r.idle).toFixed(2)+'     /     '+Number(r.renewal).toFixed(2));
  section('Service desk · last 30 days');
  const total=k=>d.desk.reduce((a,r)=>a+Number(r[k]),0);
  line('Tickets     '+total('volume')+'     /     Resolved     '+total('resolved')+'     /     Late     '+total('late')+' of '+total('measured')+' measured');
  doc.end();return done;
}
async function monthly(){
  const claim=await query(`UPDATE center_policy SET last_pdf=current_date WHERE monthly_pdf AND id=1
    AND (last_pdf IS NULL OR last_pdf<date_trunc('month',now())) RETURNING id`);
  if(!claim.rowCount)return;
  try{
    const {rows}=await query("SELECT email FROM users WHERE role='Owner' AND status='Active'");
    const content=await pdf();
    for(const r of rows){
      if(!/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(r.email))throw Error('Invalid recipient');
      await require('./notificationService').sendMail({topic:'reports',to:r.email,subject:'ITACM · Executive overview',text:'Monthly overview attached.',attachments:[{filename:'ITACM.pdf',content}]});
    }
  }catch(e){
    await query("INSERT INTO center_events(kind) VALUES('pdf_failed')");
    throw e;
  }
}
module.exports={summary,pdf,monthly};
