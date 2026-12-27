'use strict';
const crypto = require('node:crypto');
const { query, withTransaction } = require('./pool');
const graph = require('../../utils/entraGraph');
const { encryptSecret, decryptSecret } = require('../../utils/secretCrypto');
const { HttpError } = require('../../utils/httpError');
const { GROUP_AFTER_ROLE_CHANGE } = require('./permissionService');
const roles = ['Admin', 'Helpdesk', 'HR', 'Viewer', 'Portal'];
const bad = (s) => {
  throw HttpError.badRequest(s);
};
const raw = async (db = { query }) =>
  (await db.query('SELECT entra_config FROM app_settings WHERE id=1')).rows[0]?.entra_config || {};
function config(c) {
  return {
    ...c,
    entra: true,
    issuer: graph.authority(c) + '/v2.0',
    clientSecret: decryptSecret(c.clientSecret || ''),
  };
}
async function loginConfig() {
  const c = config(await raw());
  if (!c.enabled || !c.login || !c.clientSecret) bad('Microsoft sign-in disabled');
  return c;
}
async function get() {
  const { clientSecret, cursor, cert, ...c } = await raw();
  return {
    ...c,
    hasSecret: !!clientSecret,
    certificate: !!cert,
    hasCursor: !!cursor,
    runs: (await query('SELECT * FROM entra_runs ORDER BY id DESC LIMIT 20')).rows,
  };
}
function prepare(b, old) {
  const tenant = String(b.tenant || '')
      .trim()
      .toLowerCase(),
    clientId = String(b.clientId || '')
      .trim()
      .toLowerCase();
  if (!graph.guid(tenant) || !graph.guid(clientId)) bad('Tenant ID / Client ID');
  if (old.tenant && old.tenant !== tenant) bad('Tenant change requires a separate identity migration');
  const cert = b.certificate ? String(b.cert || old.cert || '').trim() : '';
  if (b.certificate && (!cert || cert.includes('PRIVATE KEY'))) bad('Public certificate PEM');
  const clientSecret = b.clientSecret ? encryptSecret(String(b.clientSecret)) : old.clientSecret;
  if (
    !clientSecret ||
    !decryptSecret(clientSecret) ||
    (!b.clientSecret && (old.clientId !== clientId || !!cert !== !!old.cert))
  )
    bad('Client credential required');
  const rules = b.rules || [];
  if (
    !Array.isArray(rules) ||
    rules.length > 50 ||
    rules.some((r) => !graph.guid(r?.id) || !roles.includes(r.role)) ||
    new Set(rules.map((r) => r.id.toLowerCase())).size !== rules.length
  )
    bad('Invalid group mapping');
  const redirectUri = String(b.redirectUri || '').trim();
  if (
    b.login &&
    !/^https:\/\/[a-z0-9.-]+(:\d+)?\/api\/auth\/sso\/callback$/i.test(redirectUri) &&
    !/^http:\/\/localhost(:\d+)?\/api\/auth\/sso\/callback$/.test(redirectUri)
  )
    bad('HTTPS /api/auth/sso/callback');
  const c = {
    tenant,
    clientId,
    cert,
    clientSecret,
    redirectUri,
    enabled: b.enabled === true,
    login: b.login === true,
    photos: b.photos === true,
    prices: old.prices,
    currency: old.currency,
    inventory: b.licenses === true ? old.inventory : [],
    licenses: b.licenses === true,
    scoped: b.scoped === true,
    expires: b.expires || null,
    portal: b.portal === true,
    rules: rules.map(({ id, role }) => ({ id: id.toLowerCase(), role })),
    schedule: ['hourly', 'daily'].includes(b.schedule) ? b.schedule : 'off',
    hour: Number(b.hour || 0),
    cursor: old.clientId === clientId ? old.cursor : null,
    last: old.last,
    revision: crypto.randomUUID(),
  };
  if (!Number.isInteger(c.hour) || c.hour < 0 || c.hour > 23) bad('UTC 0–23');
  if (c.scoped && !rules.length) bad('Group ID required');
  if (c.expires && (!/^\d{4}-\d{2}-\d{2}$/.test(c.expires) || !Number.isFinite(Date.parse(c.expires))))
    bad('Invalid expiry');
  if (cert) {
    graph.certificate(config(c));
    c.expires = new Date(new crypto.X509Certificate(cert).validTo).toISOString().slice(0, 10);
  }
  if (
    !!old.licenses !== c.licenses ||
    !!old.scoped !== c.scoped ||
    (c.scoped && JSON.stringify(old.rules) !== JSON.stringify(c.rules))
  )
    c.cursor = null;

  return c;
}
async function record(db, actor, mode, summary) {
  await db.query('INSERT INTO entra_runs(actor,mode,summary) VALUES($1,$2,$3)', [actor, mode, summary]);
  await db.query(
    'DELETE FROM entra_runs WHERE id IN (SELECT id FROM entra_runs ORDER BY id DESC OFFSET 200)',
  );
}
async function save(b, actor) {
  await withTransaction(async (db) => {
    await db.query('SELECT id FROM app_settings WHERE id=1 FOR UPDATE');
    const old = await raw(db);
    if ((old.revision || null) !== (b.revision || null)) bad('Reload configuration');
    const c = prepare(b, old);
    await db.query('UPDATE app_settings SET entra_config=$1 WHERE id=1', [c]);
    if (!c.photos)
      await db.query(
        "UPDATE entra_people SET photo=NULL,profile=profile-'photoChecked' WHERE profile ? 'photoChecked'",
      );
    await record(db, actor, 'settings', {});
  });
  return get();
}
async function test(b) {
  const c = config(prepare(b, await raw()));
  if (c.login) await require('../../utils/oidc').discover(c);
  return graph.load(c, true);
}
const address = (p) =>
  String(p.mail || p.userPrincipalName || '')
    .trim()
    .toLowerCase();
