/** SMTP + alert digest notifications. */
const nodemailer = require('nodemailer');
const { query } = require('./pool');
const { HttpError } = require('../../utils/httpError');
const dashboardService = require('./dashboardService');
const { renderEmail } = require('../../utils/emailLayout');
const { encryptSecret, decryptSecret } = require('../../utils/secretCrypto');
const { resolveAndAssertPublicHost, smtpAllowsPrivate } = require('../../utils/safeOutbound');
const { Readable } = require('node:stream');
const { describe: describeMailFailure } = require('../../utils/mailFailure');
const {
  TEMPLATE_KEYS,
  PLACEHOLDERS,
  mergeTemplates,
  sanitizeTemplateInput,
  renderTemplate,
  DEFAULT_ACCESS,
} = require('../../utils/emailTemplates');
const { shouldRunDigest, ymd } = require('../../utils/digestSchedule');
const { getMailToken, microsoftMailHost } = require('../../utils/mailOAuth');
const { storedAllowPlain, requestedAllowPlain, canReuseSecret } = require('../../utils/mailTls');

/**
 * Where links in templated mail point. Prefers the admin-set public URL
 * (Integrations → Notifications), then the APP_URL / PUBLIC_URL env fallback,
 * then localhost. `notify` is the loaded notification config (carries appUrl).
 */
function appBaseUrl(notify) {
  const stored = notify && typeof notify.appUrl === 'string' ? notify.appUrl.trim() : '';
  return stored || process.env.APP_URL || process.env.PUBLIC_URL || 'http://localhost:8000';
}

/**
 * The address a reply has to come back to for the desk to see it.
 *
 * Outbound and inbound need not be the same mailbox, and in practice often are
 * not: mail goes out through whatever relay the company uses and arrives at the
 * support address. Without a Reply-To the requester's answer goes to the SENDING
 * account, which nothing polls — it simply never reaches the ticket, and from
 * the desk's side the requester "never replied". So every ticket mail carries
 * the intake mailbox as Reply-To whenever email-to-ticket is switched on.
 *
 * Read from the stored connection, never by minting a token: this runs on every
 * outbound ticket mail. Best-effort — a missing address just means no header.
 */
async function intakeAddress() {
  try {
    const cfg = await require('./inboundMailService').getConfigRaw();
    if (!cfg.enabled) return '';
    if (cfg.authMethod === 'oauth2_delegated') {
      const st = await require('./mailOAuthService').getStatus();
      return (st && st.connected && st.email) || '';
    }
    return cfg.user || '';
  } catch { return ''; }
}

/**
 * A link to one ticket rather than to the app's front door. The SPA opens a
 * ticket from `?open=<id>` in the hash, and a Portal account that lands on the
 * staff route is carried to the same ticket on its own page — so one link works
 * for an agent, for an employee with a Portal login, and (via the sign-in
 * screen) for anyone else.
 */
function ticketUrl(base, ticketId) {
  const root = String(base || '').trim().replace(/\/+$/, '');
  // The value lands inside an href. Nothing hostile can reach it today — the app
  // URL is validated when it is saved and otherwise comes from the environment —
  // but a link built here must never be able to carry a scheme of its own.
  if (!/^https?:\/\//i.test(root)) return '';
  if (!ticketId) return root;
  return `${root}/#/tickets?open=${encodeURIComponent(ticketId)}`;
}

/** The public rating page for one ticket. Empty when there is no token to carry. */
function csatUrl(base, token) {
  const root = String(base || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(root) || !token) return '';
  return `${root}/csat/${encodeURIComponent(token)}`;
}

/**
 * Where an approval mail should land: on the thing being approved, not on the
 * app's front door. A ticket approval opens that ticket — the detail already
 * carries Approve / Reject for the pending approver — and names the request
 * too, so an approver whose login is self-service only (Portal, confined HR)
 * is carried to that approval on their own page instead of a ticket they may
 * not open. Anything else opens the approvals inbox at that request.
 */
function approvalUrl(base, request) {
  const root = String(base || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(root)) return '';
  if (!request || !request.id) return root;
  const ticketId = request.payload && request.payload.ticketId;
  if (request.type === 'ticket_request' && ticketId) {
    return `${root}/#/tickets?open=${encodeURIComponent(ticketId)}&approval=${encodeURIComponent(request.id)}`;
  }
  return `${root}/#/approvals?open=${encodeURIComponent(request.id)}`;
}

/** Validate + normalize an admin-entered public app URL. Empty = use fallback. */
function cleanAppUrl(raw) {
  const s = String(raw == null ? '' : raw).trim().slice(0, 200);
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) throw HttpError.badRequest('App URL must start with http:// or https://', { code: 'url_invalid' });
  let u;
  try { u = new URL(s); } catch { throw HttpError.badRequest('App URL is not a valid URL', { code: 'url_invalid' }); }
  const path = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
  return u.origin + path;
}

/** Minimal document shell around a rendered template body. */
function wrapHtmlBody(bodyHtml) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"></head>'
    + '<body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#1a1a1a;'
    + 'max-width:640px;margin:0 auto;padding:24px">'
    + `${bodyHtml}</body></html>`;
}

const DEFAULT_NOTIFY = {
  enabled: false,
  to: [],
  lowStock: true,
  licenseExpiry: true,
  licenseExpired: true,
  eol: true,
  onboarding: true,
  handoverCompleted: false,
  ticketUpdates: false,
  hrRequests: true,
  // The "we have your request" mail to the person who raised the ticket. On by
  // default, but it only ever goes out with ticketUpdates on — one switch turns
  // service-desk mail off entirely.
  ticketAck: true,
  // Mail that arrives from an address belonging to nobody in the system opens a
  // ticket all the same, and by default that sender hears nothing back: a desk
  // whose intake is public would otherwise auto-reply to every spam run and to
  // every bounce, and each reply proves the address is live. Turn it on for a
  // desk that serves outsiders — customers, suppliers, applicants.
  ackUnknownSenders: false,
  // Automatic digest schedule: 'off' | 'daily' | 'weekly'. `hour` is server
  // local time (0-23); `weekday` (0=Sun) applies only to the weekly cadence.
  // `lastRunDate` is server-managed (YYYY-MM-DD) and guards once-per-day sends.
  schedule: 'off',
  hour: 8,
  weekday: 1,
  lastRunDate: null,
  // Public URL this instance is reached at, used for links in outbound mail.
  // Empty = fall back to APP_URL / PUBLIC_URL env, then localhost.
  appUrl: '',
};

const SCHEDULE_MODES = ['off', 'daily', 'weekly'];

// How much of a reply's attachments travel with the mail. Receiving servers
// commonly refuse a message over ~25MB outright — losing the reply along with
// the file — so the rest is named and left on the ticket instead.
const MAX_MAIL_ATTACH_BYTES = 12 * 1024 * 1024;

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function materializeSmtp(smtp) {
  if (!smtp || typeof smtp !== 'object') return {};
  const raw = smtp.pass || '';
  const pass = decryptSecret(raw);
  // Encrypted blob that decrypts to empty → JWT_SECRET rotated / corrupt ciphertext.
  // Without this flag, sendMail only sees an empty password and the UI may look fine.
  const passCorrupt = typeof raw === 'string' && raw.startsWith('enc:v1:') && !pass;
  const passConfigured = !!(raw && String(raw).length > 0);
  const rawOauth = smtp.oauthClientSecret || '';
  let oauthClientSecret = '';
  try { oauthClientSecret = rawOauth ? decryptSecret(rawOauth) : ''; } catch { oauthClientSecret = ''; }
  const { host, port, secure } = normalizeSmtpTransport(smtp);
  return {
    ...smtp,
    // Port 587 has always required STARTTLS; any other port could run in the clear.
    allowPlain: storedAllowPlain(smtp, { secure, legacy: !!host && port !== 587 }),
    pass,
    passCorrupt,
    passConfigured,
    authMethod: ['oauth2_ms', 'oauth2_delegated'].includes(smtp.authMethod) ? smtp.authMethod : 'password',
    oauthTenant: smtp.oauthTenant || '',
    oauthClientId: smtp.oauthClientId || '',
    oauthClientSecret,
    oauthSecretConfigured: !!(rawOauth && String(rawOauth).length > 0),
  };
}

