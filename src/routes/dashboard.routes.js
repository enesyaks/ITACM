const router = require('express').Router();
const { authenticate, requireRole, requirePermission } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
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
const ownerOnly = [authenticate, requireRole('Owner'), requirePermission('dashboard', 'read')];
const reportAccess=[...ownerOnly,requirePermission('report','export')];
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
  ...ownerOnly,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await operations.overview() });
  })
);
router.post('/operations/retry/:id', ...ownerOnly, asyncHandler(async (req,res) => {
  if(!require('../providers/postgres/rowMapper').isUuid(req.params.id))return res.sendStatus(400);
  const state=await require('../providers/postgres/operationJobs').drain(req.params.id);
  res.json({success:true,data:{state}});
}));
router.post('/operations/run', ...ownerOnly, asyncHandler(async (req,res) => {
  const notifications = await operations.run({uid:req.user.uid,config:req.body});
  res.json({success:true,data:{notifications}});
}));
router.post(
  '/operations/preview',
  ...ownerOnly,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await operations.overview(req.body) });
  })
);
router.put(
  '/operations',
  ...ownerOnly,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await operations.save(req.body) });
  })
);
router.get(
  '/operations/inventory.xlsx',
  ...ownerOnly,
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
  ...ownerOnly,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await procurement.list() });
  })
);
router.post(
  '/purchases',
  ...ownerOnly,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await procurement.change(req.body || {}) });
  })
);

module.exports = router;
