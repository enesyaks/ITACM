'use strict';
const { query } = require('./pool');
const { HttpError } = require('../../utils/httpError');

// Use the same order-year basis as procurement. Open approvals reserve the
// current year's budget. A delivery consumes part of an order, never adds to it.
async function report(user, year) {
  const allowed = await require('./renewalAccess').requireAccess(user, false);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw HttpError.badRequest('Invalid year');
  const { rows } = await query(
    `WITH items AS (
 SELECT p.department,p.quotes->p.selected->>'currency' currency,
 (p.quotes->p.selected->>'total')::numeric total,p.ordered_at IS NOT NULL ordered,
 p.received_quantity,p.quantity,p.item,p.id,a.asset_tag,p.ordered_at,p.received_at
 FROM purchase_drafts p LEFT JOIN approval_requests r ON r.id=p.approval_id
 LEFT JOIN assets a ON a.id=p.renewal_asset_id
 WHERE ($2::text[] IS NULL OR p.department=ANY($2)) AND p.cancelled_at IS NULL AND (p.ordered_at IS NOT NULL OR r.status='approved')
 AND extract(year from coalesce(p.ordered_at,now()))=$1
 ), totals AS (
 SELECT department,currency,
 coalesce(sum(total) FILTER(WHERE NOT ordered),0) approved,
 coalesce(sum(total) FILTER(WHERE ordered),0) ordered,
 coalesce(sum(round(total*received_quantity/quantity,2)) FILTER(WHERE ordered),0) actual,
 json_agg(json_build_object('po','PO-'||left(id::text,8),'asset',asset_tag,'item',item,'quantity',quantity,
 'received',received_quantity,'total',total,'actual',CASE WHEN ordered THEN round(total*received_quantity/quantity,2) ELSE 0 END,'ordered',ordered_at,'completed',received_at) ORDER BY item,id) items
 FROM items GROUP BY department,currency
 )
 SELECT department,currency,b.amount::float planned,coalesce(t.approved,0)::float approved,
 coalesce(t.ordered,0)::float ordered,coalesce(t.actual,0)::float actual,
 (b.amount-coalesce(t.ordered,0)-coalesce(t.approved,0))::float available,
 coalesce(t.items,'[]') items
 FROM (SELECT * FROM purchase_budgets WHERE fiscal_year=$1 AND ($2::text[] IS NULL OR department=ANY($2)))b FULL JOIN totals t USING(department,currency)
 ORDER BY available NULLS FIRST,department,currency`,
    [year, allowed],
  );
  const drafts = allowed
    ? []
    : (
        await query(
          `SELECT a.asset_tag asset,p.item,'PO-'||left(p.id::text,8) po FROM purchase_drafts p JOIN assets a ON a.id=p.renewal_asset_id
 LEFT JOIN approval_requests r ON r.id=p.approval_id WHERE p.cancelled_at IS NULL AND p.ordered_at IS NULL AND r.status IS DISTINCT FROM 'approved'
 AND extract(year FROM p.created_at)=$1 ORDER BY a.asset_tag`,
          [year],
        )
      ).rows;
  if (allowed) for (const row of rows) row.items = [];
  return { year, rows, drafts };
}
async function excel(data, lang) {
  const text = require('../../../public/js/i18n');
  const book = new (require('@andreeewill/exceljs').Workbook)();
  function sheet(name, keys) {
    const s = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    const h = s.addRow(keys.map((k) => (k === 'PO' ? k : text(k, lang))));
    h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF243565' } };
    s.columns.forEach((c) => {
      c.width = 26;
    });
    s.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: keys.length } };
    return s;
  }
  const base = ['po.year', 'hr.department', 'po.currency'];
  const summary = sheet(String(data.year), [
    ...base,
    'po.limit',
    'lc.approvedOpen',
    'po.ordered',
    'lc.actual',
    'lc.available',
  ]);
  const lines = sheet('PO', [
    ...base,
    'PO',
    'lc.refresh',
    'po.item',
    'po.quantity',
    'po.received',
    'po.total',
    'po.ordered',
    'lc.actual',
  ]);
  for (const x of data.rows) {
    const prefix = [data.year, x.department, x.currency];
    summary.addRow([...prefix, x.planned, x.approved, x.ordered, x.actual, x.available]);
    for (const p of x.items)
      lines.addRow([
        ...prefix,
        p.po,
        p.asset,
        p.item,
        p.quantity,
        p.received,
        p.total,
        p.ordered?.slice(0, 10),
        p.actual,
      ]);
  }
  for (const p of data.drafts) lines.addRow([data.year, null, null, p.po, p.asset, p.item, 1, 0]);
  return (await book.xlsx.writeBuffer()).toString('base64');
}
module.exports = { report, excel };
