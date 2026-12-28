'use strict';
const {query}=require('./pool');
const {checkPermission}=require('./permissionService');
const {HttpError}=require('../../utils/httpError');
function validDate(d){
  return typeof d==='string' && !d.startsWith('0000-') && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
}
async function events(user,{start,end}){
  if(!validDate(start)||!validDate(end)||end<start||Date.parse(end)-Date.parse(start)>42*86400000)throw HttpError.badRequest('Invalid calendar range');
  const parts=[];
  // Build each branch only for users with unrestricted access to that source.
  const can=(r,a='read')=>checkPermission(user,r,a);
  if(await can('asset')){
    const base=' FROM assets a LEFT JOIN employees e ON e.id=a.current_employee_id ';
    parts.push(`SELECT 'warranty',a.id,a.warranty_end_date,a.asset_tag||' · '||concat_ws(' ',a.brand,a.model),a.company_id,ARRAY[e.department],a.asset_tag ${base} WHERE a.status NOT IN ('Sold','Scrap')`);
    if(await can('maintenance'))parts.push(`SELECT 'maintenance',p.id,p.planned,a.asset_tag||' · '||p.title,a.company_id,ARRAY[e.department],a.asset_tag ${base} JOIN it_plans p ON p.asset_id=a.id WHERE a.status NOT IN ('Sold','Scrap')`);
  }
  if(await can('license'))parts.push("SELECT 'license',id,expiration_date,software_name,company_id,NULL,software_name FROM licenses WHERE cancelled_at IS NULL");
  if(await can('contract'))parts.push(`SELECT 'contract',id,coalesce(renewal_date,end_date),title,company_id,NULL,title FROM contracts WHERE visibility='Public' ${await can('contract','view_confidential')?"OR visibility='Confidential'":''}`);
  if(await can('hr_request','update')&&await can('hr_request'))parts.push("SELECT type,id,event_date,full_name,company_id,ARRAY[department],NULL FROM hr_requests WHERE status NOT IN ('cancelled','rejected')");
  if(await can('procurement','manage')&&await can('dashboard'))parts.push("SELECT 'delivery',id,expected_delivery,item,NULL::uuid,ARRAY[department],NULL FROM purchase_drafts WHERE cancelled_at IS NULL AND received_at IS NULL AND ordered_at IS NOT NULL");
  if(await can('employee')&&await can('handover'))parts.push("SELECT 'campaign',r.id,r.due::date,coalesce(p.department,array_to_string(p.departments,', '),'—'),NULL::uuid,coalesce(p.departments,ARRAY[p.department]),NULL FROM verification_rounds r JOIN verification_plans p ON p.id=r.plan_id WHERE p.audience_type IN ('equipment','equipment_manager')");
  if(!parts.length)return [];
  const {rows}=await query(`WITH events(kind,id,day,title,company_id,departments,ref) AS (
    SELECT NULL::text,NULL::uuid,NULL::date,NULL::text,NULL::uuid,NULL::text[],NULL::text WHERE false UNION ALL ${parts.join(' UNION ALL ')}
    ) SELECT e.kind,e.id,to_char(e.day,'YYYY-MM-DD') AS day,e.title,c.name AS company,array_to_string(e.departments,' · ') AS department,array_remove(e.departments,NULL) AS departments,e.ref
    FROM events e LEFT JOIN companies c ON c.id=e.company_id
    WHERE e.day BETWEEN $1::date AND $2::date ORDER BY e.day,e.kind,e.title,e.id`,[start,end]);
  return rows;
}
async function plan(user,{tag,title,day}){
  if(!validDate(day)||typeof title!=='string'||!title.trim()||title.length>140||typeof tag!=='string')throw HttpError.badRequest('Invalid maintenance plan');
  const r=await query(`INSERT INTO it_plans(asset_id,planned,title,created_by)
    SELECT id,$2,$3,$4 FROM assets WHERE asset_tag=$1 AND status NOT IN ('Sold','Scrap') ON CONFLICT DO NOTHING`,[tag.trim(),day,title.trim(),user.uid]);
  if(r.rowCount)return;
  const known=await query("SELECT 1 FROM assets WHERE asset_tag=$1 AND status NOT IN ('Sold','Scrap')",[tag.trim()]);
  if(!known.rowCount)throw HttpError.conflict('No asset in use has this tag',{code:'maintenance_asset_unknown',value:tag.trim()});
  throw HttpError.conflict('This asset already has the same maintenance on that day',{code:'maintenance_duplicate'});
}
module.exports={events,plan,validDate};
