const express = require('express');
const router = express.Router();
const { authenticate, requireRole, requirePermission } = require('../middleware/auth');
const { asyncHandler } = require('../utils/asyncHandler');
const { importService } = require('../services');

router.use(authenticate);

/**
 * POST /api/import/inventory — Excel/CSV migration. İzin: asset:import (import = özel aksiyon).
 * Owner/Admin yetkisiyle birebir uyumlu.
 */
router.post(
  '/inventory',
  requirePermission('asset', 'import'),
  express.json({ limit: '12mb' }),
  asyncHandler(async (req, res) => {
    const { rows, dryRun, background } = req.body || {};
    if (background && !dryRun) {
      const job = await importService.enqueue(rows, req.user);
      res.status(202).json({ success: true, data: job });
      importService.drainQueue().catch((err) => console.warn('[import] worker:', err.message));
      return;
    }
    res.json({ success: true, data: await importService.importInventory(rows, { dryRun: !!dryRun }, req.user) });
  })
);

router.get(
  '/inventory/jobs',
  requirePermission('asset', 'import'),
  asyncHandler(async (req, res) => {
    const id = req.query.id || null;
    if (id && !require('../providers/postgres/rowMapper').isUuid(id))
      throw require('../utils/httpError').HttpError.badRequest('Invalid job id');
    res.json({ success: true, data: await importService.jobStatus(id, req.user) });
  })
);

module.exports = router;
