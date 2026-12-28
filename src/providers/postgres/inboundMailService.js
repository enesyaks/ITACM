/**
 * Email-to-ticket (inbound). Polls an IMAP mailbox on a schedule; each unseen
 * message becomes a new ticket, or — when its subject carries an existing ticket
 * number like [REQ-1234] — a reply appended to that ticket. The sender is matched
 * to an employee by email so the ticket is raised on their behalf.
 *
 * Config (app_settings.imap_json) mirrors the SMTP pattern: the password is stored
 * encrypted and never returned to the client. Off unless `enabled` + host are set.
 */
const crypto = require('crypto');
const { pool, query } = require('./pool');
const { encryptSecret, decryptSecret } = require('../../utils/secretCrypto');
const { HttpError } = require('../../utils/httpError');
const { resolveAndAssertPublicHost, smtpAllowsPrivate } = require('../../utils/safeOutbound');
const { parseBlocklist, isBlockedSender, bulkReason, isAutomatic } = require('../../utils/mailFilter');
const { stripQuotedReply } = require('../../utils/mailQuote');
const { htmlToText, MAIL_PARSE_OPTIONS, TRUNCATED_NOTE } = require('../../utils/htmlToText');
const { sniffType, safeFilename, MAX_BYTES } = require('../../utils/uploadGuard');
const { microsoftMailHost } = require('../../utils/mailOAuth');
const { storedAllowPlain, requestedAllowPlain, canReuseSecret } = require('../../utils/mailTls');

const REF_RE = /\[((?:REQ|INC)-\d+)\]/i;
const SKIP_LOG_MAX = 25;

/** Parse a raw message, without the NUL characters PostgreSQL refuses to store. */
async function readMail(source) {
  const { simpleParser } = require('mailparser');
  // These options leave HTML-only mail without parsed.text; createFromEmail
  // reads its HTML with htmlToText(), whose time does not depend on the markup.
  const parsed = await simpleParser(source, MAIL_PARSE_OPTIONS);
  const clean = (v) => (typeof v === 'string' ? v.replaceAll('\0', '') : v);
  for (const key of ['messageId', 'subject', 'text', 'html']) parsed[key] = clean(parsed[key]);
  if (parsed.from) {
    parsed.from.text = clean(parsed.from.text);
    for (const a of parsed.from.value || []) { a.name = clean(a.name); a.address = clean(a.address); }
  }
  return parsed;
}

/** The From address, or '' when there is none a mailbox could have. */
function senderAddress(parsed) {
  const from = (parsed && parsed.from) || {};
  const addr = String((from.value && from.value[0] && from.value[0].address) || from.address || from.text || '').trim();
  return addr.length > 320 ? '' : addr;
}

/**
 * A stable identity for a message, so it is turned into a ticket at most once
 * however the mailbox treats the \Seen flag. The RFC Message-ID is used when
 * present; a message without one (rare, but some scripts omit it) falls back to
 * a hash of the fields that make it unique in practice, so two genuinely
 * different mails never collide and a re-read of the same one always matches.
 */
function mailKey(parsed, uid) {
  const mid = String((parsed && parsed.messageId) || '').trim();
  if (mid) return mid.slice(0, 512);
  const from = (parsed && parsed.from && parsed.from.text) || '';
  const subj = (parsed && parsed.subject) || '';
  const date = (parsed && parsed.date && parsed.date.toISOString && parsed.date.toISOString()) || '';
  const body = String(
    (parsed && parsed.text) || (parsed && parsed.html ? htmlToText(parsed.html) : ''),
  ).slice(0, 400);
  const h = crypto.createHash('sha256').update(`${from}\n${subj}\n${date}\n${body}`).digest('hex');
  return `sha256:${h}:${uid == null ? '' : uid}`;
}

// What a ticket description holds (ticketService cuts there, silently).
const MAX_BODY = 8000;

/** Shorten a body to `max` characters, saying so where it was cut. */
function clipBody(text, max = MAX_BODY) {
  if (text.length <= max) return text;
  const kept = text.endsWith(TRUNCATED_NOTE) ? text.slice(0, -TRUNCATED_NOTE.length) : text;
  return `${kept.slice(0, max - TRUNCATED_NOTE.length - 2).trimEnd()}\n\n${TRUNCATED_NOTE}`;
}

// How long to wait after each failed attempt, in minutes. Together about 16 hours:
// enough to sit out a database restart or a bad night, and then it is left to a person.
const RETRY_MINUTES = [0, 2, 5, 15, 30, 60, 120, 240, 480];
const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
const MAX_RETRIES_PER_POLL = 10;

// Rows the poller owes another try: a failure whose time has come, or a message
// that was being worked on when the process stopped.
const DUE = `(status = 'failed' AND retry_at <= now())
  OR (status = 'processing' AND processed_at < now() - interval '5 minutes')`;

/**
 * Claim a new message before processing it. The INSERT ... ON CONFLICT DO NOTHING
 * is atomic, so if two poll ticks ever race the same message only one gets the row
 * back and only that one opens a ticket. No row means it is already on record.
 * @returns {Promise<{workId:string, attempts:number}|null>}
 */
async function claimMail(key, uid, fromAddr, subject) {
  const { rows } = await query(
    `INSERT INTO inbound_mail_log (message_id, imap_uid, from_addr, subject, status, work_id, attempts)
     VALUES ($1, $2, $3, $4, 'processing', gen_random_uuid(), 1)
     ON CONFLICT (message_id) DO NOTHING
     RETURNING work_id AS "workId", attempts`,
    [key, Number.isFinite(uid) ? uid : null, String(fromAddr || '').slice(0, 320), String(subject || '').slice(0, 500)]
  );
  return rows[0] || null;
}

/** Take over a message already on record, if it is still in one of these states. */
async function reclaimMail(key, condition) {
  const { rows } = await query(
    `UPDATE inbound_mail_log
        SET status = 'processing', processed_at = now(), attempts = attempts + 1,
            work_id = COALESCE(work_id, gen_random_uuid())
      WHERE message_id = $1 AND (${condition})
      RETURNING work_id AS "workId", attempts`, [key]
  );
  return rows[0] || null;
}

/**
 * Record how a claimed message turned out (created / appended / skipped).
 * @returns {Promise<boolean>} whether a row was actually written — the caller
 *   uses that to decide if the message may be marked \Seen.
 */
async function finalizeMail(key, result) {
  const status = (result && result.action) || 'failed';
  const res = await query(
    `UPDATE inbound_mail_log
        SET status = $2, reason = $3, ticket_id = $4, ticket_number = $5, processed_at = now(), retry_at = NULL
      WHERE message_id = $1`,
    [key, status, (result && (result.reason || result.detail)) || null,
      (result && result.ticketId) || null, (result && result.number) || null]
  );
  return res.rowCount > 0;
}

/**
 * Record a failure; `attempts` (when given) decides if and when it is tried again.
 * A message already on record as handled stays that way.
 */
async function failMail(key, err, attempts = null) {
  const reason = ('failed: ' + ((err && err.message) || 'parse or create failed')).slice(0, 500);
  // Class 22 is the database refusing the content itself: it will refuse it again.
  const wait = attempts && !/^22/.test(String(err && err.code)) ? RETRY_MINUTES[attempts - 1] : null;
  const res = await query(
    `UPDATE inbound_mail_log
        SET status = 'failed', reason = $2, processed_at = now(), retry_at = now() + make_interval(mins => $3::int)
      WHERE message_id = $1 AND status IN ('processing', 'failed')`, [key, reason, wait ?? null]
  );
  return res.rowCount > 0;
}

