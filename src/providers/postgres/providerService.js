/** Providers & contracts — vendor contacts and commercial agreements. */
const { query, withTransaction } = require('./pool');
const { isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const { toDateString } = require('../../utils/pgDate');
const { DEFAULT_CURRENCY } = require('../../utils/defaults');
const { getSettings } = require('./settingsService');
const { sanitizeHttpUrl } = require('../../utils/httpUrl');
const { checkPermission } = require('./permissionService');

const PROVIDER_STATUSES = new Set(['Active', 'Inactive']);
const CONTRACT_STATUSES = new Set(['Draft', 'Active', 'Expired', 'Cancelled', 'Renewed']);
const BILLING_CYCLES = new Set(['Monthly', 'Quarterly', 'Annual', 'One-time', 'Other']);
const CONTRACT_VISIBILITIES = new Set(['Public', 'Confidential']);

function parseVisibility(raw, { allowConfidential, fallback = 'Public' } = {}) {
  if (raw == null || raw === '') return fallback;
  const v = String(raw).trim();
  if (!CONTRACT_VISIBILITIES.has(v)) {
    throw HttpError.badRequest('visibility must be Public or Confidential');
  }
  if (v === 'Confidential' && !allowConfidential) {
    throw HttpError.forbidden('You do not have permission to set contract visibility to Confidential');
  }
  return v;
}

/**
 * Check if a user can read a contract, considering IAM view_confidential permission.
 * Falls back to legacy role check if user has no permission group.
 */
async function assertContractReadable(contract, user) {
  if (!contract) throw HttpError.notFound('Contract not found');
  if (contract.visibility === 'Confidential') {
    const canView = await checkPermission(user, 'contract', 'view_confidential');
    if (!canView) throw HttpError.notFound('Contract not found');
  }
  return contract;
}

async function defaultCostCurrency() {
  try {
    const s = await getSettings();
    return s.currency || DEFAULT_CURRENCY;
  } catch {
    return DEFAULT_CURRENCY;
  }
}

function normalizeCostCurrency(raw, fallback) {
  const s = trimOrNull(raw, 8);
  if (!s) return fallback || DEFAULT_CURRENCY;
  const c = s.toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw HttpError.badRequest('costCurrency must be a 3-letter ISO code');
  return c;
}

function trimOrNull(v, max = 256) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
}

function requireCategory(raw, label = 'category') {
  const cat = trimOrNull(raw, 60);
  if (!cat) throw HttpError.badRequest(`${label} is required`);
  return cat;
}

function parseDate(v) {
  if (v == null || v === '') return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith('0000') || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0,10) !== s) throw HttpError.badRequest(`Invalid date: ${v}`);
  return s;
}

function validateTerms(body, current = {}) {
  const start = body.startDate === undefined ? toDateString(current.startDate) : parseDate(body.startDate);
  const end = body.endDate === undefined ? toDateString(current.endDate) : parseDate(body.endDate);
  if (start && end && start > end) throw HttpError.badRequest('End date must not precede start date');
  const days = body.noticeDays;
  if (days != null && days !== '' && (!/^\d+$/.test(String(days)) || Number(days) > 2147483647)) {
    throw HttpError.badRequest('Notice period must be a non-negative whole number of days', { code: 'not_negative', field: 'noticeDays' });
  }
}

function parseMoney(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw HttpError.badRequest('costAmount must be a non-negative number', { code: 'not_negative', field: 'cost' });
  return n;
}

