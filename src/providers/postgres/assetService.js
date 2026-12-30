/** Asset service (postgres) — Hardware Inventory backend. */
const { query, withTransaction } = require('./pool');
const { mapAsset, mapRows, isUuid } = require('./rowMapper');
const { parseParentIdsFromBody, syncAssetParents } = require('./assetParentLinks');
const {
  normalizeSerial, assertSerialAvailable,
  assertImeiFormat, assertImeiAvailable, assertImeiPairDistinct, conflictFromUniqueViolation,
} = require('./assetSerial');
const { HttpError } = require('../../utils/httpError');
const { isFutureDay } = require('../../utils/purchaseDate');
const { DEFAULT_CURRENCY } = require('../../utils/defaults');
const { normalizeSale, formatSaleSummary, appendSaleToNotes } = require('../../utils/saleNote');
const { resolveLifecycles, depreciationFor, lifecycleProgress } = require('../../utils/depreciation');

/** Merged category-lifecycle map (defaults + instance overrides), loaded once per read. */
async function loadLifecycles() {
  const { rows } = await query('SELECT lifecycles FROM app_settings WHERE id = 1');
  return resolveLifecycles(rows[0]?.lifecycles);
}

const STATUSES = ['In Stock', 'Assigned', 'In Repair', 'Scrap', 'Sold', 'Reserved'];
// Statuses a brand-new asset may be created with. 'Assigned' and 'In Repair'
// are excluded because each requires a companion record the create path does
// not produce — a handover receipt (+ employee + counter) or a maintenance log.
// Creating them directly leaves a holder-less "Assigned" / repair-less
// "In Repair" row that bypasses those flows, their audit trail, and approvals.
const CREATE_STATUSES = new Set(['In Stock', 'Reserved', 'Scrap', 'Sold']);
const INFRA_CATEGORIES = new Set(['Network', 'Server']);
const INFRA_ROLES = new Set([
  'Switch', 'Firewall', 'Access Point', 'Router', 'Load Balancer',
  'Hypervisor', 'Physical Server', 'Storage', 'Appliance', 'Other',
]);
const MAX_ASSET_LICENSES = 20;

const buildQrCodeString = (assetTag) => `ITACPRO|ASSET|${assetTag}`;

async function resolveResponsibleEmployee(employeeId) {
  if (employeeId === null || employeeId === '') {
    return { responsible_employee_id: null, responsible_employee_name: null };
  }
  if (!isUuid(employeeId)) throw HttpError.badRequest('responsibleEmployeeId must be a valid UUID');
  const { rows } = await query('SELECT id, full_name FROM employees WHERE id = $1', [employeeId]);
  if (!rows[0]) throw HttpError.badRequest('Responsible employee not found');
  return {
    responsible_employee_id: rows[0].id,
    responsible_employee_name: rows[0].full_name,
  };
}

function assertInfraPlacement({ category, location, responsible_employee_id }) {
  if (!INFRA_CATEGORIES.has(category)) return;
  if (!location) {
    throw HttpError.badRequest('Location is required for Network/Server equipment');
  }
  if (!responsible_employee_id) {
    throw HttpError.badRequest('A responsible person is required for Network/Server equipment');
  }
}

function clearInfraFields(data) {
  data.infra_role = null;
  data.rack = null;
  data.rack_unit = null;
  data.rack_u_start = null;
  data.rack_u_size = null;
  data.firmware_version = null;
  data.firmware_updated_at = null;
  data.mgmt_ip = null;
  data.parent_asset_id = null;
}

function actorFrom(itUser) {
  if (!itUser) return { id: 'system', name: 'system' };
  return {
    id: itUser.uid || itUser.id || 'system',
    name: itUser.username || itUser.email || itUser.uid || 'system',
  };
}

