/**
 * Self-service portal routes — a logged-in user's OWN zimmet.
 *
 * Gated by `authenticate` only: any signed-in account (including the
 * low-privilege Portal role) may read its own data, and nothing else. The
 * employee link is by email, resolved inside selfService.
 */
const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { selfService, ticketService, settingsService, documentService, requestTemplateService, approvalService, kbService, inappService } = require('../services');
const { validateUpload } = require('../utils/uploadGuard');
const { contentDisposition } = require('../utils/contentDisposition');
const { query } = require('../providers/postgres/pool');
const { HttpError } = require('../utils/httpError');

/** The signed-in user's employee record (by email), for approval routing. */
async function currentEmployee(req) {
  const email = String((req.user && req.user.email) || '').trim().toLowerCase();
  if (!email) return null;
  const { rows } = await query('SELECT id, full_name FROM employees WHERE lower(email) = $1 LIMIT 1', [email]);
  return rows[0] ? { id: rows[0].id, fullName: rows[0].full_name } : null;
}

router.use(authenticate);

router.get('/renewals/report',asyncHandler(async(req,res)=>{
  const data=await require('../providers/postgres/renewalReport').report(req.user,Number(req.query.year));
  res.set('Cache-Control','no-store').json({success:true,data});
}));
const verification = require('../providers/postgres/verificationService');
router.get('/verification', asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.mine(req.user)});
}));
router.post('/verification/:id', asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.answer(req.params.id,req.body,req.user,req.ip)});
}));

router.get('/branding', asyncHandler(async (req, res) => {
  const { portalBrand } = require('../providers/postgres/companyService');
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, data: await portalBrand(req.user.email) });
}));

/* --- In-app notifications (bell). Any signed-in user has their own feed. --- */
const manageMail=require('../middleware/auth').requirePermission('integration','manage');
router.get('/mail-history',manageMail,asyncHandler(async(req,res)=>{
  res.json({success:true,data:await require('../providers/postgres/mailHistory').list()});
}));
router.post('/mail-history/:id/retry',manageMail,asyncHandler(async(req,res)=>{
  await require('../providers/postgres/notificationService').retryMail(req.params.id,req.body?.topic,req.user.uid,req.body?.recipient);
  res.json({success:true,data:true});
}));
router.get('/notifications/stream',asyncHandler(require('../providers/postgres/inboxStream').open));
router.put('/notifications/preferences',asyncHandler(async(req,res)=>{
  const muted=req.body?.muted;
  if(!Array.isArray(muted)||muted.length>100||muted.some(x=>typeof x!=='string'||x.length>100))throw HttpError.badRequest('Invalid preferences');
  await query(`INSERT INTO inbox_preferences(user_id,muted) VALUES($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET muted=excluded.muted`,[req.user.uid,[...new Set(muted)]]);
  res.json({success:true,data:true});
}));
function notificationType(req) {
  const type = req.query.type;
  if (type == null || type === '') return null;
  if (typeof type !== 'string' || type.length > 60) throw HttpError.badRequest('Invalid preferences');
  return type;
}
router.get('/notifications', asyncHandler(async (req, res) => {
  const type = notificationType(req);
  const [items, meta] = await Promise.all([
    inappService.listForUser(req.user.uid, { type,limit: Number(req.query.limit) || 30, unreadOnly: req.query.unread === '1', offset: req.query.offset }),
    query(`SELECT
      (SELECT count(*)::int FROM notifications WHERE user_id=$1 AND read_at IS NULL AND ($3::text IS NULL OR type=$3)) AS unread,
      EXISTS(SELECT 1 FROM notifications WHERE user_id=$1 AND read_at IS NOT NULL AND ($3::text IS NULL OR type=$3)) AS "hasRead",
      (SELECT muted FROM inbox_preferences WHERE user_id=$1) AS muted,
      CASE WHEN $2 THEN ARRAY[]::text[] ELSE ARRAY(SELECT DISTINCT type FROM notifications WHERE user_id=$1 ORDER BY type) END AS types`,
      [req.user.uid, req.query.limit === '1', type]),
  ]);
  const { unread, hasRead, muted, types } = meta.rows[0];
  res.json({ success: true, data: { items, unread, hasRead, muted: muted || [], types } });
}));
router.post('/notifications/read-all', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await inappService.markAllRead(req.user.uid, notificationType(req)) });
}));
router.delete('/notifications/read', asyncHandler(async (req, res) => {
  const data = await inappService.remove(req.user.uid, { readOnly: true, type: notificationType(req) });
  res.json({ success: true, data });
}));
router.delete('/notifications/:id', asyncHandler(async (req, res) => {
  const data = await inappService.remove(req.user.uid, { id: req.params.id });
  res.json({ success: true, data });
}));
router.post('/notifications/:id/read', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await inappService.markRead(req.params.id, req.user.uid) });
}));

