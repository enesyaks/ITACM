'use strict';
const { query, withTransaction } = require('./pool');
const { isUuid, mapRows } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const approvals = require('./approvalService');

function requireValue(ok, msg = 'Invalid purchase details') {
  if (!ok) throw HttpError.badRequest(msg);
}
function amount(value) {
  const n = Number(value);
  requireValue(Number.isFinite(n) && n > 0 && n < 1e12 && /^\d+(\.\d{1,2})?$/.test(String(value)));
  return n;
}
function currency(value) {
  const code = String(value || '').toUpperCase();
  requireValue(Intl.supportedValuesOf('currency').includes(code), 'Invalid currency');
  return code;
}
async function list() {
  const { rows } = await query(`SELECT p.*,a.status AS approval_status,e.full_name AS requester
    FROM purchase_drafts p LEFT JOIN approval_requests a ON a.id=p.approval_id LEFT JOIN employees e ON e.id=p.requester_id
    WHERE p.cancelled_at IS NULL ORDER BY p.received_at NULLS FIRST,p.created_at DESC`);
  const budgets = await query(`SELECT b.*,coalesce(sum((p.quotes->p.selected->>'total')::numeric),0) AS committed
    FROM purchase_budgets b LEFT JOIN purchase_drafts p ON p.department=b.department
     AND extract(year FROM p.ordered_at)=b.fiscal_year AND p.quotes->p.selected->>'currency'=b.currency
    GROUP BY b.department,b.fiscal_year,b.currency ORDER BY b.fiscal_year DESC,b.department,b.currency`);
  return { items: mapRows(rows), budgets: mapRows(budgets.rows) };
}
// Quotes are append-only. Resolve the manager before holding a connection for the
// transaction, then check the current draft state under the row lock.
async function prepareSubmission(input) {
  const { id } = input;
  const index = Number(input.index);
  requireValue(/^\d+$/.test(String(input.index)) && Number.isInteger(index) && isUuid(input.requester));
  const {
    rows: [p],
  } = await query('SELECT item,quantity,quotes FROM purchase_drafts WHERE id=$1', [id]);
  requireValue(p?.quotes[index]);
  const {
    rows: [emp],
  } = await query("SELECT id,full_name,department FROM employees WHERE id=$1 AND status='Active'", [
    input.requester,
  ]);
  requireValue(emp, 'Select an active requester');
  const q = p.quotes[index];
  const plan = await approvals.createRequest({
    type: 'purchase_request',
    requesterEmployeeId: emp.id,
    requesterName: emp.full_name,
    levels: ['manager'],
    resourceRef: 'PO-' + id.slice(0, 8),
    payload: { purchaseId: id },
    summary: `${p.quantity} × ${p.item} · ${q.vendor} · ${q.total} ${q.currency}`,
    prepare: true,
  });
  requireValue(plan.insert, 'Enable approvals and assign an active manager first');
  return { plan, index, emp };
}

async function change(input) {
  const { action, id } = input;
  if (action === 'create') {
    const item = String(input.item || '').trim();
    requireValue(
      item.length &&
        item.length <= 160 &&
        Number.isInteger(+input.quantity) &&
        +input.quantity > 0 &&
        +input.quantity <= 1000000
    );
    const { rows } = await query('INSERT INTO purchase_drafts(item,quantity) VALUES($1,$2) RETURNING id', [
      item,
      input.quantity,
    ]);
    return rows[0];
  }
  if (action === 'budget') {
    const year = Number(input.year);
    requireValue(Number.isInteger(year) && year >= 2000 && year <= 2200);
    const result = await query(
      `INSERT INTO purchase_budgets(department,fiscal_year,currency,amount)
       SELECT name,$2,$3,$4 FROM departments WHERE name=$1
       ON CONFLICT(department,fiscal_year,currency) DO UPDATE SET amount=EXCLUDED.amount`,
      [input.department, year, currency(input.currency), amount(input.amount)]
    );
    requireValue(result.rowCount, 'Unknown department');
    return { saved: true };
  }
  requireValue(isUuid(id));
  const prepared = action === 'submit' ? await prepareSubmission(input) : null;
  let request;
  await withTransaction(async (c) => {
    const {
      rows: [p],
    } = await c.query(
      `SELECT p.*,a.status FROM purchase_drafts p LEFT JOIN approval_requests a
      ON a.id=p.approval_id WHERE p.id=$1 FOR UPDATE OF p`,
      [id]
    );
    requireValue(p && !p.received_at && !p.cancelled_at, 'This purchase is no longer open');
    const draft = !p.approval_id || ['rejected', 'cancelled'].includes(p.status);
    if (action === 'cancel') {
      requireValue(draft);
      await c.query('UPDATE purchase_drafts SET cancelled_at=now() WHERE id=$1', [id]);
    } else if (action === 'quote') {
      const vendor = String(input.vendor || '').trim();
      requireValue(draft && vendor.length && vendor.length <= 120 && p.quotes.length < 40);
      const quote = { vendor, total: amount(input.total), currency: currency(input.currency) };
      await c.query('UPDATE purchase_drafts SET quotes=quotes||$2::jsonb WHERE id=$1', [
        id,
        JSON.stringify([quote]),
      ]);
    } else if (action === 'submit') {
      requireValue(draft);
      const { plan, index, emp } = prepared;
      request = await plan.insert(c.query.bind(c));
      await c.query(
        `UPDATE purchase_drafts SET selected=$2,approval_id=$3,requester_id=$4,department=$5 WHERE id=$1`,
        [id, index, request.id, emp.id, emp.department]
      );
    } else if (action === 'order') {
      requireValue(p.status === 'approved' && !p.ordered_at, 'Manager approval is required');
      await c.query('UPDATE purchase_drafts SET ordered_at=now() WHERE id=$1', [id]);
    } else if (action === 'receive') {
      const invoice = String(input.invoice || '').trim();
      requireValue(p.status === 'approved' && p.ordered_at && invoice.length > 0 && invoice.length <= 160);
      let asset = null;
      if (p.consumable_id) {
        await c.query('UPDATE consumables SET total_stock=total_stock+$2 WHERE id=$1', [
          p.consumable_id,
          p.quantity,
        ]);
      } else if (input.assetTag) {
        asset = (await c.query('SELECT id FROM assets WHERE asset_tag=$1', [input.assetTag.trim()])).rows[0];
        requireValue(asset, 'Unknown asset tag');
        if (input.warranty)
          await c.query('UPDATE assets SET warranty_end_date=coalesce(warranty_end_date,$2) WHERE id=$1', [
            asset.id,
            input.warranty,
          ]);
      }
      await c.query(
        `UPDATE purchase_drafts SET received_at=now(),invoice_ref=$2,asset_id=$3,warranty_end=$4 WHERE id=$1`,
        [id, invoice, asset?.id || null, input.warranty || null]
      );
    } else throw HttpError.badRequest('Unknown purchase action');
  });
  if (request) await approvals.announceStep(request);
  return { id };
}
module.exports = { list, change };
