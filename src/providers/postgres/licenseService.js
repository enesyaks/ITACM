/** License service (postgres) — seat allocation is atomic via row locks. */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

const PRIVILEGED_ROLES = new Set(['Owner', 'Admin']);

function maskLicenseKey(key, privileged) {
  if (privileged || !key) return key;
  const s = String(key);
  if (s.length <= 4) return '••••';
  return '••••-••••-••••-' + s.slice(-4);
}

function mapLicenseRow(row, privileged) {
  const mapped = mapRow(row);
  if (!mapped) return null;
  mapped.licenseKey = maskLicenseKey(mapped.licenseKey, privileged);
  return attachLifecycle(mapped);
}

/** Derive lifecycle label from status + expiration (for UI pills / dashboard). */
function attachLifecycle(lic) {
  if (!lic) return lic;
  const status = (lic.status || 'active').toLowerCase();
  if (status === 'cancelled') {
    lic.lifecycle = 'cancelled';
    lic.daysLeft = null;
    return lic;
  }
  const exp = lic.expirationDate ? new Date(lic.expirationDate) : null;
  if (!exp || Number.isNaN(exp.getTime())) {
    lic.lifecycle = 'active';
    lic.daysLeft = null;
    return lic;
  }
  // The expiration date is inclusive, using the same UTC day as the API date fields.
  const daysLeft = Math.floor(exp.getTime() / 86400000) - Math.floor(Date.now() / 86400000);
  lic.daysLeft = daysLeft;
  if (daysLeft < 0) lic.lifecycle = 'expired';
  else if (daysLeft <= 30) lic.lifecycle = 'expiring';
  else lic.lifecycle = 'active';
  return lic;
}

function assertActiveLicense(lic) {
  if (attachLifecycle({ expirationDate: lic.expiration_date, status: lic.status }).lifecycle === 'expired') {
    throw HttpError.conflict('Renew this expired license before assigning it', { code: 'license_expired' });
  }
  if ((lic.status || 'active') === 'cancelled') {
    throw HttpError.conflict(`${lic.software_name || 'License'} is cancelled — renew it before use`);
  }
}

/**
 * Seats consumed = employee zimmet (licenses.used_seats) + devices linked via
 * asset_licenses. Support/appliance licenses are typically device-bound.
 */
