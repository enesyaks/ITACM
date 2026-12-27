/**
 * Scrapping hardware, from whichever screen it is asked for, goes through the
 * `asset_scrap` approval policy. When the policy applies the change is deferred:
 * a request is opened and offboardService.replayApproved() performs the disposal
 * once the chain signs off.
 */
'use strict';

const { query } = require('./pool');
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
  return ap.required ? { pendingApproval: true, request: ap.request } : null;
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
  const { rowCount } = await query(
    `SELECT 1 FROM approval_requests
      WHERE type IN ('asset_sale', 'asset_scrap') AND resource_ref = $1 AND status = 'pending'`,
    [asset.id]
  );
  if (rowCount) throw HttpError.conflict('Disposal approval already pending');
  return requestScrap(asset, user, {
    note: resolutionNote,
    repair: { logId, cost, resolutionNote },
  });
}

module.exports = { requestScrap, requestRepairScrap };
