const router = require('express').Router();
const { authenticate, requireAnyPermission } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { assetService, permissionService, webhookService } = require('../services');
const { HttpError } = require('../utils/httpError');
const { redactCosts, gateCostWrite } = require('../utils/financialAccess');
const { query: dbQuery } = require('../providers/postgres/pool');
const { requestScrap } = require('../providers/postgres/scrapApproval');

router.use(authenticate);
const lifecycle=require('../providers/postgres/lifecycle');
const lifecycleAccess=(req,res,next)=>{
 if(req.user.role!=='Owner' && (req.user.role!=='Admin'||(req.user.permissionGroupId&&req.user.permissionGroupId!==permissionService.SYSTEM_GROUPS.ADMIN)||Object.keys(req.user.customConstraints||{}).length))return next(HttpError.forbidden('Lifecycle manager required'));
 res.set('Cache-Control','no-store');next();
};
const renewalAccess=require('../providers/postgres/renewalAccess');
router.get('/renewals/access',lifecycleAccess,asyncHandler(async(req,res)=>{
 res.json({success:true,data:await renewalAccess.settings(req.user)});
}));
router.post('/renewals/access',lifecycleAccess,asyncHandler(async(req,res)=>{
 await renewalAccess.grant(req.user,req.body||{});
 res.json({success:true,data:{ok:true}});
}));
router.post('/renewals/budget',lifecycleAccess,asyncHandler(async(req,res)=>{
 await renewalAccess.requireAccess(req.user);
 const data=await require('../providers/postgres/procurementService').change({...req.body,action:'budget'},req.user);
 res.json({success:true,data});
}));
router.get('/renewals/report',lifecycleAccess,asyncHandler(async(req,res)=>{
 const report=require('../providers/postgres/renewalReport');
 const data=await report.report(req.user,Number(req.query.year));
 res.json({success:true,data:req.query.xlsx==='1'?{body:await report.excel(data,String(req.query.lang||'en'))}:data});
}));
router.get('/renewals',lifecycleAccess,asyncHandler(async(req,res)=>res.json({success:true,data:await lifecycle.list(req.user,true)})));
router.post('/renewals',lifecycleAccess,asyncHandler(async(req,res)=>{
 await lifecycle.change({action:'price',id:req.body?.id,price:req.body?.price},req.user);
 res.json({success:true,data:{ok:true}})
}));
router.get('/lifecycle',lifecycleAccess,asyncHandler(async(req,res)=>res.json({success:true,data:await lifecycle.list(req.user)})));
router.post('/lifecycle',lifecycleAccess,require('express').json({limit:'12mb'}),asyncHandler(async(req,res)=>{
 if(req.body?.action==='price')throw HttpError.notFound('Unknown action');
 if(req.body?.action==='return' && !(await permissionService.checkPermission(req.user,'asset','unassign',{})))throw HttpError.forbidden('Return permission required');
 await lifecycle.change(req.body||{},req.user);
 res.json({success:true,data:{ok:true}})
}));
router.get('/lifecycle/:id/pdf',lifecycleAccess,asyncHandler(async(req,res)=>res.json({success:true,data:{body:await lifecycle.certificate(req.params.id)}})));
router.get('/lifecycle/:id',lifecycleAccess,asyncHandler(async(req,res)=>{
 const {rows:[file]}=await dbQuery("SELECT mime,evidence FROM asset_wipes WHERE id=$1 AND evidence IS NOT NULL",[req.params.id]);
 if(!file)throw HttpError.notFound('Evidence missing');
 res.json({success:true,data:{mime:file.mime,body:file.evidence.toString('base64')}})
}));


/**
 * Disposing of hardware (sell / scrap) is the one asset edit that can require
 * sign-off. When policy asks for it the change is deferred: an approval request
 * is opened and offboardService.replayApproved() performs the disposal once the
 * chain signs off. Without this the policy was declared but never enforced.
 *
 * @returns {Promise<object|null>} pending-approval payload, or null to proceed
 */
const sales=require('../providers/postgres/saleFlow');
router.get('/:id/sale-options',requireAnyPermission([['asset','sell']],getAssetContext),asyncHandler(async(req,res)=>{
  res.json({success:true,data:await sales.options(req.params.id,req.user)});
}));
async function disposalApprovalGate(req) {
  // Until the data is verified as wiped the database refuses this; asking for an approval first would only delay it.
  if (['Sold', 'Scrap'].includes(req.body?.status)) {
    const { rows: [wipe] } = await dbQuery(
      "SELECT state, purpose FROM asset_wipes WHERE asset_id::text = $1 AND state NOT IN ('cancelled','closed')", [req.params.id]);
    if (wipe && (wipe.state !== 'verified' || wipe.purpose !== req.body.status))
      throw HttpError.conflict('Pending disposal review', { code: 'disposal_pending' });
  }
  if(req.body?.status==='Sold')return sales.submit(req.params.id,req.user,req.body);
  const next = req.body && req.body.status;
  if (next !== 'Scrap') return null;

  const { rows } = await dbQuery(
    'SELECT id, asset_tag, serial_number, status, current_employee_id FROM assets WHERE id = $1',
    [req.params.id]
  );
  const asset = rows[0];
  if (!asset || asset.status === next) return null; // nothing to approve

  // In repair: only closing the repair may scrap it, so there is nothing to
  // approve here — updateAsset() refuses with the reason.
  if (asset.status === 'In Repair') {
    const open = await dbQuery('SELECT 1 FROM maintenance_logs WHERE asset_id = $1 AND return_date IS NULL LIMIT 1', [asset.id]);
    if (open.rowCount) return null;
  }
  return requestScrap(asset, req.user, { note: req.body.note, sale: req.body.sale });
}

