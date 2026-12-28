'use strict';
const { query, withTransaction } = require('./pool');
const { HttpError } = require('../../utils/httpError');
const { isUuid } = require('./rowMapper');
const managerSql = `SELECT u.id,e.id employee_id,e.full_name,u.email FROM users u
JOIN employees e ON lower(e.email)=lower(u.email)
WHERE u.status='Active' AND e.status='Active'
AND NOT EXISTS (SELECT FROM employees dup WHERE lower(dup.email)=lower(e.email) AND dup.id<>e.id)
AND (EXISTS(SELECT FROM departments WHERE manager_employee_id=e.id)
 OR EXISTS(SELECT FROM teams WHERE lead_employee_id=e.id)
 OR EXISTS(SELECT FROM employees WHERE manager_employee_id=e.id AND status='Active'))`;

function manages(u) {
  return (
    u.role === 'Owner' ||
    (u.role === 'Admin' &&
      (!u.permissionGroupId || u.permissionGroupId === require('./permissionService').SYSTEM_GROUPS.ADMIN) &&
      !Object.keys(u.customConstraints || {}).length)
  );
}
async function scope(u) {
  if (manages(u)) return null;
  if (!isUuid(u.uid)) return [];
  const { rows } = await query(
    `SELECT d.name FROM renewal_access g JOIN departments d ON d.id=g.department_id
 JOIN (${managerSql}) m ON m.id=g.user_id AND m.employee_id=g.employee_id WHERE g.user_id=$1`,
    [u.uid],
  );
  return rows.map((r) => r.name);
}
async function requireAccess(u, write = true) {
  if (!(await query('SELECT 1 FROM app_settings WHERE id=1 AND renewals_enabled')).rowCount)
    throw HttpError.notFound('Module disabled');
  if (manages(u)) return null;
  if (!write) {
    const allowed = await scope(u);
    if (allowed.length) return allowed;
  }
  throw HttpError.forbidden('Budget access required');
}
const buys = async (u) => {
  const { checkPermission } = require('./permissionService');
  return (await checkPermission(u, 'procurement', 'manage')) && (await checkPermission(u, 'dashboard', 'read'));
};
const moduleOn = async () =>
  (await query('SELECT 1 FROM app_settings WHERE id=1 AND renewals_enabled')).rowCount > 0;
/** Purchasing sets budgets. An unrestricted Admin does too, without gaining purchasing. */
const writesBudgets = async (u) => (await buys(u)) || (manages(u) && (await moduleOn()));
const readsAllBudgets = writesBudgets;
/** Departments whose budget this user may read; null = all of them. */
const budgetScope = async (u) => ((await readsAllBudgets(u)) ? null : requireAccess(u, false));

async function settings(u) {
  await requireAccess(u);
  const managers = (await query(managerSql + ' AND u.id<>$1 ORDER BY e.full_name', [u.uid])).rows;
  const departments = (await query('SELECT id,name FROM departments ORDER BY name')).rows;
  const grants = (
    await query(
      `SELECT g.user_id,g.department_id,u.email,e.full_name,d.name FROM renewal_access g JOIN users u ON u.id=g.user_id JOIN employees e ON e.id=g.employee_id JOIN departments d ON d.id=g.department_id ORDER BY e.full_name,d.name`,
    )
  ).rows;
  return { managers, departments, grants };
}
async function grant(u, { user, department, enabled }) {
  await requireAccess(u);
  if (!isUuid(user) || !isUuid(department) || typeof enabled !== 'boolean' || (enabled && user === u.uid))
    throw HttpError.badRequest('Invalid grant');
  await withTransaction(async (db) => {
    const r = enabled
      ? await db.query(
          `INSERT INTO renewal_access(user_id,employee_id,department_id,granted_by)
 SELECT m.id,m.employee_id,d.id,$3 FROM (${managerSql}) m CROSS JOIN departments d WHERE m.id=$1 AND d.id=$2
 ON CONFLICT DO NOTHING`,
          [user, department, u.uid],
        )
      : await db.query('DELETE FROM renewal_access WHERE user_id=$1 AND department_id=$2', [
          user,
          department,
        ]);
    if (!r.rowCount) throw HttpError.badRequest('Invalid grant');
    await db.query("INSERT INTO system_audit_log(action,actor_id,meta) VALUES('renewal.access',$1,$2)", [
      u.uid,
      { user, department, enabled },
    ]);
  });
}
module.exports = { manages, scope, requireAccess, writesBudgets, readsAllBudgets, budgetScope, settings, grant };