/** GET /api/me/zimmet — assets, licenses and mobile lines assigned to the caller. */
router.get('/zimmet', asyncHandler(async (req, res) => {
  const data=await selfService.getMyZimmet(req.user);
  if(data.linked)data.loans=await require('../providers/postgres/lifecycle').mine(req.user);
  res.set('Cache-Control','no-store').json({ success:true,data });
}));
router.post('/loans/:id/extend',asyncHandler(async(req,res)=>{
  await require('../providers/postgres/lifecycle').change({id:req.params.id,action:'extend',due:req.body?.due,reason:req.body?.reason},req.user,true);
  res.json({success:true,data:{requested:true}});
}));

/* --- Self-service tickets: a user's OWN service-desk tickets (module-gated). --- */
const requireTicketing = asyncHandler(async (req, res, next) => {
  if (!await settingsService.isTicketingEnabled()) throw HttpError.notFound('The service desk module is not enabled');
  next();
});

// Only deliberately published text is public to signed-in portal users.
router.get('/service-notices', requireTicketing, asyncHandler(async (req,res) => {
  const {rows} = await query(`SELECT portal_notice AS message FROM problems
    WHERE portal_notice IS NOT NULL AND status IN ('new','investigating','known_error') ORDER BY updated_at DESC`);
  res.json({success:true,data:rows});
}));

router.get('/tickets', requireTicketing, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await ticketService.listMyTickets(req.user, {limit:req.query.limit, offset:req.query.offset}) });
}));
router.post('/tickets', requireTicketing, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await ticketService.createMyTicket(req.body || {}, req.user) });
}));
router.get('/tickets/:id', requireTicketing, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await ticketService.getMyTicket(req.params.id, req.user) });
}));
router.post('/tickets/:id/comments', requireTicketing, asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await ticketService.addMyComment(req.params.id, req.body || {}, req.user) });
}));
router.post('/tickets/:id/csat', requireTicketing, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await ticketService.submitMyCsat(req.params.id, req.body || {}, req.user) });
}));

/* Own-ticket attachments. getMyTicket enforces ownership (403 if not the
   requester); the Portal only ever sees/uploads NON-internal files. */
router.get('/tickets/:id/documents/:docId/download', requireTicketing, asyncHandler(async (req, res) => {
  await ticketService.getMyTicket(req.params.id, req.user); // ownership gate (throws otherwise)
  const doc = await documentService.getTicketDoc(req.params.docId);
  if (String(doc.ticketId) !== String(req.params.id) || doc.internal) throw HttpError.notFound('Attachment not found');
  res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', contentDisposition(doc.filename, { inline: true }));
  res.send(doc.buffer);
}));
router.get('/tickets/:id/documents', requireTicketing, asyncHandler(async (req, res) => {
  await ticketService.getMyTicket(req.params.id, req.user);
  res.json({ success: true, data: await documentService.listTicketDocs(req.params.id, { publicOnly: true }) });
}));
router.post('/tickets/:id/documents', requireTicketing, express.json({ limit: '12mb' }), asyncHandler(async (req, res) => {
  const ticket = await ticketService.getMyTicket(req.params.id, req.user);
  const { buffer, mime, filename } = await validateUpload(req.body || {});
  const saved = await documentService.saveTicketDoc({
    ticketId: ticket.id, filename, mime, buffer,
    uploadedBy: req.user.uid, uploadedByName: req.user.username || req.user.email,
    internal: false, // employees can never post internal attachments
    commentId: (req.body && req.body.commentId) || null,
  });
  res.status(201).json({ success: true, data: saved });
}));

/* Service-request templates the employee can raise (enabled only). */
router.get('/request-templates', requireTicketing, asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  const [list,enabled] = await Promise.all([
    requestTemplateService.listTemplates({enabledOnly:true}),approvalService.isEnabled()
  ]);
  const out = [];
  for (const tpl of list) {
    let approval = [];
    if (enabled && emp && Array.isArray(tpl.approvalLevels) && tpl.approvalLevels.length) {
      const preview = await approvalService.previewChain(emp.id, tpl.approvalLevels, { ownerFallback: true });
      approval = preview.map((step,i)=>({
        ...step, conditional: tpl.amountThreshold != null && typeof tpl.approvalLevels[i] === 'string'
          && tpl.approvalLevels[i].startsWith('emp:')
      }));
    }
    out.push({ id: tpl.id, name: tpl.name, description: tpl.description, category: tpl.category, approval, amountThreshold: approval.some(step=>step.conditional) ? Number(tpl.amountThreshold) : null });
  }
  res.json({ success: true, data: out });
}));

