/**
 * HR onboarding / offboarding *requests* — checklist tickets for IT.
 *
 * A ticket is a pure request: creating one never touches the employee
 * directory. Provisioning happens only when IT acknowledges, and it is
 * delegated to onboardingService so the stock-reserving flow stays the single
 * owner of employee creation. Offboard tickets never change employee status —
 * they point IT at the existing offboard checklist.
 */
'use strict';

const { query, withTransaction } = require('./pool');
const { mapRow, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const auditService = require('./auditService');
const { toDateString } = require('../../utils/pgDate');

const EQUIPMENT_CATEGORIES = Object.freeze([
  'Laptop', 'Monitor', 'Phone', 'Headset', 'Dock', 'Keyboard', 'Mouse', 'Other',
]);

const CATEGORY_SET = new Set(EQUIPMENT_CATEGORIES);
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
function address(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 200 || !EMAIL_RE.test(email) || email.includes('..') || email.startsWith('.') || email.includes('.@')) {
    throw HttpError.badRequest('Enter a valid email address');
  }
  return email;
}
const STAFF_SEE_ALL = new Set(['Owner', 'Admin', 'Helpdesk']);
const MAX_QTY = 99;

function actor(user) {
  return {
    id: (user && (user.uid || user.id)) || null,
    name: (user && (user.username || user.name || user.email)) || '',
    email: (user && user.email) || null,
    role: (user && user.role) || '',
  };
}

function isStaff(user) {
  return STAFF_SEE_ALL.has(actor(user).role);
}

