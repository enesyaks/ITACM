/**
 * Local auth provider (postgres mode) — Email/Password + optional TOTP MFA.
 *
 * Login with MFA returns a short-lived mfaToken; POST /auth/mfa/verify
 * exchanges it for a session JWT (jti-tracked for logout revoke).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const { query, withTransaction } = require('./pool');
const { isUuid } = require('./rowMapper');
const config = require('../../config');
const { HttpError } = require('../../utils/httpError');
const { ROLES, buildPermissions } = require('../../utils/permissions');
const { roleRequiresMfa } = require('../../utils/mfaPolicy');

authenticator.options = { window: 1 };
const { sealMfaSecret, openMfaSecret } = require('../../utils/secretCrypto');

const mfaUnreadable = (stored) => !!stored && !openMfaSecret(stored);
/** Check a 6-digit code against the stored key. A key sealed with another JWT_SECRET matches nothing. */
function totpMatches(code, stored) {
  const secret = openMfaSecret(stored);
  return !!(code && secret) && authenticator.verify({ token: String(code).replace(/\s/g, ''), secret });
}
/** The refusal for a wrong code, or for a right one that this server can no longer check. */
function mfaRefused(stored, message = 'Invalid authentication code') {
  if (!mfaUnreadable(stored)) return HttpError.unauthorized(message, { code: 'mfa_code_invalid' });
  return HttpError.unauthorized('Authenticator codes cannot be checked because JWT_SECRET on this server has changed — '
    + 'use a backup code, then set up two-step verification again', { code: 'mfa_unreadable' });
}

function assertValidRole(role) {
  if (!ROLES.includes(role)) {
    throw HttpError.badRequest(`Invalid role "${role}". Must be one of: ${ROLES.join(', ')}`);
  }
}

function assertPasswordPolicy(password) {
  if (!password || password.length < 8) {
    throw HttpError.badRequest('Password must be at least 8 characters', { code: 'password_short', min: 8 });
  }
}

const DUMMY_HASH = bcrypt.hashSync('itacm-timing-equalizer', 12);

function parseExpiryToDate(expiresIn) {
  const m = String(expiresIn || '12h').match(/^(\d+)([smhd])$/i);
  if (!m) return new Date(Date.now() + 12 * 3600 * 1000);
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult = unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return new Date(Date.now() + n * mult);
}

function sessionExpiresIn(rememberMe) {
  if (rememberMe) return config.jwtRememberExpiresIn || '30d';
  return config.jwtExpiresIn || '12h';
}

async function issueSession(user, meta = {}, { rememberMe = false, sso = false, directory = false, passwordSnapshot = null } = {}) {
  const jti = crypto.randomUUID();
  const expiresIn = sessionExpiresIn(rememberMe);
  const {rows:[policy]}=await query(`UPDATE users SET last_login_at=clock_timestamp() WHERE id=$1 AND status='Active'
    AND ($2::text IS NULL OR (password_hash=$2 AND mfa_enabled IS NOT DISTINCT FROM $3 AND email=$4))
    AND (admin_lock_until IS NULL OR admin_lock_until<=now()) RETURNING (extract(epoch FROM last_login_at)*1000000)::bigint AS issued_us,
    EXISTS(SELECT 1 FROM permission_groups g WHERE g.id=users.permission_group_id AND g.require_mfa) AS mandatory`,[user.id,passwordSnapshot,user.mfa_enabled,user.email]);
  if (!policy) throw HttpError.forbidden('Account changed or locked. Sign in again.');
  const token = jwt.sign(
    // `sso: true` marks an IdP-authenticated session (signed → not forgeable), so
    // the post-auth gates can skip the app's own password/MFA-setup nags.
    // `dir: true` marks one proved by the directory: the app does not own that
    // password, so asking the person to "set a new password" is asking them to
    // change something that has no effect on how they sign in. MFA enrolment is
    // NOT skipped for these — a directory password is still one factor.
    { sub: user.id, email: user.email, role: user.role, jti, issuedUs:policy.issued_us,
      ...(sso ? { sso: true } : {}), ...(directory ? { dir: true } : {}) },
    config.jwtSecret,
    { expiresIn, issuer: 'itacm', algorithm: 'HS256' }
  );

  await require('./centerActions').newDevice(user,meta).catch(()=>console.warn('[security] device check failed'));
  await query(
    'INSERT INTO login_logs (user_id, email, ip, user_agent,session_jti,expires_at) VALUES ($1, $2, $3, $4,$5,to_timestamp($6))',
    [user.id, user.email, meta.ip || null, meta.userAgent || null,jti,jwt.decode(token).exp]
  );

  return {
    token,
    expiresIn,
    rememberMe: !!rememberMe,
    user: {
      uid: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      mfaEnabled: !!user.mfa_enabled,
      mustChangePassword: !!user.must_change_password,
      // Directory accounts have no local password to change; the profile screen
      // hides the form. The server refuses regardless (assertPasswordIsOurs).
      directoryManaged: !!(user.ldap_guid || user.entra_managed),
    },
    ...(!sso && (policy.mandatory||roleRequiresMfa(user.role)) && !user.mfa_enabled
      ? { mfaEnrollmentRequired: true }
      : {}),
    ...(user.must_change_password ? { mustChangePassword: true } : {}),
  };
}

function issueMfaChallenge(user, { rememberMe = false, directory = false } = {}) {
  const jti = crypto.randomUUID();
  const mfaToken = jwt.sign(
    {
      sub: user.id,
      purpose: 'mfa',
      email: user.email,
      jti,
      ...(rememberMe ? { rm: true } : {}),
      // Carried across the MFA step so the finished session still knows the
      // password came from the directory.
      ...(directory ? { dir: true } : {}),
    },
    config.jwtSecret,
    { expiresIn: '5m', issuer: 'itacm', algorithm: 'HS256' }
  );
  return {
    mfaRequired: true,
    mfaToken,
    expiresIn: '5m',
    rememberMe: !!rememberMe,
    user: { email: user.email, username: user.username },
  };
}

async function denylistJti(jti, expiresAt) {
  if (!jti || !expiresAt) return;
  await query(
    `INSERT INTO jwt_denylist (jti, expires_at) VALUES ($1, $2)
     ON CONFLICT (jti) DO NOTHING`,
    [jti, expiresAt]
  );
}

async function assertJtiNotDenied(jti) {
  if (!jti) return;
  const { rows: denied } = await query(
    'SELECT 1 FROM jwt_denylist WHERE jti = $1 AND expires_at > now()',
    [jti]
  );
  if (denied[0]) throw HttpError.unauthorized('Session revoked — sign in again');
}

async function verifyMfaChallengeToken(mfaToken) {
  let payload;
  try {
    payload = jwt.verify(mfaToken, config.jwtSecret, { issuer: 'itacm', algorithms: ['HS256'] });
  } catch {
    throw HttpError.unauthorized('MFA challenge expired — sign in again', { code: 'mfa_expired' });
  }
  if (payload.purpose !== 'mfa' || !payload.sub) {
    throw HttpError.unauthorized('Invalid MFA challenge', { code: 'mfa_expired' });
  }
  await assertJtiNotDenied(payload.jti);
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [payload.sub]);
  if (!rows[0]) throw HttpError.unauthorized('Account no longer exists');
  if (rows[0].status === 'Disabled') throw HttpError.forbidden('This account has been disabled', { code: 'account_disabled' });
  await assertPortalEmployeeActive(rows[0]);
  return {
    user: rows[0],
    jti: payload.jti || null,
    tokenExp: payload.exp ? new Date(payload.exp * 1000) : new Date(Date.now() + 5 * 60 * 1000),
    rememberMe: !!payload.rm,
    directory: !!payload.dir,
  };
}

/**
 * Portal logins are tied to an Active employee record (by email).
 * Inactive / missing employees must never sign in — even if a users row remains.
 */
