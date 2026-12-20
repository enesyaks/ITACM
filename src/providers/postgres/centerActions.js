'use strict';
const {query,withTransaction}=require('./pool');
const {HttpError}=require('../../utils/httpError');
const {isUuid}=require('./rowMapper');
const {isIP}=require('node:net');
const bad=()=>{throw HttpError.badRequest('Invalid policy or action');};
async function securityAction(actor,{action,id}){
  if(!isUuid(id)||!['end','all','lock','unlock'].includes(action))bad();
  await withTransaction(async c=>{
    const {rows:[target]}=await c.query(`SELECT id,role FROM users WHERE id=${action==='end'?'(SELECT user_id FROM login_logs WHERE id=$1)':'$1'} FOR UPDATE`,[id]);
    if(!target||target.id===actor.uid||target.role==='Owner'||(actor.role!=='Owner'&&target.role==='Admin'))throw HttpError.forbidden('Protected account');
    if(action==='end'){
      const r=await c.query(`INSERT INTO jwt_denylist(jti,expires_at) SELECT session_jti,expires_at FROM login_logs
        WHERE id=$1 AND user_id=$2 AND expires_at>now() AND session_jti IS NOT NULL ON CONFLICT DO NOTHING`,[id,target.id]);
      if(!r.rowCount)throw HttpError.conflict('Session expired');
    }else if(action==='unlock'){
      await c.query('UPDATE users SET admin_lock_until=NULL,locked_until=NULL,failed_login_count=0 WHERE id=$1',[id]);
    }else{
      await c.query("UPDATE users SET sessions_revoked_at=clock_timestamp(),admin_lock_until=CASE WHEN $2 THEN now()+interval '30 minutes' ELSE admin_lock_until END WHERE id=$1",[id,action==='lock']);
    }
    await c.query('INSERT INTO center_events(actor,subject,kind) VALUES($1,$2,$3)',[actor.uid,target.id,action]);
  });
}
async function policy(){
  const {rows:[p]}=await query('SELECT trusted::text[] AS trusted,rules,monthly_pdf FROM center_policy WHERE id=1');
  p.groups=(await query('SELECT id,name,require_mfa FROM permission_groups ORDER BY name')).rows;
  return p;
}
async function change(actor,b){
  await withTransaction(async c=>{
    switch(b.action){
      case 'group':
        if(!isUuid(b.id)||typeof b.enabled!=='boolean')bad();
        if(!(await c.query('UPDATE permission_groups SET require_mfa=$2 WHERE id=$1',[b.id,b.enabled])).rowCount)bad();
        break;
      case 'trusted':{
        if(!Array.isArray(b.networks)||b.networks.length>50)bad();
        for(const value of b.networks){
          if(typeof value!=='string')bad();
          const [ip,bits,...rest]=value.split('/');
          if(!isIP(ip)||rest.length||bits!==undefined&&(!/^\d+$/.test(bits)||+bits<1||+bits>(isIP(ip)===4?32:128)))bad();
        }
        await c.query('UPDATE center_policy SET trusted=$1::inet[] WHERE id=1',[b.networks]);
        break;
      }
      case 'rule':{
        if(!isUuid(b.employee)||!Number.isFinite(+b.amount)||+b.amount<0||!Intl.supportedValuesOf('currency').includes(b.currency)||typeof b.department!=='string'||b.department.length>160)bad();
        const {rows:[e]}=await c.query("SELECT full_name FROM employees WHERE id=$1 AND status='Active'",[b.employee]);
        if(!e)bad();
        const rule={id:require('crypto').randomUUID(),department:b.department.trim(),employee:b.employee,name:e.full_name,currency:b.currency,amount:+b.amount};
        if(!(await c.query('UPDATE center_policy SET rules=rules||$1::jsonb WHERE id=1 AND jsonb_array_length(rules)<30',[JSON.stringify([rule])])).rowCount)bad();
        break;
      }
      case 'remove':
        if(!isUuid(b.id))bad();
        await c.query("UPDATE center_policy SET rules=coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(rules) x WHERE x->>'id'<>$1),'[]'::jsonb) WHERE id=1",[b.id]);
        break;
      case 'monthly':
        if(typeof b.enabled!=='boolean')bad();
        await c.query('UPDATE center_policy SET monthly_pdf=$1 WHERE id=1',[b.enabled]);break;
      default:bad();
    }
    await c.query('INSERT INTO center_events(actor,kind,detail) VALUES($1,$2,$3)',[actor.uid,b.action,b.id||String(b.enabled??'')]);
  });
}
async function timeline(){
  return (await query(`SELECT e.kind,e.at,u.username AS actor,s.username AS subject,e.detail FROM center_events e
    LEFT JOIN users u ON u.id=e.actor LEFT JOIN users s ON s.id=e.subject ORDER BY e.at DESC LIMIT 100`)).rows;
}
async function newDevice(user,meta){
  if(!meta.userAgent)return;
  const ip=isIP(meta.ip)?meta.ip:null;
  const {rows}=await query(`WITH fresh AS (
    INSERT INTO center_events(kind,subject,detail,dedup)
    SELECT 'device',$1,$3::text,'device:'||$1::uuid::text||':'||md5($2::text)||':'||current_date::text
    WHERE EXISTS(SELECT 1 FROM login_logs WHERE user_id=$1 AND user_agent IS DISTINCT FROM $2)
    AND NOT EXISTS(SELECT 1 FROM login_logs WHERE user_id=$1 AND user_agent=$2 AND timestamp>now()-interval '90 days')
    ON CONFLICT DO NOTHING RETURNING subject)
    INSERT INTO notifications(user_id,type,title,body,link) SELECT subject,'security','ITACM · New browser',$3,NULL FROM fresh RETURNING id`,[user.id,meta.userAgent,ip]);
  return rows.length;
}
async function alertFailures(){
  const {rows}=await query(`WITH flagged AS (
    SELECT u.id,u.email FROM users u JOIN login_failures f ON lower(f.email)=lower(u.email)
    CROSS JOIN center_policy p WHERE f.created_at>now()-interval '15 minutes' AND u.status='Active'
    AND NOT EXISTS(SELECT 1 FROM unnest(p.trusted) n WHERE CASE WHEN f.ip ~ '^[0-9a-fA-F:.]+$' AND pg_input_is_valid(f.ip,'inet') THEN f.ip::inet <<= n ELSE false END)
    GROUP BY u.id HAVING count(*)>=5
  ), fresh AS (
    INSERT INTO center_events(kind,subject,dedup)
    SELECT 'burst',id,'burst:'||id||':'||date_trunc('hour',now()) FROM flagged ON CONFLICT DO NOTHING RETURNING subject
  ) SELECT email FROM flagged JOIN fresh ON subject=id`);
  for(const r of rows){
    if(!/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(r.email))continue;
    await require('./notificationService').sendMail({topic:'security',to:r.email,subject:'ITACM · Sign-in warning',text:'Multiple failed sign-ins in 15 minutes. Check your sessions and contact IT if unexpected.'}) .catch(()=>console.warn('[security] mail failed'));
  }
}
module.exports={policy,change,securityAction,timeline,newDevice,alertFailures};
