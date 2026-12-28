/**
 * Authentication & authorization middleware — backend-agnostic.
 *
 * `authenticate` extracts `Bearer <TOKEN>` from the Authorization header and
 * delegates verification to the active provider:
 *   - postgres mode: locally-issued JWT (jsonwebtoken) + live role lookup
 *
 * On success `req.user = { uid, email, role, permissionGroupId, customConstraints }`.
 * `requireRole(...roles)` gates a route to specific roles.
 *
 * `requirePermission(resource, action)` gates a route to a specific resource+action
 * using the IAM permission system. This is the PREFERRED middleware for new routes.
 * `requireRole()` is kept for backward compatibility and simple cases.
 */
const { authProvider } = require('../providers');
const { HttpError } = require('../utils/httpError');
const { isOutage } = require('../utils/outage');
const config = require('../config');
const { needsMfaEnrollment, isMfaEnrollmentAllowedPath } = require('../utils/mfaPolicy');
const { needsPasswordChange, isPasswordChangeAllowedPath } = require('../utils/passwordPolicy');

// Per-user fair-use limit for interactive (JWT) sessions. Keyed on the account,
// not the IP, so a whole office behind one NAT IP each gets its own budget
// instead of sharing one bucket. API keys are exempt — they are machine
// integrations that may legitimately burst, and are covered by the per-IP guard.
const userHits = new Map();
function enforceUserRate(uid, res) {
  if (!uid) return;
  const now = Date.now();
  let e = userHits.get(uid);
  if (!e || now > e.resetAt) { e = { count: 0, resetAt: now + config.security.userRateWindowMs }; userHits.set(uid, e); }
  if (userHits.size > 20000) {
    for (const [k, v] of userHits) { if (now > v.resetAt) userHits.delete(k); }
  }
  if (++e.count > config.security.userRateLimit) {
    res.setHeader('Retry-After', Math.max(1, Math.ceil((e.resetAt - now) / 1000)));
    throw HttpError.tooMany('Too many requests — slow down');
  }
}
// Allowlist of the endpoints a Portal (self-service employee) account may reach:
// its own zimmet plus the self-service auth actions. Everything else is 403.
const { isPortalAllowedPath } = require('../utils/portalPolicy');
const { isHrAllowedPath } = require('../utils/hrPolicy');

/**
 * Gates every authenticated caller must clear, whatever proved their identity
 * (session JWT or service API key). Kept in one place so a new gate can never
 * be wired into the JWT path alone and be silently skipped by API keys.
 */
function applyPostAuthGates(req) {
  // SSO sessions are authenticated by the identity provider, so the app's own
  // temp-password and MFA-enrolment nags don't apply. The must_change_password
  // flag stays in the DB, so a future PASSWORD login still enforces it.
  if (!req.user.sso) {
    // Forced password change first — matches the UI (temp password → new password
    // → Owner MFA enrol). Otherwise --clear-mfa recovery blocks /api/auth/password
    // behind MFA_ENROLLMENT_REQUIRED and the user cannot finish either step.
    //
    // Skipped for a session the DIRECTORY proved: the app does not own that
    // password, so "set a new password" would change something that has no
    // bearing on how the person signs in — a dead end rather than a safeguard.
    // MFA enrolment below is NOT skipped: a directory password is one factor,
    // and an Owner still has to enrol.
    if (!req.user.directory && needsPasswordChange(req.user) && !isPasswordChangeAllowedPath(req.originalUrl)) {
      throw HttpError.forbidden(
        'You must set a new password before continuing',
        { code: 'PASSWORD_CHANGE_REQUIRED' }
      );
    }

    // Owners without MFA may only hit enrollment / logout / verify-token / password.
    // Service actors are exempt inside needsMfaEnrollment().
    if (needsMfaEnrollment(req.user) && !isMfaEnrollmentAllowedPath(req.originalUrl)) {
      throw HttpError.forbidden(
        'Owners must enable MFA before using the app',
        { code: 'MFA_ENROLLMENT_REQUIRED' }
      );
    }
  }

  // Portal = untrusted self-service employee login. Confine it to its OWN
  // zimmet (/api/me/*) and self-service auth endpoints so it can never reach
  // an authenticate-only route that assumed every caller was staff.
  if (req.user.role === 'Portal' && !isPortalAllowedPath(req.originalUrl)) {
    throw HttpError.forbidden(
      'Portal accounts can only access their own zimmet',
      { code: 'PORTAL_CONFINED' }
    );
  }

  // HR = confined to request APIs + self zimmet + filtered dashboard — UNLESS an
  // admin has deliberately placed the account in a permission group. A group is
  // an explicit "govern this user by these permissions" choice (like Admin /
  // Helpdesk / Viewer): the path confinement then lifts and every route's own
  // requirePermission gate decides. The HR baseline (hr_request / dashboard)
  // stays granted on top of the group, so the HR screens never disappear.
  if (req.user.role === 'HR' && !req.user.permissionGroupId && !isHrAllowedPath(req.originalUrl)) {
    throw HttpError.forbidden(
      'HR accounts can only access onboarding/offboarding requests and their own zimmet',
      { code: 'HR_CONFINED' }
    );
  }
}

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const [scheme, token] = header.split(' ');
    const apiKeyHeader = req.headers['x-api-key'];
    const rawApiKey = apiKeyHeader
      || (scheme === 'Bearer' && token && token.startsWith('itacm_') ? token : null);

    if (rawApiKey) {
      const apiKeyService = require('../providers/postgres/apiKeyService');
      const user = await apiKeyService.verifyRawKey(String(rawApiKey));
      if (!user) throw HttpError.unauthorized('Invalid API key');
      req.user = user;
      applyPostAuthGates(req);
      return next();
    }

    if (scheme !== 'Bearer' || !token) {
      throw HttpError.unauthorized('Missing Authorization: Bearer <TOKEN> header');
    }

    // verifyToken already returns the IAM fields (permissionGroupId,
    // customConstraints) from the users row it has to read anyway.
    req.user = await authProvider.verifyToken(token);

    enforceUserRate(req.user && req.user.uid, res);
    applyPostAuthGates(req);

    next();
  } catch (err) {
    // A 401 signs the person out; a database that is away for a moment must not.
    next(err instanceof HttpError || isOutage(err) ? err : HttpError.unauthorized('Invalid token'));
  }
}


