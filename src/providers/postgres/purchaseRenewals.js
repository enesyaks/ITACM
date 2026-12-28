'use strict';
/**
 * The link between a purchase and the devices it replaces. A link is open until
 * the replacement is received (`replaced_at`) or the draft is cancelled
 * (`released_at`). A replaced device that stays in use is released too, and can be
 * renewed again. Handing over, returning and disposing stay in their own
 * flows; closing() only says which of them comes next.
 */
const { query } = require('./pool');
const { isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

const MAX_DEVICES = 500;
const OPEN = 'r.replaced_at IS NULL AND r.released_at IS NULL';
const refuse = (message, details) => { throw HttpError.badRequest(message, details); };
const names = (assets) => assets.map((a) => ({ id: a.id, tag: a.asset_tag }));
/** The tags for a sentence; `assets` beside it always has the full list. */
const tags = (assets) => assets.slice(0, 10).map((a) => a.asset_tag).join(', ') + (assets.length > 10 ? ' …' : '');

/** LEFT JOIN giving `renewal` for asset `a`: null, or its state in purchasing. An open draft wins. */
const MARKER = `LEFT JOIN LATERAL (
   SELECT json_build_object('state',CASE WHEN r.replaced_at IS NOT NULL THEN 'replaced'
       WHEN d.ordered_at IS NOT NULL THEN 'ordered' ELSE 'draft' END,
     'draftId',r.draft_id,'expectedDelivery',d.expected_delivery::text) AS renewal
   FROM purchase_renewals r JOIN purchase_drafts d ON d.id=r.draft_id
   WHERE r.asset_id=a.id AND r.released_at IS NULL
   ORDER BY (r.replaced_at IS NULL) DESC,r.replaced_at DESC LIMIT 1
 ) rn ON true`;

/** An open link counts even when an earlier delivery already replaced the device. */
async function linked(client, ids) {
  const { rows } = await client.query(
    `SELECT DISTINCT a.id,a.asset_tag FROM purchase_renewals r JOIN assets a ON a.id=r.asset_id
     WHERE r.asset_id=ANY($1::uuid[]) AND r.released_at IS NULL ORDER BY a.asset_tag`, [ids]);
  return rows;
}

async function insertDraft(client, { item, assets, department, single = false }) {
  const { rows: [draft] } = await client.query(
    `INSERT INTO purchase_drafts(item,quantity,department,device_department,renewal_asset_id)
     VALUES($1,$2,$3,$3::text IS NOT NULL,$4) RETURNING id`,
    [item, assets.length, department, single ? assets[0].id : null]);
  await client.query('INSERT INTO purchase_renewals(draft_id,asset_id) SELECT $1,unnest($2::uuid[])',
    [draft.id, assets.map((a) => a.id)]);
  return { id: draft.id, department, quantity: assets.length, assets: names(assets) };
}

/** Lock the devices in one order, so two drafts asking for the same ones cannot both pass. */
async function lockDevices(client, ids) {
  await client.query('SELECT id FROM assets WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
  const { rows } = await client.query(
    `SELECT a.id,a.asset_tag,a.status,a.category,a.location,nullif(btrim(e.department),'') AS department
     FROM assets a LEFT JOIN employees e ON e.id=a.current_employee_id WHERE a.id=ANY($1::uuid[]) ORDER BY a.asset_tag`, [ids]);
  return rows;
}

/**
 * One draft per department for the chosen devices. The department is the one of
 * the person using the device; `departments` ({ assetId: name }) answers only
 * for devices that have none, such as those in stock.
 */
async function open(client, { item, assetIds, departments = {} }, readable) {
  if (!Array.isArray(assetIds) || !assetIds.length || assetIds.length > MAX_DEVICES || !assetIds.every(isUuid)
      || new Set(assetIds).size !== assetIds.length || !departments || typeof departments !== 'object')
    refuse('Invalid purchase details');
  const assets = await lockDevices(client, assetIds);
  if (assets.length !== assetIds.length) refuse('Unknown asset tag');
  for (const a of assets) if (!(await readable(a))) throw HttpError.forbidden('Access denied: insufficient permissions for asset:read');

  const closed = assets.filter((a) => ['Sold', 'Scrap'].includes(a.status));
  if (closed.length) refuse('Sold or scrapped devices cannot be renewed', { code: 'renewal_closed', value: tags(closed), assets: names(closed) });
  const busy = await linked(client, assetIds);
  if (busy.length) throw HttpError.conflict('Already in a purchase', { code: 'renewal_in_draft', value: tags(busy), assets: names(busy) });

  const given = (a) => (Object.hasOwn(departments, a.id) && typeof departments[a.id] === 'string' ? departments[a.id].trim() : '');
  const fixed = assets.filter((a) => a.department && given(a) && given(a) !== a.department);
  if (fixed.length) refuse('The department comes from the device', { code: 'renewal_department_fixed', value: tags(fixed), assets: names(fixed) });
  const missing = assets.filter((a) => !a.department && !given(a));
  if (missing.length) refuse('Choose a department for these devices', { code: 'renewal_department_required', value: tags(missing), assets: names(missing) });
  const chosen = [...new Set(assets.filter((a) => !a.department).map(given))];
  const known = (await client.query('SELECT name FROM departments WHERE name=ANY($1::text[])', [chosen])).rows.map((r) => r.name);
  const unknown = chosen.find((name) => !known.includes(name));
  if (unknown) refuse('Unknown department', { code: 'name_missing', value: unknown });

  const groups = new Map();
  for (const a of assets) {
    const department = a.department || given(a);
    groups.set(department, [...(groups.get(department) || []), a]);
  }
  const drafts = [];
  for (const department of [...groups.keys()].sort()) drafts.push(await insertDraft(client, { item, department, assets: groups.get(department) }));
  return { id: drafts[0].id, drafts };
}

/** The older one-device call: same lock and link, and still no question about departments. */
async function openSingle(client, item, assetId) {
  const [asset] = await lockDevices(client, [assetId]);
  if (!asset || ['Sold', 'Scrap'].includes(asset.status) || (await linked(client, [assetId])).length)
    refuse('Renewal unavailable');
  return { id: (await insertDraft(client, { item, assets: [asset], department: asset.department, single: true })).id };
}

const release = (client, draftId) =>
  client.query('UPDATE purchase_renewals r SET released_at=now() WHERE draft_id=$1 AND ' + OPEN, [draftId]);

/**
 * Which old device each received one replaces, in the order received. The
 * receiver chooses; only when every waiting device is covered is there no choice.
 */
async function replace(client, draftId, received, replaces, readable) {
  const { rows: waiting } = await client.query(
    `SELECT a.id,a.asset_tag,a.category,a.location,nullif(btrim(e.department),'') AS department
     FROM purchase_renewals r JOIN assets a ON a.id=r.asset_id LEFT JOIN employees e ON e.id=a.current_employee_id
     WHERE r.draft_id=$1 AND ${OPEN} ORDER BY a.asset_tag FOR UPDATE OF r`, [draftId]);
  if (!waiting.length) {
    if (replaces?.length) refuse('Invalid purchase details');
    return;
  }
  const count = Math.min(received.length, waiting.length);
  const choose = async () => {
    const known = [];
    for (const a of waiting) if (await readable(a)) known.push(a);
    refuse('Choose the devices being replaced', { code: 'renewal_choose_replaced', count, value: tags(known) || waiting.length, assets: names(known) });
  };
  if (replaces === undefined && waiting.length > count) await choose();
  const ids = replaces === undefined ? waiting.map((a) => a.id) : replaces;
  if (!Array.isArray(ids) || ids.length !== count || new Set(ids).size !== count || !ids.every((id) => waiting.some((a) => a.id === id)))
    await choose();
  await client.query(
    `UPDATE purchase_renewals r SET replaced_at=now(),replaced_by=x.new
     FROM unnest($2::uuid[],$3::uuid[]) AS x(old,new) WHERE r.draft_id=$1 AND r.asset_id=x.old`,
    [draftId, ids, received.slice(0, count).map((a) => a.id)]);
}

/** The replacement went elsewhere and the old device stays: it may enter the renewal list again. */
async function keep(client, assetId, readable, actor) {
  if (!isUuid(assetId)) refuse('Invalid purchase details');
  const [asset] = await lockDevices(client, [assetId]);
  if (!asset) refuse('Unknown asset tag');
  if (!(await readable(asset))) throw HttpError.forbidden('Access denied: insufficient permissions for asset:read');
  const { rows: links } = await client.query(
    'SELECT draft_id,replaced_at FROM purchase_renewals WHERE asset_id=$1 AND released_at IS NULL FOR UPDATE', [assetId]);
  if (!links.length || links.some((r) => !r.replaced_at) || ['Sold', 'Scrap'].includes(asset.status))
    throw HttpError.conflict('Not waiting for a decision after a delivery', { code: 'renewal_not_replaced', value: asset.asset_tag });
  if ((await client.query("SELECT 1 FROM asset_wipes WHERE asset_id=$1 AND state NOT IN ('cancelled','closed')", [assetId])).rowCount)
    throw HttpError.conflict('Pending disposal review', { code: 'disposal_pending' });
  await client.query('UPDATE purchase_renewals SET released_at=now() WHERE asset_id=$1 AND released_at IS NULL', [assetId]);
  await client.query("INSERT INTO system_audit_log(action,actor_id,summary,meta) VALUES('renewal.keep',$1,$2,$3)",
    [actor.uid, asset.asset_tag, { asset: assetId, purchases: links.map((r) => r.draft_id) }]);
  return { id: assetId };
}

/** Asks the asset permission once per department, category and place. */
function reader(user) {
  if (!user) return async () => false;
  const { checkPermission } = require('./permissionService');
  const seen = new Map();
  return async ({ department, category, location }) => {
    const key = JSON.stringify([department, category, location]);
    if (!seen.has(key)) {
      const context = { department, category, location };
      seen.set(key, (await checkPermission(user, 'asset', 'read', context)) || (await checkPermission(user, 'asset', 'manage', context)));
    }
    return seen.get(key);
  };
}

/** The same, already asked for these devices, so a transaction need not wait for a second connection. */
async function readerFor(user, ids) {
  const readable = reader(user);
  if (!Array.isArray(ids) || !ids.every(isUuid)) return readable;
  const { rows } = await query(
    `SELECT DISTINCT a.category,a.location,nullif(btrim(e.department),'') AS department FROM assets a
     LEFT JOIN employees e ON e.id=a.current_employee_id WHERE a.id=ANY($1::uuid[])`, [ids.slice(0, MAX_DEVICES)]);
  for (const a of rows) await readable(a);
  return readable;
}

const readerForDraft = async (user, draftId) => readerFor(user,
  (await query('SELECT asset_id FROM purchase_renewals WHERE draft_id=$1', [draftId])).rows.map((r) => r.asset_id));

/** The devices of one purchase. Without the asset permission only their number and state are told. */
async function redact(devices, readable) {
  const list = [];
  for (const { category, location, department, ...d } of devices) {
    list.push(await readable({ category, location, department }) ? d : { ...d, tag: null, model: null, replacedBy: null });
  }
  return list;
}

/**
 * Old devices whose replacement arrived but which are still in the inventory.
 * Order: give the new one to the user, take the old one back, dispose of it.
 */
async function closing(user) {
  if (!user) return [];
  const { rows } = await query(
    `SELECT r.draft_id AS "draftId",r.replaced_at AS "replacedAt",a.id AS "assetId",a.asset_tag AS "assetTag",a.brand,a.model,
      a.status,a.category,a.location,e.id AS "holderId",e.full_name AS "holderName",e.department,
      n.id AS "newAssetId",n.asset_tag AS "newAssetTag",n.status AS "newStatus",
      n.current_employee_id AS "newHolderId",
      EXISTS(SELECT 1 FROM asset_wipes w WHERE w.asset_id=a.id AND w.state NOT IN ('cancelled','closed')) AS disposing
     FROM purchase_renewals r JOIN assets a ON a.id=r.asset_id
     LEFT JOIN employees e ON e.id=a.current_employee_id LEFT JOIN assets n ON n.id=r.replaced_by
     WHERE r.replaced_at IS NOT NULL AND r.released_at IS NULL AND a.status NOT IN ('Sold','Scrap')
       AND NOT EXISTS(SELECT 1 FROM purchase_renewals later WHERE later.asset_id=r.asset_id
         AND later.released_at IS NULL AND (later.replaced_at IS NULL OR later.replaced_at>r.replaced_at))
     ORDER BY r.replaced_at,a.asset_tag`);
  const readable = reader(user);
  const list = [];
  for (const { disposing, category, location, ...r } of rows) {
    if (!(await readable({ department: r.department, category, location }))) continue;
    // The user keeps a working device: nothing is taken back while the new one waits in stock.
    const nextStep = disposing ? 'disposing'
      : r.status === 'In Stock' ? 'dispose'
        : r.status !== 'Assigned' ? 'waiting'
          : r.newAssetId && r.newStatus === 'In Stock' ? 'assign' : 'return';
    list.push({ ...r, nextStep });
  }
  return list;
}

module.exports = { MARKER, reader, readerFor, readerForDraft, redact, open, openSingle, release, replace, keep, closing };