async function assertPortalEmployeeActive(user) {
  if (!user || user.role !== 'Portal') return;
  const email = String(user.email || '').trim().toLowerCase();
  if (!email) {
    throw HttpError.forbidden('Portal access is no longer available — contact IT');
  }
  const { rows } = await query(
    `SELECT status FROM employees WHERE lower(email) = $1`,
    [email]
  );
  // Case-variant duplicates (possible on databases predating migration 037)
  // make "which employee is this?" ambiguous — an Inactive person could sign in
  // on the strength of a twin row. Fail closed rather than pick one.
  if (rows.length !== 1 || rows[0].status !== 'Active') {
    throw HttpError.forbidden('Portal access is no longer available — contact IT');
  }
}

/* ---- Per-account brute-force lockout (persisted on the user row) ----
 * Keyed on the account, not the IP, so a whole office behind one NAT IP never
 * locks colleagues out and the lock survives a restart. The coarse per-IP login
 * backstop in auth.routes.js still covers spraying across unknown emails. */

/** Throw 429 when the account is currently locked. No-op for unknown accounts. */
function assertNotLocked(user) {
  if (!user || !user.locked_until) return;
  const until = new Date(user.locked_until).getTime();
  if (until > Date.now()) {
    const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
    throw HttpError.tooMany(`Too many failed attempts — account locked. Try again in ${mins} min.`);
  }
}

/** Record a failed attempt; lock the account once the fail count hits the limit. */
/** Days a refused sign-in stays queryable before the scheduler drops it. */
const LOGIN_FAILURE_RETENTION_DAYS = 7;

/**
 * Persist a refused sign-in.
 *
 * Called for attempts on accounts that do not exist too — those are the ones
 * worth seeing, since a run of them against invented addresses is what account
 * enumeration looks like. recordLoginFailure() below can only bump counters on
 * a row it found, so it cannot serve this on its own.
 *
 * Never throws: a sign-in must fail with its real reason, not with a logging
 * error on top.
 */
async function logLoginFailure({ email, reason, method = 'password', ip = null, userAgent = null }) {
  try {
    await query(
      `INSERT INTO login_failures (email, reason, method, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5)`,
      [email ? String(email).toLowerCase().slice(0, 320) : null,
        String(reason || 'unknown').slice(0, 60), String(method || 'password').slice(0, 20),
        ip || null, userAgent ? String(userAgent).slice(0, 500) : null]
    );
  } catch { /* never let bookkeeping change the outcome */ }
}

/** Drop refusals past the retention window. Returns how many rows went. */
async function purgeLoginFailures(days = LOGIN_FAILURE_RETENTION_DAYS) {
  const { rowCount } = await query(
    "DELETE FROM login_failures WHERE created_at < now() - make_interval(days => $1)",
    [Math.max(1, Number(days) || LOGIN_FAILURE_RETENTION_DAYS)]
  );
  return rowCount || 0;
}

/** Newest-first, for the admin screen. */
async function listLoginFailures({ limit = 200, email = null } = {}) {
  const lim = Math.min(500, Math.max(1, Number(limit) || 200));
  const args = [lim];
  let where = '';
  if (email) { where = 'WHERE lower(email) = $2'; args.push(String(email).toLowerCase()); }
  const { rows } = await query(
    `SELECT id, email, reason, method, ip, user_agent AS "userAgent", created_at AS "createdAt"
       FROM login_failures ${where} ORDER BY created_at DESC LIMIT $1`,
    args
  );
  return rows;
}

async function recordLoginFailure(user, meta = {}) {
  if (!user) return; // unknown email → nothing to persist; per-IP backstop covers it
  const limit = config.security.loginFailLimit;
  const { rows } = await query(
    `UPDATE users
        SET failed_login_count = failed_login_count + 1,
            last_failed_at = now(),
            locked_until = CASE WHEN failed_login_count + 1 >= $2
                                THEN now() + make_interval(secs => $3)
                                ELSE locked_until END
      WHERE id = $1
      RETURNING failed_login_count, locked_until`,
    [user.id, limit, config.security.loginLockMs / 1000]
  );
  const row = rows[0];
  if (row && row.locked_until && new Date(row.locked_until).getTime() > Date.now()
      && Number(row.failed_login_count) >= limit) {
    auditLockout(user, Number(row.failed_login_count), meta);
  }
}

/** Reset the fail counter + lock after a correct password. */
async function clearLoginFailure(userId) {
  await query(
    `UPDATE users SET failed_login_count = 0, locked_until = NULL
      WHERE id = $1 AND (failed_login_count <> 0 OR locked_until IS NOT NULL)`,
    [userId]
  );
}

/** Fire-and-forget audit alarm when an account crosses into a locked state. */
function auditLockout(user, count, meta) {
  try {
    require('./auditService').logEvent({
      action: 'auth.login.locked',
      source: 'auth',
      summary: `Account locked after ${count} failed login attempts: ${user.email}`,
      entityType: 'user',
      entityId: user.id,
      entityLabel: user.email,
      ip: (meta && meta.ip) || null,
      userAgent: (meta && meta.userAgent) || null,
      meta: { failedCount: count },
    }).catch(() => {});
  } catch { /* never block login on audit */ }
}

/**
 * Verify a password against the configured directory for an existing user.
 *
 * Returns false (never throws) for a wrong password, an unreachable server or a
 * missing configuration — a directory outage must look like a failed password,
 * not a 500 that leaks the integration's state to an anonymous caller.
 *
 * On the first successful directory sign-in the account is linked by its
 * immutable object id, so later renames in AD keep resolving to this user.
 */
async function verifyAgainstDirectory(user, password) {
  try {
    const ldapService = require('./ldapService');
    if(user.entra_managed)return false;
    const person = await ldapService.authenticate(user.email, password);
    if (!person) return false;
    // The filter could, if mis-written, match a different person than the one
    // whose row we are about to sign in. Bind proves the password belongs to
    // `person`; this proves `person` is the account being signed into.
    if (String(person.email || '').toLowerCase() !== String(user.email || '').toLowerCase()) return false;
    if (person.guid && !user.ldap_guid) {
      await query('UPDATE users SET ldap_guid = $2, ldap_dn = $3 WHERE id = $1 AND ldap_guid IS NULL',
        [user.id, person.guid, person.dn]).catch(() => {});
    }
    // Clear a leftover "must change password" from before this account was
    // directory-backed. Whatever password they set would be ignored — the
    // directory decides — so the prompt is a dead end, not a safeguard.
    if (user.must_change_password) {
      await query('UPDATE users SET must_change_password = false WHERE id = $1', [user.id]).catch(() => {});
      user.must_change_password = false;
    }
    return true;
  } catch (err) {
    console.warn('[auth] directory sign-in unavailable:', err && err.message);
    return false;
  }
}

async function login({ email, password, rememberMe }, meta = {}) {
  if (!email || !password) throw HttpError.badRequest('email and password are required');

  const { rows } = await query('SELECT users.*, EXISTS(SELECT FROM entra_people WHERE user_id=users.id AND managed_user) AS entra_managed FROM users WHERE email = $1', [email.toLowerCase()]);
  const user = rows[0];
  try {
    assertNotLocked(user);
  } catch (err) {
    // A locked account being hit repeatedly is the clearest signal this table
    // exists to show, so it is recorded before the refusal propagates.
    await logLoginFailure({
      email, reason: 'locked', method: 'password', ip: meta.ip, userAgent: meta.userAgent,
    });
    throw err;
  }
  const match = await require('../../utils/loginCompare')(password, user ? user.password_hash : DUMMY_HASH);
  let valid = user && match && !user.entra_managed;
  let viaDirectory = false;
  // Directory (AD/LDAP) fallback. Invite-only, like SSO: the directory can
  // verify the password of an account that ALREADY exists here, but a
  // successful bind never creates one. Accounts arrive via a sync run or an
  // admin. A directory-provisioned user has an unguessable random local hash,
  // so this is the only way in for them.
  if (!valid && user && user.status !== 'Disabled') {
    valid = await verifyAgainstDirectory(user, password);
    viaDirectory = valid;
  }
  if (!valid) {
    await recordLoginFailure(user, meta);
    // Logged separately from the counter above, which needs a row to bump and
    // so stays silent for an address that does not exist here.
    await logLoginFailure({
      email, reason: user ? 'bad_password' : 'unknown_email',
      method: 'password', ip: meta.ip, userAgent: meta.userAgent,
    });
    throw HttpError.unauthorized('Invalid email or password', { code: 'login_invalid' });
  }
  if (user.status === 'Disabled') throw HttpError.forbidden('This account has been disabled — contact your Owner', { code: 'account_disabled' });
  await assertPortalEmployeeActive(user);
  await clearLoginFailure(user.id);

  // "Require SSO for staff": once configured, only an Owner may still sign in
  // with a password (break-glass). Everyone else must use the SSO button.
  if (user.role !== 'Owner') {
    const ssoCfg = await require('./ssoService').getSsoConfig();
    if (ssoCfg.ready && ssoCfg.requireSso) {
      throw HttpError.forbidden('Your organization requires SSO sign-in — use the SSO button', { code: 'sso_required' });
    }
  }

  const remember = !!rememberMe;
  if (user.mfa_enabled && user.mfa_secret) {
    return issueMfaChallenge(user, { rememberMe: remember, directory: viaDirectory });
  }
  return issueSession(user, meta, { rememberMe: remember, directory: viaDirectory, passwordSnapshot: user.password_hash });
}

