'use strict';
const { query }=require('./pool');
const {HttpError}=require('../../utils/httpError');
const gates=require('./hrApproval');
const {isUuid}=require('./rowMapper');
const fail=message=>{throw HttpError.conflict(message);};

async function inspect(run,employeeId){
  const {rows:[info]}=await run(`SELECT
    (SELECT count(*)::int FROM employees WHERE manager_employee_id=e.id) AS reports,
    (SELECT count(*)::int FROM departments WHERE manager_employee_id=e.id) +
    (SELECT count(*)::int FROM teams WHERE lead_employee_id=e.id) AS units,
    (SELECT count(*)::int FROM approval_requests a WHERE a.status='pending' AND
      (a.approver_employee_id=e.id OR a.step_state @> jsonb_build_array(jsonb_build_object('employeeId',e.id::text,'status','pending')))) AS approvals,
    (SELECT count(*)::int FROM tickets WHERE assignee_user_id=u.id AND status NOT IN ('resolved','closed','cancelled')) AS tickets,
    r.org_proposal AS "proposal",r.org_plan AS "orgPlan",r.transferred_at AS "transferredAt",
    r.close_at AS "closeAt",r.exit_error AS "exitError",r.prepared_by IS NOT NULL AS prepared
    FROM employees e LEFT JOIN users u ON lower(u.email)=lower(e.email)
    LEFT JOIN hr_requests r ON r.employee_id=e.id AND r.type='offboard' AND r.status='acknowledged'
      AND r.fulfilled_at IS NULL WHERE e.id=$1`,[employeeId]);
  return info;
}

async function guard(tx,id,actorId,direct=false){
  const emp=await gates.targetInfo(tx,id);
  const {rows:[request]}=await tx.query(`SELECT *,close_at>now() AS future FROM hr_requests
    WHERE employee_id=$1 AND type='offboard' AND status IN ('pending','acknowledged')
      AND fulfilled_at IS NULL FOR UPDATE`,[id]);
  if(emp.account_id && emp.account_id===actorId) throw HttpError.forbidden('Cannot process your own exit');
  if(request && (direct || request.status!=='acknowledged'))fail('Review the HR request and use the offboarding checklist');
  if(request && request.email.toLowerCase()!==emp.email.toLowerCase())fail('Employee email changed since the HR request');
  if (emp.account_id) await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[emp.account_id]);
  if(direct && emp.account_id && emp.account_role!=='Portal')fail('Use the offboarding checklist for staff accounts');
  await gates.check(tx,request,emp);
  return {emp,request};
}

async function transfer(tx,emp,successorId,ticketId){
  const id=emp.id;
  const counts=await inspect(tx.query.bind(tx),id);
  if(counts.tickets){
    const agent=await gates.approver(tx,ticketId);
    if(!agent || agent.id===id)fail('Select an active IT agent for open tickets');
    const staff=(await tx.query("SELECT role FROM users WHERE id=$1 AND role IN ('Owner','Admin','Helpdesk') AND status='Active' FOR UPDATE",[agent.uid])).rows[0];
    if(!staff)fail('Select an active IT agent for open tickets');
    await tx.query(`UPDATE tickets SET assignee_user_id=$2,updated_at=now()
      WHERE assignee_user_id=$1 AND status NOT IN ('resolved','closed','cancelled')`,[emp.account_id,agent.uid]);
  }
  if(!counts.approvals)return counts;
  if(!isUuid(successorId)||successorId===id)fail('Select an active successor');
  const {rows:[next]}=await tx.query("SELECT * FROM employees WHERE id=$1 AND status='Active' FOR UPDATE",[successorId]);
  if(!next)fail('Successor is not active');
  const loop=await tx.query(`WITH RECURSIVE chain AS (
    SELECT id,manager_employee_id FROM employees WHERE id=$1
    UNION SELECT e.id,e.manager_employee_id FROM employees e JOIN chain c ON e.id=c.manager_employee_id)
    SELECT 1 FROM chain WHERE id=$2`,[successorId,id]);
  if(loop.rowCount)fail('Select a successor outside the departing manager’s reporting chain');
  const pending=await tx.query(`SELECT * FROM approval_requests WHERE status='pending'
    AND (approver_employee_id=$1 OR step_state @> jsonb_build_array(jsonb_build_object('employeeId',$1::uuid::text,'status','pending'))) FOR UPDATE`,[id]);
  if(pending.rowCount && !await gates.approver(tx,successorId))fail('An approver needs an active login');
  for(const a of pending.rows){
    if(a.hr_request_id)fail('Resolve pending HR reviews before departure');
    if(a.requester_employee_id===successorId || a.step_state?.some(p=>p.employeeId===successorId))
      fail('Successor has a conflict on a pending approval');
    const state=a.step_state?.map(p=>p.employeeId===id && p.status==='pending'?{...p,employeeId:successorId,name:next.full_name}:p);
    await tx.query(`UPDATE approval_requests SET approver_employee_id=$2,approver_name=$3,step_state=$4,
      history=history||$5::jsonb WHERE id=$1`,[a.id,state?null:successorId,state?null:next.full_name,
      state?JSON.stringify(state):null,JSON.stringify([{action:'reassigned',from:id,to:successorId,at:new Date()}])]);
  }
  return counts;
}

async function runDue(){
  await query(`WITH due AS (
    UPDATE hr_requests SET acting_reminded_at=now() WHERE acting_review_at<=now()
      AND acting_reminded_at IS NULL AND transferred_at IS NOT NULL
    RETURNING created_by,prepared_by,full_name
  ) INSERT INTO notifications(user_id,type,title,body,link)
    SELECT u.id,'hr_status','Review acting manager · Vekâlet kontrolü',d.full_name,
      CASE WHEN u.role='HR' THEN '#/hr' ELSE '#/org' END
    FROM due d JOIN users u ON u.id IN (d.created_by,d.prepared_by) AND u.status='Active'`);
  const {rows}=await query(`SELECT r.id,r.employee_id,r.prepared_by,u.username,u.email,u.role,u.status,
      u.permission_group_id AS "permissionGroupId" FROM hr_requests r JOIN users u ON u.id=r.prepared_by
    WHERE r.type='offboard' AND r.status='acknowledged' AND r.fulfilled_at IS NULL
      AND (r.close_at<=now() OR (r.transfer_at<=now() AND r.transferred_at IS NULL))
      AND r.exit_error IS NULL ORDER BY least(r.close_at,r.transfer_at) LIMIT 30`);
  for(const r of rows){
    try{
      const actor={uid:r.prepared_by,role:r.role,username:r.username,email:r.email,permissionGroupId:r.permissionGroupId};
      const iam=require('./permissionService');
      if(r.status!=='Active'||!(await iam.checkPermission(actor,'employee','update')||await iam.checkPermission(actor,'employee','manage')))
        fail('IT authorization needs renewal');
      await require('./offboardService').executeOffboard(r.employee_id,{},actor,r.id);
    }catch(err){
      await query('UPDATE hr_requests SET exit_error=$2 WHERE id=$1 AND fulfilled_at IS NULL AND exit_error IS NULL',[r.id,err.message.slice(0,300)]);
      await require('./inappService').create({userId:r.prepared_by,type:'hr_status',title:'Offboarding · '+err.message.slice(0,100),link:'#/employees?offboard='+r.employee_id});
    }
  }
}
module.exports={inspect,guard,transfer,runDue};