function merge(previous, delta) {
  const map = new Map(
    previous.map((x) => [
      x.oid,
      { ...x, profile: delta.full ? { ...x.profile, accountEnabled: false } : { ...x.profile } },
    ]),
  );
  for (const item of delta.rows) {
    if (!graph.guid(item.id)) bad('Invalid directory object');
    const x = map.get(item.id) || { oid: item.id };
    const profile = { ...x.profile };
    for (const key of [
      'displayName',
      'givenName',
      'surname',
      'mail',
      'userPrincipalName',
      'department',
      'jobTitle',
      'officeLocation',
      'companyName',
      'userType',
      'accountEnabled',
    ])
      if (Object.hasOwn(item, key)) profile[key] = item[key];
    if (item['@removed']) {
      if (!x.profile) continue;
      profile.accountEnabled = false;
    }
    map.set(item.id, { ...x, profile });
  }
  return [...map.values()];
}
async function run({ preview = false, actor = 'scheduler', scheduled = false } = {}) {
  const mode = preview ? 'preview' : scheduled ? 'scheduled' : 'sync';
  try {
    const completed = await withTransaction(async (db) => {
      if (!(await db.query('SELECT pg_try_advisory_xact_lock(121001) ok')).rows[0].ok)
        throw HttpError.conflict('Sync in progress');
      const stored = await raw(db),
        c = config(stored);
      if (scheduled && !due(c)) return null;
      if (!c.enabled || !c.clientSecret) bad('Entra ID disabled');
      if (!c.cursor && scheduled) return null;
      const delta = await graph.load(c.scoped ? { ...c, cursor: null } : c);
      const prev = (
        await db.query(
          'SELECT tenant,oid,profile,employee_id,user_id,managed,managed_user,ignored,photo IS NOT NULL AS photo_set FROM entra_people WHERE tenant=$1',
          [c.tenant],
        )
      ).rows;
      if (delta.full && !delta.rows.length) bad('Empty directory: check Graph permissions');
      const previous = new Set(prev.map((x) => x.oid));
      const people = merge(prev, delta).filter(
        (x) => !c.scoped || delta.groups.has(x.oid) || previous.has(x.oid),
      );
      for (const x of people) {
        x.profile.excluded = !!c.scoped && !delta.groups.has(x.oid);
        x.profile.skus = c.licenses && !x.profile.excluded ? delta.assignments.get(x.oid) || [] : [];
      }
      if (people.some((x) => !x.profile.userType || typeof x.profile.accountEnabled !== 'boolean'))
        bad('Incomplete user data: check Graph permissions');
      const active = (x) =>
        !x.profile.excluded && x.profile.accountEnabled === true && x.profile.userType === 'Member';
      const emails = new Map();
      for (const x of people.filter((x) => active(x) && !x.ignored)) {
        const e = address(x.profile);
        emails.set(e, 1 + (emails.get(e) || 0));
      }
      const managers = await graph.managers(
        delta.access,
        people.filter(active).map((x) => x.oid),
      );
      const changed = new Set(delta.rows.map((p) => p.id));
      const pictures = new Map();
      if (c.photos && !preview) {
        const list = people.filter(
          (x) => active(x) && !x.ignored && (changed.has(x.oid) || !x.profile.photoChecked),
        );
        for (let i = 0; i < list.length; i += 5)
          await Promise.all(
            list.slice(i, i + 5).map(async (x) => {
              pictures.set(x.oid, await graph.photo(delta.access, x.oid));
              x.profile.photoChecked = true;
            }),
          );
      }
      await db.query('SELECT id FROM app_settings WHERE id=1 FOR UPDATE');
      if ((await raw(db)).revision !== stored.revision) bad('Configuration changed');
      const result = {
        full: delta.full,
        read: delta.rows.length,
        created: 0,
        updated: 0,
        disabled: 0,
        accounts: 0,
        roles: 0,
        issues: [],
        samples: [],
      };
      const links = new Map(),
        pending = [],
        oldProfiles = new Map(prev.map((x) => [x.oid, x.profile]));
      const issue = (x, reason, match) =>
        result.issues.push({
          oid: x.oid,
          name: x.profile.displayName,
          email: address(x.profile),
          reason,
          match,
        });
      for (const x of people) {
        const p = x.profile,
          email = address(p),
          role = delta.groups.get(x.oid) || (c.portal ? 'Portal' : null);
        const key = [c.tenant, x.oid];
        if (
          !preview &&
          (c.licenses ||
            oldProfiles.get(x.oid)?.skus?.length ||
            changed.has(x.oid) ||
            delta.full ||
            pictures.has(x.oid))
        )
          await db.query(
            `INSERT INTO entra_people(tenant,oid,profile,photo) VALUES($1,$2,$3,$4)
       ON CONFLICT(tenant,oid) DO UPDATE SET profile=$3,photo=CASE WHEN $5 THEN $4 ELSE entra_people.photo END`,
            [...key, p, pictures.get(x.oid) || null, pictures.has(x.oid)],
          );
        if (x.ignored) continue;
        const disabled = !active(x);
        if (
          disabled &&
          !oldProfiles.get(x.oid)?.excluded &&
          oldProfiles.get(x.oid)?.accountEnabled &&
          x.user_id &&
          !preview
        )
          await db.query("UPDATE users SET sessions_revoked_at=now() WHERE id=$1 AND role!='Owner'", [
            x.user_id,
          ]);
        if (p.excluded && !oldProfiles.get(x.oid)?.excluded && x.user_id) issue(x, 'scope');
        if (disabled && !p.excluded && x.managed && x.employee_id && oldProfiles.get(x.oid)?.accountEnabled) {
          result.disabled++;
          if (!preview)
            await db.query("UPDATE employees SET status='Inactive' WHERE id=$1 AND ldap_guid IS NULL", [
              x.employee_id,
            ]);
        }
        if ((p.excluded || (!disabled && !role)) && x.managed_user && x.user_id) {
          const account = await db.query(
            "SELECT 1 FROM users WHERE id=$1 AND status='Active' AND role!='Owner' AND ldap_guid IS NULL",
            [x.user_id],
          );
          result.disabled += account.rowCount;
        }
        if ((disabled || !role) && x.managed_user && x.user_id && !preview) {
          await db.query(
            "UPDATE users SET status='Disabled',sessions_revoked_at=now() WHERE id=$1 AND status='Active' AND role!='Owner' AND ldap_guid IS NULL",
            [x.user_id],
          );
        }
        if (disabled) continue;
        if (!p.displayName || !/^\S+@[^@\s]+$/.test(email) || email.includes('#ext#')) {
          issue(x, 'invalid');
          continue;
        }
        if (emails.get(email) > 1) {
          issue(x, 'duplicate');
          continue;
        }
        const emp = (
          await db.query(
            'SELECT id,email,full_name,status,ldap_guid FROM employees WHERE lower(email)=$1 OR id=$2',
            [email, x.employee_id],
          )
        ).rows;
        const users = (
          await db.query('SELECT id,email,role,status,ldap_guid FROM users WHERE lower(email)=$1 OR id=$2', [
            email,
            x.user_id,
          ])
        ).rows;
        const e = emp[0],
          u = users[0];
        if ((x.managed && e?.status === 'Inactive') || (role && x.managed_user && u?.status === 'Disabled')) {
          issue(x, 'inactive');
          continue;
        }
        if (
          emp.length > 1 ||
          users.length > 1 ||
          u?.role === 'Owner' ||
          (x.employee_id && (e?.id !== x.employee_id || e.email.toLowerCase() !== email)) ||
          (x.user_id && (u?.id !== x.user_id || u.email.toLowerCase() !== email))
        ) {
          issue(x, 'protected');
          continue;
        }
        if ((!x.employee_id && e) || (!x.user_id && u)) {
          issue(x, 'conflict', {
            employee: e?.id,
            user: u?.id,
            label: e?.full_name,
            role: u?.role,
            ldap: !!(u?.ldap_guid || e?.ldap_guid),
          });
          continue;
        }
        if (!e) {
          result.created++;
          x.managed = true;
        } else if (x.managed && JSON.stringify(oldProfiles.get(x.oid)) !== JSON.stringify(p))
          result.updated++;
        if (!e && result.samples.length < 15) result.samples.push({ name: p.displayName, email, role });
        if (!preview && x.managed && !e?.ldap_guid) {
          const fields = [
            p.displayName,
            email,
            p.department || null,
            p.jobTitle || null,
            p.companyName || null,
          ];
          const company =
            '(SELECT min(id::text)::uuid FROM companies WHERE lower(name)=lower($5) HAVING count(*)=1)';
          if (!e)
            x.employee_id = (
              await db.query(
                'INSERT INTO employees(full_name,email,department,title,company_id) VALUES($1,$2,$3,$4,' +
                  company +
                  ') RETURNING id',
                fields,
              )
            ).rows[0].id;
          else if (changed.has(x.oid))
            await db.query(
              'UPDATE employees SET full_name=$1,email=$2,department=$3,title=$4,company_id=coalesce(' +
                company +
                ',company_id) WHERE id=$6 AND ldap_guid IS NULL',
              [...fields, e.id],
            );
          pending.push(x);
        }
        if (x.employee_id) links.set(x.oid, x.employee_id);
        if (role && !u && (!e || e.status === 'Active')) {
          result.accounts++;
          if (!preview) {
            x.user_id = (
              await db.query(
                "INSERT INTO users(username,email,password_hash,role,status,must_change_password) VALUES($1,$2,$3,$4,'Active',false) RETURNING id",
                [p.displayName, email, '!entra-only', role],
              )
            ).rows[0].id;
            x.managed_user = true;
          }
        } else if (role && x.managed_user && u && !u.ldap_guid && u.role !== role) {
          result.roles++;
          if (!preview)
            await db.query(
              `UPDATE users SET role=$2,permission_group_id=${GROUP_AFTER_ROLE_CHANGE},sessions_revoked_at=now()
               WHERE id=$1 AND role!='Owner' AND ldap_guid IS NULL`,
              [u.id, role],
            );
        }
        if (!preview)
          await db.query(
            'UPDATE entra_people SET employee_id=$3,user_id=$4,managed=$5,managed_user=$6 WHERE tenant=$1 AND oid=$2 AND (employee_id,user_id,managed,managed_user) IS DISTINCT FROM ($3,$4,$5,$6)',
            [...key, x.employee_id, x.user_id, !!x.managed, !!x.managed_user],
          );
      }
      for (const x of pending) {
        const seen = new Set([x.oid]);
        let m = managers.get(x.oid),
          cycle = false;
        while (m) {
          if (seen.has(m)) {
            cycle = true;
            break;
          }
          seen.add(m);
          m = managers.get(m);
        }
        if (cycle) {
          issue(x, 'cycle');
          continue;
        }
        const manager = links.get(managers.get(x.oid)) || null;
        await db.query(
          `UPDATE employees SET manager_employee_id=$2 WHERE id=$1 AND ldap_guid IS NULL AND manager_employee_id IS DISTINCT FROM $2 AND NOT EXISTS(
       WITH RECURSIVE chain AS (SELECT id,manager_employee_id FROM employees WHERE id=$2 UNION SELECT e.id,e.manager_employee_id FROM employees e JOIN chain c ON c.manager_employee_id=e.id) SELECT 1 FROM chain WHERE id=$1)`,
          [x.employee_id, manager],
        );
      }
      if (!preview)
        await db.query('UPDATE app_settings SET entra_config=$1 WHERE id=1', [
          {
            ...(await raw(db)),
            inventory: c.licenses ? delta.skus : [],
            cursor: delta.cursor,
            last: new Date().toISOString(),
          },
        ]);
      await record(db, actor, mode, {
        ...result,
        issues: result.issues.slice(0, 100),
        issueCount: result.issues.length,
      });
      return result;
    });
    if (completed && !preview)
      await require('./integrationHealth')
        .observe('entra', false)
        .catch(() => {});
    return completed;
  } catch (err) {
    if (
      !preview &&
      err.message !== 'Sync in progress' &&
      err.message !== 'Configuration changed' &&
      err.message !== 'Entra ID disabled'
    )
      await require('./integrationHealth')
        .observe('entra', true)
        .catch(() => {});
    if (!scheduled || err.message !== 'Sync in progress')
      await record({ query }, actor, mode, { error: err.graphStatus || 'Sync failed' }).catch(() => {});
    throw err;
  }
}
function due(c, now = new Date()) {
  if (!c.enabled || !['daily', 'hourly'].includes(c.schedule)) return false;
  const n = c.schedule === 'daily' ? 10 : 13;
  return (
    (n === 13 || now.getUTCHours() >= c.hour) && now.toISOString().slice(0, n) !== String(c.last).slice(0, n)
  );
}
module.exports = { get, save, test, run, loginConfig, prepare, merge, due };

