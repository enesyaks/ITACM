const router = require('express').Router();
const { authenticate, requireCapability, requirePermission } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { handoverService, permissionService } = require('../services');

/** Department scope for routes that name one receipt. Runs after the permission gate. */
const receiptInScope = asyncHandler(async (req, res, next) => {
  await handoverService.assertReceiptScope(req.params.id, await permissionService.getReceiptScope(req.user));
  next();
});

router.use(authenticate);

const {query,withTransaction}=require('../providers/postgres/pool');
const {isUuid}=require('../providers/postgres/rowMapper');
const {HttpError}=require('../utils/httpError');
const basketAccess=[requirePermission('handover','create'),requirePermission('asset','read')];
router.get('/basket', ...basketAccess, asyncHandler(async(req,res)=>{
  const {rows}=await query(`SELECT a.id,a.asset_tag AS "assetTag",a.brand,a.model,a.category,a.notes,a.company_id AS "companyId"
    FROM handover_device_basket b JOIN assets a ON a.id=b.asset_id
    WHERE b.user_id=$1 AND a.status='In Stock' AND a.category NOT IN ('Network','Server')
    ORDER BY b.added_at,a.id`,[req.user.uid]);
  res.set('Cache-Control','no-store').json({success:true,data:rows});
}));
router.put('/basket/:id', ...basketAccess, asyncHandler(async(req,res)=>{
  const {id}=req.params;
  if(!isUuid(id)||typeof req.body?.selected!=='boolean')throw HttpError.badRequest('Invalid basket selection');
  const args=[req.user.uid,id];
  if(!req.body.selected){
    await query('DELETE FROM handover_device_basket WHERE user_id=$1 AND asset_id=$2',args);
  }else{
    await withTransaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[req.user.uid]);
      const result=await tx.query(`SELECT id FROM assets WHERE id=$1 AND status='In Stock'
        AND category NOT IN ('Network','Server') FOR SHARE`,[id]);
      if(!result.rowCount)throw HttpError.conflict('Device unavailable');
      const {rows}=await tx.query('SELECT count(*) AS n FROM handover_device_basket WHERE user_id=$1 AND asset_id<>$2',args);
      if(Number(rows[0].n)>=100)throw HttpError.conflict('Basket limit: 100');
      await tx.query('INSERT INTO handover_device_basket(user_id,asset_id) VALUES($1,$2) ON CONFLICT DO NOTHING',args);
    });
  }
  res.json({success:true,data:true});
}));

const verification = require('../providers/postgres/verificationService');
router.use('/verification', requireCapability('employee','read'), asyncHandler(async (req,res,next) => {
  const scope = await permissionService.getReceiptScope(req.user);
  req.verificationScope = scope && await permissionService.scopeDepartments(scope);
  next();
}));
router.post('/verification/:id/decision',requirePermission('handover','update'),asyncHandler(async(req,res)=>{
  res.json({success:true,data:await verification.decide(req.params.id,req.body,req.user,req.verificationScope)});
}));
router.post('/verification/:id/remind',requirePermission('handover','update'),asyncHandler(async(req,res)=>{
  const data=await verification.remind(req.params.id,req.verificationScope,req.body?.channel || 'app');
  res.json({success:true,data});
}));
router.post('/verification/review',requirePermission('handover','update'),asyncHandler(async(req,res)=>{
  res.json({success:true,data:await verification.closeReview(req.body?.ids,req.user,req.verificationScope)});
}));
router.get('/verification', requirePermission('handover','read'), asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.dashboard(req.verificationScope)});
}));
router.get('/verification/:id', requirePermission('handover','read'), asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.detail(req.params.id,req.verificationScope)});
}));
router.post('/verification/preview', requirePermission('handover','update'), asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.start(req.body,req.user,req.verificationScope,false,true)});
}));
router.post('/verification', requirePermission('handover','update'), asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.start(req.body,req.user,req.verificationScope)});
}));
router.put('/verification/:id', requirePermission('handover','update'), asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.setChannel(req.params.id,req.body?.channel,req.verificationScope)});
}));
router.delete('/verification/:id', requirePermission('handover','update'), asyncHandler(async (req,res) => {
  res.json({success:true,data:await verification.stop(req.params.id,req.verificationScope)});
}));

/**
 * POST /api/handovers — execute the atomic Handover Basket transaction. İzin: handover:create
 * Body: { employeeId, documentType: "single"|"separate",
 *         items: [{ assetId, conditionNote }],
 *         lines?: [{ lineId, conditionNote }],
 *         templateId?: string }
 * 409 with a conflict list if any asset is not In Stock or any line is already assigned.
 */
router.post('/', requirePermission('handover', 'create'), asyncHandler(async (req, res) => {
  const receipt = await handoverService.executeHandover(req.body, req.user);
  try {
    const { notificationService, webhookService } = require('../services');
    notificationService.notifyHandoverCompleted(receipt).catch(() => {});
    // Never put ackToken on the wire to third parties — it is a bearer secret.
    webhookService.emit('handover.completed', {
      handoverId: receipt.handoverId,
      employee: receipt.employee,
      itemCount: receipt.itemCount,
      ackPending: !!receipt.ackToken,
    }).catch(() => {});
  } catch { /* optional */ }
  res.status(201).json({ success: true, data: receipt });
}));

/** GET /api/handovers — recent receipts. İzin: handover:read */
router.get('/', requirePermission('handover', 'read'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handoverService.listHandovers({
    ...req.query, departments: await permissionService.getReceiptScope(req.user),
  }) });
}));

/** GET /api/handovers/:id/ack-link — staff-only token for employee acknowledgement URL. */
router.get('/:id/ack-link', requirePermission('handover', 'update'), receiptInScope, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handoverService.getAckLink(req.params.id) });
}));

router.get('/:id/evidence',requirePermission('handover','read'),requireCapability('employee','read'),receiptInScope,asyncHandler(async(req,res)=>{
  const pdf=await require('../utils/receiptEvidence').evidence(req.params.id,null,req.query.lang);
  res.set({'Content-Type':'application/pdf','Cache-Control':'no-store','Content-Disposition':'attachment; filename="HF-'+req.params.id+'-evidence.pdf"'}).send(pdf);
}));

/** GET /api/handovers/:id/pdf — download the receipt as a real PDF file. İzin: handover:read */
router.get('/:id/pdf', requirePermission('handover', 'read'), receiptInScope, asyncHandler(async (req, res) => {
  const { buildReceiptPdf } = require('../utils/handoverArchive');
  const lang = String(req.query.lang || '').slice(0, 5);
  const templateId = req.query.templateId ? String(req.query.templateId).slice(0, 64) : undefined;
  const { buffer, filename } = await buildReceiptPdf(
    req.params.id,
    req.user.username || req.user.email,
    lang || undefined,
    templateId
  );
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', require('../utils/contentDisposition').contentDisposition(filename));
  res.send(buffer);
}));

/** GET /api/handovers/:id — one receipt, feeds the Print Preview. İzin: handover:read */
router.get('/:id', requirePermission('handover', 'read'), receiptInScope, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await handoverService.getHandover(req.params.id) });
}));

module.exports = router;