/**
 * Provider-specific SMTP defaults. iCloud (smtp.mail.me.com) often times out on
 * port 465 from Docker/cloud NATs; Apple documents STARTTLS on 587 instead.
 */
function normalizeSmtpTransport(smtp) {
  const host = String(smtp.host || '').trim().toLowerCase();
  const port = Number(smtp.port) || 587;
  let secure = smtp.secure != null ? !!smtp.secure : port === 465;
  let nextPort = port;
  if (host === 'smtp.mail.me.com' || host === 'mail.me.com') {
    if (port === 465 || secure) {
      nextPort = 587;
      secure = false;
    }
  }
  return { ...smtp, host, port: nextPort, secure };
}

async function getMailConfig() {
  const { rows } = await query(
    'SELECT smtp_json, notify_json, company_name, company_logo, company_address, language FROM app_settings WHERE id = 1'
  );
  const smtp = materializeSmtp(rows[0]?.smtp_json || {});
  const notify = { ...DEFAULT_NOTIFY, ...(rows[0]?.notify_json || {}) };
  return {
    smtp, notify, language: rows[0]?.language,
    companyName: rows[0]?.company_name || 'ITACM',
    companyLogo: rows[0]?.company_logo || null,
    companyAddress: rows[0]?.company_address || null,
  };
}