/**
 * Run `fn` as the only one working on the mailbox, in any process. The lock lives
 * on a database connection, so a process that dies gives it up at once.
 * @returns {Promise<*|null>} null when somebody else kept the lock
 */
async function withMailboxLock(fn, { waitMs = 0 } = {}) {
  const LOCK = 135012;
  const conn = await pool.connect();
  const onError = () => {}; // a dropped connection must not crash the process
  conn.on('error', onError);
  let broken;
  try {
    const until = Date.now() + waitMs;
    while (!(await conn.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK])).rows[0].ok) {
      if (Date.now() >= until) return null;
      await new Promise((r) => setTimeout(r, 250));
    }
    try { return await fn(); }
    finally { await conn.query('SELECT pg_advisory_unlock($1)', [LOCK]).catch((err) => { broken = err; }); }
  } finally {
    conn.off('error', onError);
    conn.release(broken); // with an error the connection is closed, and the lock with it
  }
}

/**
 * How far the poller has read, and why that has to exist.
 *
 * The fetch used to be "every unseen message in the folder", which quietly
 * assumes the mailbox was created for the desk. Point it at a mailbox that has
 * been in use — a person's own inbox, a shared address with history — and the
 * first poll tries to turn thousands of old messages into tickets, oldest
 * first. It never gets far enough to reach today's mail, so the one thing the
 * operator is watching for (the test they just sent) never happens, and every
 * tick starts the same doomed crawl again.
 *
 * So the poller records a high-water mark and only ever looks above it. The
 * first sight of a mailbox sets the mark to what is already there — the past is
 * the past — and each poll advances it. UIDVALIDITY is stored with it: a server
 * that renumbers the mailbox invalidates the mark rather than replaying it
 * against different messages. So is the folder, so switching folders starts
 * clean.
 */
const MAX_PER_POLL = 25;

function watchOf(cfg, folder, uidValidity) {
  const w = cfg && cfg.watch;
  if (!w || w.folder !== folder || String(w.uidValidity || '') !== String(uidValidity || '')) return null;
  const uid = Number(w.uid);
  return Number.isFinite(uid) && uid >= 0 ? uid : null;
}

async function saveWatch(folder, uidValidity, uid) {
  await query(
    `UPDATE app_settings
        SET imap_json = COALESCE(imap_json, '{}'::jsonb) || jsonb_build_object('watch', $1::jsonb)
      WHERE id = 1`,
    [JSON.stringify({ folder, uidValidity: String(uidValidity || ''), uid, at: new Date().toISOString() })]
  );
}

/**
 * Mail that opened no ticket, newest first, so the operator can see why and act.
 * Failures have their own quota: a day of newsletters must not push them out.
 */
async function recentSkips() {
  const pick = (status) => query(
    `SELECT message_id, imap_uid, from_addr, subject, reason, processed_at, status, attempts, retry_at
       FROM inbound_mail_log
      WHERE status = $1
      ORDER BY processed_at DESC
      LIMIT $2`,
    [status, SKIP_LOG_MAX]
  ).then((r) => r.rows);
  const rows = (await Promise.all([pick('failed'), pick('skipped')])).flat()
    .sort((a, b) => b.processed_at - a.processed_at);
  return rows.map((r) => ({
    messageId: r.message_id, uid: r.imap_uid == null ? null : Number(r.imap_uid),
    from: r.from_addr || '', subject: r.subject || '', reason: r.reason || 'skipped',
    at: r.processed_at.toISOString(),
    status: r.status, attempts: r.attempts, retryAt: r.retry_at ? r.retry_at.toISOString() : null,
  }));
}

function clampPort(p) { return Math.min(65535, Math.max(1, Number(p) || 993)); }

// Same SSRF guard SMTP uses — an Owner-configured host must not resolve to a
// private/reserved/loopback address (metadata endpoints, internal services).
async function assertImapHostSafe(host) {
  if (!host) return;
  await resolveAndAssertPublicHost(host, { field: 'IMAP host', allowPrivate: smtpAllowsPrivate() });
}

/** Full config with the password decrypted — internal use only. */
async function getConfigRaw() {
  const { rows } = await query('SELECT imap_json FROM app_settings WHERE id = 1');
  const j = (rows[0] && rows[0].imap_json) || {};
  let pass = '';
  try { pass = j.pass ? decryptSecret(j.pass) : ''; } catch { pass = ''; }
  let oauthSecret = '';
  try { oauthSecret = j.oauthClientSecret ? decryptSecret(j.oauthClientSecret) : ''; } catch { oauthSecret = ''; }
  return {
    enabled: !!j.enabled,
    host: j.host || '',
    port: clampPort(j.port),
    secure: j.secure != null ? !!j.secure : true,
    // May run without encryption. Set by hand, or carried over from a connection
    // saved without TLS before this was a choice; the screen warns about both.
    allowPlain: storedAllowPlain(j, { secure: j.secure !== false, legacy: true }),
    user: j.user || '',
    pass,
    // How the mailbox authenticates:
    //   'password'        basic auth (the default),
    //   'oauth2_ms'       Microsoft 365 app-only (tenant/client here),
    //   'oauth2_delegated' the "Connect mailbox" flow — credentials live in the
    //                      shared mail-OAuth connection, not in this config.
    authMethod: ['oauth2_ms', 'oauth2_delegated'].includes(j.authMethod) ? j.authMethod : 'password',
    oauthTenant: j.oauthTenant || '',
    oauthClientId: j.oauthClientId || '',
    oauthClientSecret: oauthSecret,
    folder: j.folder || 'INBOX',
    defaultType: j.defaultType === 'request' ? 'request' : 'incident',
    defaultCategory: j.defaultCategory || null,
    // Trusted authserv-id (the receiving MTA's identity). Only an
    // Authentication-Results header stamped by THIS id is believed; blank ⇒ no
    // inbound message is ever treated as authenticated (fail-closed).
    authServId: j.authServId || '',
    // Senders whose mail never becomes a ticket: 'a@b.com' or a whole 'b.com'.
    blocklist: parseBlocklist(j.blocklist),
    // Opt-in: also skip newsletters/automated mail, judged by headers alone.
    // Off by default — a support inbox fed by a mailing list would trip it.
    blockBulk: !!j.blockBulk,
    // What happens to a message the bulk test catches:
    //   'skip'  no ticket at all (default, and what this setting always did),
    //   'close' a ticket recorded and closed as spam in one act — on record,
    //           never work, no SLA clock, nothing sent back to the sender.
    bulkAction: j.bulkAction === 'close' ? 'close' : 'skip',
    // Where the poller has read up to: { folder, uidValidity, uid }. Server-set,
    // never accepted from the client. See adoptWatch().
    watch: (j.watch && typeof j.watch === 'object') ? j.watch : null,
  };
}

/** Masked view for the UI — password replaced with a marker, never the value. */
async function getConfig() {
  const c = await getConfigRaw();
  return {
    ...c,
    pass: c.pass ? '********' : '', hasPass: !!c.pass,
    oauthClientSecret: c.oauthClientSecret ? '********' : '', hasOauthSecret: !!c.oauthClientSecret,
    authServId: c.authServId || '',
    // Where the poller has read up to, so the screen can say what "no new mail"
    // means rather than leaving the operator to guess.
    watch: c.watch ? { folder: c.watch.folder, uid: Number(c.watch.uid), at: c.watch.at || null } : null,
  };
}

function isBlankOrMasked(p) { return !p || /^\*+$/.test(String(p)); }

