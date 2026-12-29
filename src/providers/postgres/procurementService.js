'use strict';
const { query, withTransaction } = require('./pool');
const { isUuid, mapRows } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const approvals = require('./approvalService');
const balance = require('./purchaseBalance');
const renewals = require('./purchaseRenewals');

function requireValue(ok, msg = 'Invalid purchase details') {
  if (!ok) throw HttpError.badRequest(msg);
}
function requestDescription(value = '') {
  requireValue(typeof value === 'string' && value.length <= 2000);
  return value.trim();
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
/** People and departments change while a purchase is prepared; the approvers would then be the wrong ones. */
const rerouted = () => HttpError.conflict('The requester or approval rules changed. Check and send again.', { code: 'purchase_route_changed' });

/** Whose budget pays: the devices' department, else the requester's. The requester must be from there, or another manager would approve it. */
function payingDepartment(purchase, employee) {
  if (!purchase.device_department) return employee.department;
  if (employee.department !== purchase.department)
    throw HttpError.badRequest('The requester must be from the department that pays', { code: 'requester_department', value: purchase.department });
  return purchase.department;
}

/** The manager first, then the approvers the rules add for this department and amount. */
async function approvalLevels(run, quote, department) {
  const { rows: [policy] } = await run('SELECT rules FROM center_policy WHERE id=1');
  return ['manager', ...new Set(policy.rules
    .filter((r) => r.currency === quote.currency && quote.total >= r.amount && (!r.department || department === r.department))
    .map((r) => 'emp:' + r.employee))];
}

async function list(user) {
  const { rows } = await query(`SELECT p.*,${balance.YEAR} AS budget_year,${balance.STATE} AS state,coalesce((SELECT json_agg(json_build_object('invoice',r.invoice,'units',r.units,'at',r.created_at,'tag',x.asset_tag)
      ORDER BY r.created_at DESC) FROM purchase_receipts r LEFT JOIN assets x ON x.id=r.asset_id WHERE r.draft_id=p.id),'[]'::json) AS receipts,
      coalesce((SELECT json_agg(json_build_object('assetId',x.id,'tag',x.asset_tag,'model',concat_ws(' ',x.brand,x.model),
        'replacedAt',r.replaced_at,'replacedBy',n.asset_tag,
        'category',x.category,'location',x.location,'department',nullif(btrim(h.department),'')) ORDER BY x.asset_tag)
        FROM purchase_renewals r JOIN assets x ON x.id=r.asset_id LEFT JOIN employees h ON h.id=x.current_employee_id LEFT JOIN assets n ON n.id=r.replaced_by WHERE r.draft_id=p.id),'[]'::json) AS renewals,
      a.status='pending' AND NOT EXISTS(SELECT 1 FROM employees manager JOIN users u ON lower(u.email)=lower(manager.email)
        WHERE manager.id=a.approver_employee_id AND u.status='Active') AS missing_login,
      a.status='pending' AND NOT EXISTS(SELECT 1 FROM employees e2 JOIN users u ON lower(e2.email)=lower(u.email)
        JOIN notifications n ON n.user_id=u.id WHERE e2.id=a.approver_employee_id AND u.status='Active'
          AND n.type='approval_request' AND n.link='#/approvals?open='||a.id::text) AS missing_notice,
      a.status AS approval_status,a.approver_name,a.decision_note,a.decided_by,a.decided_at,e.full_name AS requester
    FROM purchase_drafts p LEFT JOIN approval_requests a ON a.id=p.approval_id LEFT JOIN employees e ON e.id=p.requester_id
    WHERE p.cancelled_at IS NULL ORDER BY p.received_at NULLS FIRST,p.created_at DESC`);
  const shown = renewals.reader(user);
  for (const p of rows) p.renewals = await renewals.redact(p.renewals, shown);
  const totals = await balance.totals();
  const setting = await balance.policy();
  const items = rows.map(({ state, ...p }) => {
    const draft = !p.approval_id || ['rejected','cancelled'].includes(p.approval_status);
    const department = draft ? balance.charge(setting,p.department) : balance.charge({mode:p.budget_mode,department:p.budget_department},p.department);
    return { ...p, ...balance.forItem(totals, { ...p, department, year:p.budget_year, state }) };
  });
  // Older clients read `amount`, `committed` and `approvedUnordered`, as text.
  const budgets = totals.filter((b) => b.budget !== null).map(({ budget, year, ordered, approved, ...b }) => ({
    ...b, fiscalYear: year, amount: budget.toFixed(2), ordered, approved,
    committed: String(ordered), approvedUnordered: String(approved),
  }));
  return { items: mapRows(items), budgets, replacements: await renewals.closing(user) };
}
// Quote positions are stable. Resolve the manager before holding a connection for the
// transaction, then check the current draft state under the row lock.
async function prepareSubmission(input, actor) {
  const { id } = input;
  const index = Number(input.index ?? 0);
  requireValue(/^\d+$/.test(String(input.index ?? 0)) && Number.isInteger(index) && isUuid(input.requester));
  const {
    rows: [p],
  } = await query('SELECT item,quantity,quotes,department,device_department,request_description FROM purchase_drafts WHERE id=$1', [id]);
  requireValue(p?.quotes[index]);
  const {
    rows: [emp],
  } = await query("SELECT id,full_name,nullif(btrim(department),'') AS department FROM employees WHERE id=$1 AND status='Active'", [
    input.requester,
  ]);
  requireValue(emp, 'Select an active requester');
  const multiple = p.quotes.length > 1;
  if (input.quoteCount != null && input.quoteCount !== p.quotes.length) throw rerouted();
  if (input.quoteVersions && p.quotes.some((quote,i) => (quote.version ?? 0) !== input.quoteVersions[i])) {
    throw HttpError.conflict('This purchase is no longer open');
  }
  const q = p.quotes[index];
  const department = payingDepartment(p, emp);
  const policy = await balance.policy();
  const budgetDepartment = balance.charge(policy,department);
  if (input.policy && (input.policy.mode !== policy.mode || input.policy.department !== policy.department)) throw rerouted();
  const levels = multiple ? ['manager'] : await approvalLevels(query, q, department);
  const preview=await approvals.previewChain(emp.id,levels);
  requireValue(preview.length===levels.length&&preview.every(s=>s.approvers.length),'The manager or a required approver is unavailable');
  if (input.action === 'preview') {
    requireValue((await approvals.getConfig()).enabled, 'Enable approvals and assign an active manager first');
    const rows = budgetDepartment ? await balance.totals({ departments: [budgetDepartment] }) : [];
    const { rows: [now] } = await query('SELECT extract(year FROM now())::int AS year');
    const manager = await approvals.resolveLevel(emp.id, 'manager');
    const login = await query(`SELECT 1 FROM employees e JOIN users u ON lower(u.email)=lower(e.email)
      WHERE e.id=$1 AND u.status='Active' LIMIT 1`,[manager?.id]);
    return { department, policy, budgetDepartment, missingLogin: !login.rowCount, steps: preview.map(step => step.approvers),
      ...balance.forItem(rows, { department:budgetDepartment, year: now.year, quotes: p.quotes, selected: multiple ? null : 0 }) };
  }
  const description = requestDescription(input.requestDescription ?? p.request_description);
  const plan = await approvals.createRequest({
    type: 'purchase_request',
    requesterEmployeeId: emp.id,
    requesterName: emp.full_name,
    levels,
    resourceRef: 'PO-' + id.slice(0, 8),
    payload: { purchaseId: id, buyerId:actor?.uid, offers:p.quotes, requestDescription:description,
      ...(multiple ? {} : { amount:q.total }), snapshot:{item:p.item,quantity:p.quantity,...(multiple ? {} : q)} },
    summary: multiple ? `${p.quantity} × ${p.item}` : `${p.quantity} × ${p.item} · ${q.vendor} · ${q.total} ${q.currency}`,
    prepare: true,
  });
  requireValue(plan.insert, 'Enable approvals and assign an active manager first');
  return { plan, policy, description, index: multiple ? null : 0, emp, department, levels, quote: q, original:p };
}

// A department can be merged away while a budget or purchase is being written to
// it. Merging takes the stronger lock on this table, so one waits for the other.
const withDepartments = (work) => withTransaction(async (c) => {
  await c.query('LOCK TABLE departments IN ROW EXCLUSIVE MODE');
  return work(c);
});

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
    const description = requestDescription(input.requestDescription);
    if (input.renewalAssetId != null) {
      requireValue(actor && require('./renewalAccess').manages(actor) && isUuid(input.renewalAssetId) && +input.quantity===1);
      return withDepartments(async c => {
        const draft = await renewals.openSingle(c,item,input.renewalAssetId);
        if (description) await c.query('UPDATE purchase_drafts SET request_description=$2 WHERE id=$1',[draft.id,description]);
        return draft;
      });
    }
    const { rows } = await query('INSERT INTO purchase_drafts(item,quantity,request_description) VALUES($1,$2,$3) RETURNING id', [
      item,
      input.quantity, description,
    ]);
    return rows[0];
  }
  if (action === 'renew') {
    const item = typeof input.item === 'string' ? input.item.trim() : '';
    requireValue(actor && item.length && item.length <= 160);
    const readable = await renewals.readerFor(actor, input.assetIds);
    return withDepartments(c => renewals.open(c, { ...input, item }, readable));
  }
  if (action === 'keep') {
    const readable = await renewals.readerFor(actor, [input.assetId]);
    return withDepartments(c => renewals.keep(c, input.assetId, readable, actor));
  }
  if (action === 'budget') {
    const year = Number(input.year);
    requireValue(Number.isInteger(year) && year >= 2000 && year <= 2200);
    const result = await withDepartments(c => c.query(
      `INSERT INTO purchase_budgets(department,fiscal_year,currency,amount)
       SELECT name,$2,$3,$4 FROM departments WHERE name=$1
       ON CONFLICT(department,fiscal_year,currency) DO UPDATE SET amount=EXCLUDED.amount`,
      [input.department, year, currency(input.currency), amount(input.amount)]
    ));
    requireValue(result.rowCount, 'Unknown department');
    return { saved: true };
  }
  requireValue(isUuid(id));
  if (action === 'preview') return prepareSubmission(input);
  if (action === 'notify') {
    // Only the current manager of this exact pending submission may receive it.
    requireValue(isUuid(input.approvalId));
    return withTransaction(async c => {
      const { rows:[a] } = await c.query(`SELECT a.id, a.summary, a.requester_name, u.id AS recipient
        FROM purchase_drafts p JOIN approval_requests a ON a.id=p.approval_id
        JOIN employees e ON e.id=a.approver_employee_id JOIN users u ON lower(u.email)=lower(e.email)
        WHERE p.id=$1 AND a.id=$2 AND p.cancelled_at IS NULL AND a.type='purchase_request'
        AND a.status='pending' AND a.deciding_at IS NULL AND u.status='Active' FOR UPDATE OF a`,[id,input.approvalId]);
      requireValue(a, 'This purchase is no longer open');
      await c.query(`INSERT INTO notifications(user_id,type,title,body,link)
        SELECT $1,'approval_request',$2,$3,$4 WHERE NOT EXISTS
        (SELECT 1 FROM notifications WHERE user_id=$1 AND type='approval_request' AND link=$4)`,
      [a.recipient,a.summary,(a.requester_name || 'A requester')+' needs your approval.','#/approvals?open='+a.id]);
      return {id};
    });
  }
  const prepared = action === 'submit' ? await prepareSubmission(input, actor) : null;
  const file = ['quote','editQuote'].includes(action) && input.attachment
    ? await require('../../utils/uploadGuard').validateUpload(input.attachment) : null;
  const readable = action === 'receive' ? await renewals.readerForDraft(actor, id) : null;
  let request, shown;
  await withDepartments(async (c) => {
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
      await c.query('UPDATE purchase_drafts SET selected=NULL,approval_id=NULL,budget_mode=DEFAULT,budget_department=NULL WHERE id=$1',[id]);
    } else if (action === 'cancel') {
      requireValue(draft);
      await c.query('UPDATE purchase_drafts SET cancelled_at=now() WHERE id=$1', [id]);
      await renewals.release(c, id);
    } else if (action === 'quote' || action === 'editQuote') {
      requireValue(draft && !p.ordered_at, 'This purchase is no longer open');
      let quote;
      if (action === 'editQuote') {
        requireValue(Number.isInteger(input.quoteIndex) && p.quotes[input.quoteIndex]);
        quote = p.quotes[input.quoteIndex];
        if ((quote.version ?? 0) !== input.version || (input.approvalId ?? null) !== p.approval_id) {
          throw HttpError.conflict('This purchase is no longer open');
        }
        quote.version = (quote.version ?? 0) + 1;
      } else {
        const vendor = String(input.vendor || '').trim();
        requireValue(vendor.length && vendor.length <= 120 && p.quotes.length < 40);
        quote = { vendor, total: amount(input.total), currency: currency(input.currency) };
        p.quotes.push(quote);
      }
      if (input.description !== undefined) {
        requireValue(typeof input.description === 'string' && input.description.length <= 2000);
        quote.description = input.description.trim();
      }
      if (file) {
        const { rows:[doc] } = await c.query(`INSERT INTO purchase_quote_files(purchase_id,filename,mime,content)
          VALUES($1,$2,$3,$4) RETURNING id,filename`,[id,file.filename,file.mime,file.buffer]);
        if (quote.document) (quote.extraDocuments ??= []).push(doc);
        else quote.document = doc;
      }
      await c.query('UPDATE purchase_drafts SET quotes=$2::jsonb WHERE id=$1', [id, JSON.stringify(p.quotes)]);
    } else if (action === 'submit') {
      requireValue(draft);
      const { plan, index, emp, department, levels, quote } = prepared;
      const run = c.query.bind(c);
      // The approvers were found outside this transaction: hold the person still and compare.
      const { rows: [now] } = await run(
        "SELECT nullif(btrim(department),'') AS department FROM employees WHERE id=$1 AND status='Active' FOR SHARE", [emp.id]);
      if (!now || now.department !== emp.department || payingDepartment(p, now) !== department
        || p.item !== prepared.original.item || p.quantity !== prepared.original.quantity
        || JSON.stringify(p.quotes) !== JSON.stringify(prepared.original.quotes)
        || (index !== null && (await approvalLevels(run, quote, department)).join() !== levels.join())) throw rerouted();
      const current = await balance.policy(run,true);
      if (current.mode !== prepared.policy.mode || current.department !== prepared.policy.department) throw rerouted();
      request = await plan.insert(run);
      // The account can be disabled after the preview. Roll back the draft
      // submission rather than leaving an interactive request without an inbox.
      if (actor?.uid && !(await run(`SELECT 1 FROM employees e JOIN users u ON lower(u.email)=lower(e.email)
        WHERE e.id=$1 AND u.status='Active' LIMIT 1`,[request.approverEmployeeId])).rowCount) throw rerouted();
      await c.query(
        `UPDATE purchase_drafts SET selected=$2,approval_id=$3,requester_id=$4,
          department=$5,budget_mode=$6,budget_department=$7,request_description=$8 WHERE id=$1`,
        [id, index, request.id, emp.id, department, current.mode, current.department, prepared.description]
      );
    } else if (action === 'order') {
      requireValue(p.status === 'approved' && !p.ordered_at, 'Manager approval is required');
      if (input.approvalId) requireValue(input.approvalId===p.approval_id, 'Purchase changed. Revise and request approval again.');
      const s=p.payload?.snapshot, q=p.quotes[p.selected];
      if(s)requireValue(s.item===p.item&&s.quantity===p.quantity&&s.vendor===q?.vendor&&s.total===q.total&&s.currency===q.currency,'Purchase changed. Revise and request approval again.');
      if (p.budget_mode !== 'off') await balance.lock(c,p.budget_department || p.department);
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
          !(await c.query('SELECT 1 FROM purchase_renewals WHERE draft_id=$1 AND asset_id=$2',[id,asset.id])).rowCount &&
          !(await c.query("SELECT 1 FROM asset_wipes WHERE asset_id=$1 AND state NOT IN ('cancelled','closed') UNION ALL SELECT 1 FROM loan_slots WHERE asset_id=$1 AND cancelled_by IS NULL AND ends>=current_date",[asset.id])).rowCount,'Asset unavailable');
        requireValue(!(await c.query('SELECT 1 FROM purchase_receipts WHERE asset_id=$1',[asset.id])).rowCount,'Asset already received');
        if(input.warranty) await c.query('UPDATE assets SET warranty_end_date=coalesce(warranty_end_date,$2) WHERE id=$1',[asset.id,input.warranty]);
        assets=[{id:asset.id,assetTag:asset.asset_tag}];
      }
      await require('./assetService').recordPurchaseCost(c,assets,
        {order:p,first:p.received_quantity,created:serials!==undefined},actor);
      if(assets.length) await renewals.replace(c,id,assets,input.replaces,readable);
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
    if (['quote','submit','order'].includes(action)) shown = (await balance.forPurchases([id], { run: c.query.bind(c) })).get(id);
  });
  if (request) await approvals.announceStep(request);
  if (action === 'quote') return { id, balance: shown.balances.at(-1) };
  return shown ? { id, balance: shown.balance } : { id };
}
async function sendQuote(id, docId, res, approvalId = null) {
  if (!isUuid(id) || !isUuid(docId)) throw HttpError.notFound('Attachment not found');
  const { rows:[doc] } = await query(`SELECT f.* FROM purchase_quote_files f JOIN purchase_drafts p ON p.id=f.purchase_id
    WHERE f.purchase_id=$1 AND f.id=$2 AND ($3::uuid IS NULL OR p.approval_id=$3)
      AND EXISTS(SELECT 1 FROM jsonb_array_elements(p.quotes) q WHERE q->'document'->>'id'=f.id::text
        OR q->'extraDocuments' @> jsonb_build_array(jsonb_build_object('id',f.id::text)))`,[id,docId,approvalId]);
  if (!doc) throw HttpError.notFound('Attachment not found');
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Content-Type',doc.mime);
  res.setHeader('Content-Disposition',require('../../utils/contentDisposition').contentDisposition(doc.filename,{inline:true}));
  res.send(doc.content);
}
module.exports = { list, change, approvalLevels, sendQuote };