// A company logo (stored as a data:image URI) → an inline CID attachment, which
// email clients render reliably (unlike data: URIs, which most of them block).
function logoAttachment(companyLogo) {
  if (!companyLogo || typeof companyLogo !== 'string') return null;
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(companyLogo.trim());
  if (!m) return null;
  try {
    const ext = (m[1].split('/')[1] || 'png').replace('+xml', '').replace('svg', 'svg');
    return { filename: 'logo.' + ext, content: Buffer.from(m[2], 'base64'), cid: 'companylogo', contentType: m[1] };
  } catch { return null; }
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const MASKED_PASS = '••••••••';

function isBlankOrMaskedPass(pass) {
  if (pass == null) return true;
  const s = String(pass);
  return !s || s === MASKED_PASS;
}

/**
 * Must this save carry a password typed into the form?
 *
 * Three things have to be true at once, and the first is the one that was
 * missed: only PASSWORD auth needs a password at all. An OAuth mailbox proves
 * itself with a token and is meant to be saved with that field empty, so
 * demanding a password there rejected exactly the setup the OAuth options
 * exist for. Beyond that the rule is unchanged — a blank form is how you say
 * "keep what is stored", and that is only a problem when nothing usable is
 * stored (never saved, or the ciphertext no longer decrypts).
 *
 * Pure, so the rule can be pinned in tests without a database.
 */
function smtpNeedsTypedPassword({ authMethod, typedPass, storedPass, passCorrupt, user, host }) {
  // Named OAuth methods only. Anything unrecognised falls through to the
  // password rules rather than skipping the guard — a credential check should
  // fail towards asking, not towards letting a blank configuration save.
  if (authMethod === 'oauth2_ms' || authMethod === 'oauth2_delegated') return false;
  if (!isBlankOrMaskedPass(typedPass)) return false;
  if (!passCorrupt && storedPass) return false;
  // Nothing identifying the server yet = an empty form, not a broken one.
  return !!(user || host);
}

async function assertSmtpHostSafe(host) {
  if (!host) return;
  await resolveAndAssertPublicHost(host, {
    field: 'SMTP host',
    allowPrivate: smtpAllowsPrivate(),
  });
}

async function prepareSmtp(smtp) {
  if (!smtp || typeof smtp !== 'object' || Array.isArray(smtp)) throw HttpError.badRequest('smtp must be an object');
  const cur = await getMailConfig();
  // Decide how this mailbox authenticates BEFORE guarding the password: an
  // OAuth method proves itself with a token and is meant to be saved with the
  // password field empty. Checking the password first rejected exactly the
  // configuration the OAuth options exist for.
  const authMethod = ['oauth2_ms', 'oauth2_delegated'].includes(smtp.authMethod) ? smtp.authMethod : 'password';
  const typedPass = smtp.pass;
  // Empty / masked password = keep existing secret (never persist the UI placeholder).
  const nextPassPlain = authMethod !== 'password' ? '' : isBlankOrMaskedPass(typedPass)
    ? (cur.smtp?.pass || '')
    : String(typedPass).slice(0, 200);
  if (smtpNeedsTypedPassword({
    authMethod,
    typedPass,
    storedPass: nextPassPlain,
    passCorrupt: cur.smtp?.passCorrupt,
    user: smtp.user,
    host: smtp.host,
  })) {
    throw HttpError.badRequest(
      'SMTP password is missing or could not be read — enter the mail password (app-specific for iCloud/Gmail) and Save', { code: 'mail_password_missing' }
    );
  }
  const normalized = normalizeSmtpTransport({
    host: String(smtp.host || '').slice(0, 200),
    port: Math.min(65535, Math.max(1, Number(smtp.port) || 587)),
    secure: !!smtp.secure,
    user: String(smtp.user || '').slice(0, 200),
    from: String(smtp.from || '').slice(0, 200),
  });
  if (authMethod === 'oauth2_ms') microsoftMailHost(normalized.host);
  normalized.allowPlain = authMethod !== 'oauth2_ms' && requestedAllowPlain(smtp, normalized, cur.smtp || {});
  if (authMethod === 'password' && cur.smtp?.pass && isBlankOrMaskedPass(typedPass) && !canReuseSecret(normalized, cur.smtp)) {
    throw HttpError.badRequest('Re-enter the SMTP password when changing the server or account, or when allowing an unencrypted connection', { code: 'secret_again' });
  }
  if (normalized.host) await assertSmtpHostSafe(normalized.host);
  // Keep the stored client secret when the field is blank/masked.
  const nextOauthSecret = authMethod !== 'oauth2_ms' ? '' : isBlankOrMaskedPass(smtp.oauthClientSecret)
    ? (cur.smtp?.oauthClientSecret || '')
    : String(smtp.oauthClientSecret).slice(0, 400);
  if (authMethod === 'oauth2_ms') {
    const tenant = String(smtp.oauthTenant || '').trim();
    const clientId = String(smtp.oauthClientId || '').trim();
    if (nextOauthSecret && isBlankOrMaskedPass(smtp.oauthClientSecret) &&
        (normalized.host !== cur.smtp.host || tenant !== cur.smtp.oauthTenant || clientId !== cur.smtp.oauthClientId)) {
      throw HttpError.badRequest('Re-enter the client secret when changing the server or OAuth application', { code: 'secret_again' });
    }
    if (!tenant || !clientId || !nextOauthSecret) {
      throw HttpError.badRequest('Microsoft OAuth2 needs tenant, client ID and client secret', { code: 'oauth_fields' });
    }
  }
  return {
    host: normalized.host,
    port: normalized.port,
    secure: normalized.secure,
    allowPlain: normalized.allowPlain,
    user: normalized.user,
    pass: encryptSecret(nextPassPlain),
    from: normalized.from,
    authMethod,
    oauthTenant: String(smtp.oauthTenant || '').trim().slice(0, 200),
    oauthClientId: String(smtp.oauthClientId || '').trim().slice(0, 200),
    oauthClientSecret: nextOauthSecret ? encryptSecret(nextOauthSecret) : null,
  };
}

/**
 * An empty server with nothing stored is a mistake, not a setting. Emptying a
 * stored one turns mail off, and the notification choices the form sends along
 * can be saved without a server.
 */
async function requireMailServer(next, notify) {
  if (next.host || next.authMethod !== 'password') return;
  const cur = await getMailConfig();
  if (cur.smtp.host || ['oauth2_ms', 'oauth2_delegated'].includes(cur.smtp.authMethod)) return;
  const blank = (v) => !v || (Array.isArray(v) && !v.length);
  const same = (a, b) => (blank(a) && blank(b)) || JSON.stringify(a) === JSON.stringify(b);
  const changed = notify && typeof notify === 'object'
    && Object.keys(notify).some((k) => k !== 'lastRunDate' && !same(notify[k], cur.notify[k]));
  if (next.user || next.from || !changed) throw HttpError.badRequest('SMTP host is required', { code: 'server_required' });
}

async function saveMailConfig({ smtp, notify }) {
  const sets = [];
  const params = [];
  if (smtp !== undefined) {
    const next = await prepareSmtp(smtp);
    await requireMailServer(next, notify);
    params.push(JSON.stringify(next));
    sets.push(`smtp_json = $${params.length}::jsonb`);
  }
  if (notify !== undefined) {
    if (typeof notify !== 'object' || Array.isArray(notify)) throw HttpError.badRequest('notify must be an object');
    const to = Array.isArray(notify.to)
      ? notify.to.map((e) => String(e).trim().toLowerCase()).filter(Boolean).slice(0, 20)
      : [];
    const schedule = SCHEDULE_MODES.includes(notify.schedule) ? notify.schedule : 'off';
    // `lastRunDate` is never set from the client — preserve whatever the
    // scheduler last stamped so saving settings can't re-trigger a same-day send.
    const prevNotify = (await getMailConfig()).notify;
    const hrTo = notify.hrTo === undefined ? prevNotify.hrTo : notify.hrTo;
    if (hrTo !== undefined && (!Array.isArray(hrTo) || hrTo.length > 20 ||
        hrTo.some(x => typeof x !== 'string' || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(x.trim())))) {
      throw HttpError.badRequest('Enter up to 20 valid HR recipient addresses', { code: 'recipients_invalid', max: 20 });
    }
    params.push(JSON.stringify({
      enabled: !!notify.enabled,
      to,
      lowStock: notify.lowStock !== false,
      licenseExpiry: notify.licenseExpiry !== false,
      licenseExpired: notify.licenseExpired !== false,
      eol: notify.eol !== false,
      onboarding: notify.onboarding !== false,
      handoverCompleted: !!notify.handoverCompleted,
      receiptInvite: !!(notify.receiptInvite ?? prevNotify.receiptInvite),
      receiptResults: !!(notify.receiptResults ?? prevNotify.receiptResults),
      ticketUpdates: !!notify.ticketUpdates,
      hrRequests: notify.hrRequests === undefined ? prevNotify.hrRequests !== false : !!notify.hrRequests,
      hrTo: hrTo === undefined ? undefined : hrRecipients(hrTo, [], null),
      ticketAck: notify.ticketAck !== false,
      ackUnknownSenders: !!notify.ackUnknownSenders,
      schedule,
      hour: clampInt(notify.hour, 0, 23, 8),
      weekday: clampInt(notify.weekday, 0, 6, 1),
      lastRunDate: prevNotify.lastRunDate || null,
      appUrl: notify.appUrl !== undefined ? cleanAppUrl(notify.appUrl) : (prevNotify.appUrl || ''),
    }));
    sets.push(`notify_json = $${params.length}::jsonb`);
  }
  if (!sets.length) return getMailConfig();
  await query(`UPDATE app_settings SET ${sets.join(', ')} WHERE id = 1`, params);
  return getMailConfig();
}

/** Wipe SMTP credentials and/or recipient/digest toggles back to defaults. */
async function clearMailConfig({ smtp = true, notify = true } = {}) {
  const parts = [];
  if (smtp) parts.push(`smtp_json = '{}'::jsonb`);
  if (notify) parts.push(`notify_json = '{}'::jsonb`);
  if (!parts.length) return getMailConfig();
  await query(`UPDATE app_settings SET ${parts.join(', ')} WHERE id = 1`);
  return getMailConfig();
}

function buildTransport(smtp, accessToken) {
  const n = normalizeSmtpTransport(smtp);
  const oauth = smtp.authMethod === 'oauth2_ms' || smtp.authMethod === 'oauth2_delegated';
  // OAuth2 defaults host/port to Microsoft's submission endpoint when unset.
  if (oauth && !n.host) { n.host = 'smtp.office365.com'; n.port = 587; n.secure = false; }
  if (!n.host) throw HttpError.badRequest('SMTP host is required', { code: 'server_required' });
  const port = Number(n.port) || 587;
  const secure = n.secure != null ? !!n.secure : port === 465;
  // XOAUTH2 for Microsoft (basic auth is off there); otherwise user+password.
  const auth = oauth
    ? { type: 'OAuth2', user: n.user, accessToken }
    : (n.user ? { user: n.user, pass: n.pass || '' } : undefined);
  return nodemailer.createTransport({
    host: n.host,
    port,
    secure,
    // Without implicit TLS, STARTTLS is required unless plain was chosen. A token
    // never travels in the clear.
    requireTLS: !secure && (oauth || !smtp.allowPlain),
    auth,
    // Kept short so an unreachable/misconfigured server fails fast on the
    // interactive paths (grant portal access, test email) instead of leaving
    // the UI hanging on a long TCP/greeting wait.
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
    // Prevent nodemailer from following unexpected redirects / local sockets.
    tls: { minVersion: 'TLSv1.2' },
  });
}

function mapSmtpError(err, smtp = {}) {
  const msg = String(err?.message || err || '');
  const code = err?.code || err?.responseCode;
  const response = String(err?.response || '');
  const port = Number(smtp.port) || 0;
  if (code === 'ETLS') {
    return HttpError.badRequest(
      'The SMTP server did not start an encrypted connection (STARTTLS), so nothing was sent. '
      + 'Use a port that offers TLS, or explicitly allow an unencrypted connection.'
    );
  }
  if (/Invalid login|authentication failed|535/i.test(msg + response)
    || code === 535) {
    return HttpError.badRequest(
      'SMTP authentication failed. For iCloud/Gmail use an app-specific password '
      + '(not your normal account password), then Save SMTP and try again.', { code: 'mail_auth_failed' }
    );
  }
  if (/ECONNREFUSED|ETIMEDOUT|ESOCKET|ENOTFOUND|ECONNRESET|connection timed out|Connection timeout/i.test(msg)
    || code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'EDNS') {
    if (port === 465 || smtp.secure) {
      return HttpError.badRequest(
        'Cannot reach SMTP on port 465/TLS. For iCloud use host smtp.mail.me.com, port 587, and leave “TLS (port 465)” unchecked, then Save and retry.', { code: 'server_unreachable' }
      );
    }
    return HttpError.badRequest(
      `Cannot reach SMTP server (${msg.slice(0, 120)}). Check host, port, and TLS (465 = TLS on; iCloud prefers 587 without that checkbox).`, { code: 'server_unreachable' }
    );
  }
  if (/self[- ]signed|certificate/i.test(msg)) {
    return HttpError.badRequest('SMTP TLS certificate error — check host/port or use a trusted mail server.', { code: 'tls_certificate' });
  }
  return HttpError.badRequest(`SMTP error: ${msg.slice(0, 180)}`, { code: 'mail_error', value: msg.slice(0, 180) });
}

function hasMailTransport(smtp) {
  return !!smtp.host || ['oauth2_delegated', 'oauth2_ms'].includes(smtp.authMethod);
}

async function sendMail(message,config=null){
  return require('./mailHistory').track(message,(current,meta)=>transmit(current,{...meta,config}));
}
async function retryMail(id,topic,uid,recipient){
  return require('./mailHistory').retry(id,topic,uid,transmit,recipient);
}
/** Scheduler entry: deliver queued mail that is due. */
async function drainMail(){
  return require('./mailHistory').drain(transmit);
}

/**
 * Follow the body on its way out. `onBody` runs when the server has agreed to
 * take the message and before its first byte leaves; `sent` turns true once
 * nothing is left to hand over, which is when a lost connection stops being a
 * proof that the message was not delivered.
 */
function watchBody(transport, onBody) {
  const state = { sent: false, error: null };
  transport.use?.('stream', (mail, done) => {
    mail.message.processFunc((input) => Readable.from((async function* relay() {
      try { if (onBody) await onBody(); } catch (err) { state.error = err; throw err; }
      for await (const chunk of input) yield chunk;
      state.sent = true;
    })(), { objectMode: false }));
    done();
  });
  return state;
}

/** Attach what the failure means; the text shown to people stays as it was. */
function withFailure(shown, cause, bodySent) {
  shown.failure = describeMailFailure(cause, bodySent);
  return shown;
}

/** Name lookup and token steps fail with a plain message; a passing fault is marked. */
async function beforeConnect(step) {
  try { return await step(); } catch (err) {
    const msg = String(err?.message || '');
    if (/^Could not resolve/.test(msg)) err.failure = { code: 'EDNS', temporary: true, network: true };
    else if (/^OAuth2 token endpoint unreachable|^OAuth2 token refused: HTTP (429|5\d\d)/.test(msg)) {
      err.failure = { code: 'EOAUTH', temporary: true, network: true };
    } else if (/^OAuth2/.test(msg)) err.failure = { code: 'EOAUTH', temporary: false };
    throw err;
  }
}

async function transmit({ topic, to, subject, text, html, attachments, replyTo, blindCopy = false }, { config = null, id = null, onBody = null } = {}) {
  const { smtp, companyName } = config || await getMailConfig();
  const delegated = smtp.authMethod === 'oauth2_delegated';
  const oauth = smtp.authMethod === 'oauth2_ms';
  if (!oauth && !delegated && !smtp.host) throw HttpError.badRequest('SMTP host is required — save SMTP settings first', { code: 'server_required' });
  if (oauth) {
    try { microsoftMailHost(smtp.host); }
    catch (err) { throw Object.assign(err, { failure: { code: 'MICROSOFT_HOST', temporary: false } }); }
  }
  if (smtp.host) await beforeConnect(() => assertSmtpHostSafe(smtp.host));
  let accessToken;
  let txSmtp = smtp;
  if (delegated) {
    // The "Connect mailbox" flow — token, host and address come from the shared
    // mail-OAuth connection.
    const tok = await beforeConnect(() => require('./mailOAuthService').getDelegatedToken());
    accessToken = tok.accessToken;
    txSmtp = { ...smtp, allowPlain: false, authMethod: 'oauth2_delegated', host: tok.smtpHost, port: tok.smtpPort, secure: false, user: tok.user };
  } else if (oauth) {
    if (!smtp.oauthTenant || !smtp.oauthClientId || !smtp.oauthClientSecret) {
      throw HttpError.badRequest('Microsoft OAuth2 needs tenant, client ID and client secret — set them in Integrations → Email and Save', { code: 'oauth_fields' });
    }
    accessToken = await beforeConnect(() => getMailToken({
      provider: 'microsoft', tenant: smtp.oauthTenant,
      clientId: smtp.oauthClientId, clientSecret: smtp.oauthClientSecret,
    }));
  } else {
    if (smtp.passCorrupt) {
      throw HttpError.badRequest(
        'SMTP password could not be decrypted (server secret may have changed) — re-enter the mail password in Integrations → Email and Save', { code: 'mail_password_missing' }
      );
    }
    if (smtp.user && !smtp.pass) {
      throw HttpError.badRequest('SMTP password is empty — enter your mail password (app-specific for iCloud/Gmail) and Save', { code: 'mail_password_missing' });
    }
  }
  const transport = buildTransport(txSmtp, accessToken);
  const from = txSmtp.from || txSmtp.user || `noreply@${companyName.replace(/\s+/g, '').toLowerCase()}.local`;
  const recipients = Array.isArray(to) ? to : [to];
  const body = watchBody(transport, onBody);
  const files = (Array.isArray(attachments) ? attachments : []).map(({ docId: _docId, ...a }) => a);
  let info;
  try {
    info = await transport.sendMail({
      from,
      // The same on every attempt, so a mailbox can recognise a repeat.
      ...(id ? { messageId: `<${id}@${/@([a-z0-9.-]+)/i.exec(from)?.[1] || 'itacm.local'}>` } : {}),
      ...(replyTo && replyTo !== from ? { replyTo } : {}),
      ...(blindCopy ? { bcc: recipients } : { to: recipients.join(', ') }),
      // Says a machine wrote this, so other machines do not answer it. A reply on a
      // ticket is written by a person.
      headers: topic === 'reply' ? undefined
        : { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'OOF, AutoReply' },
      subject: String(subject || '').slice(0, 200),
      text: text || '',
      html: html || undefined,
      attachments: files.length ? files : undefined,
    });
  } catch (err) {
    if (body.error) throw body.error;
    throw withFailure(mapSmtpError(err, smtp), err, body.sent);
  }
  const refused = info?.rejectedErrors || [];
  const deferred = refused.filter((e) => e.responseCode >= 400 && e.responseCode < 500 && e.recipient).map((e) => e.recipient);
  return {
    sent: true, to: recipients,
    ...(deferred.length ? { deferred } : {}),
    ...(refused.length > deferred.length ? { refused: refused.length - deferred.length } : {}),
  };
}

async function sendTestEmail(to, draft) {
  const config = await getMailConfig();
  if (draft !== undefined) config.smtp = materializeSmtp(await prepareSmtp(draft));
  const { notify, smtp, companyName } = config;
  const dest = to || (notify.to && notify.to[0]);
  if (!dest) throw HttpError.badRequest('Provide a recipient email in Recipients, then try again', { code: 'recipient_required' });
  if (!hasMailTransport(smtp)) throw HttpError.badRequest('SMTP host is required', { code: 'server_required' });
  const mail = renderEmail({
    companyName,
    eyebrow: 'SMTP configuration',
    title: 'Test message delivered',
    intro: 'Your outgoing mail settings are working. Digests and handover alerts will use this same design.',
    meta: [
      { label: 'SMTP host', value: smtp.host || '—' },
      { label: 'From', value: smtp.from || smtp.user || '—' },
      { label: 'Sent to', value: dest },
    ],
    footerNote: `${companyName} · ITACM notification test`,
  });
  return sendMail({topic:'test',
    to: dest,
    subject: `[ITACM] SMTP test — ${companyName}`,
    text: mail.text,
    html: mail.html,
  }, config);
}

function itemRows(items, mapFn) {
  return (items || []).slice(0, 25).map(mapFn).filter(Boolean);
}

async function runAlertDigest() {
  const { smtp, notify, companyName } = await getMailConfig();
  if (!notify.enabled) return { skipped: true, reason: 'notifications disabled' };
  if (!notify.to.length) return { skipped: true, reason: 'no recipients' };
  if (!hasMailTransport(smtp)) return { skipped: true, reason: 'smtp not configured' };

  const dash = await dashboardService.getDashboardStats();
  const a = dash.alerts || {};
  const sections = [];
  let count = 0;

  if (notify.licenseExpired && a.expiredLicenseCount) {
    count += a.expiredLicenseCount;
    sections.push({
      heading: `Expired licenses (${a.expiredLicenseCount})`,
      rows: itemRows(a.expiredLicenses, (x) =>
        `${x.softwareName || x.name || x.id} · ${x.expirationDate || ''}`),
    });
  }
  if (notify.licenseExpiry && a.expiringLicenseCount) {
    count += a.expiringLicenseCount;
    sections.push({
      heading: `Expiring within 30 days (${a.expiringLicenseCount})`,
      rows: itemRows(a.expiringLicenses, (x) =>
        `${x.softwareName || x.name || x.id} · ${x.expirationDate || ''}`),
    });
  }
  if (notify.lowStock && a.lowStockCount) {
    count += a.lowStockCount;
    sections.push({
      heading: `Low stock (${a.lowStockCount})`,
      rows: itemRows(a.lowStockConsumables, (x) =>
        `${x.itemName || x.name || x.id}: ${x.totalStock}/${x.minimumStockAlertLevel}`),
    });
  }
  if (notify.eol && a.eolOverdueCount) {
    count += a.eolOverdueCount;
    sections.push({
      heading: `EOL overdue (${a.eolOverdueCount})`,
      rows: itemRows(a.eolOverdue, (x) =>
        `${x.assetTag || x.id} · ${[x.brand, x.model].filter(Boolean).join(' ')}`),
    });
  }
  if (notify.onboarding && a.onboardingDueCount) {
    count += a.onboardingDueCount;
    sections.push({
      heading: `Onboarding due (${a.onboardingDueCount})`,
      rows: itemRows(a.onboardingDue, (x) =>
        `${x.employeeName || x.id} · ${x.startDate || ''}`),
    });
  }

  if (!count) return { skipped: true, reason: 'no alerts', recipients: notify.to };

  // Flatten the sections into one editable placeholder — the digest body is a
  // template now (Integrations → Email templates), so what you edit is what ships.
  const alertSummary = sections
    .map((s) => [s.heading, ...s.rows.map((r) => `  - ${r}`)].join('\n'))
    .join('\n\n') || '(no details)';
  const templates = await getEmailTemplates();
  const rendered = renderTemplate(templates.alert_digest, {
    companyName,
    alertCount: String(count),
    alertSummary,
    appUrl: appBaseUrl(notify),
  });

  const result = await sendMail({
    topic: 'digest',
    to: notify.to,
    subject: rendered.subject,
    text: rendered.bodyText,
    html: wrapHtmlBody(rendered.bodyHtml),
  });
  if (result?.queued) return { ...result, alertItems: count, recipients: notify.to };
  return { sent: true, alertItems: count, recipients: notify.to };
}

/** Stamp today's date into notify_json without disturbing the other toggles. */
async function recordDigestRun(dateStr) {
  await query(
    `UPDATE app_settings
        SET notify_json = jsonb_set(COALESCE(notify_json, '{}'::jsonb), '{lastRunDate}', to_jsonb($1::text), true)
      WHERE id = 1`,
    [dateStr]
  );
}

/**
 * Scheduler entry point — called on a fixed interval. Runs the digest only when
 * the configured daily/weekly cadence lands on this tick, then records the run
 * date first so a slow send or restart cannot double-fire the same day.
 */
async function runScheduledDigest(now = new Date()) {
  const { notify } = await getMailConfig();
  if (!shouldRunDigest(notify, now)) return { skipped: true, reason: 'not scheduled' };
  await recordDigestRun(ymd(now));
  return runAlertDigest();
}

async function notifyHandoverCompleted(receipt) {
  try {
    const { smtp, notify, companyName } = await getMailConfig();
    if (!notify.enabled || !notify.handoverCompleted || !notify.to.length || !hasMailTransport(smtp)) return;
    const emp = receipt.employee?.fullName || receipt.employee?.email || 'employee';
    const templates = await getEmailTemplates();
    const rendered = renderTemplate(templates.handover_completed, {
      companyName,
      employeeName: emp,
      itemCount: String(receipt.itemCount || 0),
      handoverId: String(receipt.handoverId || '—'),
      ackNote: receipt.ackToken
        ? 'The employee can confirm receipt in the portal.'
        : '',
      appUrl: appBaseUrl(notify),
    });
    await sendMail({
      topic: 'handover',
      to: notify.to,
      subject: rendered.subject,
      text: rendered.bodyText,
      html: wrapHtmlBody(rendered.bodyHtml),
    });
  } catch (err) {
    console.warn('[notify] handover email failed:', err.message);
  }
}

/**
 * Tell the new Owner that the instance was transferred. `credentials` is the
 * one bit the caller varies: existing accounts keep their password, freshly
 * created ones get a temporary one.
 */
async function sendOwnerTransferEmail({ to, username, credentials }) {
  const [{ companyName, notify }, templates] = await Promise.all([getMailConfig(), getEmailTemplates()]);
  const rendered = renderTemplate(templates.owner_transfer, {
    companyName,
    employeeName: username || to,
    employeeEmail: to,
    credentials: credentials || '',
    appUrl: appBaseUrl(notify),
  });
  return sendMail({
    to,
    subject: rendered.subject,
    text: rendered.bodyText,
    html: wrapHtmlBody(rendered.bodyHtml),
  });
}

async function getEmailTemplates() {
  const { rows } = await query('SELECT email_templates, language FROM app_settings WHERE id = 1');
  return mergeTemplates(rows[0]?.email_templates || {}, rows[0]?.language);
}

async function saveEmailTemplates(body = {}) {
  const { rows } = await query('SELECT email_templates FROM app_settings WHERE id = 1');
  const stored = { ...(rows[0]?.email_templates && typeof rows[0].email_templates === 'object'
    ? rows[0].email_templates
    : {}) };

  const reset = Array.isArray(body.reset) ? body.reset : [];
  for (const key of reset) {
    if (TEMPLATE_KEYS.includes(key)) delete stored[key];
  }

  for (const key of TEMPLATE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(body, key) && body[key] != null) {
      stored[key] = sanitizeTemplateInput(key, body[key]);
    }
  }

  await query(
    'UPDATE app_settings SET email_templates = $1::jsonb WHERE id = 1',
    [JSON.stringify(stored)]
  );
  return getEmailTemplates();
}