async function listLicenses({ limit = 200, offset = 0, privileged = false, includeCancelled = true, companyId } = {}) {
  const showCancelled = includeCancelled === true || includeCancelled === 'true'
    || includeCancelled === undefined;
  // Company scope for the reports page; ignored when unset.
  const params = [];
  const conds = [];
  if (!showCancelled) conds.push("COALESCE(l.status, 'active') <> 'cancelled'");
  if (companyId) {
    if (companyId === 'none') conds.push('l.company_id IS NULL');
    else if (!isUuid(companyId)) return [];
    else { params.push(companyId); conds.push(`l.company_id = $${params.length}`); }
  }
  const whereSql = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const { rows } = await query(
    `SELECT l.*, l.xmin::text AS edit_version,
       p.name AS provider_name,
       c.title AS contract_title,
       c.contract_number AS contract_number,
       COALESCE(al.asset_count, 0)::int AS linked_assets,
       COALESCE(ea.emp_count, 0)::int AS assigned_users,
       (l.used_seats + COALESCE(al.asset_count, 0))::int AS used_seats_total,
       COALESCE(dc.doc_count, 0)::int AS document_count,
       COALESCE(si.install_count, 0)::int AS discovered_installs,
       co.name AS company_name,
       contact.full_name AS responsible_employee_name,
       contact.status AS responsible_employee_status,
       c.owner_employee_name AS contract_owner_name
     FROM licenses l
     LEFT JOIN employees contact ON contact.id=l.responsible_employee_id
     LEFT JOIN companies co ON co.id = l.company_id
     LEFT JOIN providers p ON p.id = l.provider_id
     LEFT JOIN contracts c ON c.id = l.contract_id
     LEFT JOIN (
       SELECT license_id, COUNT(*)::int AS asset_count
       FROM asset_licenses GROUP BY license_id
     ) al ON al.license_id = l.id
     LEFT JOIN (
       SELECT license_id, COUNT(*)::int AS emp_count
       FROM license_assignments WHERE revoked_at IS NULL
       GROUP BY license_id
     ) ea ON ea.license_id = l.id
     LEFT JOIN (
       SELECT license_id, COUNT(*)::int AS doc_count
       FROM license_documents GROUP BY license_id
     ) dc ON dc.license_id = l.id
     LEFT JOIN (
       SELECT lower(software_name) AS sw_key, COUNT(*)::int AS install_count
       FROM software_installs
       GROUP BY lower(software_name)
     ) si ON si.sw_key = lower(l.software_name)
     ${whereSql}
     ORDER BY
       CASE WHEN COALESCE(l.status, 'active') = 'cancelled' THEN 1 ELSE 0 END,
       l.expiration_date ASC, l.id
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, Math.max(1, Math.min(Number(limit) || 200, 1000)), Math.max(0, Number(offset) || 0)]
  );
  return rows.map((r) => enrichListRow(r, privileged));
}

function enrichListRow(r, privileged) {
  const mapped = mapLicenseRow(r, privileged);
  if (!mapped) return mapped;
  mapped.linkedAssets = Number(r.linked_assets) || 0;
  mapped.assignedUsers = Number(r.assigned_users) || 0;
  mapped.usedSeats = Number(r.used_seats_total) || 0;
  mapped.documentCount = Number(r.document_count) || 0;
  mapped.discoveredInstalls = Number(r.discovered_installs) || 0;
  mapped.providerName = r.provider_name || null;
  mapped.contractTitle = r.contract_title || null;
  mapped.contractNumber = r.contract_number || null;
  if (mapped.purchaseAmount != null) mapped.purchaseAmount = Number(mapped.purchaseAmount);
  delete mapped.usedSeatsTotal;
  delete mapped.assetCount;
  delete mapped.empCount;
  delete mapped.docCount;
  return mapped;
}

async function getLicense(licenseId, { privileged = false } = {}) {
  if (!isUuid(licenseId)) throw HttpError.notFound(`License ${licenseId} not found`);
  const { rows } = await query(
    `SELECT l.*, l.xmin::text AS edit_version,
       p.name AS provider_name,
       c.title AS contract_title,
       c.contract_number AS contract_number,
       COALESCE(al.asset_count, 0)::int AS linked_assets,
       COALESCE(ea.emp_count, 0)::int AS assigned_users,
       (l.used_seats + COALESCE(al.asset_count, 0))::int AS used_seats_total,
       COALESCE(dc.doc_count, 0)::int AS document_count,
       co.name AS company_name,
       contact.full_name AS responsible_employee_name,
       contact.status AS responsible_employee_status,
       c.owner_employee_name AS contract_owner_name
     FROM licenses l
     LEFT JOIN employees contact ON contact.id=l.responsible_employee_id
     LEFT JOIN companies co ON co.id = l.company_id
     LEFT JOIN providers p ON p.id = l.provider_id
     LEFT JOIN contracts c ON c.id = l.contract_id
     LEFT JOIN (
       SELECT license_id, COUNT(*)::int AS asset_count
       FROM asset_licenses GROUP BY license_id
     ) al ON al.license_id = l.id
     LEFT JOIN (
       SELECT license_id, COUNT(*)::int AS emp_count
       FROM license_assignments WHERE revoked_at IS NULL
       GROUP BY license_id
     ) ea ON ea.license_id = l.id
     LEFT JOIN (
       SELECT license_id, COUNT(*)::int AS doc_count
       FROM license_documents GROUP BY license_id
     ) dc ON dc.license_id = l.id
     WHERE l.id = $1`,
    [licenseId]
  );
  if (!rows[0]) throw HttpError.notFound(`License ${licenseId} not found`);
  return enrichListRow(rows[0], privileged);
}

async function resolvePurchaseFields(body = {}, run = query) {
  let providerId = body.providerId === '' || body.providerId == null ? null : body.providerId;
  let contractId = body.contractId === '' || body.contractId == null ? null : body.contractId;
  let vendor = body.vendor != null ? String(body.vendor).trim() : undefined;
  let purchaseType = body.purchaseType === '' || body.purchaseType == null
    ? null : String(body.purchaseType).toLowerCase();
  if (purchaseType && !['contract', 'invoice'].includes(purchaseType)) {
    throw HttpError.badRequest('purchaseType must be contract or invoice');
  }

  if (providerId) {
    if (!isUuid(providerId)) throw HttpError.badRequest('Invalid providerId');
    const { rows } = await run('SELECT id, name FROM providers WHERE id = $1', [providerId]);
    if (!rows[0]) throw HttpError.badRequest('Provider not found');
    if (vendor === undefined || vendor === '') vendor = rows[0].name;
  } else if (body.providerId === null || body.providerId === '') {
    providerId = null;
  }

  if (contractId) {
    if (!isUuid(contractId)) throw HttpError.badRequest('Invalid contractId');
    const { rows } = await run(
      'SELECT id, provider_id, title FROM contracts WHERE id = $1',
      [contractId]
    );
    if (!rows[0]) throw HttpError.badRequest('Contract not found');
    if (providerId && rows[0].provider_id !== providerId) {
      throw HttpError.badRequest('Contract does not belong to the selected provider');
    }
    if (!providerId) {
      providerId = rows[0].provider_id;
      const p = await run('SELECT name FROM providers WHERE id = $1', [providerId]);
      if ((!vendor || vendor === '') && p.rows[0]) vendor = p.rows[0].name;
    }
    if (!purchaseType) purchaseType = 'contract';
  } else if (body.contractId === null || body.contractId === '') {
    contractId = null;
  }

  if (purchaseType === 'invoice') {
    // One-off invoice path — do not keep a linked contract.
    contractId = null;
  } else if (purchaseType === 'contract') {
    // Contract path — invoice number is not the proof of purchase.
    // (invoiceNumber left as provided only when type is invoice; cleared below)
  }

  const invoiceNumber = purchaseType === 'invoice' && body.invoiceNumber != null
    ? (String(body.invoiceNumber).trim() || null)
    : (purchaseType === 'contract' ? null
      : (body.invoiceNumber != null ? (String(body.invoiceNumber).trim() || null) : undefined));
  let purchaseDate = undefined;
  if (body.purchaseDate !== undefined) {
    if (!body.purchaseDate) purchaseDate = null;
    else {
      const d = new Date(body.purchaseDate);
      if (Number.isNaN(d.getTime())) throw HttpError.badRequest('Invalid purchaseDate');
      purchaseDate = body.purchaseDate;
    }
  }
  let purchaseAmount = undefined;
  if (body.purchaseAmount !== undefined) {
    if (body.purchaseAmount === null || body.purchaseAmount === '') purchaseAmount = null;
    else {
      const n = Number(body.purchaseAmount);
      if (!Number.isFinite(n) || n < 0) throw HttpError.badRequest('Invalid purchaseAmount');
      purchaseAmount = n;
    }
  }
  const purchaseCurrency = body.purchaseCurrency != null
    ? (String(body.purchaseCurrency).trim().toUpperCase().slice(0, 8) || null)
    : undefined;

  return {
    providerId,
    contractId,
    vendor,
    purchaseType,
    invoiceNumber,
    purchaseDate,
    purchaseAmount,
    purchaseCurrency,
  };
}

/**
 * Owning entity for a licence pool. An unset value files under the default
 * company so reports never show a company-less row on a multi-company install.
 */
async function resolveCompanyId(companyId) {
  if (companyId === null || companyId === '') return null;
  if (companyId !== undefined) {
    if (!isUuid(companyId)) throw HttpError.badRequest('companyId must be a company id');
    return companyId;
  }
  const fallback = await require('./companyService').getDefaultCompany().catch(() => null);
  return fallback ? fallback.id : null;
}

async function renewalContact(id, run = query) {
  if (id == null || id === '') return null;
  if (!isUuid(id) || !(await run("SELECT 1 FROM employees WHERE id=$1 AND status='Active'", [id])).rowCount) {
    throw HttpError.badRequest('Select an active employee as renewal contact');
  }
  return id;
}

async function createLicense(body) {
  const { softwareName, totalSeats, expirationDate } = body || {};
  if (!softwareName || !String(softwareName).trim()) {
    throw HttpError.badRequest('softwareName is required');
  }
  // License key is optional (volume/enterprise pools often have no per-seat key).
  const licenseKey = body.licenseKey != null ? String(body.licenseKey).trim() : '';
  const seats = Number(totalSeats);
  if (!Number.isInteger(seats) || seats < 1) throw HttpError.badRequest('totalSeats must be a positive integer');
  if (!expirationDate) throw HttpError.badRequest('expirationDate is required');

  const purchase = await resolvePurchaseFields(body);
  const vendor = purchase.vendor != null ? purchase.vendor : (body.vendor || null);

  const { rows } = await query(
    `INSERT INTO licenses (
       software_name, vendor, license_key, total_seats, expiration_date,
       provider_id, contract_id, purchase_type, invoice_number,
       purchase_date, purchase_amount, purchase_currency, company_id, responsible_employee_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING id`,
    [
      String(softwareName).trim(),
      vendor || null,
      licenseKey,
      seats,
      new Date(expirationDate),
      purchase.providerId,
      purchase.contractId,
      purchase.purchaseType,
      purchase.invoiceNumber ?? null,
      purchase.purchaseDate ?? null,
      purchase.purchaseAmount ?? null,
      purchase.purchaseCurrency ?? null,
      await resolveCompanyId(body.companyId),
      await renewalContact(body.responsibleEmployeeId),
    ]
  );
  return getLicense(rows[0].id, { privileged: true });
}

/**
 * @param {object} [opts]
 * @param {boolean} [opts.privileged=false] — only a privileged caller (Owner /
 *   Admin) ever SAW the real license key; everyone else was served the masked
 *   form by mapLicenseRow. Accepting `licenseKey` back from them would persist
 *   the mask and destroy the real key, so it is ignored unless privileged.
 *   Non-privileged users set a new key through renewLicense instead.
 */
async function linkedDeviceCount(run, id) {
  const { rows } = await run('SELECT count(*)::int AS n FROM asset_licenses WHERE license_id=$1', [id]);
  return rows[0].n;
}

async function updateLicense(licenseId, body = {}, { privileged = false } = {}) {
  if (!isUuid(licenseId)) throw HttpError.notFound(`License ${licenseId} not found`);
  await withTransaction(async client => {
    const run = client.query.bind(client);
    const { rows: cur } = await run('SELECT *, xmin::text AS edit_version FROM licenses WHERE id = $1 FOR NO KEY UPDATE', [licenseId]);
    if (!cur[0]) throw HttpError.notFound(`License ${licenseId} not found`);

    if (body.editVersion !== undefined && body.editVersion !== cur[0].edit_version) {
      throw HttpError.conflict('License changed. Refresh before saving.', { code: 'stale_edit' });
    }
    const purchase = await resolvePurchaseFields({
      providerId: body.providerId !== undefined ? body.providerId : cur[0].provider_id,
      contractId: body.contractId !== undefined ? body.contractId : cur[0].contract_id,
      purchaseType: body.purchaseType !== undefined ? body.purchaseType : cur[0].purchase_type,
      invoiceNumber: body.invoiceNumber !== undefined ? body.invoiceNumber : cur[0].invoice_number,
      purchaseDate: body.purchaseDate !== undefined ? body.purchaseDate : cur[0].purchase_date,
      purchaseAmount: body.purchaseAmount !== undefined ? body.purchaseAmount : cur[0].purchase_amount,
      purchaseCurrency: body.purchaseCurrency !== undefined ? body.purchaseCurrency : cur[0].purchase_currency,
      vendor: body.vendor !== undefined ? body.vendor : cur[0].vendor,
    }, run);

    const softwareName = body.softwareName != null ? String(body.softwareName).trim() : cur[0].software_name;
    const licenseKey = (privileged && body.licenseKey != null)
      ? String(body.licenseKey).trim()
      : cur[0].license_key;
    let totalSeats = cur[0].total_seats;
    if (body.totalSeats !== undefined) {
      totalSeats = Number(body.totalSeats);
      if (!Number.isInteger(totalSeats) || totalSeats < 1) {
        throw HttpError.badRequest('totalSeats must be a positive integer');
      }
      const devices = await linkedDeviceCount(run, licenseId);
      if (totalSeats < cur[0].used_seats + devices) {
        throw HttpError.conflict(`totalSeats cannot be below used seats (${cur[0].used_seats + devices})`);
      }
    }
    let expirationDate = cur[0].expiration_date;
    if (body.expirationDate) {
      expirationDate = new Date(body.expirationDate);
      if (Number.isNaN(expirationDate.getTime())) throw HttpError.badRequest('Invalid expirationDate');
    }

    await run(
      `UPDATE licenses SET
         software_name = $2,
         vendor = $3,
         license_key = $4,
         total_seats = $5,
         expiration_date = $6,
         provider_id = $7,
         contract_id = $8,
         purchase_type = $9,
         invoice_number = $10,
         purchase_date = $11,
         purchase_amount = $12,
         purchase_currency = $13,
         company_id = $14,
         responsible_employee_id = CASE WHEN $15 THEN $16 ELSE responsible_employee_id END
       WHERE id = $1`,
      [
        licenseId,
        softwareName,
        purchase.vendor != null ? purchase.vendor : cur[0].vendor,
        licenseKey,
        totalSeats,
        expirationDate,
        purchase.providerId,
        purchase.contractId,
        purchase.purchaseType,
        purchase.invoiceNumber !== undefined ? purchase.invoiceNumber : cur[0].invoice_number,
        purchase.purchaseDate !== undefined ? purchase.purchaseDate : cur[0].purchase_date,
        purchase.purchaseAmount !== undefined ? purchase.purchaseAmount : cur[0].purchase_amount,
        purchase.purchaseCurrency !== undefined ? purchase.purchaseCurrency : cur[0].purchase_currency,
        body.companyId !== undefined ? await resolveCompanyId(body.companyId) : cur[0].company_id,
        body.responsibleEmployeeId !== undefined,
        body.responsibleEmployeeId === cur[0].responsible_employee_id
          ? cur[0].responsible_employee_id : await renewalContact(body.responsibleEmployeeId, run),
      ]
    );
  });
  return getLicense(licenseId, { privileged: true });
}

/** Devices (network appliances etc.) linked to a license pool. */
async function listLinkedAssets(licenseId) {
  if (!isUuid(licenseId)) return [];
  const { rows } = await query(
    `SELECT a.id, a.asset_tag, a.brand, a.model, a.category, a.serial_number,
            a.status, a.location, a.current_employee_name
     FROM asset_licenses al
     JOIN assets a ON a.id = al.asset_id
     WHERE al.license_id = $1
     ORDER BY a.asset_tag ASC
     LIMIT 2000`,
    [licenseId]
  );
  return mapRows(rows);
}

/**
 * Ensure linking one more device (excluding an optional asset being re-synced)
 * would not exceed total_seats. Call inside a transaction that already locks
 * the license row when possible.
 */
async function assertCanLinkAsset(client, licenseId, { excludeAssetId = null } = {}) {
  const q = client && client.query ? client : { query };
  // Lock license row when inside a transaction to prevent seat oversubscribe races.
  const forUpdate = client && client.query ? ' FOR NO KEY UPDATE' : '';
  const licRes = await q.query(
    `SELECT id, software_name, used_seats, total_seats, status, expiration_date FROM licenses WHERE id = $1${forUpdate}`,
    [licenseId]
  );
  const lic = licRes.rows[0];
  if (!lic) throw HttpError.notFound(`License ${licenseId} not found`);
  assertActiveLicense(lic);

  const params = [licenseId];
  let sql = 'SELECT COUNT(*)::int AS c FROM asset_licenses WHERE license_id = $1';
  if (excludeAssetId) {
    params.push(excludeAssetId);
    sql += ` AND asset_id <> $${params.length}`;
  }
  const { rows } = await q.query(sql, params);
  const assetCount = rows[0].c;
  const used = lic.used_seats + assetCount;
  if (used >= lic.total_seats) {
    throw HttpError.conflict(
      `${lic.software_name}: no seats left (${used}/${lic.total_seats} used — including linked devices)`, { code: 'seats_full', value: lic.software_name, used, total: lic.total_seats }
    );
  }
  return lic;
}

async function adjustSeats(licenseId, delta) {
  const change = Number(delta);
  if (!Number.isInteger(change) || change === 0) {
    throw HttpError.badRequest('delta must be a non-zero integer (positive = claim, negative = release)');
  }
  if (!isUuid(licenseId)) throw HttpError.notFound(`License ${licenseId} not found`);

  return withTransaction(async (t) => {
    const { rows } = await t.query('SELECT * FROM licenses WHERE id = $1 FOR NO KEY UPDATE', [licenseId]);
    const lic = rows[0];
    if (!lic) throw HttpError.notFound(`License ${licenseId} not found`);

    if (change > 0) assertActiveLicense(lic);
    const next = lic.used_seats + change;
    if (next < 0) throw HttpError.conflict(`Cannot release ${-change} seats — only ${lic.used_seats} in use`);
    if (change < 0) {
      const assigned = await t.query('SELECT count(*)::int AS n FROM license_assignments WHERE license_id=$1 AND revoked_at IS NULL', [licenseId]);
      if (next < assigned.rows[0].n) throw HttpError.conflict('Revoke the employee assignment before releasing its seat');
    }
    const devices = await linkedDeviceCount(t.query.bind(t), licenseId);
    if (change > 0 && next + devices > lic.total_seats) {
      throw HttpError.conflict(`${lic.software_name}: no seats left (${lic.used_seats + devices}/${lic.total_seats} used)`, { code: 'seats_full', value: lic.software_name, used: lic.used_seats + devices, total: lic.total_seats });
    }

    await t.query('UPDATE licenses SET used_seats = $2 WHERE id = $1', [licenseId, next]);
    return { id: licenseId, softwareName: lic.software_name, usedSeats: next + devices, totalSeats: lic.total_seats };
  });
}

/**
 * Software zimmet: assign one seat of a license to an employee.
 * Transactional — seat count and the assignment row can never diverge.
 */
async function assignLicense(licenseId, employeeId, itUser, { requestApproval = false, replay = false } = {}) {
  if (!isUuid(licenseId)) throw HttpError.notFound(`License ${licenseId} not found`);
  if (!employeeId || !isUuid(employeeId)) throw HttpError.badRequest('A valid employeeId is required');

  // Resolve the configured chain before taking a connection for the seat lock.
  // An explicit request must never turn into an assignment if routing fails.
  const approvals = require('./approvalService');
  let prepared;
  if (requestApproval) {
    const { uid, username, email } = itUser;
    prepared = await approvals.createRequest({
      type: 'license_assign', requesterEmployeeId: employeeId, resourceRef: licenseId, prepare: true,
      payload: { licenseId, employeeId, itUser: { uid, username, email } },
    });
    if (!prepared.required) {
      throw HttpError.conflict('License approval unavailable', { code: 'license_approval_unavailable' });
    }
  }

  const result = await withTransaction(async (t) => {
    const licRes = await t.query('SELECT * FROM licenses WHERE id = $1 FOR NO KEY UPDATE', [licenseId]);
    const lic = licRes.rows[0];
    if (!lic) throw HttpError.notFound(`License ${licenseId} not found`);
    assertActiveLicense(lic);

    const empRes = await t.query('SELECT * FROM employees WHERE id = $1', [employeeId]);
    const emp = empRes.rows[0];
    if (!emp) throw HttpError.notFound(`Employee ${employeeId} not found`);
    if (emp.status !== 'Active') {
      throw HttpError.conflict(`Employee ${emp.full_name} is inactive — cannot receive software`);
    }

    const dupe = await t.query(
      `SELECT 1 FROM license_assignments
       WHERE license_id = $1 AND employee_id = $2 AND revoked_at IS NULL`,
      [licenseId, employeeId]
    );
    if (dupe.rows.length) {
      throw HttpError.conflict(`${lic.software_name} is already assigned to ${emp.full_name}`);
    }

    const assetCnt = await t.query(
      'SELECT COUNT(*)::int AS c FROM asset_licenses WHERE license_id = $1',
      [licenseId]
    );
    const consumed = lic.used_seats + assetCnt.rows[0].c;
    if (consumed >= lic.total_seats) {
      throw HttpError.conflict(
        `${lic.software_name}: no seats left (${consumed}/${lic.total_seats} used — including linked devices)`, { code: 'seats_full', value: lic.software_name, used: consumed, total: lic.total_seats }
      );
    }

    // Serialize both actions on the same license. Only the final approval may
    // fulfill a pending request, which stays pending until replay completes.
    if (!replay) {
      const pending = await t.query(`SELECT 1 FROM approval_requests
        WHERE type='license_assign' AND status='pending' AND requester_employee_id=$1
          AND lower(payload->>'licenseId')=$2 LIMIT 1`, [employeeId, lic.id]);
      if (pending.rowCount) {
        throw HttpError.conflict('License assignment pending', { code: 'license_approval_pending' });
      }
    }
    if (prepared) {
      const request = await prepared.insert(t.query.bind(t));
      return { pendingApproval: true, request };
    }

    await t.query('UPDATE licenses SET used_seats = used_seats + 1 WHERE id = $1', [licenseId]);
    const ins = await t.query(
      `INSERT INTO license_assignments
         (license_id, software_name, employee_id, employee_name, assigned_by, assigned_by_name)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [licenseId, lic.software_name, employeeId, emp.full_name, itUser.uid, itUser.username || itUser.email]
    );
    return mapRow(ins.rows[0]);
  });
  if (result.pendingApproval) await approvals.announceStep(result.request);
  return result;
}