/** Admin: remove an SSO link so the user must re-link or use a password. */
async function unlinkOidc(userId) {
  if (!isUuid(userId)) throw HttpError.badRequest('Invalid user id');
  const { rows } = await query(
    'UPDATE users SET oidc_iss = NULL, oidc_sub = NULL WHERE id = $1 RETURNING id, email',
    [userId]
  );
  if (!rows[0]) throw HttpError.notFound('User not found');
  return { unlinked: true, email: rows[0].email };
}

/**
 * Redeem a SINGLE-USE SSO handoff ticket and return the wrapped session token.
 * The callback mints a 60s signed ticket carrying the session; this denylists
 * its jti on first redemption so a replay within the TTL is rejected.
 */
async function consumeSsoTicket(ticket) {
  let payload;
  try {
    payload = jwt.verify(String(ticket || ''), config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw HttpError.unauthorized('Invalid or expired SSO ticket');
  }
  if (payload.purpose !== 'sso_handoff' || !payload.token || !payload.jti) {
    throw HttpError.unauthorized('Invalid SSO ticket');
  }
  await assertJtiNotDenied(payload.jti); // already redeemed → reject the replay
  const exp = payload.exp ? new Date(payload.exp * 1000) : new Date(Date.now() + 60 * 1000);
  await denylistJti(payload.jti, exp);   // one-time: mark this ticket spent
  return payload.token;
}

/**
 * SSO sign-in (OpenID Connect). INVITE-ONLY: never creates accounts. It links a
 * verified external identity to an EXISTING local user on first sign-in (matched
 * by verified email), then matches by the stable (iss, sub) pair afterwards.
 * `claims` are already signature/nonce/aud-validated by openid-client.
 */
async function loginWithOidc(claims, cfg = {}, meta = {}) {
  const iss = String((claims && claims.iss) || '').trim();
  const sub = String((claims && claims.sub) || '').trim();
  const email = String((claims && claims.email) || '').trim().toLowerCase();
  if (!iss || !sub) throw HttpError.unauthorized('SSO token is missing a subject');
  if (cfg.entra) {
    const denied=()=>HttpError.forbidden('Microsoft account not linked',{code:'sso_no_account'});
    if(iss!==cfg.issuer||claims.tid!==cfg.tenant||!require('../../utils/entraGraph').guid(claims.oid))throw denied();
    const {rows:[linked]}=await query(`SELECT u.* FROM entra_people p JOIN users u ON u.id=p.user_id
      JOIN employees e ON e.id=p.employee_id WHERE p.tenant=$1 AND p.oid=$2 AND NOT p.ignored AND coalesce(p.profile->>'excluded','false')!='true'
      AND p.profile->>'accountEnabled'='true' AND p.profile->>'userType'='Member'
      AND u.status='Active' AND e.status='Active' AND u.role<>'Owner' AND lower(u.email)=lower(e.email)
      AND lower(u.email)=lower(coalesce(nullif(p.profile->>'mail',''),p.profile->>'userPrincipalName'))`,[cfg.tenant,claims.oid]);
    if(!linked)throw denied();
    await clearLoginFailure(linked.id);
    auditSsoLogin(linked,iss,meta);
    linked.entra_managed=true;
    return issueSession(linked,meta,{rememberMe:true,sso:true});
  }
  // An unverified email must never be trusted for account matching — that is the
  // classic SSO account-takeover vector.
  if (!email || claims.email_verified !== true) {
    throw HttpError.forbidden('Your SSO email is not verified — cannot sign in', { code: 'sso_email_unverified' });
  }
  const domains = (cfg && cfg.allowedDomains) || [];
  if (domains.length && !domains.includes(email.split('@')[1] || '')) {
    throw HttpError.forbidden('Your email domain is not permitted to sign in here', { code: 'sso_domain' });
  }

  // 1) Already linked → match by the stable (iss, sub), independent of email.
  let { rows } = await query('SELECT * FROM users WHERE oidc_iss = $1 AND oidc_sub = $2', [iss, sub]);
  let user = rows[0];

  // 2) First SSO sign-in → bind to an existing account with this verified email.
  if (!user) {
    ({ rows } = await query('SELECT * FROM users WHERE lower(email) = $1', [email]));
    user = rows[0];
    if (!user) {
      throw HttpError.forbidden(
        'No ITACM account exists for this email — ask your administrator to add you first',
        { code: 'sso_no_account' }
      );
    }
    if ((await query('SELECT 1 FROM entra_people WHERE user_id=$1 AND managed_user',[user.id])).rowCount)
      throw HttpError.forbidden('Use Microsoft sign-in',{code:'sso_conflict'});
    if (user.oidc_sub && (user.oidc_sub !== sub || user.oidc_iss !== iss)) {
      throw HttpError.forbidden('This account is already linked to a different SSO identity', { code: 'sso_conflict' });
    }
    await query('UPDATE users SET oidc_iss = $2, oidc_sub = $3 WHERE id = $1', [user.id, iss, sub]);
  }

  if (user.status === 'Disabled') throw HttpError.forbidden('This account has been disabled — contact your Owner', { code: 'account_disabled' });
  await assertPortalEmployeeActive(user);
  await clearLoginFailure(user.id);
  auditSsoLogin(user, iss, meta);
  return issueSession(user, meta, { rememberMe: true, sso: true });
}

/** Fire-and-forget audit record of a successful SSO sign-in. */
function auditSsoLogin(user, iss, meta) {
  try {
    require('./auditService').logEvent({
      action: 'auth.sso_login',
      source: 'auth',
      summary: `${user.email} signed in via SSO`,
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.username || null,
      entityType: 'user',
      entityId: user.id,
      entityLabel: user.email,
      ip: (meta && meta.ip) || null,
      userAgent: (meta && meta.userAgent) || null,
      meta: { via: 'sso', issuer: iss },
    }).catch(() => {});
  } catch { /* never block login on audit */ }
}

async function verifyMfaLogin({ mfaToken, code, backupCode, rememberMe }, meta = {}) {
  const { user, jti, tokenExp, rememberMe: challengeRemember, directory } = await verifyMfaChallengeToken(mfaToken);
  if (!user.mfa_enabled || !user.mfa_secret) {
    throw HttpError.badRequest('MFA is not enabled for this account');
  }

  const remember = !!(challengeRemember || rememberMe);

  const consumeChallenge = async () => {
    // One-time MFA challenge — prevent replay within the 5m TTL / TOTP window.
    await denylistJti(jti, tokenExp);
  };

  if (totpMatches(code, user.mfa_secret)) {
    await consumeChallenge();
    return issueSession(user, meta, { rememberMe: remember, directory });
  }

  if (backupCode) {
    const hashes = user.mfa_backup_hashes || [];
    for (let i = 0; i < hashes.length; i++) {
      if (await bcrypt.compare(String(backupCode).trim(), hashes[i])) {
        const next = hashes.slice(0, i).concat(hashes.slice(i + 1));
        await query('UPDATE users SET mfa_backup_hashes = $2 WHERE id = $1', [user.id, next]);
        await consumeChallenge();
        const session = await issueSession(user, meta, { rememberMe: remember, directory });
        return mfaUnreadable(user.mfa_secret) ? { ...session, mfaUnreadable: true } : session;
      }
    }
  }

  await logLoginFailure({ email:user.email, reason:'bad_mfa', method:'mfa', ip:meta.ip, userAgent:meta.userAgent });
  throw backupCode ? HttpError.unauthorized('Invalid authentication code', { code: 'mfa_code_invalid' }) : mfaRefused(user.mfa_secret);
}

async function verifyToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { issuer: 'itacm', algorithms: ['HS256'] });
  } catch (err) {
    throw err.name === 'TokenExpiredError'
      ? HttpError.unauthorized('Token expired — sign in again')
      : HttpError.unauthorized('Invalid token');
  }
  if (payload.purpose === 'mfa') {
    throw HttpError.unauthorized('Complete MFA before accessing the app');
  }
  // Check revocation, account state and the unique active employee in one
  // statement snapshot. No cached decisions across requests.

  // permission_group_id / custom_constraints come along for the ride: the auth
  // middleware needs them on every request and used to re-SELECT the same row
  // straight after this one, doubling the per-request user lookup.
  const { rows } = await query({ name: 'itacm-session-state', text: `SELECT id, email, role, username, status, mfa_enabled, must_change_password, sessions_revoked_at,
            admin_lock_until>now() AS suspended,(extract(epoch FROM sessions_revoked_at)*1000000)::bigint AS revoked_us,
            EXISTS(SELECT 1 FROM permission_groups g WHERE g.id=users.permission_group_id AND g.require_mfa) AS mandatory,
            EXISTS (SELECT FROM jwt_denylist WHERE jti=$2 AND expires_at>now()) AS denied,
            CASE WHEN role='Portal' THEN (
              SELECT count(*)=1 AND bool_and(e.status='Active') FROM employees e
              WHERE lower(e.email)=lower(btrim(users.email))
            ) END AS portal_active,
            permission_group_id AS "permissionGroupId", custom_constraints AS "customConstraints"
       FROM users WHERE id = $1`, values: [payload.sub, payload.jti || null] });
  if (rows[0]?.denied) throw HttpError.unauthorized('Session revoked — sign in again');
  if (!rows[0]) throw HttpError.unauthorized('Account no longer exists');
  if(rows[0].suspended)throw HttpError.unauthorized('Account temporarily locked');
  if (rows[0].status === 'Disabled') throw HttpError.unauthorized('This account has been disabled', { code: 'account_disabled' });
  if (rows[0].role === 'Portal' && (!rows[0].email?.trim() || !rows[0].portal_active)) {
    throw HttpError.forbidden('Portal access is no longer available — contact IT');
  }

  // Password change (and similar) bumps sessions_revoked_at — invalidate older JWTs.
  const revokedAt = rows[0].sessions_revoked_at;
  if (revokedAt && payload.iat != null) {
    const revokedSec = Math.floor(new Date(revokedAt).getTime() / 1000);
    if (payload.issuedUs ? BigInt(payload.issuedUs)<=BigInt(rows[0].revoked_us) : payload.iat <= revokedSec) {
      throw HttpError.unauthorized('Session revoked — sign in again');
    }
  }

  return {
    uid: rows[0].id,
    email: rows[0].email,
    role: rows[0].role,
    username: rows[0].username,
    groupMfa: !!rows[0].mandatory,
    mfaEnabled: !!rows[0].mfa_enabled,
    mustChangePassword: !!rows[0].must_change_password,
    permissionGroupId: rows[0].permissionGroupId || null,
    customConstraints: rows[0].customConstraints || null,
    jti: payload.jti || null,
    tokenExp: payload.exp ? new Date(payload.exp * 1000) : parseExpiryToDate(config.jwtExpiresIn),
    sso: !!payload.sso,
    directory: !!payload.dir,
  };
}

