/**
 * Generic approval workflow — SHIPS PASSIVE.
 *
 * Gated by app_settings.approvals.enabled (default false). While disabled,
 * createRequest() always returns { required: false } so every caller proceeds
 * exactly as before — no behaviour change until an admin flips the switch.
 *
 * Per-action depth is configured in app_settings.approvals.policy, e.g.
 *   { asset_sale: ['manager', 'department'], license_assign: ['manager'] }
 * Levels are resolved through orgService.resolveApprover(). If no approver can be
 * resolved (org chart not filled in), the request is NOT created and the action
 * proceeds for non-ticket operations. A ticket step goes to the Owner instead, and
 * waits for assignment only when no Owner can take it.
 */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const orgService = require('./orgService');
const settingsService = require('./settingsService');

const DEFAULT_POLICY = {
  asset_sale: ['manager', 'department'],
  asset_scrap: ['manager', 'department'],
  license_assign: ['manager'],
};

const TYPE_LABELS = {
  asset_sale: 'Asset sale',
  asset_scrap: 'Asset scrap',
  license_assign: 'Software / license assignment',
  ticket_request: 'Service request',
  purchase_request: 'Purchase request',
};

/** Read the (normalized) approval config from settings. */
async function getConfig() {
  const s = await settingsService.getSettings();
  const raw = s.approvals || {};
  const clampDays = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(Number(v), 90) : 0);
  return {
    enabled: !!raw.enabled,
    policy: (raw.policy && typeof raw.policy === 'object') ? raw.policy : DEFAULT_POLICY,
    // Days a request may sit pending before the approver is re-notified. 0 = off.
    reminderDays: clampDays(raw.reminderDays),
    // Days a request may sit pending before its step escalates up to the
    // approver's manager. 0 = off.
    escalateDays: clampDays(raw.escalateDays),
  };
}

async function isEnabled() {
  return (await getConfig()).enabled;
}

function levelsFor(config, type) {
  const lv = config.policy[type];
  return Array.isArray(lv) && lv.length ? lv : null;
}

/* --------------------------- steps (seq + parallel) --------------------------- */
// A `levels` element is either a level string ('manager' or 'emp:<uuid>') →
// single-approver step, or an object { levels:[...], mode:'any'|'all' } → parallel.
function normalizeStep(element) {
  if (element && typeof element === 'object' && Array.isArray(element.levels)) {
    return { orgLevels: element.levels.map(String), mode: element.mode === 'all' ? 'all' : 'any' };
  }
  return { orgLevels: [String(element)], mode: 'any' };
}

/**
 * If `approver` has an active out-of-office delegate (set, active employee, and
 * not past approval_delegate_until), return the delegate instead — a single hop,
 * and never the requester (that would allow self-approval). Otherwise unchanged.
 */
async function applyDelegate(approver, requesterEmployeeId) {
  if (!approver || !approver.id) return approver;
  const { rows } = await query(
    `SELECT d.id, d.full_name FROM employees e
       JOIN employees d ON d.id = e.approval_delegate_id
      WHERE e.id = $1 AND d.status = 'Active'
        AND (e.approval_delegate_until IS NULL OR e.approval_delegate_until >= CURRENT_DATE)`,
    [approver.id]
  );
  const del = rows[0];
  if (del && del.id !== approver.id && del.id !== requesterEmployeeId) {
    return { id: del.id, fullName: del.full_name };
  }
  return approver;
}

/**
 * Resolve a single level token to one approver (delegate-substituted).
 *  - 'emp:<uuid>' → that specific active employee (fixed approver, e.g. finance).
 *  - any other string → walked through the org chart by orgService.resolveApprover.
 * A fixed approver that resolves to the requester is dropped (no self-approval).
 */
async function resolveLevel(requesterEmployeeId, lvl) {
  const s = String(lvl);
  let base = null;
  if (s.startsWith('emp:')) {
    const id = s.slice(4);
    if (!isUuid(id) || id === requesterEmployeeId) return null;
    const r = await query("SELECT id, full_name FROM employees WHERE id = $1 AND status = 'Active'", [id]);
    base = r.rows[0] ? { id: r.rows[0].id, fullName: r.rows[0].full_name } : null;
  } else {
    base = await orgService.resolveApprover(requesterEmployeeId, s);
  }
  // Never let the requester approve their own request, whatever the org shape
  // produced (e.g. a 'manager2' skip-level that loops back through a reporting
  // cycle). resolveApprover guards the direct hop; this guards the resolved end.
  if (base && base.id === requesterEmployeeId) return null;
  return applyDelegate(base, requesterEmployeeId);
}

// Staff roles that make up the "IT team" for a role:it approval step. Any of
// them (matched to an employee by email) may pick up and approve the step.
const IT_TEAM_ROLES = ['Owner', 'Admin', 'Helpdesk'];

/** Expand a role:<token> level to every eligible employee approver (deduped). */
async function resolveRoleApprovers(token, requesterEmployeeId) {
  const roles = token === 'it' ? IT_TEAM_ROLES : [token];
  const { rows } = await query(
    `SELECT DISTINCT e.id, e.full_name FROM employees e
       JOIN users u ON lower(u.email) = lower(e.email)
      WHERE e.status = 'Active' AND u.role = ANY($1) AND u.status='Active' AND e.id <> $2
      ORDER BY e.full_name`,
    [roles, requesterEmployeeId]
  );
  return rows.map((r) => ({ id: r.id, fullName: r.full_name }));
}

/** Resolve a single level token to zero-or-more approvers. Role tokens fan out
 *  to a team; org/fixed tokens yield one (delegate-substituted). */
async function resolveLevelMulti(requesterEmployeeId, lvl) {
  const s = String(lvl);
  if (s.startsWith('role:')) return resolveRoleApprovers(s.slice(5), requesterEmployeeId);
  const a = await resolveLevel(requesterEmployeeId, lvl);
  return a ? [a] : [];
}