/** Revoke a software assignment (zimmet düşürme) and free the seat. */
async function revokeAssignment(assignmentId, itUser, beforeRevoke) {
  if (!isUuid(assignmentId)) throw HttpError.notFound(`Assignment ${assignmentId} not found`);

  return withTransaction(async (t) => {
    const res = await t.query('SELECT * FROM license_assignments WHERE id = $1 FOR UPDATE', [assignmentId]);
    const a = res.rows[0];
    if (!a) throw HttpError.notFound(`Assignment ${assignmentId} not found`);
    if (a.revoked_at) throw HttpError.conflict('This assignment is already revoked');
    if (beforeRevoke) await beforeRevoke(t, a);

    await t.query(
      'UPDATE license_assignments SET revoked_at = now(), revoked_by = $2 WHERE id = $1',
      [assignmentId, itUser.uid]
    );
    await t.query(
      'UPDATE licenses SET used_seats = GREATEST(used_seats - 1, 0) WHERE id = $1',
      [a.license_id]
    );
    return { id: assignmentId, licenseId: a.license_id, softwareName: a.software_name, employeeName: a.employee_name };
  });
}

/** List assignments filtered by license and/or employee; active only by default. */
async function listAssignments({ licenseId, employeeId, includeRevoked, companyId, limit = 5000, offset = 0 } = {}) {
  const where = [];
  const params = [];
  // Scope by the licence owner, including when an employee works for a different company.
  if (companyId) {
    if (companyId === 'none') where.push('license_id IN (SELECT id FROM licenses WHERE company_id IS NULL)');
    else if (!isUuid(companyId)) return [];
    else {
      params.push(companyId);
      where.push(`license_id IN (SELECT id FROM licenses WHERE company_id = $${params.length})`);
    }
  }
  if (licenseId) {
    if (!isUuid(licenseId)) return [];
    params.push(licenseId); where.push(`license_id = $${params.length}`);
  }
  if (employeeId) {
    if (!isUuid(employeeId)) return [];
    params.push(employeeId); where.push(`employee_id = $${params.length}`);
  }
  if (!(includeRevoked === 'true' || includeRevoked === true)) where.push('revoked_at IS NULL');

  // Email and department live on the employee row rather than being copied onto
  // the assignment, so the holders list and its CSV export can show who someone
  // actually is. LEFT JOIN: a removed employee still lists its seat.
  const { rows } = await query(
    `SELECT la.*, e.email AS employee_email, e.department
       FROM license_assignments la
       LEFT JOIN employees e ON e.id = la.employee_id
      ${where.length ? 'WHERE ' + where.map((w) => 'la.' + w).join(' AND ') : ''}
      ORDER BY la.assigned_at DESC, la.id
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, Math.max(1, Math.min(Number(limit) || 5000, 5000)), Math.max(0, Number(offset) || 0)]
  );
  return mapRows(rows);
}

/**
 * Renew a license pool: set a new expiration (required) and optionally a new
 * key. Reactivates cancelled licenses.
 */
async function renewLicense(licenseId, { expirationDate, licenseKey } = {}, itUser) {
  if (!isUuid(licenseId)) throw HttpError.notFound(`License ${licenseId} not found`);
  if (!expirationDate) throw HttpError.badRequest('expirationDate is required to renew');
  const nextExp = new Date(expirationDate);
  if (Number.isNaN(nextExp.getTime())) throw HttpError.badRequest('Invalid expirationDate');
  if (nextExp.getTime() < Date.now() - 86400000) {
    throw HttpError.badRequest('Renewal expiration must be today or in the future');
  }

  const { rows } = await query(
    `UPDATE licenses SET
       expiration_date = $2,
       license_key = COALESCE($3, license_key),
       status = 'active',
       cancelled_at = NULL,
       cancelled_by = NULL,
       cancelled_note = NULL,
       renewed_at = now(),
       renewed_by = $4
     WHERE id = $1 AND (status = 'cancelled' OR expiration_date IS NULL OR expiration_date < $2)
     RETURNING *`,
    [
      licenseId,
      nextExp,
      licenseKey && String(licenseKey).trim() ? String(licenseKey).trim() : null,
      itUser?.uid || itUser?.email || null,
    ]
  );
  if (!rows[0]) {
    if ((await query('SELECT id FROM licenses WHERE id=$1',[licenseId])).rowCount) {
      throw HttpError.conflict('Renewal must extend the current expiration date');
    }
    throw HttpError.notFound(`License ${licenseId} not found`);
  }
  return mapLicenseRow(rows[0], true);
}

/**
 * Cancel / retire a license pool (no longer renewed). Hidden from expiry alerts.
 */
async function cancelLicense(licenseId, { note } = {}, itUser) {
  if (!isUuid(licenseId)) throw HttpError.notFound(`License ${licenseId} not found`);

  const { rows: cur } = await query('SELECT * FROM licenses WHERE id = $1', [licenseId]);
  if (!cur[0]) throw HttpError.notFound(`License ${licenseId} not found`);
  if (cur[0].status === 'cancelled') throw HttpError.conflict('License is already cancelled');

  const { rows } = await query(
    `UPDATE licenses SET
       status = 'cancelled',
       cancelled_at = now(),
       cancelled_by = $2,
       cancelled_note = $3
     WHERE id = $1
     RETURNING *`,
    [licenseId, itUser?.uid || itUser?.email || null, note ? String(note).trim().slice(0, 500) : null]
  );
  return mapLicenseRow(rows[0], true);
}

/** Replay a license assignment that was approved through the approval workflow.
 *  payload = { licenseId, employeeId, itUser }; itUser is the original requester. */
async function replayApproved(payload = {}, actor = {}) {
  const itUser = payload.itUser || { uid: 'approval', username: actor.name || 'Approval', email: null };
  return assignLicense(payload.licenseId, payload.employeeId, itUser, { replay: true });
}

module.exports = {
  listLicenses, getLicense, createLicense, updateLicense, adjustSeats,
  assignLicense, replayApproved, revokeAssignment, listAssignments,
  listLinkedAssets, assertActiveLicense, assertCanLinkAsset, renewLicense, cancelLicense,
  maskLicenseKey, PRIVILEGED_ROLES,
};
