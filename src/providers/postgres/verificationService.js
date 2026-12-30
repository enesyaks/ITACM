'use strict';
const { query, withTransaction } = require('./pool');
const { HttpError } = require('../../utils/httpError');
const { isUuid } = require('./rowMapper');

const verificationMail = require('./verificationMail');

const {currentSeat} = verificationMail;
// Items without a reviewer are the holder's own; retire_verification() closes those.
const answerable = `(i.reviewer_id IS NULL OR ${currentSeat})`;
const forLicenses = "audience_type IN ('employee','manager')";
const EQUIPMENT = ['assets','mobile_lines'];
const MANAGED = EQUIPMENT.map(k=>k+'_manager');

async function notify(c,round,event,channel) {
  const manager = event==='verification_overdue';
  const from = `FROM verification_items i
    JOIN employees e ON e.id=i.employee_id AND e.status='Active'
    JOIN employees dest ON dest.id=${manager ? 'e.manager_employee_id' : 'coalesce(i.reviewer_id,e.id)'} AND dest.status='Active'
    JOIN users u ON lower(u.email)=lower(dest.email) AND u.status='Active'
    WHERE i.round_id=$1 AND ${answerable}
    AND ${manager?"i.kind NOT LIKE '%_manager'":"true"} AND ${manager?"i.result='expired'":'i.result IS NULL'}`;
  if (channel!=='email') await c.query(`INSERT INTO notifications(user_id,type,title,link)
    SELECT DISTINCT u.id,'verification',$2,$3 ${from}`,[round,event,manager?'#/notifications':'#/zimmetlerim']);
  if (channel!=='app') await c.query(`INSERT INTO verification_mail(event,source_id,recipient)
    SELECT DISTINCT $2::text,$1::uuid,dest.id ${from} ON CONFLICT DO NOTHING`,[round,event]);
}

async function validateChannel(channel) {
  if (!['app','email','both'].includes(channel)) throw HttpError.badRequest('Invalid notification channel');
  if (channel!=='app' && !await verificationMail.ready()) throw HttpError.badRequest('Configure mail notifications and portal URL first');
}

async function setChannel(id,channel,scope=null,licenses=false) {
  await validateChannel(channel);
  if (!isUuid(id)) throw HttpError.badRequest('Invalid plan');
  const {rows:[plan]}=await query(`UPDATE verification_plans SET channel=$2 WHERE id=$1 AND (${forLicenses})=$4 AND ($3::text[] IS NULL OR departments <@ $3) RETURNING id,channel`,[id,channel,scope,licenses]);
  if (!plan) throw HttpError.notFound();
  return plan;
}

async function expire(c) {
  await c.query(`UPDATE verification_items i SET result='unrouted'
    WHERE i.reviewer_id IS NOT NULL AND i.result IS NULL AND NOT ${currentSeat}`);
  await c.query(`UPDATE verification_items i SET result='expired' FROM verification_rounds r
    WHERE i.round_id=r.id AND i.result IS NULL AND r.due<=now()`);
}

// Preview and launch share the same eligibility and organization rules.
// `a` is the row that names the holder; launch locks it against a return.
const HOLDERS = {license:['license_assignments','employee_id'],assets:['assets','current_employee_id'],mobile_lines:['mobile_lines','current_employee_id']};
const audience = (kind,manager) => `
      FROM review_targets v JOIN ${HOLDERS[kind][0]} a ON a.id=v.id AND a.${HOLDERS[kind][1]}=v.employee_id
      LEFT JOIN employees reviewer ON reviewer.id=${manager?'v.manager_id':'v.employee_id'}
        AND EXISTS (SELECT FROM users u WHERE lower(u.email)=lower(reviewer.email) AND u.status='Active')
        AND NOT EXISTS (SELECT FROM employees other WHERE lower(other.email)=lower(reviewer.email)
          AND other.status='Active' AND other.id<>reviewer.id)
      WHERE v.kind='${kind}' AND ($2::text[] IS NULL OR v.department=ANY($2))
        AND (cardinality($3::uuid[])=0 OR v.employee_id=ANY($3)) AND v.employee_id<>ALL($4::uuid[])
`;

async function launch(c, plan) {
  const {rows:[round]} = await c.query(`INSERT INTO verification_rounds(plan_id,started,due)
    VALUES ($1,$2,LEAST($2::timestamptz+make_interval(secs=>$3),
      CASE WHEN $4::int>0 THEN $2::timestamptz+make_interval(months=>$4) END)) RETURNING id`,
    [plan.id,plan.next_run,plan.duration_seconds,plan.months]);
  const licenses = ['employee','manager'].includes(plan.audience_type);
  const manager = plan.audience_type.endsWith('manager');
  let count = 0;
  let total = 0;
  if (licenses || manager) for (const kind of licenses?['license']:plan.kinds) {
    const added = await c.query(`INSERT INTO verification_items(round_id,employee_id,kind,item_id,label,reviewer_id,result)
      SELECT $1,v.employee_id,$5,v.id,v.label,reviewer.id,
        CASE WHEN reviewer.id IS NULL THEN 'unrouted' END
      ${audience(kind,manager)}
      ORDER BY a.id FOR SHARE OF a ON CONFLICT DO NOTHING RETURNING result`,
      [round.id,plan.departments,plan.include_ids,plan.exclude_ids,manager?kind+'_manager':kind]);
    count += added.rows.filter(r=>!r.result).length;
    total += added.rowCount;
  }
  if (licenses) {
    if (count) await notify(c,round.id,'license_'+plan.audience_type,plan.channel);
    await c.query('UPDATE verification_plans SET next_run=CASE WHEN months>0 THEN next_run+make_interval(months=>months) END WHERE id=$1',[plan.id]);
    return total;
  }
  if (!manager) for (const [table,label] of [['assets',"concat_ws(' · ',a.asset_tag,a.brand,a.model)"],['mobile_lines',"concat_ws(' · ',a.phone_number,a.operator)"]]) {
    if (!plan.kinds.includes(table)) continue;
    const added = await c.query(`INSERT INTO verification_items(round_id,employee_id,kind,item_id,label)
      SELECT $1,e.id,'${table}',a.id,${label} FROM ${table} a
      JOIN employees e ON e.id=a.current_employee_id AND e.status='Active'
      WHERE ($2::text[] IS NULL OR e.department=ANY($2))
      AND (cardinality($3::uuid[])=0 OR e.id=ANY($3)) AND e.id<>ALL($4::uuid[])
      AND EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=lower(e.email) AND u.status='Active')
      ORDER BY a.id FOR SHARE OF a ON CONFLICT DO NOTHING`,[round.id,plan.departments,plan.include_ids,plan.exclude_ids]);
    count += added.rowCount;
    total += added.rowCount;
  }
  if (count) await notify(c,round.id,manager?'equipment_manager':'verification_start',plan.channel);
  await c.query('UPDATE verification_plans SET next_run=CASE WHEN months>0 THEN GREATEST(COALESCE(next_run,now())+make_interval(months=>months), now()) END WHERE id=$1',[plan.id]);
  return total;
}

