/** Consumable service (postgres) — stock movements are atomic via row locks. */
const { query, withTransaction } = require('./pool');
const { isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

async function listConsumables({ companyId } = {}) {
  const where = [];
  const params = [];
  if (companyId) {
    if (companyId === 'none') where.push('cs.company_id IS NULL');
    else if (!isUuid(companyId)) return [];
    else { params.push(companyId); where.push(`cs.company_id = $${params.length}`); }
  }
  const { rows } = await query(
    `SELECT cs.*, cs.xmin::text AS edit_version, co.name AS company_name
       FROM consumables cs
       LEFT JOIN companies co ON co.id = cs.company_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY cs.item_name`,
    params
  );
  return rows.map((c) => ({
    id: c.id,
    editVersion: c.edit_version,
    itemName: c.item_name,
    totalStock: c.total_stock,
    minimumStockAlertLevel: c.minimum_stock_alert_level,
    companyId: c.company_id,
    companyName: c.company_name,
    createdAt: c.created_at,
    lowStock: c.minimum_stock_alert_level > 0 && c.total_stock <= c.minimum_stock_alert_level,
  }));
}

function stockQuantity(value, field) {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (!Number.isInteger(n) || n < 0 || n > 2147483647) {
    throw HttpError.badRequest(field + ' must be a non-negative 32-bit integer', { code: 'not_negative', field });
  }
  return n;
}

function itemLabel(value) {
  if (typeof value !== 'string' || !value.trim()) throw HttpError.badRequest('itemName is required');
  return value.trim();
}

/**
 * Two cards with one name split the stock between them, so a second one has to
 * be meant: the caller repeats the request with `allowDuplicate`. The lock makes
 * two people adding the same name at once take turns.
 */
async function assertNewName(t, name, companyId, excludeId = null) {
  await t.query("SELECT pg_advisory_xact_lock(hashtext('consumable-name'))");
  const { rows } = await t.query(
    `SELECT item_name FROM consumables
      WHERE lower(regexp_replace(btrim(item_name), '\\s+', ' ', 'g')) = lower(regexp_replace($1::text, '\\s+', ' ', 'g'))
        AND company_id IS NOT DISTINCT FROM $2::uuid AND ($3::uuid IS NULL OR id <> $3) LIMIT 1`,
    [name, companyId, excludeId]
  );
  if (rows[0]) throw HttpError.conflict(`${rows[0].item_name} is already in stock`, { code: 'duplicate_name' });
}

async function createConsumable({ itemName, totalStock = 0, minimumStockAlertLevel = 0, companyId, allowDuplicate = false }) {
  itemName = itemLabel(itemName);
  totalStock = stockQuantity(totalStock, 'totalStock');
  minimumStockAlertLevel = stockQuantity(minimumStockAlertLevel, 'minimumStockAlertLevel');
  if (companyId != null && companyId !== '' && !isUuid(companyId)) {
    throw HttpError.badRequest('companyId must be a company id');
  }
  let company = companyId || null;
  if (!company) {
    const fallback = await require('./companyService').getDefaultCompany().catch(() => null);
    company = fallback ? fallback.id : null;
  }
  return withTransaction(async (t) => {
    if (allowDuplicate !== true) await assertNewName(t, itemName, company);
    const { rows } = await t.query(
      `INSERT INTO consumables (item_name, total_stock, minimum_stock_alert_level, company_id)
       VALUES ($1, $2, $3, $4) RETURNING id, item_name AS "itemName"`,
      [itemName, totalStock, minimumStockAlertLevel, company]
    );
    return rows[0];
  });
}

async function adjustStock(consumableId, delta) {
  const change = Number(delta);
  if (!Number.isInteger(change) || change === 0) {
    throw HttpError.badRequest('delta must be a non-zero integer');
  }
  if (!isUuid(consumableId)) throw HttpError.notFound(`Consumable ${consumableId} not found`);

  return withTransaction(async (t) => {
    const { rows } = await t.query('SELECT * FROM consumables WHERE id = $1 FOR UPDATE', [consumableId]);
    const c = rows[0];
    if (!c) throw HttpError.notFound(`Consumable ${consumableId} not found`);

    const next = c.total_stock + change;
    if (next > 2147483647) throw HttpError.badRequest('Stock exceeds the supported maximum');
    if (next < 0) throw HttpError.conflict(`${c.item_name}: only ${c.total_stock} in stock, cannot remove ${-change}`, { code: "stock_short", value: String(c.total_stock) });

    await t.query('UPDATE consumables SET total_stock = $2 WHERE id = $1', [consumableId, next]);
    return {
      id: consumableId,
      itemName: c.item_name,
      totalStock: next,
      lowStock: c.minimum_stock_alert_level > 0 && next <= c.minimum_stock_alert_level,
    };
  });
}

/** Edit an item's name, minimum-alert level, and/or set its absolute stock. */
async function updateConsumable(consumableId, body = {}) {
  if (!isUuid(consumableId)) throw HttpError.notFound(`Consumable ${consumableId} not found`);
  const set = [];
  const params = [consumableId];
  if (body.itemName !== undefined) {
    const name = itemLabel(body.itemName);
    params.push(name); set.push(`item_name = $${params.length}`);
  }
  if (body.minimumStockAlertLevel !== undefined) {
    const min = stockQuantity(body.minimumStockAlertLevel, 'minimumStockAlertLevel');
    params.push(min); set.push(`minimum_stock_alert_level = $${params.length}`);
  }
  if (body.totalStock !== undefined) {
    const total = stockQuantity(body.totalStock, 'totalStock');
    params.push(total); set.push(`total_stock = $${params.length}`);
  }
  if (!set.length) throw HttpError.badRequest('No updatable fields provided');

  let guard = '';
  if (body.editVersion !== undefined) {
    params.push(body.editVersion);
    guard += ` AND xmin::text = $${params.length}`;
  }
  if (body.expectedStock !== undefined) {
    params.push(stockQuantity(body.expectedStock, 'expectedStock'));
    guard += ` AND total_stock = $${params.length}`;
  }
  const { rows } = await withTransaction(async (t) => {
    if (body.itemName !== undefined && body.allowDuplicate !== true) {
      const { rows: [cur] } = await t.query('SELECT item_name, company_id FROM consumables WHERE id = $1', [consumableId]);
      if (cur && cur.item_name !== itemLabel(body.itemName)) {
        await assertNewName(t, itemLabel(body.itemName), cur.company_id, consumableId);
      }
    }
    return t.query(
      `UPDATE consumables SET ${set.join(', ')} WHERE id = $1${guard}
       RETURNING id, item_name AS "itemName", total_stock AS "totalStock",
                 minimum_stock_alert_level AS "minimumStockAlertLevel"`,
      params
    );
  });
  if (!rows[0] && guard && (await query('SELECT 1 FROM consumables WHERE id=$1', [consumableId])).rowCount) {
    throw HttpError.conflict('Stock changed. Refresh before saving.', { code: 'stale_edit' });
  }
  if (!rows[0]) throw HttpError.notFound(`Consumable ${consumableId} not found`);
  rows[0].lowStock = rows[0].minimumStockAlertLevel > 0 && rows[0].totalStock <= rows[0].minimumStockAlertLevel;
  return rows[0];
}

async function deleteConsumable(consumableId) {
  if (!isUuid(consumableId)) throw HttpError.notFound(`Consumable ${consumableId} not found`);
  const { rows } = await query(
    'DELETE FROM consumables WHERE id = $1 RETURNING id, item_name AS "itemName"',
    [consumableId]
  );
  if (!rows[0]) throw HttpError.notFound(`Consumable ${consumableId} not found`);
  return { ...rows[0], deleted: true };
}

module.exports = { listConsumables, createConsumable, adjustStock, updateConsumable, deleteConsumable };
