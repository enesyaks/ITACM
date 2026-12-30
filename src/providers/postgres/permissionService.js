/**
 * Permission Service — Granüler IAM (Identity & Access Management).
 *
 * Mevcut RBAC yapısının (Owner/Admin/Helpdesk/Viewer) üzerine inşa edilmiş,
 * kaynak-tabanlı, constraint destekli bir izin sistemi.
 *
 * Kullanım:
 *   const { permissionService } = require('../services');
 *   const canAccess = await permissionService.checkPermission(
 *     req.user, 'asset', 'create', { department: 'IT' }
 *   );
 *
 * Built-in sistem grupları (UUID'ler sabit):
 *   Owner   → 00000000-0000-0000-0000-000000000001
 *   Admin   → 00000000-0000-0000-0000-000000000002
 *   Helpdesk → 00000000-0000-0000-0000-000000000003
 *   Viewer  → 00000000-0000-0000-0000-000000000004
 */
const { query } = require('./pool');
const { HttpError } = require('../../utils/httpError');
const {
  RESOURCES,
  ACTIONS,
  ACTIONS_BY_RESOURCE,
  MANAGE_EXPAND,
  isValidResourceAction,
  getIamSchema,
} = require('../../utils/iamSchema');

// NOTE: permission checks are intentionally NOT cached. A verdict depends on the
// per-request `context` (department/location/cost/…), so any userId::resource::action
// cache would return wrong answers for constrained grants (a silent authorization
// bug). `clearPermissionCache` is kept as a no-op so entry-mutation call sites that
// invalidate "the cache" stay valid without reintroducing that trap.
function clearPermissionCache() { /* no-op — see note above */ }

// Built-in grup UUID'leri
const SYSTEM_GROUPS = Object.freeze({
  OWNER: '00000000-0000-0000-0000-000000000001',
  ADMIN: '00000000-0000-0000-0000-000000000002',
  HELPDESK: '00000000-0000-0000-0000-000000000003',
  VIEWER: '00000000-0000-0000-0000-000000000004',
});

// Geçerli constraint tipleri
function validateCompanyScope(resource, action, value) {
  if (resource !== 'asset' || action !== 'read' || !Array.isArray(value) || !value.length ||
      !value.every(id => typeof id === 'string' && require('./rowMapper').isUuid(id))) {
    throw HttpError.badRequest('Company scope requires asset:read and company IDs');
  }
}

const CONSTRAINT_TYPES = Object.freeze([
  'department', 'location', 'company', 'category', 'cost_limit',
  'seats_limit', 'max_assets', 'owner_only',
]);

/**
 * Owner rolü her şeye erişebilir.
 */
function isOwner(user) {
  return user && (user.role === 'Owner' || user.permissionGroupId === SYSTEM_GROUPS.OWNER);
}

/**
 * Bir kullanıcının belirli bir kaynak + aksiyon için izni olup olmadığını
 * kontrol eder. Owner rolü her zaman true döner.
 *
 * @param {Object} user - req.user nesnesi { uid, email, role, permissionGroupId, customConstraints }
 * @param {string} resource - 'asset', 'license', 'employee' vb.
 * @param {string} action - 'read', 'create', 'update', 'delete' vb.
 * @param {Object} [context] - İsteğe bağlı bağlam bilgisi { department, location, category, cost }
 * @returns {Promise<boolean>}
 */
// The HR role's built-in access. It stays granted even after an admin assigns a
// permission group to broaden an HR account (e.g. + employee:read), so the
// onboarding/offboarding request screens never disappear from under the user.
function isHrBaseline(resource, action) {
  return (resource === 'hr_request' && (action === 'read' || action === 'create'))
    || (resource === 'dashboard' && action === 'read');
}

// Ungrouped Helpdesk accounts inherit these switches from the built-in
// matrix. Keep the legacy defaults for all other operations.
const deskSwitches = ['report', 'configure', 'workload'];
function permissionGroupFor(user, resource, action) {
  if (user.permissionGroupId) return user.permissionGroupId;
  if (user.role === 'Helpdesk' && resource === 'ticket' && deskSwitches.includes(action)) {
    return SYSTEM_GROUPS.HELPDESK;
  }
  return null;
}

async function checkPermission(user, resource, action, context = {}) {
  if (!user) return false;
  if (isOwner(user)) return true;

  // HR baseline is additive — granted with or without a group.
  if (user.role === 'HR' && isHrBaseline(resource, action)) return true;

  const groupId = permissionGroupFor(user, resource, action);

  // Eğer kullanıcı bir izin grubuna bağlı değilse, rol bazlı fallback
  if (!groupId) {
    return checkRoleFallback(user, resource, action);
  }

  // İzin grubundan kayıtları al
  const { rows: entries } = await query(
    `SELECT constraint_type, constraint_value
     FROM permission_entries
     WHERE group_id = $1 AND resource = $2 AND action = $3`,
    [groupId, resource, action]
  );

  // Hiçbir izin kaydı bulunamadıysa → izin yok
  // (Admin/Owner fallback ONLY when user has no permission group assigned)
  if (entries.length === 0) {
    return false;
  }

  // Tüm constraint'leri kontrol et
  // Eğer hiç constraint yoksa (constraint_type NULL) → doğrudan izin var
  const hasUnconstrained = entries.some(e => !e.constraint_type);
  if (hasUnconstrained) return true;

  // Constraint'leri kontrol et
  for (const entry of entries) {
    if (await evaluateConstraint(entry, user, context)) {
      return true;
    }
  }

  return false;
}