function formatOnboardingItemList(items) {
  const lines = (items || []).map((it) => {
    if (it.kind === 'asset') {
      const name = [it.brand, it.model].filter(Boolean).join(' ');
      return `- ${it.assetTag || 'Asset'}${name ? `: ${name}` : ''}`;
    }
    const meta = [it.operator, it.plan].filter(Boolean).join(' · ');
    return `- Line: ${it.phoneNumber || '—'}${meta ? ` (${meta})` : ''}`;
  });
  return lines.length ? lines.join('\n') : '(none reserved yet)';
}

async function onboardingRecipients(onboardingId) {
  const { rows: [row] } = await query(
    `SELECT e.email AS work, c.personal_email AS personal
       FROM employee_onboardings o JOIN employees e ON e.id=o.employee_id
       LEFT JOIN hr_requests r ON r.onboarding_id=o.id AND r.employee_id=e.id
         AND r.type='onboard' AND r.status='acknowledged' AND lower(r.email)=lower(e.email)
       LEFT JOIN hr_onboard_contacts c ON c.request_id=r.id
      WHERE o.id=$1 AND o.status='scheduled' AND e.status='Active'`, [onboardingId]);
  if (!row) throw HttpError.conflict('Onboarding is no longer active');
  return { personal: row.personal || null, work: row.work || null };
}