/** Active accounts of a role, longest-standing first. One whose employee record is inactive has left. */
async function activeAccounts(role) {
  const { rows } = await query(
    `SELECT u.username, u.email, u.permission_group_id, e.id, e.full_name FROM users u
       LEFT JOIN employees e ON lower(e.email) = lower(u.email)
      WHERE u.role = $1 AND u.status = 'Active' AND (e.id IS NULL OR e.status = 'Active') ORDER BY u.created_at, u.id`, [role]);
  return rows;
}

/** The only active Owner's employee id, or null when there are more (or it has no record yet). */
async function soleOwnerId() {
  const owners = await activeAccounts('Owner');
  return owners.length === 1 ? owners[0].id : null;
}

/** Admins who may work on every ticket: a permission group can take that away or narrow it. */
async function ticketAdmins() {
  const { checkPermission } = require('./permissionService');
  const out = [];
  for (const a of await activeAccounts('Admin')) {
    const user = { role: 'Admin', permissionGroupId: a.permission_group_id };
    if (await checkPermission(user, 'ticket', 'read') && await checkPermission(user, 'ticket', 'update')) out.push(a);
  }
  return out;
}

/**
 * Whom a ticket step asks when it has nobody else: the longest-standing active
 * Owner who is not the requester, or an Admin for the only Owner's own request.
 * Approvals are addressed to employees, and an account made at first start has no
 * employee record yet, so it is added here. `preview` only names them.
 */
async function ownerApprover(requesterEmployeeId, preview) {
  const owners = await activeAccounts('Owner');
  const owner = owners.find((r) => r.id !== requesterEmployeeId);
  // An Admin signs in person: their stand-in may be anybody.
  const asked = owner || (owners.length ? (await ticketAdmins())[0] : null);
  if (!asked) return null;
  if (asked.id) {
    const found = { id: asked.id, fullName: asked.full_name };
    return owner ? applyDelegate(found, requesterEmployeeId) : found;
  }
  if (preview) return { id: null, fullName: asked.username };
  const made = await require('./employeeService').ensureEmployeeForEmail({ fullName: asked.username, email: asked.email, title: owner ? 'Owner' : 'Admin' });
  return made && { id: made.id, fullName: made.fullName };
}

/** Why a waiting ticket has nobody to ask, for the screens; null when the next sweep will find someone. */
async function waitReason(requesterEmployeeId) {
  if (!requesterEmployeeId || await soleOwnerId() !== requesterEmployeeId) return null;
  return (await ticketAdmins()).length ? null : 'no_admin';
}

/** Resolve a step's levels to distinct approvers (order preserved, deduped).
 *  A step that includes a role token is inherently multi-approver / mode 'any'.
 *  `ownerFallback` (tickets): true, or 'preview' to look without side effects. */
async function resolveStepApprovers(requesterEmployeeId, element, strict = false, ownerFallback = false) {
  const step = normalizeStep(element);
  const out = [];
  const seen = new Set();
  let hasRole = false;
  for (const lvl of step.orgLevels) {
    if (String(lvl).startsWith('role:')) hasRole = true;
    const list = await resolveLevelMulti(requesterEmployeeId, lvl);
    // Everyone must sign: the Owner takes the empty place, the others keep theirs.
    if (!list.length && ownerFallback && step.mode === 'all') {
      const owner = await ownerApprover(requesterEmployeeId, ownerFallback === 'preview');
      if (owner) list.push(owner);
    }
    if (strict && !list.length && step.mode === 'all') return { approvers: [], mode: 'all' };
    for (const a of list) if (a && !seen.has(a.id)) { seen.add(a.id); out.push(a); }
  }
  if (!out.length && ownerFallback) {
    const owner = await ownerApprover(requesterEmployeeId, ownerFallback === 'preview');
    if (owner) out.push(owner);
  }
  // Any member of a team step can approve on the team's behalf.
  return { approvers: out, mode: hasRole ? 'any' : step.mode };
}

/**
 * The step that follows the current one, or null when the chain ends there.
 *
 * An unresolvable step (e.g. 'department' with no department manager on file) is
 * SKIPPED, not treated as the end of the chain — otherwise a later, possibly
 * mandatory step (a fixed finance approver) would be silently bypassed and the
 * action auto-approved. Ticket requests keep such a step and ask the Owner, or
 * wait on it (no approvers) without one; purchases refuse the decision.
 */
async function planNextStep(req) {
  const levels = Array.isArray(req.levels) ? req.levels : [];
  const ticket = req.type === 'ticket_request';
  for (let index = req.currentLevel + 1; index < levels.length; index += 1) {
    const { approvers, mode } = await resolveStepApprovers(req.requesterEmployeeId, levels[index], ticket, ticket);
    if (approvers.length || ticket) return { index, approvers, mode };
    if (req.type === 'purchase_request' && req.payload?.snapshot) throw HttpError.conflict('Required approver unavailable');
  }
  return null;
}

/** Preview who a chain would route to for one requester (no side effects). */
async function previewChain(requesterEmployeeId, levels, { ownerFallback = false } = {}) {
  if (!isUuid(requesterEmployeeId) || !Array.isArray(levels)) return [];
  const out = [];
  for (const el of levels) {
    const { approvers, mode } = await resolveStepApprovers(requesterEmployeeId, el, false, ownerFallback && 'preview');
    out.push({ approvers: approvers.map((a) => a.fullName), mode });
  }
  return out;
}

/**
 * Open an approval request for an action, if policy requires one.
 * @returns {Promise<{required:false} | {required:true, request:object}>}
 */