/**
 * Constraint değerlendirmesi.
 */
async function evaluateConstraint(entry, user, context) {
  const { constraint_type, constraint_value } = entry;
  if (!constraint_type || !constraint_value) return true;

  // Kullanıcıya özel custom_constraints varsa, bunlar constraint değerlerini genişletir.
  const effectiveConstraints = mergeConstraints(
    constraint_value,
    customConstraintFor(user, constraint_type)
  );

  switch (constraint_type) {
    case 'department': {
      if (!context.department) return false;
      const allowed = Array.isArray(effectiveConstraints)
        ? effectiveConstraints.map(s => s.toLowerCase())
        : [];
      return allowed.includes(context.department.toLowerCase());
    }

    case 'company':
      return !!context.companyId && Array.isArray(effectiveConstraints)
        && effectiveConstraints.includes(context.companyId);
    case 'location': {
      if (!context.location) return false;
      const allowed = Array.isArray(effectiveConstraints)
        ? effectiveConstraints.map(s => s.toLowerCase())
        : [];
      return allowed.includes(context.location.toLowerCase());
    }

    case 'category': {
      if (!context.category) return false;
      const allowed = Array.isArray(effectiveConstraints)
        ? effectiveConstraints.map(s => s.toLowerCase())
        : [];
      return allowed.includes(context.category.toLowerCase());
    }

    // Numeric limits FAIL CLOSED: if the route did not supply the value to check
    // against, the limit cannot be verified, so deny rather than silently allow.
    // A route that wants to honour one of these MUST pass the matching context
    // (cost / seats / assetCount). cost_limit is wired on asset create/update.
    case 'cost_limit': {
      if (context.cost == null) return false;
      const limit = Number(effectiveConstraints);
      return Number.isFinite(limit) && Number(context.cost) <= limit;
    }

    case 'seats_limit': {
      if (context.seats == null) return false;
      const limit = Number(effectiveConstraints);
      return Number.isFinite(limit) && Number(context.seats) <= limit;
    }

    case 'max_assets': {
      if (context.assetCount == null) return false;
      const limit = Number(effectiveConstraints);
      return Number.isFinite(limit) && Number(context.assetCount) <= limit;
    }

    case 'owner_only': {
      if (effectiveConstraints === true || effectiveConstraints === 'true') {
        // Sadece kullanıcının kendi oluşturduğu kayıtlara erişim
        if (!context.createdBy) return false;
        return String(context.createdBy) === String(user.uid);
      }
      return true;
    }

    default:
      return false;
  }
}

/**
 * users.custom_constraints is stored keyed BY constraint type — e.g.
 * `{ department: ['IT','Finance'], cost_limit: 5000 }` (see
 * setUserCustomConstraints). Pull out the slice for one constraint type;
 * handing mergeConstraints the whole object would match none of its shape
 * checks and silently drop the user's extra scope.
 */
function customConstraintFor(user, constraintType) {
  const cc = user && user.customConstraints;
  if (!cc || typeof cc !== 'object' || Array.isArray(cc)) return null;
  return cc[constraintType] === undefined ? null : cc[constraintType];
}

/**
 * Kullanıcının custom_constraints'ini constraint_value ile birleştirir.
 * Kullanıcı bazlı constraint'ler, grup constraint'lerini genişletir (override değil).
 */
function mergeConstraints(groupValue, customConstraints) {
  if (!customConstraints) return groupValue;

  // Array tipindeki constraint'ler için (department, location, category) birleştir
  if (Array.isArray(groupValue) && Array.isArray(customConstraints)) {
    const merged = [...new Set([...groupValue, ...customConstraints])];
    return merged;
  }

  // Sayısal constraint'ler için: kullanıcının değeri daha düşükse onu kullan
  if (typeof groupValue === 'number' && typeof customConstraints === 'number') {
    return Math.min(groupValue, customConstraints);
  }

  return groupValue;
}

/**
 * Rol bazlı fallback — permission_group_id'si olmayan kullanıcılar için.
 */