/* Approvals the employee (as a manager) must act on — Portal accounts are
   confined to /me/*, so managers approve here rather than /api/approvals. */
const { addToApprovals } = require('../providers/postgres/purchaseBalance');
router.get('/approvals/pending', asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  res.json({ success: true, data: emp ? await addToApprovals(await approvalService.listPending(emp.id), req.user, emp.id) : [] });
}));
router.post('/approvals/:id/decide', asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  const data = await approvalService.decide(req.params.id, {
    deciderUserId: req.user.uid || req.user.id,
    quoteIndex: req.body?.quoteIndex,
    decision: req.body && req.body.decision,
    note: (req.body && req.body.note) || '',
    deciderName: (emp && emp.fullName) || (req.user && req.user.email) || 'Unknown',
    deciderEmployeeId: emp && emp.id,
    isAdmin: false,
  });
  await addToApprovals([data], req.user, emp && emp.id);
  res.json({ success: true, data });
}));
// A Portal requester withdraws their OWN pending request (managers/requesters are
// confined to /me/*). cancelByRequester enforces ownership; never admin here.
router.post('/approvals/:id/cancel', asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  res.json({ success: true, data: await approvalService.cancelByRequester(req.params.id, {
    requesterEmployeeId: emp && emp.id,
    isAdmin: false,
  }) });
}));
// The ticket worklog + attachments an approver may review — includes staff-internal
// notes/files (e.g. IT's price research) that the requester never sees.
router.get('/approvals/:id/quotes/documents/:docId/download', asyncHandler(async (req,res) => {
  const emp = await currentEmployee(req);
  const a = await approvalService.getRequest(req.params.id);
  if (a.type !== 'purchase_request' || a.status !== 'pending' || !approvalService.isPendingApprover(a, emp?.id)) {
    throw HttpError.forbidden('You are not an approver for this request');
  }
  await require('../providers/postgres/procurementService').sendQuote(a.payload.purchaseId, req.params.docId, res, a.id);
}));
router.get('/approvals/:id/context', requireTicketing, asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  res.json({ success: true, data: emp ? await approvalService.approverContext(req.params.id, emp.id) : { comments: [], documents: [] } });
}));
router.get('/approvals/:id/documents/:docId/download', requireTicketing, asyncHandler(async (req, res) => {
  const emp = await currentEmployee(req);
  const ticketId = await approvalService.approverDoc(req.params.id, emp && emp.id, req.params.docId); // authorizes
  const doc = await documentService.getTicketDoc(req.params.docId);
  // staff_only docs (IT-only, e.g. purchase-order internals) are hidden from the
  // approver context and must not be downloadable either — mirror that filter here.
  if (!doc || String(doc.ticketId) !== String(ticketId) || doc.staffOnly) throw HttpError.notFound('Attachment not found');
  res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', contentDisposition(doc.filename, { inline: true }));
  res.send(doc.buffer);
}));

/* Knowledge base — employees read/search the PUBLISHED articles only. */
router.get('/kb', requireTicketing, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await kbService.listArticles({ publishedOnly: true, search: req.query.search, category: req.query.category }) });
}));
router.get('/kb/:id', requireTicketing, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await kbService.getArticle(req.params.id, { publishedOnly: true, countView: true }) });
}));
// Attachments on a PUBLISHED article (images inline, PDFs as links).
router.get('/kb/:id/documents', requireTicketing, asyncHandler(async (req, res) => {
  await kbService.getArticle(req.params.id, { publishedOnly: true }); // 404 if unpublished
  res.json({ success: true, data: await documentService.listKbDocs(req.params.id) });
}));
router.get('/kb/:id/documents/:docId/download', requireTicketing, asyncHandler(async (req, res) => {
  await kbService.getArticle(req.params.id, { publishedOnly: true });
  const doc = await documentService.getKbDoc(req.params.docId);
  if (String(doc.articleId) !== String(req.params.id)) throw HttpError.notFound('Attachment not found');
  res.setHeader('Content-Type', doc.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', contentDisposition(doc.filename, { inline: true }));
  res.send(doc.buffer);
}));

module.exports = router;
