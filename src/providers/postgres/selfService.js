/**
 * Self-service portal queries — a logged-in employee's OWN zimmet.
 *
 * The link between a login `users` row and an `employees` row is the email
 * address (both columns are UNIQUE). Portal-role accounts reach this through
 * /api/me/* only; nothing here exposes cost or other confidential fields.
 */
const { query } = require('./pool');
const { HttpError } = require('../../utils/httpError');

const EMPTY = Object.freeze({
  linked: false,
  employee: null,
  assets: [],
  licenses: [],
  lines: [],
  counts: { assets: 0, licenses: 0, lines: 0 },
});

const STAFF_ROLES = new Set(['Owner', 'Admin', 'Helpdesk', 'Viewer']);

/**
 * Resolve the employee linked to `user` by email, then return the assets they
 * currently hold, their active license assignments and their mobile lines.
 * Returns a `linked:false` shell when no matching employee exists.
 * Staff (BT) accounts without a twin are backfilled on first Zimmetlerim open.
 */
async function getMyZimmet(user) {
  const email = String((user && user.email) || '').trim().toLowerCase();
  // Service actors carry synthetic emails (apikey:<prefix>) — never linked.
  if (!email || email.startsWith('apikey:')) return { ...EMPTY };

  const loadEmp = async () => {
    const { rows: emps } = await query(
      `SELECT id, full_name, email, department, title, status
       FROM employees WHERE lower(email) = $1
       ORDER BY created_at ASC, id ASC`,
      [email]
    );
    // employees.email is UNIQUE but byte-exact, so "ali@x.com" and "Ali@x.com"
    // can coexist on databases predating migration 037. Picking either one would
    // hand this caller somebody else's zimmet — refuse instead of guessing.
    if (emps.length > 1) {
      throw HttpError.conflict(
        'Your account matches more than one employee record — contact IT to resolve the duplicate'
      );
    }
    return emps[0] || null;
  };

  let emp = await loadEmp();
  if (!emp && STAFF_ROLES.has(user && user.role)) {
    try {
      const { ensureEmployeeForEmail } = require('./employeeService');
      await ensureEmployeeForEmail({
        fullName: (user && (user.username || user.name)) || email,
        email,
        title: user.role,
      });
    } catch (err) {
      console.warn('[getMyZimmet] employee twin backfill failed:', err.message);
    }
    emp = await loadEmp();
  }
  if (!emp) return { ...EMPTY };

  // Read all three collections at one snapshot without queuing three
  // pool connections per simultaneous portal visit.
  const { rows: [inventory] } = await query({
    name: 'itacm-employee-inventory',
    text: `SELECT
      (SELECT json_agg(x) FROM (
        SELECT id, asset_tag AS "assetTag", brand, model, category, serial_number AS "serialNumber",
               status, warranty_end_date AS "warrantyEndDate"
        FROM assets WHERE current_employee_id=$1 ORDER BY asset_tag) x) AS assets,
      (SELECT json_agg(x) FROM (
        SELECT license_id AS "licenseId", software_name AS "softwareName", assigned_at AS "assignedAt"
        FROM license_assignments WHERE employee_id=$1 AND revoked_at IS NULL ORDER BY assigned_at DESC) x) AS licenses,
      (SELECT json_agg(x) FROM (
        SELECT id, phone_number AS "phoneNumber", operator, plan, status
        FROM mobile_lines WHERE current_employee_id=$1 ORDER BY phone_number) x) AS lines`,
    values: [emp.id],
  });
  const assets = inventory.assets || [];
  const licenses = inventory.licenses || [];
  const lines = inventory.lines || [];
  // Match pg's timestamptz mapping in the previous row-based result.
  for (const a of assets) if (a.warrantyEndDate) a.warrantyEndDate = new Date(a.warrantyEndDate);
  for (const l of licenses) if (l.assignedAt) l.assignedAt = new Date(l.assignedAt);

  return {
    linked: true,
    receiptStatus:await require('./verificationService').currentReceipts(emp.id),
    employee: {
      id: emp.id,
      fullName: emp.full_name,
      email: emp.email,
      department: emp.department,
      title: emp.title,
      status: emp.status,
    },
    assets,
    licenses,
    lines,
    counts: { assets: assets.length, licenses: licenses.length, lines: lines.length },
  };
}

module.exports = { getMyZimmet };