function checkRoleFallback(user, resource, action) {
  if (!user || !user.role) return false;

  if (['calendar','executive','security','storage','automation','procurement','report_schedule'].includes(resource)) {
    return user.role === 'Owner' ||
      (user.role === 'Admin' && ['calendar','security','storage'].includes(resource) && action === 'read');
  }
  switch (user.role) {
    case 'Owner':
      return true;

    case 'Admin':
      // Admin her şeyi yapabilir ama user_management'te delete ve manage yapamaz
      if (action === 'delete' && resource === 'user_management') return false;
      return true;

    case 'Helpdesk':
      if (resource === 'ticket' && deskSwitches.includes(action)) return false;
      // Helpdesk: asset, license, employee, line, consumable, maintenance, handover, onboarding
      // üzerinde create/update/assign yapabilir. General document:* kapalı; zimmet
      // arşivi handover_document:* ile (delete hariç).
      if (resource === 'document') return false;
      if (['provider', 'contract'].includes(resource) && action !== 'read') return false;
      if (['report'].includes(resource) && action !== 'read') return false;
      // AI assistant is not granted to Helpdesk by default — assign it explicitly
      // in the permission matrix (ai:use) to a group that should have it.
      if (['settings', 'user_management', 'integration', 'audit', 'ai'].includes(resource)) return false;
      if (action === 'delete') return false;
      return true;

    case 'Viewer':
      // Viewer: sadece read (ai:use is not 'read', so already excluded — listed for clarity)
      if (action !== 'read') return false;
      // Viewer settings, user_management, integration, ai göremez
      if (['settings', 'user_management', 'integration', 'audit', 'ai'].includes(resource)) return false;
      return true;

    case 'HR':
      // HR: request create/read + light dashboard. No inventory/IT surfaces.
      if (resource === 'hr_request' && (action === 'create' || action === 'read')) return true;
      if (resource === 'dashboard' && action === 'read') return true;
      return false;

    default:
      return false;
  }
}

/**
 * Does the user have ANY grant for (resource, action), ignoring list constraints?
 *
 * For LIST endpoints that filter rows by scope (via getConstraintScope +
 * applyDepartmentScope), the middleware must not evaluate a department/location
 * constraint against an empty context — that fails closed and locks a scoped user
 * out of the whole list. This answers "may this user reach the resource at all?"
 * and leaves the row-level scope to the handler. Write/detail routes keep using
 * checkPermission with a real context.
 */
async function hasResourceAction(user, resource, action) {
  if (!user) return false;
  if (isOwner(user)) return true;
  const groupId = permissionGroupFor(user, resource, action);
  if (!groupId) return checkRoleFallback(user, resource, action);
  const { rows } = await query(
    'SELECT 1 FROM permission_entries WHERE group_id = $1 AND resource = $2 AND action = $3 LIMIT 1',
    [groupId, resource, action]
  );
  return rows.length > 0;
}

/**
 * Birden çok izin kontrolü (ve mantığı). Tümü true olmalı.
 */
async function checkAllPermissions(user, checks) {
  for (const { resource, action, context } of checks) {
    const ok = await checkPermission(user, resource, action, context);
    if (!ok) return false;
  }
  return true;
}

/**
 * En az bir izin varsa true (veya mantığı).
 */
async function checkAnyPermission(user, checks) {
  for (const { resource, action, context } of checks) {
    const ok = await checkPermission(user, resource, action, context);
    if (ok) return true;
  }
  return false;
}

// ====================================================================
// ADMIN İŞLEMLERİ — Permission gruplarını yönetmek için
// ====================================================================

/**
 * Members of a group. An account without a group works with the rights of its
 * role, so it is counted under the system group that carries the role's name.
 */
const MEMBER_OF = `(u.permission_group_id = pg.id
  OR (u.permission_group_id IS NULL AND pg.is_system AND pg.name = u.role))`;

/**
 * Tüm izin gruplarını listele (sistem + özel).
 */
async function listPermissionGroups() {
  const { rows } = await query(
    `SELECT pg.id, pg.name, pg.description, pg.is_system, pg.created_at,
            (SELECT COUNT(*) FROM users u WHERE ${MEMBER_OF}) AS user_count
     FROM permission_groups pg
     ORDER BY pg.is_system DESC, pg.name ASC`
  );
  return rows;
}

/**
 * Bir izin grubunun detayını + tüm permission entry'lerini getir.
 */
async function getPermissionGroup(groupId) {
  const { rows: groups } = await query(
    'SELECT * FROM permission_groups WHERE id = $1',
    [groupId]
  );
  if (!groups[0]) return null;

  const { rows: entries } = await query(
    `SELECT id, resource, action, constraint_type, constraint_value
     FROM permission_entries WHERE group_id = $1
     ORDER BY resource, action`,
    [groupId]
  );

  const { rows: users } = await query(
    `SELECT u.id AS uid, u.username, u.email, u.role
     FROM users u JOIN permission_groups pg ON pg.id = $1
     WHERE ${MEMBER_OF}
     ORDER BY u.username`,
    [groupId]
  );

  return { ...groups[0], entries, users };
}

/**
 * Yeni bir özel izin grubu oluştur.
 */