async function sendOnboardingWelcomeEmail({ onboardingId, to, extraNote } = {}) {
  const { smtp, notify } = await module.exports.getMailConfig();
  if (!hasMailTransport(smtp)) {
    throw HttpError.badRequest('SMTP host is required — save SMTP settings first', { code: 'server_required' });
  }

  // Lazy require to avoid circular dependency with onboardingService / handover notify paths.
  const onboardingService = require('./onboardingService');
  const detail = await onboardingService.getOnboarding(onboardingId);
  if (detail.status === 'cancelled' || detail.employee?.status !== 'Active') {
    throw HttpError.conflict('Onboarding is no longer active');
  }

  const { rows } = await query(
    'SELECT company_name, company_address, email_templates FROM app_settings WHERE id = 1'
  );
  const companyName = rows[0]?.company_name || 'ITACM';
  const companyAddress = rows[0]?.company_address || '';
  const templates = mergeTemplates(rows[0]?.email_templates || {});
  const tpl = templates.onboarding_welcome;

  const emp = detail.employee || {};
  const employeeName = emp.fullName || emp.full_name || 'Employee';
  const employeeEmail = emp.email || '';
  const allowed = await onboardingRecipients(onboardingId);
  if (!to || ![allowed.personal, allowed.work].includes(to)) {
    throw HttpError.badRequest('Select a registered onboarding recipient');
  }
  const recipient = to.trim().toLowerCase();
  if (!/^[^<>@,;:\s]+@[^<>@,;:\s]+\.[^<>@,;:\s]+$/.test(recipient)) throw HttpError.badRequest('Enter one recipient', { code: 'recipient_required' });
  const appUrl = appBaseUrl(notify);
  const accessInstructions = String(extraNote || '').trim() || DEFAULT_ACCESS;
  const startDate = String(detail.startDate || '').slice(0, 10);

  const rendered = renderTemplate(tpl, {
    companyName,
    companyAddress,
    employeeName,
    employeeEmail,
    startDate,
    itemList: formatOnboardingItemList(detail.items),
    appUrl,
    accessInstructions,
  });

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>`
    + `<body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#1a1a1a;max-width:640px;margin:0 auto;padding:24px">`
    + `${rendered.bodyHtml}</body></html>`;

  await module.exports.sendMail({topic:'onboarding',
    to: recipient,
    subject: rendered.subject,
    text: rendered.bodyText,
    html,
  });

  return { sent: true, sentTo: recipient, subject: rendered.subject };
}