// A user-selected link is only valid for the same objects shown during review.
async function resolve(b, actor) {
  if (!graph.guid(b.oid) || !['link', 'ignore', 'restore', 'unlink'].includes(b.action))
    bad('Invalid decision');
  return withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(121001)');
    const c = await raw(db);
    const {
      rows: [x],
    } = await db.query('SELECT * FROM entra_people WHERE tenant=$1 AND oid=$2 FOR UPDATE', [c.tenant, b.oid]);
    if (!x || x.profile.excluded) bad('Sync before linking');
    const email = address(x.profile);
    if (email !== b.email) bad('Reload identity');
    if (b.action === 'link') {
      if (!x.profile.accountEnabled || x.profile.userType !== 'Member' || x.ignored || x.user_id || x.managed)
        bad('Invalid identity');
      const { rows: es } = await db.query(
        "SELECT id FROM employees WHERE lower(email)=$1 AND status='Active' FOR UPDATE",
        [email],
      );
      const { rows: us } = await db.query(
        'SELECT id,role,status FROM users WHERE lower(email)=$1 FOR UPDATE',
        [email],
      );
      const { rows: other } = await db.query(
        `SELECT oid FROM entra_people WHERE tenant=$1 AND oid<>$2 AND NOT ignored
       AND profile->>'accountEnabled'='true' AND lower(coalesce(nullif(profile->>'mail',''),profile->>'userPrincipalName'))=$3`,
        [c.tenant, b.oid, email],
      );
      if (
        other.length ||
        es.length !== 1 ||
        es[0].id !== b.match?.employee ||
        us.length > 1 ||
        us[0]?.id !== b.match?.user ||
        (us.length && (us[0].role === 'Owner' || us[0].role !== b.match?.role || us[0].status !== 'Active'))
      )
        bad('Account mismatch');
      await db.query('UPDATE entra_people SET employee_id=$1,user_id=$2 WHERE tenant=$3 AND oid=$4', [
        es[0].id,
        us[0]?.id,
        c.tenant,
        b.oid,
      ]);
    } else {
      if (x.managed || x.managed_user) bad('Managed account');
      if (x.user_id) await db.query('UPDATE users SET sessions_revoked_at=now() WHERE id=$1', [x.user_id]);
      await db.query(
        'UPDATE entra_people SET ignored=$1,user_id=NULL,employee_id=NULL WHERE tenant=$2 AND oid=$3',
        [b.action !== 'restore', c.tenant, b.oid],
      );
    }
    await record(db, actor, b.action, { oid: b.oid });
    return { ok: true };
  });
}
async function directory(search = '') {
  const s = String(search).trim().slice(0, 100);
  const { rows } = await query(
    `WITH candidates AS (SELECT oid,profile->>'displayName' AS name,coalesce(nullif(profile->>'mail',''),profile->>'userPrincipalName') AS email,
   profile->>'officeLocation' AS location,profile->>'companyName' AS company,profile->>'accountEnabled' AS active,
   ignored,managed,managed_user,employee_id,user_id,encode(photo,'base64') AS picture FROM entra_people
   WHERE coalesce(profile->>'excluded','false')!='true' AND ($1='' OR concat_ws(' ',profile->>'displayName',profile->>'mail',profile->>'userPrincipalName',oid::text) ILIKE '%'||$1||'%')
   ORDER BY ignored,employee_id NULLS FIRST,oid LIMIT 40)
   SELECT c.*, CASE WHEN c.active='true' AND NOT c.ignored AND NOT c.managed AND c.user_id IS NULL AND e.id IS NOT NULL AND coalesce(u.role,'')<>'Owner' THEN
   jsonb_strip_nulls(jsonb_build_object('employee',e.id,'label',e.full_name,'user',u.id,'role',u.role,'ldap',e.ldap_guid IS NOT NULL)) END AS match
   FROM candidates c LEFT JOIN employees e ON lower(e.email)=lower(c.email) AND e.status='Active'
   LEFT JOIN users u ON lower(u.email)=lower(c.email) ORDER BY c.ignored,c.employee_id NULLS FIRST,c.oid`,
    [s],
  );
  return rows;
}
module.exports.resolve = resolve;
module.exports.directory = directory;