async function createPermissionGroup({ name, description }, actor) {
  const nm = String(name || '').trim().slice(0, 80);
  if (!nm) throw HttpError.badRequest('Group name is required (max 80 chars)', { code: 'name_required', max: 80 });
  if (nm.length < 2) throw HttpError.badRequest('Group name must be at least 2 characters', { code: 'name_short', min: 2 });

  const desc = String(description || '').trim().slice(0, 500);

  try {
    const { rows } = await query(
      `INSERT INTO permission_groups (name, description, is_system)
       VALUES ($1, $2, false)
       RETURNING id, name, description, is_system, created_at`,
      [nm, desc]
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw HttpError.conflict(`Permission group "${nm}" already exists`, { code: 'name_exists', value: nm });
    throw err;
  }
}

/**
 * İzin grubunu güncelle (sistem grupları sadece description güncellenebilir).
 */
async function updatePermissionGroup(groupId, { name, description }, actor) {
  const existing = await getPermissionGroup(groupId);
  if (!existing) throw HttpError.notFound('Permission group not found');

  if (existing.is_system && name && name !== existing.name) {
    throw HttpError.badRequest('Cannot rename system permission groups', { code: 'group_system' });
  }

  const nm = name ? String(name).trim().slice(0, 80) : existing.name;
  const desc = description !== undefined
    ? String(description).trim().slice(0, 500)
    : existing.description;

  const { rows } = await query(
    `UPDATE permission_groups SET name = $2, description = $3, updated_at = now()
     WHERE id = $1 RETURNING id, name, description, is_system, created_at`,
    [groupId, nm, desc]
  );

  return rows[0];
}

/**
 * Bir izin grubunu sil (sistem grupları silinemez).
 */
async function deletePermissionGroup(groupId, actor) {
  if (isSystemGroup(groupId)) {
    throw HttpError.badRequest('Cannot delete system permission groups', { code: 'group_system' });
  }

  // Deleting a group hands its members the defaults of their role, so it lifts
  // the restriction exactly like taking them out of the group one by one.
  if (!isOwner(actor)) {
    const { rows: members } = await query('SELECT id, role FROM users WHERE permission_group_id = $1', [groupId]);
    for (const m of members) await assertMayUngroup(actor, m);
  }

  // Gruba bağlı kullanıcıları varsayılan gruplarına ata (rollerine göre)
  await query(
    `UPDATE users SET permission_group_id = (
       CASE role
         WHEN 'Owner' THEN '00000000-0000-0000-0000-000000000001'::uuid
         WHEN 'Admin' THEN '00000000-0000-0000-0000-000000000002'::uuid
         WHEN 'Helpdesk' THEN '00000000-0000-0000-0000-000000000003'::uuid
         WHEN 'Viewer' THEN '00000000-0000-0000-0000-000000000004'::uuid
       END
     )
     WHERE permission_group_id = $1`,
    [groupId]
  );

  const { rows } = await query(
    'DELETE FROM permission_groups WHERE id = $1 RETURNING id, name',
    [groupId]
  );

  return rows[0] || null;
}

/**
 * Bir izin grubuna yeni bir permission entry ekle.
 */
/**
 * Sistem grubu entry'lerini sadece Owner değiştirebilir (custom gruplar serbest).
 */
function assertCanEditGroupEntries(isSystem, actor) {
  if (!isSystem) return;
  if (!actor || actor.role !== 'Owner') {
    throw HttpError.forbidden('Only an Owner can edit built-in (system) permission entries');
  }
}

/**
 * A non-Owner may only grant a (resource, action) they themselves hold — this is
 * the core no-privilege-escalation rule for permission-group editing/assignment.
 * Owners (isOwner) may grant anything.
 */
async function assertActorMayGrant(actor, resource, action) {
  if (isOwner(actor)) return;
  const has = await checkPermission(actor, resource, action);
  if (!has) {
    throw HttpError.forbidden(
      `You cannot grant ${resource}:${action} — you do not hold that permission yourself`
    );
  }
}

/**
 * A non-Owner may only hand out a role's defaults (by taking somebody out of a
 * group, or by creating an API key) when they hold all of it, unconstrained.
 */
async function assertActorCoversRole(actor, role) {
  if (isOwner(actor)) return;
  let held = () => false;
  // The built-in Admin group is the role's own default, not a restriction on the
  // person, but it predates the problem/change modules and lacks them. For
  // the roles below Admin, its members count as plain Admins.
  const plainAdmin = actor && actor.role === 'Admin' && role !== 'Admin' && role !== 'Owner'
    && actor.permissionGroupId === SYSTEM_GROUPS.ADMIN;
  if (actor && actor.permissionGroupId && !plainAdmin) {
    const { rows } = await query(
      'SELECT resource, action FROM permission_entries WHERE group_id = $1 AND constraint_type IS NULL',
      [actor.permissionGroupId]
    );
    const own = new Set(rows.map((r) => `${r.resource}:${r.action}`));
    held = (resource, action) => own.has(`${resource}:${action}`)
      || (actor.role === 'HR' && isHrBaseline(resource, action));
  } else if (actor) {
    held = (resource, action) => checkRoleFallback(actor, resource, action);
  }
  for (const [resource, actions] of Object.entries(ACTIONS_BY_RESOURCE)) {
    for (const action of actions) {
      if (checkRoleFallback({ role }, resource, action) && !held(resource, action)) {
        throw HttpError.forbidden(
          `You cannot grant the ${role} defaults: they include ${resource}:${action}, which you do not hold yourself`
        );
      }
    }
  }
}

/** Leaving a group falls back to the role defaults, so it is a grant. */
async function assertMayUngroup(actor, target) {
  if (isOwner(actor)) return;
  if (actor && target.id === actor.uid) {
    throw HttpError.forbidden('You cannot remove your own permission group');
  }
  await assertActorCoversRole(actor, target.role);
}

/**
 * Bir izin grubuna yeni bir permission entry ekle.
 * `manage` (unconstrained) also inserts MANAGE_EXPAND ops for that resource.
 */
async function addPermissionEntry(groupId, { resource, action, constraintType, constraintValue }, actor) {
  if (!RESOURCES.includes(resource)) {
    throw HttpError.badRequest(`Invalid resource "${resource}". Valid: ${RESOURCES.join(', ')}`);
  }
  if (!ACTIONS.includes(action)) {
    throw HttpError.badRequest(`Invalid action "${action}". Valid: ${ACTIONS.join(', ')}`);
  }
  if (!isValidResourceAction(resource, action)) {
    const allowed = ACTIONS_BY_RESOURCE[resource] || [];
    throw HttpError.badRequest(
      `Action "${action}" is not valid for resource "${resource}". Use: ${allowed.join(', ') || '(none)'}`
    );
  }
  if (constraintType === 'company') validateCompanyScope(resource, action, constraintValue);
  if (constraintType && !CONSTRAINT_TYPES.includes(constraintType)) {
    throw HttpError.badRequest(`Invalid constraint type "${constraintType}". Valid: ${CONSTRAINT_TYPES.join(', ')}`);
  }

  const existing = await getPermissionGroup(groupId);
  if (!existing) throw HttpError.notFound('Permission group not found');
  assertCanEditGroupEntries(existing.is_system, actor);
  // No-privilege-escalation: a non-Owner cannot grant a permission they lack —
  // otherwise they could add a powerful entry to a group (even one already
  // assigned to users) and escalate. Owners bypass.
  await assertActorMayGrant(actor, resource, action);

  if(constraintType && ['calendar','executive','security','storage','procurement','automation','report_schedule'].includes(resource))
    throw HttpError.badRequest('This permission applies to the entire organization');
  const ct = constraintType || null;
  const cv = constraintValue !== undefined ? JSON.stringify(constraintValue) : null;

  async function insertOne(res, act) {
    try {
      const { rows } = await query(
        `INSERT INTO permission_entries (group_id, resource, action, constraint_type, constraint_value)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         RETURNING id, resource, action, constraint_type, constraint_value`,
        [groupId, res, act, ct, cv]
      );
      return rows[0];
    } catch (err) {
      if (err.code === '23505') {
        if (res === resource && act === action) {
          throw HttpError.conflict(
            `Permission entry already exists for ${resource}:${action} in this group`
          );
        }
        return null; // expand sibling already present
      }
      throw err;
    }
  }

  try {
    const primary = await insertOne(resource, action);
    // Grant-time expand: manage → ops (not export/import/confidential/view_*)
    if (action === 'manage' && !ct) {
      const expand = MANAGE_EXPAND[resource] || [];
      for (const act of expand) {
        await insertOne(resource, act);
      }
    }
    clearPermissionCache();
    return primary;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw err;
  }
}

/**
 * Bir permission entry'yi güncelle.
 */
async function updatePermissionEntry(entryId, { resource, action, constraintType, constraintValue }, actor) {
  const { rows: existing } = await query(
    'SELECT pe.*, pg.is_system FROM permission_entries pe JOIN permission_groups pg ON pe.group_id = pg.id WHERE pe.id = $1',
    [entryId]
  );
  if (!existing[0]) throw HttpError.notFound('Permission entry not found');

  const entry = existing[0];
  assertCanEditGroupEntries(entry.is_system, actor);

  const resource_ = resource || entry.resource;
  const action_ = action || entry.action;
  if (resource && !RESOURCES.includes(resource_)) {
    throw HttpError.badRequest(`Invalid resource "${resource_}"`);
  }
  if (action && !ACTIONS.includes(action_)) {
    throw HttpError.badRequest(`Invalid action "${action_}"`);
  }
  // No-privilege-escalation: a non-Owner cannot re-point an entry at a permission
  // they lack (would otherwise escalate a group already assigned to users).
  await assertActorMayGrant(actor, resource_, action_);
  const ct = constraintType !== undefined ? (constraintType || null) : entry.constraint_type;
  if(!isValidResourceAction(resource_,action_))throw HttpError.badRequest('Invalid permission');
  if(ct && ['calendar','executive','security','storage','procurement','automation','report_schedule'].includes(resource_))
    throw HttpError.badRequest('This permission applies to the entire organization');
  if (ct && !CONSTRAINT_TYPES.includes(ct)) {
    throw HttpError.badRequest(`Invalid constraint type "${ct}"`);
  }
  if (ct === 'company') validateCompanyScope(resource_, action_, constraintValue !== undefined ? constraintValue : entry.constraint_value);
  const cv = constraintValue !== undefined
    ? JSON.stringify(constraintValue)
    : JSON.stringify(entry.constraint_value);

  const { rows } = await query(
    `UPDATE permission_entries
     SET resource = $2, action = $3, constraint_type = $4, constraint_value = $5::jsonb
     WHERE id = $1
     RETURNING id, resource, action, constraint_type, constraint_value`,
    [entryId, resource_, action_, ct, cv]
  );
  clearPermissionCache();
  return rows[0];
}

/**
 * Bir permission entry'yi sil.
 */
async function deletePermissionEntry(entryId, actor) {
  const { rows: existing } = await query(
    'SELECT pe.*, pg.is_system FROM permission_entries pe JOIN permission_groups pg ON pe.group_id = pg.id WHERE pe.id = $1',
    [entryId]
  );
  if (!existing[0]) throw HttpError.notFound('Permission entry not found');
  assertCanEditGroupEntries(existing[0].is_system, actor);

  await query('DELETE FROM permission_entries WHERE id = $1', [entryId]);
  clearPermissionCache();
  return { id: entryId, deleted: true };
}

/**
 * Aynı resource+action için gruptaki tüm entry'leri sil (matrix toggle-off).
 * NULL constraint_type satırları PostgreSQL UNIQUE'te çoğalabildiği için id bazlı tek silme yetmez.
 */
async function deletePermissionEntriesForAction(groupId, resource, action, actor) {
  if (!RESOURCES.includes(resource)) {
    throw HttpError.badRequest(`Invalid resource "${resource}"`);
  }
  if (!ACTIONS.includes(action)) {
    throw HttpError.badRequest(`Invalid action "${action}"`);
  }
  const existing = await getPermissionGroup(groupId);
  if (!existing) throw HttpError.notFound('Permission group not found');
  assertCanEditGroupEntries(existing.is_system, actor);

  const { rowCount } = await query(
    `DELETE FROM permission_entries
     WHERE group_id = $1 AND resource = $2 AND action = $3`,
    [groupId, resource, action]
  );
  clearPermissionCache();
  return { groupId, resource, action, deleted: rowCount || 0 };
}

/**
 * Kullanıcının izin grubunu değiştir.
 */
async function setUserPermissionGroup(userId, groupId, actor) {
  const { rows: users } = await query(
    'SELECT id, role, email, username, permission_group_id FROM users WHERE id = $1',
    [userId]
  );
  if (!users[0]) throw HttpError.notFound('User not found');

  const target = users[0];

  // Portal accounts are self-service employee logins, confined to /api/me by
  // middleware and denied everything by checkRoleFallback. Handing one a
  // permission group would silently switch the IAM layer on for an untrusted
  // account and leave the path gate as the only thing standing.
  if (target.role === 'Portal') {
    throw HttpError.badRequest(
      'Portal (self-service) accounts cannot be placed in a permission group'
    );
  }

  // Normalize so UUID case (e.g. an upper-cased Owner id) can't slip past the
  // string comparisons below — Postgres treats the uuid type case-insensitively.
  const gid = groupId ? String(groupId).toLowerCase() : null;

  if (!gid && target.permission_group_id) await assertMayUngroup(actor, target);

  if (gid) {
    const { rows: groups } = await query(
      'SELECT id, name FROM permission_groups WHERE id = $1',
      [gid]
    );
    if (!groups[0]) throw HttpError.notFound('Permission group not found');
  }

  // Privilege-escalation guard. The built-in Owner group flips isOwner() to true
  // (a blanket bypass of every permission check) and the Admin group grants full
  // operational + confidential access. A delegated user-manager (user_management:
  // update, but not an Owner) must not be able to hand those out — otherwise they
  // could place their own account in the Owner group and become owner-equivalent.
  if (gid === SYSTEM_GROUPS.OWNER || gid === SYSTEM_GROUPS.ADMIN) {
    if (!actor || actor.role !== 'Owner') {
      throw HttpError.forbidden('Only an Owner can assign the Owner or Admin permission group');
    }
  }
  // Keep owner-equivalence bound to the Owner role: never let a non-Owner account
  // gain full control through the group membership alone.
  if (gid === SYSTEM_GROUPS.OWNER && target.role !== 'Owner') {
    throw HttpError.badRequest('Assign the Owner role before placing a user in the Owner permission group');
  }

  // No-privilege-escalation: a non-Owner actor may only place a user into a group
  // whose permissions are a SUBSET of what the actor themselves holds. Otherwise a
  // delegated user-manager (or an Admin) could grant — to their own or another
  // account — a permission they lack (contract:view_confidential, user_management:
  // delete, …), whether the group was hand-crafted or pre-existing. Owners bypass.
  if (gid && !isOwner(actor)) {
    const { rows: grantEntries } = await query(
      'SELECT DISTINCT resource, action FROM permission_entries WHERE group_id = $1',
      [gid]
    );
    for (const e of grantEntries) {
      // eslint-disable-next-line no-await-in-loop
      const actorHas = await checkPermission(actor, e.resource, e.action);
      if (!actorHas) {
        throw HttpError.forbidden(
          `You cannot assign a group that grants ${e.resource}:${e.action} — you do not hold that permission yourself`
        );
      }
    }
  }

  // Owner rolündeki bir kullanıcıyı başka bir gruba atamaya çalışıyorsa engelle
  if (target.role === 'Owner' && gid !== SYSTEM_GROUPS.OWNER) {
    // Eğer başka Owner yoksa engelle
    const { rows: ownerCount } = await query(
      `SELECT COUNT(*)::int AS n FROM users WHERE role = 'Owner' AND status = 'Active'`
    );
    if (ownerCount[0].n <= 1) {
      throw HttpError.conflict('Cannot change permission group of the last Owner');
    }
  }

  await query('UPDATE users SET permission_group_id = $2 WHERE id = $1', [userId, gid]);

  return {
    uid: target.id,
    email: target.email,
    username: target.username,
    permissionGroupId: gid,
  };
}

// Array-type (list-scope) constraints. custom_constraints WIDEN a group's scope
// for these, so handing them out is a grant and must respect no-escalation.
const LIST_CONSTRAINT_TYPES = Object.freeze(['department', 'location', 'company', 'category']);

/**
 * No-privilege-escalation for custom_constraints: because mergeConstraints UNIONs
 * list constraints (widening the target's data scope), a non-Owner actor must not
 * assign list values beyond their OWN effective scope. Otherwise a department-
 * restricted user-manager could widen their own (or anyone's) access to other
 * departments/locations/categories. Owners, and actors not themselves restricted
 * on a given dimension, may grant freely on that dimension.
 */
async function assertMayWidenConstraints(actor, constraints) {
  if (isOwner(actor)) return;
  if (!actor || !actor.permissionGroupId) return; // role-fallback actors carry no list constraints

  const want = {};
  for (const k of LIST_CONSTRAINT_TYPES) {
    const v = constraints && constraints[k];
    if (Array.isArray(v) && v.length) want[k] = v.map((x) => String(x).trim().toLowerCase());
  }
  if (!Object.keys(want).length) return; // nothing list-scoped is being granted

  const { rows } = await query(
    `SELECT constraint_type, constraint_value FROM permission_entries
     WHERE group_id = $1 AND constraint_type = ANY($2::text[])`,
    [actor.permissionGroupId, LIST_CONSTRAINT_TYPES]
  );
  const own = { department: new Set(), location: new Set(), category: new Set() };
  const restricted = { department: false, location: false, category: false };
  for (const r of rows) {
    restricted[r.constraint_type] = true;
    let raw = r.constraint_value;
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { /* keep */ } }
    const list = Array.isArray(raw) ? raw : (raw != null ? [raw] : []);
    for (const val of list) own[r.constraint_type].add(String(val).trim().toLowerCase());
  }
  // The actor's own custom_constraints are scope they already effectively hold.
  const ac = (actor.customConstraints && typeof actor.customConstraints === 'object') ? actor.customConstraints : {};
  for (const k of LIST_CONSTRAINT_TYPES) {
    if (Array.isArray(ac[k])) for (const val of ac[k]) own[k].add(String(val).trim().toLowerCase());
  }

  for (const [k, vals] of Object.entries(want)) {
    if (!restricted[k]) continue; // actor is unrestricted on this dimension → may grant any
    for (const val of vals) {
      if (!own[k].has(val)) {
        throw HttpError.forbidden(
          `You cannot grant ${k} "${val}" — it is outside your own scope`
        );
      }
    }
  }
}

