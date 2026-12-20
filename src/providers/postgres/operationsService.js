'use strict';
const { query, withTransaction } = require('./pool');
const { HttpError } = require('../../utils/httpError');
const defaults = { enabled: false, warranty: 30, license: 15, stock: 5, sla: 80, renewal: 48, ack: 3 };
const names = {
  warranty: ['Warranty ending', 'Garanti bitişi'],
  license: ['License expiring', 'Lisans bitişi'],
  stock: ['Low stock', 'Kritik stok'],
  sla: ['SLA warning', 'SLA uyarısı'],
  renewal: ['Replacement review', 'Yenileme incelemesi'],
  ack: ['Handover awaiting confirmation', 'Zimmet onayı bekleniyor'],
};

const actionDefaults = {
  warranty: 'notify',
  license: 'notify',
  stock: 'draft',
  sla: 'notify',
  renewal: 'owner',
  ack: 'notify',
};
function thresholds(raw = {}) {
  const out = { ...defaults, enabled: raw.enabled === true, actions: { ...actionDefaults } };
  for (const k of Object.keys(names)) {
    const mode = raw.actions?.[k] ?? actionDefaults[k];
    if (!['off', 'owner', 'email', 'ticket', actionDefaults[k]].includes(mode)) throw HttpError.badRequest('Invalid action: ' + k);
    out.actions[k] = mode;
    if (raw[k] === undefined) continue;
    const n = Number(raw[k]);
    const max = { sla: 100, renewal: 360, stock: 100000 }[k] || 3650;
    if (!Number.isInteger(n) || n < 1 || n > max) throw HttpError.badRequest('Invalid threshold: ' + k);
    out[k] = n;
  }
  const rules=raw.rules??[];
  const ids=new Set();
  if(!Array.isArray(rules)||rules.length>30)throw HttpError.badRequest('ops.invalidRule');
  out.rules=rules.map(rule=>{
    const {id,name,kind,value,filter='',action}=rule||{};
    if(typeof id!=='string'||!/^custom-[a-f0-9]{32}$/.test(id)||ids.has(id)||
      typeof name!=='string'||!name.trim()||name.length>80||
      typeof filter!=='string'||filter.length>80||!Object.hasOwn(names,kind)||
      !Number.isInteger(value)||value<1||value>({sla:100,renewal:360,stock:100000}[kind]||3650)||
      !['off','owner','admins','email','ticket'].includes(action))throw HttpError.badRequest('ops.invalidRule');
    ids.add(id);
    return {id,name:name.trim(),kind,value,filter:filter.trim(),action};
  });
  return out;
}

async function save(raw) {
  const config = thresholds(raw);
  // The dashboard quick editor submits only built-in rules.
  await query(`UPDATE app_settings SET operations_json=$1::jsonb ||
    CASE WHEN $2 THEN '{}'::jsonb ELSE jsonb_build_object('rules',coalesce(operations_json->'rules','[]'::jsonb)) END
    WHERE id=1`,[JSON.stringify(config),raw.rules!==undefined]);
  return config;
}

const due = `
  SELECT 'warranty' kind,id,asset_tag label,warranty_end_date::date::text occurrence FROM assets
    WHERE status NOT IN ('Sold','Scrap') AND warranty_end_date>=current_date AND warranty_end_date<current_date+($1::int+1)
  UNION ALL SELECT 'license',id,software_name,expiration_date::date::text FROM licenses
    WHERE status='active' AND expiration_date>=current_date AND expiration_date<current_date+($2::int+1)
  UNION ALL SELECT 'stock',id,item_name,total_stock::text FROM consumables WHERE total_stock<$3
  UNION ALL SELECT 'sla',id,number,resolve_due_at::text FROM tickets
    WHERE status IN ('open','new','in_progress') AND resolve_due_at>now()
      AND NOT EXISTS(SELECT 1 FROM operation_jobs j WHERE j.id=tickets.id AND j.action='ticket')
      AND now()>=created_at + sla_pause_ms * interval '1 millisecond' + (resolve_due_at-created_at-sla_pause_ms * interval '1 millisecond')*($4::float/100)
      AND (SELECT ticketing_enabled FROM app_settings WHERE id=1)
  UNION ALL SELECT 'renewal',id,asset_tag,purchase_date::date::text FROM assets WHERE status NOT IN ('Sold','Scrap')
    AND purchase_date<=current_date-make_interval(months=>$5)
  UNION ALL SELECT 'ack',id,employee_name,transaction_date::date::text FROM handovers
    WHERE ack_at IS NULL AND ack_token IS NOT NULL AND transaction_date<now()-make_interval(days=>$6)`;
