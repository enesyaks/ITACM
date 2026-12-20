const router = require('express').Router();
const { authenticate, requireRole, requirePermission } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { countService } = require('../services');

router.use(authenticate);

/** GET /api/counts — count sessions, newest first. İzin: stock_count:read */
router.get('/', requirePermission('stock_count', 'read'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await countService.listCounts(req.query) });
}));

/** POST /api/counts — open a new stock count. İzin: stock_count:create */
router.post('/', requirePermission('stock_count', 'create'), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await countService.createCount(req.body || {}, req.user) });
}));

/** GET /api/counts/:id — session detail. İzin: stock_count:read */
router.get('/:id', requirePermission('stock_count', 'read'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await countService.getCount(req.params.id) });
}));

/** GET /api/counts/:id/suggest?q= — devices matching a partial tag/serial. İzin: stock_count:read */
router.get('/:id/suggest', requirePermission('stock_count', 'read'), asyncHandler(async (req, res) => {
  const { q, limit } = req.query || {};
  res.json({ success: true, data: await countService.suggestAssets(req.params.id, q, { limit }) });
}));

/** POST /api/counts/:id/scan — record one scan. İzin: stock_count:update */
router.post('/:id/scan', requirePermission('stock_count', 'update'), asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await countService.scanTag(req.params.id, (req.body || {}).raw, req.user) });
}));

/** POST /api/counts/:id/close — close & compare against inventory. İzin: stock_count:update */
router.post('/:id/close', requirePermission('stock_count', 'update'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await countService.closeCount(req.params.id, req.user) });
}));

router.post('/:id/incident',requirePermission('stock_count','update'),requirePermission('ticket','create'),asyncHandler(async(req,res)=>{
  const {query}=require('../providers/postgres/pool');
  const {ticketService,settingsService}=require('../services');
  const {HttpError}=require('../utils/httpError');
  if(!(await settingsService.getSettings()).ticketingEnabled)throw HttpError.notFound('Service Desk disabled');
  const count=await countService.getCount(req.params.id);
  const missing=count.summary?.missing||[];
  if(count.status!=='closed'||!missing.length)throw HttpError.badRequest('No missing devices');
  const id=count.issueTicket||count.id;
  if(!count.issueTicket){
    try{
      await ticketService.createTicket({subject:'ITACM · '+count.name+' · '+missing.length,
        description:missing.map(x=>x.assetTag+' · '+x.brand+' '+x.model).join('\n'),
        assetId:missing.length===1?missing[0].id:null},req.user,{operationId:id});
    }catch(err){
      if(err.code!=='23505'||!(await query('SELECT id FROM tickets WHERE id=$1',[id])).rowCount)throw err;
    }
    await query('UPDATE stock_counts SET issue_ticket=$1 WHERE id=$1',[id]);
  }
  res.json({success:true,data:{id}});
}));
module.exports = router;