function parseDateOnly(v) {
  if (v == null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  // Reject calendar-invalid values like 2026-02-31 that the regex lets through.
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  return s;
}

/**
 * Normalize the equipment checklist. Repeated categories are SUMMED rather than
 * dropped, so "Monitor x1" plus "Monitor x2" asks IT for three monitors.
 */
function normalizeItems(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const byCategory = new Map();
  for (const it of list) {
    const category = String((it && (it.category || it.name)) || '').trim();
    if (!CATEGORY_SET.has(category)) {
      throw HttpError.badRequest('Invalid equipment category "' + category + '"');
    }
    let qty = Number((it && it.qty) != null ? it.qty : 1);
    if (!Number.isFinite(qty) || qty < 1) qty = 1;
    qty = Math.floor(qty);
    byCategory.set(category, Math.min(MAX_QTY, (byCategory.get(category) || 0) + qty));
  }
  return Array.from(byCategory, ([category, qty]) => ({ category, qty }));
}

/** Load items for many requests in one round trip (no N+1 per row). */
async function loadItemsFor(requestIds) {
  const ids = (requestIds || []).filter(isUuid);
  if (!ids.length) return new Map();
  const { rows } = await query(
    `SELECT request_id, id, category, qty, created_at
       FROM hr_request_items
      WHERE request_id = ANY($1::uuid[])
      ORDER BY created_at ASC, category ASC`,
    [ids]
  );
  const byRequest = new Map(ids.map((id) => [id, []]));
  for (const r of rows) {
    const list = byRequest.get(r.request_id);
    if (list) list.push({ id: r.id, category: r.category, qty: r.qty, createdAt: r.created_at });
  }
  return byRequest;
}

async function loadItems(requestId) {
  return (await loadItemsFor([requestId])).get(requestId) || [];
}

function mapRequest(row, items) {
  const base = mapRow(row);
  return Object.assign({}, base, {
    eventDate: toDateString(row.event_date),
    items: items || [],
    itemCount: (items || []).length,
  });
}

// The id alone is useless to a reader, so every read carries the manager's
// name with it. LEFT JOIN: the row must survive a manager whose record was
// deleted (the FK nulls the column) or was never named at all.
const SELECT_REQUEST = `SELECT r.*,
  (SELECT json_agg(json_build_object('id',a.id,'name',a.approver_name,'status',a.status,
     'reviewerId',a.payload->>'reviewerId','decidedAt',a.decided_at) ORDER BY a.created_at,a.id)
   FROM approval_requests a WHERE a.hr_request_id=r.id) AS reviewers, m.full_name AS manager_name, co.name AS company_name
  FROM hr_requests r
  LEFT JOIN employees m ON m.id = r.manager_employee_id
  LEFT JOIN companies co ON co.id = r.company_id`;

async function getRequest(id) {
  if (!isUuid(id)) throw HttpError.notFound('HR request ' + id + ' not found');
  const { rows } = await query(SELECT_REQUEST + ' WHERE r.id = $1', [id]);
  if (!rows[0]) throw HttpError.notFound('HR request ' + id + ' not found');
  return mapRequest(rows[0], await loadItems(id));
}

async function listRequests(opts) {
  opts = opts || {};
  const where = [];
  const params = [];
  if (opts.status) { params.push(String(opts.status)); where.push('r.status = $' + params.length); }
  if (opts.type) { params.push(String(opts.type)); where.push('r.type = $' + params.length); }
  if (opts.createdBy) {
    if (!isUuid(opts.createdBy)) return [];
    params.push(opts.createdBy);
    where.push('r.created_by = $' + params.length);
  }
  params.push(Math.min(Math.max(Number(opts.limit) || 100, 1), 200));
  const offset = Number(opts.offset);
  params.push(Number.isSafeInteger(offset) && offset > 0 ? offset : 0);
  const order = opts.sort === 'eventDate' ? 'r.event_date ASC, r.created_at ASC' : 'r.created_at DESC';
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const { rows } = await query(
    `${SELECT_REQUEST} ${whereSql} ORDER BY ${order}, r.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const items = await loadItemsFor(rows.map((r) => r.id));
  return rows.map((row) => mapRequest(row, items.get(row.id) || []));
}

/**
 * Pending ticket counters. Pass a createdBy scope so a non-staff caller never
 * learns how much traffic the rest of the organisation generates.
 */
async function pendingCounts(scope) {
  const createdBy = scope && scope.createdBy;
  let rows;
  if (createdBy) {
    if (!isUuid(createdBy)) return { hrOnboardPending: 0, hrOffboardPending: 0 };
    ({ rows } = await query(
      "SELECT type, COUNT(*)::int AS n FROM hr_requests WHERE status = 'pending' AND created_by = $1 GROUP BY type",
      [createdBy]
    ));
  } else {
    ({ rows } = await query(
      "SELECT type, COUNT(*)::int AS n FROM hr_requests WHERE status = 'pending' GROUP BY type"
    ));
  }
  const by = Object.fromEntries(rows.map((r) => [r.type, r.n]));
  return { hrOnboardPending: by.onboard || 0, hrOffboardPending: by.offboard || 0 };
}

async function searchEmployeesForHr(q, limit, actorId = null) {
  const term = String(q || '').trim();
  if (term.length < 2) return [];
  const like = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
  const { rows } = await query(
    `SELECT id, full_name, email, department, title, status
       FROM employees
      WHERE status = 'Active'
        AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=lower(employees.email)
          AND u.status='Active' AND u.id<>$3))
        AND (full_name ILIKE $1 ESCAPE '\\' OR email ILIKE $1 ESCAPE '\\' OR COALESCE(department, '') ILIKE $1 ESCAPE '\\')
      ORDER BY full_name ASC
      LIMIT $2`,
    [like, Math.min(Math.max(Number(limit) || 20, 1), 50), actorId]
  );
  return rows.map((r) => ({
    id: r.id, fullName: r.full_name, email: r.email,
    department: r.department, title: r.title, status: r.status,
  }));
}

/** Best-effort IT notification; the outcome is recorded so nothing fails silently. */
async function notifyHrTeam(data) {
  const { rows } = await query(`SELECT id AS uid, role, email, permission_group_id AS "permissionGroupId"
    FROM users WHERE role IN ('Owner','Admin','Helpdesk') AND status='Active' AND id IS DISTINCT FROM $1`,
    [data.createdBy || null]);
  const { checkPermission } = require('./permissionService');
  const recipients = [];
  for (const user of rows) {
    if (!await checkPermission(user,'hr_request','read') || !await checkPermission(user,'hr_request','update')) continue;
    recipients.push(user.email);
    await require('./inappService').create({
      userId:user.uid, type:'hr_request', title:data.type === 'offboard' ? 'HR · Offboarding' : 'HR · Onboarding',
      body:[data.fullName,data.eventDate].filter(Boolean).join(' · '), link:'#/dashboard?hrRequest='+encodeURIComponent(data.id),
    }).catch(() => {});
  }
  return recipients;
}

function notifyHrCreator(data, actorId) {
  if (!data.createdBy || actorId === data.createdBy) return;
  require('./inappService').create({
    userId:data.createdBy, type:'hr_status', title:'HR · ' + data.status,
    body:data.fullName, link:'#/hr',
  }).catch(() => {});
}

async function notifyRequest(data) {
  try {
    const notificationService = require('./notificationService');
    if (!notificationService.sendHrRequestNotice) return;
    const team = await notifyHrTeam(data);
    const res = await notificationService.sendHrRequestNotice(data, team);
    if (res && (res.skipped || res.queued)) {
      await query('UPDATE hr_requests SET notify_error = $2 WHERE id = $1',
        [data.id, ((res.queued ? 'Will be retried automatically: ' : '') + String(res.reason || 'skipped')).slice(0, 500)]);
    } else {
      await query('UPDATE hr_requests SET notified_at = now(), notify_error = NULL WHERE id = $1', [data.id]);
    }
  } catch (err) {
    console.warn('[hr] request notice failed:', err.message);
    await query('UPDATE hr_requests SET notify_error = $2 WHERE id = $1',
      [data.id, String(err.message || 'error').slice(0, 500)]).catch(() => {});
  }
}

function audit(event) {
  return auditService.logEvent(event).catch(() => null);
}

/**
 * Resolve the manager HR named on an onboard ticket.
 *
 * Must be an Active employee: naming someone who has left would hand IT a
 * reporting line it cannot apply, and the ticket may sit for days before it is
 * acknowledged. Blank is allowed — HR does not always know yet.
 *
 * @returns {Promise<string|null>} the employee id, or null when none was named
 */
async function resolveManagerId(t, raw) {
  const id = String(raw == null ? '' : raw).trim();
  if (!id) return null;
  if (!isUuid(id)) throw HttpError.badRequest('Invalid managerEmployeeId');
  const { rows } = await t.query('SELECT id, status FROM employees WHERE id = $1', [id]);
  if (!rows[0]) throw HttpError.badRequest('The selected manager is not an employee');
  if (rows[0].status !== 'Active') throw HttpError.badRequest('The selected manager is not an active employee');
  return rows[0].id;
}

/**
 * Resolve the entity HR filed this hire under.
 *
 * Must be an ACTIVE company: a dissolved one cannot employ anybody, and the
 * ticket may sit for days before IT picks it up. Left blank — which is what a
 * single-company install always sends, since it shows no picker — it falls back
 * to the default company, so the field is never a silent null that leaves the
 * new employee belonging to nobody.
 *
 * @returns {Promise<string|null>} the company id, or null when none exists yet
 */
async function resolveCompanyId(t, raw) {
  const id = String(raw == null ? '' : raw).trim();
  if (id) {
    if (!isUuid(id)) throw HttpError.badRequest('Invalid companyId');
    const { rows } = await t.query('SELECT id, active FROM companies WHERE id = $1', [id]);
    if (!rows[0]) throw HttpError.badRequest('The selected company does not exist');
    if (rows[0].active === false) throw HttpError.badRequest('The selected company is not active');
    return rows[0].id;
  }
  const { rows } = await t.query(
    'SELECT id FROM companies WHERE is_default AND active ORDER BY created_at LIMIT 1'
  );
  if (rows[0]) return rows[0].id;
  const any = await t.query('SELECT id FROM companies WHERE active ORDER BY created_at LIMIT 1');
  return any.rows[0] ? any.rows[0].id : null;
}

/**
 * Open an onboard ticket. Store the private contact separately —
 * the employee record is created later, by IT, at acknowledge time.
 */
async function createOnboardRequest(body, user) {
  if (body?.approverEmployeeId) throw HttpError.forbidden('Only IT may request an extra offboarding approval');
  const fullName = String((body && body.fullName) || '').trim().slice(0, 200);
  const email = String(body?.email || '').trim() ? address(body.email) : '';
  const personalEmail = address(body?.personalEmail);
  if (personalEmail === email) throw HttpError.badRequest('Personal and work email must be different');
  const department = String((body && body.department) || '').trim().slice(0, 120);
  const title = String((body && body.title) || '').trim().slice(0, 120);
  const notes = String((body && body.notes) || '').trim().slice(0, 2000);
  const eventDate = parseDateOnly(body && (body.eventDate || body.startDate));
  const items = normalizeItems((body && (body.items || body.equipment)) || []);
  if (!fullName) throw HttpError.badRequest('fullName is required');
  // Email is optional at HR filing time — HR often does not know the new hire's
  // address yet. IT supplies it when acknowledging the request. When HR does
  // provide one, it still has to be a valid address.

  if (!eventDate) throw HttpError.badRequest('eventDate (YYYY-MM-DD) is required');
  if (!items.length) throw HttpError.badRequest('Select at least one equipment category');
  const a = actor(user);

  let requestId;
  try {
    requestId = await withTransaction(async (t) => {
      // A work mailbox often does not exist yet. Serialize concurrent filings
      // for the same contact even when the work-email index cannot help.
      await t.query('SELECT pg_advisory_xact_lock(hashtext($1))', [personalEmail]);
      const duplicate = await t.query(
        `SELECT 1 FROM hr_onboard_contacts c JOIN hr_requests r ON r.id=c.request_id
          WHERE c.personal_email=$1 AND r.status='pending' LIMIT 1`, [personalEmail]);
      if (duplicate.rowCount) throw HttpError.conflict('A pending onboarding already exists for this contact');
      // The email dedup / employee link only apply when HR gave us an email.
      let employeeId = null;
      if (email) {
        const pending = await t.query(
          "SELECT id FROM hr_requests WHERE type = 'onboard' AND status = 'pending' AND lower(email) = $1 LIMIT 1",
          [email]
        );
        if (pending.rows[0]) throw HttpError.conflict('A pending onboard request already exists for this email');

        // Read-only lookup: an existing record is linked for IT's context, never mutated.
        const existing = await t.query(
          'SELECT id, status FROM employees WHERE lower(email) = $1 LIMIT 1',
          [email]
        );
        employeeId = existing.rows[0] ? existing.rows[0].id : null;
      }

      const managerEmployeeId = await resolveManagerId(t, body && body.managerEmployeeId);
      const companyId = await resolveCompanyId(t, body && body.companyId);
      const { rows } = await t.query(
        `INSERT INTO hr_requests
           (type, status, employee_id, full_name, email, department, title, event_date, notes, created_by, created_by_name,
            manager_employee_id, company_id)
         VALUES ('onboard', 'pending', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id`,
        [employeeId, fullName, email, department, title, eventDate, notes, a.id, a.name, managerEmployeeId, companyId]
      );
      const id = rows[0].id;
      await t.query('INSERT INTO hr_onboard_contacts (request_id,personal_email) VALUES ($1,$2)', [id,personalEmail]);
      for (const it of items) {
        await t.query(
          'INSERT INTO hr_request_items (request_id, category, qty) VALUES ($1,$2,$3)',
          [id, it.category, it.qty]
        );
      }
      return id;
    });
  } catch (err) {
    // Only the ticket's own partial unique index means "duplicate request";
    // any other 23505 must surface as itself.
    if (err.code === '23505' && String(err.constraint || '').includes('hr_requests_pending_onboard_email')) {
      throw HttpError.conflict('A pending onboard request already exists for this email');
    }
    throw err;
  }

  const data = await getRequest(requestId);
  await audit({
    action: 'hr.request.create',
    source: 'hr',
    summary: 'HR onboard request for ' + fullName + (email ? ' (' + email + ')' : '') + ' on ' + eventDate,
    actorId: a.id,
    actorEmail: a.email,
    actorName: a.name,
    entityType: 'hr_request',
    entityId: requestId,
    entityLabel: fullName,
    meta: { type: 'onboard', eventDate, itemCount: items.length, employeeId: data.employeeId || null },
  });
  // Best-effort IT notification runs in the background: a slow or unreachable
  // SMTP server must not hold up the requester's submit. The outcome is still
  // recorded on the row (notified_at / notify_error).
  notifyRequest(data);
  return getRequest(requestId);
}

/** Open an offboard ticket. Employee status is NOT changed — this is a request. */
async function createOffboardRequest(body, user) {
  if (body?.approverEmployeeId) throw HttpError.forbidden('Only IT may request an extra offboarding approval');
  const employeeId = body && body.employeeId;
  const notes = String((body && body.notes) || '').trim().slice(0, 2000);
  const eventDate = parseDateOnly(body && (body.eventDate || body.endDate));
  if (!isUuid(employeeId)) throw HttpError.badRequest('employeeId is required');
  if (!eventDate) throw HttpError.badRequest('eventDate (YYYY-MM-DD) is required');
  const a = actor(user);

  let requestId;
  try {
    requestId = await withTransaction(async (t) => {
      const emps = await t.query('SELECT * FROM employees WHERE id = $1 FOR UPDATE', [employeeId]);
      if (!emps.rows[0]) throw HttpError.notFound('Employee not found');
      const emp = emps.rows[0];
      if (emp.status !== 'Active') throw HttpError.conflict(emp.full_name + ' is not Active');
      const pending = await t.query(
        "SELECT id FROM hr_requests WHERE type = 'offboard' AND status IN ('pending','acknowledged') AND fulfilled_at IS NULL AND employee_id = $1 LIMIT 1",
        [employeeId]
      );
      if (pending.rows[0]) throw HttpError.conflict('A pending offboard request already exists for this employee');
      const { rows } = await t.query(
        `INSERT INTO hr_requests
           (type, status, employee_id, full_name, email, department, title, event_date, notes, created_by, created_by_name)
         VALUES ('offboard', 'pending', $1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [emp.id, emp.full_name || '', emp.email || '', emp.department || '', emp.title || '',
          eventDate, notes, a.id, a.name]
      );
      const id = rows[0].id;
      if(body.closeAt) {
        const when = new Date(body.closeAt);
        if(!Number.isFinite(when.getTime()) || String(body.closeAt).slice(0,10)!==eventDate ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(body.closeAt))
          throw HttpError.badRequest('Invalid exit time');
        await t.query('UPDATE hr_requests SET close_at=$2 WHERE id=$1',[id,when]);
      }
      await require('./hrApproval').attach(t,id);
      if (body.orgProposal) {
        const handover = require('./orgHandover');
        const proposal = await handover.build(t,employeeId,body.orgProposal,body.closeAt,true);
        await t.query('UPDATE hr_requests SET org_proposal=$2 WHERE id=$1',[id,proposal]);
        await handover.audit(t,{id},a.id,'employee.handover.proposed',proposal);
      }
      return id;
    });
  } catch (err) {
    if (err.code === '23505' && String(err.constraint || '').includes('hr_requests_pending_offboard_emp')) {
      throw HttpError.conflict('A pending offboard request already exists for this employee');
    }
    throw err;
  }

  const data = await getRequest(requestId);
  await audit({
    action: 'hr.request.create',
    source: 'hr',
    summary: 'HR offboard request for ' + (data.fullName || employeeId) + ' effective ' + eventDate,
    actorId: a.id,
    actorEmail: a.email,
    actorName: a.name,
    entityType: 'hr_request',
    entityId: requestId,
    entityLabel: data.fullName || '',
    meta: { type: 'offboard', eventDate, employeeId },
  });
  // Best-effort IT notification runs in the background: a slow or unreachable
  // SMTP server must not hold up the requester's submit. The outcome is still
  // recorded on the row (notified_at / notify_error).
  notifyRequest(data);
  return getRequest(requestId);
}