// Match the same enabled rules in the preview and in the scheduled run.
// Reuse the same predicates with a threshold from each custom rule. Only
// the fixed SQL above is interpolated; rule values remain bound parameters.
const customDue=due.replace(/\$[1-6]\b/g,'r.value');
const matching = `SELECT * FROM (${due}) due WHERE ($7::jsonb->>kind)<>'off'
  UNION ALL
  SELECT r.id,d.id,d.label,d.occurrence
  FROM jsonb_to_recordset($7::jsonb->'rules') AS r(id text,kind text,value int,filter text,action text)
  CROSS JOIN LATERAL (${customDue}) d
  WHERE r.action<>'off' AND r.kind=d.kind AND strpos(lower(d.label),lower(r.filter))>0`;
const args = (c) => [c.warranty, c.license, c.stock, c.sla, c.renewal, c.ack, JSON.stringify({...c.actions,...Object.fromEntries(c.rules.map(r=>[r.id,r.action])),rules:c.rules})];

async function run(manual) {
  const count=await withTransaction(async (client) => {
    const {
      rows: [settings],
    } = await client.query('SELECT operations_json,language FROM app_settings WHERE id=1 FOR SHARE');
    const c = thresholds(settings.operations_json);
    if (manual && (!c.enabled || JSON.stringify(c)!==JSON.stringify(thresholds(manual.config))))
      throw HttpError.conflict('ops.changed');
    if (!c.enabled) return 0;
    await client.query('SELECT pg_advisory_xact_lock(117, 1)');
    const titles = Object.fromEntries(
      Object.entries(names).map(([k, v]) => [k, v[settings.language === 'tr' ? 1 : 0]])
    );
    for(const rule of c.rules)titles[rule.id]=rule.name;
    if (c.actions.stock === 'draft')
      await client.query(
        `INSERT INTO purchase_drafts(item,quantity,consumable_id)
      SELECT item_name,greatest($1,minimum_stock_alert_level)-total_stock,id FROM consumables
      WHERE total_stock<$1 AND NOT EXISTS(SELECT 1 FROM operation_events e
        WHERE e.kind='stock' AND e.resource_id=consumables.id AND e.occurrence=total_stock::text)
      ORDER BY id ON CONFLICT DO NOTHING`,
        [c.stock]
      );
    // Keep the event and notification together, including across multiple workers.
    const result = await client.query(
      `WITH fresh AS (
      INSERT INTO operation_events(kind,resource_id,label,occurrence)
      SELECT kind,id,label,occurrence FROM (${matching}) d ORDER BY kind,id
      ON CONFLICT DO NOTHING RETURNING kind,label,resource_id
    ), grouped AS (SELECT kind,count(*) n,min(label) sample FROM fresh GROUP BY kind),
    jobs AS (
      INSERT INTO operation_jobs(kind,title,action,summary,asset_id)
      SELECT kind, ($8::jsonb->>kind)||' · '||count(*), $7::jsonb->>kind,
        left(string_agg(label,E'\n' ORDER BY label),7600),
        CASE WHEN count(*)=1 AND (kind IN ('warranty','renewal') OR EXISTS(
          SELECT 1 FROM jsonb_array_elements($7::jsonb->'rules') x
          WHERE x->>'id'=f.kind AND x->>'kind' IN ('warranty','renewal')))
          THEN min(resource_id::text)::uuid END
      FROM fresh f WHERE ($7::jsonb->>kind) IN ('email','ticket') GROUP BY kind
    ),
    recipients AS (
      SELECT f.kind,f.label,h.employee_id,'#/zimmetlerim' AS link FROM fresh f
        JOIN handovers h ON h.id=f.resource_id WHERE f.kind='ack'
      UNION ALL SELECT f.kind,f.label,coalesce(a.responsible_employee_id,a.current_employee_id),'#/zimmetlerim'
        FROM fresh f JOIN assets a ON a.id=f.resource_id WHERE f.kind='warranty'
      UNION ALL SELECT f.kind,f.label,coalesce(contact.id,c.owner_employee_id),'#/licenses'
        FROM fresh f JOIN licenses l ON l.id=f.resource_id
        LEFT JOIN employees contact ON contact.id=l.responsible_employee_id AND contact.status='Active'
        LEFT JOIN contracts c ON c.id=l.contract_id
        WHERE f.kind='license'
      UNION ALL SELECT f.kind,f.label,tm.lead_employee_id,'#/tickets?open='||t.id
        FROM fresh f JOIN tickets t ON t.id=f.resource_id JOIN users agent ON agent.id=t.assignee_user_id
        JOIN employees e ON lower(e.email)=lower(agent.email)
        JOIN teams tm ON tm.id=e.team_id WHERE f.kind='sla'
    )
    INSERT INTO notifications(user_id,type,title,body,link)
    SELECT u.id,'operations',($8::jsonb->>g.kind)||' · '||g.n,g.sample,
      CASE WHEN g.kind LIKE 'custom-%' AND u.role='Owner' THEN '#/automation'
           WHEN u.role='Admin' THEN '#/dashboard' ELSE '#/dashboard?operations=1' END
    FROM grouped g CROSS JOIN users u WHERE u.status='Active' AND
      (u.role='Owner' OR (u.role='Admin' AND EXISTS(SELECT 1 FROM jsonb_array_elements($7::jsonb->'rules') x
       WHERE x->>'id'=g.kind AND x->>'action'='admins')))
    UNION ALL
    SELECT u.id,'operations',$8::jsonb->>r.kind,r.label,
        CASE WHEN r.kind='license' AND u.role NOT IN ('Owner','Admin','Helpdesk') THEN NULL ELSE r.link END
        FROM recipients r
      JOIN employees e ON e.id=r.employee_id AND e.status='Active'
      JOIN users u ON lower(u.email)=lower(e.email) AND u.status='Active'
      WHERE ($7::jsonb->>r.kind)='notify' AND u.role <> 'Owner' AND (r.kind<>'sla' OR u.role IN ('Owner','Admin','Helpdesk'))`,
      [...args(c), JSON.stringify(titles)]
    );
    if(manual) await client.query("INSERT INTO system_audit_log(action,actor_id,meta) VALUES ('operations.run',$1,$2)",[manual.uid,JSON.stringify({notifications:result.rowCount})]);
    return result.rowCount;
  });
  await require('./operationJobs').drain();
  return count;
}