async function createRequest({ type, requesterEmployeeId, requesterName, payload = {}, resourceRef = null, summary = null, levels: explicitLevels = null, hold = false, prepare = false, optionalSale = false }) {
  const config = await getConfig();
  if (!config.enabled && !(optionalSale && type==='asset_sale')) return { required: false };
  const levels = (Array.isArray(explicitLevels) && explicitLevels.length) ? explicitLevels : levelsFor(config, type);
  if (!levels) return { required: false };
  if (!isUuid(requesterEmployeeId)) return { required: false }; // no requester → cannot route

  // A held ticket keeps every required step. Other workflows seek the first available step.
  let firstIndex = -1; let firstStep = null;
  for (let i = 0; i < levels.length; i += 1) {
    const step = await resolveStepApprovers(requesterEmployeeId, levels[i], hold, hold);
    if (hold || step.approvers.length) { firstIndex = i; firstStep = step; break; }
  }
  if (firstIndex < 0 || !firstStep) return { required: false };
  // Avoid opening an approval that cannot be fulfilled. The assignment
  // service checks again under lock when the final approver accepts.
  if (type === 'license_assign') {
    if (!isUuid(payload.licenseId)) throw HttpError.badRequest('Invalid license id');
    const { rows: [license] } = await query(
      `SELECT l.status, l.expiration_date, l.software_name, e.full_name
         FROM licenses l LEFT JOIN employees e ON e.id=$2 WHERE l.id=$1`, [payload.licenseId, requesterEmployeeId]
    );
    if (!license) throw HttpError.notFound('License not found');
    require('./licenseService').assertActiveLicense(license);
    requesterName ||= license.full_name;
    summary ||= license.software_name;
  }
  const single = firstStep.approvers.length === 1 ? firstStep.approvers[0] : null;
  const stepState = single || !firstStep.approvers.length ? null : JSON.stringify(firstStep.approvers.map((a) => ({ employeeId: a.id, name: a.fullName, status: 'pending' })));

  const insert = async (run) => {
    const { rows } = await run(
    `INSERT INTO approval_requests
       (type, requester_employee_id, requester_name, approver_employee_id, approver_name,
        levels, current_level, payload, resource_ref, summary, step_state, step_mode)
     VALUES ($1,$2,$3,$4,$5,$6,$12,$7,$8,$9,$10::jsonb,$11)
     RETURNING *`,
    [type, requesterEmployeeId, requesterName || null, single ? single.id : null, single ? single.fullName : null,
      JSON.stringify(levels), JSON.stringify(payload), resourceRef,
      summary || TYPE_LABELS[type] || type, stepState, single ? null : firstStep.mode, firstIndex]
  );
    return mapRow(rows[0]);
  };
  if (prepare) return { required: true, insert };
  const request = await insert(query);
  notify(request).catch(() => {});
  return { required: true, request };
}

async function getRequest(id) {
  if (!isUuid(id)) throw HttpError.notFound('Approval request not found');
  const { rows } = await query('SELECT * FROM approval_requests WHERE id = $1', [id]);
  if (!rows[0]) throw HttpError.notFound('Approval request not found');
  return mapRow(rows[0]);
}

// True when `deciderEmployeeId` is a pending approver on the request's current step.
function isPendingApprover(req, deciderEmployeeId) {
  if (!deciderEmployeeId) return false;
  const parallel = Array.isArray(req.stepState) && req.stepState.length > 0;
  return parallel
    ? req.stepState.some((e) => e.employeeId === deciderEmployeeId && e.status === 'pending')
    : (deciderEmployeeId === req.approverEmployeeId);
}

/**
 * The ticket worklog + attachments behind an approval request, for the current
 * approver — INCLUDING staff-internal notes/files (e.g. IT's price research), so
 * approvers can see them while the requester (who is not an approver) cannot.
 * Only a pending approver of this request may read it.
 */
async function approverContext(requestId, deciderEmployeeId) {
  const req = await getRequest(requestId);
  if (!isPendingApprover(req, deciderEmployeeId)) throw HttpError.forbidden('You are not an approver for this request');
  const ticketId = req.payload && req.payload.ticketId;
  if (!ticketId || !isUuid(ticketId)) return { ticketId: null, comments: [], documents: [] };
  const tk = (await query('SELECT number, subject, description FROM tickets WHERE id = $1', [ticketId])).rows[0] || {};
  // Approvers see public + approver-only notes/files, but NOT staff-only (IT team) ones.
  const comments = (await query(
    `SELECT id, author_name AS "authorName", body, internal, created_at AS "createdAt"
       FROM ticket_comments WHERE ticket_id = $1 AND staff_only = false ORDER BY created_at ASC`, [ticketId])).rows;
  const docs = (await query(
    `SELECT id, comment_id AS "commentId", filename, mime, byte_size AS "byteSize", internal
       FROM ticket_documents WHERE ticket_id = $1 AND staff_only = false ORDER BY created_at ASC`, [ticketId])).rows;
  const byComment = {};
  docs.forEach((d) => { if (d.commentId) (byComment[d.commentId] = byComment[d.commentId] || []).push(d); });
  comments.forEach((c) => { c.documents = byComment[c.id] || []; });
  return { ticketId, number: tk.number, subject: tk.subject, description: tk.description,
    comments, documents: docs.filter((d) => !d.commentId) };
}

// Does this doc belong to the ticket behind a request the approver may see?
async function approverDoc(requestId, deciderEmployeeId, docId) {
  const req = await getRequest(requestId);
  if (!isPendingApprover(req, deciderEmployeeId)) throw HttpError.forbidden('You are not an approver for this request');
  const ticketId = req.payload && req.payload.ticketId;
  return ticketId || null;
}