/**
 * Email a self-service Portal user their sign-in details (URL, email, temporary
 * password). Uses the editable `portal_access` template (Integrations →
 * Templates); renderTemplate HTML-escapes every variable, so untrusted names
 * cannot inject markup.
 */
/**
 * One transactional ticket notification (reply / status change / assignment).
 * Gated on notifications being enabled AND the `ticketUpdates` toggle. Always
 * resolves (never throws) so the caller can fire-and-forget: SMTP problems and
 * a disabled feature both come back as `{ skipped }`.
 */
/**
 * Branded, table-based HTML shell wrapping an editable template's body fragment.
 * Renders a header band (company logo via CID, or the company name), a white
 * content card and a footer. `opts`: { companyName, hasLogo, address }.
 */
function templateHtml(bodyHtml, opts = {}) {
  const BRAND = '#3525cd';
  const companyName = escHtml(opts.companyName || 'ITACM');
  const brandCell = opts.hasLogo
    ? `<img src="cid:companylogo" alt="${companyName}" height="40" style="height:40px;max-width:220px;display:block;border:0;outline:none;text-decoration:none">`
    : `<div style="font-size:20px;font-weight:800;color:#ffffff;letter-spacing:.2px">${companyName}</div>`;
  const address = opts.address ? ` &middot; ${escHtml(opts.address)}` : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f4f4f9;-webkit-font-smoothing:antialiased;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f9;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 1px 2px rgba(24,23,48,.05),0 10px 28px rgba(24,23,48,.06)">
        <tr><td style="background:${BRAND};padding:22px 30px">${brandCell}</td></tr>
        <tr><td style="padding:30px 30px 12px;color:#1a1830;font-size:15px;line-height:1.65">${bodyHtml}</td></tr>
        <tr><td style="border-top:1px solid #ececf4;padding:18px 30px 24px;color:#8a889c;font-size:12px;line-height:1.6">
          <strong style="color:#6c6a80">${companyName}</strong>${address}<br>
          <span style="color:#b0aec4">Bu e-posta ITACM · IT Asset Control Pro tarafından gönderildi.</span>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

/**
 * SLA escalation. Its own template rather than a ticket_update with a different
 * {{event}} string: a breach carries facts an update does not — which leg, when
 * it was due, how late it is — and a desk wants to word that mail differently
 * from "someone replied". Returns the same {skipped, reason} shape as the other
 * senders so the caller can record WHY nothing went out.
 */
async function sendSlaBreachNotification({ to, ticketId, ticketNumber, subject, slaType, dueAt, overdueBy, priority, assigneeName, audience }) {
  try {
    if (!to) return { skipped: true, reason: 'no recipient' };
    const { notify, smtp, companyName, companyLogo, companyAddress } = await getMailConfig();
    if (!notify.enabled || !notify.ticketUpdates) return { skipped: true, reason: 'ticket notifications off' };
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'no smtp host' };
    const base = appBaseUrl(notify) || process.env.APP_URL || 'http://localhost:8000';
    const templates = await getEmailTemplates();
    const rendered = renderTemplate(templates.sla_breach, {
      companyName, ticketNumber, subject,
      slaType: slaType || 'SLA', dueAt: dueAt || '-', overdueBy: overdueBy || '-',
      priority: priority || '-', assigneeName: assigneeName || 'nobody',
      ticketUrl: ticketUrl(base, ticketId), appUrl: base,
    });
    const logo = logoAttachment(companyLogo);
    return await sendMail({topic:'sla', audience, to, subject: rendered.subject, text: rendered.bodyText,
      html: templateHtml(rendered.bodyHtml, { companyName, hasLogo: !!logo, address: companyAddress }),
      attachments: logo ? [logo] : undefined, replyTo: await intakeAddress() });
  } catch (err) {
    return { skipped: true, reason: err.message };
  }
}

/**
 * The resolution mail — the one message a requester waits for, and the only
 * moment they will ever rate the desk. It is its own template rather than a
 * ticket_update with a different {{event}} because it says something the others
 * do not: here is the answer, and here is where to tell us what you think of it.
 *
 * The rating links carry a per-ticket bearer token, so somebody with no account
 * can answer — which is the difference between a CSAT figure and an empty column.
 */
async function sendTicketResolved({ to, ticketId, ticketNumber, subject, resolutionNote, requesterName, actorName, csatToken, audience, authorId }) {
  try {
    if (!to) return { skipped: true, reason: 'no recipient' };
    const { notify, smtp, companyName, companyLogo, companyAddress } = await getMailConfig();
    if (!notify.enabled || !notify.ticketUpdates) return { skipped: true, reason: 'ticket notifications off' };
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'no smtp host' };
    const base = appBaseUrl(notify) || process.env.APP_URL || 'http://localhost:8000';
    const templates = await getEmailTemplates();
    const rendered = renderTemplate(templates.ticket_resolved, {
      companyName, ticketNumber, subject,
      requesterName: requesterName || 'there',
      actorName: actorName || 'the service desk',
      resolutionNote: String(resolutionNote || '').trim() || 'No note was left.',
      csatUrl: csatUrl(base, csatToken), ticketUrl: ticketUrl(base, ticketId), appUrl: base,
    });
    const logo = logoAttachment(companyLogo);
    return await sendMail({topic:'resolution', audience, authorId, to, subject: rendered.subject, text: rendered.bodyText,
      html: templateHtml(rendered.bodyHtml, { companyName, hasLogo: !!logo, address: companyAddress }),
      attachments: logo ? [logo] : undefined, replyTo: await intakeAddress() });
  } catch (err) {
    return { skipped: true, failed: true, reason: err.message };
  }
}