const quality = `
  SELECT 'onboarding' kind,o.id,e.full_name label FROM employee_onboardings o
    JOIN employees e ON e.id=o.employee_id LEFT JOIN handovers h ON h.id=o.handover_id
    WHERE o.status='completed' AND (h.id IS NULL OR h.employee_id<>o.employee_id)
  UNION ALL SELECT 'duplicate', min(id::text)::uuid, min(serial_number) FROM assets
    WHERE nullif(trim(serial_number),'') IS NOT NULL GROUP BY lower(trim(serial_number)) HAVING count(*)>1
  UNION ALL SELECT 'inactive',a.id,a.asset_tag FROM assets a JOIN employees e ON a.current_employee_id=e.id
    WHERE e.status='Inactive' AND a.status='Assigned'
  UNION ALL SELECT 'idle',id,asset_tag FROM assets WHERE status='In Stock' AND updated_at<now()-interval '90 days'
  UNION ALL SELECT 'inactiveContact',l.id,l.software_name FROM licenses l JOIN employees e
    ON e.id=l.responsible_employee_id WHERE e.status<>'Active' AND l.status='active'
  UNION ALL SELECT 'unused',id,software_name FROM licenses l WHERE used_seats=0 AND status='active'
    AND NOT EXISTS (SELECT 1 FROM asset_licenses al WHERE al.license_id=l.id)`;