async function listPending(approverEmployeeId) {
  if (!isUuid(approverEmployeeId)) return [];
  const { rows } = await query(
    `SELECT * FROM approval_requests
     WHERE status = 'pending' AND (
       approver_employee_id = $1::uuid
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(step_state, '[]'::jsonb)) e
                  WHERE e->>'employeeId' = $1::text AND e->>'status' = 'pending')
     )
     ORDER BY created_at DESC`, [approverEmployeeId]
  );
  const pending = mapRows(rows);
  const hr = pending.filter(a => a.type === 'hr_request' && a.hrRequestId);
  if (hr.length) {
    const { rows: exits } = await query(`SELECT h.id, h.notes,
      ARRAY(SELECT a.asset_tag FROM assets a WHERE a.current_employee_id=h.employee_id ORDER BY a.asset_tag) AS assets
      FROM hr_requests h WHERE h.id=ANY($1::uuid[])`, [hr.map(a => a.hrRequestId)]);
    for (const a of hr) a.exit = exits.find(e => e.id === a.hrRequestId);
  }
  return pending;
}

async function listMine(requesterEmployeeId, { limit = 50 } = {}) {
  if (!isUuid(requesterEmployeeId)) return [];
  const { rows } = await query(
    `SELECT * FROM approval_requests
     WHERE requester_employee_id = $1
     ORDER BY created_at DESC LIMIT $2`, [requesterEmployeeId, Math.min(Number(limit) || 50, 500)]
  );
  return mapRows(rows);
}

/** Admin view: every pending request regardless of approver. */
async function listAllPending() {
  const { rows } = await query(
    `SELECT * FROM approval_requests WHERE status = 'pending' ORDER BY created_at DESC`
  );
  return mapRows(rows);
}

/** One audit-trail entry, ready to be concatenated to approval_requests.history. */
const historyRow = (entry) => JSON.stringify([{ at: new Date().toISOString(), ...entry }]);

// True while a final approval is being carried out. A stamp older than this was
// left by a process that died half-way; the request may then be decided again.
const DECIDING = "COALESCE(deciding_at > now() - interval '5 minutes', false)";

const STEP_CHANGED = 'This request has changed in the meantime. Reload it and check the current step.';

/** A ticket's requester may withdraw it but not sign for it, whoever they are. */
const isOwnTicketRequest = (req, employeeId) => req.type === 'ticket_request' && !!employeeId && req.requesterEmployeeId === employeeId;

/**
 * Decide a pending request. On the final approval level the underlying action is
 * replayed via dispatch(). Multi-level policies advance to the next approver.
 * Every individual approve/reject is appended to history for the audit trail.
 *
 * The decision counts for the step the caller was authorised on: it is written
 * under a row lock and refused with 409 if that step is no longer the current one
 * (a double submit, a colleague who was faster, an escalation).
 */