function parseBool(v, fallback = false) {
  if (v == null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  const s = String(v).toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return fallback;
}

function mapProvider(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    status: row.status,
    website: row.website,
    phone: row.phone,
    email: row.email,
    supportEmail: row.support_email,
    supportPhone: row.support_phone,
    supportPortal: row.support_portal,
    accountNumber: row.account_number,
    taxId: row.tax_id,
    contactName: row.contact_name,
    contactRole: row.contact_role,
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    contacts: Array.isArray(row.contacts) ? row.contacts : undefined,
    notes: row.notes || '',
    contractCount: row.contract_count != null ? Number(row.contract_count) : undefined,
    activeContractCount: row.active_contract_count != null ? Number(row.active_contract_count) : undefined,
    documentCount: row.document_count != null ? Number(row.document_count) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapContact(row) {
  if (!row) return null;
  return {
    id: row.id,
    providerId: row.provider_id,
    name: row.name,
    role: row.role || '',
    email: row.email || '',
    phone: row.phone || '',
    isPrimary: !!row.is_primary,
    sortOrder: row.sort_order != null ? Number(row.sort_order) : 0,
  };
}

function normalizeContactsInput(body, fallbackPrimary = null) {
  if (Array.isArray(body.contacts)) {
    const out = [];
    for (let i = 0; i < body.contacts.length; i++) {
      const c = body.contacts[i] || {};
      const name = trimOrNull(c.name, 200);
      if (!name) continue;
      out.push({
        name,
        role: trimOrNull(c.role, 120),
        email: trimOrNull(c.email, 200),
        phone: trimOrNull(c.phone, 64),
        isPrimary: !!c.isPrimary,
        sortOrder: Number.isFinite(Number(c.sortOrder)) ? Number(c.sortOrder) : i,
      });
    }
    if (out.length && !out.some((c) => c.isPrimary)) out[0].isPrimary = true;
    let sawPrimary = false;
    for (const c of out) {
      if (c.isPrimary) {
        if (sawPrimary) c.isPrimary = false;
        else sawPrimary = true;
      }
    }
    return out;
  }

  const touchedLegacy = ['contactName', 'contactRole', 'contactEmail', 'contactPhone']
    .some((k) => Object.prototype.hasOwnProperty.call(body, k));
  if (!touchedLegacy) {
    // PATCH without contacts: leave existing rows alone
    return fallbackPrimary ? null : [];
  }

  const name = trimOrNull(body.contactName, 200);
  if (!name) return [];
  return [{
    name,
    role: trimOrNull(body.contactRole, 120),
    email: trimOrNull(body.contactEmail, 200),
    phone: trimOrNull(body.contactPhone, 64),
    isPrimary: true,
    sortOrder: 0,
  }];
}

async function listContactsForProviders(providerIds) {
  if (!providerIds.length) return new Map();
  const { rows } = await query(
    `SELECT * FROM provider_contacts
     WHERE provider_id = ANY($1::uuid[])
     ORDER BY is_primary DESC, sort_order ASC, name ASC`,
    [providerIds]
  );
  const map = new Map();
  for (const row of rows) {
    const c = mapContact(row);
    if (!map.has(c.providerId)) map.set(c.providerId, []);
    map.get(c.providerId).push(c);
  }
  return map;
}

async function attachContacts(providers) {
  const list = Array.isArray(providers) ? providers : [providers];
  const ids = list.map((p) => p.id).filter(Boolean);
  const byId = await listContactsForProviders(ids);
  for (const p of list) {
    const contacts = byId.get(p.id) || [];
    p.contacts = contacts;
    const primary = contacts.find((c) => c.isPrimary) || contacts[0] || null;
    if (primary) {
      p.contactName = primary.name;
      p.contactRole = primary.role || '';
      p.contactEmail = primary.email || '';
      p.contactPhone = primary.phone || '';
    }
  }
  return Array.isArray(providers) ? list : list[0];
}

async function replaceContacts(client, providerId, contacts) {
  await client.query('DELETE FROM provider_contacts WHERE provider_id = $1', [providerId]);
  let primary = { name: null, role: null, email: null, phone: null };
  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    await client.query(
      `INSERT INTO provider_contacts
         (provider_id, name, role, email, phone, is_primary, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [providerId, c.name, c.role, c.email, c.phone, !!c.isPrimary, c.sortOrder ?? i]
    );
    if (c.isPrimary) primary = c;
  }
  if (!primary.name && contacts[0]) primary = contacts[0];
  await client.query(
    `UPDATE providers SET
       contact_name = $2, contact_role = $3, contact_email = $4, contact_phone = $5,
       updated_at = now()
     WHERE id = $1`,
    [providerId, primary.name || null, primary.role || null, primary.email || null, primary.phone || null]
  );
}

function mapContract(row) {
  if (!row) return null;
  return {
    id: row.id,
    providerId: row.provider_id,
    providerName: row.provider_name || null,
    providerCategory: row.provider_category || null,
    companyId: row.company_id || null,
    companyName: row.company_name || null,
    title: row.title,
    contractNumber: row.contract_number,
    category: row.category,
    status: row.status,
    visibility: row.visibility || 'Public',
    startDate: toDateString(row.start_date),
    endDate: toDateString(row.end_date),
    renewalDate: toDateString(row.renewal_date),
    noticeDays: row.notice_days,
    autoRenew: !!row.auto_renew,
    costAmount: row.cost_amount != null ? Number(row.cost_amount) : null,
    costCurrency: row.cost_currency || DEFAULT_CURRENCY,
    billingCycle: row.billing_cycle,
    ownerEmployee: row.owner_employee_id
      ? { id: row.owner_employee_id, fullName: row.owner_employee_name }
      : null,
    notes: row.notes || '',
    documentCount: row.document_count != null ? Number(row.document_count) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listProviders({ status, category, search, user } = {}) {
  const where = [];
  const params = [];
  if (status && PROVIDER_STATUSES.has(status)) {
    params.push(status);
    where.push(`p.status = $${params.length}`);
  }
  if (category && String(category).trim()) {
    params.push(String(category).trim());
    where.push(`p.category = $${params.length}`);
  }
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim().toLowerCase()}%`);
    const i = params.length;
    where.push(`(
      lower(p.name) LIKE $${i}
      OR lower(coalesce(p.contact_name, '')) LIKE $${i}
      OR lower(coalesce(p.email, '')) LIKE $${i}
      OR lower(coalesce(p.phone, '')) LIKE $${i}
      OR lower(coalesce(p.account_number, '')) LIKE $${i}
      OR EXISTS (
        SELECT 1 FROM provider_contacts pc
        WHERE pc.provider_id = p.id
          AND (
            lower(pc.name) LIKE $${i}
            OR lower(coalesce(pc.email, '')) LIKE $${i}
            OR lower(coalesce(pc.phone, '')) LIKE $${i}
          )
      )
    )`);
  }
  const canViewConf = user ? await checkPermission(user, 'contract', 'view_confidential') : false;
  const vis = canViewConf
    ? ''
    : ` AND c.visibility = 'Public'`;
  const sql = `
    SELECT p.*,
      (SELECT COUNT(*)::int FROM contracts c WHERE c.provider_id = p.id${vis}) AS contract_count,
      (SELECT COUNT(*)::int FROM contracts c WHERE c.provider_id = p.id AND c.status = 'Active' AND (c.end_date IS NULL OR c.end_date >= CURRENT_DATE)${vis}) AS active_contract_count,
      (SELECT COUNT(*)::int FROM provider_documents d WHERE d.provider_id = p.id) AS document_count
    FROM providers p
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY p.name`;
  const { rows } = await query(sql, params);
  return attachContacts(rows.map(mapProvider));
}

async function getProvider(id, { user } = {}) {
  if (!isUuid(id)) throw HttpError.notFound(`Provider ${id} not found`);
  const canViewConf = user ? await checkPermission(user, 'contract', 'view_confidential') : false;
  const vis = canViewConf
    ? ''
    : ` AND c.visibility = 'Public'`;
  const { rows } = await query(
    `SELECT p.*,
      (SELECT COUNT(*)::int FROM contracts c WHERE c.provider_id = p.id${vis}) AS contract_count,
      (SELECT COUNT(*)::int FROM contracts c WHERE c.provider_id = p.id AND c.status = 'Active' AND (c.end_date IS NULL OR c.end_date >= CURRENT_DATE)${vis}) AS active_contract_count,
      (SELECT COUNT(*)::int FROM provider_documents d WHERE d.provider_id = p.id) AS document_count
     FROM providers p WHERE p.id = $1`,
    [id]
  );
  if (!rows[0]) throw HttpError.notFound(`Provider ${id} not found`);
  return attachContacts(mapProvider(rows[0]));
}

async function createProvider(body = {}) {
  const name = trimOrNull(body.name, 200);
  if (!name) throw HttpError.badRequest('name is required');
  const category = requireCategory(body.category || 'Other');
  const status = body.status || 'Active';
  if (!PROVIDER_STATUSES.has(status)) throw HttpError.badRequest('Invalid status');
  const contacts = normalizeContactsInput(body) || [];

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO providers (
         name, category, status, website, phone, email,
         support_email, support_phone, support_portal,
         account_number, tax_id,
         contact_name, contact_role, contact_email, contact_phone, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING *`,
      [
        name, category, status,
        sanitizeHttpUrl(body.website, { max: 500, field: 'website' }),
        trimOrNull(body.phone, 64),
        trimOrNull(body.email, 200),
        trimOrNull(body.supportEmail, 200),
        trimOrNull(body.supportPhone, 64),
        sanitizeHttpUrl(body.supportPortal, { max: 500, field: 'supportPortal' }),
        trimOrNull(body.accountNumber, 128),
        trimOrNull(body.taxId, 64),
        null, null, null, null,
        trimOrNull(body.notes, 4000) || '',
      ]
    );
    await replaceContacts(client, rows[0].id, contacts);
    const mapped = mapProvider({ ...rows[0], contract_count: 0, active_contract_count: 0 });
    return attachContacts(mapped);
  });
}

async function updateProvider(id, body = {}, { user } = {}) {
  if (!isUuid(id)) throw HttpError.notFound(`Provider ${id} not found`);
  const cur = await getProvider(id, { user });
  const name = body.name !== undefined ? trimOrNull(body.name, 200) : cur.name;
  if (!name) throw HttpError.badRequest('name is required');
  const category = body.category !== undefined ? requireCategory(body.category) : cur.category;
  const status = body.status !== undefined ? body.status : cur.status;
  if (!PROVIDER_STATUSES.has(status)) throw HttpError.badRequest('Invalid status');

  const pick = (key, curKey, max) =>
    (body[key] !== undefined ? trimOrNull(body[key], max) : cur[curKey]);
  const pickUrl = (key, curKey) =>
    (body[key] !== undefined
      ? sanitizeHttpUrl(body[key], { max: 500, field: key })
      : cur[curKey]);

  const contacts = normalizeContactsInput(body, cur);

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE providers SET
         name = $2, category = $3, status = $4,
         website = $5, phone = $6, email = $7,
         support_email = $8, support_phone = $9, support_portal = $10,
         account_number = $11, tax_id = $12,
         notes = $13, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        id, name, category, status,
        pickUrl('website', 'website'),
        pick('phone', 'phone', 64),
        pick('email', 'email', 200),
        pick('supportEmail', 'supportEmail', 200),
        pick('supportPhone', 'supportPhone', 64),
        pickUrl('supportPortal', 'supportPortal'),
        pick('accountNumber', 'accountNumber', 128),
        pick('taxId', 'taxId', 64),
        body.notes !== undefined ? (trimOrNull(body.notes, 4000) || '') : cur.notes,
      ]
    );
    if (contacts) await replaceContacts(client, id, contacts);
    const mapped = mapProvider({
      ...rows[0],
      contract_count: cur.contractCount,
      active_contract_count: cur.activeContractCount,
      document_count: cur.documentCount,
    });
    return attachContacts(mapped);
  });
}

async function deleteProvider(id) {
  if (!isUuid(id)) throw HttpError.notFound(`Provider ${id} not found`);
  const { rows: linked } = await query(
    'SELECT COUNT(*)::int AS n FROM contracts WHERE provider_id = $1',
    [id]
  );
  if (linked[0].n > 0) {
    throw HttpError.conflict(
      `Cannot delete provider — ${linked[0].n} contract(s) still linked. Remove or reassign them first.`
    );
  }
  const { rowCount } = await query('DELETE FROM providers WHERE id = $1', [id]);
  if (!rowCount) throw HttpError.notFound(`Provider ${id} not found`);
  return { id, deleted: true };
}

async function resolveOwner(employeeId) {
  if (!employeeId) return { id: null, name: null };
  if (!isUuid(employeeId)) throw HttpError.badRequest('Invalid ownerEmployeeId');
  const { rows } = await query(
    'SELECT id, full_name FROM employees WHERE id = $1',
    [employeeId]
  );
  if (!rows[0]) throw HttpError.badRequest('Owner employee not found');
  return { id: rows[0].id, name: rows[0].full_name };
}

async function listContracts({ status, providerId, ownerEmployeeId, search, expiringWithinDays, user } = {}) {
  const where = [];
  const params = [];
  if (status && CONTRACT_STATUSES.has(status)) {
    params.push(status);
    where.push(`(CASE WHEN c.status='Active' AND c.end_date < CURRENT_DATE THEN 'Expired' ELSE c.status END) = $${params.length}`);
  }
  if (providerId) {
    if (!isUuid(providerId)) throw HttpError.badRequest('Invalid providerId');
    params.push(providerId);
    where.push(`c.provider_id = $${params.length}`);
  }
  if (ownerEmployeeId) {
    if (!isUuid(ownerEmployeeId)) throw HttpError.badRequest('Invalid ownerEmployeeId');
    params.push(ownerEmployeeId);
    where.push(`c.owner_employee_id = $${params.length}`);
  }
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim().toLowerCase()}%`);
    const i = params.length;
    where.push(`(
      lower(c.title) LIKE $${i}
      OR lower(coalesce(c.contract_number, '')) LIKE $${i}
      OR lower(p.name) LIKE $${i}
    )`);
  }
  if (expiringWithinDays != null && expiringWithinDays !== '') {
    const days = Number(expiringWithinDays);
    if (!Number.isInteger(days) || days < 0) {
      throw HttpError.badRequest('expiringWithinDays must be a non-negative integer');
    }
    params.push(days);
    where.push(`c.end_date IS NOT NULL
      AND c.end_date >= CURRENT_DATE
      AND c.end_date <= CURRENT_DATE + ($${params.length}::int * INTERVAL '1 day')
      AND c.status = 'Active'`);
  }
  const canViewConf = user ? await checkPermission(user, 'contract', 'view_confidential') : false;
  if (!canViewConf) {
    where.push(`c.visibility = 'Public'`);
  }
  const sql = `
    SELECT c.*, p.name AS provider_name, p.category AS provider_category,
      co.name AS company_name,
      (SELECT COUNT(*)::int FROM contract_documents d WHERE d.contract_id = c.id) AS document_count
    FROM contracts c
    JOIN providers p ON p.id = c.provider_id
    LEFT JOIN companies co ON co.id = c.company_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY
      CASE WHEN c.end_date IS NULL THEN 1 ELSE 0 END,
      c.end_date ASC NULLS LAST,
      c.title`;
  const { rows } = await query(sql, params);
  return rows.map(mapContract);
}

