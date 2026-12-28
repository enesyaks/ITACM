/** Mobile line (SIM / phone number) inventory — assignable to employees. */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const { cleanPhone, phoneKey, parsePhone } = require('../../utils/phoneNumber');

const {encryptSecret,decryptSecret} = require('../../utils/secretCrypto');

function publicLine(row) {
  const {puk_cipher,commitment_notified,...line}=row;
  return mapRow(line);
}

const STATUSES = ['Active', 'Suspended', 'Cancelled'];

function sanitize(body, { partial = false } = {}) {
  const { phoneNumber, operator, plan, simSerial, monthlyCost, status, notes, companyId } = body || {};
  if ((!partial || phoneNumber !== undefined) && (typeof phoneNumber !== 'string' || !phoneNumber.trim())) {
    throw HttpError.badRequest('phoneNumber is required');
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    throw HttpError.badRequest(`status must be one of: ${STATUSES.join(', ')}`);
  }
  const data = {};
  if (body?.commitmentEnd !== undefined) {
    const end=body.commitmentEnd || null;
    if (end && (!/^\d{4}-\d{2}-\d{2}$/.test(end) || !Number.isFinite(Date.parse(end)) ||
      new Date(end).toISOString().slice(0,10)!==end)) throw HttpError.badRequest('Invalid commitment end date');
    data.commitment_end=end;
  }
  if (body?.puk !== undefined && body.puk !== '') {
    if (body.puk!==null && (typeof body.puk!=='string' || !/^\d{8}$/.test(body.puk))) throw HttpError.badRequest('PUK must contain 8 digits');
    data.puk_cipher=body.puk===null ? null : encryptSecret(body.puk);
  }
  if (phoneNumber !== undefined) data.phone_number = partial ? cleanPhone(phoneNumber) : parsePhone(phoneNumber);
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

/**
 * One number is one line, whatever spaces or prefix it is written with. The
 * unique column only sees the text, and older installs can hold twins, so this
 * is checked here; the lock makes two people adding it at once take turns.
 */
async function assertPhoneAvailable(t, phone, excludeId = null) {
  const key = phoneKey(phone);
  await t.query("SELECT pg_advisory_xact_lock(hashtext('line:' || $1))", [key]);
  const { rows } = await t.query(
    `SELECT phone_number FROM mobile_lines
      WHERE right(regexp_replace(phone_number, '\\D', '', 'g'), 7) = $1 AND ($2::uuid IS NULL OR id <> $2)`,
    [key.slice(-7), excludeId]
  );
  const taken = rows.find((r) => phoneKey(r.phone_number) === key);
  if (taken) throw HttpError.conflict(`Line ${taken.phone_number} is already registered`, { code: 'phone_taken', value: taken.phone_number });
}

async function listLines({ status, employeeId, search, companyId, limit = 500, offset = 0 } = {}, allowSimSearch = true) {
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
      OR plan ILIKE $${params.length} ${allowSimSearch ? 'OR sim_serial ILIKE $'+params.length : ''}
      OR current_employee_name ILIKE $${params.length})`);
  }
  const pageSize = Number.isSafeInteger(Number(limit)) && Number(limit)>0 ? Math.min(Number(limit),5000) : 500;
  params.push(pageSize, Number.isSafeInteger(Number(offset)) && Number(offset)>0 ? Number(offset) : 0);
  const { rows } = await query(
    `SELECT id,phone_number,operator,plan,sim_serial,monthly_cost,status,current_employee_id,current_employee_name,
            reserved_for_employee_id,notes,created_at,updated_at,company_id,commitment_end::text AS commitment_end,
            (SELECT e.department FROM employees e WHERE e.id=coalesce(current_employee_id,reserved_for_employee_id)) AS department,
            (SELECT e.full_name FROM employees e WHERE e.id=reserved_for_employee_id) AS reserved_name,
            (SELECT c.name FROM companies c WHERE c.id = mobile_lines.company_id) AS company_name
       FROM mobile_lines ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY phone_number,id LIMIT $${params.length-1} OFFSET $${params.length}`, params
  );
  return rows.map(publicLine);
}

async function createLine(body) {
  const d = sanitize(body);
  if (d.company_id == null) {
    const fallback = await require('./companyService').getDefaultCompany().catch(() => null);
    d.company_id = fallback ? fallback.id : null;
  }
  await assertSimSerialAvailable(d.sim_serial);
  try {
    return await withTransaction(async (t) => {
      await assertPhoneAvailable(t, d.phone_number);
      const { rows } = await t.query(
      `INSERT INTO mobile_lines (phone_number, operator, plan, sim_serial, monthly_cost, status, notes, company_id, commitment_end, puk_cipher)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,'Active'),$7,$8,$9,$10) RETURNING *`,
      [d.phone_number, d.operator || null, d.plan || null, d.sim_serial || null,
       d.monthly_cost ?? null, d.status || null, d.notes || null, d.company_id ?? null,d.commitment_end,d.puk_cipher]
      );
      return publicLine(rows[0]);
    });
  } catch (err) {
    if (err.code === '23505') throw HttpError.conflict(`Line ${d.phone_number} is already registered`);
    throw err;
  }
}

function updateFields(cols) {
  const fields=cols.map((c,i)=>`${c} = $${i+2}`);
  if (cols.includes('sim_serial') && !cols.includes('puk_cipher'))
    fields.push(`puk_cipher=CASE WHEN sim_serial IS DISTINCT FROM $${cols.indexOf('sim_serial')+2} THEN NULL ELSE puk_cipher END`);
  if (cols.includes('commitment_end'))
    fields.push(`commitment_notified=CASE WHEN commitment_end IS DISTINCT FROM $${cols.indexOf('commitment_end')+2} THEN NULL ELSE commitment_notified END`);
  return fields.join(', ');
}

/** An edit is held to the number rules only when it changes the number, so older lines stay editable. */
async function checkNewPhone(t, row, d) {
  if (d.phone_number === undefined || d.phone_number === cleanPhone(row.phone_number)) return;
  d.phone_number = parsePhone(d.phone_number);
  if (phoneKey(d.phone_number) !== phoneKey(row.phone_number)) await assertPhoneAvailable(t, d.phone_number, row.id);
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
      await checkNewPhone(t, row, d);
      const cols = Object.keys(d);
      const sets = updateFields(cols);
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
      return publicLine(upd.rows[0]);
    });
  }

  try {
    return await withTransaction(async (t) => {
      const cur = await t.query('SELECT id, phone_number FROM mobile_lines WHERE id = $1 FOR UPDATE', [id]);
      if (!cur.rows[0]) throw HttpError.notFound('Line not found');
      await checkNewPhone(t, cur.rows[0], d);
      const cols = Object.keys(d);
      const { rows } = await t.query(
        `UPDATE mobile_lines SET ${updateFields(cols)}, updated_at = now() WHERE id = $1 RETURNING *`,
        [id, ...cols.map((c) => d[c])]
      );
      return publicLine(rows[0]);
    });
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
    const e = await t.query("SELECT id, full_name FROM employees WHERE id = $1 AND status='Active' FOR UPDATE", [employeeId]);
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
    return publicLine(upd.rows[0]);
  });
}

async function unassignLine(id, itUser, expectedHolder, transaction) {
  if (!isUuid(id)) throw HttpError.notFound('Line not found');
  const run = async (t) => {
    const l = await t.query('SELECT * FROM mobile_lines WHERE id = $1 FOR UPDATE', [id]);
    if (!l.rows[0]) throw HttpError.notFound('Line not found');
    const row = l.rows[0];
    if (!row.current_employee_id) throw HttpError.conflict('Line is not assigned');
    if (expectedHolder && expectedHolder!==row.current_employee_id) throw HttpError.conflict('Line holder changed');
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
    return publicLine(upd.rows[0]);
  };
  return transaction ? run(transaction) : withTransaction(run);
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

async function lineHistory(id) {
  if (!isUuid(id)) throw HttpError.notFound('Line not found');
  return mapRows((await query(`SELECT employee_name,action_type,changed_by_name,"timestamp",phone_number
    FROM mobile_line_history WHERE line_id=$1 ORDER BY "timestamp" DESC,action_type ASC`,[id])).rows);
}

async function revealPuk(id) {
  if (!isUuid(id)) throw HttpError.notFound('Line not found');
  const {rows:[line]}=await query('SELECT puk_cipher FROM mobile_lines WHERE id=$1',[id]);
  if (!line) throw HttpError.notFound('Line not found');
  return {puk:decryptSecret(line.puk_cipher) || null};
}

async function transferLine(id,from,to,user) {
  if (![id,from,to].every(isUuid) || from===to) throw HttpError.badRequest('Select a different employee');
  return withTransaction(async tx=>{
    const {rows:[recipient]}=await tx.query("SELECT full_name FROM employees WHERE id=$1 AND status='Active' FOR UPDATE",[to]);
    if (!recipient) throw HttpError.conflict('Recipient is not active');
    const {rows:[old]}=await tx.query("SELECT * FROM mobile_lines WHERE id=$1 AND current_employee_id=$2 AND status='Active' AND reserved_for_employee_id IS NULL FOR UPDATE",[id,from]);
    if (!old) throw HttpError.conflict('Line unavailable or holder changed');
    const {rows:[updated]}=await tx.query(`UPDATE mobile_lines SET current_employee_id=$2,current_employee_name=$3,updated_at=now()
      WHERE id=$1 RETURNING *`,[id,to,recipient.full_name]);
    await tx.query(`INSERT INTO mobile_line_history(line_id,phone_number,employee_id,employee_name,action_type,changed_by,changed_by_name)
      VALUES($1,$2,$3,$4,'line_unassigned',$7,$8),($1,$2,$5,$6,'line_assigned',$7,$8)`,
      [id,old.phone_number,from,old.current_employee_name,to,recipient.full_name,user.uid||user.id,user.username||user.email]);
    return publicLine(updated);
  });
}

async function notifyExpiring() {
  const {rows}=await query(`SELECT 1 FROM mobile_lines
    WHERE status<>'Cancelled' AND commitment_end BETWEEN CURRENT_DATE AND CURRENT_DATE+30
    AND commitment_notified IS DISTINCT FROM commitment_end LIMIT 1`);
  if (!rows.length) return;
  const {checkPermission}=require('./permissionService');
  const staff=await query(`SELECT id AS uid,role,email,permission_group_id AS "permissionGroupId" FROM users
    WHERE status='Active' AND role NOT IN ('HR','Portal')`);
  const ids=[];
  for (const u of staff.rows) {
    if (await checkPermission(u,'line','read') && (await checkPermission(u,'line','manage') || await checkPermission(u,'line','update'))) ids.push(u.uid);
  }
  if (!ids.length) return;
  await query(`WITH due AS (
    UPDATE mobile_lines SET commitment_notified=commitment_end WHERE status<>'Cancelled'
      AND commitment_end BETWEEN CURRENT_DATE AND CURRENT_DATE+30 AND commitment_notified IS DISTINCT FROM commitment_end
      RETURNING id,phone_number,commitment_end)
    INSERT INTO notifications(user_id,type,title,body,link)
      SELECT recipient,'line_commitment','Mobil hat · Contract expiry',phone_number||' · '||commitment_end::text,'#/lines?line='||id
      FROM due CROSS JOIN unnest($1::uuid[]) AS recipient`,[ids]);
}

module.exports = { transferLine,lineHistory,revealPuk,notifyExpiring,listLines, createLine, updateLine, assignLine, unassignLine, listLineHistoryForEmployee };
