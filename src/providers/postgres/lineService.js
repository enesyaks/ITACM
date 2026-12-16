/** Mobile line (SIM / phone number) inventory — assignable to employees. */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

const STATUSES = ['Active', 'Suspended', 'Cancelled'];

function sanitize(body, { partial = false } = {}) {
  const { phoneNumber, operator, plan, simSerial, monthlyCost, status, notes, companyId } = body || {};
  if (!partial && (!phoneNumber || !String(phoneNumber).trim())) {
    throw HttpError.badRequest('phoneNumber is required');
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    throw HttpError.badRequest(`status must be one of: ${STATUSES.join(', ')}`);
  }
  const data = {};
  if (phoneNumber !== undefined) data.phone_number = String(phoneNumber).trim();
  if (operator !== undefined) data.operator = operator ? String(operator).trim() : null;
  if (plan !== undefined) data.plan = plan ? String(plan).trim() : null;
  if (simSerial !== undefined) data.sim_serial = simSerial ? String(simSerial).trim() : null;
  if (monthlyCost !== undefined) {
    const c = monthlyCost === '' || monthlyCost == null ? null : Number(monthlyCost);
    if (c !== null && (!Number.isFinite(c) || c < 0)) throw HttpError.badRequest('monthlyCost must be a positive number');
    data.monthly_cost = c;
  }
  if (status !== undefined) data.status = status;
  if (notes !== undefined) data.notes = notes ? String(notes).trim() : null;
  // Which entity holds the subscription — a line can be handed to an employee of
  // another company in the group, same as a laptop.
  if (companyId !== undefined) {
    if (companyId == null || companyId === '') data.company_id = null;
    else if (!isUuid(companyId)) throw HttpError.badRequest('companyId must be a company id');
    else data.company_id = companyId;
  }
  return data;
}

// SIM serial is optional but must be unique when set. Enforced in the app
// (not a DB index) because existing rows may hold blanks/legacy duplicates.
async function assertSimSerialAvailable(simSerial, { excludeId } = {}) {
  const s = simSerial ? String(simSerial).trim() : '';
  if (!s) return;
  const params = [s];
  let sql = 'SELECT phone_number FROM mobile_lines WHERE lower(btrim(sim_serial)) = lower(btrim($1::text))';
  if (excludeId) { params.push(excludeId); sql += ' AND id <> $2'; }
  sql += ' LIMIT 1';
  const { rows } = await query(sql, params);
  if (rows[0]) {
    throw HttpError.conflict(`This SIM serial is already registered on line ${rows[0].phone_number}`);
  }
}

