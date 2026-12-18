'use strict';
const {getOrgTree} = require('./orgService');
const {query} = require('./pool');
const {HttpError} = require('../../utils/httpError');
const {isUuid} = require('./rowMapper');
const conflict = message => { throw HttpError.conflict(message); };

// Use the same effective reporting lines as the organisation chart.
async function scope(id, run = query) {
  if (!isUuid(id)) throw HttpError.badRequest('Invalid employee');
  const {people,departments} = await getOrgTree(run);
  const byId = new Map(people.map(p => [p.id,p]));
  const from = byId.get(id);
  if (!from) conflict('Employee is not active');
  const rows = [];
  for (const d of departments) {
    if (d.manager?.id === id) rows.push({key:'department:'+d.id,name:d.name});
    for (const team of d.teams) {
      if (team.lead?.id === id) rows.push({key:'team:'+team.id,name:team.name,detail:d.name});
    }
  }
  for (const p of people) {
    if (p.manager?.id !== id) continue;
    const inherited = p.managerSource === 'team' ? 'team:'+p.teamId :
      p.managerSource === 'department' ? 'department:'+p.departmentId : null;
    rows.push({key:'person:'+p.id,name:p.fullName,detail:p.team || p.department,inherited});
  }
  return {rows,byId,from:{id,name:from.fullName}};
}

async function preview(id,run) {
  const {rows,from} = await scope(id,run);
  return {rows,from};
}

async function build(tx,id,input,closeAt,proposal=false) {
  const {rows,byId,from} = await scope(id,tx.query.bind(tx));
  if (input.rows && (!Array.isArray(input.rows) || input.rows.some(r=>!r || typeof r.key!=='string')))
    throw HttpError.badRequest('Invalid handover scope');
  const existing = new Map((input.rows || []).map(r=>[r.key,r.inherited || null]));
  if (input.rows && (existing.size!==rows.length || rows.some(r=>existing.get(r.key)!==(r.inherited || null))))
    conflict('Reporting lines changed. Refresh the handover preview.');
  const keys = new Set(rows.map(r=>r.key));
  const overrides = input.overrides || {};
  if (typeof overrides!=='object' || Array.isArray(overrides)) throw HttpError.badRequest('Invalid assignments');
  for (const key of Object.keys(overrides)) if (!keys.has(key)) conflict('Reporting lines changed');
  const successorId = input.successorId || null;
  const names = {};
  function validate(next) {
    if (!next && proposal) return;
    if (!isUuid(next) || !byId.has(next)) conflict('Select an active successor');
    if (names[next]) return;
    const visited = new Set([id]);
    for (let p=byId.get(next);p;p=byId.get(p.manager?.id)) {
      if (visited.has(p.id)) conflict('Choose a successor outside the departing reporting chain');
      visited.add(p.id);
    }
    names[next]=byId.get(next).fullName;
  }
  if (successorId) validate(successorId);
  for (const row of rows) {
    row.to = overrides[row.key] || overrides[row.inherited] || successorId;
    validate(row.to);
    if (row.to && row.key === 'person:'+row.to) conflict('Self reporting is not allowed');
  }
  const transferAt = input.transferAt ? new Date(input.transferAt) : null;
  if (transferAt && (!Number.isFinite(+transferAt) || !closeAt || transferAt>new Date(closeAt)))
    conflict('Set an access cutoff at or after the handover');
  const reviewAt = input.reviewAt ? new Date(input.reviewAt) : null;
  if (reviewAt && (!Number.isFinite(+reviewAt) || reviewAt <= (transferAt || new Date()) || !rows.length))
    conflict('Select a review date after the handover');
  return {from,rows,successorId,overrides,names,transferAt,reviewAt};
}

async function audit(tx,request,actor,action,plan) {
  await tx.query(`INSERT INTO system_audit_log(action,source,summary,actor_id,entity_type,entity_id,entity_label,meta)
    VALUES($1,'employees',$2,$3,'employee',$4,$5,$6)`,
    [action,plan.from.name+' · '+action,actor,plan.from.id,plan.from.name,{requestId:request.id,plan}]);
}

async function apply(tx,request,actor,plan) {
  const id = plan.from.id;
  const targets = Object.keys(plan.names);
  const locked = await tx.query("SELECT id FROM employees WHERE id=ANY($1::uuid[]) AND status='Active' ORDER BY id FOR UPDATE",[targets]);
  if (locked.rowCount!==targets.length) conflict('Successor no longer active');
  const changes = new Map();
  for (const row of plan.rows) {
    const [type,key] = row.key.split(':');
    const inherited = row.inherited && !plan.overrides[row.key];
    if (!inherited) {
      const sql = {
        person:'UPDATE employees SET manager_employee_id=$2 WHERE id=$1',
        department:'UPDATE departments SET manager_employee_id=$2 WHERE id=$1 AND manager_employee_id=$3',
        team:'UPDATE teams SET lead_employee_id=$2 WHERE id=$1 AND lead_employee_id=$3',
      }[type];
      const updated = await tx.query(sql,type==='person'?[key,row.to]:[key,row.to,id]);
      if (!updated.rowCount) conflict('Reporting lines changed');
    }
    if (type==='person') changes.set(key,plan.names[row.to]);
    changes.set(row.to,plan.from.name);
  }
  await tx.query("UPDATE employees SET manager_employee_id=NULL WHERE manager_employee_id=$1 AND status<>'Active'",[id]);
  const after = await getOrgTree(tx.query.bind(tx));
  if (after.people.some(p=>p.managerSource==='cycle' && targets.includes(p.id)))
    conflict('Assignment would create a reporting cycle');
  const managers = new Map(after.people.map(p=>[p.id,p.manager?.id]));
  if (plan.rows.some(r=>r.key.startsWith('person:') && managers.get(r.key.slice(7))!==r.to)
      || [...managers.values()].includes(id)) conflict('Invalid reporting chain');
  await tx.query(`UPDATE hr_requests SET transferred_at=now(), acting_review_at=$2,exit_error=NULL WHERE id=$1`,[request.id,plan.reviewAt]);
  await audit(tx,request,actor,'employee.handover.applied',plan);
  const recipients = [...changes.keys()];
  if (recipients.length) await tx.query(`INSERT INTO notifications(user_id,type,title,body,link)
    SELECT u.id,'hr_status',$3,x.body,CASE WHEN u.role IN ('Owner','Admin','Helpdesk') THEN '#/org' ELSE '#/notifications' END
    FROM unnest($1::uuid[],$2::text[]) x(id,body) JOIN employees e ON e.id=x.id
    JOIN users u ON lower(u.email)=lower(e.email) AND u.status='Active'`,
    [recipients,recipients.map(k=>targets.includes(k)?plan.from.name+' → '+plan.names[k]:plan.from.name+' → '+changes.get(k)),
      plan.reviewAt?'Acting manager · Vekâlet':'Manager change · Yönetici değişikliği']);
}

async function execute(tx,request,actor,input) {
  await tx.query('SELECT pg_advisory_xact_lock(811604)');
  const plan = await build(tx,request.employee_id,input,request.close_at);
  const scheduled = plan.transferAt && plan.transferAt>new Date();
  await tx.query('UPDATE hr_requests SET org_plan=$2,transfer_at=$3 WHERE id=$1',[request.id,plan,plan.transferAt]);
  if (scheduled) await audit(tx,request,actor,'employee.handover.scheduled',plan);
  else await apply(tx,request,actor,plan);
  return plan;
}

module.exports={preview,build,execute,audit};
