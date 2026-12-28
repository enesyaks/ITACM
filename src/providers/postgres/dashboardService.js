/** Dashboard Aggregate Engine (postgres) — pure SQL aggregation. */
const { query, withTransaction } = require('./pool');
const { mapRows } = require('./rowMapper');
const { toDateString } = require('../../utils/pgDate');
const { resolveLifecycles, resolveLifeMonths, bookValue, lifecycleProgress } = require('../../utils/depreciation');

const LICENSE_EXPIRY_WINDOW_DAYS = 30;

async function getEolAssets() {
  return withTransaction(async client => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const lcRes = await client.query('SELECT lifecycles FROM app_settings WHERE id = 1');
    await client.query(`DECLARE fleet_rows NO SCROLL CURSOR FOR SELECT a.id, a.asset_tag, a.brand, a.model, a.category, a.location,
                    a.current_employee_id, a.current_employee_name, a.purchase_date, a.lifecycle_months,
                    a.cost, a.salvage_value,
                    cm.lifecycle_months AS model_lifecycle_months, rn.renewal
             FROM assets a
             ${require('./purchaseRenewals').MARKER}
             LEFT JOIN catalog_models cm ON cm.category = a.category AND cm.brand = a.brand AND cm.model = a.model
             WHERE a.status IN ('In Stock', 'Assigned', 'In Repair', 'Reserved')`);
    const lc = resolveLifecycles(lcRes.rows[0]?.lifecycles);

    const now = Date.now();
    const overdue = [];
    let soonCount = 0;
    let overdueCount = 0;
    // Fleet value totals accumulated in the same pass (straight-line depreciation).
    let purchaseTotal = 0;
    let bookTotal = 0;

    function accumulate(row) {
      // Resolution: per-asset override -> catalog model default -> category
      // default. A category set to 0 in the Product Catalog is excluded from EOL.
      const months = resolveLifeMonths({
        assetMonths: row.lifecycle_months,
        modelMonths: row.model_lifecycle_months,
        category: row.category,
      }, lc);

      // Fleet value: count every priced asset, even those without a purchase date
      // or lifecycle (they simply hold their full cost — nothing to depreciate).
      const bv = bookValue({
        cost: row.cost,
        purchaseDate: row.purchase_date,
        lifeMonths: months,
        salvage: row.salvage_value,
      }, now);
      const costNum = Number(row.cost) || 0;
      if (costNum > 0) {
        purchaseTotal += costNum;
        bookTotal += bv != null ? bv : costNum;
      }

      const pd = row.purchase_date;
      const life = lifecycleProgress(pd, months, now);
      if (!life.eol || row.renewal?.state === 'replaced') return;
      if (!life.overdue) {
        if (life.due) soonCount++;
        return;
      }
      overdueCount++;
      if (overdue.length === 5 && life.eol >= overdue[4].eolDate) return;

      const entry = {
        id: row.id,
        assetTag: row.asset_tag,
        brand: row.brand,
        model: row.model,
        category: row.category,
        location: row.location || null,
        currentEmployee: row.current_employee_id ? { id: row.current_employee_id, fullName: row.current_employee_name } : null,
        purchaseDate: pd.toISOString ? pd.toISOString() : new Date(pd).toISOString(),
        eolDate: life.eol,
        pct: life.pct,
      };

      overdue.push(entry);
      overdue.sort((a,b) => a.eolDate.localeCompare(b.eolDate));
      if (overdue.length > 5) overdue.pop();
    }

    // Bound memory even when every device is already overdue.
    for (;;) {
      const {rows} = await client.query('FETCH FORWARD 2000 FROM fleet_rows');
      rows.forEach(accumulate);
      if (rows.length < 2000) break;
    }

    const fleet = {
      purchaseValue: Math.round(purchaseTotal * 100) / 100,
      bookValue: Math.round(bookTotal * 100) / 100,
      depreciated: Math.round((purchaseTotal - bookTotal) * 100) / 100,
    };

    return { overdue, overdueCount, soonCount, fleet };
  });
}