function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return next(HttpError.unauthorized());
    if (!allowedRoles.includes(req.user.role)) {
      return next(HttpError.forbidden(`Requires role: ${allowedRoles.join(' or ')}`));
    }
    next();
  };
}

/**
 * IAM Granüler İzin Middleware'i.
 *
 * Kullanım: requirePermission('asset', 'create')
 *          requirePermission('license', 'read', { department: req.query.department })
 *
 * @param {string} resource - 'asset', 'license', 'employee', 'contract' vb.
 * @param {string} action - 'read', 'create', 'update', 'delete', 'assign' vb.
 * @param {Function|Object} [getContext] - İsteğe bağlı: context nesnesi veya req'den context çıkaran fonksiyon
 */
function requirePermission(resource, action, getContext) {
  return async (req, res, next) => {
    try {
      if (!req.user) return next(HttpError.unauthorized());

      let context = {};
      if (typeof getContext === 'function') {
        context = await getContext(req);
      } else if (getContext && typeof getContext === 'object') {
        context = getContext;
      }

      const { permissionService } = require('../services');
      const allowed = await permissionService.checkPermission(req.user, resource, action, context);

      if (!allowed) {
        return next(HttpError.forbidden(
          `Access denied: insufficient permissions for ${resource}:${action}`
        ));
      }
      next();
    } catch (err) {
      next(err instanceof HttpError || isOutage(err) ? err : HttpError.forbidden('Permission check failed'));
    }
  };
}

/**
 * Gate a LIST route on "may reach this resource at all", ignoring list
 * constraints (department/location/category). The handler must then filter rows
 * by scope (getConstraintScope). Using requirePermission here would evaluate the
 * constraint against an empty context and fail closed, locking scoped users out
 * of the whole list. Detail/write routes must keep requirePermission with a real
 * context — this is only safe when the handler enforces the row scope itself.
 */
function requireCapability(resource, action) {
  return async (req, res, next) => {
    try {
      if (!req.user) return next(HttpError.unauthorized());
      const { permissionService } = require('../services');
      const ok = await permissionService.hasResourceAction(req.user, resource, action);
      if (!ok) {
        return next(HttpError.forbidden(
          `Access denied: insufficient permissions for ${resource}:${action}`
        ));
      }
      next();
    } catch (err) {
      next(err instanceof HttpError || isOutage(err) ? err : HttpError.forbidden('Permission check failed'));
    }
  };
}

/**
 * En az bir (resource, action) çifti yeterli.
 * Kullanım: requireAnyPermission([['asset','unassign'],['asset','update']], getContext)
 */
function requireAnyPermission(checks, getContext) {
  return async (req, res, next) => {
    try {
      if (!req.user) return next(HttpError.unauthorized());
      let context = {};
      if (typeof getContext === 'function') context = await getContext(req);
      else if (getContext && typeof getContext === 'object') context = getContext;

      const { permissionService } = require('../services');
      const ok = await permissionService.checkAnyPermission(
        req.user,
        (checks || []).map(([resource, action]) => ({ resource, action, context }))
      );
      if (!ok) {
        const label = (checks || []).map(([r, a]) => `${r}:${a}`).join(' | ');
        return next(HttpError.forbidden(`Access denied: need one of ${label}`));
      }
      next();
    } catch (err) {
      next(err instanceof HttpError || isOutage(err) ? err : HttpError.forbidden('Permission check failed'));
    }
  };
}

/**
 * Gate API-key callers by scopes. Session JWTs (no scopes / human users) always pass —
 * role checks still apply. Scopes of `*` grant everything.
 */
function requireScope(...needed) {
  return (req, res, next) => {
    if (!req.user) return next(HttpError.unauthorized());
    const scopes = req.user.scopes;
    if (!scopes || !Array.isArray(scopes) || scopes.includes('*')) return next();
    if (needed.some((s) => scopes.includes(s))) return next();
    return next(HttpError.forbidden(`API key missing scope: ${needed.join(' or ')}`));
  };
}

/**
 * All listed (resource, action) pairs required (AND).
 * Kullanım: requireAllPermissions([['document','create'],['employee','view_handover']], getContext)
 */
function requireAllPermissions(checks, getContext) {
  return async (req, res, next) => {
    try {
      if (!req.user) return next(HttpError.unauthorized());
      let context = {};
      if (typeof getContext === 'function') context = await getContext(req);
      else if (getContext && typeof getContext === 'object') context = getContext;

      const { permissionService } = require('../services');
      const ok = await permissionService.checkAllPermissions(
        req.user,
        (checks || []).map(([resource, action]) => ({ resource, action, context }))
      );
      if (!ok) {
        const label = (checks || []).map(([r, a]) => `${r}:${a}`).join(' + ');
        return next(HttpError.forbidden(`Access denied: need all of ${label}`));
      }
      next();
    } catch (err) {
      next(err instanceof HttpError || isOutage(err) ? err : HttpError.forbidden('Permission check failed'));
    }
  };
}

module.exports = {
  authenticate,
  requireRole,
  requirePermission,
  requireCapability,
  requireAnyPermission,
  requireAllPermissions,
  requireScope,
};