/**
 * Kullanıcının custom_constraints'ini güncelle.
 */
async function setUserCustomConstraints(userId, constraints, actor) {
  const { rows: users } = await query(
    'SELECT id, role, email, username FROM users WHERE id = $1',
    [userId]
  );
  if (!users[0]) throw HttpError.notFound('User not found');

  const validConstraints = {};
  if (constraints) {
    for (const [key, value] of Object.entries(constraints)) {
      if (CONSTRAINT_TYPES.includes(key)) {
        validConstraints[key] = value;
      }
    }
  }

  // No-privilege-escalation: a non-Owner may not widen scope beyond their own.
  await assertMayWidenConstraints(actor, validConstraints);

  const cv = Object.keys(validConstraints).length > 0 ? JSON.stringify(validConstraints) : null;

  await query(
    'UPDATE users SET custom_constraints = $2 WHERE id = $1',
    [userId, cv]
  );

  return {
    uid: users[0].id,
    customConstraints: validConstraints,
  };
}

/**
 * Kullanıcının mevcut izinlerini döndür (frontend için).
 */
async function getUserPermissions(user) {
  if (!user) return [];

  if (isOwner(user)) {
    return RESOURCES.flatMap(r =>
      ACTIONS.map(a => ({ resource: r, action: a, allowed: true }))
    );
  }

  const groupId = user.permissionGroupId;
  if (!groupId) {
    // Rol bazlı fallback
    const perms = generateFallbackPermissions(user);
    if (user.role === 'Helpdesk') {
      const { rows } = await query(
        `SELECT action, constraint_type, constraint_value FROM permission_entries
         WHERE group_id=$1 AND resource='ticket' AND action = ANY($2::text[])`,
        [SYSTEM_GROUPS.HELPDESK, deskSwitches]
      );
      for (const row of rows) {
        if (await evaluateConstraint(row, user, {})) {
          perms.find(p => p.resource === 'ticket' && p.action === row.action).allowed = true;
        }
      }
    }
    return perms;
  }

  const { rows } = await query(
    `SELECT resource, action, constraint_type, constraint_value
     FROM permission_entries
     WHERE group_id = $1`,
    [groupId]
  );

  const perms = rows.map(r => ({
    resource: r.resource,
    action: r.action,
    allowed: true,
    constraintType: r.constraint_type,
    constraintValue: r.constraint_value,
  }));

  // Keep the HR baseline visible to the frontend (nav + screens) for a grouped
  // HR account, mirroring the additive grant in checkPermission.
  if (user.role === 'HR') {
    const has = (res, act) => perms.some((p) => p.resource === res && p.action === act);
    for (const [res, act] of [['hr_request', 'read'], ['hr_request', 'create'], ['dashboard', 'read']]) {
      if (!has(res, act)) perms.push({ resource: res, action: act, allowed: true });
    }
  }

  return perms;
}

