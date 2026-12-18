// Called inside the same transaction that deactivates the employee.
// Even if post-commit Portal cleanup fails, no login or invite may survive.
module.exports = async function closeEmployeeAccess(tx, employeeId, email) {
  const { HttpError } = require('../../utils/httpError');
  const scheduled = await tx.query(
    "SELECT 1 FROM employee_onboardings WHERE employee_id=$1 AND status='scheduled' LIMIT 1", [employeeId]);
  if (scheduled.rowCount) throw HttpError.conflict('Cancel or complete the scheduled onboarding before deactivating this employee');
  if ((await tx.query("SELECT id FROM users WHERE lower(email)=lower($1) AND role='Owner' FOR UPDATE",[email])).rowCount)
    throw HttpError.conflict('Transfer ownership first');
  await tx.query(
    "UPDATE users SET status='Disabled', sessions_revoked_at=now() WHERE role<>'Owner' AND lower(email)=lower($1)",
    [email]);
  await tx.query('DELETE FROM hr_onboard_contacts WHERE request_id IN (SELECT id FROM hr_requests WHERE employee_id=$1)', [employeeId]);
  await tx.query(
    `UPDATE hr_requests SET fulfilled_at=now(), status='acknowledged', acknowledged_at=COALESCE(acknowledged_at,now())
      WHERE employee_id=$1 AND type='offboard' AND status='acknowledged' AND fulfilled_at IS NULL`,
    [employeeId]);
};