async function saveConfig(input = {}) {
  const cur = await getConfigRaw();
  const host = String(input.host || '').trim().slice(0, 200);
  const authMethod = ['oauth2_ms', 'oauth2_delegated'].includes(input.authMethod) ? input.authMethod : 'password';
  // Password auth needs a host; OAuth2 defaults the host to the provider's, so a
  // host is optional there and validated fields are the tenant/client instead.
  if (input.enabled && authMethod === 'password' && !host) {
    throw HttpError.badRequest('IMAP host is required to enable email-to-ticket', { code: 'server_required' });
  }
  // An empty form with nothing stored is a mistake; emptying a stored one turns it off.
  if (authMethod === 'password' && !host && !cur.host && !cur.enabled && (cur.authMethod || 'password') === 'password') {
    throw HttpError.badRequest('IMAP host is required', { code: 'server_required' });
  }
  if (input.enabled && authMethod === 'oauth2_ms') microsoftMailHost(host);
  if (host) await assertImapHostSafe(host);
  const next = {
    host, port: clampPort(input.port), secure: input.secure != null ? !!input.secure : true,
    user: String(input.user || '').trim().slice(0, 200),
  };
  next.allowPlain = authMethod !== 'oauth2_ms' && requestedAllowPlain(input, next, cur);
  if (authMethod === 'password' && cur.pass && isBlankOrMasked(input.pass) && host && !canReuseSecret(next, cur)) {
    throw HttpError.badRequest('Re-enter the IMAP password when changing the server or account, or when allowing an unencrypted connection', { code: 'secret_again' });
  }
  // Keep the existing secrets when their field is left blank/masked.
  const nextPass = isBlankOrMasked(input.pass) ? (cur.pass || '') : String(input.pass);
  const nextOauthSecret = isBlankOrMasked(input.oauthClientSecret)
    ? (cur.oauthClientSecret || '') : String(input.oauthClientSecret);
  if (input.enabled && authMethod === 'oauth2_ms') {
    const tenant = String(input.oauthTenant || '').trim();
    const clientId = String(input.oauthClientId || '').trim();
    if (!tenant || !clientId || !nextOauthSecret) {
      throw HttpError.badRequest('Microsoft OAuth2 needs tenant, client ID and client secret', { code: 'oauth_fields' });
    }
  }
  const stored = {
    enabled: !!input.enabled,
    ...next,
    authMethod,
    oauthTenant: String(input.oauthTenant || '').trim().slice(0, 200),
    oauthClientId: String(input.oauthClientId || '').trim().slice(0, 200),
    oauthClientSecret: nextOauthSecret ? encryptSecret(nextOauthSecret) : null,
    folder: String(input.folder || 'INBOX').trim().slice(0, 120) || 'INBOX',
    defaultType: input.defaultType === 'request' ? 'request' : 'incident',
    defaultCategory: input.defaultCategory ? String(input.defaultCategory).trim().slice(0, 120) : null,
    authServId: input.authServId != null ? String(input.authServId).trim().slice(0, 200) : (cur.authServId || ''),
    // The blocklist has its own endpoint; a save of the connection form must not
    // wipe it just because the form doesn't carry it.
    blocklist: input.blocklist != null ? parseBlocklist(input.blocklist) : cur.blocklist,
    blockBulk: input.blockBulk != null ? !!input.blockBulk : cur.blockBulk,
    bulkAction: input.bulkAction != null ? (input.bulkAction === 'close' ? 'close' : 'skip') : cur.bulkAction,
    // Server-managed, like the blocklist: saving the connection form must not
    // reset where the poller has read up to. A different folder invalidates it
    // on its own — the watermark records which folder it belongs to.
    watch: cur.watch || null,
    pass: nextPass ? encryptSecret(nextPass) : null,
  };
  await query('UPDATE app_settings SET imap_json = $1::jsonb WHERE id = 1', [JSON.stringify(stored)]);
  return getConfig();
}

/** Just the filtering rules — read/written on their own, connection untouched. */
async function getBlocklist() {
  const c = await getConfigRaw();
  return { blocklist: c.blocklist, blockBulk: c.blockBulk, bulkAction: c.bulkAction, recentSkips: await recentSkips() };
}

async function saveBlocklist(input = {}) {
  const cur = await getConfigRaw();
  const { rows } = await query('SELECT imap_json FROM app_settings WHERE id = 1');
  const stored = (rows[0] && rows[0].imap_json) || {};
  stored.blocklist = input.blocklist != null ? parseBlocklist(input.blocklist) : cur.blocklist;
  stored.blockBulk = input.blockBulk != null ? !!input.blockBulk : cur.blockBulk;
  stored.bulkAction = input.bulkAction != null ? (input.bulkAction === 'close' ? 'close' : 'skip') : cur.bulkAction;
  await query('UPDATE app_settings SET imap_json = $1::jsonb WHERE id = 1', [JSON.stringify(stored)]);
  return getBlocklist();
}

async function clearConfig() {
  await query('UPDATE app_settings SET imap_json = NULL WHERE id = 1');
  return getConfig();
}

// Lazily required so the IMAP libs never load unless the feature is used.
async function buildImapClient(cfg) {
  const { ImapFlow } = require('imapflow');
  const base = {
    logger: false,
    // A short timeout so a bad host fails fast instead of hanging the scheduler.
    socketTimeout: 20000, greetingTimeout: 12000, connectionTimeout: 12000,
  };
  // Without implicit TLS the connection has to be upgraded before anything secret
  // is sent, unless plain was explicitly chosen.
  const starttls = !cfg.secure && !cfg.allowPlain ? { doSTARTTLS: true } : {};
  if (cfg.authMethod === 'oauth2_delegated') {
    // The "Connect mailbox" flow — token, host and address come from the shared
    // mail-OAuth connection, not from this config.
    const tok = await require('./mailOAuthService').getDelegatedToken();
    return new ImapFlow({
      ...base, host: tok.imapHost, port: tok.imapPort, secure: true,
      auth: { user: tok.user, accessToken: tok.accessToken },
    });
  }
  if (cfg.authMethod === 'oauth2_ms') {
    const host = microsoftMailHost(cfg.host);
    const { getMailToken, PROVIDERS } = require('../../utils/mailOAuth');
    const accessToken = await getMailToken({
      provider: 'microsoft', tenant: cfg.oauthTenant,
      clientId: cfg.oauthClientId, clientSecret: cfg.oauthClientSecret,
    });
    return new ImapFlow({
      ...base,
      ...(cfg.secure === false ? { doSTARTTLS: true } : {}), // the token never travels in the clear
      host: host || PROVIDERS.microsoft.imapHost,
      port: cfg.port || PROVIDERS.microsoft.imapPort,
      secure: cfg.secure != null ? cfg.secure : true,
      auth: { user: cfg.user, accessToken },
    });
  }
  return new ImapFlow({
    ...base, ...starttls,
    host: cfg.host, port: cfg.port, secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
  });
}

/**
 * Resolve the config a probe (test / folder listing) should connect with.
 *
 * Shared by both so the guards below cannot drift apart in one copy: the caller
 * may only influence a whitelisted set of fields, OAuth secrets always come from
 * storage, and a stored password is reused ONLY when the destination is
 * unchanged — otherwise the secret could be aimed at a server of the caller's
 * choosing.
 */
