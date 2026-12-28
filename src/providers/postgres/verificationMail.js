'use strict';
const {query} = require('./pool');
const mail = require('./notificationService');
const {renderTemplate} = require('../../utils/emailTemplates');

// Resolve again on every read, send and decision. A former manager cannot act on an old link.
const currentSeat = `EXISTS (SELECT FROM review_targets v WHERE v.id=i.item_id AND v.kind=replace(i.kind,'_manager','')
  AND v.employee_id=i.employee_id AND i.reviewer_id=CASE WHEN i.kind LIKE '%_manager' THEN v.manager_id ELSE v.employee_id END)`;

function baseUrl(config) {
  const raw = config.notify.appUrl || process.env.APP_URL || process.env.PUBLIC_URL;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch { return ''; }
}

async function ready(config) {
  const cfg = config || await mail.getMailConfig();
  return !!(cfg.notify.enabled && mail.hasMailTransport(cfg.smtp) && baseUrl(cfg));
}

async function deliver(job,config,templates,language) {
  const {event,source_id:id,recipient} = job;
  const base = baseUrl(config);
  const staff = ['handover_accepted','handover_disputed'].includes(event);
  const manager = event === 'verification_overdue';
  const {rows:[person]} = await query(`SELECT e.full_name,e.email,e.status,c.name,
    EXISTS(SELECT 1 FROM users u WHERE lower(u.email)=lower(e.email) AND u.status='Active') AS login
    FROM employees e LEFT JOIN companies c ON c.id=e.company_id WHERE e.id=$1`,[recipient]);
  if (!person || (!staff && (!person.login || person.status!=='Active'))) return;
  const vars = {companyName:person.name || config.companyName, employeeName:person.full_name,
    appUrl:base+(staff?'/#/handover?verification=1':'/#/zimmetlerim')};
  if (event.startsWith('handover_')) {
    if (event!=='handover_reminder' && !config.notify[staff?'receiptResults':'receiptInvite']) return;
    const {rows:[h]} = await query(`SELECT ack_token,ack_at,disputed_at,jsonb_array_length(items) AS count,id AS doc,NULL::text AS tag,dispute_log
      FROM handovers WHERE id=$1 AND employee_id=$2
      UNION ALL SELECT ack_token,ack_at,disputed_at,1,parent_id,coalesce(items->0->>'phoneNumber',items->0->>'assetTag'),dispute_log
      FROM receipt_parts WHERE id=$1 AND employee_id=$2`,[id,recipient]);
    if (!h || (!staff && (!h.ack_token || h.ack_at || h.disputed_at))) return;
    if(event==='handover_disputed' && (!h.disputed_at || h.dispute_log?.length))return;
    vars.handoverId='HF-'+h.doc.slice(0,8).toUpperCase()+(h.tag?' · '+h.tag:'');
    if(event==='handover_disputed')vars.appUrl+='&dispute='+id;
    vars.itemCount=h.count;
  } else {
    // Resolve ownership again at send time so a retry cannot reveal a former team's data.
    const {rows} = await query(`SELECT r.due,e.full_name,count(*)::int AS n FROM verification_items i
      JOIN verification_rounds r ON r.id=i.round_id JOIN employees e ON e.id=i.employee_id
      WHERE i.round_id=$1 AND ${manager?"i.result='expired'":'i.result IS NULL'} AND e.status='Active'
      AND ${manager?"e.manager_employee_id=$2 AND i.kind NOT LIKE '%_manager'":'coalesce(i.reviewer_id,e.id)=$2'}
      AND (i.reviewer_id IS NULL OR ${currentSeat})
      AND ${manager?'r.due<=now()':'r.due>now()'} AND ($3 NOT IN ('verification_start','equipment_manager','license_manager','license_employee') OR NOT r.reminded)
      GROUP BY r.due,e.id,e.full_name ORDER BY e.full_name`,[id,recipient,event]);
    if (!rows.length) return;
    vars.dueAt=new Date(rows[0].due).toLocaleDateString(language || 'en',{dateStyle:'long'});
    vars.itemCount=rows.reduce((sum,r)=>sum+r.n,0);
    if (manager) vars.itemList=rows.map(r=>r.full_name+' · '+r.n).join('\n');
  }
  const to=staff?config.notify.to:person.email;
  if (staff && !to?.length) throw new Error('Missing IT recipients');
  if (!staff && !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(to)) throw new Error('Invalid employee address');
  const rendered=renderTemplate(templates[event],vars);
  await mail.sendMail({topic:event,to,blindCopy:staff,subject:rendered.subject,text:rendered.bodyText,html:rendered.bodyHtml},config);
}

let running=false;
async function drain() {
  if (running) return;
  running=true;
  try {
    await query("DELETE FROM verification_mail WHERE created_at < now()-interval '2 days'");
    if (!(await query('SELECT 1 FROM verification_mail WHERE ready_at<=now() LIMIT 1')).rowCount) return;
    const config=await mail.getMailConfig();
    if (!await ready(config)) return;
    const templates=await mail.getEmailTemplates();
    const {rows:[settings]}=await query('SELECT language FROM app_settings WHERE id=1');
    for (let n=0;n<100;n++) {
      const {rows:[job]}=await query(`UPDATE verification_mail SET attempts=attempts+1,ready_at=now()+interval '15 minutes'
        WHERE (event,source_id,recipient) IN (SELECT event,source_id,recipient FROM verification_mail
        WHERE ready_at<=now() ORDER BY ready_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
      if (!job) break;
      const key=[job.event,job.source_id,job.recipient];
      try {
        await deliver(job,config,templates,settings.language);
        await query('DELETE FROM verification_mail WHERE event=$1 AND source_id=$2 AND recipient=$3',key);
      } catch {
        console.warn('[verification mail] delivery failed',job.event,job.source_id,job.attempts);
        if (job.attempts>=4) await query('UPDATE verification_mail SET ready_at=NULL WHERE event=$1 AND source_id=$2 AND recipient=$3',key);
      }
    }
  } finally { running=false; }
}
module.exports={ready,drain,currentSeat};
