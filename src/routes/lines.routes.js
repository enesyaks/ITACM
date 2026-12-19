const router = require('express').Router();
const { authenticate, requirePermission, requireAnyPermission } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { lineService } = require('../services');
const { canViewCosts } = require('../utils/financialAccess');
const { HttpError } = require('../utils/httpError');

async function sendLine(req,res,data,status=200) {
  const allowed = await canViewCosts(req.user,'line');
  const filter = row => allowed ? row : {...row,simSerial:null,monthlyCost:null,financialRedacted:true};
  res.status(status).json({success:true,data:Array.isArray(data)?data.map(filter):filter(data)});
}

async function gateFields(req) {
  if (['monthlyCost','puk','simSerial'].some(k=>Object.hasOwn(req.body || {},k))
    && !await canViewCosts(req.user,'line')) throw HttpError.forbidden('line:view_confidential required');
}

router.use(authenticate);

/** GET /api/lines — mobile line inventory. İzin: line:read */
router.get('/', requirePermission('line', 'read'), asyncHandler(async (req, res) => {
  await sendLine(req,res,await lineService.listLines(req.query,await canViewCosts(req.user,'line')));
}));

/** POST /api/lines — register a line. İzin: line:create */
router.post('/', requirePermission('line', 'create'), asyncHandler(async (req, res) => {
  await gateFields(req);
  await sendLine(req,res,await lineService.createLine(req.body),201);
}));

/** PUT /api/lines/:id — edit a line. İzin: line:update */
router.put('/:id', requirePermission('line', 'update'), asyncHandler(async (req, res) => {
  await gateFields(req);
  await sendLine(req,res,await lineService.updateLine(req.params.id, req.body, req.user));
}));

/** POST /api/lines/:id/assign — assign to an employee. İzin: line:assign */
router.post('/:id/assign', requireAnyPermission([['line','assign'],['line','manage']]), asyncHandler(async (req, res) => {
  await sendLine(req,res,await lineService.assignLine(req.params.id, (req.body || {}).employeeId, req.user));
}));

/** POST /api/lines/:id/unassign — take the line back. İzin: line:unassign | manage */
router.post('/:id/unassign',
  requireAnyPermission([['line', 'unassign'], ['line', 'manage']]),
  asyncHandler(async (req, res) => {
    await sendLine(req,res,await lineService.unassignLine(req.params.id, req.user, req.body?.fromEmployeeId));
  }));

router.get('/:id/history', requirePermission('line','read'), asyncHandler(async (req,res)=>{
  res.json({success:true,data:await lineService.lineHistory(req.params.id)});
}));

router.get('/:id/puk', requirePermission('line','read'), requirePermission('line','view_confidential'), asyncHandler(async (req,res)=>{
  if (!await canViewCosts(req.user,'line')) throw HttpError.forbidden('line:view_confidential required');
  res.set('Cache-Control','no-store').json({success:true,data:await lineService.revealPuk(req.params.id)});
}));

router.post('/:id/transfer', requireAnyPermission([['line','assign'],['line','manage']]),
  requireAnyPermission([['line','unassign'],['line','manage']]), asyncHandler(async (req,res)=>{
    const {fromEmployeeId,employeeId}=req.body || {};
    await sendLine(req,res,await lineService.transferLine(req.params.id,fromEmployeeId,employeeId,req.user));
  }));

module.exports = router;