async function logout(user) {
  if (user && user.jti && user.tokenExp) {
    await denylistJti(user.jti, user.tokenExp);
  }
  // Opportunistic cleanup of expired entries
  await query('DELETE FROM jwt_denylist WHERE expires_at < now() - interval \'1 day\'').catch(() => {});
  return { revoked: true };
}

async function recordLogin() { /* no-op */ }

/**
 * Refuse to set a local password when this app does not own the credential.
 *
 * Directory accounts hold a random, unguessable local hash and get in through
 * verifyAgainstDirectory() instead. Letting one set a local password would mint
 * a SECOND way in that the directory cannot revoke — disabling the account in
 * AD would no longer lock the person out, because login() checks the local hash
 * first and would now match. Same reasoning for an SSO-only organisation: if
 * login() refuses a password for this user, there is nothing to change.
 */
async function assertPasswordIsOurs(row) {
  if (row.ldap_guid || (await query('SELECT 1 FROM entra_people WHERE user_id=$1 AND managed_user',[row.id])).rowCount) {
    throw HttpError.forbidden(
      'Your password is managed by the directory — change it there, not here.',
      { code: 'password_external' }
    );
  }
  if (row.role !== 'Owner') {
    const ssoCfg = await require('./ssoService').getSsoConfig();
    if (ssoCfg.ready && ssoCfg.requireSso) {
      throw HttpError.forbidden(
        'Your organization signs in with SSO — this account has no password to change.',
        { code: 'password_external' }
      );
    }
  }
}

async function changePassword(user, { currentPassword, newPassword }, meta = {}) {
  if (!currentPassword || !newPassword) {
    throw HttpError.badRequest('currentPassword and newPassword are required');
  }
  assertPasswordPolicy(newPassword);
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [user.uid]);
  if (!rows[0]) throw HttpError.unauthorized();
  await assertPasswordIsOurs(rows[0]);
  const ok = await bcrypt.compare(currentPassword, rows[0].password_hash);
  if (!ok) throw HttpError.unauthorized('Current password is incorrect', { code: 'password_wrong' });
  // Temp/one-time passwords must be replaced with a different value.
  if (await bcrypt.compare(newPassword, rows[0].password_hash)) {
    throw HttpError.badRequest('New password must be different from the current password', { code: 'password_same' });
  }
  const hash = await bcrypt.hash(newPassword, 12);
  // Revoke every existing session (iat ≤ sessions_revoked_at). Subtract 1s so the
  // freshly issued JWT below is not rejected when iat lands in the same second.
  await query(
    `UPDATE users
       SET password_hash = $2, must_change_password = false,
           sessions_revoked_at = now() - interval '1 second'
     WHERE id = $1`,
    [user.uid, hash]
  );
  if (user.jti && user.tokenExp) await denylistJti(user.jti, user.tokenExp);
  const { rows: updated } = await query('SELECT * FROM users WHERE id = $1', [user.uid]);
  const session = await issueSession(updated[0], meta);
  return { changed: true, reauthRequired: false, ...session };
}

function companyIssuer() {
  return 'ITACM';
}

async function mfaSetupStart(user) {
  const secret = authenticator.generateSecret();
  await query('UPDATE users SET mfa_pending_secret = $2 WHERE id = $1', [user.uid, sealMfaSecret(secret)]);
  const otpauth = authenticator.keyuri(user.email || user.uid, companyIssuer(), secret);
  const qrDataUrl = await QRCode.toDataURL(otpauth, { margin: 1, width: 200 });
  return { secret, otpauth, qrDataUrl };
}

function generateBackupCodes(n = 8) {
  const codes = [];
  for (let i = 0; i < n; i++) {
    codes.push(crypto.randomBytes(16).toString('base64url'));
  }
  return codes;
}