async function sendTicketNotification({ to, ticketId, ticketNumber, subject, event, actorName, snippet, audience }) {
  try {
    if (!to) return { skipped: true, reason: 'no recipient' };
    const { notify, smtp, companyName, companyLogo, companyAddress } = await getMailConfig();
    if (!notify.enabled || !notify.ticketUpdates) return { skipped: true, reason: 'ticket notifications off' };
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'no smtp host' };
    const base = appBaseUrl(notify) || process.env.APP_URL || 'http://localhost:8000';
    const templates = await getEmailTemplates();
    const rendered = renderTemplate(templates.ticket_update, {
      companyName, ticketNumber, subject, event,
      actorName: actorName || 'Someone', snippet: snippet ? `"${snippet}"` : '',
      ticketUrl: ticketUrl(base, ticketId), appUrl: base,
    });
    const logo = logoAttachment(companyLogo);
    return await sendMail({topic:'ticket', audience, to, subject: rendered.subject, text: rendered.bodyText,
      html: templateHtml(rendered.bodyHtml, { companyName, hasLogo: !!logo, address: companyAddress }),
      attachments: logo ? [logo] : undefined, replyTo: await intakeAddress() });
  } catch (err) {
    return { skipped: true, reason: err.message };
  }
}

/**
 * "We have your request" — the receipt a requester gets when their ticket is
 * opened. Its own template rather than a ticket_update with an {{event}}: this
 * is the one mail that goes to someone who may never have seen the app, so it
 * carries the number, the subject back, and a link to the ticket itself.
 *
 * Gated on `ticketAck` as well as the master ticketUpdates switch. The caller
 * decides WHO may receive it (see ackTarget in ticketService) — a sender who
 * matches nobody in the system is only written back to when the desk has opted
 * into that.
 */
async function sendTicketAck({ to, ticketId, ticketNumber, subject, requesterName, priority, audience }) {
  try {
    if (!to) return { skipped: true, reason: 'no recipient' };
    const { notify, smtp, companyName, companyLogo, companyAddress } = await getMailConfig();
    if (!notify.enabled || !notify.ticketUpdates) return { skipped: true, reason: 'ticket notifications off' };
    if (notify.ticketAck === false) return { skipped: true, reason: 'ticket acknowledgement off' };
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'no smtp host' };
    const base = appBaseUrl(notify) || process.env.APP_URL || 'http://localhost:8000';
    const templates = await getEmailTemplates();
    const rendered = renderTemplate(templates.ticket_ack, {
      companyName, ticketNumber, subject,
      requesterName: requesterName || 'there', priority: priority || 'medium',
      ticketUrl: ticketUrl(base, ticketId), appUrl: base,
    });
    const logo = logoAttachment(companyLogo);
    return await sendMail({topic:'ticket', audience, to, subject: rendered.subject, text: rendered.bodyText,
      html: templateHtml(rendered.bodyHtml, { companyName, hasLogo: !!logo, address: companyAddress }),
      attachments: logo ? [logo] : undefined, replyTo: await intakeAddress() });
  } catch (err) {
    return { skipped: true, reason: err.message };
  }
}

/**
 * Email a staff reply to the requester using the dedicated, editable ticket_reply
 * template. The subject carries [{{ticketNumber}}] so the requester's reply threads
 * straight back onto the ticket (the inbound poller reads that reference).
 */
async function sendTicketReply({ to, ticketId, ticketNumber, subject, replyText, actorName, files = [], audience, authorId }) {
  try {
    if (!to) return { skipped: true, reason: 'no recipient' };
    const { notify, smtp, companyName, companyLogo, companyAddress } = await getMailConfig();
    if (!notify.enabled || !notify.ticketUpdates) return { skipped: true, reason: 'ticket notifications off' };
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'no smtp host' };
    const base = appBaseUrl(notify) || process.env.APP_URL || 'http://localhost:8000';
    const templates = await getEmailTemplates();
    // Files posted with the reply travel with it, and are named in the body so a
    // mail client that hides attachments still shows that something came. Past
    // the budget they are named but not carried, and the ticket link is how the
    // requester gets them — better than a mail that silently loses one.
    const carried = [];
    const names = [];
    let budget = MAX_MAIL_ATTACH_BYTES;
    for (const f of files || []) {
      names.push(f.filename);
      if (!f.id || Number(f.byteSize) > budget) continue;
      try {
        const doc = await require('./documentService').getTicketDoc(f.id);
        if (!doc || !doc.buffer) continue;
        budget -= doc.buffer.length;
        carried.push({ filename: f.filename, content: doc.buffer, docId: f.id, contentType: f.mime || 'application/octet-stream' });
      } catch { /* a file that will not load must not lose the reply */ }
    }
    const rendered = renderTemplate(templates.ticket_reply, {
      companyName, ticketNumber, subject,
      actorName: actorName || 'Support', replyText: String(replyText || '').trim(),
      // The value carries its own label: the renderer has no conditionals, and a
      // paragraph reading "Attached:" with nothing after it is worse than none.
      attachmentList: names.length
        ? `Attached: ${names.join(', ')}. If your mail client does not show the file, open the ticket and download it there.`
        : '',
      ticketUrl: ticketUrl(base, ticketId), appUrl: base,
    });
    const logo = logoAttachment(companyLogo);
    // A placeholder that resolved to nothing leaves an empty paragraph and a
    // stranded blank line; neither should reach the reader.
    const bodyHtml = rendered.bodyHtml.replace(/<p[^>]*>\s*<\/p>/g, '');
    const bodyText = rendered.bodyText.replace(/\n{3,}/g, '\n\n');
    return await sendMail({topic:'reply', audience, authorId, to, subject: rendered.subject, text: bodyText,
      html: templateHtml(bodyHtml, { companyName, hasLogo: !!logo, address: companyAddress }),
      attachments: [...(logo ? [logo] : []), ...carried], replyTo: await intakeAddress() });
  } catch (err) {
    return { skipped: true, failed: true, reason: err.message };
  }
}

/**
 * Notify the pending approver(s) that a request awaits their decision. Handles
 * both single-approver and parallel steps, and a `reminder` variant used by the
 * scheduler for requests left pending too long. Best-effort: never throws.
 */
async function sendApprovalNotice(request, { reminder = false } = {}) {
  try {
    if (!request) return { skipped: true, reason: 'no request' };
    const ids = [];
    if (request.approverEmployeeId) ids.push(request.approverEmployeeId);
    if (Array.isArray(request.stepState)) {
      for (const e of request.stepState) if (e && e.status === 'pending' && e.employeeId) ids.push(e.employeeId);
    }
    if (!ids.length) return { skipped: true, reason: 'no approver' };
    const { rows } = await query('SELECT id, email FROM employees WHERE id = ANY($1)', [[...new Set(ids)]]);
    const recipients = rows.filter((r) => r.email);
    if (!recipients.length) return { skipped: true, reason: 'approver has no email' };
    const { smtp, companyName, companyLogo, companyAddress, notify, language } = await getMailConfig();
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'no smtp host' };
    const base = appBaseUrl(notify) || process.env.APP_URL || 'http://localhost:8000';
    const templates = await getEmailTemplates();
    const rendered = renderTemplate(templates.approval_request, {
      companyName,
      summary: request.summary || 'Approval needed',
      requesterName: request.requesterName || 'A requester',
      resourceRef: request.resourceRef ? ` (${request.resourceRef})` : '',
      approvalUrl: approvalUrl(base, request) || base,
      appUrl: base,
    });
    const subject = reminder ? `[${language === 'tr' ? 'Hatırlatma' : 'Reminder'}] ${rendered.subject}` : rendered.subject;
    const logo = logoAttachment(companyLogo);
    const html = templateHtml(rendered.bodyHtml, { companyName, hasLogo: !!logo, address: companyAddress });
    const results = [];
    for (const r of recipients) {
      results.push(await sendMail({ topic: 'approval', audience: request.id ? { kind: 'approver', approvalId: request.id } : undefined,
        to: r.email, subject, text: rendered.bodyText, html, attachments: logo ? [logo] : undefined }));
    }
    return { sent: results.filter(r => r?.sent).length, queued: results.filter(r => r?.queued).length };
  } catch (err) {
    return { skipped: true, reason: err.message };
  }
}