async function insertAssetHistory(client, {
  assetId, assetTag, actionType, notes = '',
  employeeId = null, employeeName = null, itUser = null,
}) {
  const actor = actorFrom(itUser);
  await client.query(
    `INSERT INTO asset_history
       (asset_id, asset_tag, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      assetId,
      assetTag,
      employeeId || null,
      employeeName || null,
      actionType,
      notes || '',
      actor.id,
      actor.name,
    ]
  );
}

function describeFieldDiffs(before, after, fields) {
  const parts = [];
  for (const { key, label, fmt } of fields) {
    const a = before[key];
    const b = after[key];
    const sa = a == null || a === '' ? '—' : (fmt ? fmt(a) : String(a));
    const sb = b == null || b === '' ? '—' : (fmt ? fmt(b) : String(b));
    if (sa !== sb) parts.push(`${label}: ${sa} → ${sb}`);
  }
  return parts;
}

function normalizeLicenseIds(raw) {
  let list = raw;
  if (list == null || list === '') return [];
  if (!Array.isArray(list)) list = [list];
  const ids = [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))];
  if (ids.length > MAX_ASSET_LICENSES) {
    throw HttpError.badRequest(`At most ${MAX_ASSET_LICENSES} licenses can be linked to one device`);
  }
  for (const id of ids) {
    if (!isUuid(id)) throw HttpError.badRequest(`Invalid license id: ${id}`);
  }
  return ids;
}

async function assertLicensesExist(client, ids) {
  if (!ids.length) return;
  const q = client && client.query ? client : { query };
  const { rows } = await q.query(
    // Lock all pools in one order, compatible with the asset's foreign-key lock.
    'SELECT id FROM licenses WHERE id = ANY($1::uuid[])' + (client ? ' ORDER BY id FOR NO KEY UPDATE' : ''),
    [ids]
  );
  if (rows.length !== ids.length) {
    throw HttpError.badRequest('One or more linked licenses were not found');
  }
}

/** Replace junction rows + keep legacy assets.license_id as first (compat). */
async function syncAssetLicenses(client, assetId, licenseIds) {
  const { assertCanLinkAsset } = require('./licenseService');
  await assertLicensesExist(client, licenseIds);
  // Existing assignments can remain after expiry. Only new links consume seats.
  await client.query('DELETE FROM asset_licenses WHERE asset_id = $1 AND NOT (license_id = ANY($2::uuid[]))', [assetId, licenseIds]);
  const existing = await client.query('SELECT license_id FROM asset_licenses WHERE asset_id = $1', [assetId]);
  const retained = new Set(existing.rows.map(row => row.license_id));
  for (const lid of licenseIds) {
    if (retained.has(lid)) continue;
    await assertCanLinkAsset(client, lid, { excludeAssetId: assetId });
    await client.query(
      'INSERT INTO asset_licenses (asset_id, license_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [assetId, lid]
    );
  }
  await client.query(
    'UPDATE assets SET license_id = $2, updated_at = now() WHERE id = $1',
    [assetId, licenseIds[0] || null]
  );
}

function formatRackUnitLabel(start, size) {
  if (start == null) return null;
  const s = size && size > 1 ? size : 1;
  return s <= 1 ? String(start) : `${start}-${start + s - 1}`;
}

function applyRackCoordinates(data) {
  if (data.rack_u_start === undefined && data.rack_u_size === undefined) return;
  if (data.rack_u_start !== undefined) {
    if (data.rack_u_start == null) {
      data.rack_u_start = null;
      data.rack_u_size = null;
      data.rack_unit = null;
      return;
    }
    const size = data.rack_u_size != null && data.rack_u_size > 0 ? data.rack_u_size : 1;
    data.rack_u_size = size;
    if (data.rack_u_start + size - 1 > 60) {
      throw HttpError.badRequest('Rack placement exceeds U60');
    }
    data.rack_unit = formatRackUnitLabel(data.rack_u_start, size);
  }
}

/** Attach related licenses + parent summaries. */
function mapAssetRow(row, lifecycles) {
  const a = mapAsset(row);
  if (!a) return null;

  // Straight-line depreciation snapshot — computed from cost + purchase date +
  // the resolved EOL lifecycle window (per-asset → model → category default).
  const dep = depreciationFor({
    cost: a.cost,
    purchaseDate: a.purchaseDate,
    assetMonths: a.lifecycleMonths,
    modelMonths: a.modelLifecycleMonths,
    category: a.category,
    salvage: a.salvageValue,
  }, lifecycles);
  a.lifecycle = lifecycleProgress(a.purchaseDate, dep.lifeMonths);
  a.renewal = a.renewal || null;
  a.renewalDue = a.lifecycle.due && !['Sold', 'Scrap'].includes(a.status) && a.renewal?.state !== 'replaced';
  a.bookValue = dep.bookValue;
  a.depreciated = dep.depreciated;
  a.depreciationPct = dep.depreciationPct;

  let licenses = [];
  const rawLic = row.related_licenses_json;
  if (Array.isArray(rawLic)) licenses = rawLic;
  else if (typeof rawLic === 'string') {
    try { licenses = JSON.parse(rawLic) || []; } catch { licenses = []; }
  }
  a.relatedLicenses = licenses;
  a.relatedLicense = licenses[0] || null;
  a.licenseIds = licenses.map((l) => l.id);
  delete a.licenseSoftwareName;
  delete a.licenseExpirationDate;
  delete a.licenseVendor;
  delete a.relatedLicensesJson;

  let parents = [];
  const rawParents = row.parents_json;
  if (Array.isArray(rawParents)) parents = rawParents;
  else if (typeof rawParents === 'string') {
    try { parents = JSON.parse(rawParents) || []; } catch { parents = []; }
  }
  if (!parents.length && row.parent_asset_id && row.parent_asset_tag) {
    parents = [{
      id: row.parent_asset_id,
      assetTag: row.parent_asset_tag,
      brand: row.parent_brand || null,
      model: row.parent_model || null,
      category: row.parent_category || null,
      location: row.parent_location || null,
    }];
  }
  a.parentAssets = parents;
  a.parentAssetIds = parents.map((x) => x.id);
  a.parentAsset = parents[0] || null;
  a.parentAssetId = parents[0] ? parents[0].id : null;
  delete a.parentAssetTag;
  delete a.parentBrand;
  delete a.parentModel;
  delete a.parentCategory;
  delete a.parentLocation;
  delete a.parentsJson;
  return a;
}

const ASSET_SELECT = `SELECT a.*,
  co.name AS company_name,
  co.code AS company_code,
  p.asset_tag AS parent_asset_tag,
  p.brand AS parent_brand,
  p.model AS parent_model,
  p.category AS parent_category,
  p.location AS parent_location,
  cm.lifecycle_months AS model_lifecycle_months,
  COALESCE(lic.related_licenses, '[]'::json) AS related_licenses_json,
  COALESCE(par.parents_json, '[]'::json) AS parents_json,
  (SELECT nullif(btrim(e.department),'') FROM employees e WHERE e.id = a.current_employee_id) AS department,
  rn.renewal
 FROM assets a
 LEFT JOIN companies co ON co.id = a.company_id
 LEFT JOIN assets p ON p.id = a.parent_asset_id
 LEFT JOIN catalog_models cm ON cm.category = a.category AND cm.brand = a.brand AND cm.model = a.model
 LEFT JOIN LATERAL (
   SELECT json_agg(json_build_object(
     'id', lx.id,
     'softwareName', lx.software_name,
     'expirationDate', lx.expiration_date,
     'vendor', lx.vendor
   ) ORDER BY lx.software_name) AS related_licenses
   FROM asset_licenses al
   JOIN licenses lx ON lx.id = al.license_id
   WHERE al.asset_id = a.id
 ) lic ON true
 LEFT JOIN LATERAL (
   SELECT json_agg(json_build_object(
     'id', pp.id,
     'assetTag', pp.asset_tag,
     'brand', pp.brand,
     'model', pp.model,
     'category', pp.category,
     'location', pp.location
   ) ORDER BY pp.asset_tag) AS parents_json
   FROM asset_parent_links apl
   JOIN assets pp ON pp.id = apl.parent_asset_id
   WHERE apl.child_asset_id = a.id
 ) par ON true
 ${require('./purchaseRenewals').MARKER}`;

function sanitize(body, { partial = false } = {}) {
  const {
    assetTag, serialNumber, brand, model, category,
    macEthernet, macWifi, imei, imei2, specs, status, warrantyEndDate, location,
  } = body;

  if (!partial) {
    for (const [name, value] of Object.entries({ serialNumber, brand, model, category })) {
      if (name === 'serialNumber') {
        const sn = normalizeSerial(value);
        if (!sn) throw HttpError.badRequest('Field "serialNumber" is required and must be a string');
      } else if (!value || typeof value !== 'string') {
        throw HttpError.badRequest(`Field "${name}" is required and must be a string`);
      }
    }
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    throw HttpError.badRequest(`Invalid status "${status}". Must be one of: ${STATUSES.join(', ')}`);
  }

  const data = {};
  if (!partial && assetTag) data.asset_tag = String(assetTag).trim().slice(0, 64);
  if (serialNumber !== undefined) data.serial_number = normalizeSerial(serialNumber);
  if (brand !== undefined) data.brand = brand;
  if (model !== undefined) data.model = model;
  if (category !== undefined) data.category = category;
  if (macEthernet !== undefined) data.mac_ethernet = macEthernet;
  if (macWifi !== undefined) data.mac_wifi = macWifi;
  if (imei !== undefined) data.imei = assertImeiFormat(imei);
  if (imei2 !== undefined) data.imei2 = assertImeiFormat(imei2);
  if (status !== undefined) data.status = status;
  if (warrantyEndDate !== undefined) {
    data.warranty_end_date = warrantyEndDate ? new Date(warrantyEndDate) : null;
  }
  if (body.purchaseDate !== undefined) {
    data.purchase_date = body.purchaseDate ? new Date(body.purchaseDate) : null;
    if (data.purchase_date && Number.isNaN(data.purchase_date.getTime())) throw HttpError.badRequest('Invalid purchaseDate');
  }
  if (body.lifecycleMonths !== undefined) {
    const m = body.lifecycleMonths === '' || body.lifecycleMonths == null ? null : Number(body.lifecycleMonths);
    if (m !== null && (!Number.isInteger(m) || m < 1 || m > 240)) {
      throw HttpError.badRequest('lifecycleMonths must be an integer between 1 and 240');
    }
    data.lifecycle_months = m;
  }
  if (body.cost !== undefined) {
    if (body.cost === '' || body.cost == null) {
      data.cost = 0;
    } else {
      const c = Number(body.cost);
      if (!Number.isFinite(c) || c < 0) throw HttpError.badRequest('cost must be a non-negative number', { code: 'not_negative', field: 'cost' });
      data.cost = Math.round(c * 100) / 100;
    }
  }
  if (body.salvageValue !== undefined) {
    if (body.salvageValue === '' || body.salvageValue == null) {
      data.salvage_value = null;
    } else {
      const s = Number(body.salvageValue);
      if (!Number.isFinite(s) || s < 0) throw HttpError.badRequest('salvageValue must be a non-negative number', { code: 'not_negative', field: 'salvageValue' });
      data.salvage_value = Math.round(s * 100) / 100;
    }
  }
  if (specs !== undefined) {
    data.specs = JSON.stringify({
      cpu: specs?.cpu || null,
      ram: specs?.ram || null,
      storage: specs?.storage || null,
      os: specs?.os || null,
      hostname: specs?.hostname || null,
      ipAddress: specs?.ipAddress || null,
    });
  }
  if (location !== undefined) data.location = location ? String(location).trim() : null;
  // Owning company. Cross-company handovers are allowed, so this is the device's
  // legal owner, not "who is using it" — the two can differ on purpose.
  if (body.companyId !== undefined) {
    if (body.companyId == null || body.companyId === '') data.company_id = null;
    else if (!isUuid(body.companyId)) throw HttpError.badRequest('companyId must be a company id');
    else data.company_id = body.companyId;
  }
  if (body.notes !== undefined) {
    data.notes = body.notes == null ? '' : String(body.notes).trim().slice(0, 2000);
  }

  // Multi-license preferred; single licenseId still accepted for older clients.
  if (body.licenseIds !== undefined) {
    data._licenseIds = normalizeLicenseIds(body.licenseIds);
  } else if (body.licenseId !== undefined) {
    data._licenseIds = normalizeLicenseIds(
      body.licenseId === null || body.licenseId === '' ? [] : [body.licenseId]
    );
  }

  if (body.responsibleEmployeeId !== undefined) {
    data._responsibleEmployeeId = body.responsibleEmployeeId === null || body.responsibleEmployeeId === ''
      ? null
      : body.responsibleEmployeeId;
  }
  if (body.infraRole !== undefined) {
    if (body.infraRole === null || body.infraRole === '') data.infra_role = null;
    else if (!INFRA_ROLES.has(String(body.infraRole))) {
      throw HttpError.badRequest(`Invalid infraRole. Must be one of: ${[...INFRA_ROLES].join(', ')}`);
    } else data.infra_role = String(body.infraRole);
  }
  if (body.rack !== undefined) {
    data.rack = body.rack ? String(body.rack).trim().slice(0, 80) : null;
  }
  if (body.rackUStart !== undefined) {
    if (body.rackUStart === null || body.rackUStart === '') data.rack_u_start = null;
    else {
      const n = Number(body.rackUStart);
      if (!Number.isInteger(n) || n < 1 || n > 60) {
        throw HttpError.badRequest('rackUStart must be an integer between 1 and 60');
      }
      data.rack_u_start = n;
    }
  }
  if (body.rackUSize !== undefined) {
    if (body.rackUSize === null || body.rackUSize === '') data.rack_u_size = null;
    else {
      const n = Number(body.rackUSize);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        throw HttpError.badRequest('rackUSize must be an integer between 1 and 20');
      }
      data.rack_u_size = n;
    }
  }
  // Legacy free-text rackUnit still accepted when numeric fields omitted.
  if (body.rackUnit !== undefined && body.rackUStart === undefined) {
    data.rack_unit = body.rackUnit ? String(body.rackUnit).trim().slice(0, 40) : null;
  }
  if (body.firmwareVersion !== undefined) {
    data.firmware_version = body.firmwareVersion
      ? String(body.firmwareVersion).trim().slice(0, 120) : null;
  }
  if (body.firmwareUpdatedAt !== undefined) {
    data.firmware_updated_at = body.firmwareUpdatedAt ? new Date(body.firmwareUpdatedAt) : null;
  }
  if (body.mgmtIp !== undefined) {
    data.mgmt_ip = body.mgmtIp ? String(body.mgmtIp).trim().slice(0, 80) : null;
  }
  const parsedParents = parseParentIdsFromBody(body);
  if (parsedParents !== undefined) {
    data._parentAssetIds = parsedParents;
  }

  applyRackCoordinates(data);
  return data;
}

async function nextAssetTag() {
  const { getSettings } = require('./settingsService');
  const { assetTagPrefix } = await getSettings();
  const prefix = assetTagPrefix || 'IT';
  return (await allocateTags({query},prefix,1))[0];
}

async function allocateTags(client,prefix,count) {
  // Prefixes are restricted to uppercase letters and digits in settings.
  const {rows}=await client.query(
    `SELECT COALESCE(MAX(substring(asset_tag FROM $1)::bigint),1000) AS mx
     FROM assets WHERE asset_tag ~ $2`,
    [`^${prefix}-([0-9]+)$`,`^${prefix}-[0-9]+$`]
  );
  return Array.from({length:count},(_,i)=>prefix+'-'+String(BigInt(rows[0].mx)+BigInt(i+1)).padStart(4,'0'));
}

async function insertAssetRecord(t, data, itUser, licenseIds, parentIds, isInfra) {
  const { rows } = await t.query(
    `INSERT INTO assets (asset_tag, serial_number, brand, model, category,
                         mac_ethernet, mac_wifi, imei, imei2, specs, status, warranty_end_date, purchase_date, qr_code_string,
                         location, lifecycle_months, notes, license_id,
                         responsible_employee_id, responsible_employee_name,
                         infra_role, rack, rack_unit, rack_u_start, rack_u_size,
                         firmware_version, firmware_updated_at, mgmt_ip, parent_asset_id,
                         cost, salvage_value, company_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,'{}'::jsonb),COALESCE($11,'In Stock'),$12,$13,$14,$15,$16,COALESCE($17,''),$18,$19,$20,
             $21,$22,$23,$24,$25,$26,$27,$28,$29,COALESCE($30::numeric,0),$31,$32)
     RETURNING id, asset_tag`,
    [
      data.asset_tag, data.serial_number, data.brand, data.model, data.category,
      data.mac_ethernet || null, data.mac_wifi || null, data.imei || null, data.imei2 || null, data.specs || null,
      data.status || null, data.warranty_end_date || null, data.purchase_date || null,
      buildQrCodeString(data.asset_tag), data.location || null, data.lifecycle_months ?? null,
      data.notes || '', data.license_id || null,
      data.responsible_employee_id || null, data.responsible_employee_name || null,
      data.infra_role || null, data.rack || null, data.rack_unit || null,
      data.rack_u_start ?? null, data.rack_u_size ?? null,
      data.firmware_version || null, data.firmware_updated_at || null,
      data.mgmt_ip || null, data.parent_asset_id || null,
      data.cost ?? null, data.salvage_value ?? null, data.company_id ?? null,
    ]
  );
  const id = rows[0].id;
  if (licenseIds.length) await syncAssetLicenses(t, id, licenseIds);
  if (parentIds.length) await syncAssetParents(t, id, parentIds);

  const createdNotes = isInfra
    ? [
      data.category,
      data.location ? `location ${data.location}` : null,
      data.responsible_employee_name ? `owner ${data.responsible_employee_name}` : null,
      data.infra_role || null,
    ].filter(Boolean).join(' · ')
    : `${data.category || 'Hardware'} · ${data.brand || ''} ${data.model || ''}`.trim();

  await insertAssetHistory(t, {
    assetId: id,
    assetTag: rows[0].asset_tag,
    actionType: 'created',
    notes: createdNotes,
    employeeId: data.responsible_employee_id || null,
    employeeName: data.responsible_employee_name || null,
    itUser,
  });

  return { id, assetTag: rows[0].asset_tag };
}

// Allocate one contiguous block for the receipt. Never open another pool
// connection here: the caller holds the purchase lock until every row is linked.
async function receiveHardware(client, input, actor, order) {
  const { serials, brand, model, category, location, companyId, warranty } = input;
  if (!['Laptop','Desktop','Monitor','Television','Phone','Tablet','Printer','Keyboard','Mouse','Headset','Docking Station','Webcam','Peripheral','Accessory','Other'].includes(category)
      || ![brand,model].every(v=>typeof v==='string' && v.trim() && v.length<=160)
      || (location && (typeof location!=='string'||location.length>160))
      || (companyId && !isUuid(companyId))) throw HttpError.badRequest('Invalid purchase details');
  const company=(await client.query(`SELECT id FROM companies WHERE active AND
    (CASE WHEN $1::uuid IS NULL THEN is_default ELSE id=$1 END) FOR SHARE`,[companyId||null])).rows[0];
  if(!company) throw HttpError.badRequest('Invalid purchase details');
  await client.query("SELECT pg_advisory_xact_lock(hashtext('purchase:hardware-tags'))");
  const prefix=(await client.query("SELECT asset_tag_prefix FROM app_settings WHERE id=1")).rows[0].asset_tag_prefix||'IT';
  const tags=await allocateTags(client,prefix,serials.length);
  const rows=[];
  for(const serial of serials){
    await assertSerialAvailable(serial,{client});
    const data=sanitize({brand:brand.trim(),model:model.trim(),category,location,
      serialNumber:serial,assetTag:tags[rows.length],
      warrantyEndDate:warranty||null,purchaseDate:order.ordered_at.toISOString().slice(0,10),
      notes:'PO-'+order.id.slice(0,8)+' · '+input.invoice.trim()});
    data.company_id=company.id;
    try {
      rows.push(await insertAssetRecord(client,data,actor,[],[],false));
    } catch (err) {
      if (err.code==='23505') conflictFromUniqueViolation(err,data);
      throw err;
    }
  }
  return rows;
}

function assertPurchased(date) {
  if (date && isFutureDay(date)) throw HttpError.badRequest('Purchase date cannot be in the future', { code: 'purchase_future' });
}

/**
 * Put the price paid on each received device: the order total shared out in whole
 * cents, the rest on the last one. `first` is how many units came before these.
 * assets.cost has no currency, so another currency is noted and never converted.
 */
async function recordPurchaseCost(client, assets, { order, first, created }, actor) {
  const quote=order.quotes[order.selected];
  if(!assets.length||!quote)return;
  const {rows:[app]}=await client.query('SELECT currency FROM app_settings WHERE id=1');
  const cents=Math.round(quote.total*100), unit=Math.floor(cents/order.quantity);
  for(const [i,asset] of assets.entries()){
    const last=first+i===order.quantity-1;
    const price=((last?cents-unit*(order.quantity-1):unit)/100).toFixed(2);
    // NUMERIC(12,2) ends below ten billion; a larger price is noted like a foreign one.
    const fits=quote.currency===(app?.currency||DEFAULT_CURRENCY)&&price<1e10;
    // Zero is the column's "not entered"; anything else was typed by somebody.
    const saved=fits&&(await client.query(
      'UPDATE assets SET cost=$2,updated_at=now() WHERE id=$1 AND cost=0',[asset.id,price])).rowCount>0;
    if(fits&&(created||!saved))continue;
    await insertAssetHistory(client,{assetId:asset.id,assetTag:asset.assetTag,actionType:'updated',
      notes:`PO-${order.id.slice(0,8)} · ${price} ${quote.currency}`,itUser:actor});
  }
}

async function createAsset(body, itUser) {
  const data = sanitize(body);
  assertPurchased(data.purchase_date);
  // A caller cannot mint an "Assigned"/"In Repair" asset out of thin air —
  // those states must go through POST /api/handovers and the maintenance flow
  // so the receipt/history/counter (or repair log) always exist.
  if (data.status !== undefined && !CREATE_STATUSES.has(data.status)) {
    throw HttpError.badRequest(
      `Assets cannot be created with status "${data.status}". `
      + `Create it as "In Stock" and use the handover / maintenance flow instead.`
    );
  }
  const isInfra = INFRA_CATEGORIES.has(data.category);
  if (isInfra) {
    if (!data.asset_tag || !String(data.asset_tag).trim()) {
      throw HttpError.badRequest(
        'Asset tag is required for Network/Server equipment — enter it manually'
      );
    }
    data.asset_tag = String(data.asset_tag).trim().slice(0, 64);
  }
  const autoTag = !isInfra && !data.asset_tag;
  const licenseIds = data._licenseIds !== undefined ? data._licenseIds : [];
  delete data._licenseIds;

  if (data._responsibleEmployeeId !== undefined) {
    Object.assign(data, await resolveResponsibleEmployee(data._responsibleEmployeeId));
    delete data._responsibleEmployeeId;
  } else {
    data.responsible_employee_id = null;
    data.responsible_employee_name = null;
  }

  const parentIds = data._parentAssetIds !== undefined ? data._parentAssetIds : [];
  delete data._parentAssetIds;
  // Denormalized column filled after insert via syncAssetParents.
  data.parent_asset_id = null;

  assertInfraPlacement({
    category: data.category,
    location: data.location,
    responsible_employee_id: data.responsible_employee_id,
  });

  if (!INFRA_CATEGORIES.has(data.category)) {
    clearInfraFields(data);
  }

  await assertLicensesExist(null, licenseIds);
  data.license_id = licenseIds[0] || null;

  // Every device belongs to an entity. When the form omits one (older clients,
  // imports, API callers) it files under the default company rather than NULL —
  // a company-less asset would print a blank letterhead on its zimmet form.
  if (data.company_id == null) {
    const fallback = await require('./companyService').getDefaultCompany().catch(() => null);
    data.company_id = fallback ? fallback.id : null;
  }

  await assertSerialAvailable(data.serial_number);
  assertImeiPairDistinct(data.imei, data.imei2);
  if (data.imei) await assertImeiAvailable(data.imei);
  if (data.imei2) await assertImeiAvailable(data.imei2);

  for (let attempt = 0; attempt < 3; attempt++) {
    const prefix = autoTag ? (await require('./settingsService').getSettings()).assetTagPrefix || 'IT' : null;
    try {
      return await withTransaction(async (t) => {
        if (autoTag) {
          await t.query("SELECT pg_advisory_xact_lock(hashtext('purchase:hardware-tags'))");
          data.asset_tag = (await allocateTags(t,prefix,1))[0];
        }
        return insertAssetRecord(t, data, itUser, licenseIds, parentIds, isInfra);
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if (err.code === '23505') {
        const hay = `${err.constraint || ''} ${err.detail || ''}`.toLowerCase();
        if (!hay.includes('serial') && !hay.includes('imei') && autoTag && attempt < 2) continue;
        conflictFromUniqueViolation(err, data);
      }
      throw err;
    }
  }
}

/**
 * @param {{sync?: boolean, heldStatuses?: string[]}} [opts] sync: the caller is an
 * inventory feed, not a person. It never moves a device that is with someone or in
 * repair, and the specs it did not report are kept. heldStatuses:
 * statuses that need approval, which a feed cannot ask for; it cannot set them.
 */
async function updateAsset(assetId, body, itUser, { sync = false, heldStatuses = [] } = {}) {
  if (!isUuid(assetId)) throw HttpError.notFound(`Asset ${assetId} not found`);
  const data = sanitize(body, { partial: true });
  const licenseIds = data._licenseIds;
  delete data._licenseIds;

  if (data._responsibleEmployeeId !== undefined) {
    Object.assign(data, await resolveResponsibleEmployee(data._responsibleEmployeeId));
    delete data._responsibleEmployeeId;
  }

  const parentIds = data._parentAssetIds;
  delete data._parentAssetIds;

  if (Object.keys(data).length === 0 && licenseIds === undefined && parentIds === undefined) {
    throw HttpError.badRequest('No updatable fields provided');
  }

  return withTransaction(async (t) => {
    const { rows } = await t.query('SELECT * FROM assets WHERE id = $1 FOR UPDATE', [assetId]);
    const current = rows[0];
    if (!current) throw HttpError.notFound(`Asset ${assetId} not found`);
    // The form sends the date back with every edit; one saved earlier must not block the rest.
    if (data.purchase_date?.getTime() !== current.purchase_date?.getTime()) assertPurchased(data.purchase_date);

    if (sync) {
      if (['Assigned', 'In Repair'].includes(current.status) || heldStatuses.includes(data.status)) delete data.status;
      if (data.specs !== undefined) {
        const sent = Object.entries(JSON.parse(data.specs)).filter(([, v]) => v !== null);
        data.specs = JSON.stringify({ ...(current.specs || {}), ...Object.fromEntries(sent) });
      }
    }
    // Leaving repair belongs to closing the repair: it settles the record, the
    // holder and their device count together. Rows without an open record (older
    // imports and edits) have nothing to close, so they can still be corrected.
    if (current.status === 'In Repair' && data.status !== undefined && data.status !== 'In Repair') {
      const open = await t.query(
        'SELECT 1 FROM maintenance_logs WHERE asset_id = $1 AND return_date IS NULL LIMIT 1', [assetId]
      );
      if (open.rowCount) throw HttpError.conflict(`${current.asset_tag} is in repair — close the repair to change its status`);
    }

    if(data.status==='Sold'&&current.status!=='Sold'){
      if(body.saleSnapshot&&(body.saleSnapshot.status!==current.status||body.saleSnapshot.holder!==current.current_employee_id))
        throw HttpError.conflict('Device changed');
      await require('./saleFlow').checkAvailable(t,current);
    }
    if (data.status === 'Assigned' && current.status !== 'Assigned') {
      throw HttpError.badRequest('Use POST /api/handovers to assign assets');
    }

    const nextCategoryEarly = data.category !== undefined ? data.category : current.category;
    if (data.status === 'Sold' && INFRA_CATEGORIES.has(nextCategoryEarly)) {
      throw HttpError.badRequest('Network/Server equipment cannot be marked as Sold — use Scrap instead');
    }
    if (data.status === 'Reserved' && INFRA_CATEGORIES.has(nextCategoryEarly)) {
      throw HttpError.badRequest('Network/Server equipment cannot be Reserved');
    }
    if (data.status === 'Scrap' && current.status === 'Reserved') {
      throw HttpError.conflict('Release the onboarding reservation before scrapping this asset');
    }
    if (data.status === 'Sold' && current.status === 'Reserved') {
      throw HttpError.conflict('Release the onboarding reservation before marking this asset as Sold');
    }

    // When marking Sold with sale metadata, append it to the asset note + history.
    const becomingSold = data.status === 'Sold' && current.status !== 'Sold';
    let saleMeta = null;
    if (becomingSold) {
      saleMeta = normalizeSale(body.sale, { required: false });
      if (saleMeta) {
        const baseNotes = data.notes !== undefined ? data.notes : current.notes;
        data.notes = appendSaleToNotes(baseNotes, saleMeta);
      }
    }

    const nextCategory = data.category !== undefined ? data.category : current.category;
    if (INFRA_CATEGORIES.has(nextCategory)) {
      const touchingPlacement = data.location !== undefined
        || data.responsible_employee_id !== undefined
        || data.category !== undefined;
      if (touchingPlacement) {
        assertInfraPlacement({
          category: nextCategory,
          location: data.location !== undefined ? data.location : current.location,
          responsible_employee_id: data.responsible_employee_id !== undefined
            ? data.responsible_employee_id
            : current.responsible_employee_id,
        });
      }
    } else if (data.category !== undefined && INFRA_CATEGORIES.has(current.category)) {
      data.responsible_employee_id = null;
      data.responsible_employee_name = null;
      clearInfraFields(data);
      if (licenseIds === undefined) {
        await syncAssetLicenses(t, assetId, []);
      }
      await syncAssetParents(t, assetId, []);
    }

    const unassignStatuses = ['In Stock', 'Scrap', 'Sold'];
    const clearsAssignment =
      data.status !== undefined &&
      unassignStatuses.includes(data.status) &&
      ['Assigned', 'In Repair'].includes(current.status) &&
      current.current_employee_id;

    if (clearsAssignment) {
      data.current_employee_id = null;
      data.current_employee_name = null;
    }

    if (licenseIds !== undefined) {
      data.license_id = licenseIds[0] || null;
    }

    if (data.serial_number !== undefined) {
      await assertSerialAvailable(data.serial_number, { excludeId: assetId, client: t });
    }
    const nextImei = data.imei !== undefined ? data.imei : current.imei;
    const nextImei2 = data.imei2 !== undefined ? data.imei2 : current.imei2;
    if (data.imei !== undefined || data.imei2 !== undefined) {
      assertImeiPairDistinct(nextImei, nextImei2);
    }
    if (data.imei !== undefined && data.imei) {
      await assertImeiAvailable(data.imei, { excludeId: assetId, client: t });
    }
    if (data.imei2 !== undefined && data.imei2) {
      await assertImeiAvailable(data.imei2, { excludeId: assetId, client: t });
    }

    let updatedRow = current;
    if (Object.keys(data).length) {
      const cols = Object.keys(data);
      const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
      try {
        const updated = await t.query(
          `UPDATE assets SET ${sets}, updated_at = now() WHERE id = $1 RETURNING *`,
          [assetId, ...cols.map((c) => data[c])]
        );
        updatedRow = updated.rows[0];
      } catch (err) {
        if (err instanceof HttpError) throw err;
        if (err.code === '23505') conflictFromUniqueViolation(err, { ...current, ...data });
        throw err;
      }
    }

    if (clearsAssignment) {
      await t.query(
        'UPDATE employees SET active_asset_count = GREATEST(active_asset_count - 1, 0) WHERE id = $1',
        [current.current_employee_id]
      );
    }

    if (licenseIds !== undefined) {
      await syncAssetLicenses(t, assetId, licenseIds);
    }
    if (parentIds !== undefined) {
      await syncAssetParents(t, assetId, parentIds);
    }

    await writeUpdateHistory(t, current, updatedRow, data, licenseIds, itUser, saleMeta,body.batchReason);

    const { rows: full } = await t.query(`${ASSET_SELECT} WHERE a.id = $1`, [assetId]);
    const lifecycles = resolveLifecycles(
      (await t.query('SELECT lifecycles FROM app_settings WHERE id = 1')).rows[0]?.lifecycles
    );
    return mapAssetRow(full[0] || updatedRow, lifecycles);
  });
}

async function writeUpdateHistory(t, before, after, patch, licenseIds, itUser, saleMeta = null,batchReason) {
  const isInfra = INFRA_CATEGORIES.has(after.category);
  const historyEvents = [];

  const locationChanged = patch.location !== undefined && (before.location || null) !== (after.location || null);
  const ownerChanged = patch.responsible_employee_id !== undefined
    && (before.responsible_employee_id || null) !== (after.responsible_employee_id || null);
  const statusChanged = patch.status !== undefined && before.status !== after.status;

  if (locationChanged || ownerChanged) {
    const bits = [];
    if (locationChanged) bits.push(`location: ${before.location || '—'} → ${after.location || '—'}`);
    if (ownerChanged) {
      bits.push(`owner: ${before.responsible_employee_name || '—'} → ${after.responsible_employee_name || '—'}`);
    }
    const note = bits.join(' · ');
    const actionType = locationChanged && ownerChanged
      ? 'placed'
      : (ownerChanged ? 'responsible_changed' : 'placed');

    // New / current owner sees the placement on their employee timeline.
    if (after.responsible_employee_id) {
      historyEvents.push({
        actionType,
        notes: note,
        employeeId: after.responsible_employee_id,
        employeeName: after.responsible_employee_name || null,
      });
    } else {
      // Cleared ownership — still keep an asset timeline row (no employee link).
      historyEvents.push({
        actionType,
        notes: note,
        employeeId: null,
        employeeName: null,
      });
    }

    // Previous owner also gets a timeline entry when responsibility moves away.
    if (
      ownerChanged
      && before.responsible_employee_id
      && before.responsible_employee_id !== after.responsible_employee_id
    ) {
      historyEvents.push({
        actionType: 'responsible_changed',
        notes: `Removed as responsible · ${note}`,
        employeeId: before.responsible_employee_id,
        employeeName: before.responsible_employee_name || null,
      });
    }
  }

  if (statusChanged) {
    const saleBit = saleMeta ? formatSaleSummary(saleMeta) : '';
    const statusNote = saleBit
      ? `${before.status} → ${after.status} · ${saleBit}`
      : `${before.status} → ${after.status}`;
    const actionType = after.status === 'Sold' ? 'sold' : 'status_changed';
    // Link to responsible (infra) and/or assigned employee so both timelines see scrap/stock moves.
    const targets = [];
    if (after.responsible_employee_id || before.responsible_employee_id) {
      targets.push({
        employeeId: after.responsible_employee_id || before.responsible_employee_id,
        employeeName: after.responsible_employee_name || before.responsible_employee_name || null,
      });
    }
    if (before.current_employee_id) {
      const already = targets.some((x) => x.employeeId === before.current_employee_id);
      if (!already) {
        targets.push({
          employeeId: before.current_employee_id,
          employeeName: before.current_employee_name || null,
        });
      }
    }
    if (!targets.length) {
      targets.push({ employeeId: null, employeeName: null });
    }
    for (const tg of targets) {
      historyEvents.push({
        actionType,
        notes: statusNote,
        employeeId: tg.employeeId,
        employeeName: tg.employeeName,
      });
    }
  }

  // General inventory edits (brand/model/firmware/rack/notes/…) — skip empty no-op patches.
  const detailFields = [
    { key: 'brand', label: 'brand' },
    { key: 'model', label: 'model' },
    { key: 'serial_number', label: 'serial' },
    { key: 'imei', label: 'IMEI' },
    { key: 'imei2', label: 'IMEI 2' },
    { key: 'category', label: 'category' },
    { key: 'infra_role', label: 'role' },
    { key: 'rack', label: 'rack' },
    { key: 'rack_unit', label: 'U' },
    { key: 'rack_u_start', label: 'U start' },
    { key: 'rack_u_size', label: 'U size' },
    { key: 'firmware_version', label: 'firmware' },
    { key: 'mgmt_ip', label: 'mgmt IP' },
    // Sale append already logged on the sold history row.
    ...(saleMeta ? [] : [{ key: 'notes', label: 'notes' }]),
    { key: 'asset_tag', label: 'tag' },
  ];
  const detailDiffs = describeFieldDiffs(before, after, detailFields);
  if (licenseIds !== undefined) detailDiffs.push('linked licenses updated');

  // Avoid duplicate noise when the only changes were placement/status already logged above.
  const patchKeys = Object.keys(patch);
  const companionKeys = ['location', 'responsible_employee_id', 'responsible_employee_name', 'status',
    'current_employee_id', 'current_employee_name'];
  if (saleMeta) companionKeys.push('notes');
  const placementOnly = patchKeys.every((k) => companionKeys.includes(k));
  if (detailDiffs.length && !(placementOnly && !licenseIds)) {
    historyEvents.push({
      actionType: 'updated',
      notes: detailDiffs.slice(0, 8).join(' · '),
      employeeId: isInfra
        ? (after.responsible_employee_id || null)
        : (after.current_employee_id || null),
      employeeName: isInfra
        ? (after.responsible_employee_name || null)
        : (after.current_employee_name || null),
    });
  }

  for (const ev of historyEvents) {
    await insertAssetHistory(t, {
      assetId: after.id,
      assetTag: after.asset_tag,
      actionType: ev.actionType,
      notes:batchReason?[ev.notes,String(batchReason).trim().slice(0,600)].filter(Boolean).join(' · '):ev.notes,
      employeeId: ev.employeeId,
      employeeName: ev.employeeName,
      itUser,
    });
  }
}

/** Whitelisted Hardware list sorts → SQL ORDER BY expressions (never interpolate raw input). */
const ASSET_SORT_SQL = {
  assetTag: ['a.asset_tag'],
  brand: ['a.brand', 'a.model', 'a.asset_tag'],
  category: ['a.category', 'a.brand', 'a.model', 'a.asset_tag'],
  serialNumber: ['a.serial_number'],
  mac: ["COALESCE(NULLIF(a.mac_ethernet, ''), NULLIF(a.mac_wifi, ''), '')", 'a.asset_tag'],
  location: ['a.location', 'a.asset_tag'],
  status: ['a.status', 'a.asset_tag'],
  company: ['co.name', 'a.asset_tag'],
};

function assetOrderBySql(sort, order) {
  const cols = ASSET_SORT_SQL[sort] || ASSET_SORT_SQL.assetTag;
  const dir = String(order || '').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  return cols.map((c) => `${c} ${dir}`).join(', ');
}

async function listAssets({
  status, category, categories, employeeId, responsibleEmployeeId,
  infraRole, search, scanCode, location, companyId, sort, order, limit = 100, offset = 0,
} = {}, readLocations = null, readCompanies = null) {
  const where = [];
  const params = [];
  if (readLocations || readCompanies) {
    params.push(readLocations, readCompanies);
    where.push('(lower(a.location) = ANY($1::text[]) OR a.company_id::text = ANY($2::text[]))');
  }

  const asList = (v) => (Array.isArray(v) ? v : String(v || '').split(','))
    .map((x) => String(x).trim()).filter(Boolean);

  if (status) {
    const list = asList(status);
    if (list.length === 1) { params.push(list[0]); where.push(`a.status = $${params.length}`); }
    else if (list.length > 1) { params.push(list); where.push(`a.status = ANY($${params.length}::text[])`); }
  }
  if (category) { params.push(category); where.push(`a.category = $${params.length}`); }
  if (categories) {
    const list = asList(categories);
    if (list.length) {
      params.push(list);
      where.push(`a.category = ANY($${params.length}::text[])`);
    }
  }
  if (employeeId) {
    if (!isUuid(employeeId)) return { items: [], nextCursor: null };
    params.push(employeeId);
    where.push(`a.current_employee_id = $${params.length}`);
  }
  if (responsibleEmployeeId) {
    const ids = asList(responsibleEmployeeId);
    if (!ids.length || ids.some((id) => !isUuid(id))) return { items: [], total: 0, nextCursor: null };
    if (ids.length === 1) {
      params.push(ids[0]);
      where.push(`a.responsible_employee_id = $${params.length}`);
    } else {
      params.push(ids);
      where.push(`a.responsible_employee_id = ANY($${params.length}::uuid[])`);
    }
  }
  if (infraRole) {
    const list = asList(infraRole);
    if (list.length === 1) { params.push(list[0]); where.push(`a.infra_role = $${params.length}`); }
    else if (list.length > 1) { params.push(list); where.push(`a.infra_role = ANY($${params.length}::text[])`); }
  }
  if (location) {
    const list = asList(location);
    if (list.length === 1) { params.push(list[0]); where.push(`a.location = $${params.length}`); }
    else if (list.length > 1) { params.push(list); where.push(`a.location = ANY($${params.length}::text[])`); }
  }
  if (companyId) {
    // "none" surfaces rows left behind by a deleted company so they can be re-filed.
    const ids = asList(companyId);
    if (ids.length === 1 && ids[0] === 'none') {
      where.push('a.company_id IS NULL');
    } else {
      const real = ids.filter((id) => isUuid(id));
      if (!real.length) return { items: [], total: 0, nextCursor: null };
      params.push(real);
      where.push(`a.company_id = ANY($${params.length}::uuid[])`);
    }
  }
  if (scanCode !== undefined) {
    if (typeof scanCode!=='string' || !scanCode.trim() || scanCode.length>512) throw HttpError.badRequest('Invalid scan code');
    params.push(scanCode.trim());
    const code=`upper($${params.length}::text)`;
    where.push(`(${code} IN (upper(a.asset_tag),upper(a.serial_number),upper(a.imei),upper(a.imei2),
      upper(a.qr_code_string)) OR upper(a.qr_code_string)='ITACPRO|ASSET|'||${code})`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(a.asset_tag ILIKE $${params.length} OR a.serial_number ILIKE $${params.length} ` +
      `OR COALESCE(a.imei,'') ILIKE $${params.length} ` +
      `OR COALESCE(a.imei2,'') ILIKE $${params.length} ` +
      `OR a.brand ILIKE $${params.length} OR a.model ILIKE $${params.length} ` +
      `OR a.mac_ethernet ILIKE $${params.length} OR a.mac_wifi ILIKE $${params.length} ` +
      `OR COALESCE(a.mgmt_ip,'') ILIKE $${params.length} ` +
      `OR COALESCE(a.rack,'') ILIKE $${params.length} ` +
      `OR COALESCE(a.infra_role,'') ILIKE $${params.length} ` +
      `OR COALESCE(a.specs->>'hostname','') ILIKE $${params.length} ` +
      `OR COALESCE(a.specs->>'ipAddress','') ILIKE $${params.length})`
    );
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const totalRes = await query(`SELECT COUNT(*)::int AS n FROM assets a ${whereSql}`, [...params]);

  params.push(Math.min(Number(limit) || 100, 2000), Number(offset) || 0);
  const orderSql = assetOrderBySql(sort, order);
  const [{ rows }, lifecycles] = await Promise.all([
    query(
      `${ASSET_SELECT} ${whereSql}
       ORDER BY ${orderSql}, a.id LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    ),
    loadLifecycles(),
  ]);
  return { items: rows.map((r) => mapAssetRow(r, lifecycles)), total: totalRes.rows[0].n, nextCursor: null };
}

/** The cards above the hardware list: the same categories as the list, before its other filters. */
async function assetSummary({ categories, status, readLocations = null, readCompanies = null } = {}) {
  const asList = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
  const { rows: [n] } = await query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'In Stock')::int AS "inStock",
            count(*) FILTER (WHERE status = 'Assigned')::int AS assigned,
            count(*) FILTER (WHERE status = 'In Repair')::int AS "inRepair"
       FROM assets
      WHERE (cardinality($1::text[]) = 0 OR category = ANY($1))
        AND (cardinality($2::text[]) = 0 OR status = ANY($2))
        AND (($3::text[] IS NULL AND $4::text[] IS NULL) OR lower(location) = ANY($3) OR company_id::text = ANY($4))`,
    [asList(categories), asList(status), readLocations, readCompanies]
  );
  return n;
}

/**
 * Asset IDs that have at least one assigned or returned history row
 * (i.e. were ever zimmet'ed to someone). Scoped to `assetIds` when provided.
 */
async function listEverAssignedAssetIds(assetIds) {
  const ids = (Array.isArray(assetIds) ? assetIds : [])
    .map((id) => String(id || '').trim())
    .filter((id) => isUuid(id));
  if (!ids.length) return [];
  const { rows } = await query(
    `SELECT DISTINCT asset_id::text AS asset_id
     FROM asset_history
     WHERE action_type IN ('assigned', 'returned')
       AND asset_id = ANY($1::uuid[])`,
    [ids]
  );
  return rows.map((r) => r.asset_id);
}

async function getAsset(assetId) {
  if (!isUuid(assetId)) throw HttpError.notFound(`Asset ${assetId} not found`);
  const { rows } = await query(`${ASSET_SELECT} WHERE a.id = $1`, [assetId]);
  if (!rows[0]) throw HttpError.notFound(`Asset ${assetId} not found`);

  const [history, lifecycles] = await Promise.all([
    query(
      'SELECT * FROM asset_history WHERE asset_id = $1 ORDER BY "timestamp" DESC LIMIT 25',
      [assetId]
    ),
    loadLifecycles(),
  ]);
  return { ...mapAssetRow(rows[0], lifecycles), history: mapRows(history.rows) };
}

async function returnAsset(assetId, { conditionNote } = {}, itUser, transaction) {
  if (!isUuid(assetId)) throw HttpError.notFound(`Asset ${assetId} not found`);

  const run = async (t) => {
    const { rows } = await t.query('SELECT * FROM assets WHERE id = $1 FOR UPDATE', [assetId]);
    const asset = rows[0];
    if (!asset) throw HttpError.notFound(`Asset ${assetId} not found`);
    if (asset.status !== 'Assigned' || !asset.current_employee_id) {
      throw HttpError.conflict(`Asset ${asset.asset_tag} is not currently assigned`);
    }

    await t.query(
      `UPDATE assets SET status = 'In Stock', current_employee_id = NULL,
              current_employee_name = NULL, updated_at = now() WHERE id = $1`,
      [assetId]
    );
    await t.query(
      'UPDATE employees SET active_asset_count = active_asset_count - 1 WHERE id = $1',
      [asset.current_employee_id]
    );
    await t.query(
      `INSERT INTO asset_history
         (asset_id, asset_tag, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
       VALUES ($1, $2, $3, $4, 'returned', $5, $6, $7)`,
      [assetId, asset.asset_tag, asset.current_employee_id, asset.current_employee_name,
       conditionNote || '', itUser.uid, itUser.username || itUser.email]
    );

    return { id: assetId, assetTag: asset.asset_tag, status: 'In Stock' };
  };
  return transaction ? run(transaction) : withTransaction(run);
}

module.exports = {
  receiveHardware, recordPurchaseCost, createAsset, updateAsset, listAssets, assetSummary, getAsset, returnAsset, nextAssetTag,
  listEverAssignedAssetIds,
};