async function mfaSetupConfirm(user, { code }) {
  const { rows } = await query(
    'SELECT mfa_pending_secret, mfa_enabled FROM users WHERE id = $1',
    [user.uid]
  );
  const pending = rows[0]?.mfa_pending_secret;
  if (!openMfaSecret(pending)) throw HttpError.badRequest('No MFA setup in progress — start setup again', { code: 'mfa_expired' });
  if (!totpMatches(code, pending)) {
    throw HttpError.badRequest('Invalid code — check your authenticator app', { code: 'mfa_code_invalid' });
  }
  const backups = generateBackupCodes();
  const hashes = await Promise.all(backups.map((c) => bcrypt.hash(c, 10)));
  await query(
    `UPDATE users
     SET mfa_secret = $2, mfa_enabled = true, mfa_pending_secret = NULL, mfa_backup_hashes = $3
     WHERE id = $1`,
    [user.uid, sealMfaSecret(pending), hashes]
  );
  return { enabled: true, backupCodes: backups };
}

async function mfaDisable(user, { password, code }) {
  if (user.groupMfa||roleRequiresMfa(user.role)) {
    throw HttpError.forbidden('MFA is mandatory for this account and cannot be disabled', { code: 'mfa_mandatory' });
  }
  const { rows } = await query(
    'SELECT password_hash, mfa_secret, mfa_enabled FROM users WHERE id = $1',
    [user.uid]
  );
  const row = rows[0];
  if (!row) throw HttpError.unauthorized();
  if (!row.mfa_enabled) return { enabled: false };
  const pwdOk = await bcrypt.compare(password || '', row.password_hash);
  if (!pwdOk) throw HttpError.unauthorized('Password is incorrect', { code: 'password_wrong' });
  if (!totpMatches(code, row.mfa_secret)) throw mfaRefused(row.mfa_secret);
  await query(
    `UPDATE users
     SET mfa_enabled = false, mfa_secret = NULL, mfa_pending_secret = NULL, mfa_backup_hashes = '{}'
     WHERE id = $1`,
    [user.uid]
  );
  return { enabled: false };
}

async function mfaStatus(user) {
  const { rows } = await query(
    'SELECT mfa_enabled, mfa_secret, cardinality(mfa_backup_hashes) AS backup_left FROM users WHERE id = $1',
    [user.uid]
  );
  const enabled = !!rows[0]?.mfa_enabled;
  return {
    enabled,
    unreadable: enabled && mfaUnreadable(rows[0].mfa_secret),
    backupCodesRemaining: Number(rows[0]?.backup_left || 0),
    mandatory: !!user.groupMfa||roleRequiresMfa(user.role),
    enrollmentRequired: (user.groupMfa||roleRequiresMfa(user.role)) && !enabled,
  };
}

async function getLoginLogs(uid, limit = 25) {
  const { rows } = await query(
    `SELECT id, email, ip, user_agent AS "userAgent", "timestamp"
     FROM login_logs WHERE user_id = $1 ORDER BY "timestamp" DESC LIMIT $2`,
    [uid, Math.min(Number(limit) || 25, 100)]
  );
  return rows;
}

/**
 * Active employees who do not yet hold a login — the pick-list for "promote an
 * existing person to an IT user" so nobody has to retype a name and email that
 * the directory already knows.
 */
async function listEmployeeCandidates(q, limit) {
  const term = String(q || '').trim();
  const like = '%' + term.replace(/[\\%_]/g, '\\$&') + '%';
  const params = [Math.min(Math.max(Number(limit) || 25, 1), 100)];
  let filter = '';
  if (term.length >= 2) {
    params.push(like);
    filter = `AND (e.full_name ILIKE $2 ESCAPE '\\' OR e.email ILIKE $2 ESCAPE '\\'
                   OR COALESCE(e.department, '') ILIKE $2 ESCAPE '\\')`;
  }
  const { rows } = await query(
    `SELECT e.id, e.full_name, e.email, e.department, e.title
       FROM employees e
      WHERE e.status = 'Active'
        AND e.email IS NOT NULL AND e.email <> ''
        AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(e.email))
        ${filter}
      ORDER BY e.full_name ASC
      LIMIT $1`,
    params
  );
  return rows.map((r) => ({
    id: r.id, fullName: r.full_name, email: r.email,
    department: r.department, title: r.title,
  }));
}

/**
 * Create a staff (non-Portal) login.
 *
 * Two entry points, one path:
 *   - employeeId → promote somebody the Employees directory already knows; the
 *     name and email come from that record, so no duplicate person is invented.
 *   - username + email → create the person from scratch (employee twin follows).
 *
 * password is OPTIONAL. Omitted, a temporary one is generated and the account is
 * flagged must_change_password — the caller decides whether to email it or show
 * it on screen, exactly like the employee grant-access flow.
 */
async function createItUser({ username, email, password, role, employeeId }, actor) {
  assertValidRole(role);
  if (role === 'Portal') {
    throw HttpError.badRequest('createItUser cannot create Portal accounts');
  }
  if ((role === 'Owner' || role === 'Admin') && actor && actor.role !== 'Owner') {
    throw HttpError.forbidden('Only an Owner can assign the Owner or Admin role', { code: 'owner_only' });
  }

  let name = String(username || '').trim();
  let mail = String(email || '').trim().toLowerCase();
  let twinEmployee = null;

  if (employeeId) {
    if (!isUuid(employeeId)) throw HttpError.badRequest('Invalid employeeId');
    const { rows } = await query(
      'SELECT id, full_name, email, status FROM employees WHERE id = $1',
      [employeeId]
    );
    const emp = rows[0];
    if (!emp) throw HttpError.notFound('Employee not found');
    if (emp.status !== 'Active') {
      throw HttpError.conflict(`${emp.full_name} is inactive — reactivate the employee first`, { code: 'employee_inactive' });
    }
    if (!emp.email) {
      throw HttpError.badRequest(`${emp.full_name} has no email — add one before granting a login`, { code: 'employee_no_email' });
    }
    name = emp.full_name;
    mail = String(emp.email).trim().toLowerCase();
    twinEmployee = emp;
  }

  if (!name || !mail) {
    throw HttpError.badRequest('Pick an employee, or supply username and email');
  }

  // An existing login must be edited in place — silently overwriting one here
  // would let this endpoint reset any account's password.
  const { rows: clash } = await query('SELECT id, role FROM users WHERE lower(email) = $1', [mail]);
  if (clash[0]) {
    throw HttpError.conflict(
      `${mail} already has a ${clash[0].role} account. Change its role from the user list instead.`, { code: 'email_has_account', value: mail }
    );
  }

  const generated = !password;
  const secret = password || crypto.randomBytes(12).toString('base64url');
  if (!generated) assertPasswordPolicy(secret);

  const hash = await bcrypt.hash(secret, 12);
  try {
    const { rows } = await query(
      `INSERT INTO users (username, email, password_hash, role, must_change_password)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, username, email, role`,
      [name, mail, hash, role, generated]
    );
    const u = rows[0];
    if (!twinEmployee) {
      try {
        const { ensureEmployeeForEmail } = require('./employeeService');
        await ensureEmployeeForEmail({
          fullName: name,
          email: u.email,
          title: role,
        });
      } catch (twinErr) {
        console.warn('[createItUser] employee twin failed:', twinErr.message);
      }
    }
    return {
      uid: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      tempPassword: secret,
      generated,
      fromEmployeeId: twinEmployee ? twinEmployee.id : null,
    };
  } catch (err) {
    if (err.code === '23505') throw HttpError.conflict(`A user with email ${mail} already exists`, { code: 'user_exists', value: mail });
    throw err;
  }
}

async function upsertAdmin({ username, email, password }) {
  return upsertAdminTx(null, { username, email, password });
}

async function upsertAdminTx(client, { username, email, password }) {
  if (!username || !email || !password) {
    throw HttpError.badRequest('username, email and password are required');
  }
  assertPasswordPolicy(password);

  const hash = await bcrypt.hash(password, 12);
  const q = client ? client.query.bind(client) : query;
  const { rows } = await q(
    `INSERT INTO users (username, email, password_hash, role)
     VALUES ($1, $2, $3, 'Owner')
     ON CONFLICT (email) DO UPDATE
       SET username = EXCLUDED.username, password_hash = EXCLUDED.password_hash, role = 'Owner'
     RETURNING id, username, email, role`,
    [username, email.toLowerCase(), hash]
  );
  const u = rows[0];
  try {
    const { ensureEmployeeForEmail } = require('./employeeService');
    await ensureEmployeeForEmail({
      fullName: username,
      email: u.email,
      title: 'Owner',
    });
  } catch (twinErr) {
    console.warn('[upsertAdminTx] employee twin failed:', twinErr.message);
  }
  return { uid: u.id, username: u.username, email: u.email, role: u.role };
}

