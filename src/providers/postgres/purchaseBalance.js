'use strict';
/**
 * The department budget and what purchases take out of it. Every screen reads this
 * one calculation: quote, approval, order, the budget tab and the yearly report.
 *
 *   pending   sent for approval, not decided. Shown on its own, it takes nothing yet.
 *   approved  signed off, not ordered. Counts against the current year.
 *   ordered   counts against the year of the order; `actual` is the part received.
 *   available budget - ordered - approved
 *
 * Amounts are kept per currency and never converted or added across currencies.
 */
const { query, withTransaction } = require('./pool');
const { HttpError } = require('../../utils/httpError');

const DEPARTMENT = "CASE p.budget_mode WHEN 'off' THEN NULL WHEN 'central' THEN p.budget_department ELSE p.department END";

async function policy(run = query, lock = false) {
  const { rows:[value] } = await run('SELECT mode,department FROM purchase_budget_policy WHERE id=1' + (lock ? ' FOR SHARE' : ''));
  return value;
}

function charge(setting, department) {
  if (setting.mode === 'off') return null;
  return setting.mode === 'central' ? setting.department : department;
}

async function setPolicy(user, {mode, department}) {
  await require('./renewalAccess').requireAccess(user);
  if (!['department','central','off'].includes(mode)) throw HttpError.badRequest('Invalid purchase details');
  return withTransaction(async c => {
    if (mode === 'central') {
      if (typeof department !== 'string' || !(await c.query('SELECT 1 FROM departments WHERE name=$1 FOR SHARE',[department])).rowCount)
        throw HttpError.badRequest('Unknown department');
    } else department = null;
    const {rows:[previous]} = await c.query('SELECT mode,department FROM purchase_budget_policy WHERE id=1 FOR UPDATE');
    await c.query('UPDATE purchase_budget_policy SET mode=$1,department=$2 WHERE id=1',[mode,department]);
    await c.query("INSERT INTO system_audit_log(action,actor_id,meta) VALUES('purchase.budget_policy',$1,$2)",
      [user.uid, {previous,mode,department}]);
    return {mode,department};
  });
}

const STATE = "CASE WHEN p.ordered_at IS NOT NULL THEN 'ordered' ELSE a.status END";
const YEAR = 'extract(year FROM coalesce(p.ordered_at,now()))::int';
const money = (n) => Math.round(n * 100) / 100;

/** One row per department, year and currency that has a budget or a purchase. */
async function totals({ departments = null, year = null } = {}, run = query) {
  const { rows } = await run(
    `WITH items AS (
      SELECT ${DEPARTMENT} AS department,${YEAR} AS year,p.quotes->p.selected->>'currency' AS currency,
        (p.quotes->p.selected->>'total')::numeric AS total,${STATE} AS state,p.quantity,p.received_quantity
      FROM purchase_drafts p LEFT JOIN approval_requests a ON a.id=p.approval_id
      WHERE p.cancelled_at IS NULL AND p.selected IS NOT NULL AND p.budget_mode <> 'off'
        AND (p.ordered_at IS NOT NULL OR a.status IN ('approved','pending'))
    ), spent AS (
      SELECT department,year,currency,
        coalesce(sum(total) FILTER(WHERE state='pending'),0) AS pending,
        coalesce(sum(total) FILTER(WHERE state='approved'),0) AS approved,
        coalesce(sum(total) FILTER(WHERE state='ordered'),0) AS ordered,
        coalesce(sum(round(total*received_quantity/quantity,2)) FILTER(WHERE state='ordered'),0) AS actual
      FROM items GROUP BY department,year,currency
    ), limits AS (SELECT department,fiscal_year AS year,currency,amount FROM purchase_budgets)
    SELECT department,year,currency,b.amount::float AS budget,coalesce(s.pending,0)::float AS pending,
      coalesce(s.approved,0)::float AS approved,coalesce(s.ordered,0)::float AS ordered,
      coalesce(s.actual,0)::float AS actual,
      (b.amount-coalesce(s.ordered,0)-coalesce(s.approved,0))::float AS available
    FROM spent s FULL JOIN limits b USING(department,year,currency)
    WHERE ($1::text[] IS NULL OR department=ANY($1)) AND ($2::int IS NULL OR year=$2)
    ORDER BY year DESC,department,currency`,
    [departments, year],
  );
  return rows;
}

/**
 * The balance around one purchase. Its own amount is left out of every line, so
 * the figures stay the same from the first quote to the order: `remaining` is
 * before this purchase and `after` is with it. `afterPending` also takes out what
 * other requests are waiting for. Without a budget these are null, not zero.
 */