async function resolveProbeConfig(overrides = {}) {
  const stored = await getConfigRaw();
  // Whitelist the fields a caller may override — never spread the raw body, and
  // never let a caller-specified destination inherit the stored password.
  const o = overrides || {};
  const reqMethod = o.authMethod != null ? o.authMethod : stored.authMethod;
  const authMethod = ['oauth2_ms', 'oauth2_delegated'].includes(reqMethod) ? reqMethod : 'password';
  const user = o.user != null ? String(o.user).trim() : stored.user;
  const folder = o.folder != null ? String(o.folder).trim().slice(0, 120) || 'INBOX' : stored.folder;

  let cfg;
  if (authMethod === 'oauth2_delegated') {
    // Nothing to gather — the connection supplies the token, host and address.
    cfg = { authMethod, folder };
  } else if (authMethod === 'oauth2_ms') {
    // OAuth2 secrets are never taken from the caller for a test — they always come
    // from what is stored, so a client secret can't be probed against an
    // attacker-chosen tenant. The token is sent to the server named here, so
    // that has to be one of Microsoft's.
    cfg = {
      authMethod, user, folder,
      host: microsoftMailHost(o.host != null ? o.host : stored.host),
      port: clampPort(o.port != null ? o.port : stored.port),
      secure: o.secure != null ? !!o.secure : stored.secure,
      oauthTenant: stored.oauthTenant,
      oauthClientId: stored.oauthClientId,
      oauthClientSecret: stored.oauthClientSecret,
    };
    if (cfg.host) await assertImapHostSafe(cfg.host);
    if (!cfg.oauthTenant || !cfg.oauthClientId || !cfg.oauthClientSecret) {
      throw HttpError.badRequest('Save the Microsoft OAuth2 tenant, client ID and secret before testing', { code: 'oauth_fields' });
    }
  } else {
    const host = o.host != null ? String(o.host).trim() : stored.host;
    if (!host) throw HttpError.badRequest('Enter IMAP host first', { code: 'server_required' });
    await assertImapHostSafe(host);
    cfg = {
      authMethod, host, user, folder,
      port: clampPort(o.port != null ? o.port : stored.port),
      secure: o.secure != null ? !!o.secure : stored.secure,
    };
    cfg.allowPlain = requestedAllowPlain(o, cfg, stored);
    // The stored (decrypted) password is reused ONLY when the destination is
    // unchanged and no less protected. Point the test at a different host or
    // account, or allow it to run unencrypted, and you must supply the password
    // in plaintext — otherwise the secret can't be exfiltrated.
    if (!isBlankOrMasked(o.pass)) cfg.pass = String(o.pass);
    else if (canReuseSecret(cfg, stored)) cfg.pass = stored.pass;
    else throw HttpError.badRequest('Enter the IMAP password to test a different host or account, or an unencrypted connection', { code: 'secret_again' });
  }
  return cfg;
}

const NO_TLS = 'The IMAP server does not offer an encrypted connection (STARTTLS) on this port. '
  + 'Use TLS on port 993, or explicitly allow an unencrypted connection.';

/** One line describing what a failed probe was aimed at — never any secret. */
function probeTarget(cfg) {
  return [
    `auth: ${cfg.authMethod || 'password'}`,
    `host: ${cfg.host || (cfg.authMethod === 'oauth2_delegated' ? '(connected mailbox)' : '(unset)')}`,
    `user: ${cfg.user || '(from connection)'}`,
    `folder: ${cfg.folder || 'INBOX'}`,
  ].join(' | ');
}

/**
 * The mailbox's own folder list, so the folder can be PICKED rather than typed.
 *
 * Typing it blind is how a working connection still fails: the server rejects an
 * unknown mailbox with the same "Command failed" as a bad credential, and there
 * is nothing on screen to tell the operator which of the two happened.
 */
async function listFolders(overrides = {}) {
  const cfg = await resolveProbeConfig(overrides);
  const client = await buildImapClient(cfg);
  client.on('error', () => {});
  try {
    await client.connect();
    const boxes = await client.list();
    await client.logout();
    // Only what the picker needs. `path` is the value IMAP wants; Gmail's is
    // "[Gmail]/All Mail" while its display name is just "All Mail", so both are
    // carried and the caller decides which to show.
    return {
      folders: (boxes || [])
        .filter((b) => !(b.flags && b.flags.has && b.flags.has('\\Noselect')))
        .map((b) => ({
          path: b.path,
          name: b.name || b.path,
          specialUse: b.specialUse || null,
        })),
    };
  } catch (err) {
    try { await client.close(); } catch { /* ignore */ }
    if (err && err.message) {
      console.warn('[inbound-mail] folder list failed:', err.message, '|', probeTarget(cfg),
        err.responseText ? `| server said: ${err.responseText}` : '');
    }
    if (err && err.tlsFailed) throw HttpError.badRequest(NO_TLS);
    throw HttpError.badRequest('Could not read the mailbox folder list', { code: 'imap_failed' });
  }
}

/** Verify the mailbox is reachable and the credentials work. */
async function testConnection(overrides = {}) {
  const cfg = await resolveProbeConfig(overrides);
  const client = await buildImapClient(cfg);
  // ImapFlow emits 'error' asynchronously; without a listener an unhandled
  // 'error' event crashes the whole process. Swallow it — connect() rejects too.
  client.on('error', () => {});
  try {
    await client.connect();
    const lock = await client.getMailboxLock(cfg.folder || 'INBOX');
    lock.release();
    await client.logout();
    return { ok: true };
  } catch (err) {
    try { await client.close(); } catch { /* ignore */ }
    // Generic message to the caller — don't turn the endpoint into a network
    // oracle; the detail stays in the server log.
    // "Command failed" on its own says nothing: it is what ImapFlow reports for
    // any server-side rejection, and the log did not record which auth method or
    // host produced it — so a token refused by Gmail looked identical to a wrong
    // password against a hand-typed server. None of these are secrets (the
    // password and token are never touched here), and the CALLER still gets the
    // generic message so the endpoint stays useless as a network oracle.
    if (err && err.message) {
      console.warn('[inbound-mail] test failed:', err.message, '|', probeTarget(cfg),
        err.responseText ? `| server said: ${err.responseText}` : '');
    }
    if (err && err.tlsFailed) throw HttpError.badRequest(NO_TLS);
    throw HttpError.badRequest('IMAP connection failed', { code: 'imap_failed' });
  }
}

/** Match a From-address to an active employee (raises the ticket on their behalf). */
async function employeeByEmail(email) {
  if (!email) return null;
  const { rows } = await query(
    "SELECT id, full_name FROM employees WHERE lower(email) = lower($1) AND status = 'Active' LIMIT 1",
    [String(email).trim()]
  );
  return rows[0] ? { id: rows[0].id, fullName: rows[0].full_name } : null;
}

/**
 * Is the sender's From address cryptographically authenticated? We trust only
 * what the receiving mail provider stamped in `Authentication-Results`: a
 * `dmarc=pass` proves the visible From domain is aligned and not spoofed. SPF or
 * DKIM alone don't guarantee From-alignment, so they don't count. No header (or
 * no dmarc=pass) ⇒ treated as unauthenticated. This gates whether we attribute a
 * ticket to a real employee and whether we cross-link into an existing ticket,
 * so a forged `From: ceo@company.com` can't open a ticket "as the CEO" or inject
 * a note into an arbitrary (enumerable) ticket number.
 */
function domainOf(addr) {
  const at = String(addr || '').toLowerCase().trim().split('@');
  return at.length === 2 ? at[1].replace(/[>\s]+$/, '') : '';
}