// Who outranks whom, for acting on somebody else's account.
const ROLE_RANK = { Owner: 4, Admin: 3, Helpdesk: 2, HR: 1, Viewer: 1, Portal: 0 };

/** Only an Owner may act on an account of their own rank or above. */
function assertOutranks(actor, target, what) {
  if (actor && actor.role === 'Owner') return;
  if (!actor || !(ROLE_RANK[actor.role] > ROLE_RANK[target.role])) {
    throw HttpError.forbidden(`You cannot ${what} an account with the same or a higher role than yours`);
  }
}

/**
 * Changes that can leave the workspace without an Owner take turns: each one
 * counts the others and then writes, so two at once would both pass.
 */
const lockOwners = (t) => t.query("SELECT pg_advisory_xact_lock(hashtext('users:owner'))");

/** Call with lockOwners held, before `uid` stops being an active Owner. */
async function assertAnotherOwner(t, uid) {
  const { rows } = await t.query("SELECT 1 FROM users WHERE role = 'Owner' AND status = 'Active' AND id <> $1 LIMIT 1", [uid]);
  if (!rows[0]) {
    throw HttpError.conflict('This is the last active Owner. Make someone else an Owner first', { code: 'last_owner' });
  }
}

async function setUserRole(uid, role, actor) {
  assertValidRole(role);
  const updated = await withTransaction(async (t) => {
    await lockOwners(t);
    const { rows: existing } = await t.query(
      'SELECT id, role, email, username, mfa_enabled FROM users WHERE id = $1',
      [uid]
    );
    if (!existing[0]) throw HttpError.notFound(`No user with id ${uid}`);
    if (existing[0].role === 'Owner' && (!actor || actor.role !== 'Owner')) {
      throw HttpError.forbidden('Only an Owner can change another Owner\'s role', { code: 'owner_only' });
    }
    if ((role === 'Owner' || role === 'Admin') && (!actor || actor.role !== 'Owner')) {
      throw HttpError.forbidden('Only an Owner can assign the Owner or Admin role', { code: 'owner_only' });
    }
    // Without this, demoting a peer first would get around the rule on disabling.
    assertOutranks(actor, existing[0], 'change the role of');
    if (role === 'Owner' && !existing[0].mfa_enabled) {
      throw HttpError.badRequest('Enable MFA on this account before assigning the Owner role', { code: 'owner_needs_mfa' });
    }
    if (existing[0].role === 'Owner' && role !== 'Owner') await assertAnotherOwner(t, uid);
    const { rows } = await t.query(
      `UPDATE users SET role = $2, permission_group_id = ${require('./permissionService').GROUP_AFTER_ROLE_CHANGE}
       WHERE id = $1 RETURNING id, role, email, username`,
      [uid, role]
    );
    return rows[0];
  });
  if (actor) await logAdminAction(updated, 'role_changed', actor.username || actor.email, `→ ${role}`);
  return { uid, role };
}

async function getVerifiedProfile(user) {
  const { rows } = await query(
    `SELECT username, mfa_enabled, must_change_password, ldap_guid, EXISTS(SELECT FROM entra_people WHERE user_id=users.id AND managed_user) AS entra_managed,
            permission_group_id AS "permissionGroupId",
            custom_constraints AS "customConstraints"
     FROM users WHERE id = $1`,
    [user.uid]
  );
  const row = rows[0];
  const enriched = {
    ...user,
    permissionGroupId: row?.permissionGroupId || user.permissionGroupId || null,
    customConstraints: row?.customConstraints || user.customConstraints || null,
  };

  let iamPermissions = [];
  try {
    const permissionService = require('./permissionService');
    iamPermissions = await permissionService.getUserPermissions(enriched);
  } catch { /* ignore if permission service not available */ }

  return {
    uid: enriched.uid,
    email: enriched.email,
    username: row?.username || enriched.email,
    role: enriched.role,
    mfaEnabled: !!row?.mfa_enabled,
    mfaMandatory: (enriched.groupMfa||roleRequiresMfa(enriched.role)),
    // An SSO session is authenticated by the IdP, so the app's own temp-password
    // and MFA-enrolment prompts don't apply (the DB flags stay for password login).
    mfaEnrollmentRequired: !enriched.sso && (enriched.groupMfa||roleRequiresMfa(enriched.role)) && !row?.mfa_enabled,
    mustChangePassword: !enriched.sso && !!row?.must_change_password,
    // The profile screen hides the password form for directory accounts. This
    // is where the UI reads it from: /auth/verify-token rebuilds Auth.profile on
    // every session restore, so the flag has to live here and not only on the
    // object issueSession() hands back at login.
    directoryManaged: !!(row?.ldap_guid || row?.entra_managed),
    permissionGroupId: enriched.permissionGroupId,
    customConstraints: enriched.customConstraints,
    permissions: {
      ...uiPermissionsFromIam(iamPermissions, enriched.role),
      manageRenewals: require('./renewalAccess').manages(enriched),
      viewRenewals: require('./renewalAccess').manages(enriched) || !!(await require('./renewalAccess').scope(enriched)).length,
    },
    iamPermissions,
  };
}

/** Map IAM entries → legacy Auth.can() flags used by the SPA. */
function uiPermissionsFromIam(iamPermissions, role) {
  const legacy = buildPermissions(role);
  if (role === 'Owner') return legacy;

  const list = Array.isArray(iamPermissions) ? iamPermissions : [];
  const has = (resource, action) =>
    list.some((p) => p.resource === resource && p.action === action && p.allowed !== false);

  return {
    ...legacy,
    canViewDashboard: has('dashboard', 'read') || legacy.canViewDashboard,
    // manage = full ops; create/update stay granular; listing needs read (or manage/assign/unassign)
    canManageAssets: has('asset', 'manage') || has('asset', 'create') || has('asset', 'update'),
    canCreateAssets: has('asset', 'create'),
    canUpdateAssets: has('asset', 'manage') || has('asset', 'update'),
    canAssignAssets: has('asset', 'manage') || has('asset', 'assign'),
    canUnassignAssets: has('asset', 'manage') || has('asset', 'unassign'),
    canListAssets:
      has('asset', 'read')
      || has('asset', 'manage')
      || has('asset', 'assign')
      || has('asset', 'unassign'),
    // Scoped views when inventory is not fully opened by read/manage
    assetUnassignScopeOnly:
      has('asset', 'unassign')
      && !has('asset', 'assign')
      && !has('asset', 'manage')
      && !has('asset', 'read'),
    assetAssignScopeOnly:
      has('asset', 'assign')
      && !has('asset', 'unassign')
      && !has('asset', 'manage')
      && !has('asset', 'read'),
    assetAssignUnassignScopeOnly:
      has('asset', 'assign')
      && has('asset', 'unassign')
      && !has('asset', 'manage')
      && !has('asset', 'read'),
    canExecuteHandovers: has('handover', 'create'),
    canManageMaintenance: has('maintenance', 'create') || has('maintenance', 'update'),
    canManageUsers:
      has('user_management', 'read')
      || has('user_management', 'create')
      || has('user_management', 'update'),
    canViewAudit: has('audit', 'read'),
    canViewConfidentialContracts: has('contract', 'view_confidential'),
    // Financial amounts (masraf / fatura tutarı / sözleşme bedeli)
    canViewContractCosts: has('contract', 'view_confidential'),
    canViewLineCosts: has('line', 'view_confidential'),
    canViewLicenseCosts: has('license', 'view_confidential'),
    canViewMaintenanceCosts: has('maintenance', 'view_confidential'),
    // Invoices / PDFs
    canReadDocuments: has('document', 'read'),
    canDownloadDocuments: has('document', 'download'),
    canUploadDocuments: has('document', 'upload') || has('document', 'create'),
    canDeleteDocuments: has('document', 'delete'),
    canManageBranding: has('settings', 'manage'),
    canManageOwner: role === 'Owner',
    isOwner: role === 'Owner',
    canAccessIntegrations:
      has('integration', 'read')
      || has('integration', 'update')
      || has('integration', 'manage'),
    // export/import are explicit IAM toggles — manage does not imply them
    canExportAssets: has('asset', 'export'),
    canExportNetwork: has('asset', 'export') || has('report', 'export'),
    canExportReports: has('report', 'export'),
    canImportAssets: has('asset', 'import'),
  };
}