/** Atomically claim a pending ticket. Returns the claimed row or throws. */
async function claimPending(t, id, a) {
  const { rows } = await t.query(
    `UPDATE hr_requests
        SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = $2
      WHERE id = $1 AND status = 'pending'
      RETURNING *`,
    [id, a.id]
  );
  if (rows[0]) return rows[0];
  const cur = await t.query('SELECT id, status FROM hr_requests WHERE id = $1', [id]);
  if (!cur.rows[0]) throw HttpError.notFound('HR request ' + id + ' not found');
  throw HttpError.conflict('Request is already ' + cur.rows[0].status);
}

/**
 * IT acknowledges a ticket.
 *
 * onboard  → provisions through onboardingService.scheduleOnboardingTx, which owns
 *            employee creation and refuses to resurrect an Inactive record.
 * offboard → marks the ticket handled and points IT at the offboard checklist;
 *            no employee status changes here.
 */
async function acknowledgeRequest(id, user, body) {
  if (!isUuid(id)) throw HttpError.notFound('HR request ' + id + ' not found');
  const a = actor(user);
  const onboardingService = require('./onboardingService');
  const { claimed, plan } = await withTransaction(async (t) => {
    const claimed = await claimPending(t, id, a);
    const gates = require('./hrApproval');
    const target = claimed.type==='offboard' ? await gates.targetInfo(t,claimed.employee_id) : null;
    await gates.check(t,claimed,target);
    if (target && target.account_id===a.id) throw HttpError.forbidden('Cannot approve your own exit');
    if (claimed.type !== 'onboard') {
      const active = await t.query("SELECT id FROM employees WHERE id = $1 AND status = 'Active' FOR UPDATE", [claimed.employee_id]);
      if (!active.rowCount) throw HttpError.conflict('This employee is no longer active');
      return { claimed, plan: null };
    }

    // HR may have filed the request without an email; IT supplies it here.
    // Prefer the email already on the request, otherwise take it from IT.
    let email = String(claimed.email || '').trim().toLowerCase();
    if (!email) {
      const supplied = String((body && body.email) || '').trim().toLowerCase().slice(0, 200);
      if (!supplied || !EMAIL_RE.test(supplied)) {
        throw HttpError.badRequest('A valid email is required to acknowledge this onboarding request');
      }
      email = address(body.email);
      const contact = await t.query('SELECT 1 FROM hr_onboard_contacts WHERE request_id = $1 AND personal_email = $2', [id,email]);
      if (contact.rowCount) throw HttpError.badRequest('Personal and work email must be different');
      // Persist it so the request record is complete for audit/history.
      await t.query('UPDATE hr_requests SET email = $2 WHERE id = $1', [id, email]);
    }
    const existing = await t.query(
      'SELECT id, status, full_name FROM employees WHERE lower(email) = $1 LIMIT 1',
      [email]
    );
    const emp = existing.rows[0];
    if (emp && emp.status !== 'Active') {
      throw HttpError.conflict(
        emp.full_name + ' already exists as an inactive employee. Reactivate the record in Employees '
        + 'first, then acknowledge this request — HR tickets never re-activate people.'
      );
    }
    // createOnboarding wants a YYYY-MM-DD string; claimed.event_date is a pg Date.
    const startDate = toDateString(claimed.event_date);
    const plan = await onboardingService.scheduleOnboardingTx(t,
      emp
        ? {
          employeeId: emp.id, startDate,
          managerEmployeeId: claimed.manager_employee_id || null,
          companyId: claimed.company_id || null,
        }
        : {
          fullName: claimed.full_name,
          email: email,
          department: claimed.department || null,
          title: claimed.title || null,
          managerEmployeeId: claimed.manager_employee_id || null,
          companyId: claimed.company_id || null,
          startDate,
        },
      user
    );
    await t.query('UPDATE hr_requests SET onboarding_id = $2, employee_id = $3 WHERE id = $1', [id, plan.id, plan.employee_id]);
    if (!emp) {
      await t.query('UPDATE hr_onboard_contacts SET new_employee_id = $2 WHERE request_id = $1', [id, plan.employee_id]);
    } // Existing employees can receive welcome mail but never a portal invite.
    return { claimed, plan };
  });

  const onboardingId = plan?.id || null;
  if (plan) await onboardingService.scheduledDetails(plan, user);
  const data = await getRequest(id);
  notifyHrCreator(data, a.id);
  await audit({
    action: 'hr.request.acknowledge',
    source: 'hr',
    summary: 'Acknowledged HR ' + claimed.type + ' request for ' + (claimed.full_name || id),
    actorId: a.id,
    actorEmail: a.email,
    actorName: a.name,
    entityType: 'hr_request',
    entityId: id,
    entityLabel: claimed.full_name || '',
    meta: { type: claimed.type, onboardingId, employeeId: data.employeeId || null },
  });
  return data;
}