// Owner-only reports. The subscription totals are tenant-wide, assignments follow sync scope.
module.exports.overview = async function () {
  const c = await raw();
  const rows = (
    await query(
      `SELECT p.profile->'skus' skus,e.full_name AS name,e.department,e.status,e.id,p.profile->>'accountEnabled' AS active
 FROM entra_people p JOIN employees e ON e.id=p.employee_id
 WHERE NOT p.ignored AND coalesce(p.profile->>'excluded','false')!='true' AND p.tenant=$1 ORDER BY e.full_name`,
      [c.tenant || null],
    )
  ).rows;
  const issues = (
    await query(`WITH equipment AS (
 SELECT a.*,count(*) OVER(PARTITION BY lower(trim(serial_number))) n FROM assets a
 ) SELECT a.id,a.asset_tag AS name,a.serial_number AS detail,reason FROM equipment a
 LEFT JOIN employees e ON e.id=a.current_employee_id
 CROSS JOIN LATERAL unnest(ARRAY[CASE WHEN a.n>1 AND trim(a.serial_number)<>'' THEN 'duplicate' END,
 CASE WHEN e.status='Inactive' THEN 'inactive' END,
 CASE WHEN a.warranty_end_date IS NULL AND a.status NOT IN ('Sold','Scrap') THEN 'warranty' END]) reason WHERE reason IS NOT NULL
 UNION ALL SELECT id,full_name,email,'department' FROM employees WHERE status='Active' AND coalesce(trim(department),'')=''
 ORDER BY name`)
  ).rows;
  return {
    issues,
    last: c.last,
    inventory: c.licenses
      ? (c.inventory || []).map((s) => ({
          ...s,
          price: c.prices?.[s.id],
          people: rows.filter((r) => r.skus?.includes(s.id)).map(({ skus, ...r }) => r),
        }))
      : [],
    currency: c.currency || 'TRY',
  };
};
module.exports.price = async function (b, actor) {
  if (
    !graph.guid(b.id) ||
    !Number.isFinite(b.price) ||
    b.price < 0 ||
    b.price > 1e8 ||
    !['TRY', 'EUR', 'USD', 'GBP'].includes(b.currency)
  )
    bad('Invalid price');
  await withTransaction(async (db) => {
    await db.query('SELECT id FROM app_settings WHERE id=1 FOR UPDATE');
    const c = await raw(db);
    if (!c.licenses || !c.inventory?.some((s) => s.id === b.id)) bad('Unknown SKU');
    if (c.currency && c.currency !== b.currency) bad('Currency mismatch');
    c.currency = b.currency;
    c.prices = { ...c.prices, [b.id]: b.price };
    await db.query('UPDATE app_settings SET entra_config=$1 WHERE id=1', [c]);
    await record(db, actor, 'price', { oid: b.id });
  });
  return { ok: true };
};