async function listUsers() {
  const { rows } = await query(
    // IT Users / operators only. Portal is a self-service *employee* login
    // (confined to /api/me) provisioned from the employee's "web access" — it is
    // not an IT operator and must never surface in the operators table, where an
    // unmatched role would also make the role <select> default-display "Owner".
    `SELECT u.id AS uid, u.username, u.email, u.role, u.status, u.mfa_enabled AS "mfaEnabled",
            u.created_at AS "createdAt", u.last_login_at AS "lastLoginAt",
            u.permission_group_id AS "permissionGroupId",
            (u.oidc_sub IS NOT NULL) AS "ssoLinked",
            pg.name AS "permissionGroupName"
     FROM users u
     LEFT JOIN permission_groups pg ON u.permission_group_id = pg.id
     WHERE u.role IS DISTINCT FROM 'Portal'
     ORDER BY u.created_at DESC`
  );
  return rows;
}

const logAdminAction = (target, action, byName, detail = null) => query(
  'INSERT INTO user_admin_logs (target_email, target_name, action, detail, by_name) VALUES ($1,$2,$3,$4,$5)',
  [target.email, target.username || null, action, detail, byName]
);

async function getTargetUser(t, uid, actor) {
  const { rows } = await t.query('SELECT id, email, username, role, status FROM users WHERE id = $1', [uid]);
  if (!rows[0]) throw HttpError.notFound(`No user with id ${uid}`);
  if (rows[0].id === actor.uid) throw HttpError.badRequest('You cannot disable or delete your own account', { code: 'own_account' });
  return rows[0];
}

async function setUserStatus(uid, status, actor) {
  if (!['Active', 'Disabled'].includes(status)) throw HttpError.badRequest('status must be Active or Disabled');
  const target = await withTransaction(async (t) => {
    await lockOwners(t);
    const found = await getTargetUser(t, uid, actor);
    // Both ways: re-enabling a peer would undo what an Owner decided.
    assertOutranks(actor, found, status === 'Disabled' ? 'disable' : 'enable');
    if (found.role === 'Owner' && status === 'Disabled') await assertAnotherOwner(t, uid);
    await t.query(`UPDATE users SET status = $2,
      sessions_revoked_at = CASE WHEN $2 = 'Disabled' THEN now() ELSE sessions_revoked_at END
      WHERE id = $1`, [uid, status]);
    return found;
  });
  await logAdminAction(target, status === 'Disabled' ? 'disabled' : 'enabled', actor.username || actor.email);
  return { uid, status };
}

async function deleteUser(uid, actor) {
  const target = await withTransaction(async (t) => {
    await lockOwners(t);
    const found = await getTargetUser(t, uid, actor);
    assertOutranks(actor, found, 'delete');
    if (found.role === 'Owner') await assertAnotherOwner(t, uid);
    await t.query('DELETE FROM users WHERE id = $1', [uid]);
    return found;
  });
  await logAdminAction(target, 'deleted', actor.username || actor.email, `role was ${target.role}`);
  return { uid, deleted: true };
}

/**
 * Owner hand-off. Prefer promoting an existing Active non-Owner user (must have MFA);
 * otherwise create a new Owner account. Either way the caller is demoted to Admin in
 * one transaction after verifying their TOTP as a step-up.
 *
 * Create path: `password` is the new Owner's initial password (server-generated temp
 * when SMTP is on, or Owner-supplied when off). New Owners are force-prompted to
 * enrol MFA on first login (roleRequiresMfa).
 */
async function assertOwnerTransferActor(actor, code) {
  const { rows: mine } = await query(
    'SELECT id, email, username, role, mfa_enabled, mfa_secret FROM users WHERE id = $1',
    [actor.uid]
  );
  const me = mine[0];
  if (!me || me.role !== 'Owner') throw HttpError.forbidden('Only an Owner can transfer ownership');
  if (!me.mfa_enabled || !me.mfa_secret) {
    throw HttpError.badRequest('Enable MFA on your account before transferring ownership');
  }
  if (!totpMatches(code, me.mfa_secret)) throw mfaRefused(me.mfa_secret, 'Invalid MFA code');
  return me;
}

async function demoteCallerAndLog(t, me, newOwner, detailGranted) {
  await t.query(
    `UPDATE users SET role = $2, sessions_revoked_at = now(),
            permission_group_id = ${require('./permissionService').GROUP_AFTER_ROLE_CHANGE}
     WHERE id = $1`,
    [me.id, 'Admin']
  );
  await t.query(
    'INSERT INTO user_admin_logs (target_email, target_name, action, detail, by_name) VALUES ($1,$2,$3,$4,$5)',
    [newOwner.email, newOwner.username, 'ownership_granted', detailGranted, me.username || me.email]
  );
  await t.query(
    'INSERT INTO user_admin_logs (target_email, target_name, action, detail, by_name) VALUES ($1,$2,$3,$4,$5)',
    [me.email, me.username, 'ownership_transferred', `to ${newOwner.email}; Owner -> Admin`, me.username || me.email]
  );
}

async function transferOwnership({ targetUserId, email, username, password, code }, actor) {
  const me = await assertOwnerTransferActor(actor, code);

  if (targetUserId) {
    const newOwner = await withTransaction(async (t) => {
      await lockOwners(t);
      const { rows } = await t.query(
        `SELECT id, username, email, role, status, mfa_enabled
         FROM users WHERE id = $1 FOR UPDATE`,
        [targetUserId]
      );
      const target = rows[0];
      if (!target) throw HttpError.notFound(`No user with id ${targetUserId}`);
      if (target.id === me.id) throw HttpError.badRequest('The new owner must be a different account');
      if (target.role === 'Owner') throw HttpError.badRequest('That user is already an Owner');
      if (target.status !== 'Active') throw HttpError.badRequest('The new owner must be an Active user');
      if (!target.mfa_enabled) {
        throw HttpError.badRequest('The selected user must have MFA enabled before becoming Owner', { code: 'owner_needs_mfa' });
      }
      await t.query(`UPDATE users SET role = 'Owner' WHERE id = $1`, [target.id]);
      const promoted = { uid: target.id, username: target.username, email: target.email, role: 'Owner' };
      await demoteCallerAndLog(
        t, me, promoted,
        `existing user promoted to Owner; ${me.email} stepped down to Admin`
      );
      return promoted;
    });
    return { newOwner, mode: 'existing' };
  }

  if (!username || !email) throw HttpError.badRequest('New owner name and email are required');
  const normEmail = String(email).toLowerCase().trim();
  if (normEmail === String(me.email).toLowerCase()) {
    throw HttpError.badRequest('The new owner must be a different account');
  }
  assertPasswordPolicy(password);
  const hash = await bcrypt.hash(password, 12);

  const newOwner = await withTransaction(async (t) => {
    let created;
    try {
      const { rows } = await t.query(
        `INSERT INTO users (username, email, password_hash, role)
         VALUES ($1, $2, $3, 'Owner') RETURNING id, username, email, role`,
        [username, normEmail, hash]
      );
      created = rows[0];
    } catch (err) {
      if (err.code === '23505') throw HttpError.conflict(`A user with email ${normEmail} already exists`, { code: 'user_exists', value: normEmail });
      throw err;
    }
    const createdOwner = { uid: created.id, username: created.username, email: created.email, role: created.role };
    await demoteCallerAndLog(
      t, me, createdOwner,
      `new Owner; ${me.email} stepped down to Admin`
    );
    return createdOwner;
  });
  return { newOwner, mode: 'create' };
}