function around(rows, { department, year, state = null, own = null }, quote) {
  if (!department || !quote) return null;
  const row = rows.find((r) => r.department === department && r.year === year && r.currency === quote.currency);
  const mine = (bucket) => (own && own.currency === quote.currency && state === bucket ? Number(own.total) : 0);
  const line = (bucket) => money((row?.[bucket] || 0) - mine(bucket));
  const budget = row?.budget ?? null;
  const result = {
    department, year, currency: quote.currency, budget, total: Number(quote.total),
    pending: line('pending'), approved: line('approved'), ordered: line('ordered'),
    remaining: null, after: null, afterPending: null, over: false,
  };
  if (budget === null) return result;
  result.remaining = money(budget - result.approved - result.ordered);
  result.after = money(result.remaining - result.total);
  result.afterPending = money(result.after - result.pending);
  result.over = result.after < 0;
  return result;
}

const subject = (p) => {
  const selected = p.selected == null ? null : p.quotes[p.selected];
  const counted = selected && ['pending', 'approved', 'ordered'].includes(p.state);
  return { department: p.department, year: p.year, state: p.state, own: counted ? selected : null };
};

/** Balance of each quote, in the order of the quotes, and of the chosen one. */
function forItem(rows, p) {
  const balances = p.quotes.map((q) => around(rows, subject(p), q));
  return { balances, balance: p.selected == null ? null : balances[p.selected] };
}

/** Balances of these purchases by id. `department` stands in while a draft has none yet. */
async function forPurchases(ids, { department = null, run = query } = {}) {
  if (!ids.length) return new Map();
  const { rows: items } = await run(
    `SELECT p.id,CASE WHEN p.budget_mode='off' THEN NULL ELSE coalesce(${DEPARTMENT},$2) END AS department,p.quotes,p.selected,${STATE} AS state,${YEAR} AS year
     FROM purchase_drafts p LEFT JOIN approval_requests a ON a.id=p.approval_id WHERE p.id=ANY($1::uuid[])`,
    [ids, department],
  );
  const rows = await totals({ departments: [...new Set(items.map((p) => p.department).filter(Boolean))] }, run);
  return new Map(items.map((p) => [p.id, forItem(rows, p)]));
}

/**
 * Of these purchases, the ones paid by a department that is this employee's own:
 * they work in it, lead it or a team in it, or manage the person asking there.
 */
async function ofOwnDepartment(ids, employeeId) {
  const { rows } = await query(
    `SELECT p.id FROM purchase_drafts p JOIN employees me ON me.id=$2
     LEFT JOIN employees r ON r.id=p.requester_id AND r.department=(${DEPARTMENT})
     WHERE p.id=ANY($1::uuid[]) AND (me.department=(${DEPARTMENT}) OR r.manager_employee_id=me.id
       OR EXISTS(SELECT FROM departments d LEFT JOIN teams t ON t.department_id=d.id
         WHERE d.name=(${DEPARTMENT}) AND me.id IN (d.manager_employee_id,t.lead_employee_id)))`, [ids, employeeId]);
  return new Set(rows.map((r) => r.id));
}

/**
 * Put the balance on purchase approvals. The approver of a request sees it when
 * the department is their own; anyone else only with access to budgets.
 */
async function addToApprovals(requests, user, employeeId) {
  const mine = (a) => !!employeeId && (a.stepState?.length
    ? a.stepState.some((s) => s.employeeId === employeeId)
    : a.approverEmployeeId === employeeId || a.history?.some((h) => h.deciderEmployeeId === employeeId));
  const purchases = requests.filter((a) => a.type === 'purchase_request' && a.payload?.purchaseId);
  if (!purchases.length) return requests;
  // Older pending drafts stored only the buyer's suggested quote.
  const legacy = purchases.filter(a => a.status === 'pending' && a.currentLevel === 0 && a.payload.snapshot && !a.payload.offers);
  if (legacy.length) {
    const { rows } = await query('SELECT approval_id,quotes FROM purchase_drafts WHERE approval_id=ANY($1::uuid[])',[legacy.map(a=>a.id)]);
    for (const a of legacy) a.payload.offers = rows.find(p=>p.approval_id===a.id)?.quotes;
  }
  // Hide budget figures in review while tracking is off. Historical reporting
  // and settlement still use the policy recorded on each submission.
  if ((await policy()).mode === 'off') return requests;
  const all = await require('./renewalAccess').readsAllBudgets(user);
  const asked = all ? purchases : purchases.filter(mine);
  const own = all || !asked.length ? null : await ofOwnDepartment(asked.map((a) => a.payload.purchaseId), employeeId);
  const shown = asked.filter((a) => all || own.has(a.payload.purchaseId));
  const found = await forPurchases(shown.map((a) => a.payload.purchaseId));
  for (const a of shown) {
    const result = found.get(a.payload.purchaseId);
    a.balance = result?.balance || null;
    if (a.payload.offers?.length > 1 && a.currentLevel === 0) {
      a.offerBalances = result?.balances;
      a.balance = null;
    }
  }
  return requests;
}

/** Orders of one department wait for each other, so none is placed on an old balance. */
const lock = (client, department) =>
  client.query("SELECT pg_advisory_xact_lock(hashtext('purchase:budget'),hashtext($1))", [department || '']);

module.exports = { policy, setPolicy, charge, DEPARTMENT, totals, forItem, forPurchases, addToApprovals, lock, STATE, YEAR };