async function getContract(id, { user } = {}) {
  if (!isUuid(id)) throw HttpError.notFound(`Contract ${id} not found`);
  const { rows } = await query(
    `SELECT c.*, p.name AS provider_name, p.category AS provider_category,
      co.name AS company_name,
      (SELECT COUNT(*)::int FROM contract_documents d WHERE d.contract_id = c.id) AS document_count
     FROM contracts c
     JOIN providers p ON p.id = c.provider_id
     LEFT JOIN companies co ON co.id = c.company_id
     WHERE c.id = $1`,
    [id]
  );
  if (!rows[0]) throw HttpError.notFound(`Contract ${id} not found`);
  return assertContractReadable(mapContract(rows[0]), user);
}

/** Which group entity signed the contract; unset files under the default company. */
async function resolveContractCompanyId(companyId) {
  if (companyId === null || companyId === '') return null;
  if (companyId !== undefined) {
    if (!isUuid(companyId)) throw HttpError.badRequest('companyId must be a company id');
    return companyId;
  }
  const fallback = await require('./companyService').getDefaultCompany().catch(() => null);
  return fallback ? fallback.id : null;
}

async function createContract(body = {}, { user } = {}) {
  validateTerms(body);
  const title = trimOrNull(body.title, 300);
  if (!title) throw HttpError.badRequest('title is required');
  if (!body.providerId || !isUuid(body.providerId)) {
    throw HttpError.badRequest('providerId is required');
  }
  await getProvider(body.providerId, { user });

  const category = requireCategory(body.category || 'Other');
  const status = body.status || 'Active';
  if (!CONTRACT_STATUSES.has(status)) throw HttpError.badRequest('Invalid status');
  const billingCycle = body.billingCycle || 'Annual';
  if (!BILLING_CYCLES.has(billingCycle)) throw HttpError.badRequest('Invalid billingCycle');
  const allowConfidential = user ? await checkPermission(user, 'contract', 'view_confidential') : false;
  const visibility = parseVisibility(body.visibility, { allowConfidential, fallback: 'Public' });

  const owner = await resolveOwner(body.ownerEmployeeId);
  const fallbackCur = await defaultCostCurrency();

  const { rows } = await query(
    `INSERT INTO contracts (
       provider_id, title, contract_number, category, status, visibility,
       start_date, end_date, renewal_date, notice_days, auto_renew,
       cost_amount, cost_currency, billing_cycle,
       owner_employee_id, owner_employee_name, notes, company_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [
      body.providerId,
      title,
      trimOrNull(body.contractNumber, 128),
      category,
      status,
      visibility,
      parseDate(body.startDate),
      parseDate(body.endDate),
      parseDate(body.renewalDate),
      body.noticeDays === '' || body.noticeDays == null ? null : Number(body.noticeDays),
      parseBool(body.autoRenew, false),
      parseMoney(body.costAmount),
      normalizeCostCurrency(body.costCurrency, fallbackCur),
      billingCycle,
      owner.id,
      owner.name,
      trimOrNull(body.notes, 4000) || '',
      await resolveContractCompanyId(body.companyId),
    ]
  );
  const { rows: p } = await query('SELECT name, category FROM providers WHERE id = $1', [body.providerId]);
  return mapContract({
    ...rows[0],
    provider_name: p[0].name,
    provider_category: p[0].category,
  });
}

async function updateContract(id, body = {}, { user } = {}) {
  const cur = await getContract(id, { user });
  validateTerms(body, cur);
  const title = body.title !== undefined ? trimOrNull(body.title, 300) : cur.title;
  if (!title) throw HttpError.badRequest('title is required');

  let providerId = cur.providerId;
  if (body.providerId !== undefined) {
    if (!isUuid(body.providerId)) throw HttpError.badRequest('Invalid providerId');
    await getProvider(body.providerId, { user });
    providerId = body.providerId;
  }

  const category = body.category !== undefined ? requireCategory(body.category) : cur.category;
  const status = body.status !== undefined ? body.status : cur.status;
  if (!CONTRACT_STATUSES.has(status)) throw HttpError.badRequest('Invalid status');
  const billingCycle = body.billingCycle !== undefined ? body.billingCycle : cur.billingCycle;
  if (!BILLING_CYCLES.has(billingCycle)) throw HttpError.badRequest('Invalid billingCycle');
  const allowConfidential = user ? await checkPermission(user, 'contract', 'view_confidential') : false;
  const visibility = body.visibility !== undefined
    ? parseVisibility(body.visibility, { allowConfidential, fallback: cur.visibility || 'Public' })
    : (cur.visibility || 'Public');

  let ownerId = cur.ownerEmployee ? cur.ownerEmployee.id : null;
  let ownerName = cur.ownerEmployee ? cur.ownerEmployee.fullName : null;
  if (body.ownerEmployeeId !== undefined) {
    const owner = await resolveOwner(body.ownerEmployeeId || null);
    ownerId = owner.id;
    ownerName = owner.name;
  }

  const { rows } = await query(
    `UPDATE contracts SET
       provider_id = $2, title = $3, contract_number = $4, category = $5, status = $6, visibility = $7,
       start_date = $8, end_date = $9, renewal_date = $10, notice_days = $11, auto_renew = $12,
       cost_amount = $13, cost_currency = $14, billing_cycle = $15,
       owner_employee_id = $16, owner_employee_name = $17, notes = $18,
       company_id = $19, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [
      id,
      providerId,
      title,
      body.contractNumber !== undefined ? trimOrNull(body.contractNumber, 128) : cur.contractNumber,
      category,
      status,
      visibility,
      // cur.* are pg DATE values, i.e. JS Date objects — String(d).slice(0,10)
      // yields "Thu Jan 01" and postgres rejects it, so a PATCH that did not
      // resend the dates used to 500. toDateString handles both shapes.
      body.startDate !== undefined ? parseDate(body.startDate) : toDateString(cur.startDate),
      body.endDate !== undefined ? parseDate(body.endDate) : toDateString(cur.endDate),
      body.renewalDate !== undefined ? parseDate(body.renewalDate) : toDateString(cur.renewalDate),
      body.noticeDays !== undefined
        ? (body.noticeDays === '' || body.noticeDays == null ? null : Number(body.noticeDays))
        : cur.noticeDays,
      body.autoRenew !== undefined ? parseBool(body.autoRenew, false) : cur.autoRenew,
      body.costAmount !== undefined ? parseMoney(body.costAmount) : cur.costAmount,
      body.costCurrency !== undefined
        ? normalizeCostCurrency(body.costCurrency, cur.costCurrency || DEFAULT_CURRENCY)
        : cur.costCurrency,
      billingCycle,
      ownerId,
      ownerName,
      body.notes !== undefined ? (trimOrNull(body.notes, 4000) || '') : cur.notes,
      body.companyId !== undefined ? await resolveContractCompanyId(body.companyId) : (cur.companyId || null),
    ]
  );
  const { rows: p } = await query('SELECT name, category FROM providers WHERE id = $1', [providerId]);
  return mapContract({
    ...rows[0],
    provider_name: p[0].name,
    provider_category: p[0].category,
  });
}