/** Preflight for the owner-transfer UI: MFA status plus Active non-Owner candidates. */
async function ownerTransferPreflight(actor) {
  const { rows: mine } = await query('SELECT mfa_enabled FROM users WHERE id = $1', [actor.uid]);
  const { rows: candidates } = await query(
    `SELECT id AS uid, username, email, role, mfa_enabled AS "mfaEnabled"
     FROM users
     WHERE status = 'Active' AND role <> 'Owner' AND id <> $1
     ORDER BY username ASC NULLS LAST, email ASC`,
    [actor.uid]
  );
  return { mfaEnrolled: !!(mine[0] && mine[0].mfa_enabled), candidates };
}

/**
 * Is this employee one the directory already vouches for, with directory
 * sign-in switched on? Returns their directory identity, or null.
 *
 * Used to decide whether a portal login needs a password of its own at all: a
 * person synced from AD already has one, and issuing a second one both confuses
 * them and — because a temp password forces a change on first login — locks
 * them out of the app behind a "set a new password" screen they cannot clear
 * with their AD credentials.
 */
async function directoryIdentityFor(email) {
  try {
    const cfg = await require('./ldapService').getConfig();
    if (!cfg.ready || !cfg.loginEnabled) return null;
    const { rows } = await query(
      'SELECT ldap_guid, ldap_dn FROM employees WHERE lower(email) = $1 AND ldap_guid IS NOT NULL LIMIT 1',
      [email]
    );
    return rows[0] ? { guid: rows[0].ldap_guid, dn: rows[0].ldap_dn } : null;
  } catch {
    return null; // a directory problem must never block granting access
  }
}

/**
 * Grant (or re-provision) a self-service Portal login for an employee, keyed by
 * the employee's email. Never touches a non-Portal (staff) account that happens
 * to share the email — those are refused so a directory action can't reset a
 * real login.
 *
 * Two shapes, depending on where the person's password lives:
 *
 * - **Directory-backed** (synced from AD, directory sign-in on): no temporary
 *   password is issued and `must_change_password` stays off. The account gets
 *   an unguessable random local hash and is linked by directory object id, so
 *   the only way in is the person's own AD password. Returns `tempPassword:
 *   null` and `directory: true` so the caller emails the right instructions.
 * - **Local**: a fresh temporary password, flagged for change on first login.
 */
async function grantPortalAccess({ employee }, actor) {
  const email = String((employee && employee.email) || '').trim().toLowerCase();
  const name = (employee && (employee.fullName || employee.full_name)) || email;
  const status = (employee && employee.status) || '';
  if (!email) {
    throw HttpError.badRequest('This employee has no email — add one before granting web access', { code: 'employee_no_email' });
  }
  if (status !== 'Active') {
    throw HttpError.badRequest('Cannot grant web access to an inactive (offboarded) employee', { code: 'employee_inactive' });
  }
  const directory = await directoryIdentityFor(email);
  // A directory account never learns this value: it is random, never shown and
  // never emailed. It exists only to satisfy the NOT NULL column while every
  // real sign-in goes through the directory.
  const tempPassword = directory ? null : crypto.randomBytes(12).toString('base64url');
  const hash = await bcrypt.hash(tempPassword || crypto.randomBytes(32).toString('hex'), 12);

  const { rows: existing } = await query(
    'SELECT id, role FROM users WHERE lower(email) = $1',
    [email]
  );

  let userRow;
  let created;
  if (existing[0]) {
    if (existing[0].role !== 'Portal') {
      // Refusing here is what stops an operator holding only
      // user_management:create from resetting an Owner's password through the
      // employee directory. Staff already reach their own zimmet via /api/me,
      // so there is nothing to grant — say so instead of just blocking.
      throw HttpError.conflict(
        `${name} already signs in as a ${existing[0].role} account, so a portal login `
        + 'cannot be created for this email. Staff accounts already see their own zimmet '
        + 'under "Zimmetlerim". To reset this password, use IT Users instead.', { code: 'email_has_account', value: email }
      );
    }
    // Re-provision. For a local account that means a new temp password and a
    // forced change; for a directory account there is nothing to reset, so the
    // change flag is cleared instead — leaving it set would trap the person on
    // the password screen with credentials the app does not own.
    const { rows } = await query(
      `UPDATE users
         SET password_hash = $2, status = 'Active', must_change_password = $3,
             sessions_revoked_at = now(),
             ldap_guid = COALESCE($4, ldap_guid), ldap_dn = COALESCE($5, ldap_dn)
       WHERE id = $1
       RETURNING id, username, email, role`,
      [existing[0].id, hash, !directory, directory ? directory.guid : null, directory ? directory.dn : null]
    );
    userRow = rows[0];
    created = false;
  } else {
    const { rows } = await query(
      `INSERT INTO users (username, email, password_hash, role, must_change_password, ldap_guid, ldap_dn)
       VALUES ($1, $2, $3, 'Portal', $4, $5, $6)
       RETURNING id, username, email, role`,
      [name, email, hash, !directory, directory ? directory.guid : null, directory ? directory.dn : null]
    );
    userRow = rows[0];
    created = true;
  }

  if (actor) {
    await logAdminAction(
      { email: userRow.email, username: userRow.username },
      created ? 'portal_access_granted' : 'portal_access_reset',
      actor.username || actor.email
    );
  }

  return {
    user: { uid: userRow.id, username: userRow.username, email: userRow.email, role: userRow.role },
    tempPassword,
    created,
    directory: !!directory,
  };
}

/**
 * Revoke self-service Portal login for an employee: invalidate sessions then
 * delete the Portal user. Staff accounts (non-Portal) are not touched.
 */
/**
 * @param {{ soft?: boolean }} [opts] — soft: no throw when there is nothing to revoke
 *   (used by offboard / Inactive status updates).
 */
async function revokePortalAccess({ employee }, actor, opts = {}) {
  const soft = !!(opts && opts.soft);
  const email = String((employee && employee.email) || '').trim().toLowerCase();
  if (!email) {
    if (soft) return { revoked: false };
    throw HttpError.badRequest('This employee has no email — cannot revoke web access');
  }

  const { rows } = await query(
    'SELECT id, email, username, role, status FROM users WHERE lower(email) = $1',
    [email]
  );
  if (!rows[0]) {
    if (soft) return { revoked: false };
    throw HttpError.notFound('No portal access for this employee');
  }
  if (rows[0].role !== 'Portal') {
    if (soft) return { revoked: false };
    throw HttpError.conflict(
      'This email belongs to a staff account — revoke from IT Users instead'
    );
  }

  const target = rows[0];
  await query(
    `UPDATE users SET sessions_revoked_at = now() WHERE id = $1 AND role = 'Portal'`,
    [target.id]
  );
  await query(`DELETE FROM users WHERE id = $1 AND role = 'Portal'`, [target.id]);

  if (actor) {
    await logAdminAction(
      { email: target.email, username: target.username },
      'portal_access_revoked',
      actor.username || actor.email
    );
  }

  return {
    revoked: true,
    user: { uid: target.id, email: target.email, username: target.username },
  };
}

async function getAdminLogs(email, limit = 25) {
  const { rows } = await query(
    `SELECT target_email AS "targetEmail", target_name AS "targetName", action, detail,
            by_name AS "byName", "timestamp"
     FROM user_admin_logs WHERE target_email = $1 ORDER BY "timestamp" DESC LIMIT $2`,
    [email, Math.min(Number(limit) || 25, 200)]
  );
  return rows;
}

module.exports = {
  login, loginWithOidc, unlinkOidc, consumeSsoTicket, verifyMfaLogin, verifyToken, logout, recordLogin, getLoginLogs,
  changePassword, mfaSetupStart, mfaSetupConfirm, mfaDisable, mfaStatus,
  logLoginFailure, purgeLoginFailures, listLoginFailures, LOGIN_FAILURE_RETENTION_DAYS,
  createItUser, listEmployeeCandidates,
  upsertAdmin, upsertAdminTx, setUserRole, getVerifiedProfile, listUsers,
  setUserStatus, deleteUser, getAdminLogs,
  transferOwnership, ownerTransferPreflight,
  grantPortalAccess, revokePortalAccess, assertPasswordPolicy,
};