function mapOnboardingRow(r) {
  return {
    id: r.id,
    startDate: toDateString(r.start_date),
    employeeId: r.employee_id,
    employeeName: r.full_name,
    email: r.email,
    department: r.department,
    itemCount: r.item_count,
  };
}

/** Scheduled onboardings, soonest first; `departments` null = everyone. */
function onboardingRows(due, departments = null) {
  return query(
    `SELECT o.id, o.start_date, o.employee_id, e.full_name, e.email, e.department,
            COUNT(*) OVER ()::int AS match_count,
            (SELECT COUNT(*)::int FROM onboarding_items oi WHERE oi.onboarding_id = o.id) AS item_count
     FROM employee_onboardings o
     JOIN employees e ON e.id = o.employee_id
     WHERE o.status = 'scheduled' ${due ? 'AND o.start_date <= CURRENT_DATE' : ''}
       AND ($1::text[] IS NULL OR e.department = ANY($1))
     ORDER BY o.start_date ASC, e.full_name ASC
     LIMIT ${due ? 20 : 50}`, [departments]
  ).catch(() => ({ rows: [] }));
}

async function loadDashboardRows() {
  const hrCountsP = (async () => {
    try {
      return await require('./hrRequestService').pendingCounts();
    } catch {
      return { hrOnboardPending: 0, hrOffboardPending: 0 };
    }
  })();
  return Promise.all([
    query(`SELECT status, COUNT(*)::int AS n FROM assets GROUP BY status`),
    query(
      `SELECT * FROM consumables
       WHERE minimum_stock_alert_level > 0 AND total_stock <= minimum_stock_alert_level
       ORDER BY total_stock ASC`
    ),
    query(
      `SELECT *, CEIL(EXTRACT(EPOCH FROM (expiration_date - now())) / 86400)::int AS days_left
       FROM licenses
       WHERE COALESCE(status, 'active') = 'active'
         AND expiration_date >= now()
         AND expiration_date <= now() + ($1 || ' days')::interval
       ORDER BY expiration_date ASC`,
      [LICENSE_EXPIRY_WINDOW_DAYS]
    ),
    query(
      `SELECT *, COUNT(*) OVER ()::int AS match_count,
              CEIL(EXTRACT(EPOCH FROM (expiration_date - now())) / 86400)::int AS days_left
       FROM licenses
       WHERE COALESCE(status, 'active') = 'active'
         AND expiration_date < now()
       ORDER BY expiration_date ASC
       LIMIT 50`
    ),
    getEolAssets(),
    query(`SELECT COALESCE(NULLIF(location, ''), 'Unassigned') AS loc, COUNT(*)::int AS n
           FROM assets WHERE status <> 'Scrap' AND status <> 'Sold' GROUP BY 1 ORDER BY 2 DESC`),
    onboardingRows(true),
    onboardingRows(false),
    hrCountsP,
  ]);

}