/** Cancel a pending ticket. The requester may cancel their own; IT may cancel any. */
async function cancelRequest(id, user, reason) {
  if (!isUuid(id)) throw HttpError.notFound('HR request ' + id + ' not found');
  const a = actor(user);
  const current = await getRequest(id);
  assertCanSeeRequest(current, user);

  const { rows } = await withTransaction(async t => {
    const result = await t.query(
      `UPDATE hr_requests
          SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancel_reason = $3
        WHERE id = $1 AND status = 'pending'
        RETURNING *`,
      [id, a.id, String(reason || '').trim().slice(0, 500)]
    );
    if (!result.rows[0]) throw HttpError.conflict('Request is already ' + current.status);
    await require('./hrApproval').cancel(t,id);
    await t.query('DELETE FROM hr_onboard_contacts WHERE request_id = $1', [id]);
    return result;
  });

  const data = mapRequest(rows[0], await loadItems(id));
  notifyHrCreator(data, a.id);
  await audit({
    action: 'hr.request.cancel',
    source: 'hr',
    summary: 'Cancelled HR ' + data.type + ' request for ' + (data.fullName || id),
    actorId: a.id,
    actorEmail: a.email,
    actorName: a.name,
    entityType: 'hr_request',
    entityId: id,
    entityLabel: data.fullName || '',
    meta: { type: data.type, reason: data.cancelReason || '' },
  });
  return data;
}