async function overview(input) {
  return withTransaction(async (c) => {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const {
      rows: [settings],
    } = await c.query('SELECT operations_json FROM app_settings WHERE id=1');
    const config = thresholds({ ...settings.operations_json, ...input });
    const title=kind=>config.rules.find(r=>r.id===kind)?.name;
    const groups = async (sql, values = []) =>
      (
        await c.query(
          `WITH list AS (${sql}), ranked AS (
        SELECT *,row_number() OVER(PARTITION BY kind ORDER BY label,id) rn FROM list)
      SELECT kind,count(*)::int total,array_agg(label ORDER BY rn) FILTER(WHERE rn<=10) examples
      FROM ranked GROUP BY kind ORDER BY kind`,
          values
        )
      ).rows;
    const alerts = await groups(matching, args(config));
    const pending = await groups(`SELECT m.* FROM (${matching}) m WHERE NOT EXISTS
      (SELECT 1 FROM operation_events e WHERE e.kind=m.kind AND e.resource_id=m.id AND e.occurrence=m.occurrence)`,args(config));
    const issues = await groups(quality);
    const { rows: history } = await c.query(
      `SELECT kind,label,created_at AS "createdAt" FROM operation_events ORDER BY created_at DESC LIMIT 30`
    );
    const {rows:jobs}=await c.query(`SELECT j.id,j.action,j.title,j.state,j.created_at AS "createdAt",t.number
      FROM operation_jobs j LEFT JOIN tickets t ON j.action='ticket' AND t.id=j.id
      ORDER BY j.created_at DESC LIMIT 30`);
    const { rows: projection } = await c.query(
      `WITH timeline AS (
      SELECT date_trunc('month',purchase_date+make_interval(months=>$1)) AS due,cost FROM assets
        WHERE status NOT IN ('Sold','Scrap'))
      SELECT to_char(m,'YYYY-MM') AS month,count(due)::int AS units,coalesce(sum(cost),0) AS cost
      FROM generate_series(date_trunc('month',now()),date_trunc('month',now())+interval '11 months', interval '1 month') m
      LEFT JOIN timeline ON due=m GROUP BY m ORDER BY m`,
      [config.renewal]
    );
    const { rows: repairs } =
      await c.query(`SELECT c.name,to_char(m.sent_date,'YYYY') AS year,count(*)::int AS units,sum(m.cost) AS cost
      FROM maintenance_logs m LEFT JOIN companies c ON c.id=m.company_id
      GROUP BY c.id,c.name,year ORDER BY year DESC,c.name`);
    const start = performance.now();
    await c.query('SELECT 1');
    const health = {
      latency: Math.round((performance.now() - start) * 10) / 10,
      rss: Math.round(process.memoryUsage().rss / 1048576),
      backup: null,
    };
    try {
      health.backup = require('./backupService').listBackups()[0]?.mtimeMs || null;
    } catch {}
    const {
      rows: [week],
    } = await c.query(`SELECT
      (SELECT count(*)::int FROM tickets WHERE created_at>=now()-interval '7 days') tickets,
      (SELECT count(*)::int FROM handovers WHERE transaction_date>=now()-interval '7 days') handovers,
      (SELECT count(*)::int FROM maintenance_logs WHERE sent_date>=now()-interval '7 days') repairs`);
    for(const row of [...alerts,...pending,...history])if(row.kind.startsWith('custom-'))row.ruleName=title(row.kind)||row.kind.slice(0,15);
    return { config, jobs, alerts, pending, issues, history, projection, repairs, health, week };
  });
}

// Stream rows in one snapshot, without collecting a workbook or the asset list in memory.
async function exportWorkbook(res) {
  const Excel = require('@andreeewill/exceljs');
  const wb = new Excel.stream.xlsx.WorkbookWriter({ stream: res, useSharedStrings: false });
  const sheet = wb.addWorksheet('Inventory');
  sheet
    .addRow(['Company', 'Tag', 'Brand', 'Model', 'Status', 'Purchase', 'Repairs', 'Purchase + repairs'])
    .commit();
  await withTransaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query(`DECLARE inventory NO SCROLL CURSOR FOR
      SELECT c.name,a.asset_tag,a.brand,a.model,a.status,a.cost,coalesce(m.total,0) AS repairs
      FROM assets a LEFT JOIN companies c ON c.id=a.company_id
      LEFT JOIN (SELECT asset_id,sum(cost) total FROM maintenance_logs GROUP BY asset_id) m ON m.asset_id=a.id
      ORDER BY a.asset_tag`);
    for (;;) {
      if (res.destroyed) throw new Error('Download cancelled');
      const { rows } = await client.query('FETCH FORWARD 500 FROM inventory');
      for (const a of rows)
        sheet
          .addRow([a.name, a.asset_tag, a.brand, a.model, a.status, +a.cost, +a.repairs, +a.cost + +a.repairs])
          .commit();
      if (rows.length < 500) break;
    }
  });
  sheet.commit();
  await wb.commit();
}

module.exports = { thresholds, save, run, overview, exportWorkbook };
