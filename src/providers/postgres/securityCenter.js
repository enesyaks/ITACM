'use strict';
const {query}=require('./pool');
const {active}=require('./accountDevices');
const {HttpError}=require('../../utils/httpError');

// Only these fixed projections can be selected. No token identifiers or MFA material leave SQL.
const sources={
  sessions:'live',
  failures:'failed',
  signals:'alerts',
  mfa:'accounts'
};
async function overview({tab='sessions',q='',page='1',days='1',missing='0'}={}){
  if(!Object.hasOwn(sources,tab)||typeof tab!=='string'||typeof q!=='string'||q.length>120||
     !['1','7','30'].includes(days)||typeof page!=='string'||!/^[1-9]\d{0,5}$/.test(page))
    throw HttpError.badRequest('Invalid security filter');
  const {rows:[data]}=await query(`
    WITH live AS (
      SELECT l.id,l.timestamp AS at,u.email,u.username,u.role,l.ip,left(l.user_agent,300) AS agent,l.expires_at AS expires
      ${active}
    ), failed AS (
      SELECT id,created_at AS at,email,ip,method,reason,left(user_agent,300) AS agent
      FROM login_failures WHERE created_at >= now()-make_interval(days=>$1)
    ), accounts AS (
      SELECT id,username,email,role,status,mfa_enabled IS TRUE AS enabled,
        last_failed_at AS at,greatest(admin_lock_until,locked_until)>now() AS locked FROM users
    ), alerts AS (
      SELECT 'locked' AS kind,email,NULL::text AS ip,last_failed_at AS at,failed_login_count::bigint AS hits
        FROM users WHERE greatest(admin_lock_until,locked_until)>now()
      UNION ALL
      SELECT 'burst',email,NULL,max(at),count(*) FROM (
        SELECT lower(email) AS email,at FROM failed WHERE at>=now()-interval '15 minutes' AND email<>''
      ) recent GROUP BY email HAVING count(*)>=5
      UNION ALL
      SELECT 'spread',NULL,ip,max(at),count(distinct lower(email)) FROM failed
        WHERE at>=now()-interval '15 minutes' AND ip<>'' AND email<>''
        GROUP BY ip HAVING count(distinct lower(email))>=3
      UNION ALL
      SELECT 'parallel',email,NULL,max(at),count(distinct ip) FROM live WHERE ip<>''
        GROUP BY email HAVING count(distinct ip)>=3
    ), filtered AS (
      SELECT * FROM ${sources[tab]} WHERE strpos(lower(concat_ws(' ',email,
        ${tab==='mfa'?'username,role':tab==='sessions'?'username,ip':tab==='failures'?'ip,reason,method':'ip,kind'})),lower($2))>0
        ${tab==='mfa'&&missing==='1'?'AND NOT enabled':''}
    )
    SELECT now() AS updated,(SELECT count(*)::int FROM live) AS sessions,
      (SELECT count(distinct email)::int FROM live) AS people,
      (SELECT count(*)::int FROM failed) AS failures,(SELECT count(*)::int FROM alerts) AS signals,
      (SELECT count(*)::int FROM accounts WHERE enabled) AS mfa,(SELECT count(*)::int FROM accounts) AS accounts,
      (SELECT count(*)::int FROM accounts WHERE locked) AS locked,
      (SELECT count(*)::int FROM filtered) AS total,
      COALESCE((SELECT json_agg(r) FROM (SELECT * FROM filtered ORDER BY
        ${tab==='mfa'?'enabled,email,username':tab==='signals'?'at DESC NULLS LAST,kind,email,ip':'at DESC,id'}
        LIMIT 25 OFFSET $3) r),'[]') AS items
  `,[Number(days),q.trim(),(Number(page)-1)*25]);
  return data;
}
module.exports={overview};
