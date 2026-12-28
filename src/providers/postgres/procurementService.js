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
  const { rows } = await query(`SELECT p.*,extract(year FROM coalesce(p.ordered_at,now()))::int AS budget_year,coalesce((SELECT json_agg(json_build_object('invoice',r.invoice,'units',r.units,'at',r.created_at,'tag',x.asset_tag)
      ORDER BY r.created_at DESC) FROM purchase_receipts r LEFT JOIN assets x ON x.id=r.asset_id WHERE r.draft_id=p.id),'[]'::json) AS receipts,a.status AS approval_status,a.approver_name,a.decision_note,e.full_name AS requester
    FROM purchase_drafts p LEFT JOIN approval_requests a ON a.id=p.approval_id LEFT JOIN employees e ON e.id=p.requester_id
    WHERE p.cancelled_at IS NULL ORDER BY p.received_at NULLS FIRST,p.created_at DESC`);
  const budgets = await query(`SELECT b.*,coalesce(sum((p.quotes->p.selected->>'total')::numeric)
      FILTER (WHERE p.ordered_at IS NOT NULL),0) AS committed,
    coalesce(sum((p.quotes->p.selected->>'total')::numeric)
      FILTER (WHERE p.ordered_at IS NULL AND a.status='approved'),0) AS approved_unordered
    FROM purchase_budgets b LEFT JOIN purchase_drafts p ON p.department=b.department
     AND p.cancelled_at IS NULL AND extract(year FROM coalesce(p.ordered_at,now()))=b.fiscal_year
     AND p.quotes->p.selected->>'currency'=b.currency
    LEFT JOIN approval_requests a ON a.id=p.approval_id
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
  const {rows:[policy]}=await query('SELECT rules FROM center_policy WHERE id=1');
  const levels=['manager',...new Set(policy.rules.filter(r=>r.currency===q.currency&&q.total>=r.amount&&(!r.department||emp.department===r.department)).map(r=>'emp:'+r.employee))];
  const preview=await approvals.previewChain(emp.id,levels);
  requireValue(preview.length===levels.length&&preview.every(s=>s.approvers.length),'The manager or a required approver is unavailable');
  if (input.action === 'preview') {
    requireValue((await approvals.getConfig()).enabled, 'Enable approvals and assign an active manager first');
    return { department: emp.department, steps: preview.map(step => step.approvers) };
  }
  const plan = await approvals.createRequest({
    type: 'purchase_request',
    requesterEmployeeId: emp.id,
    requesterName: emp.full_name,
    levels,
    resourceRef: 'PO-' + id.slice(0, 8),
    payload: { purchaseId: id,amount:q.total,snapshot:{item:p.item,quantity:p.quantity,...q} },
    summary: `${p.quantity} × ${p.item} · ${q.vendor} · ${q.total} ${q.currency}`,
    prepare: true,
  });
  requireValue(plan.insert, 'Enable approvals and assign an active manager first');
  return { plan, index, emp };
}

async function change(input, actor) {
  const { action, id } = input;
  if (action === 'create') {
    const item = typeof input.item === 'string' ? input.item.trim() : '';
    requireValue(
      item.length &&
        item.length <= 160 &&
        /^\d+$/.test(String(input.quantity)) && Number.isInteger(+input.quantity) &&
        +input.quantity > 0 &&
        +input.quantity <= 1000000
    );
    if (input.renewalAssetId != null) {
      requireValue(actor && require('./renewalAccess').manages(actor) && isUuid(input.renewalAssetId) && +input.quantity===1);
      const result=await query(`INSERT INTO purchase_drafts(item,quantity,renewal_asset_id)
        SELECT $1,1,id FROM assets WHERE id=$2 AND status NOT IN ('Sold','Scrap')
          AND EXISTS(SELECT FROM app_settings WHERE id=1 AND renewals_enabled)
        ON CONFLICT DO NOTHING RETURNING id`,[item,input.renewalAssetId]);
      requireValue(result.rowCount,'Renewal unavailable');
      return result.rows[0];
    }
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
  if (action === 'preview') return prepareSubmission(input);
  const prepared = action === 'submit' ? await prepareSubmission(input) : null;
  let request;
  await withTransaction(async (c) => {
    const {
      rows: [p],
    } = await c.query(
      `SELECT p.*,a.status,a.payload FROM purchase_drafts p LEFT JOIN approval_requests a
      ON a.id=p.approval_id WHERE p.id=$1 FOR UPDATE OF p`,
      [id]
    );
    requireValue(p && !p.received_at && !p.cancelled_at, 'This purchase is no longer open');
    const draft = !p.approval_id || ['rejected', 'cancelled'].includes(p.status);
    if(action==='revise'){
      requireValue(!p.ordered_at && p.status==='approved' && p.approval_id===input.approvalId);
      await c.query(`UPDATE approval_requests SET status='cancelled',history=history||$2::jsonb
        WHERE id=$1 AND status='approved'`,[p.approval_id,JSON.stringify([{decision:'cancelled',at:new Date(),note:'Purchase returned for revision'}])]);
      await c.query('UPDATE purchase_drafts SET selected=NULL,approval_id=NULL WHERE id=$1',[id]);
    } else if (action === 'cancel') {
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
      if (input.approvalId) requireValue(input.approvalId===p.approval_id, 'Purchase changed. Revise and request approval again.');
      const s=p.payload?.snapshot, q=p.quotes[p.selected];
      if(s)requireValue(s.item===p.item&&s.quantity===p.quantity&&s.vendor===q?.vendor&&s.total===q.total&&s.currency===q.currency,'Purchase changed. Revise and request approval again.');
      if(input.expected)requireValue(require('./itCalendar').validDate(input.expected));
      await c.query('UPDATE purchase_drafts SET ordered_at=now(),expected_delivery=$2 WHERE id=$1', [id,input.expected||null]);
    } else if (action === 'receive') {
      const invoice = typeof input.invoice==='string' ? input.invoice.trim() : '';
      requireValue(p.status === 'approved' && p.ordered_at && invoice.length > 0 && invoice.length <= 160);
      const left=p.quantity-p.received_quantity;
      const serials=input.serials;
      const units=Number(input.units??(serials?.length||left));
      requireValue(Number.isSafeInteger(units)&&units>0&&units<=left,'Invalid receipt quantity');
      if (input.warranty) requireValue(!p.consumable_id && require('./itCalendar').validDate(input.warranty));
      if(input.requestId){
        requireValue(isUuid(input.requestId));
        if((await c.query('SELECT 1 FROM purchase_receipts WHERE request_id=$1',[input.requestId])).rowCount)
          throw HttpError.conflict('Receipt already recorded');
      }
      let assets=[];
      if (p.consumable_id) {
        requireValue(!serials && !input.assetTag);
        await c.query('UPDATE consumables SET total_stock=total_stock+$2 WHERE id=$1',[p.consumable_id,units]);
      } else if (serials!==undefined) {
        requireValue(!input.assetTag && Array.isArray(serials) &&
          serials.length===units && units<=100 && serials.every(s=>typeof s==='string' &&
          s.trim().length>0 && !/^ITACPRO\|ASSET\|/i.test(s.trim()) && s.length<=128 && !/[\x00-\x1f\x7f]/.test(s)));
        const clean=serials.map(s=>s.trim());
        requireValue(new Set(clean.map(s=>s.toLowerCase())).size===units,'Duplicate serial');
        assets=await require('./assetService').receiveHardware(c,{...input,serials:clean},actor,p);
      } else {
        requireValue(typeof input.assetTag==='string' && input.assetTag.trim() && units===1,'Asset required');
        const asset=(await c.query('SELECT id,status,asset_tag,current_employee_id FROM assets WHERE asset_tag=$1 FOR UPDATE',[input.assetTag.trim()])).rows[0];
        requireValue(asset,'Unknown asset tag');
        requireValue(asset.status==='In Stock' && !asset.current_employee_id && asset.id!==p.renewal_asset_id &&
          !(await c.query("SELECT 1 FROM asset_wipes WHERE asset_id=$1 AND state NOT IN ('cancelled','closed') UNION ALL SELECT 1 FROM loan_slots WHERE asset_id=$1 AND cancelled_by IS NULL AND ends>=current_date",[asset.id])).rowCount,'Asset unavailable');
        requireValue(!(await c.query('SELECT 1 FROM purchase_receipts WHERE asset_id=$1',[asset.id])).rowCount,'Asset already received');
        if(input.warranty) await c.query('UPDATE assets SET warranty_end_date=coalesce(warranty_end_date,$2) WHERE id=$1',[asset.id,input.warranty]);
        assets=[{id:asset.id,assetTag:asset.asset_tag}];
      }
      await require('./assetService').recordPurchaseCost(c,assets,
        {order:p,first:p.received_quantity,created:serials!==undefined},actor);
      // A unique request id on the first row protects the entire atomic batch.
      for(const [i,asset] of (assets.length?assets:[null]).entries()){
        await c.query(`INSERT INTO purchase_receipts(draft_id,units,invoice,asset_id,request_id) VALUES($1,$2,$3,$4,$5)`,
          [id,asset?1:units,invoice,asset?.id||null,i===0?input.requestId||null:null]);
      }
      await c.query(
        `UPDATE purchase_drafts SET received_quantity=received_quantity+$5,
          received_at=CASE WHEN quantity=received_quantity+$5 THEN now() END,invoice_ref=$2,asset_id=$3,warranty_end=$4 WHERE id=$1`,
        [id,invoice,assets[0]?.id||null,input.warranty||null,units]
      );
    } else throw HttpError.badRequest('Unknown purchase action');
  });
  if (request) await approvals.announceStep(request);
  return { id };
}
module.exports = { list, change };