function generateFallbackPermissions(user) {
  const perms = [];
  for (const resource of RESOURCES) {
    for (const action of ACTIONS) {
      perms.push({
        resource,
        action,
        allowed: checkRoleFallback(user, resource, action),
      });
    }
  }
  return perms;
}

function isSystemGroup(groupId) {
  return Object.values(SYSTEM_GROUPS).includes(groupId);
}

/**
 * Department (or other list) scope for a resource+action.
 * Returns:
 *   null  → unrestricted (Owner, unconstrained grant, or no group)
 *   []    → no matching grant / empty scope (caller should return empty list)
 *   ['IT', 'Finance'] → restrict SQL to these values
 */
async function getConstraintScope(user, resource, action, constraintType = 'department') {
  if (!user) return [];
  if (isOwner(user)) return null;
  const groupId = user.permissionGroupId;
  if (!groupId) return null; // role-fallback users: no extra filter

  const { rows: entries } = await query(
    `SELECT constraint_type, constraint_value
     FROM permission_entries
     WHERE group_id = $1 AND resource = $2 AND action = $3`,
    [groupId, resource, action]
  );
  if (!entries.length) return [];
  if (entries.some((e) => !e.constraint_type)) return null;

  const values = [];
  for (const entry of entries) {
    if (entry.constraint_type !== constraintType) continue;
    let raw = entry.constraint_value;
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw); } catch { /* keep string */ }
    }
    if (Array.isArray(raw)) values.push(...raw.map(String));
    else if (raw != null && raw !== '') values.push(String(raw));
  }
  // Mirror evaluateConstraint: the user's own custom_constraints widen a group's
  // scope for this type. Without this the list would hide rows the detail/write
  // check would happily allow. Only widen a scope that exists — never create one.
  if (values.length) {
    const custom = customConstraintFor(user, constraintType);
    if (Array.isArray(custom)) values.push(...custom.map(String));
    else if (custom != null && custom !== '') values.push(String(custom));
  }
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))];
}