async function start(body,user,scope=null,licenses=false,preview=false) {
  const reviewBy = licenses ? body?.reviewBy : body?.reviewBy ?? 'employee';
  if (!['employee','manager'].includes(reviewBy)) throw HttpError.badRequest('Invalid reviewer');
  const mode = licenses ? reviewBy : reviewBy==='manager' ? 'equipment_manager' : 'equipment';
  const asked = licenses ? EQUIPMENT : body?.kinds ?? EQUIPMENT;
  if (!Array.isArray(asked) || !asked.length || !asked.every(k=>EQUIPMENT.includes(k))) throw HttpError.badRequest('Invalid campaign items');
  const kinds = EQUIPMENT.filter(k=>asked.includes(k));
  const months = body?.months;
  const now=Date.now();
  const startAt=body.startAt ? Date.parse(body.startAt) : now;
  const endAt=body.endAt ? Date.parse(body.endAt) : startAt+14*86400000;
  const duration=Math.floor((endAt-startAt)/1000);
  if (!Number.isFinite(duration) || startAt<now-60000 || duration<60 || duration>366*86400) throw HttpError.badRequest('Invalid campaign interval');
  const channel = body?.channel ?? 'app';
  await validateChannel(channel);
  const list=(values,valid)=>{
    if (!Array.isArray(values) || values.length>1000 || !values.every(x=>typeof x==='string' && valid(x)))
      throw HttpError.badRequest('Invalid verification audience');
    return [...new Set(values.map(x=>x.trim()))];
  };
  const selected=list(body.departments ?? (body.department?[body.department]:[]),x=>x.trim() && x.length<=200);
  if (scope && (!selected.length || selected.some(d=>!scope.includes(d)))) throw HttpError.forbidden();
  const departments=selected.length?selected:null;
  const department=departments?.join(' · ') || null;
  const include=list(body.includeIds ?? [],isUuid);
  const exclude=list(body.excludeIds ?? [],isUuid);
  if ((body.onlySelected && !include.length) || include.some(id=>exclude.includes(id)))
    throw HttpError.badRequest('Invalid verification audience');
  if (preview) {
    const manager=reviewBy==='manager';
    const targets=(licenses?['license']:kinds).map(kind=>`SELECT v.kind,v.label,v.full_name AS name,v.department,reviewer.id AS reviewer
      ${audience(kind,manager)}
      AND NOT EXISTS (SELECT FROM verification_items i JOIN verification_rounds r ON r.id=i.round_id
        WHERE i.item_id=v.id AND i.kind=v.kind||$1 AND i.result IS NULL AND r.due>now() AND ${answerable})`).join(' UNION ALL ');
    const values=[manager?'_manager':'',departments,include,exclude];
    const {rows:[stats]}=await query(`SELECT count(DISTINCT reviewer)::int AS recipients,
        count(reviewer)::int AS assigned,count(*) FILTER(WHERE reviewer IS NULL)::int AS unrouted FROM (${targets}) x`,values);
    if (!licenses) stats.unroutedItems=(await query(`SELECT kind,label,name,department FROM (${targets}) x
      WHERE reviewer IS NULL ORDER BY name,kind,label LIMIT 500`,values)).rows;
    return stats;
  }
  if (![0,1,3,6,12].includes(months) || !isUuid(user.uid)) throw HttpError.badRequest('Invalid schedule');
  return withTransaction(async c => {
    await c.query('SELECT pg_advisory_xact_lock(1160616)');
    if (months && (await c.query('SELECT $1::timestamptz+make_interval(months=>$2)<$3::timestamptz AS overlaps_next',[new Date(startAt),months,new Date(endAt)])).rows[0].overlaps_next)
      throw HttpError.badRequest('Invalid campaign interval');
    const people=[...include,...exclude];
    if (people.length) {
      const found=await c.query(`SELECT id FROM employees WHERE status='Active' AND id=ANY($1::uuid[])
        AND ($2::text[] IS NULL OR department=ANY($2))`,[people,departments]);
      if (found.rowCount!==people.length) throw HttpError.forbidden('Employee outside campaign audience');
    }
    if (months && (await c.query(`SELECT 1 FROM verification_plans WHERE months>0 AND next_run IS NOT NULL AND audience_type=$4 AND kinds && $5::text[]
      AND (departments IS NULL OR $1::text[] IS NULL OR departments && $1)
      AND CASE WHEN cardinality($2::uuid[])>0 THEN EXISTS(
        SELECT FROM unnest($2::uuid[]) person WHERE person<>ALL(exclude_ids)
        AND (cardinality(include_ids)=0 OR person=ANY(include_ids)))
        ELSE cardinality(include_ids)=0 OR NOT include_ids <@ $3::uuid[] END`,[departments,include,exclude,mode,kinds])).rowCount)
      throw HttpError.conflict('An overlapping schedule already exists.');
    await expire(c);
    const {rows:[plan]} = await c.query(`INSERT INTO verification_plans(department,months,created_by,channel,next_run,duration_seconds,departments,include_ids,exclude_ids,audience_type,kinds)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,[department,months,user.uid,channel,new Date(startAt),duration,departments,include,exclude,mode,kinds]);
    if (startAt>now) return {scheduled:true,startAt:plan.next_run};
    const count = await launch(c,plan);
    if (!count) throw HttpError.conflict('No eligible items. Check active logins, assignments and pending checks.');
    return {count};
  });
}

async function sweep() {
  return withTransaction(async c => {
    await c.query('SELECT pg_advisory_xact_lock(1160616)');
    await expire(c);
    for (const p of (await c.query('SELECT * FROM verification_plans WHERE next_run<=now() FOR UPDATE')).rows) {
      if (+p.next_run+p.duration_seconds*1000<=Date.now()) {
        await c.query('UPDATE verification_plans SET next_run=CASE WHEN months>0 THEN next_run+make_interval(months=>months) END WHERE id=$1',[p.id]);
      } else await launch(c,p);
    }
    for (const flag of ['reminded','escalated']) {
      const escalation = flag === 'escalated';
      const rounds = await c.query(`UPDATE verification_rounds r SET ${flag}=true FROM verification_plans p
        WHERE p.id=r.plan_id AND NOT r.${flag} AND ${escalation?'r.due<=now()':'now()>=r.started+(r.due-r.started)/2'}
        ${escalation?'':'AND r.due>now()'} RETURNING r.id,p.channel`);
      for (const r of rounds.rows) await notify(c,r.id,escalation?'verification_overdue':'verification_reminder',r.channel);
    }
  });
}

async function stop(id,scope=null,licenses=false) {
  if (!isUuid(id)) throw HttpError.badRequest('Invalid plan');
  const stopped = await query(`UPDATE verification_plans SET next_run=NULL WHERE id=$1 AND (${forLicenses})=$3 AND ($2::text[] IS NULL OR departments <@ $2) RETURNING id`,[id,scope,licenses]);
  if (!stopped.rowCount) throw HttpError.notFound();
  return stopped.rows[0];
}

// What IT has to look at: nobody could be asked, or the manager does not know the item.
// $1 is the department scope, $2 the kinds of this screen.
const reviewable = (licenses) => `FROM verification_items i JOIN verification_rounds r ON r.id=i.round_id
    JOIN verification_plans p ON p.id=r.plan_id LEFT JOIN employees e ON e.id=i.employee_id
    WHERE i.result IN ('notMine','unrouted') AND i.kind=ANY($2)
    AND ($1::text[] IS NULL OR (e.department=ANY($1)${licenses?' AND p.departments <@ $1':''}))`;
const kindsOf = (licenses) => licenses ? ['license','license_manager'] : MANAGED;
// One line per item: an answer given later settles it, and asking nobody twice is still one line.
const unsettled = `i.closed_at IS NULL AND NOT EXISTS (
    SELECT FROM verification_items later JOIN verification_rounds lr ON lr.id=later.round_id
    WHERE later.item_id=i.item_id AND later.id<>i.id AND replace(later.kind,'_manager','')=replace(i.kind,'_manager','')
    AND ((later.result IN ('held','missing','damaged','using','unused','notMine') AND later.answered>coalesce(i.answered,r.started))
      OR (i.result='unrouted' AND later.result='unrouted' AND (lr.started,later.id)>(r.started,i.id))))`;

// Recheck the response under the assignment lock. A later answer or a new
// assignment (even for the same person) must never release the wrong seat.
const canReclaim = `(${unsettled} AND ${currentSeat})`;
const unusedSeats = `FROM verification_items i JOIN verification_rounds r ON r.id=i.round_id
    JOIN verification_plans p ON p.id=r.plan_id JOIN employees e ON e.id=i.employee_id
    LEFT JOIN employees reviewer ON reviewer.id=i.reviewer_id
    LEFT JOIN license_assignments a ON a.id=i.item_id AND a.employee_id=i.employee_id
    WHERE p.${forLicenses} AND i.kind IN ('license','license_manager') AND i.result='unused'
    AND ($1::text[] IS NULL OR (p.departments <@ $1 AND e.department=ANY($1)))`;

async function reclaimLicense(id,user,scope=null) {
  if (!isUuid(id)) throw HttpError.badRequest('Invalid response');
  const {rows:[item]}=await query(`SELECT i.item_id ${unusedSeats} AND i.id=$2`,[scope,id]);
  if (!item) throw HttpError.notFound('Response not found');
  return require('./licenseService').revokeAssignment(item.item_id,user,async c=>{
    const found=await c.query(`SELECT i.id ${unusedSeats} AND i.id=$2 AND i.item_id=$3
      AND ${canReclaim} FOR UPDATE OF i,e`,[scope,id,item.item_id]);
    if (!found.rowCount) throw HttpError.conflict('Review unavailable');
    await c.query('UPDATE verification_items SET closed_at=now(),closed_by=$2 WHERE id=$1',[id,user.uid]);
  });
}

async function toReview(scope,licenses) {
  const {rows}=await query(`SELECT i.id,i.kind,i.result,i.label,e.full_name AS name,e.department,reviewer.full_name AS reviewer,
      coalesce(i.answered,r.started) AS at,count(*) OVER()::int AS total
    ${reviewable(licenses).replace('WHERE','LEFT JOIN employees reviewer ON reviewer.id=i.reviewer_id WHERE')}
    AND ${unsettled} ORDER BY at DESC,i.id LIMIT 100`,[scope,kindsOf(licenses)]);
  return {total:rows[0]?.total || 0,items:rows.map(({total,...r})=>r)};
}

/** Mark records as looked at. All of them are in reach, or none is touched. */
async function closeReview(ids,user,scope=null,licenses=false) {
  if (!Array.isArray(ids) || !ids.length || ids.length>500 || !ids.every(isUuid)) throw HttpError.badRequest('Invalid selection');
  const wanted=[...new Set(ids)];
  return withTransaction(async c=>{
    const found=await c.query(`SELECT i.id ${reviewable(licenses)} AND i.id=ANY($3::uuid[]) ORDER BY i.id FOR UPDATE OF i`,[scope,kindsOf(licenses),wanted]);
    if (found.rowCount!==wanted.length) throw HttpError.notFound('Record not found');
    const {rowCount}=await c.query('UPDATE verification_items SET closed_at=now(),closed_by=$2 WHERE id=ANY($1::uuid[]) AND closed_at IS NULL',[wanted,user.uid]);
    return {count:rowCount};
  });
}

async function dashboard(scope=null,licenses=false) {
  const rounds = await query(`SELECT r.id,r.started,r.due,p.audience_type,CASE WHEN NOT p.${forLicenses} THEN p.kinds END AS kinds,p.id AS plan,p.department,p.next_run,p.months,p.channel,cardinality(p.include_ids) AS included,cardinality(p.exclude_ids) AS excluded,
    count(i.id)::int AS total,count(i.result) FILTER(WHERE i.result<>'expired')::int AS done,
    count(*) FILTER(WHERE i.result='expired' OR (r.due<=now() AND i.result IS NULL))::int AS expired,
    (r.due<=now() OR count(i.id)=count(i.result)) AS finished,
    count(*) FILTER(WHERE i.result IN ('missing','damaged','unused','notMine','unrouted'))::int AS issues,
    count(*) FILTER(WHERE i.result='returned')::int AS returned,
    count(*) FILTER(WHERE i.result='unrouted')::int AS unrouted
    FROM verification_rounds r JOIN verification_plans p ON p.id=r.plan_id
    LEFT JOIN verification_items i ON i.round_id=r.id LEFT JOIN employees e ON e.id=i.employee_id
    WHERE (p.${forLicenses})=$2 AND ($1::text[] IS NULL OR (p.departments <@ $1 AND e.department=ANY($1)))
    GROUP BY r.id,p.id ORDER BY r.started DESC`,[scope,licenses]);
  const issues = licenses ? await query(`SELECT i.id,i.label AS note,i.kind,e.full_name AS name,e.department,
    reviewer.full_name AS reviewer,i.answered AS at,i.result,a.revoked_at AS revoked,
    ${canReclaim} AS actionable
    ${unusedSeats} ORDER BY actionable DESC,at DESC,i.id LIMIT 100`,[scope])
    : await query(`SELECT h.id,h.receipt_id,h.employee_name AS name,h.disputed_at AS at,h.dispute_reason AS note,h.review_ticket,'dispute' AS result,
    (SELECT jsonb_agg(coalesce(x->>'phoneNumber',x->>'assetTag',x->>'serialNumber')) FROM jsonb_array_elements(h.items) x) AS labels,
    jsonb_array_length(h.dispute_log) AS version,NULL AS kind,NULL AS reviewer
    FROM receipt_units h JOIN employees e ON e.id=h.employee_id WHERE h.disputed_at IS NOT NULL AND h.reclaimed_at IS NULL AND ($1::text[] IS NULL OR e.department=ANY($1)) UNION ALL
    (SELECT i.id,i.id,e.full_name,i.answered,concat_ws(' · ',i.label,i.note),i.review_ticket,i.result,NULL,NULL,i.kind,reviewer.full_name
    FROM verification_items i LEFT JOIN employees e ON e.id=i.employee_id LEFT JOIN employees reviewer ON reviewer.id=i.reviewer_id
    WHERE i.result IN ('missing','damaged') AND ($1::text[] IS NULL OR e.department=ANY($1)) ORDER BY i.answered DESC LIMIT 100) ORDER BY at DESC`,[scope]);
  const scheduled=await query(`SELECT id AS plan,audience_type,CASE WHEN NOT ${forLicenses} THEN kinds END AS kinds,department,months,channel,cardinality(include_ids) AS included,cardinality(exclude_ids) AS excluded,next_run,next_run+make_interval(secs=>duration_seconds) AS due
    FROM verification_plans p WHERE (${forLicenses})=$2 AND next_run IS NOT NULL AND ($1::text[] IS NULL OR departments <@ $1)
    AND NOT EXISTS (SELECT FROM verification_rounds r WHERE r.plan_id=p.id) ORDER BY next_run`,[scope,licenses]);
  const pending=licenses?{rows:[]}:await query(`SELECT h.id,h.employee_name,h.transaction_date,h.reminder_days,h.reminded_at
    FROM handovers h JOIN employees e ON e.id=h.employee_id JOIN users u ON lower(u.email)=lower(e.email)
    WHERE ${pendingDigital} AND ($1::text[] IS NULL OR e.department=ANY($1)) ORDER BY h.transaction_date`,[scope]);
  return {pending:pending.rows,scheduled:scheduled.rows,rounds:rounds.rows,issues:issues.rows,review:await toReview(scope,licenses),scope,mailReady:await verificationMail.ready()};
}

async function employee(c,user) {
  const {rows} = await c.query("SELECT id,full_name FROM employees WHERE lower(email)=lower($1) AND status='Active' FOR SHARE",[user.email]);
  if (rows.length!==1 || !isUuid(user.uid)) throw HttpError.forbidden();
  return rows[0];
}

// Exclude legacy PDFs and receipts whose equipment has already been returned.
const assigned = (owner) => `ack_token IS NOT NULL AND ack_at IS NULL AND disputed_at IS NULL
  AND jsonb_array_length(items)>0 AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(items) x WHERE NOT EXISTS
    (SELECT FROM assets a WHERE a.id::text=x->>'assetId' AND a.current_employee_id=${owner})
    AND NOT EXISTS (SELECT FROM mobile_lines l WHERE l.id::text=x->>'lineId' AND l.current_employee_id=${owner}))`;
const eligible=`employee_id=$1 AND ${assigned('$1')}`;
const pendingDigital=`h.delivery_mode='digital' AND e.status='Active' AND u.status='Active' AND
  EXISTS (SELECT FROM receipt_units r WHERE r.receipt_id=h.id AND ${assigned('r.employee_id')})`;

// Mobile and desktop may answer simultaneously. Never apply an answer to
// the parent snapshot when the document has individual responses.
async function unitTable(c,id){
  const {rows:[part]}=await c.query('SELECT parent_id FROM receipt_parts WHERE id=$1',[id]);
  if(part){
    await c.query('SELECT id FROM handovers WHERE id=$1 FOR UPDATE',[part.parent_id]);
    return 'receipt_parts';
  }
  if((await c.query('SELECT 1 FROM receipt_parts WHERE parent_id=$1 LIMIT 1',[id])).rowCount)
    throw HttpError.conflict('Select an individual item');
  return 'handovers';
}


async function remind(id,scope=null,channel='both') {
  const automatic=id===null;
  if (!automatic && !isUuid(id)) throw HttpError.badRequest('Invalid receipt');
  if (!automatic) await validateChannel(channel);
  const email=channel!=='app' && await verificationMail.ready();
  return withTransaction(async c=>{
    const {rows}=await c.query(`SELECT h.id,h.employee_id,u.id AS uid FROM handovers h
      JOIN employees e ON e.id=h.employee_id JOIN users u ON lower(u.email)=lower(e.email)
      WHERE ${pendingDigital} AND ($1::text[] IS NULL OR e.department=ANY($1))
      AND CASE WHEN $2::uuid IS NULL THEN h.reminder_days>0 AND h.reminded_at IS NULL
        AND coalesce((h.dispute_log->-1->>'decided')::timestamptz,h.transaction_date)+make_interval(days=>h.reminder_days)<=now()
        ELSE h.id=$2 AND (h.reminded_at IS NULL OR h.reminded_at<now()-interval '1 hour') END
      ORDER BY h.transaction_date LIMIT 100 FOR UPDATE OF h SKIP LOCKED`,[scope,id]);
    if (!automatic && !rows.length) throw HttpError.conflict('Already reminded in the past hour or no longer pending');
    for (const r of rows) {
      if(channel!=='email') await c.query(`INSERT INTO notifications(user_id,type,title,link)
        VALUES ($1,'handover','handover_reminder','#/zimmetlerim')`,[r.uid]);
      if(email) await c.query(`INSERT INTO verification_mail(event,source_id,recipient)
        VALUES ('handover_reminder',$1,$2) ON CONFLICT DO NOTHING`,[r.id,r.employee_id]);
      await c.query('UPDATE handovers SET reminded_at=now() WHERE id=$1',[r.id]);
    }
    return {count:rows.length,email};
  });
}

// Only show the receipt for the current custody period, even after a return
// and a new manual assignment to the same person.
async function currentReceipts(employeeId){
  const {rows}=await query({ name: 'itacm-current-receipts', text: `WITH entries AS (
    SELECT h.*,x->>'assetId' AS device,x->>'lineId' AS line
    FROM receipt_units h CROSS JOIN LATERAL jsonb_array_elements(h.items) x
    WHERE h.employee_id=$1 AND h.delivery_mode='digital'
  )
  SELECT DISTINCT ON (coalesce(device,line)) coalesce(device,line) AS id,
    h.receipt_id AS receipt,h.id AS unit, h.ack_at AS "ackAt",h.disputed_at AS "disputedAt",t.number
    FROM entries h LEFT JOIN tickets t ON t.id=h.review_ticket
    WHERE (EXISTS(SELECT FROM assets a WHERE a.id::text=device AND a.current_employee_id=$1)
      AND NOT EXISTS(SELECT FROM asset_history ah WHERE ah.asset_id::text=device
        AND ah.action_type='assigned' AND ah.timestamp>h.transaction_date))
    OR (EXISTS(SELECT FROM mobile_lines l WHERE l.id::text=line AND l.current_employee_id=$1)
      AND NOT EXISTS(SELECT FROM mobile_line_history lh WHERE lh.line_id::text=line
        AND lh.action_type='line_assigned' AND lh.timestamp>h.transaction_date))
    ORDER BY coalesce(device,line),h.transaction_date DESC`, values: [employeeId] });
  return rows;
}

async function mine(user) {
  return withTransaction(async c => {
    const e = await employee(c,user);
    const receipts = await c.query({ name: 'itacm-receipt-inbox', text: `SELECT id,receipt_id,transaction_date,items FROM receipt_units WHERE ${eligible} ORDER BY transaction_date DESC`, values: [e.id] });
    const checks = await c.query({ name: 'itacm-verification-checks', text: `SELECT i.id,i.label,i.kind,r.due,CASE WHEN i.kind LIKE '%_manager' THEN holder.full_name END AS holder
      FROM verification_items i JOIN verification_rounds r ON r.id=i.round_id JOIN employees holder ON holder.id=i.employee_id
      WHERE coalesce(i.reviewer_id,i.employee_id)=$1 AND ${answerable} AND i.result IS NULL AND r.due>now() ORDER BY r.due,i.label`, values: [e.id] });
    const history = await c.query({ name: 'itacm-verification-history', text: `SELECT receipt_id AS id,coalesce(ack_at,disputed_at) AS at,CASE WHEN ack_at IS NULL THEN 'dispute' ELSE 'accept' END AS result,coalesce(items->0->>'phoneNumber',items->0->>'assetTag') AS label,false AS team,NULL AS kind FROM receipt_units
      WHERE employee_id=$1 AND (ack_at IS NOT NULL OR disputed_at IS NOT NULL)
      UNION ALL SELECT h.receipt_id,(d->>'at')::timestamptz,'dispute',coalesce(h.items->0->>'phoneNumber',h.items->0->>'assetTag'),false,NULL
        FROM receipt_units h CROSS JOIN LATERAL jsonb_array_elements(h.dispute_log) d WHERE h.employee_id=$1
      UNION ALL SELECT i.id,i.answered,i.result,CASE WHEN i.kind LIKE '%_manager' THEN concat_ws(' · ',h.full_name,i.label) ELSE i.label END,i.kind LIKE '%_manager',i.kind
      FROM verification_items i LEFT JOIN employees h ON h.id=i.employee_id
      WHERE coalesce(i.reviewer_id,i.employee_id)=$1 AND i.response_user=$2 ORDER BY at DESC LIMIT 20`, values: [e.id,user.uid] });
    return { receipts: receipts.rows.map(r=>({id:r.id,receiptId:r.receipt_id,date:r.transaction_date,labels:r.items.map(i=>[...new Set([i.phoneNumber || i.assetTag,i.brand,i.model,i.serialNumber,i.conditionNote].filter(Boolean))].join(' · '))})), checks:checks.rows, history:history.rows };
  });
}

async function answer(id,body,user,ip) {
  const result = body?.result;
  const note = String(body?.note || '').trim();
  if (['using','unused','notMine'].includes(result)) {
    if (!isUuid(id)) throw HttpError.badRequest('Invalid assignment');
    return withTransaction(async c=>{
      const e = await employee(c,user);
      // Serialize a new license response with IT acting on a previous one.
      await c.query(`SELECT a.id FROM license_assignments a JOIN verification_items i ON i.item_id=a.id
        WHERE i.id=$1 AND i.reviewer_id=$2 AND i.kind IN ('license','license_manager') FOR UPDATE OF a`,[id,e.id]);
      const updated = await c.query(`UPDATE verification_items i SET result=$3,answered=now(),response_user=$4
        WHERE i.id=$1 AND i.reviewer_id=$2 AND i.result IS NULL
          AND (i.kind IN ('license','license_manager') OR ($3='notMine' AND i.kind=ANY($5)))
          AND ${currentSeat} AND EXISTS (SELECT FROM verification_rounds r WHERE r.id=i.round_id AND r.due>now())`,
        [id,e.id,result,user.uid,MANAGED]);
      if (!updated.rowCount) throw HttpError.conflict('Review unavailable');
      return {result};
    });
  }
  const receipt = ['accept','dispute'].includes(result);
  const issue = ['dispute','missing','damaged'].includes(result);
  if (!isUuid(id) || (!receipt && !issue && result!=='held') || (issue && !note) || note.length>600) throw HttpError.badRequest('Invalid response or missing reason');
  const {label,assetId,existing,table} = await withTransaction(async c => {
    const e = await employee(c,user);
    const table=receipt?await unitTable(c,id):'verification_items';
    const updated = receipt ? await c.query(`UPDATE ${table} SET response_user=$3,
      ack_at=CASE WHEN $4 THEN now() END,ack_name=CASE WHEN $4 THEN $5::text END,
      ack_ip=CASE WHEN $4 THEN $6::text END,disputed_at=CASE WHEN NOT $4 THEN now() END,
      dispute_reason=$7,ack_token=NULL WHERE ${eligible} AND id=$2 RETURNING id,items,review_ticket`,
      [e.id,id,user.uid,!issue,e.full_name,ip,issue?note:null])
      : await c.query(`UPDATE verification_items i SET result=$3,note=$4,answered=now(),response_user=$5
        FROM employees holder WHERE holder.id=i.employee_id AND coalesce(i.reviewer_id,i.employee_id)=$1 AND i.kind=ANY($6)
        AND i.id=$2 AND i.result IS NULL AND ${answerable} AND EXISTS (SELECT FROM verification_rounds r WHERE r.id=i.round_id AND r.due>now())
        RETURNING CASE WHEN i.kind LIKE '%_manager' THEN concat_ws(' · ',holder.full_name,i.label) ELSE i.label END AS label,i.kind,i.item_id`,
        [e.id,id,result,issue?note:null,user.uid,[...EQUIPMENT,...MANAGED]]);
    if (!updated.rowCount) throw HttpError.conflict('Already answered or no longer assigned');
    const row=updated.rows[0];
    const tag=row.items?.[0]?.phoneNumber||row.items?.[0]?.assetTag;
    const doc=receipt?(await c.query('SELECT receipt_id FROM receipt_units WHERE id=$1',[id])).rows[0].receipt_id:null;
    const reference=receipt?'HF-'+doc.slice(0,8).toUpperCase()+(tag?' · '+tag:''):null;
    if(table==='receipt_parts'){
      await c.query(`UPDATE handovers SET ack_token=NULL WHERE id=$1
        AND NOT EXISTS(SELECT FROM receipt_parts WHERE parent_id=$1 AND ack_token IS NOT NULL)`,[doc]);
    }
    if(result==='dispute'){
      await c.query(`INSERT INTO notifications(user_id,type,title,body,link)
        SELECT u.id,'handover_dispute','handover_dispute',$2,'#/handover?verification=1&dispute='||h.id::text
        FROM receipt_units h JOIN users u ON u.id::text=h.it_user_id
        WHERE h.id=$1 AND u.status='Active' AND u.id<>$3`,
        [id,reference,user.uid]);
    }
    // A pre-upgrade whole-document objection has one original incident.
    // Reuse it for the first individual objection, never for two unrelated items.
    if(issue && table==='receipt_parts' && !row.review_ticket){
      const prior=await c.query(`UPDATE receipt_parts p SET review_ticket=h.review_ticket
        FROM handovers h WHERE p.id=$1 AND p.parent_id=h.id AND h.review_ticket IS NOT NULL
        AND NOT EXISTS(SELECT FROM receipt_parts sibling WHERE sibling.parent_id=h.id AND sibling.review_ticket=h.review_ticket)
        RETURNING p.review_ticket`,[id]);
      row.review_ticket=prior.rows[0]?.review_ticket;
    }
    if(receipt && row.review_ticket){
      if(!issue)await c.query(`INSERT INTO notifications(user_id,type,title,body,link)
        SELECT u.id,'handover','reapproved',$2,'#/tickets?open='||h.review_ticket::text
        FROM receipt_units h JOIN users u ON u.id::text=h.it_user_id
        WHERE h.id=$1 AND u.status='Active' AND u.id<>$3`,
        [id,reference,user.uid]);
      await logTicket(c,row.review_ticket,user,reference+' · '+(issue?'Zimmete yeniden itiraz edildi · '+note:'Zimmet teslimi onaylandı'));
    }
    return {table,existing:row.review_ticket,label:row.label || reference, assetId:row.kind?.startsWith('assets')?row.item_id:row.items?.length===1?row.items[0].assetId||null:null};
  });
  if(existing){
    // Only a confirmed response to a staff re-send may resolve the original incident.
    if(result==='accept'){
      if(!await resolveConfirmedTicket(existing,id,label))return {result,ticket:existing,manual:true};
    }
    return {result,ticket:existing};
  }
  if (!issue) return {result};
  try {
    const settings = await require('./settingsService').getSettings();
    if (!settings.ticketingEnabled) return {result};
    // Use the reporting employee’s UI language for the incident title.
    const locale = typeof body.language === 'string' && /^[a-z]{2}$/.test(body.language) ? body.language : settings.language;
    const word = key => require('../../../public/js/i18n')(key,String(locale || 'en').slice(0,2));
    const subject = [word('notif.k.handover'),word('vf.'+(result==='missing'?'lost':result)),label].join(' · ');
    const ticket = await require('./ticketService').createMyTicket({type:'incident',subject:subject.slice(0,140),description:label+'\n'+note},user,assetId);
    await query(`UPDATE ${table} SET review_ticket=$2 WHERE id=$1`,[id,ticket.id]);
    return {result,ticket:ticket.id};
  } catch (err) {
    console.warn('[verification] Ticket creation failed',id,err.message);
    return {result,ticketFailed:true};
  }
}
async function detail(id,scope=null,licenses=false) {
  if (!isUuid(id)) throw HttpError.badRequest('Invalid round');
  return (await query(`SELECT e.full_name AS name,e.department,reviewer.full_name AS reviewer,i.kind,i.label,i.item_id,i.note,i.answered,i.closed_at AS closed,closer.username AS "closedBy",
      COALESCE(i.result,CASE WHEN r.due<=now() THEN 'expired' END) AS result,t.number,t.status
    FROM verification_items i LEFT JOIN employees reviewer ON reviewer.id=i.reviewer_id LEFT JOIN tickets t ON t.id=i.review_ticket
    LEFT JOIN users closer ON closer.id=i.closed_by
    LEFT JOIN employees e ON e.id=i.employee_id JOIN verification_rounds r ON r.id=i.round_id JOIN verification_plans p ON p.id=r.plan_id
    WHERE i.round_id=$1 AND (p.${forLicenses})=$3 AND ($2::text[] IS NULL OR (p.departments <@ $2 AND e.department=ANY($2)))
    ORDER BY i.result NULLS FIRST,e.full_name,i.label`,[id,scope,licenses])).rows;
}
async function logTicket(c,id,user,text,staff=false){
  await c.query(`INSERT INTO ticket_comments(ticket_id,author_user_id,author_name,body,internal,staff_only)
    VALUES($1,$2,$3,$4,false,false)`,[id,user.uid,user.username||user.email,text]);
  await c.query(`UPDATE tickets SET updated_at=now(),
    first_response_at=CASE WHEN $2 THEN coalesce(first_response_at,now()) ELSE first_response_at END
    WHERE id=$1`,[id,staff]);
}

async function decide(id,body,user,scope){
  const action=body?.action;
  const note=String(body?.note||'').trim();
  const reclaim=action==='reclaim';
  if(!isUuid(id)||!['resend','reclaim'].includes(action)||!note||note.length>600||
    (reclaim && body.confirmed!==true))throw HttpError.badRequest('Invalid decision or missing confirmation');
  const can=(resource,permission,context)=>require('./permissionService').checkPermission(user,resource,permission,context);
  let text;
  const ticket=await withTransaction(async c=>{
    const table=await unitTable(c,id);
    const {rows:[h]}=await c.query(`SELECT h.*,e.department,e.status AS employee_status
      FROM ${table} h JOIN employees e ON e.id=h.employee_id
      WHERE h.id=$1 AND h.delivery_mode='digital' AND h.disputed_at IS NOT NULL AND h.reclaimed_at IS NULL
      AND h.ack_at IS NULL AND ($2::text[] IS NULL OR e.department=ANY($2)) FOR UPDATE OF h`,[id,scope]);
    if(!h||!h.items.length||body.version!==h.dispute_log.length)throw HttpError.conflict('Refresh the dispute list');
    text=(reclaim?'Zimmet geri alındı':'Zimmet tekrar onaya gönderildi')+' · HF-'+(h.parent_id||id).slice(0,8).toUpperCase()+' · '+h.items.map(i=>i.phoneNumber||i.assetTag).join(', ')+' · '+note;
    if(reclaim && h.items.length>1)throw HttpError.conflict('Request individual approval first');
    if(h.review_ticket && !await can('ticket','update'))throw HttpError.forbidden('ticket:update');
    const recipient=await c.query(`SELECT id FROM users WHERE id=$1 AND status='Active'
      AND lower(email)=(SELECT lower(email) FROM employees WHERE id=$2) FOR SHARE`,[h.response_user,h.employee_id]);
    if(!reclaim && (!recipient.rowCount||h.employee_status!=='Active'))throw HttpError.conflict('Employee portal is inactive');
    for(const item of [...h.items].sort((a,b)=>String(a.assetId||a.lineId).localeCompare(b.assetId||b.lineId))){
      const device=!!item.assetId;
      const key=item.assetId||item.lineId;
      const {rows:[asset]}=await c.query(device?
        "SELECT * FROM assets WHERE id=$1 AND status='Assigned' FOR UPDATE":
        "SELECT * FROM mobile_lines WHERE id=$1 FOR UPDATE",[key]);
      const history=device?'asset_history':'mobile_line_history';
      const field=device?'asset_id':'line_id';
      const later=await c.query(`SELECT 1 FROM ${history} WHERE ${field}=$1 AND action_type IN ('assigned','line_assigned')
        AND timestamp>(SELECT transaction_date FROM receipt_units WHERE id=$2) LIMIT 1`,[key,id]);
      if(!asset||asset.current_employee_id!==h.employee_id||later.rowCount)throw HttpError.conflict('Assignment changed');
      if(!reclaim)continue;
      const resource=device?'asset':'line';
      const ctx={department:h.department,location:asset.location,category:asset.category,cost:asset.purchase_cost};
      if(!await can(resource,'unassign',ctx)&&!await can(resource,'manage',ctx))throw HttpError.forbidden(resource+':unassign');
      if(device)await require('./assetService').returnAsset(key,{conditionNote:text},user,c);
      else await require('./lineService').unassignLine(key,user,h.employee_id,c);
    }
    await c.query(`UPDATE ${table} SET dispute_log=dispute_log||jsonb_build_array(jsonb_build_object(
      'at',disputed_at,'reason',dispute_reason,'respondent',response_user,'by',$2::text,'action',$3::text,'note',$4::text,'decided',now())),
      disputed_at=NULL,dispute_reason=NULL,response_user=NULL,reminded_at=NULL,ack_token=$5,
      reclaimed_at=CASE WHEN $6 THEN now() END WHERE id=$1`,
      [id,user.uid,action,note,reclaim?null:require('crypto').randomBytes(24).toString('hex'),reclaim]);
    if(!reclaim && h.parent_id)await c.query(`UPDATE handovers SET reminded_at=NULL,
      ack_token=coalesce(ack_token,gen_random_uuid()::text) WHERE id=$1`,[h.parent_id]);
    if(recipient.rowCount)await c.query(`INSERT INTO notifications(user_id,type,title,body,link)
      VALUES($1,'handover',$2,$3,'#/zimmetlerim')`,[h.response_user,reclaim?'reclaim':'resend',note]);
    if(h.review_ticket)await logTicket(c,h.review_ticket,user,text,true);
    return h.review_ticket?{id:h.review_ticket,hardware:h.items.some(x=>x.assetId)}:null;
  });
  if(ticket){
    try{
      const desk=require('./ticketService');
      const {rows:[current]}=await query('SELECT status,impact,category,assignee_user_id,linked_to_id FROM tickets WHERE id=$1',[ticket.id]);
      if(current.linked_to_id||['cancelled','closed','resolved'].includes(current.status))return {ticket:ticket.id,manual:true};
      if(current.status==='new')await desk.updateTicket(ticket.id,{status:'open'},user);
      const patch={status:reclaim?'resolved':'pending'};
      {
        if(reclaim)Object.assign(patch,{resolutionCode:'fixed',resolutionNote:text});
        if(!current.assignee_user_id && await can('ticket','assign'))patch.assigneeUserId=user.uid;
        if(!current.impact)patch.impact='medium';
        if(!current.category){
          const categories=await desk.getManagedCategories();
          const category=categories.find(s=>ticket.hardware?/^(donanım|hardware)$/i.test(s):/^(telefon \/ hat|mobile lines?)$/i.test(s));
          if(category)patch.category=category;
        }
      }
      await desk.updateTicket(ticket.id,patch,user);
    }catch(err){
      console.warn('[dispute] ticket transition',ticket,err.message);
      return {ticket:ticket.id,manual:true};
    }
  }
  return {ticket:ticket?.id};
}

module.exports = { reclaimLicense,decide,currentReceipts,remind,setChannel,detail,mine,answer,start,stop,sweep,dashboard,closeReview };

async function resolveConfirmedTicket(existing,id,label){
  const desk=require('./ticketService');
  try{
    await desk.updateTicket(existing,{status:'resolved',resolutionCode:'fixed',resolutionNote:label+' · '+'Teslim onaylandı'},
      {username:'ITACM'}, {confirmedUnit:id});
  }catch(err){
    console.warn('[verification] manual ticket review needed',existing,err.message);
    return false;
  }
  return true;
}
module.exports.resolveConfirmedTicket=resolveConfirmedTicket;