/**
 * Row scope for list/count queries. Staff see everything; anyone else sees only
 * what they filed. Fail closed: an identity without a user id sees nothing.
 */
function listScopeForUser(user) {
  const a = actor(user);
  if (STAFF_SEE_ALL.has(a.role)) return {};
  if (!a.id) return { createdBy: '00000000-0000-0000-0000-000000000000' };
  return { createdBy: a.id };
}

/** Throw unless this user is allowed to see this particular request. */
function assertCanSeeRequest(request, user) {
  const scope = listScopeForUser(user);
  if (!scope.createdBy) return;
  if (String(request.createdBy || '') !== String(scope.createdBy)) {
    throw HttpError.forbidden('Not allowed to view this request');
  }
}

async function requestExitApproval(id, employeeId, user) {
  const a = actor(user);
  if (!isStaff(user) || !a.id) throw HttpError.forbidden('IT access required');
  if (!isUuid(id) || !isUuid(employeeId)) throw HttpError.badRequest('Select an approver');
  await withTransaction(t => require('./hrApproval').attach(t,id,employeeId,a.id));
  return getRequest(id);
}

async function suggestedReviewer(request,user) {
  if (!isStaff(user) || request.type!=='offboard' || request.status!=='pending') return null;
  const manager = await require('./orgService').resolveApprover(request.employeeId);
  if (!manager) return null;
  const person = await require('./hrApproval').approver({query},manager.id);
  if (!person || [actor(user).id,request.createdBy].includes(person.uid)
    || request.reviewers?.some(a=>a.reviewerId===person.uid)) return null;
  return manager;
}

module.exports = {
  suggestedReviewer,
  previewHandover: require('./orgHandover').preview,
  requestExitApproval,
  EQUIPMENT_CATEGORIES,
  normalizeItems,
  parseDateOnly,
  resolveManagerId,
  resolveCompanyId,
  toDateString,
  listRequests,
  getRequest,
  pendingCounts,
  createOnboardRequest,
  createOffboardRequest,
  acknowledgeRequest,
  cancelRequest,
  searchEmployeesForHr,
  listScopeForUser,
  assertCanSeeRequest,
  isStaff,
};
