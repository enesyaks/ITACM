/** Maintenance service (postgres) — repair lifecycle, transactional. */
const { query, withTransaction } = require('./pool');
const { mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

const REPAIRABLE = new Set(['In Stock', 'Assigned']);

function repairCost(value) {
  const cost = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (!Number.isFinite(cost) || cost < 0 || cost > 9999999999.99) {
    throw HttpError.badRequest('Repair cost must be a non-negative amount', { code: 'not_negative', field: 'cost' });
  }
  return cost;
}

async function sendToRepair({ assetId, serviceCompany, issueDescription, cost = 0 }, itUser) {
  if (!assetId || !serviceCompany || !issueDescription) {
    throw HttpError.badRequest('assetId, serviceCompany and issueDescription are required');
  }
  if (!isUuid(assetId)) throw HttpError.notFound(`Asset ${assetId} not found`);

  return withTransaction(async (t) => {
    const { rows } = await t.query('SELECT * FROM assets WHERE id = $1 FOR UPDATE', [assetId]);
    const asset = rows[0];
    if (!asset) throw HttpError.notFound(`Asset ${assetId} not found`);
    if (asset.status === 'In Repair') throw HttpError.conflict(`Asset ${asset.asset_tag} is already in repair`);
    if (asset.status === 'Scrap') throw HttpError.conflict(`Asset ${asset.asset_tag} is scrapped and cannot be repaired`);

    if (!REPAIRABLE.has(asset.status)) {
      throw HttpError.conflict('Only in-stock or assigned equipment can be repaired');
    }

    const previousEmployee = asset.current_employee_id
      ? { id: asset.current_employee_id, fullName: asset.current_employee_name }
      : null;

    const logRes = await t.query(
      `INSERT INTO maintenance_logs
         (asset_id, asset_tag, service_company, issue_description, cost, previous_status, previous_employee, company_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8) RETURNING id`,
      [assetId, asset.asset_tag, serviceCompany, issueDescription, repairCost(cost),
       asset.status, previousEmployee ? JSON.stringify(previousEmployee) : null, asset.company_id]
    );

    await t.query(
      `UPDATE assets SET status = 'In Repair', updated_at = now() WHERE id = $1`,
      [assetId]
    );

    await t.query(
      `INSERT INTO asset_history
         (asset_id, asset_tag, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
       VALUES ($1, $2, $3, $4, 'sent_to_repair', $5, $6, $7)`,
      [assetId, asset.asset_tag, asset.current_employee_id, asset.current_employee_name,
       `${serviceCompany}: ${issueDescription}`, itUser.uid, itUser.username || itUser.email]
    );

    return { id: logRes.rows[0].id, assetId, assetTag: asset.asset_tag, status: 'In Repair' };
  });
}

async function closeRepair(logId, { cost, resolutionNote, scrap = false } = {}, itUser) {
  if (!isUuid(logId)) throw HttpError.notFound(`Maintenance log ${logId} not found`);

  return withTransaction(async (t) => {
    const logRes = await t.query('SELECT * FROM maintenance_logs WHERE id = $1 FOR UPDATE', [logId]);
    const log = logRes.rows[0];
    if (!log) throw HttpError.notFound(`Maintenance log ${logId} not found`);
    if (log.return_date) throw HttpError.conflict('This maintenance log is already closed');

    const assetRes = await t.query('SELECT * FROM assets WHERE id = $1 FOR UPDATE', [log.asset_id]);
    if (!assetRes.rows[0]) throw HttpError.notFound(`Asset ${log.asset_id} not found`);

    // "Beyond repair" was already reported and is being decided. Closing it now, with
    // any outcome, would leave the approver deciding on a repair that is over. The
    // second test covers requests opened from the device screen before that was refused.
    const pending = await t.query(
      `SELECT 1 FROM approval_requests
        WHERE type = 'asset_scrap' AND status = 'pending' AND resource_ref = $1
          AND (payload->'repair'->>'logId' = $2 OR payload->'saleSnapshot'->>'status' = 'In Repair')`,
      [String(log.asset_id), String(logId)]
    );
    if (pending.rowCount) {
      throw HttpError.conflict('A scrap approval is pending for this repair — it must be decided or withdrawn first');
    }

    // Older versions could open repairs on sold or reserved assets. Never
    // silently turn those or a stale repair into available inventory.
    if (assetRes.rows[0].status !== 'In Repair' || !REPAIRABLE.has(log.previous_status)) {
      throw HttpError.conflict('Review the current and previous asset status before closing this repair');
    }
    // The asset row knows who holds the device now: offboarding may have returned
    // or transferred it while it was away. Someone who has left gets nothing back.
    const holderId = log.previous_status === 'Assigned' ? assetRes.rows[0].current_employee_id : null;
    const holder = holderId
      ? (await t.query('SELECT id, full_name, status FROM employees WHERE id = $1', [holderId])).rows[0]
      : null;
    const restoredStatus = scrap ? 'Scrap' : holder?.status === 'Active' ? 'Assigned' : 'In Stock';

    await t.query(
      `UPDATE maintenance_logs SET return_date = now(),
              cost = COALESCE($2, cost), resolution_note = COALESCE($3, resolution_note)
       WHERE id = $1`,
      [logId, cost !== undefined ? repairCost(cost) : null, resolutionNote || null]
    );

    await t.query(
      `UPDATE assets SET status = $2, current_employee_id = $3, current_employee_name = $4,
              updated_at = now() WHERE id = $1`,
      [log.asset_id, restoredStatus,
       restoredStatus === 'Assigned' ? holder.id : null,
       restoredStatus === 'Assigned' ? holder.full_name : null]
    );

    // Scrap (or return to stock) while previously assigned → free the employee slot.
    if (holder && restoredStatus !== 'Assigned') {
      await t.query(
        'UPDATE employees SET active_asset_count = GREATEST(active_asset_count - 1, 0) WHERE id = $1',
        [holder.id]
      );
    }

    await t.query(
      `INSERT INTO asset_history
         (asset_id, asset_tag, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
       VALUES ($1, $2, $3, $4, 'returned', $5, $6, $7)`,
      [log.asset_id, log.asset_tag, holder ? holder.id : null,
       holder ? holder.full_name : null,
       scrap
         ? `Scrapped after repair. ${resolutionNote || ''}`.trim()
         : `Returned from ${log.service_company}. ${resolutionNote || ''}`.trim(),
       itUser.uid, itUser.username || itUser.email]
    );

    return { id: logId, assetId: log.asset_id, assetTag: log.asset_tag, status: restoredStatus };
  });
}

/** Append a progress note to a repair log; also lands in the asset's history. */
async function addRepairNote(logId, { note }, itUser) {
  if (!note || !String(note).trim()) throw HttpError.badRequest('note is required');
  if (!isUuid(logId)) throw HttpError.notFound(`Maintenance log ${logId} not found`);

  return withTransaction(async (t) => {
    const res = await t.query('SELECT * FROM maintenance_logs WHERE id = $1 FOR UPDATE', [logId]);
    const log = res.rows[0];
    if (!log) throw HttpError.notFound(`Maintenance log ${logId} not found`);

    const entry = {
      note: String(note).trim(),
      by: itUser.username || itUser.email,
      byUid: itUser.uid,
      at: new Date().toISOString(),
    };
    await t.query(
      `UPDATE maintenance_logs SET progress_notes = progress_notes || $2::jsonb WHERE id = $1`,
      [logId, JSON.stringify([entry])]
    );
    await t.query(
      `INSERT INTO asset_history
         (asset_id, asset_tag, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
       VALUES ($1, $2, $3, $4, 'repair_update', $5, $6, $7)`,
      [log.asset_id, log.asset_tag,
       log.previous_employee ? log.previous_employee.id : null,
       log.previous_employee ? log.previous_employee.fullName : null,
       `${log.service_company}: ${entry.note}`, itUser.uid, itUser.username || itUser.email]
    );
    return { id: logId, assetTag: log.asset_tag, entry };
  });
}

async function listMaintenanceLogs({ open, assetId, companyId, limit = 100, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (assetId) {
    if (!isUuid(assetId)) return [];
    params.push(assetId);
    where.push(`asset_id = $${params.length}`);
  }
  if (open === 'true' || open === true) where.push('return_date IS NULL');
  // Attribute repairs to the asset's current company, like inventory reports.
  if (companyId) {
    if (companyId === 'none') {
      where.push('asset_id IN (SELECT id FROM assets WHERE company_id IS NULL)');
    } else {
      if (!isUuid(companyId)) return [];
      params.push(companyId);
      where.push(`asset_id IN (SELECT id FROM assets WHERE company_id = $${params.length})`);
    }
  }
  const start = Number(offset);
  params.push(Math.min(Number(limit) || 100, 2000), Number.isSafeInteger(start) && start > 0 ? start : 0);

  const { rows } = await query(
    `SELECT * FROM maintenance_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY sent_date DESC, id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return mapRows(rows);
}

async function getLog(id) {
  if (!isUuid(id)) throw HttpError.notFound(`Maintenance log ${id} not found`);
  const { rows } = await query('SELECT * FROM maintenance_logs WHERE id = $1', [id]);
  if (!rows[0]) throw HttpError.notFound(`Maintenance log ${id} not found`);
  return mapRows(rows)[0];
}

module.exports = { repairCost, sendToRepair, closeRepair, listMaintenanceLogs, addRepairNote, getLog };