function senderIsAuthenticated(parsed, cfg) {
  // Fail closed unless an Owner has pinned the receiving MTA's authserv-id. Without
  // it we cannot tell the trusted verdict from one the sender forged into the body.
  const authServId = String((cfg && cfg.authServId) || '').toLowerCase().trim();
  if (!authServId) return false;

  const arLines = ((parsed && parsed.headerLines) || [])
    .filter((h) => h && h.key === 'authentication-results')
    .map((h) => String(h.line || ''));
  if (!arLines.length) return false;

  // Only headers actually stamped by our trusted authserv-id count. RFC 7601: the
  // receiving ADMD deletes pre-existing headers bearing ITS id, so any surviving
  // header with our id was written by us — a forged one carries a different id.
  const trusted = arLines.filter((line) => {
    const body = line.replace(/^authentication-results:\s*/i, '');
    const servId = body.split(';', 1)[0].trim().split(/\s+/)[0].toLowerCase();
    return servId === authServId;
  });
  if (!trusted.length) return false;

  const joined = trusted.join(' ; ').toLowerCase();
  if (/\bdmarc=fail\b/.test(joined)) return false;        // a real fail is a hard veto
  const pass = joined.match(/\bdmarc=pass\b/);
  if (!pass) return false;

  // Bind the verdict to the visible From: the AR header.from must equal the From
  // domain exactly (never endsWith — victim.com.attacker.ru must not match).
  const hf = joined.match(/header\.from\s*=\s*"?([^\s;"]+)/);
  const fromDomain = domainOf(senderAddress(parsed));
  if (!hf || !fromDomain) return false;
  return hf[1].replace(/[>\s]+$/, '') === fromDomain;
}

