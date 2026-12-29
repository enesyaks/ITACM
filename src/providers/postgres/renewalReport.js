'use strict';
const { query } = require('./pool');
const balance = require('./purchaseBalance');
const { HttpError } = require('../../utils/httpError');

// The figures come from purchaseBalance; this adds the purchases behind them.
// `allowed` is the departments the caller may read (null = all); the renewal
// screens leave it out and keep the rules of their module.
async function report(user, year, allowed) {
  const access = require('./renewalAccess');
  if (allowed === undefined) allowed = await access.requireAccess(user, false);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw HttpError.badRequest('Invalid year');
  const rows = (await balance.totals({ departments: allowed, year })).map(({ budget, ...r }) => ({ ...r, planned: budget }))
    .sort((a, b) => (a.available ?? -Infinity) - (b.available ?? -Infinity) || 0); // the most overspent first
  if (allowed) return { year, rows: rows.map((r) => ({ ...r, items: [] })), drafts: [] };
  const tags = `(SELECT string_agg(a.asset_tag,', ' ORDER BY a.asset_tag) FROM purchase_renewals r
    JOIN assets a ON a.id=r.asset_id WHERE r.draft_id=p.id)`;
  const { rows: items } = await query(
    `SELECT ${balance.DEPARTMENT} AS department,p.quotes->p.selected->>'currency' AS currency,'PO-'||left(p.id::text,8) AS po,
      ${tags} AS asset,p.item,p.quantity,p.received_quantity AS received,
      (p.quotes->p.selected->>'total')::float AS total,to_json(p.ordered_at)#>>'{}' AS ordered,to_json(p.received_at)#>>'{}' AS completed,
      CASE WHEN p.ordered_at IS NULL THEN 0
        ELSE round((p.quotes->p.selected->>'total')::numeric*p.received_quantity/p.quantity,2) END::float AS actual
    FROM purchase_drafts p LEFT JOIN approval_requests a ON a.id=p.approval_id
    WHERE p.cancelled_at IS NULL AND p.selected IS NOT NULL AND p.budget_mode <> 'off' AND ${balance.STATE} IN ('ordered','approved')
      AND ${balance.YEAR}=$1 ORDER BY p.item,p.id`,
    [year],
  );
  for (const row of rows)
    row.items = items
      .filter((p) => p.department === row.department && p.currency === row.currency)
      .map(({ department, currency, ...p }) => p);
  const { rows: drafts } = await query(
    `SELECT ${tags} AS asset,p.item,p.quantity,'PO-'||left(p.id::text,8) AS po
    FROM purchase_drafts p LEFT JOIN approval_requests a ON a.id=p.approval_id
    WHERE EXISTS(SELECT 1 FROM purchase_renewals r WHERE r.draft_id=p.id) AND p.cancelled_at IS NULL
      AND p.ordered_at IS NULL AND a.status IS DISTINCT FROM 'approved' AND extract(year FROM p.created_at)=$1
    ORDER BY 1,p.id`,
    [year],
  );
  return { year, rows, drafts, canEdit: await access.writesBudgets(user) };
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
    'ch.status.pending_approval',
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
    summary.addRow([...prefix, x.planned, x.pending, x.approved, x.ordered, x.actual, x.available]);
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
  for (const p of data.drafts) lines.addRow([data.year, null, null, p.po, p.asset, p.item, p.quantity, 0]);
  return (await book.xlsx.writeBuffer()).toString('base64');
}
module.exports = { report, excel };
