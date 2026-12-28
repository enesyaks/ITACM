/** Employee service (postgres) — Employee Directory + Handover Employee Selector. */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const authProvider = require('./authProvider');

const STATUSES = ['Active', 'Inactive'];
// Same shape importService uses — employees.email is an identity key, not free text.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whitelisted Employee Directory sorts (never interpolate raw input). */
const EMP_SORT_SQL = {
  name: ['full_name'],
  department: ['department', 'full_name'],
  assets: ['active_asset_count', 'full_name'],
  status: ['status', 'full_name'],
};

function empOrderBySql(sort, order) {
  const cols = EMP_SORT_SQL[sort] || EMP_SORT_SQL.name;
  const dir = String(order || '').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  return cols.map((c) => `${c} ${dir}`).join(', ');
}

async function listEmployees({ status, department, search, companyId, sort, order, limit = 200, offset = 0 } = {}) {
  const where = [];
  const params = [];
  const asList = (v) => (Array.isArray(v) ? v : String(v || '').split(','))
    .map((x) => String(x).trim()).filter(Boolean);

  if (status) {
    const list = asList(status).filter((s) => STATUSES.includes(s));
    if (!list.length) throw HttpError.badRequest('status must be Active or Inactive');
    if (list.length === 1) {
      params.push(list[0]);
      where.push(`status = $${params.length}`);
    } else {
      params.push(list);
      where.push(`status = ANY($${params.length}::text[])`);
    }
  }
  if (department) {
    const list = asList(department);
    if (list.length === 1) {
      params.push(list[0]);
      where.push(`department = $${params.length}`);
    } else if (list.length > 1) {
      params.push(list);
      where.push(`department = ANY($${params.length}::text[])`);
    }
  }
  if (companyId) {
    // "none" lists the people no entity claims — usually left by a company delete.
    const ids = asList(companyId);
    if (ids.length === 1 && ids[0] === 'none') {
      where.push('company_id IS NULL');
    } else {
      const real = ids.filter((id) => isUuid(id));
      if (!real.length) {
        return { items: [], total: 0, summary: { withAssets: 0, inactive: 0, inactiveWithAssets: 0, active: 0 } };
      }
      params.push(real);
      where.push(`company_id = ANY($${params.length}::uuid[])`);
    }
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(full_name ILIKE $${params.length} OR email ILIKE $${params.length} ` +
      `OR department ILIKE $${params.length} OR title ILIKE $${params.length})`
    );
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const totalRes = await query(`SELECT COUNT(*)::int AS n FROM employees ${whereSql}`, [...params]);

  params.push(Math.min(Number(limit) || 200, 10000));
  params.push(Math.max(0, Number(offset) || 0));

  const orderSql = empOrderBySql(sort, order);
  const { rows } = await query(
    `SELECT employees.*,
            (SELECT r.onboarding_id FROM hr_onboard_contacts c JOIN hr_requests r ON r.id=c.request_id
              WHERE c.new_employee_id=employees.id AND r.status='acknowledged' AND lower(r.email)=lower(employees.email)
              LIMIT 1) AS invite_onboarding_id,
            (SELECT name FROM teams WHERE id = employees.team_id) AS team_name,
            (SELECT c.name FROM companies c WHERE c.id = employees.company_id) AS company_name
       FROM employees ${whereSql}
      ORDER BY ${orderSql}, employees.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const summaryRes = await query(
    `SELECT
       COUNT(*) FILTER (WHERE active_asset_count > 0)::int AS with_assets,
       COUNT(*) FILTER (WHERE status = 'Inactive')::int AS inactive,
       COUNT(*) FILTER (WHERE status = 'Inactive' AND active_asset_count > 0)::int AS inactive_with_assets
     FROM employees ${whereSql}`,
    params.slice(0, params.length - 2)
  );
  const summary = summaryRes.rows[0];

  return {
    items: mapRows(rows),
    total: totalRes.rows[0].n,
    summary: {
      withAssets: summary.with_assets,
      inactive: summary.inactive,
      inactiveWithAssets: summary.inactive_with_assets,
      active: totalRes.rows[0].n - summary.inactive,
    },
  };
}

async function getEmployee(id,includeProducts=false) {
  if (!isUuid(id)) throw HttpError.notFound(`Employee ${id} not found`);
  const { rows } = await query(
    `SELECT employees.*,
            (SELECT name FROM teams WHERE id = employees.team_id) AS team_name,
            (SELECT c.name FROM companies c WHERE c.id = employees.company_id) AS company_name
       FROM employees WHERE id = $1`,
    [id]
  );
  if (!rows[0]) throw HttpError.notFound(`Employee ${id} not found`);
  const emp = mapRow(rows[0]);
  const {rows:[cloud]}=await query(`SELECT photo,CASE WHEN $2 THEN ARRAY(SELECT s->>'name' FROM app_settings a CROSS JOIN LATERAL jsonb_array_elements(a.entra_config->'inventory') s WHERE a.id=1 AND profile->'skus' ? (s->>'id')) END AS products, profile->>'officeLocation' AS office,profile->>'companyName' AS company
      FROM entra_people WHERE employee_id=$1 AND coalesce(profile->>'excluded','false')!='true' AND NOT ignored AND profile->>'accountEnabled'='true'`,[id,includeProducts===true]);
  if(cloud){
    if(includeProducts===true)emp.entraProducts=cloud.products;emp.entraOffice=cloud.office;
    emp.entraCompany=cloud.company;
    if(cloud.photo)emp.entraPhoto=cloud.photo.toString('base64');
  }
  const email = String(emp.email || '').trim().toLowerCase();
  if (email) {
    const { rows: portal } = await query(
      `SELECT id,status FROM users WHERE lower(email) = $1 AND role = 'Portal' LIMIT 1`,
      [email]
    );
    emp.portalUserId = portal[0]?.id || null;
    emp.hasPortalAccess = portal[0]?.status === 'Active';
  } else {
    emp.hasPortalAccess = false;
  }
  // Reporting line: manager + direct reports (for the profile + org chart).
  if (emp.managerEmployeeId) {
    const { rows: mgr } = await query('SELECT id, full_name FROM employees WHERE id = $1', [emp.managerEmployeeId]);
    emp.manager = mgr[0] ? { id: mgr[0].id, fullName: mgr[0].full_name } : null;
  } else {
    emp.manager = null;
  }
  // Approval delegate (out-of-office): resolve the name for the profile UI.
  if (emp.approvalDelegateId) {
    const { rows: del } = await query('SELECT id, full_name FROM employees WHERE id = $1', [emp.approvalDelegateId]);
    emp.approvalDelegate = del[0] ? { id: del[0].id, fullName: del[0].full_name } : null;
  } else {
    emp.approvalDelegate = null;
  }
  const { rows: reports } = await query(
    "SELECT id, full_name AS \"fullName\", title, department FROM employees WHERE manager_employee_id = $1 AND status = 'Active' ORDER BY full_name",
    [emp.id]
  );
  emp.directReports = reports;
  emp.effectiveManager = await require('./orgService').resolveApprover(id);
  return emp;
}

async function createEmployee({ fullName, email, department, title, status = 'Active', startDate = null, managerEmployeeId = null, companyId = null, vip = false }) {
  if (!fullName || !email) throw HttpError.badRequest('fullName and email are required');
  if (!STATUSES.includes(status)) throw HttpError.badRequest('status must be Active or Inactive');
  const normEmail = String(email).trim().toLowerCase();
  if (!EMAIL_RE.test(normEmail)) throw HttpError.badRequest(`Invalid email "${email}"`, { code: 'email_invalid', value: email });
  let start = null;
  if (startDate != null && startDate !== '') {
    start = String(startDate).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw HttpError.badRequest('startDate must be YYYY-MM-DD');
  }
  let managerId = null;
  if (managerEmployeeId) {
    if (!isUuid(managerEmployeeId)) throw HttpError.badRequest('Invalid managerEmployeeId');
    await require('./orgService').requireActiveEmployee(managerEmployeeId);
    managerId = managerEmployeeId; // a brand-new employee can't create a cycle yet
  }
  // Which entity employs this person. It decides whose logo heads their zimmet
  // form, so it falls back to the default company rather than staying NULL.
  let company = null;
  if (companyId) {
    if (!isUuid(companyId)) throw HttpError.badRequest('Invalid companyId');
    company = companyId;
  } else {
    const fallback = await require('./companyService').getDefaultCompany().catch(() => null);
    company = fallback ? fallback.id : null;
  }

  try {
    const { rows } = await query(
      `INSERT INTO employees (full_name, email, department, title, status, start_date, manager_employee_id, company_id, vip)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [fullName, normEmail, String(department || '').trim() || null, title || null, status, start, managerId, company, !!vip]
    );
    return mapRow(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw HttpError.conflict(`An employee with email ${email} already exists`, { code: 'employee_exists', value: email });
    throw err;
  }
}


/**
 * Idempotent employee twin for a staff (BT) login, keyed by email.
 * Used so IT users can appear in handover pickers and Zimmetlerim without
 * becoming Portal accounts. Does not call authProvider (avoid require cycles).
 * Returns null for empty / synthetic apikey: emails.
 */
async function ensureEmployeeForEmail({ fullName, email, department = null, title = null }) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || normalized.startsWith('apikey:')) return null;

  const name = String(fullName || '').trim() || normalized;
  const { rows } = await query(
    `INSERT INTO employees (full_name, email, department, title, status)
     VALUES ($1, $2, $3, $4, 'Active')
     ON CONFLICT (email) DO NOTHING
     RETURNING *`,
    [name, normalized, department || null, title || null]
  );
  if (rows[0]) return mapRow(rows[0]);

  const existing = await query(
    'SELECT * FROM employees WHERE lower(email) = $1 LIMIT 1',
    [normalized]
  );
  return existing.rows[0] ? mapRow(existing.rows[0]) : null;
}

async function updateEmployee(id, body) {
  if (!isUuid(id)) throw HttpError.notFound(`Employee ${id} not found`);

  const colMap = {
    fullName: 'full_name', email: 'email', department: 'department',
    title: 'title', status: 'status', startDate: 'start_date',
    managerEmployeeId: 'manager_employee_id',
    approvalDelegateId: 'approval_delegate_id', approvalDelegateUntil: 'approval_delegate_until',
    companyId: 'company_id', vip: 'vip',
  };
  const data = {};
  for (const [key, col] of Object.entries(colMap)) {
    if (body[key] !== undefined) data[col] = body[key];
  }
  // Approval delegate (out-of-office): a specific active employee, not self.
  if (data.approval_delegate_id !== undefined) {
    const d = data.approval_delegate_id || null;
    if (d) {
      if (!isUuid(d)) throw HttpError.badRequest('Invalid approvalDelegateId');
      if (d === id) throw HttpError.badRequest('An employee cannot delegate approvals to themselves');
    }
    data.approval_delegate_id = d;
  }
  if (data.approval_delegate_until !== undefined) {
    const u = data.approval_delegate_until;
    if (u === null || u === '') data.approval_delegate_until = null;
    else {
      data.approval_delegate_until = String(u).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.approval_delegate_until)) throw HttpError.badRequest('approvalDelegateUntil must be YYYY-MM-DD');
    }
  }
  // VIP: a standing fact about the person that raises the urgency of tickets
  // opened for them (see createTicket).
  if (data.vip !== undefined) data.vip = !!data.vip;
  // Employing company. Clearing it is allowed (the picker offers a blank) but an
  // employee without one falls back to the group letterhead on their zimmet form.
  if (data.company_id !== undefined) {
    const c = data.company_id || null;
    if (c && !isUuid(c)) throw HttpError.badRequest('Invalid companyId');
    data.company_id = c;
  }
  // Manager (reports-to): validate uuid, forbid self, and reject reporting cycles.
  if (data.manager_employee_id !== undefined) {
    const m = data.manager_employee_id || null;
    if (m) {
      if (!isUuid(m)) throw HttpError.badRequest('Invalid managerEmployeeId');
      if (m === id) throw HttpError.badRequest('An employee cannot be their own manager');
      await require('./orgService').requireActiveEmployee(m);
      let cursor = m; const seen = new Set([id]);
      while (cursor) {
        if (cursor === id) throw HttpError.badRequest('This would create a reporting cycle');
        if (seen.has(cursor)) break;
        seen.add(cursor);
        const r = await query('SELECT manager_employee_id FROM employees WHERE id = $1', [cursor]);
        cursor = r.rows[0] ? r.rows[0].manager_employee_id : null;
      }
    }
    data.manager_employee_id = m;
  }
  // Email links an employees row to its login (users.email) and is what
  // /api/me/zimmet resolves the caller by. The UNIQUE constraint is byte-exact,
  // so an un-normalized "Ali@corp.com" slips past a stored "ali@corp.com" and
  // creates a second row matching the same lower(email) — which would let a
  // portal user resolve to the wrong employee. Normalize on write.
  if (data.email !== undefined) {
    data.email = String(data.email).trim().toLowerCase();
    if (!EMAIL_RE.test(data.email)) {
      throw HttpError.badRequest(`Invalid email "${data.email}"`, { code: 'email_invalid', value: data.email });
    }
  }
  if (data.start_date !== undefined) {
    if (data.start_date === null || data.start_date === '') data.start_date = null;
    else {
      data.start_date = String(data.start_date).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.start_date)) {
        throw HttpError.badRequest('startDate must be YYYY-MM-DD');
      }
    }
  }
  if (data.status && !STATUSES.includes(data.status)) {
    throw HttpError.badRequest('status must be Active or Inactive');
  }
  if (Object.keys(data).length === 0) throw HttpError.badRequest('No updatable fields provided');

  const { rows } = await query('SELECT * FROM employees WHERE id = $1', [id]);
  const current = rows[0];
  if (!current) throw HttpError.notFound(`Employee ${id} not found`);

  // Offboarding guard: assets, mobile lines, license seats, or infra responsibility.
  if (data.status === 'Inactive' && current.active_asset_count > 0) {
    throw HttpError.conflict(
      `${current.full_name} still holds ${current.active_asset_count} asset(s). Return them before deactivating.`
    );
  }
  if (data.status === 'Inactive') {
    const lineRes = await query(
      `SELECT COUNT(*)::int AS n FROM mobile_lines WHERE current_employee_id = $1`,
      [id]
    ).catch(() => ({ rows: [{ n: 0 }] }));
    if (lineRes.rows[0].n > 0) {
      throw HttpError.conflict(
        `${current.full_name} still has ${lineRes.rows[0].n} mobile line(s) assigned. Unassign them first.`
      );
    }
    const licRes = await query(
      `SELECT COUNT(*)::int AS n FROM license_assignments
       WHERE employee_id = $1 AND revoked_at IS NULL`,
      [id]
    );
    if (licRes.rows[0].n > 0) {
      throw HttpError.conflict(
        `${current.full_name} still has ${licRes.rows[0].n} software license seat(s). Revoke them first.`
      );
    }
    const infraRes = await query(
      `SELECT COUNT(*)::int AS n FROM assets
       WHERE responsible_employee_id = $1 AND category IN ('Network', 'Server')`,
      [id]
    );
    if (infraRes.rows[0].n > 0) {
      throw HttpError.conflict(
        `${current.full_name} is still responsible for ${infraRes.rows[0].n} network/server device(s). ` +
        'Reassign or clear responsibility first (use Offboard).'
      );
    }
    const contractRes = await query(
      'SELECT COUNT(*)::int AS n FROM contracts WHERE owner_employee_id = $1',
      [id]
    );
    if (contractRes.rows[0].n > 0) {
      throw HttpError.conflict(
        `${current.full_name} is still internal owner of ${contractRes.rows[0].n} contract(s). ` +
        'Transfer or clear ownership first (use Offboard).'
      );
    }
  }

  if (data.department !== undefined) {
    data.department = String(data.department || '').trim() || null;
    // Team membership implies a department. A transfer must not keep the old team.
    if (current.team_id && data.department !== current.department) data.team_id = null;
  }
  const cols = Object.keys(data);
  const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
  const updated = await withTransaction(async tx => {
    if (data.status==='Inactive' && current.status!=='Inactive') {
      await tx.query('SELECT id FROM employees WHERE id=$1 FOR UPDATE',[id]);
      await require('./exitPlan').guard(tx,id,null,true);
      const counts=await require('./exitPlan').inspect(tx.query.bind(tx),id);
      if(counts.approvals || counts.reports || counts.units || counts.tickets)
        throw HttpError.conflict('Use the offboarding checklist to transfer responsibilities');
    }
    const result = await tx.query(
      `UPDATE employees SET ${sets} WHERE id = $1 RETURNING *`,
      [id, ...cols.map((c) => data[c])]
    );
    if (data.status === 'Inactive' && current.status !== 'Inactive') {
      await require('./closeEmployeeAccess')(tx, id, current.email);
    }
    return result;
  });
  const emp = mapRow(updated.rows[0]);
  // Inactive = offboarded: close Portal web access immediately.
  if (data.status === 'Inactive' && current.status !== 'Inactive') {
    await authProvider.revokePortalAccess({ employee: current }, null, { soft: true }).catch(() => {});
  }
  return emp;
}

/** Full activity history of one employee: devices + mobile line zimmet events. */
async function getEmployeeHistory(id, limit = 100, includeReceipts = false) {
  if (!isUuid(id)) throw HttpError.notFound(`Employee ${id} not found`);
  const cap = Math.min(Number(limit) || 100, 500);
  const [devices, lines, receipts] = await Promise.all([
    query(
      `SELECT id, asset_tag AS label, action_type, notes, changed_by_name, employee_name, "timestamp",
              'device' AS kind
       FROM asset_history WHERE employee_id = $1
       ORDER BY "timestamp" DESC LIMIT $2`,
      [id, cap]
    ),
    query(
      `SELECT id, phone_number AS label, action_type, notes, changed_by_name, employee_name, "timestamp",
              'line' AS kind
       FROM mobile_line_history WHERE employee_id = $1
       ORDER BY "timestamp" DESC LIMIT $2`,
      [id, cap]
    ).catch(() => ({ rows: [] })), // table may not exist until migrate runs
    includeReceipts ? query(
      `SELECT h.receipt_id AS id, 'receipt' AS kind, CASE WHEN h.disputed_at IS NULL THEN 'acknowledged' ELSE 'disputed' END AS action_type,
              coalesce(h.ack_at,h.disputed_at) AS "timestamp", coalesce(h.ack_name,h.employee_name) AS changed_by_name,
              (SELECT string_agg(COALESCE(i->>'phoneNumber',i->>'assetTag',i->>'serialNumber'), ' · ')
               FROM jsonb_array_elements(h.items) i) AS label
         FROM receipt_units h WHERE h.employee_id=$1 AND (h.ack_at IS NOT NULL OR h.disputed_at IS NOT NULL)
        UNION ALL SELECT h.receipt_id,'receipt','disputed',(d->>'at')::timestamptz,h.employee_name,
          (SELECT string_agg(coalesce(i->>'phoneNumber',i->>'assetTag'), ' · ') FROM jsonb_array_elements(h.items) i)
          FROM receipt_units h CROSS JOIN LATERAL jsonb_array_elements(h.dispute_log) d WHERE h.employee_id=$1
        ORDER BY "timestamp" DESC LIMIT $2`,[id,cap]
    ) : {rows:[]},
  ]);
  return [...mapRows(devices.rows), ...mapRows(lines.rows), ...mapRows(receipts.rows)]
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, cap);
}

module.exports = {
  listEmployees, getEmployee, createEmployee, ensureEmployeeForEmail,
  updateEmployee, getEmployeeHistory,
};