/** A second id that always comes out the same for the same piece of work. */
function derivedId(workId, label) {
  const h = crypto.createHash('sha256').update(`${workId}:${label}`).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

/** Write a comment under a fixed id; false when an earlier attempt already did. */
async function writeComment(id, ticketId, author, body, { staffOnly = false } = {}) {
  const res = await query(
    `INSERT INTO ticket_comments (id, ticket_id, author_user_id, author_name, body, internal, staff_only)
     VALUES ($1, $2, NULL, $3, $4, $5, $5) ON CONFLICT (id) DO NOTHING`,
    [id, ticketId, author, body, staffOnly]
  );
  return res.rowCount > 0;
}

/**
 * May this sender add to that ticket by email?
 *
 * Knowing its number is not enough: numbers are sequential, and a passing DMARC
 * check only proves the sender is who they say, not that the ticket is theirs.
 * Allowed are the person who raised it (also unverified, which the reply then
 * says), and with a verified address whoever the ticket is waiting on for
 * approval and staff who can open it. Being its assignee is not enough by itself.
 */
async function mayReply(ticketId, fromAddr, authenticated) {
  if (!fromAddr) return false;
  const { rows: [who] } = await query(
    `SELECT EXISTS (SELECT 1 FROM employees e WHERE e.id = t.requester_employee_id AND lower(e.email) = lower($2))
              OR lower(t.requester_email) = lower($2) AS requester,
            EXISTS (SELECT 1 FROM approval_requests ar JOIN employees e ON lower(e.email) = lower($2)
                     WHERE ar.id = t.approval_request_id AND (ar.approver_employee_id = e.id
                       OR ar.step_state @> jsonb_build_array(jsonb_build_object('employeeId', e.id)))) AS approver
       FROM tickets t WHERE t.id = $1`,
    [ticketId, fromAddr]
  );
  if (!who) return false;
  if (who.requester) return true;
  if (!authenticated) return false;
  if (who.approver) return true;
  const { rows: [user] } = await query(
    `SELECT id AS uid, email, role, permission_group_id AS "permissionGroupId"
       FROM users WHERE lower(email) = lower($1) AND status = 'Active'`, [fromAddr]
  );
  return !!user && require('./permissionService').checkPermission(user, 'ticket', 'read');
}

/**
 * Turn one parsed email into a ticket action. Pure of IMAP — fully unit-testable.
 * `parsed`: { from, subject, text, headerLines }. Returns { action, ticketId, number }.
 *
 * `opts.force` skips the blocklist and bulk filters — used by release(), where an
 * operator has decided a refused message should become a ticket after all.
 * `opts.workId` is the id the ticket or reply is written under. Called again with
 * the same one, it completes what is there instead of writing a second.
 */
async function createFromEmail(parsed, cfg, opts = {}) {
  const ticketService = require('./ticketService');
  const conf = cfg || (await getConfigRaw());
  const workId = opts.workId || crypto.randomUUID();
  const fromAddr = senderAddress(parsed);
  const fromName = (parsed && parsed.from && ((parsed.from.value && parsed.from.value[0] && parsed.from.value[0].name) || '')) || fromAddr || 'E-posta';
  const subjectRaw = String((parsed && parsed.subject) || '').trim();
  const subject = cleanSubject(subjectRaw);
  // Prefer the real text/plain part. For HTML-only mail, derive readable text
  // with our bounded, linear-time extractor (see utils/htmlToText).
  const rawBody = String(
    (parsed && parsed.text) || (parsed && parsed.html ? htmlToText(parsed.html) : ''),
  ).trim();
  const orPlaceholder = (text) => text || (parsed && parsed.html ? '(HTML e-posta)' : '');

  const earlier = await writtenEarlier(workId);
  if (earlier) return complete(earlier, parsed, { workId, fromName, fromAddr });

  // Filtering, before anything is written. The explicit list wins first — it is
  // a person's stated intent — and the bulk test only runs when switched on.
  // Both merely decline to open a ticket; the reason is returned so the poller
  // can record why. `force` bypasses both, for a deliberate release.
  if (!opts.force && isBlockedSender(fromAddr, conf.blocklist)) {
    return { action: 'skipped', reason: 'blocked', from: fromAddr };
  }
  // Bulk mail: either it never becomes a ticket, or it becomes one that is
  // already shut. The second exists because "skipped" leaves nothing to look at
  // — an operator asking "did that supplier's mail arrive?" had only the skip
  // log — while a normal ticket would start an SLA clock over a newsletter.
  let junk = null;
  if (!opts.force && conf.blockBulk) {
    const bulk = bulkReason(parsed);
    if (bulk) {
      if (conf.bulkAction !== 'close') {
        return { action: 'skipped', reason: 'bulk', detail: bulk, from: fromAddr };
      }
      junk = { reason: bulk };
    }
  }

  // Anti-spoofing gate: only a DMARC-authenticated From (verified against the
  // Owner-pinned authserv-id) is trusted for identity.
  const authenticated = senderIsAuthenticated(parsed, conf);

  // A designated system actor for created_by (the email intake, an Owner/Admin).
  const sys = (await query("SELECT id, username, email FROM users WHERE role IN ('Owner','Admin') ORDER BY role LIMIT 1")).rows[0];
  if (!sys) return { action: 'skipped', reason: 'no system user' };
  const sysUser = { uid: sys.id, username: 'E-posta', email: sys.email };

  // A referenced ticket in the subject ([REQ-1234]/[INC-1234]) — a reply to an
  // existing ticket. From someone with no business on it, it is a new request:
  // nothing about the other ticket, not even that it exists, is said on theirs.
  const m = subjectRaw.match(REF_RE);
  const related = m ? (await query(
    'SELECT id, number FROM tickets WHERE upper(number) = $1 LIMIT 1', [m[1].toUpperCase()]
  )).rows[0] || null : null;
  if (related && await mayReply(related.id, fromAddr, authenticated)) {
    // Every client answers by quoting what it answers, so an untrimmed reply
    // pastes the whole thread — our own footer included — back into the ticket on
    // every round. Keep the original when trimming would leave nothing: a reply
    // that is only a quote is still evidence, and a person can read it.
    const text = orPlaceholder(clipBody(stripQuotedReply(rawBody) || rawBody));
    const note = authenticated ? '' : `\n\n— ⚠ Gönderen doğrulanmadı (${fromAddr}).`;
    const body = `${text}${note}`.trim() || '(boş yanıt)';
    await writeComment(workId, related.id, String(fromName).slice(0, 200), body);
    return complete({ action: 'appended', ticketId: related.id, number: related.number, body }, parsed,
      { workId, fromName, fromAddr });
  }

  // Match the sender to a real employee by From: address so ticket notifications
  // reach the person who wrote in — an unmatched ticket notifies nobody, which is
  // what left every inbound request silent.
  //
  // Matching does NOT imply the identity was proven. When the sender is not
  // DMARC-authenticated the From: could be spoofed, so the ticket keeps a visible
  // flag: the desk sees the address was matched, not verified. The attribution
  // only routes notifications; it grants no trust.
  const asEmployee = await employeeByEmail(fromAddr);
  const unverifiedNote = authenticated ? '' : `\n\n— ⚠ Gönderen kimliği doğrulanamadı (${fromAddr}); talep eden e-posta adresiyle eşlendi, doğrulanmadı.`;
  // The warning comes last and createTicket() cuts at MAX_BODY, so the body makes
  // room for it: a long mail must not push it out. The body is kept whole, quotes
  // included: in a forwarded mail the quote is the request.
  const description = `${clipBody(orPlaceholder(rawBody), MAX_BODY - unverifiedNote.length)}${unverifiedNote}`.trim();
  const created = await ticketService.createTicket(
    { type: conf.defaultType, subject, description, category: conf.defaultCategory || undefined },
    sysUser,
    { asEmployee, source: 'email', senderEmail: fromAddr, junk, operationId: workId, acknowledge: !isAutomatic(parsed) }
  );
  if (related && !junk) {
    await writeComment(derivedId(workId, 'related'), created.id, 'E-posta girişi',
      `Gönderen konuda ${related.number} numarasını yazdı ama o talebe yazma hakkı yok; bu yüzden yeni talep açıldı.`, { staffOnly: true });
    // Written on the other ticket only for an authenticated sender: its number can
    // be guessed, so an unauthenticated one must not be able to drive it.
    if (authenticated) {
      await writeComment(derivedId(workId, 'mention'), related.id, 'E-posta girişi',
        `${fromName} tarafından ilgili yeni ticket açıldı: ${created.number}`, { staffOnly: true });
      await query('UPDATE tickets SET updated_at = now() WHERE id = $1', [related.id]);
    }
  }
  const result = await complete({ action: 'created', ticketId: created.id, number: created.number, junk: !!junk },
    parsed, { workId, fromName, fromAddr });
  return { ...result, reason: junk ? 'bulk' : undefined, detail: junk ? junk.reason : undefined,
    senderAuthenticated: authenticated, requesterMatched: !!asEmployee, relatedTo: related ? related.number : null };
}

function cleanSubject(raw) {
  return String(raw || '').replace(/^\s*(re|fwd?|aw|ynt|iletme?):\s*/gi, '').trim() || '(konusuz)';
}

/** What an earlier attempt under this id already wrote, if anything. */
async function writtenEarlier(workId) {
  const { rows: [ticket] } = await query('SELECT id, number, resolution_code FROM tickets WHERE id = $1', [workId]);
  if (ticket) return { action: 'created', ticketId: ticket.id, number: ticket.number, junk: ticket.resolution_code === 'spam' };
  const { rows: [reply] } = await query(
    'SELECT t.id, t.number, c.body FROM ticket_comments c JOIN tickets t ON t.id = c.ticket_id WHERE c.id = $1', [workId]
  );
  return reply ? { action: 'appended', ticketId: reply.id, number: reply.number, body: reply.body } : null;
}

/**
 * Everything that follows the ticket or reply itself: its files, and telling the
 * desk about a reply. Safe to run again after an attempt that stopped halfway.
 */
async function complete({ body, ...result }, parsed, { workId, fromName, fromAddr }) {
  const { ticketId } = result;
  const reply = result.action === 'appended';
  const author = String(fromName || fromAddr || 'E-posta').slice(0, 200);
  const { attached, dropped } = await saveAttachments(parsed, { ticketId, commentId: reply ? workId : null, author });
  if (dropped.length) {
    // On the ticket and not in a log: only the sender can send the file again, and
    // only the desk can ask for it.
    const shown = dropped.slice(0, 30).map((d) => `• ${d.name} — ${d.reason}`);
    if (dropped.length > shown.length) shown.push(`• ve ${dropped.length - shown.length} ek daha`);
    await writeComment(derivedId(workId, 'files'), ticketId, 'E-posta girişi',
      `⚠ E-postadaki şu ekler kaydedilemedi:\n${shown.join('\n')}`);
  }
  if (reply) {
    // A requester reply does not satisfy the response SLA, so first_response_at is
    // deliberately left alone — only the ticket's activity time moves.
    await query('UPDATE tickets SET updated_at = now() WHERE id = $1', [ticketId]);
    // An out-of-office answer is on the ticket, but it is not the requester answering.
    if (!isAutomatic(parsed)) {
      await require('./ticketService').continueAfterReply(ticketId, { username: fromName || fromAddr, email: fromAddr });
    }
    // Use the same assignment lookup, self-notification rules and record links
    // as the employee portal. Never send an acknowledgement for a reply.
    require('./ticketService').notifyInboundReply({ id: ticketId, actorName: fromName || fromAddr, actorEmail: fromAddr, body });
  }
  return { ...result, attached, dropped: dropped.length };
}

/** Part of the message itself (a logo in the text, a digital signature), not a file somebody attached. */
function isEmbedded(a, html) {
  if (a.related || /^application\/(x-)?(pkcs7|pgp)-signature$/i.test(a.contentType || '')) return true;
  return a.contentDisposition === 'inline' && !!a.cid && String(html || '').includes(`cid:${a.cid}`);
}

/**
 * Keep the files a mail carried, under the rules of every other upload: PDF, PNG,
 * JPEG or WebP by content, at most 8 MB, scanned. Files saved by an earlier
 * attempt are recognised and not saved twice.
 * @returns {Promise<{attached:number, dropped:Array<{name:string, reason:string}>}>}
 */
async function saveAttachments(parsed, { ticketId, commentId, author }) {
  const files = (Array.isArray(parsed && parsed.attachments) ? parsed.attachments : [])
    .filter((a) => a && !isEmbedded(a, parsed.html));
  const dropped = [];
  let attached = 0;
  if (!files.length) return { attached, dropped };
  const saved = (await query(
    `SELECT filename || ':' || byte_size AS key FROM ticket_documents
      WHERE ticket_id = $1 AND comment_id IS NOT DISTINCT FROM $2::uuid AND uploaded_by IS NULL AND storage_path IS NOT NULL`,
    [ticketId, commentId]
  )).rows.map((r) => r.key);
  let scannerDown = false;
  for (const a of files) {
    const buf = a.content;
    const drop = (reason) => dropped.push({
      name: String(a.filename || '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 120) || '(adsız dosya)', reason,
    });
    if (!Buffer.isBuffer(buf) || !buf.length) { drop('dosya boş'); continue; }
    if (buf.length > MAX_BYTES) { drop('8 MB sınırından büyük'); continue; }
    const mime = sniffType(buf);
    if (!mime) { drop('dosya türü kabul edilmiyor (yalnız PDF, PNG, JPEG, WebP)'); continue; }
    const filename = safeFilename(a.filename, /\.jpg$/i.test(a.filename || '') ? 'jpg' : mime.split('/')[1]);
    const before = saved.indexOf(`${filename}:${buf.length}`);
    if (before !== -1) { saved.splice(before, 1); attached++; continue; }
    try {
      if (scannerDown) { drop('virüs taraması yapılamadı'); continue; }
      await require('../../utils/uploadScanner').scanBuffer(buf);
      await require('./documentService').saveTicketDoc({
        ticketId, filename, mime, buffer: buf, uploadedByName: author, internal: false, staffOnly: false, commentId,
      });
      attached++;
    } catch (err) {
      const code = err && err.details && err.details.code;
      // Each attempt can take 15 seconds; with many files that would hold up all mail.
      if (code === 'scan_unavailable') scannerDown = true;
      if (!code) console.warn('[inbound-mail] attachment not stored:', err && err.message);
      drop(code === 'upload_blocked' ? 'virüs taramasında engellendi'
        : code === 'scan_unavailable' ? 'virüs taraması yapılamadı' : 'depolama hatası');
    }
  }
  return { attached, dropped };
}

/**
 * Did the version before migration 135 finish this message without recording it?
 * It wrote tickets under ids nobody kept, so look for what it would have written:
 * same sender and subject (or same reply), at that time, on no other mail's record.
 */
async function writtenBeforeUpgrade(row, parsed) {
  const around = "BETWEEN $1::timestamptz - interval '10 minutes' AND $1::timestamptz + interval '10 minutes'";
  const { rows: [ticket] } = await query(
    `SELECT t.id, t.number FROM tickets t
      WHERE t.created_at ${around} AND lower(t.requester_email) = lower($2) AND t.subject = $3
        AND NOT EXISTS (SELECT 1 FROM inbound_mail_log l WHERE l.ticket_id = t.id)
      ORDER BY t.created_at LIMIT 1`,
    [row.processed_at, senderAddress(parsed), cleanSubject(String(parsed.subject || '').trim()).slice(0, 300)]
  );
  if (ticket) return { action: 'created', ticketId: ticket.id, number: ticket.number };
  const ref = String(parsed.subject || '').match(REF_RE);
  if (!ref) return null;
  const raw = String(parsed.text || htmlToText(parsed.html)).trim();
  const start = (stripQuotedReply(raw) || raw).slice(0, 100);
  const { rows: [reply] } = start ? await query(
    `SELECT t.id, t.number FROM ticket_comments c JOIN tickets t ON t.id = c.ticket_id
      WHERE upper(t.number) = $2 AND c.author_user_id IS NULL AND NOT c.internal
        AND c.created_at ${around} AND left(c.body, length($3)) = $3 LIMIT 1`,
    [row.processed_at, ref[1].toUpperCase(), start]
  ) : { rows: [] };
  return reply ? { action: 'appended', ticketId: reply.id, number: reply.number } : null;
}

/** Is what the mailbox returned for this uid still the message on record? */
function isSameMail(row, parsed, uid, folder) {
  const id = row.message_id;
  if (id === `uid:${folder}:${uid}` || mailKey(parsed, uid) === id) return true;
  // Without a Message-ID the key covers the text, whose extraction may have changed.
  return id.startsWith('sha256:') && id.endsWith(`:${uid}`)
    && senderAddress(parsed) === row.from_addr && String(parsed.subject || '').slice(0, 500) === row.subject;
}

/**
 * Try again what failed or was interrupted. Works from the log, not from the
 * high-water mark, so a message that keeps failing holds up no other mail.
 */
async function retryDue(client, cfg, folder, tally) {
  const { rows } = await query(
    `SELECT message_id, imap_uid, from_addr, subject, attempts, work_id, processed_at
       FROM inbound_mail_log WHERE ${DUE} ORDER BY processed_at LIMIT ${MAX_RETRIES_PER_POLL}`
  );
  for (const row of rows) {
    const key = row.message_id;
    const giveUp = async (why) => { tally.failed++; await failMail(key, new Error(why)); };
    if (row.imap_uid == null) { await giveUp('no mailbox id on record'); continue; }
    // Only reachable for a message that stops the process every time it is read.
    if (row.attempts >= MAX_ATTEMPTS) { await giveUp('interrupted on every attempt'); continue; }
    const uid = Number(row.imap_uid);
    const msg = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
    const parsed = msg && msg.source ? await readMail(msg.source).catch(() => null) : null;
    if (!parsed || !isSameMail(row, parsed, uid, folder)) {
      await giveUp('the message is no longer in the mailbox folder');
      continue;
    }
    let claim = null;
    try {
      const before = row.work_id ? null : await writtenBeforeUpgrade(row, parsed);
      claim = await reclaimMail(key, DUE);
      if (!claim) continue;
      await recordResult(key, before || await createFromEmail(parsed, cfg, { workId: claim.workId }), tally);
    } catch (err) {
      tally.failed++;
      console.error('[inbound-mail] retry failed:', `uid=${uid}`, err.message);
      if (claim) await failMail(key, err, claim.attempts); // otherwise it is simply still due
    }
  }
}

async function recordResult(key, r, tally) {
  await finalizeMail(key, r);
  if (r.action === 'created') { if (r.junk) tally.filtered++; else tally.created++; }
  else if (r.action === 'appended') tally.appended++;
  else if (r.action === 'skipped' && (r.reason === 'blocked' || r.reason === 'bulk')) tally.filtered++;
}

/**
 * Connect, process what has arrived since the last poll, mark it seen. Bounded
 * by MAX_PER_POLL so one tick cannot run for an hour; anything left over is
 * picked up by the next one. Returns a summary.
 */
async function poll() {
  const result = await withMailboxLock(pollMailbox);
  // Another poll is reading the mailbox right now; it does this one's work.
  return result || { created: 0, appended: 0, failed: 0, filtered: 0, duplicate: 0, capped: false, busy: true };
}

async function pollMailbox() {
  const cfg = await getConfigRaw();
  // Delegated auth carries host + account in the shared connection, not here.
  // App-only defaults its host to the provider's. Only password auth needs both
  // host and user set locally.
  if (!cfg.enabled) return { skipped: true, reason: 'disabled' };
  if (cfg.authMethod === 'password' && (!cfg.host || !cfg.user)) return { skipped: true, reason: 'disabled' };
  if (cfg.authMethod === 'oauth2_ms' && !cfg.user) return { skipped: true, reason: 'disabled' };
  if (cfg.authMethod === 'oauth2_ms') microsoftMailHost(cfg.host);
  try { await assertImapHostSafe(cfg.host); }
  catch (err) { return { skipped: true, reason: 'unsafe host: ' + (err.message || 'blocked') }; }
  const client = await buildImapClient(cfg);
  client.on('error', () => {}); // never let an async 'error' event crash the scheduler tick
  const folder = cfg.folder || 'INBOX';
  const tally = { created: 0, appended: 0, failed: 0, filtered: 0, duplicate: 0 };
  let highest = 0; let capped = false;
  try {
    await client.connect();
    const lock = await client.getMailboxLock(folder);
    try {
      const box = client.mailbox || {};
      const uidValidity = String(box.uidValidity || '');
      const mark = watchOf(cfg, folder, uidValidity);
      if (mark === null) {
        // First sight of this mailbox. Adopt what is in it as history and start
        // watching from here, rather than ticketing a backlog nobody asked for.
        const from = Math.max(0, Number(box.uidNext || 1) - 1);
        await saveWatch(folder, uidValidity, from);
        await client.logout();
        console.log('[inbound-mail] now watching', folder, `from uid ${from};`,
          `${box.exists || 0} existing message(s) left alone. New mail from now on becomes a ticket.`);
        return { created: 0, appended: 0, failed: 0, filtered: 0, duplicate: 0, adopted: { folder, fromUid: from, existing: box.exists || 0 } };
      }
      await retryDue(client, cfg, folder, tally);
      // Ask which messages are new, then fetch them ONE AT A TIME.
      //
      // Not a `for await (... client.fetch(...))` loop: imapflow streams a fetch
      // over the connection and forbids any other IMAP command until it is
      // exhausted ("otherwise you will end up in a deadloop", per its own docs).
      // The loop marked each message \Seen as it went, which killed the
      // connection mid-poll — "Connection not available" — and lost everything
      // after that point. Every command here is issued between fetches instead.
      //
      // `mark+1:*` and NOT "unseen": above the mark every message is new to the
      // desk whether or not somebody has opened it in the mail client, and the
      // log still guarantees each becomes a ticket at most once. A mail read in
      // Gmail before the tick ran used to vanish silently; it no longer can.
      const found = await client.search({ uid: `${mark + 1}:*` }, { uid: true });
      // A UID range whose start is past the end of the mailbox comes back as the
      // LAST message — `*` is the highest UID and servers normalise the range —
      // so an untouched mailbox would re-deliver its newest message every tick.
      // Anything at or below the mark is not new.
      const fresh = (found || []).map(Number).filter((u) => Number.isFinite(u) && u > mark).sort((a, b) => a - b);
      capped = fresh.length > MAX_PER_POLL;
      for (const uid of fresh.slice(0, MAX_PER_POLL)) {
        const msg = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
        if (!msg || !msg.source) continue; // deleted between the search and now
        let key = null;
        let claim = null;
        // Nothing is consumed until it is recorded. Both the \Seen flag and the
        // high-water mark move only for a message that left a row in
        // inbound_mail_log saying what happened to it — a parse that throws
        // before a key exists, or a database that is down, leaves the mail where
        // it is for the next tick rather than stepping over it silently.
        let recorded = false;
        try {
          const parsed = await readMail(msg.source);
          key = mailKey(parsed, uid);
          // Durable de-dup: claim the message first. If we do not win the claim it
          // is already on record — handled, or waiting for retryDue() — so the \Seen
          // flag failing to stick can no longer make it re-open the same ticket.
          claim = await claimMail(key, uid, senderAddress(parsed), parsed.subject || '');
          if (!claim) tally.duplicate++;
          else await recordResult(key, await createFromEmail(parsed, cfg, { workId: claim.workId }), tally);
          recorded = true;
        } catch (err) {
          tally.failed++;
          console.error('[inbound-mail] message failed:', `uid=${uid}`, err && err.message);
          try {
            // A parse can die before the message is able to identify itself, and
            // the claim itself can fail. Either way fall back to the mailbox's own
            // identifier, so the operator still gets a row to point at — a message
            // that disappears without a trace is the one nobody can debug.
            const logKey = key || `uid:${folder}:${uid}`;
            if (!claim) await claimMail(logKey, uid, '', '');
            // Unreadable stays unreadable; anything after that may be temporary.
            recorded = await failMail(logKey, err, key ? (claim ? claim.attempts : 1) : null);
          } catch { /* leave it unread so the next tick retries it */ }
        }
        if (recorded) {
          // The mark only advances over messages that left a record, so a message
          // the database refused is retried on the next tick instead of being
          // stepped over and lost. It is written per message rather than at the
          // end of the run: a connection that drops halfway through must not
          // throw away the work already done — that is what made the poll open
          // one ticket and then never advance past it.
          if (uid > highest) {
            highest = uid;
            await saveWatch(folder, uidValidity, highest);
          }
          try { await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }); } catch { /* best-effort */ }
        } else {
          // The mark is one number: going on would carry it past this message.
          break;
        }
      }
    } finally { lock.release(); }
    await client.logout();
  } catch (err) {
    // The poll's own failure used to be the one thing it never said out loud:
    // it returned {skipped} and the operator saw a request that succeeded and
    // did nothing.
    console.error('[inbound-mail] poll failed:', err.message,
      `| folder: ${folder} | auth: ${cfg.authMethod}`);
    try { await client.close(); } catch { /* ignore */ }
    return { skipped: true, reason: err.message };
  }
  // A poll that opens nothing is the normal case and the confusing one: it only
  // looks above the high-water mark, and a message is claimed durably the first
  // time it is seen, so "nothing happened" can mean no new mail arrived, it was
  // filtered, or it was handled on an earlier tick. The counters distinguish
  // those and were previously visible nowhere.
  const { created, appended, failed, filtered, duplicate } = tally;
  const scanned = created + appended + failed + filtered + duplicate;
  console.log('[inbound-mail] poll:', `scanned=${scanned}`, `created=${created}`,
    `appended=${appended}`, `filtered=${filtered}`, `duplicate=${duplicate}`, `failed=${failed}`,
    `| folder: ${folder} | up to uid ${highest || 'unchanged'}${capped ? ` (capped at ${MAX_PER_POLL}, more waiting)` : ''}`);
  return { created, appended, failed, filtered, duplicate, capped };
}