/**
 * Context helper: asset id'den departman/lokasyon/kategori bilgisini çıkarır.
 * IAM constraint kontrolü için kullanılır.
 */
async function getAssetContext(req) {
  const id = req.params.id || req.body?.id;
  if (!id) return {};
  try {
    const asset = await assetService.getAsset(id);
    // `asset.department` is the holder's, shown in the lists. It is not passed on
    // here: a department-bound grant on devices stays closed, as it always was.
    return {
      location: asset.location,
      category: asset.category,
      cost: asset.purchase_cost,
    };
  } catch {
    return {};
  }
}

/**
 * Context helper: POST body'sinden kısıtlama bilgisi çıkarır.
 */
function getBodyContext(req) {
  const body = req.body || {};
  return {
    department: body.department,
    location: body.location,
    category: body.category,
    cost: body.purchase_cost,
  };
}

async function assetCaps(user) {
  const check = (action) => permissionService.checkPermission(user, 'asset', action);
  const [read, create, update, manage, unassign, assign] = await Promise.all([
    check('read'), check('create'), check('update'), check('manage'), check('unassign'), check('assign'),
  ]);
  // create/update ≠ list. Listing needs read | manage | assign | unassign.
  const canWrite = !!(manage || create || update);
  // A location-constrained read is not an unrestricted read. Keep the
  // server-side predicate separate from any user-supplied location filter.
  const scoped = !read && !manage && !unassign && !assign && user.permissionGroupId
    ? await Promise.all(['location', 'company'].map(type => permissionService.getConstraintScope(user, 'asset', 'read', type))) : [];
  const [offices, companies] = scoped;
  const readCompanies = companies?.length ? companies.map(x => x.toLowerCase()) : null;
  const readLocations = offices?.length ? offices.map(x => x.toLowerCase()) : null;
  const canList = !!(read || manage || unassign || assign || readLocations || readCompanies);
  const fullInventory = !!(read || manage);
  const unassignScopeOnly = !!(unassign && !assign && !fullInventory);
  const assignScopeOnly = !!(assign && !unassign && !fullInventory);
  const assignUnassignScopeOnly = !!(assign && unassign && !fullInventory);
  let forcedStatuses = null;
  if (unassignScopeOnly) forcedStatuses = ['In Stock'];
  else if (assignScopeOnly) forcedStatuses = ['Assigned'];
  else if (assignUnassignScopeOnly) forcedStatuses = ['In Stock', 'Assigned'];
  return {
    read, create, update, manage, unassign, assign,
    canWrite,
    canManage: canWrite, // write surface alias
    canList, readLocations, readCompanies,
    fullInventory,
    unassignScopeOnly,
    assignScopeOnly,
    assignUnassignScopeOnly,
    forcedStatuses,
  };
}

function assertAssetInScope(caps, asset) {
  if ((caps.readLocations || caps.readCompanies)
      && !caps.readLocations?.includes(String(asset.location || '').toLowerCase())
      && !caps.readCompanies?.includes(asset.companyId)) {
    throw HttpError.forbidden('Asset outside your inventory scope');
  }
  if (!caps.forcedStatuses) return;
  if (!caps.forcedStatuses.includes(asset.status)) {
    throw HttpError.forbidden(
      `Access denied: your asset scope only includes ${caps.forcedStatuses.join(' / ')}`
    );
  }
}

/** GET /api/assets — Hardware Inventory table.
 *  İzin: asset:read | manage | unassign | assign  (create/update alone do NOT list)
 *  Scoped (no read/manage):
 *    unassign → In Stock | assign → Assigned | both → In Stock + Assigned
 *  Query: sort=assetTag|brand|category|serialNumber|mac|location|status
 *         order=asc|desc
 */
router.get('/', asyncHandler(async (req, res) => {
  const caps = await assetCaps(req.user);
  if (!caps.canList) {
    throw HttpError.forbidden('Access denied: insufficient permissions for asset:read');
  }
  const query = { ...req.query };
  if (caps.forcedStatuses) {
    query.status = caps.forcedStatuses.join(',');
  }
  const list = await assetService.listAssets(query, caps.readLocations, caps.readCompanies);
  if (query.includeFields === '1' && caps.read && await permissionService.checkPermission(req.user, 'integration', 'read')) {
    const values = await require('../providers/postgres/customFieldService').assetValues(list.items.map(a => a.id));
    for (const item of list.items) item.customFields = values.get(item.id) || {};
  }
  res.json({ success: true, data: await redactCosts(req.user, 'asset', list) });
}));