async function deleteContract(id, { user } = {}) {
  await getContract(id, { user });
  const { rowCount } = await query('DELETE FROM contracts WHERE id = $1', [id]);
  if (!rowCount) throw HttpError.notFound(`Contract ${id} not found`);
  return { id, deleted: true };
}

async function summary({ user } = {}) {
  const canViewConf = user ? await checkPermission(user, 'contract', 'view_confidential') : false;
  const visClause = canViewConf ? '' : ` AND visibility = 'Public'`;
  const [{ rows: p }, { rows: c }, { rows: soon }] = await Promise.all([
    query(`SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status = 'Active')::int AS active
      FROM providers`),
    query(`SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status = 'Active' AND (end_date IS NULL OR end_date >= CURRENT_DATE))::int AS active,
      COUNT(*) FILTER (WHERE status = 'Expired' OR (status = 'Active' AND end_date < CURRENT_DATE))::int AS expired
      FROM contracts WHERE true${visClause}`),
    query(`SELECT COUNT(*)::int AS n FROM contracts
      WHERE status = 'Active'
        AND end_date IS NOT NULL
        AND end_date >= CURRENT_DATE
        AND end_date <= CURRENT_DATE + INTERVAL '60 days'${visClause}`),
  ]);
  return {
    providers: p[0],
    contracts: c[0],
    expiringWithin60Days: soon[0].n,
  };
}

/**
 * Distinct provider/contract categories that are actually in use. The managed
 * category lists (app_settings) are UNIONed with these so a category can never
 * silently vanish from the dropdowns while a record still uses it.
 */
async function categoriesInUse() {
  const [p, c] = await Promise.all([
    query("SELECT DISTINCT category FROM providers WHERE category IS NOT NULL AND btrim(category) <> ''"),
    query("SELECT DISTINCT category FROM contracts WHERE category IS NOT NULL AND btrim(category) <> ''"),
  ]);
  return {
    provider: p.rows.map((r) => r.category),
    contract: c.rows.map((r) => r.category),
  };
}

module.exports = {
  listProviders,
  getProvider,
  createProvider,
  updateProvider,
  deleteProvider,
  listContracts,
  getContract,
  createContract,
  updateContract,
  deleteContract,
  categoriesInUse,
  summary,
};