async function listLines({ status, employeeId, search, companyId, limit = 500, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (status) { params.push(status); where.push(`status = $${params.length}`); }
  if (companyId) {
    if (companyId === 'none') where.push('company_id IS NULL');
    else if (!isUuid(companyId)) return [];
    else { params.push(companyId); where.push(`company_id = $${params.length}`); }
  }
  if (employeeId) {
    if (!isUuid(employeeId)) return [];
    params.push(employeeId); where.push(`current_employee_id = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(phone_number ILIKE $${params.length} OR operator ILIKE $${params.length}
      OR plan ILIKE $${params.length} OR sim_serial ILIKE $${params.length}
      OR current_employee_name ILIKE $${params.length})`);
  }
  const pageSize = Number.isSafeInteger(Number(limit)) && Number(limit)>0 ? Math.min(Number(limit),5000) : 500;
  params.push(pageSize, Number.isSafeInteger(Number(offset)) && Number(offset)>0 ? Number(offset) : 0);
  const { rows } = await query(
    `SELECT mobile_lines.*,
            (SELECT c.name FROM companies c WHERE c.id = mobile_lines.company_id) AS company_name
       FROM mobile_lines ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY phone_number,id LIMIT $${params.length-1} OFFSET $${params.length}`, params
  );
  return rows.map(mapRow);
}

async function createLine(body) {
  const d = sanitize(body);
  if (d.company_id == null) {
    const fallback = await require('./companyService').getDefaultCompany().catch(() => null);
    d.company_id = fallback ? fallback.id : null;
  }
  await assertSimSerialAvailable(d.sim_serial);
  try {
    const { rows } = await query(
      `INSERT INTO mobile_lines (phone_number, operator, plan, sim_serial, monthly_cost, status, notes, company_id)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,'Active'),$7,$8) RETURNING *`,
      [d.phone_number, d.operator || null, d.plan || null, d.sim_serial || null,
       d.monthly_cost ?? null, d.status || null, d.notes || null, d.company_id ?? null]
    );
    return mapRow(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw HttpError.conflict(`Line ${d.phone_number} is already registered`);
    throw err;
  }
}

async function updateLine(id, body, itUser) {
  if (!isUuid(id)) throw HttpError.notFound('Line not found');
  const d = sanitize(body, { partial: true });
  if (!Object.keys(d).length) throw HttpError.badRequest('No updatable fields provided');
  if (d.sim_serial !== undefined) await assertSimSerialAvailable(d.sim_serial, { excludeId: id });

  // Cancelling a line terminates it — it can never be assigned again
  // (assignLine requires status 'Active'). Leaving it attached would keep a dead
  // number on the employee's profile and in their asset count forever, so the
  // cancel must ALSO detach it, exactly like an unassign, and log the handback.
  // Row-locked in one transaction so a concurrent assign/unassign can't race it.
  if (d.status === 'Cancelled') {
    return withTransaction(async (t) => {
      const l = await t.query('SELECT * FROM mobile_lines WHERE id = $1 FOR UPDATE', [id]);
      if (!l.rows[0]) throw HttpError.notFound('Line not found');
      const row = l.rows[0];
      const cols = Object.keys(d);
      const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
      const upd = await t.query(
        `UPDATE mobile_lines
            SET ${sets}, current_employee_id = NULL, current_employee_name = NULL,
                reserved_for_employee_id = NULL, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [id, ...cols.map((c) => d[c])]
      );
      if (row.current_employee_id) {
        const by = (itUser && (itUser.uid || itUser.id)) || null;
        const byName = (itUser && (itUser.username || itUser.email)) || 'IT';
        await t.query(
          `INSERT INTO mobile_line_history
             (line_id, phone_number, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
           VALUES ($1,$2,$3,$4,'line_unassigned',$5,$6,$7)`,
          [id, row.phone_number, row.current_employee_id, row.current_employee_name,
            `İptal edildi${[row.operator, row.plan].filter(Boolean).length ? ' · ' + [row.operator, row.plan].filter(Boolean).join(' · ') : ''}`,
            by, byName]
        );
      }
      return mapRow(upd.rows[0]);
    });
  }

  const cols = Object.keys(d);
  const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
  try {
    const { rows } = await query(
      `UPDATE mobile_lines SET ${sets}, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, ...cols.map((c) => d[c])]
    );
    if (!rows[0]) throw HttpError.notFound('Line not found');
    return mapRow(rows[0]);
  } catch (err) {
    if (err.code === '23505') throw HttpError.conflict('That phone number is already registered');
    throw err;
  }
}

async function assignLine(id, employeeId, itUser) {
  if (!isUuid(id)) throw HttpError.notFound('Line not found');
  if (!isUuid(employeeId)) throw HttpError.badRequest('A valid employeeId is required');
  return withTransaction(async (t) => {
    const l = await t.query('SELECT * FROM mobile_lines WHERE id = $1 FOR UPDATE', [id]);
    if (!l.rows[0]) throw HttpError.notFound('Line not found');
    if (l.rows[0].current_employee_id) throw HttpError.conflict(`Line ${l.rows[0].phone_number} is already assigned to ${l.rows[0].current_employee_name}`);
    if (l.rows[0].status !== 'Active') throw HttpError.conflict('Only Active lines can be assigned');
    if (l.rows[0].reserved_for_employee_id && l.rows[0].reserved_for_employee_id !== employeeId) {
      throw HttpError.conflict(`Line ${l.rows[0].phone_number} is reserved for another employee onboarding`);
    }
    const e = await t.query('SELECT id, full_name FROM employees WHERE id = $1', [employeeId]);
    if (!e.rows[0]) throw HttpError.notFound('Employee not found');
    const upd = await t.query(
      `UPDATE mobile_lines SET current_employee_id = $2, current_employee_name = $3,
              reserved_for_employee_id = NULL, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, employeeId, e.rows[0].full_name]
    );
    const by = itUser && (itUser.uid || itUser.id) || null;
    const byName = (itUser && (itUser.username || itUser.email)) || 'IT';
    await t.query(
      `INSERT INTO mobile_line_history
         (line_id, phone_number, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
       VALUES ($1,$2,$3,$4,'line_assigned',$5,$6,$7)`,
      [id, l.rows[0].phone_number, employeeId, e.rows[0].full_name,
       [l.rows[0].operator, l.rows[0].plan].filter(Boolean).join(' · ') || '',
       by, byName]
    );
    return mapRow(upd.rows[0]);
  });
}

async function unassignLine(id, itUser) {
  if (!isUuid(id)) throw HttpError.notFound('Line not found');
  return withTransaction(async (t) => {
    const l = await t.query('SELECT * FROM mobile_lines WHERE id = $1 FOR UPDATE', [id]);
    if (!l.rows[0]) throw HttpError.notFound('Line not found');
    const row = l.rows[0];
    if (!row.current_employee_id) throw HttpError.conflict('Line is not assigned');
    const upd = await t.query(
      `UPDATE mobile_lines SET current_employee_id = NULL, current_employee_name = NULL, updated_at = now()
       WHERE id = $1 RETURNING *`, [id]
    );
    const by = itUser && (itUser.uid || itUser.id) || null;
    const byName = (itUser && (itUser.username || itUser.email)) || 'IT';
    await t.query(
      `INSERT INTO mobile_line_history
         (line_id, phone_number, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
       VALUES ($1,$2,$3,$4,'line_unassigned',$5,$6,$7)`,
      [id, row.phone_number, row.current_employee_id, row.current_employee_name,
       [row.operator, row.plan].filter(Boolean).join(' · ') || '',
       by, byName]
    );
    return mapRow(upd.rows[0]);
  });
}

/** Assign / take-back events for one employee (employee history timeline). */
async function listLineHistoryForEmployee(employeeId, limit = 100) {
  if (!isUuid(employeeId)) return [];
  const { rows } = await query(
    `SELECT * FROM mobile_line_history WHERE employee_id = $1
     ORDER BY "timestamp" DESC LIMIT $2`,
    [employeeId, Math.min(Number(limit) || 100, 500)]
  );
  return mapRows(rows);
}

module.exports = { listLines, createLine, updateLine, assignLine, unassignLine, listLineHistoryForEmployee };
