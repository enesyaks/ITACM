const router = require('express').Router();
const { authenticate, requirePermission, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { HttpError } = require('../utils/httpError');
const { dashboardService } = require('../services');

/** GET /api/dashboard/stats — metric cards, low-stock + license alerts, recent activity. */
router.get(
  '/stats',
  authenticate,
  requirePermission('dashboard', 'read'),
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await dashboardService.getDashboardStats(req.user) });
  })
);

/**
 * GET /api/dashboard/hr-stats — pending HR ticket counters, scoped per caller.
 * İzin: hr_request:read (same gate as the ticket list it summarises).
 */
router.get(
  '/hr-stats',
  authenticate,
  requirePermission('hr_request', 'read'),
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await dashboardService.getHrDashboardStats(req.user) });
  })
);

// These views combine personnel, finance and inventory across all companies.
const operations = require('../providers/postgres/operationsService');
const automationAccess = [authenticate,requirePermission('automation','manage')];
const purchaseAccess = [authenticate,requirePermission('dashboard','read'),requirePermission('procurement','manage')];
const reportAccess=[authenticate,requirePermission('report_schedule','manage'),requirePermission('report','read'),requirePermission('report','export')];
const db=require('../providers/postgres/pool');
router.get('/schedules',...reportAccess,asyncHandler(async(req,res)=>{
  const {rows}=await db.query('SELECT * FROM report_schedules WHERE user_id=$1 ORDER BY next_at',[req.user.uid]);
  res.json({success:true,data:rows});
}));
router.post('/schedules',...reportAccess,asyncHandler(async(req,res)=>{
  await require('../providers/postgres/reportDelivery').schedule(req.user.uid,req.body);
  res.json({success:true,data:true});
}));
router.delete('/schedules/:id',...reportAccess,asyncHandler(async(req,res)=>{
  await db.query('DELETE FROM report_schedules WHERE id::text=$1 AND user_id=$2',[req.params.id,req.user.uid]);
  res.json({success:true,data:true});
}));
router.get(
  '/operations',
  ...automationAccess,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await operations.overview() });
  })
);
router.post('/operations/retry/:id', ...automationAccess, asyncHandler(async (req,res) => {
  if(!require('../providers/postgres/rowMapper').isUuid(req.params.id))return res.sendStatus(400);
  const state=await require('../providers/postgres/operationJobs').drain(req.params.id);
  res.json({success:true,data:{state}});
}));
router.post('/operations/run', ...automationAccess, asyncHandler(async (req,res) => {
  const notifications = await operations.run({uid:req.user.uid,config:req.body});
  res.json({success:true,data:{notifications}});
}));
router.post(
  '/operations/preview',
  ...automationAccess,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await operations.overview(req.body) });
  })
);
router.put(
  '/operations',
  ...automationAccess,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await operations.save(req.body) });
  })
);
router.get(
  '/operations/inventory.xlsx',
  ...automationAccess,
  requirePermission('report', 'export'),
  asyncHandler(async (req, res) => {
    res.attachment('inventory.xlsx');
    try {
      await operations.exportWorkbook(res);
    } catch (err) {
      if (res.headersSent) return res.destroy(err);
      res.removeHeader('Content-Disposition');
      throw err;
    }
  })
);

const procurement = require('../providers/postgres/procurementService');
router.get(
  '/purchases',
  ...purchaseAccess,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await procurement.list(req.user) });
  })
);
router.post(
  '/purchases',
  ...purchaseAccess,
  require('express').json({ limit:'12mb' }),
  (req,res,next)=>{
    const body=req.body||{};
    if(body.action!=='receive') return next();
    if(body.serials!==undefined) return requirePermission('asset','create',()=>({
      category:body.category,location:typeof body.location==='string'?body.location.trim():undefined
    }))(req,res,next);
    if(body.assetTag) return requirePermission('asset',body.warranty?'update':'read')(req,res,next);
    next();
  },
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await procurement.change(req.body || {}, req.user) });
  })
);

router.get('/purchases/:id/documents/:docId/download', ...purchaseAccess, asyncHandler(async (req,res) => {
  await procurement.sendQuote(req.params.id, req.params.docId, res);
}));

// Budgets sit with purchasing. An unrestricted Admin may set them without buying,
// and a manager with a shared department reads that one, so both are checked inside.
const budgetAccess = require('../providers/postgres/renewalAccess');
router.put('/budgets/policy', authenticate, asyncHandler(async (req,res) => {
  const balance = require('../providers/postgres/purchaseBalance');
  res.json({success:true,data:await balance.setPolicy(req.user,req.body || {})});
}));
router.get('/budgets', authenticate, asyncHandler(async (req, res) => {
  const { report } = require('../providers/postgres/renewalReport');
  res.set('Cache-Control', 'private, no-store');
  const data = await report(req.user, Number(req.query.year), await budgetAccess.budgetScope(req.user));
  if (budgetAccess.manages(req.user)) data.policy = await require('../providers/postgres/purchaseBalance').policy();
  res.json({ success:true, data });
}));
router.post('/budgets', authenticate, asyncHandler(async (req, res) => {
  if (!(await budgetAccess.writesBudgets(req.user))) throw HttpError.forbidden('Budget access required');
  res.json({ success: true, data: await procurement.change({ ...req.body, action: 'budget' }, req.user) });
}));

router.get('/security', authenticate, requirePermission('security','read'), asyncHandler(async (req,res)=>{
  res.set('Cache-Control','private, no-store');
  const data=await require('../providers/postgres/securityCenter').overview(req.query);
  res.json({success:true,data});
}));

const calendar=require('../providers/postgres/itCalendar');
const calendarRead=[authenticate,requirePermission('calendar','read')];
router.get('/calendar',...calendarRead,asyncHandler(async(req,res)=>{
  res.set('Cache-Control','no-store').json({success:true,data:await calendar.events(req.user,req.query)});
}));
router.post('/calendar',...calendarRead,requirePermission('maintenance','create'),requirePermission('maintenance','read'),requirePermission('asset','read'),asyncHandler(async(req,res)=>{
  await calendar.plan(req.user,req.body);
  res.json({success:true,data:true});
}));
const actions=require('../providers/postgres/centerActions');
const wrap=fn=>asyncHandler(async(req,res)=>res.set('Cache-Control','no-store').json({success:true,data:await fn(req)}));
router.get('/timeline',authenticate,requirePermission('security','read'),wrap(()=>actions.timeline()));
router.post('/security',authenticate,requirePermission('security','read'),requirePermission('security','manage'),wrap(req=>actions.securityAction(req.user,req.body)));
router.get('/policy',authenticate,requireRole('Owner'),wrap(()=>actions.policy()));
router.post('/policy',authenticate,requireRole('Owner'),wrap(req=>actions.change(req.user,req.body)));
router.get('/executive',authenticate,requirePermission('executive','read'),wrap(()=>require('../providers/postgres/executive').summary()));
module.exports = router;