async function decide(id, { decision, quoteIndex, deciderUserId, note = '', deciderName = '', deciderEmployeeId = null, isAdmin = false }) {
  if(!['approved','rejected'].includes(decision))throw HttpError.badRequest('Invalid decision');
  if(decision==='rejected'&&(typeof note!=='string'||!note.trim()))throw HttpError.badRequest('A rejection reason is required');
  const req = await getRequest(id);
  if (req.status !== 'pending') throw HttpError.badRequest('This request has already been decided');
  const purchase = req.type === 'purchase_request' && req.payload?.snapshot;
  if (purchase) isAdmin = false;
  if(req.type==='asset_sale'){
    if(!['approved','rejected'].includes(decision))throw HttpError.badRequest('Invalid decision');
    if(deciderUserId&&req.payload?.itUser?.uid===deciderUserId)throw HttpError.forbidden('Cannot approve your own sale');
    isAdmin=false;
  }
  if (req.hrRequestId) return require('./hrApproval').decide(req,deciderUserId,decision,note);
  // Being Owner or Admin decides for others, never for oneself.
  if (isOwnTicketRequest(req, deciderEmployeeId)) {
    throw HttpError.forbidden('You cannot decide on your own request', { code: 'approval_own_request' });
  }
  // The only Owner's own request is decided by whoever was asked, not by any Admin.
  if (req.type === 'ticket_request' && isAdmin && await soleOwnerId() === req.requesterEmployeeId) isAdmin = false;
  if (req.type === 'ticket_request' && !req.approverEmployeeId && !req.stepState?.length) {
    throw HttpError.badRequest('Assign an approver before deciding this ticket');
  }
  // The current step is either single (approver_employee_id) or parallel (step_state).
  const parallel = Array.isArray(req.stepState) && req.stepState.length > 0;
  const myEntry = parallel ? req.stepState.find((e) => e.employeeId === deciderEmployeeId && e.status === 'pending') : null;
  if (!isAdmin) {
    const authorized = parallel ? !!myEntry : (deciderEmployeeId && deciderEmployeeId === req.approverEmployeeId);
    if (!authorized) throw HttpError.forbidden('You are not the approver for this request');
  }

  let choice;
  if (purchase && decision === 'approved') {
    const { rows:[draft] } = await query(`SELECT item,quantity,department,quotes,selected FROM purchase_drafts
      WHERE approval_id=$1 AND cancelled_at IS NULL`, [id]);
    const old = draft?.quotes[draft.selected];
    const changed = () => HttpError.conflict('Purchase changed. Withdraw and resubmit for approval.');
    if (!draft || draft.item !== purchase.item || draft.quantity !== purchase.quantity ||
        (req.payload.offers && JSON.stringify(draft.quotes) !== JSON.stringify(req.payload.offers)) ||
        (purchase.vendor && (!old || purchase.vendor !== old.vendor || purchase.total !== old.total || purchase.currency !== old.currency))) throw changed();
    if (req.currentLevel === 0 && draft.quotes.length > 1) {
      if (!Number.isInteger(quoteIndex) || !draft.quotes[quoteIndex]) throw HttpError.badRequest('Invalid purchase details');
      const q = draft.quotes[quoteIndex];
      req.levels = await require('./procurementService').approvalLevels(query, q, draft.department);
      req.payload = { ...req.payload, offers:draft.quotes, selected:quoteIndex, amount:q.total,
        snapshot:{ item:draft.item, quantity:draft.quantity, ...q } };
      req.summary = `${draft.quantity} × ${draft.item} · ${q.vendor} · ${q.total} ${q.currency}`;
      choice = { draft, q };
    } else if (!old || quoteIndex != null) throw changed();
  }

  // The slot this decision fills; an admin without one fills the first pending.
  const slot = parallel ? (myEntry || req.stepState.find((e) => e.status === 'pending')) : null;
  const trimmedNote = String(note || '').slice(0, 1000);
  const entry = historyRow({
    level: req.currentLevel, decision, ...(choice ? { quoteIndex, vendor:choice.q.vendor } : {}), deciderName: deciderName || null, deciderEmployeeId: deciderEmployeeId || null,
    approverName: (slot ? slot.name : req.approverName) || null, note: trimmedNote || null,
  });
  // Resolved before the lock: it reads the org chart on other connections.
  const next = decision === 'approved' ? await planNextStep(req) : null;

  const { result, claim } = await withTransaction(async (t) => {
    const { rows: [row] } = await t.query(
      `SELECT *, ${DECIDING} AS deciding FROM approval_requests WHERE id=$1 FOR UPDATE`, [id]);
    const cur = mapRow(row);
    const sameStep = cur && cur.status === 'pending' && !cur.deciding && cur.currentLevel === req.currentLevel
      && (slot
        ? (cur.stepState || []).some((e) => e.employeeId === slot.employeeId && e.status === 'pending')
        : !cur.stepState?.length && cur.approverEmployeeId === req.approverEmployeeId);
    if (!sameStep) throw HttpError.conflict(STEP_CHANGED);
    if (choice) {
      const { draft, q } = choice;
      const levels = await require('./procurementService').approvalLevels(t.query.bind(t), q, draft.department);
      if (levels.join() !== req.levels.join()) throw HttpError.conflict(STEP_CHANGED);
      const chosen = await t.query(`UPDATE purchase_drafts SET selected=$2 WHERE approval_id=$1 AND cancelled_at IS NULL
        AND quotes=$3::jsonb AND item=$4 AND quantity=$5 AND department IS NOT DISTINCT FROM $6`,
      [id,quoteIndex,JSON.stringify(draft.quotes),draft.item,draft.quantity,draft.department]);
      if (!chosen.rowCount) throw HttpError.conflict(STEP_CHANGED);
      await t.query('UPDATE approval_requests SET payload=$2::jsonb, levels=$3::jsonb, summary=$4 WHERE id=$1',
        [id,JSON.stringify(req.payload),JSON.stringify(req.levels),req.summary]);
    }

    const save = async (sets, params) => {
      const { rows } = await t.query(
        `UPDATE approval_requests SET ${sets}, history=COALESCE(history, '[]'::jsonb) || $2::jsonb WHERE id=$1 RETURNING *`,
        [id, entry, ...params]);
      return { result: mapRow(rows[0]) };
    };
    if (decision === 'rejected') {
      // Any single rejection rejects the whole request (both step modes).
      return save("status='rejected', decided_by=$3, decided_at=now(), decision_note=$4", [deciderName || null, trimmedNote]);
    }
    if (slot && cur.stepMode === 'all') {
      const state = cur.stepState.map((e) => (e.employeeId === slot.employeeId ? { ...e, status: 'approved' } : e));
      // Still waiting on the other approver(s) at this step.
      if (state.some((e) => e.status !== 'approved')) return save('step_state=$3::jsonb', [JSON.stringify(state)]);
    }
    if (next) {
      const single = next.approvers.length === 1 ? next.approvers[0] : null;
      const state = next.approvers.length > 1
        ? JSON.stringify(next.approvers.map((a) => ({ employeeId: a.id, name: a.fullName, status: 'pending' }))) : null;
      // A new step starts its own reminder and escalation clock.
      return save(`current_level=$3, approver_employee_id=$4, approver_name=$5, step_state=$6::jsonb, step_mode=$7,
        step_started_at=now(), last_reminded_at=NULL, escalated_at=NULL`,
      [next.index, single?.id || null, single?.fullName || null, state, state ? next.mode : null]);
    }
    // Last step. The action runs on its own connections, so it must not run under
    // this lock: claim the request, carry the action out, then close it.
    const { rows: [claimed] } = await t.query(
      'UPDATE approval_requests SET deciding_at=clock_timestamp() WHERE id=$1 RETURNING deciding_at::text AS at', [id]);
    return { claim: claimed.at };
  });

  if (claim) return finalize(req, { claim, entry, deciderName, note: trimmedNote });
  if (decision === 'rejected') {
    await dispatchReject(req, { deciderName });
    notifyRequesterDecision(req, 'rejected', deciderName).catch(() => {});
  } else if (result.currentLevel !== req.currentLevel) {
    await announceStep(result);
  }
  return result;
}

/** Carry out a fully approved request that decide() has claimed, then close it. */
async function finalize(req, { claim, entry, deciderName, note }) {
  try {
    await dispatch(req, { deciderName });
  } catch (err) {
    // Nothing was done: leave the request pending so it can be decided again.
    await query('UPDATE approval_requests SET deciding_at=NULL WHERE id=$1 AND deciding_at=$2::timestamptz', [req.id, claim])
      .catch((e) => console.warn('[approval] releasing claim:', e.message));
    throw err;
  }
  const { rows } = await query(
    `UPDATE approval_requests SET status='approved', decided_by=$3, decided_at=now(), decision_note=$4, step_state=NULL,
       deciding_at=NULL, history=COALESCE(history, '[]'::jsonb) || $5::jsonb
      WHERE id=$1 AND status='pending' AND deciding_at=$2::timestamptz RETURNING *`,
    [req.id, claim, deciderName || null, note, entry]
  );
  if (!rows[0]) throw HttpError.conflict(STEP_CHANGED);
  await releaseTicketClock(req);
  notifyRequesterDecision(req, 'approved', deciderName).catch(() => {});
  return mapRow(rows[0]);
}