/** GET /api/assets/summary?categories= — totals for the cards above the hardware list. İzin: as the list */
router.get('/summary', asyncHandler(async (req, res) => {
  const caps = await assetCaps(req.user);
  if (!caps.canList) throw HttpError.forbidden('Access denied: insufficient permissions for asset:read');
  res.json({ success: true, data: await assetService.assetSummary({
    readLocations: caps.readLocations, readCompanies: caps.readCompanies, categories: req.query.categories, status: caps.forcedStatuses?.join(','),
  }) });
}));

/** GET /api/assets/next-tag — preview of the next auto-assigned tag. İzin: asset:create */
router.get('/next-tag', requireAnyPermission([['asset', 'create']]), asyncHandler(async (req, res) => {
  res.json({ success: true, data: { nextTag: await assetService.nextAssetTag() } });
}));

/** GET /api/assets/:id — asset detail + audit history. */
router.get('/:id', asyncHandler(async (req, res) => {
  const caps = await assetCaps(req.user);
  if (!caps.canList) {
    throw HttpError.forbidden('Access denied: insufficient permissions for asset:read');
  }
  const asset = await assetService.getAsset(req.params.id);
  assertAssetInScope(caps, asset);
  if(asset.status==='Reserved' && await permissionService.checkPermission(req.user,'onboarding','read')){
    const {rows}=await require('../providers/postgres/pool').query(`
      SELECT e.full_name AS "fullName",o.start_date::text AS "startDate"
      FROM onboarding_items i JOIN employee_onboardings o ON o.id=i.onboarding_id
      JOIN employees e ON e.id=o.employee_id
      WHERE i.asset_id=$1 AND o.status='scheduled' LIMIT 1`,[asset.id]);
    asset.reservation=rows[0]||null;
  }
  res.json({ success: true, data: await redactCosts(req.user, 'asset', asset) });
}));

/** GET /api/assets/:id/qr — server-generated QR code (PNG data URL, works offline). */
router.get('/:id/qr', asyncHandler(async (req, res) => {
  const caps = await assetCaps(req.user);
  if (!caps.canList) {
    throw HttpError.forbidden('Access denied: insufficient permissions for asset:read');
  }
  const asset = await assetService.getAsset(req.params.id);
  assertAssetInScope(caps, asset);
  const QRCode = require('qrcode');
  const dataUrl = await QRCode.toDataURL(asset.qrCodeString || asset.assetTag, {
    width: 260, margin: 1, errorCorrectionLevel: 'M',
  });
  res.json({ success: true, data: { assetTag: asset.assetTag, qrCodeString: asset.qrCodeString, dataUrl } });
}));

/** POST /api/assets — register hardware. İzin: asset:create */
router.post('/', requireAnyPermission([['asset', 'create']], getBodyContext), asyncHandler(async (req, res) => {
  await gateCostWrite(req.user, 'asset', req.body);
  const created = await assetService.createAsset(req.body, req.user);
  res.status(201).json({ success: true, data: await redactCosts(req.user, 'asset', created) });
}));

/** PUT /api/assets/:id — edit hardware. İzin: asset:update | manage */
router.put('/:id', requireAnyPermission([['asset', 'update'], ['asset', 'manage']], getAssetContext), asyncHandler(async (req, res) => {
  // Marking an asset Sold needs an explicit sell grant (or manage) — updating
  // other fields only needs asset:update. Custom groups must be given asset:sell
  // in the permission matrix; role-based Admin/Helpdesk get it via fallback.
  if (req.body && req.body.status === 'Sold') {
    const ctx = await getAssetContext(req);
    // Dedicated grant — manage does NOT imply sell (Owner + role fallback do).
    const canSell = await permissionService.checkPermission(req.user, 'asset', 'sell', ctx);
    if (!canSell) throw HttpError.forbidden('You do not have permission to sell (mark as Sold) assets');
  }
  await gateCostWrite(req.user, 'asset', req.body);
  const pending = await disposalApprovalGate(req);
  if (pending) return res.status(202).json({ success: true, data: pending });
  const updated = await assetService.updateAsset(req.params.id, req.body, req.user);
  // 'asset.updated' is an advertised webhook event; without this emit the
  // Integrations screen accepted subscriptions that never fired.
  webhookService.emit('asset.updated', {
    assetId: updated.id,
    assetTag: updated.assetTag,
    status: updated.status,
    category: updated.category,
    updatedBy: (req.user && (req.user.username || req.user.email)) || null,
  });
  res.json({ success: true, data: await redactCosts(req.user, 'asset', updated) });
}));

/** POST /api/assets/:id/return — Assigned → In Stock. İzin: asset:unassign | manage */
router.post('/:id/return', requireAnyPermission(
  [['asset', 'unassign'], ['asset', 'manage']],
  getAssetContext
), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await assetService.returnAsset(req.params.id, req.body, req.user) });
}));

module.exports = router;