// Share only the in-flight raw queries. No cached responses or shared permissions:
// whatever depends on the caller's department scope is read per caller below.
let loading;
async function getDashboardStats(user) {
  loading ??= loadDashboardRows().finally(() => { loading = undefined; });
  const [statusCounts, lowStock, expiring, expired, eol, locDist, onboardDue, onboardSched, hrCounts] = await loading;
  const byStatus = Object.fromEntries(statusCounts.rows.map((r) => [r.status, r.n]));
  const total = statusCounts.rows.reduce((sum, r) => sum + r.n, 0);

  const lowStockConsumables = mapRows(lowStock.rows);
  const expiringLicenses = mapRows(expiring.rows);
  const expiredLicenses = mapRows(expired.rows.map(({ match_count, ...license }) => license));
  // The dashboard aggregates across domains but is gated only by dashboard:read.
  // Scope receipts, people and financials to the caller's finer permissions and
  // departments, so a hand-crafted group can't see through the dashboard what the
  // module itself refuses. No user = the server's own digest, which sees it all.
  // Summary COUNTS stay — that is what a dashboard is for.
  const permissionService = require('./permissionService');
  const can = (resource, action) => (user ? permissionService.checkPermission(user, resource, action) : true);
  const [canSeeHandovers, canSeeFinancials, canSeeAssets, canSeeOnboarding] = await Promise.all([
    can('handover', 'read'), can('asset', 'view_confidential'), can('asset', 'read'), can('onboarding', 'read'),
  ]);

  let recentHandovers = [];
  if (canSeeHandovers) {
    const departments = user ? await permissionService.getReceiptScope(user) : null;
    const receipts = await require('./handoverService').listHandovers({ departments, limit: 5 });
    recentHandovers = receipts
      .flatMap((h) =>
        (h.items || []).map((item) => ({
          handoverId: h.id,
          asset: `${item.brand} ${item.model}`,
          assetTag: item.assetTag,
          employee: h.employeeName,
          date: h.transactionDate,
          status: 'Assigned',
        }))
      )
      .slice(0, 5);
  }

  let onboardings = [[], []];
  if (canSeeOnboarding) {
    const scope = user ? await permissionService.getPeopleScope(user) : null;
    const own = scope && await permissionService.scopeDepartments(scope);
    const found = own ? await Promise.all([onboardingRows(true, own), onboardingRows(false, own)]) : [onboardDue, onboardSched];
    onboardings = found.map((r) => r.rows.map(mapOnboardingRow));
  }
  const [onboardingDue, onboardingScheduled] = onboardings;

  return {
    assets: {
      total,
      inStock: byStatus['In Stock'] || 0,
      assigned: byStatus['Assigned'] || 0,
      inRepair: byStatus['In Repair'] || 0,
      scrap: byStatus['Scrap'] || 0,
      reserved: byStatus.Reserved || 0,
      sold: byStatus.Sold || 0,
    },
    fleetValue: canSeeFinancials ? eol.fleet : null,
    alerts: {
      lowStockConsumables,
      lowStockCount: lowStockConsumables.length,
      expiringLicenses,
      expiringLicenseCount: expiringLicenses.length,
      expiredLicenses,
      expiredLicenseCount: expired.rows[0]?.match_count ?? 0,
      eolOverdueCount: eol.overdueCount,
      eolSoonCount: eol.soonCount,
      eolOverdue: canSeeAssets ? eol.overdue : eol.overdue.map((a) => ({ ...a, currentEmployee: null })),
      onboardingDue,
      onboardingDueCount: onboardDue.rows[0]?.match_count ?? 0,
      onboardingScheduled,
      onboardingScheduledCount: onboardSched.rows[0]?.match_count ?? 0,
      hrOnboardPending: (hrCounts && hrCounts.hrOnboardPending) || 0,
      hrOffboardPending: (hrCounts && hrCounts.hrOffboardPending) || 0,
    },
    locationDistribution: locDist.rows.map((r) => ({ location: r.loc, count: r.n })),
    recentHandovers,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * HR panel counters. The headline numbers are scoped exactly like the ticket
 * list: IT sees the whole queue, an HR officer sees only what they filed — so
 * the card total can never disagree with the table underneath it.
 */
async function getHrDashboardStats(user) {
  const hrRequestService = require('./hrRequestService');
  const scope = hrRequestService.listScopeForUser(user);
  const counts = await hrRequestService.pendingCounts(scope);
  const mine = await hrRequestService.listRequests({
    status: 'pending',
    createdBy: scope.createdBy,
    limit: 50,
  });
  return {
    hrOnboardPending: counts.hrOnboardPending,
    hrOffboardPending: counts.hrOffboardPending,
    myPendingCount: mine.length,
    myPending: mine.slice(0, 20),
    scoped: !!scope.createdBy,
  };
}

module.exports = { getDashboardStats, getHrDashboardStats };


