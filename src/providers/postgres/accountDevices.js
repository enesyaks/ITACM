'use strict';
const {query}=require('./pool');
const {HttpError}=require('../../utils/httpError');
const {encryptSecret,decryptSecret}=require('../../utils/secretCrypto');
const push=require('web-push');

async function keys(){
  let {rows:[row]}=await query('SELECT push_keys FROM app_settings WHERE id=1');
  if(!row.push_keys){
    const value=encryptSecret(JSON.stringify(push.generateVAPIDKeys()));
    ({rows:[row]}=await query('UPDATE app_settings SET push_keys=coalesce(push_keys,$1) WHERE id=1 RETURNING push_keys',[value]));
  }
  return JSON.parse(decryptSecret(row.push_keys));
}
const active=`FROM login_logs l JOIN users u ON l.user_id=u.id
  WHERE u.status='Active' AND l.expires_at>now() AND l.session_jti IS NOT NULL
    AND (u.sessions_revoked_at IS NULL OR l.timestamp>u.sessions_revoked_at)
    AND NOT EXISTS(SELECT 1 FROM jwt_denylist d WHERE d.jti=l.session_jti)`;
async function sessions(user){
  const {rows}=await query(`SELECT l.id,l.timestamp,l.ip,l.user_agent AS "agent",l.expires_at AS "expires",
    EXISTS(SELECT 1 FROM push_devices p WHERE p.session_jti=l.session_jti AND p.user_id=u.id) AS subscribed, l.session_jti=$2 AS current ${active} AND u.id=$1 ORDER BY l.timestamp DESC LIMIT 100`,[user.uid,user.jti]);
  return rows;
}
async function revoke(user,id){
  if(!user.jti)throw HttpError.forbidden('Session required');
  const r=await query(`INSERT INTO jwt_denylist(jti,expires_at)
    SELECT l.session_jti,l.expires_at ${active} AND u.id=$1 AND l.session_jti<>$2 AND l.id::text=$3
    ON CONFLICT DO NOTHING`,[user.uid,user.jti,id]);
  if(!r.rowCount)throw HttpError.notFound('Session not found');
}
function allowed(endpoint){
  try{
    const u=new URL(endpoint);
    return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/.test(u.hostname);
  }catch{return false;}
}
async function subscribe(user,body){
  const {endpoint,keys:k}=body||{};
  if(!user.jti||typeof endpoint!=='string'||endpoint.length>2048||!allowed(endpoint)||
    !/^[a-zA-Z0-9_-]{87}$/.test(k?.p256dh||'')||!/^[a-zA-Z0-9_-]{22}$/.test(k?.auth||''))throw HttpError.badRequest('Invalid subscription');
  await query(`INSERT INTO push_devices(endpoint,user_id,session_jti,subscription)
    VALUES($1,$2,$3,$4) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,
    session_jti=excluded.session_jti,subscription=excluded.subscription,checked_at=now()`,
    [endpoint,user.uid,user.jti,JSON.stringify({endpoint,keys:{auth:k.auth,p256dh:k.p256dh}})]);
}
async function deliver(){
  await query(`DELETE FROM push_devices p WHERE NOT EXISTS(SELECT 1 ${active} AND l.session_jti=p.session_jti AND u.id=p.user_id)`);
  const {rows}=await query(`UPDATE push_devices p SET checked_at=now() WHERE endpoint IN
    (SELECT endpoint FROM push_devices d WHERE EXISTS(SELECT 1 FROM notifications n
      WHERE n.user_id=d.user_id AND n.read_at IS NULL AND n.created_at>d.checked_at)
      ORDER BY checked_at LIMIT 50 FOR UPDATE SKIP LOCKED) RETURNING *`);
  if(!rows.length)return;
  const credentials=await keys();
  for(const d of rows){
    if(!allowed(d.endpoint))continue;
    try{
      await push.sendNotification(d.subscription,'ITACM',{TTL:600,timeout:8000,
        vapidDetails:{...credentials,subject:process.env.VAPID_SUBJECT||'mailto:admin@example.com'}});
    }catch(err){
      if([404,410].includes(err.statusCode))await query('DELETE FROM push_devices WHERE endpoint=$1 AND session_jti=$2',[d.endpoint,d.session_jti]);
      else console.warn('[push] delivery failed');
    }
  }
}
module.exports={active,sessions,revoke,allowed,subscribe,keys,deliver};
