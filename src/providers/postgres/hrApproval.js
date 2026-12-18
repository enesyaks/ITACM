'use strict';
const {withTransaction} = require('./pool');
const {HttpError} = require('../../utils/httpError');
const {isUuid,mapRow} = require('./rowMapper');
const org = require('./orgService');

async function targetInfo(tx,id) {
  const {rows:[row]}=await tx.query(`SELECT e.*,u.role AS account_role,u.id AS account_id,
    (EXISTS(SELECT 1 FROM departments WHERE manager_employee_id=e.id)
      OR EXISTS(SELECT 1 FROM teams WHERE lead_employee_id=e.id)
      OR EXISTS(SELECT 1 FROM employees WHERE manager_employee_id=e.id AND status='Active')) AS manages
    FROM employees e LEFT JOIN users u ON lower(u.email)=lower(e.email) WHERE e.id=$1`,[id]);
  if (!row) throw HttpError.notFound('Employee not found');
  return row;
}
async function required(tx,emp,creatorId) {
  if (emp.account_role==='Owner') throw HttpError.conflict('Transfer ownership before offboarding the Owner');
  if (emp.account_id && emp.account_id===creatorId) throw HttpError.forbidden('You cannot offboard yourself');
  const ownerOnly=['Admin','Helpdesk'].includes(emp.account_role);
  if (!ownerOnly && emp.account_role!=='HR' && !emp.manages) return null;
  if (!ownerOnly) {
    const manager=await org.resolveApprover(emp.id,'manager',tx.query.bind(tx));
    if (manager) {
      const person=await approver(tx,manager.id);
      if (person && person.uid!==creatorId && person.uid!==emp.account_id) return person;
    }
  }
  const {rows:[owner]}=await tx.query(`SELECT u.id AS uid,coalesce(e.full_name,u.username) AS name,e.id
    FROM users u LEFT JOIN employees e ON lower(e.email)=lower(u.email) AND e.status='Active'
    WHERE u.role='Owner' AND u.status='Active' AND u.id IS DISTINCT FROM $1 LIMIT 1`,[creatorId]);
  if (!owner) throw HttpError.conflict('An independent Owner must approve this exit');
  return owner;
}
async function approver(tx,id) {
  if(!isUuid(id)) return null;
  return (await tx.query(`SELECT e.id,e.full_name AS name,u.id AS uid FROM employees e
    JOIN users u ON lower(u.email)=lower(e.email) WHERE e.id=$1 AND e.status='Active' AND u.status='Active'`,[id])).rows[0];
}
async function attach(tx,id,extra,requestedBy) {
  const {rows:[r]}=await tx.query(`SELECT *,event_date::text AS date_label FROM hr_requests
    WHERE id=$1 AND type='offboard' AND status='pending' FOR UPDATE`,[id]);
  if (!r) throw HttpError.conflict('Only pending offboarding requests can be reviewed');
  const target = await targetInfo(tx,r.employee_id);
  let a;
  if (extra) {
    if (!requestedBy || requestedBy===r.created_by || requestedBy===target.account_id)
      throw HttpError.forbidden('Independent IT review required');
    a = await approver(tx,extra);
    if (!a || a.uid===r.created_by || a.uid===requestedBy || a.id===r.employee_id)
      throw HttpError.badRequest('Choose another active approver with a login');
    const existing = await tx.query(`SELECT 1 FROM approval_requests
      WHERE hr_request_id=$1 AND payload->>'reviewerId'=$2`,[id,a.uid]);
    if (existing.rowCount) throw HttpError.conflict('Approver already assigned');
  } else {
    a = await required(tx,target,r.created_by);
    if (!a) return;
  }
    const {rows:[approval]} = await tx.query(`INSERT INTO approval_requests
      (type,hr_request_id,requester_name,approver_employee_id,approver_name,summary,payload)
      VALUES ('hr_request',$1,$2,$3,$4,$5,$6) RETURNING id`,[r.id,r.created_by_name,a.id,a.name,
      'Offboarding · '+r.full_name+' · '+r.date_label,
      {reviewerId:a.uid,requestedBy}]);
    await tx.query(`INSERT INTO notifications(user_id,type,title,body,link)
      VALUES($1,'approval','HR · '||$2,$3,(SELECT CASE role WHEN 'HR' THEN '#/hr' WHEN 'Portal' THEN '#/my-tickets?approval='||$4 ELSE '#/approvals?open='||$4 END FROM users WHERE id=$1))`,
      [a.uid,r.full_name,r.created_by_name,approval.id]);
}
async function check(tx,r,emp) {
  const mandatory=emp && await required(tx,emp,r?.created_by);
  if(!r && mandatory) throw HttpError.conflict('An approved HR exit request is required');
  if(!r)return;
  const {rows}=await tx.query('SELECT status,payload FROM approval_requests WHERE hr_request_id=$1',[r.id]);
  if(rows.some(a=>a.status!=='approved') || (mandatory && !rows.some(a=>a.payload.reviewerId===mandatory.uid)))
    throw HttpError.conflict('Required approval missing. Check the current reporting line.');
}
async function decide(req,userId,decision,note) {
  if(!['approved','rejected'].includes(decision)) throw HttpError.badRequest('Invalid decision');
  return withTransaction(async tx=>{
    const {rows:[r]}=await tx.query("SELECT * FROM hr_requests WHERE id=$1 AND status='pending' FOR UPDATE",[req.hrRequestId]);
    if(!r)throw HttpError.conflict('Request closed');
    const {rows:[actor]}=await tx.query("SELECT * FROM users WHERE id=$1 AND status='Active'",[userId]);
    if(!actor || actor.id===r.created_by || actor.id!==req.payload.reviewerId || (r.email && actor.email.toLowerCase()===r.email.toLowerCase()))
      throw HttpError.forbidden('Only the designated reviewer can decide');
    const reason=String(note||'').slice(0,500);
    const {rows:[saved]}=await tx.query(`UPDATE approval_requests SET status=$2,decided_by=$3,
      decision_note=$4,decided_at=now(),history=history||$5::jsonb
      WHERE id=$1 AND status='pending' AND payload->>'reviewerId'=$6 RETURNING *`,
      [req.id,decision,actor.username,reason,JSON.stringify([{decision,userId,note:reason,at:new Date()}]),userId]);
    if(!saved) throw HttpError.conflict('Already decided');
    if(decision==='rejected'){
      await tx.query(`UPDATE hr_requests SET status='cancelled',cancelled_by=$2,cancelled_at=now(),cancel_reason=$3 WHERE id=$1`,[r.id,userId,reason]);
      await cancel(tx,r.id);
      await tx.query('DELETE FROM hr_onboard_contacts WHERE request_id=$1',[r.id]);
    }
    if(r.created_by)await tx.query(`INSERT INTO notifications(user_id,type,title,body,link)
      VALUES($1,'hr_status',$2,$3,'#/hr')`,[r.created_by,'HR · '+decision,r.full_name]);
    return mapRow(saved);
  });
}
async function cancel(tx,id){
  await tx.query("UPDATE approval_requests SET status='cancelled',decided_at=now() WHERE hr_request_id=$1 AND status='pending'",[id]);
}
module.exports={targetInfo,required,attach,check,decide,cancel,approver};