/**
 * Departments whose receipts and archived documents the user may reach, or null
 * for all. handover / handover_document grants carry no department themselves, so
 * the scope is the one their employee grants set. A group with no employee grant
 * at all is not department-scoped and keeps its explicit handover access.
 */
const getReceiptScope = (user) => employeeScope(user, ['read', 'view_handover']);

/** The same rule for screens that only name people, such as onboarding. */
const getPeopleScope = (user) => employeeScope(user, ['read']);

/** Lower-cased departments allowed by every one of these employee grants. */
async function employeeScope(user, actions) {
  let scope = null;
  for (const action of actions) {
    if (!(await hasResourceAction(user, 'employee', action))) continue;
    const own = await getConstraintScope(user, 'employee', action, 'department');
    if (own === null) continue;
    const lower = own.map((d) => d.toLowerCase());
    scope = scope === null ? lower : scope.filter((d) => lower.includes(d));
  }
  return scope;
}

/**
 * A receipt scope as the department spellings actually in use, for SQL. Matched
 * here, not with SQL lower(): the detail checks compare in JS too, and the two
 * disagree on letters such as the Turkish dotted capital I.
 */
async function scopeDepartments(scope) {
  const { rows } = await query('SELECT DISTINCT department FROM employees WHERE department IS NOT NULL');
  return rows.map((r) => r.department).filter((d) => scope.includes(d.toLowerCase()));
}