/** Email the requester that their request was approved/rejected (editable template). */
async function sendApprovalDecisionEmail(request, { decision, deciderName } = {}) {
  try {
    if (!request || !request.requesterEmployeeId) return { skipped: true, reason: 'no requester' };
    const { rows } = await query('SELECT email FROM employees WHERE id = $1', [request.requesterEmployeeId]);
    const to = rows[0] && rows[0].email;
    if (!to) return { skipped: true, reason: 'requester has no email' };
    const { smtp, companyName, companyLogo, companyAddress, notify, language } = await getMailConfig();
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'no smtp host' };
    const base = appBaseUrl(notify) || process.env.APP_URL || 'http://localhost:8000';
    const templates = await getEmailTemplates();
    // The requester reads the outcome on their own ticket. ticketUrl carries a
    // self-service login from the staff route to the same ticket on its page.
    const ticketId = request.payload && request.payload.ticketId;
    const rendered = renderTemplate(templates.approval_decision, {
      companyName,
      summary: request.summary || 'Your request',
      decision: language === 'tr' ? (decision === 'approved' ? 'onaylandı' : 'reddedildi') : (decision === 'approved' ? 'approved' : 'rejected'),
      deciderName: deciderName ? (language === 'tr' ? `Karar veren · ${deciderName}` : `Decided by ${deciderName}.`) : '',
      requestUrl: request.type === 'license_assign' ? base + '/#/zimmetlerim?section=licenses' : (request.type === 'ticket_request' && ticketId ? ticketUrl(base, ticketId) : '') || base,
      appUrl: base,
    });
    const logo = logoAttachment(companyLogo);
    return await sendMail({topic:'approval', to, subject: rendered.subject, text: rendered.bodyText,
      html: templateHtml(rendered.bodyHtml, { companyName, hasLogo: !!logo, address: companyAddress }),
      attachments: logo ? [logo] : undefined });
  } catch (err) {
    return { skipped: true, reason: err.message };
  }
}

/**
 * `tempPassword` is null for a directory-backed account: there is no password
 * to hand over, so the mail tells the person to use the one they already have.
 */
async function sendPortalAccessEmail({ to, username, tempPassword, directory = false }) {
  const [{ companyName }, templates] = await Promise.all([getMailConfig(), getEmailTemplates()]);
  const tpl = templates.portal_access;
  const appUrl = process.env.APP_URL || process.env.PUBLIC_URL || 'http://localhost:8000';

  const rendered = renderTemplate(tpl, {
    companyName,
    employeeName: username || to,
    employeeEmail: to,
    appUrl,
    // The template's {{tempPassword}} slot carries the instruction instead of a
    // secret, so a directory account gets a mail that makes sense without
    // needing a second template to drift out of sync with the first.
    tempPassword: tempPassword || (directory ? '— (kurumsal / AD parolanız · your work account password)' : ''),
  });

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>`
    + `<body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#1a1a1a;max-width:640px;margin:0 auto;padding:24px">`
    + `${rendered.bodyHtml}</body></html>`;

  return sendMail({topic:'access',
    to,
    subject: rendered.subject,
    text: rendered.bodyText,
    html,
  });
}


function hrRecipients(configured, team, actorEmail) {
  const normalize = value => String(value || '').trim().toLowerCase();
  const selected = configured.length ? configured : team;
  return [...new Set(selected.map(normalize).filter(address => address && address !== normalize(actorEmail)))];
}

async function sendHrRequestNotice(request, team = []) {
  try {
    const { smtp, notify, companyName } = await getMailConfig();
    if (!notify.enabled || !notify.hrRequests) return { skipped: true, reason: 'notifications disabled' };
    if (!hasMailTransport(smtp)) return { skipped: true, reason: 'smtp not configured' };
    // Older installations keep their configured recipients until an explicit HR list is saved.
    const configured = Array.isArray(notify.hrTo) ? notify.hrTo : (notify.to || []);
    const actor = request.createdBy && (await query('SELECT email FROM users WHERE id = $1',[request.createdBy])).rows[0];
    const recipients = hrRecipients(configured, team, actor?.email);
    if (!recipients.length) return { skipped: true, reason: 'no recipients' };

    const templates = await getEmailTemplates();
    const isOff = request && request.type === 'offboard';
    const tpl = isOff ? templates.hr_offboard_request : templates.hr_onboard_request;
    const appUrl = appBaseUrl(notify) || process.env.APP_URL || process.env.PUBLIC_URL || 'http://localhost:8000';
    const items = (request.items || []).map((it) => `- ${it.category} x${it.qty || 1}`).join('\n')
      || '(none)';
    const rendered = renderTemplate(tpl, {
      companyName,
      employeeName: request.fullName || '',
      employeeEmail: request.email || '',
      department: request.department || '—',
      eventDate: String(request.eventDate || '').slice(0, 10),
      itemList: items,
      notes: request.notes || '—',
      requestedBy: request.createdByName || 'HR',
      appUrl: request.id ? appUrl.replace(/\/+$/,'') + '/#/dashboard?hrRequest=' + encodeURIComponent(request.id) : appUrl,
      requestType: isOff ? 'offboard' : 'onboard',
    });
    const html = '<!DOCTYPE html><html><head><meta charset="utf-8"></head>'
      + '<body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#1a1a1a;max-width:640px;margin:0 auto;padding:24px">'
      + `${rendered.bodyHtml}</body></html>`;
    const result = await sendMail({topic:'hr',
      requestId: request.id,
      // A list the Owner typed is theirs to decide; a list drawn from roles is not.
      audience: configured.length ? undefined : { kind: 'readers', resource: 'hr_request' },
      to: recipients,
      blindCopy: recipients.length > 1,
      subject: rendered.subject,
      text: rendered.bodyText,
      html,
    });
    if (result?.queued || result?.skipped) return { ...result, recipients };
    return { sent: true, recipients };
  } catch (err) {
    console.warn('[notify] HR request email failed:', err.message);
    return { skipped: true, reason: err.message };
  }
}

/** Called once a mail the queue was holding has been delivered or given up on. */
async function mailSettled(message, ok, code) {
  if (message.topic === 'hr' && message.requestId) {
    await query(ok
      ? 'UPDATE hr_requests SET notified_at = now(), notify_error = NULL WHERE id = $1'
      : 'UPDATE hr_requests SET notify_error = $2 WHERE id = $1',
    ok ? [message.requestId] : [message.requestId, `Not delivered (${code})`]);
  }
  if (message.audience?.kind === 'requester') {
    await require('./ticketService').mailOutcome({
      ticketId: message.audience.ticketId, to: message.to, authorId: message.authorId, topic: message.topic,
      state: ok ? 'delivered' : 'failed', reason: code,
    });
  }
}

module.exports = { retryMail, drainMail, mailSettled,
  hrRecipients, onboardingRecipients, appBaseUrl, hasMailTransport,
  getMailConfig, saveMailConfig, clearMailConfig, sendTestEmail, runAlertDigest, runScheduledDigest, notifyHandoverCompleted, sendMail,
  getEmailTemplates, saveEmailTemplates, sendOnboardingWelcomeEmail, sendPortalAccessEmail, sendHrRequestNotice,
  sendTicketAck, sendTicketResolved, sendTicketNotification, sendTicketReply, sendSlaBreachNotification, sendApprovalNotice, sendApprovalDecisionEmail,
  sendOwnerTransferEmail,
  DEFAULT_NOTIFY, TEMPLATE_KEYS, PLACEHOLDERS, ticketUrl, csatUrl, approvalUrl, intakeAddress,
  smtpNeedsTypedPassword,
};