/** The ticket's resolution clock waited for this request. The SLA sweep retries a failure. */
async function releaseTicketClock(req) {
  if (req.type !== 'ticket_request') return;
  await require('./ticketService').releaseApprovalWaits(req.id)
    .catch((e) => console.warn('[approval] resuming the ticket clock:', e.message));
}

/** Close a pending request as cancelled, unless a decision got there first. */
async function markCancelled(id) {
  const { rowCount } = await query(
    `UPDATE approval_requests SET status='cancelled', decided_at=now() WHERE id=$1 AND status='pending' AND NOT ${DECIDING}`, [id]);
  if (!rowCount) throw HttpError.conflict(STEP_CHANGED);
}

async function cancel(id) {
  const req = await getRequest(id);
  if (req.hrRequestId) throw HttpError.conflict("Withdraw through HR requests");
  if (req.status !== 'pending') throw HttpError.badRequest('Only pending requests can be cancelled');
  await markCancelled(id);
  await releaseTicketClock(req);
  return getRequest(id);
}

/**
 * Withdraw a pending request. Only the requester (or an admin) may do this, and
 * only while pending. For a service request the held ticket is cancelled.
 */
async function cancelByRequester(id, { requesterEmployeeId, isAdmin = false } = {}) {
  const req = await getRequest(id);
  if (req.hrRequestId) throw HttpError.conflict("Withdraw through HR requests");
  if (req.status !== 'pending') throw HttpError.badRequest('Only a pending request can be withdrawn');
  if (!isAdmin && req.requesterEmployeeId !== requesterEmployeeId) {
    throw HttpError.forbidden('You can only withdraw your own requests');
  }
  await markCancelled(id);
  await dispatchWithdraw(req);
  return getRequest(id);
}

/** Cancel the held ticket when a service request is withdrawn. Best-effort. */
async function dispatchWithdraw(req) {
  try {
    const providers = require('./index');
    if (req.type === 'ticket_request' && providers.ticketService && providers.ticketService.onRequestWithdrawn) {
      await providers.ticketService.onRequestWithdrawn(req.payload || {}, { name: req.requesterName || 'Requester' });
    }
  } catch { /* withdrawal side-effects are best-effort */ }
}

/**
 * Re-notify approvers whose step has sat pending past reminderDays. Called
 * by the scheduler. Each nudge stamps last_reminded_at so the next only fires
 * after another full interval. Returns how many reminders were sent.
 */
async function sweepReminders() {
  const config = await getConfig();
  if (!config.enabled || !config.reminderDays) return 0;
  const { rows } = await query(
    `SELECT * FROM approval_requests
      WHERE status = 'pending' AND (approver_employee_id IS NOT NULL OR step_state IS NOT NULL)
        AND now() - COALESCE(GREATEST(last_reminded_at, step_started_at), created_at) >= ($1 || ' days')::interval`,
    [String(config.reminderDays)]
  );
  let sent = 0;
  for (const row of rows) {
    const request = mapRow(row);
    // Reserve only the still-due step. Restore the previous timestamp on a
    // refusal, without overwriting a subsequent decision or escalation.
    const { rows: [claim] } = await query(
      `UPDATE approval_requests SET last_reminded_at = now()
        WHERE id = $1 AND status = 'pending' AND current_level = $2
          AND now() - COALESCE(GREATEST(last_reminded_at, step_started_at),created_at) >= ($3 || ' days')::interval
        RETURNING last_reminded_at::text AS stamp`,
      [request.id, request.currentLevel, String(config.reminderDays)]);
    if (!claim) continue;
    let outcome;
    try {
      outcome = await require('./index').notificationService.sendApprovalNotice(request, { reminder: true });
    } catch { /* retry on the next sweep */ }
    if (outcome?.sent > 0) sent++;
    else if (!outcome?.queued) {
      await query(`UPDATE approval_requests SET last_reminded_at=$3
        WHERE id=$1 AND status='pending' AND current_level=$2 AND last_reminded_at=$4`,
      [request.id, request.currentLevel, row.last_reminded_at, claim.stamp]);
    }
  }
  return sent;
}

/**
 * Escalate single-approver steps left pending past escalateDays up to the current
 * approver's manager (never auto-approves). Records an 'escalated' history entry,
 * stamps escalated_at, and notifies the new approver. Returns how many escalated.
 * Parallel steps are skipped (ambiguous which approver to escalate).
 */
async function sweepEscalations() {
  const config = await getConfig();
  if (!config.enabled || !config.escalateDays) return 0;
  const { rows } = await query(
    `SELECT * FROM approval_requests
      WHERE status = 'pending' AND hr_request_id IS NULL AND approver_employee_id IS NOT NULL AND step_state IS NULL
        AND now() - COALESCE(GREATEST(escalated_at, step_started_at), created_at) >= ($1 || ' days')::interval`,
    [String(config.escalateDays)]
  );
  let escalated = 0;
  const soleOwner = await soleOwnerId();
  const admins = soleOwner ? (await ticketAdmins()).map((a) => a.id) : [];
  for (const row of rows) {
    const request = mapRow(row);
    // An Admin who signs for the only Owner has nobody above them to take it.
    const inPerson = request.type === 'ticket_request' && request.requesterEmployeeId === soleOwner && admins.includes(request.approverEmployeeId);
    const mgr = inPerson ? null : await orgService.resolveApprover(request.approverEmployeeId, 'manager').catch(() => null);
    // Nothing to escalate to, or it would loop back to the approver / requester.
    if (!mgr || mgr.id === request.approverEmployeeId || mgr.id === request.requesterEmployeeId) {
      await query('UPDATE approval_requests SET escalated_at = now() WHERE id = $1', [request.id]);
      continue;
    }
    const { rows: [moved] } = await query(
      `UPDATE approval_requests SET approver_employee_id = $2, approver_name = $3, escalated_at = now(),
              history = COALESCE(history, '[]'::jsonb) || $4::jsonb
        WHERE id = $1 AND status = 'pending' AND NOT ${DECIDING}
          AND current_level = $5 AND approver_employee_id = $6 RETURNING *`,
      [request.id, mgr.id, mgr.fullName, historyRow({
        level: request.currentLevel, decision: 'escalated',
        deciderName: null, deciderEmployeeId: null,
        approverName: `${request.approverName || '—'} → ${mgr.fullName}`,
        note: 'Auto-escalated — no response in time',
      }), request.currentLevel, request.approverEmployeeId]
    );
    if (!moved) continue; // decided since it was listed
    notify(mapRow(moved)).catch(() => {});
    escalated += 1;
  }
  return escalated;
}