/**
 * Turn a message a filter skipped, or one that failed, into a ticket after all.
 * Re-fetches it from the mailbox by the UID on record, then processes it with the
 * filters bypassed. Fails cleanly if the message is gone (UID reused after a
 * UIDVALIDITY change, or the mail deleted) rather than opening a wrong ticket.
 */
async function release(messageId) {
  const id = String(messageId || '').trim();
  if (!id) throw HttpError.badRequest('messageId is required');
  const result = await withMailboxLock(() => releaseMail(id), { waitMs: 15000 });
  if (!result) throw HttpError.conflict('The mailbox is being read right now. Try again in a moment');
  return result;
}

async function releaseMail(id) {
  const { rows } = await query(
    'SELECT message_id, imap_uid, from_addr, subject, status, work_id, processed_at FROM inbound_mail_log WHERE message_id = $1', [id]
  );
  const row = rows[0];
  if (!row) throw HttpError.notFound('No such message');
  if (!['skipped', 'failed'].includes(row.status)) throw HttpError.badRequest('This message was not skipped and did not fail, so there is nothing to release');
  if (row.imap_uid == null) throw HttpError.badRequest('This message has no stored mailbox id and cannot be re-fetched');

  const cfg = await getConfigRaw();
  const configured = cfg.enabled && (
    cfg.authMethod === 'oauth2_delegated'
    || (cfg.authMethod === 'oauth2_ms' && cfg.user)
    || (cfg.authMethod === 'password' && cfg.host && cfg.user)
  );
  if (!configured) throw HttpError.badRequest('Email-to-ticket is not configured', { code: 'server_required' });
  if (cfg.authMethod === 'oauth2_ms') microsoftMailHost(cfg.host);
  await assertImapHostSafe(cfg.host);
  const client = await buildImapClient(cfg);
  client.on('error', () => {});
  const folder = cfg.folder || 'INBOX';
  const uid = Number(row.imap_uid);
  let source = null;
  try {
    await client.connect();
    const lock = await client.getMailboxLock(folder);
    try {
      // fetchOne, not a fetch iterator: one message, and the command is finished
      // before anything else touches the connection.
      const msg = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
      source = msg && msg.source;
    } finally { lock.release(); }
    await client.logout();
  } catch (err) {
    try { await client.close(); } catch { /* ignore */ }
    throw HttpError.badGateway('Could not reach the mailbox: ' + (err.message || 'error'));
  }
  let parsed = null;
  try { parsed = source && await readMail(source); }
  catch (err) { throw HttpError.badRequest('The message cannot be read: ' + err.message); }
  if (!parsed || !isSameMail(row, parsed, uid, folder)) throw HttpError.notFound('The message is no longer in the mailbox');

  const before = row.status === 'failed' && !row.work_id ? await writtenBeforeUpgrade(row, parsed) : null;
  const claim = await reclaimMail(id, "status IN ('skipped', 'failed')");
  if (!claim) throw HttpError.conflict('This message is already being processed');
  try {
    const r = before || await createFromEmail(parsed, cfg, { force: true, workId: claim.workId });
    await finalizeMail(id, r);
    return r;
  } catch (err) {
    await failMail(id, err).catch(() => {}); // a person is on it: no automatic retry
    throw err;
  }
}

module.exports = {
  getConfig, getConfigRaw, saveConfig, clearConfig, testConnection, listFolders, createFromEmail, poll,
  getBlocklist, saveBlocklist, recentSkips, release, mailKey,
};
