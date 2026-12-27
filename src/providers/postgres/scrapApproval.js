/**
 * Scrapping hardware, from whichever screen it is asked for, goes through the
 * `asset_scrap` approval policy. When the policy applies the change is deferred:
 * a request is opened and offboardService.replayApproved() performs the disposal
 * once the chain signs off.
 */
'use strict';

const { query, withTransaction } = require('./pool');
const { isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const approvalService = require('./approvalService');

/**
 * @param {object} asset  id, asset_tag, serial_number, status, current_employee_id
 * @param {object} user   the operator
 * @param {{ note?: string, sale?: object, repair?: {logId:string, cost?:number, resolutionNote?:string} }} [extra]
 * @returns {Promise<object|null>} pending-approval payload, or null to proceed
 */
async function requestScrap(asset, user, { note, sale, repair } = {}) {
  // Route through the acting user's own manager chain; fall back to the current
  // holder when the operator has no employee twin.
  const email = String((user && user.email) || '').trim().toLowerCase();
  let requesterEmployeeId = asset.current_employee_id || null;
  if (email) {
    const me = await query('SELECT id FROM employees WHERE lower(email) = $1 LIMIT 1', [email]);
    if (me.rows[0]) requesterEmployeeId = me.rows[0].id;
  }

  const ap = await approvalService.createRequest({
    type: 'asset_scrap',
    prepare: !!repair,
    requesterEmployeeId,
    requesterName: (user && (user.username || user.email)) || null,
    payload: {
      assetId: asset.id,
      saleSnapshot: {
        status: asset.status, holder: asset.current_employee_id, tag: asset.asset_tag, serial: asset.serial_number,
      },
      sale,
      note,
      repair,
      itUser: { uid: user.uid, username: user.username, email: user.email },
    },
    resourceRef: asset.id,
    summary: `Scrap ${asset.asset_tag}`,
  });
  if (!ap.required) return null;
  if (!repair) return { pendingApproval: true, request: ap.request };

  // Same locks, same order as closeRepair(): the repair cannot be closed while its
  // request is being filed, nor two requests be filed for it at once.
  const request = await withTransaction(async (t) => {
    const log = await t.query(
      'SELECT 1 FROM maintenance_logs WHERE id = $1 AND return_date IS NULL FOR UPDATE', [repair.logId]
    );
    const { rows: [now] } = await t.query(
      'SELECT status, current_employee_id FROM assets WHERE id = $1 FOR UPDATE', [asset.id]
    );
    if (!log.rowCount || !now || now.status !== asset.status || now.current_employee_id !== asset.current_employee_id) {
      throw HttpError.conflict('The repair changed — reload and try again');
    }
    const pending = await t.query(
      `SELECT 1 FROM approval_requests
        WHERE type IN ('asset_sale', 'asset_scrap') AND resource_ref = $1 AND status = 'pending'`,
      [asset.id]
    );
    if (pending.rowCount) throw HttpError.conflict('Disposal approval already pending');
    return ap.insert(t.query.bind(t));
  });
  await approvalService.announceStep(request);
  return { pendingApproval: true, request };
}

/** The disposal statuses ('Scrap', 'Sold') that need sign-off under the current policy. */
async function statusesNeedingApproval() {
  const { enabled, policy } = await approvalService.getConfig();
  const required = (type) => enabled && Array.isArray(policy[type]) && policy[type].length > 0;
  return [required('asset_scrap') && 'Scrap', required('asset_sale') && 'Sold'].filter(Boolean);
}

/**
 * Closing a repair as "beyond repair" is a scrap too. The repair stays open while
 * the request is pending; approving it closes the repair with this cost and note.
 */
async function requestRepairScrap(logId, { cost, resolutionNote } = {}, user) {
  if (!isUuid(logId)) return null;
  const { rows: [asset] } = await query(
    `SELECT a.id, a.asset_tag, a.serial_number, a.status, a.current_employee_id
       FROM maintenance_logs m JOIN assets a ON a.id = m.asset_id
      WHERE m.id = $1 AND m.return_date IS NULL AND a.status = 'In Repair'`,
    [logId]
  );
  if (!asset) return null; // closeRepair() explains what is wrong
  return requestScrap(asset, user, {
    note: resolutionNote,
    repair: { logId, cost, resolutionNote },
  });
}

module.exports = { requestScrap, requestRepairScrap, statusesNeedingApproval };