/**
 * Replay an approved action against the underlying service. Lazy-require the
 * services to avoid circular dependencies at module load. Each handler receives
 * the stored payload; it must perform the same operation the trigger deferred.
 */
async function dispatch(req, { deciderName }) {
  const providers = require('./index');
  const p = req.payload || {};
  const actor = { name: deciderName || 'Approval', viaApproval: req.id };
  switch (req.type) {
    case 'license_assign':
      if (providers.licenseService && providers.licenseService.replayApproved) {
        return providers.licenseService.replayApproved(p, actor);
      }
      return null;
    case 'asset_sale':
    case 'asset_scrap':
      if (providers.offboardService && providers.offboardService.replayApproved) {
        return providers.offboardService.replayApproved(req.type, p, actor);
      }
      return null;
    case 'ticket_request':
      if (providers.ticketService && providers.ticketService.onRequestApproved) {
        return providers.ticketService.onRequestApproved(p, actor);
      }
      return null;
    default:
      return null;
  }
}

/** React to a rejected request. Only ticket requests currently need this (the
 * asset/license flows simply don't replay). Best-effort, never throws upward. */
async function dispatchReject(req, { deciderName }) {
  try {
    const providers = require('./index');
    if (req.type === 'ticket_request' && providers.ticketService && providers.ticketService.onRequestRejected) {
      await providers.ticketService.onRequestRejected(req.payload || {}, { name: deciderName });
    }
  } catch { /* rejection side-effects are best-effort */ }
}

/** Fire-and-forget notification to the current approver — email + in-app. */
// An unresolved ticket step retains its position and the remaining template.
async function announceStep(req) {
  if (req.approverEmployeeId || req.stepState?.length) {
    await notify(req).catch(() => {});
    return;
  }
  const id = req.payload.ticketId;
  await query(`INSERT INTO notifications(user_id,type,title,body,link)
    SELECT id,'approval_waiting',$1,$2,$3 FROM users WHERE role IN ('Owner','Admin') AND status <> 'Disabled'`,
    [req.resourceRef + ' · ' + ((await settingsService.getSettings()).language === 'tr' ? 'Onaylayıcı bekleniyor' : 'Awaiting approver'),
      req.summary, '#/tickets?open=' + id]).catch((e) => console.warn('[approval] notification:', e.message));
}

async function routeWaitingTicket(ticketId, override = null, exclude = null) {
  const { rows: [row] } = await query(`SELECT ar.* FROM tickets t JOIN approval_requests ar ON ar.id=t.approval_request_id
    WHERE t.id=$1 AND ar.status='pending' AND ar.approver_employee_id IS NULL AND ar.step_state IS NULL
      AND t.status NOT IN ('cancelled','resolved','closed')`, [ticketId]);
  if (!row) return false;
  const step = row.levels[row.current_level];
  let target = step;
  if (override) {
    const replacement = await resolveLevel(row.requester_employee_id, override);
    if (!replacement || replacement.id === exclude) return false;
    target = override;
    // Replace only the missing slot of an all-of step, preserving other required signers.
    if (step?.mode === 'all') {
      const levels = [];
      let missing = 0;
      for (const level of step.levels) {
        const eligible = await resolveLevelMulti(row.requester_employee_id, level);
        if (eligible.some(a => a.id === replacement.id)) return false;
        if (!eligible.length) missing += 1;
        levels.push(eligible.length ? level : override);
      }
      if (missing !== 1) return false;
      target = { levels, mode: 'all' };
    }
  }
  const { approvers, mode } = await resolveStepApprovers(row.requester_employee_id, target, true, !override);
  if (!approvers.length) return false;
  const single = approvers.length === 1 ? approvers[0] : null;
  const parallel = single ? null : JSON.stringify(approvers.map(a => ({employeeId:a.id,name:a.fullName,status:'pending'})));
  const updated = await query(`UPDATE approval_requests ar SET approver_employee_id=$2, approver_name=$3,
    step_state=$4, step_mode=$5, step_started_at=now(), last_reminded_at=NULL, escalated_at=NULL
    WHERE id=$1 AND current_level=$6 AND status='pending' AND approver_employee_id IS NULL AND step_state IS NULL
      AND EXISTS (SELECT 1 FROM tickets WHERE approval_request_id=ar.id AND status NOT IN ('cancelled','resolved','closed'))
    RETURNING *`, [row.id,single?.id || null,single?.fullName || null,parallel,single ? null : mode,row.current_level]);
  if (!updated.rowCount) return false;
  notify(mapRow(updated.rows[0])).catch(() => {});
  return true;
}

/**
 * Only the one who was asked may decide the only Owner's own request, so it must
 * not stay with somebody who no longer can: a closed account, a former employee,
 * an Admin whose ticket permission was taken away. The org chart's choice stands.
 */
