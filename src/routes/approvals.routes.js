const router = require('express').Router();
const { authenticate, requireRole, requirePermission } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { approvalService, settingsService } = require('../services');
const { query } = require('../providers/postgres/pool');

const { addToApprovals } = require('../providers/postgres/purchaseBalance');
const { loanApprovals } = require('../providers/postgres/lifecycle');
router.use(authenticate);

/** Map the signed-in user to their employee record (by email), if any. */
async function currentEmployee(req) {
  const email = String((req.user && req.user.email) || '').trim().toLowerCase();
  if (!email) return null;
  const { rows } = await query('SELECT id, full_name FROM employees WHERE lower(email) = $1 LIMIT 1', [email]);
  return rows[0] ? { id: rows[0].id, fullName: rows[0].full_name } : null;
}

const isAdmin = (req) => ['Owner', 'Admin'].includes(req.user && req.user.role);

/* ------------------------- Feature flag / policy ------------------------- */

/** GET /api/approvals/config — enabled state + policy. Readable by anyone who can
 *  read tickets (approvers see it in the inbox; the template editor loads it). */
router.get('/config', requirePermission('ticket', 'read'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await approvalService.getConfig() });
}));

/** PUT /api/approvals/config — turn the workflow on/off + reminder/escalation.
 *  Requires ticket:configure (Owner/Admin bypass). */
router.put('/config', requirePermission('ticket', 'configure'), asyncHandler(async (req, res) => {
  const cur = await approvalService.getConfig();
  const body = req.body || {};
  const next = {
    enabled: body.enabled !== undefined ? !!body.enabled : cur.enabled,
    policy: (body.policy && typeof body.policy === 'object') ? body.policy : cur.policy,
    reminderDays: body.reminderDays !== undefined
      ? Math.max(0, Math.min(90, Number(body.reminderDays) || 0))
      : cur.reminderDays,
    escalateDays: body.escalateDays !== undefined
      ? Math.max(0, Math.min(90, Number(body.escalateDays) || 0))
      : cur.escalateDays,
  };
  await settingsService.saveSettings({ approvals: next });
  res.json({ success: true, data: next });
}));

/* ------------------------------- Queues ------------------------------- */

/** GET /api/approvals/pending — requests awaiting the signed-in user (admins see all). */
router.get('/pending', asyncHandler(async (req, res) => {
  if (isAdmin(req)) {
    const emp = await currentEmployee(req);
    const uid = req.user.uid || req.user.id;
    const data = (await approvalService.listAllPending()).filter(a => !a.hrRequestId || a.payload.reviewerId === uid);
    const soleOwner = data.some(a => a.type === 'ticket_request') ? await approvalService.soleOwnerId() : null;
    for (const a of data) {
      const assignedOnly = a.type === 'ticket_request' && soleOwner && a.requesterEmployeeId === soleOwner;
      if (approvalService.isOwnTicketRequest(a, emp && emp.id)) { a.canDecide = false; continue; }
      if (!assignedOnly && a.type !== 'asset_sale' && !(a.type==='purchase_request' && a.payload?.snapshot)) continue;
      a.canDecide = !!emp && a.payload?.itUser?.uid !== uid && (a.stepState?.length
        ? a.stepState.some(e => e.status === 'pending' && e.employeeId === emp.id)
        : a.approverEmployeeId === emp.id);
    }
    await addToApprovals(data, req.user, emp && emp.id);
    data.unshift(...await loanApprovals(req.user, false));
    return res.json({ success: true, data });
  }
  const emp = await currentEmployee(req);
  res.json({ success: true, data: emp ? await addToApprovals(await approvalService.listPending(emp.id), req.user, emp.id) : [] });
}));

/** GET /api/approvals/mine — requests the signed-in user has raised. */
router.get('/mine', asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  const data = emp ? await approvalService.listMine(emp.id) : [];
  data.unshift(...await loanApprovals(req.user, true));
  res.json({ success: true, data });
}));

/** POST /api/approvals/:id/decide — approve or reject. */
router.post('/:id/decide', asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  const { decision, note } = req.body || {};
  const data = await approvalService.decide(req.params.id, {
    deciderUserId: req.user.uid || req.user.id,
    decision,
    quoteIndex: req.body?.quoteIndex,
    note,
    deciderName: (emp && emp.fullName) || (req.user && req.user.email) || 'Unknown',
    deciderEmployeeId: emp && emp.id,
    isAdmin: isAdmin(req),
  });
  await addToApprovals([data], req.user, emp && emp.id);
  res.json({ success: true, data });
}));

/** POST /api/approvals/:id/cancel — the requester withdraws their pending request. */
router.post('/:id/cancel', asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  const data = await approvalService.cancelByRequester(req.params.id, {
    requesterEmployeeId: emp && emp.id,
    isAdmin: isAdmin(req),
  });
  res.json({ success: true, data });
}));

module.exports = router;