/**
 * Group a user keeps after a role change, as SQL over $2 = the new role. A
 * built-in group stronger than the new role goes; a custom group stays, because
 * dropping it would lift a restriction somebody placed on purpose.
 */
const GROUP_AFTER_ROLE_CHANGE = `CASE
  WHEN permission_group_id = '${SYSTEM_GROUPS.OWNER}' AND $2 <> 'Owner' THEN NULL
  WHEN permission_group_id = '${SYSTEM_GROUPS.ADMIN}' AND $2 NOT IN ('Owner','Admin') THEN NULL
  WHEN permission_group_id = '${SYSTEM_GROUPS.HELPDESK}' AND $2 NOT IN ('Owner','Admin','Helpdesk') THEN NULL
  ELSE permission_group_id END`;

module.exports = {
  GROUP_AFTER_ROLE_CHANGE,
  assertActorCoversRole,
  getReceiptScope,
  getPeopleScope,
  scopeDepartments,
  checkPermission,
  hasResourceAction,
  // Exported so the role matrix — the fallback every user without a custom IAM
  // group is judged by — can be unit-tested without a database.
  checkRoleFallback,
  checkAllPermissions,
  checkAnyPermission,
  getConstraintScope,
  listPermissionGroups,
  getPermissionGroup,
  createPermissionGroup,
  updatePermissionGroup,
  deletePermissionGroup,
  addPermissionEntry,
  updatePermissionEntry,
  deletePermissionEntry,
  deletePermissionEntriesForAction,
  setUserPermissionGroup,
  setUserCustomConstraints,
  getUserPermissions,
  getIamSchema,
  RESOURCES,
  ACTIONS,
  ACTIONS_BY_RESOURCE,
  CONSTRAINT_TYPES,
  SYSTEM_GROUPS,
  isOwner,
};