async function releaseLostApprovers() {
  const soleOwner = await soleOwnerId();
  if (!soleOwner) return;
  const { rows } = await query(`SELECT ar.*, (e.status = 'Active' AND u.id IS NOT NULL) AS reachable, u.role
    FROM approval_requests ar JOIN employees e ON e.id = ar.approver_employee_id
    LEFT JOIN users u ON lower(u.email) = lower(e.email) AND u.status = 'Active'
    WHERE ar.type = 'ticket_request' AND ar.status = 'pending' AND ar.requester_employee_id = $1 AND ar.step_state IS NULL`, [soleOwner]);
  if (!rows.length) return;
  const admins = (await ticketAdmins()).map((a) => a.id);
  for (const r of rows) {
    if (r.reachable && (r.role !== 'Admin' || admins.includes(r.approver_employee_id))) continue;
    const { approvers } = await resolveStepApprovers(soleOwner, r.levels[r.current_level], true, true);
    if (approvers.some((a) => a.id === r.approver_employee_id)) continue;
    await query(`UPDATE approval_requests SET approver_employee_id = NULL, approver_name = NULL
      WHERE id = $1 AND status = 'pending' AND current_level = $2 AND approver_employee_id = $3 AND NOT ${DECIDING}`,
    [r.id, r.current_level, r.approver_employee_id]);
  }
}

async function retryWaitingTickets() {
  // One that is addressed to its own requester can never be signed: ask again.
  await query(`UPDATE approval_requests SET approver_employee_id = NULL, approver_name = NULL
    WHERE type = 'ticket_request' AND status = 'pending' AND step_state IS NULL
      AND approver_employee_id = requester_employee_id AND NOT ${DECIDING}`);
  await releaseLostApprovers();
  const { rows } = await query(`SELECT t.id FROM tickets t JOIN approval_requests ar ON ar.id=t.approval_request_id
    WHERE ar.type='ticket_request' AND ar.status='pending' AND ar.approver_employee_id IS NULL
      AND ar.step_state IS NULL AND t.status NOT IN ('cancelled','resolved','closed')`);
  for (const { id } of rows) {
    if (await routeWaitingTicket(id)) await require('./ticketService').recordRoutedStep(id);
  }
}

async function notify(request) {
  const providers = require('./index');
  // Mail delivery must not block the approver inbox.
  Promise.resolve().then(() => providers.notificationService?.sendApprovalNotice?.(request))
    .catch(e => console.warn('[approval] mail:',e.message));
  try {
    if (providers.inappService && request) {
      // Current approver(s): the single approver, or each pending parallel one.
      const ids = [];
      if (request.approverEmployeeId) ids.push(request.approverEmployeeId);
      if (Array.isArray(request.stepState)) for (const e of request.stepState) if (e && e.status === 'pending' && e.employeeId) ids.push(e.employeeId);
      for (const empId of [...new Set(ids)]) {
        await providers.inappService.createForEmployee(empId, {
          type: 'approval_request',
          title: request.summary || 'Approval needed',
          body: `${request.requesterName || 'A requester'} needs your approval.`,
          // Keep the ID across role changes. The router carries this same
          // deep link to the personal approval dialog for HR and Portal.
          link: '#/approvals?open=' + encodeURIComponent(request.id),
        });
      }
    }
  } catch { /* in-app is best-effort */ }
}

/** Notify the requester that their request was decided — in-app + email. */
async function notifyRequesterDecision(request, decision, deciderName) {
  if (!request || !request.requesterEmployeeId) return;
  const providers = require('./index');
  try {
    if (providers.inappService) {
      const buyer = request.type === 'purchase_request' && request.payload?.buyerId;
      const recipient = await providers.inappService.createForEmployee(request.requesterEmployeeId, {
        type: 'approval_' + decision,
        title: `${request.summary || 'Your request'} — ${decision === 'approved' ? 'approved' : 'rejected'}`,
        body: deciderName ? `Decided by ${deciderName}.` : null,
        link: request.type === 'license_assign' ? '#/zimmetlerim?section=licenses' :
          request.type === 'ticket_request' ? '#/my-tickets' : '#/approvals',
        linkPortal: request.type === 'license_assign' ? '#/zimmetlerim?section=licenses' : '#/my-tickets',
      });
      if (buyer) {
        await query(`INSERT INTO notifications(user_id,type,title,body,link)
          SELECT id,$2,$3,$4,$5 FROM users WHERE id=$1 AND status='Active'
          AND NOT EXISTS(SELECT 1 FROM notifications WHERE id=$6 AND user_id=$1)`,
        [buyer,'approval_'+decision,`${request.summary} — ${decision}`,deciderName ? `Decided by ${deciderName}.` : null,
          '#/purchases?open='+request.payload.purchaseId,recipient?.id || null]);
        if (recipient) await query('UPDATE notifications SET link=$3 WHERE id=$1 AND user_id=$2',
          [recipient.id,buyer,'#/purchases?open='+request.payload.purchaseId]);
      }
    }
  } catch { /* in-app is best-effort */ }
  try {
    if (providers.notificationService && providers.notificationService.sendApprovalDecisionEmail) {
      await providers.notificationService.sendApprovalDecisionEmail(request, { decision, deciderName });
    }
  } catch { /* email is best-effort */ }
}

module.exports = {
  DEFAULT_POLICY,
  getConfig,
  isEnabled,
  createRequest, announceStep, routeWaitingTicket, retryWaitingTickets,
  previewChain,
  getRequest, isPendingApprover, resolveLevel, approverContext, approverDoc,
  listPending,
  listMine,
  listAllPending,
  decide, isOwnTicketRequest, soleOwnerId, waitReason,
  cancel,
  cancelByRequester,
  sweepReminders,
  sweepEscalations,
};
