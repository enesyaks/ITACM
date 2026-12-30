/* API client + auth/session handling (local JWT). */
'use strict';

const TOKEN_KEY = 'itacm_token';
const PROFILE_KEY = 'itacm_profile';
const REMEMBER_PREF_KEY = 'itacm_remember_me';

function readStored(key) {
  try {
    const local = localStorage.getItem(key);
    if (local != null) return { value: local, remembered: true };
  } catch { /* ignore */ }
  try {
    const sess = sessionStorage.getItem(key);
    if (sess != null) return { value: sess, remembered: false };
  } catch { /* ignore */ }
  return { value: null, remembered: false };
}

const _bootToken = readStored(TOKEN_KEY);
const _bootProfile = readStored(PROFILE_KEY);

const Auth = {
  token: _bootToken.value || null,
  profile: (() => {
    try { return JSON.parse(_bootProfile.value || 'null'); } catch { return null; }
  })(),
  /** True when the session was stored with Remember me (localStorage). */
  remembered: !!_bootToken.value && _bootToken.remembered,
  save(token, profile, { remember } = {}) {
    const useRemember = remember !== undefined ? !!remember : this.remembered;
    this.token = token;
    this.profile = profile;
    this.remembered = useRemember;
    const primary = useRemember ? localStorage : sessionStorage;
    const secondary = useRemember ? sessionStorage : localStorage;
    try {
      secondary.removeItem(TOKEN_KEY);
      secondary.removeItem(PROFILE_KEY);
      primary.setItem(TOKEN_KEY, token);
      primary.setItem(PROFILE_KEY, JSON.stringify(profile));
    } catch { /* private mode */ }
  },
  /** Persist profile updates into whichever store currently holds the session. */
  persistProfile() {
    if (!this.profile) return;
    const store = this.remembered ? localStorage : sessionStorage;
    try { store.setItem(PROFILE_KEY, JSON.stringify(this.profile)); } catch { /* ignore */ }
  },
  clear() {
    // Only session credentials — never touch `itacm:lang` or remember-me pref.
    this.token = null;
    this.profile = null;
    this.remembered = false;
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(PROFILE_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(PROFILE_KEY);
    } catch { /* ignore */ }
    // The next account may belong to a different set of companies.
    try { Companies.invalidate(); } catch { /* defined below in this file */ }
  },
  /** Legacy UI flags (now derived from IAM on the server). */
  can(perm) { return !!(this.profile && this.profile.permissions && this.profile.permissions[perm]); },
  /**
   * IAM resource+action check (from profile.iamPermissions).
   * Owner always allowed. Without an IAM list, falls back to role-derived flags only for known mappings.
   */
  canIam(resource, action) {
    if (!this.profile) return false;
    if (this.profile.role === 'Owner' || this.profile.permissions?.isOwner) return true;
    const list = this.profile.iamPermissions;
    if (!Array.isArray(list) || !list.length) {
      // Pre-IAM profile / offline: do not invent export rights
      if (action === 'export' || action === 'import') return false;
      return false;
    }
    return list.some((p) => p.resource === resource && p.action === action && p.allowed !== false);
  },
  /**
   * Ops check: exact action OR resource:manage (for read/create/update/delete/assign/unassign).
   * Never treats manage as export/import/view_confidential/view_*.
   */
  canIamOp(resource, action) {
    if (this.canIam(resource, action)) return true;
    const covered = ['read', 'create', 'update', 'delete', 'assign', 'unassign'];
    if (covered.includes(action) && this.canIam(resource, 'manage')) return true;
    return false;
  },
};
let AppConfig = { backend: 'postgres' };

/**
 * Make sure the config in hand is the signed-in one.
 *
 * The first fetch happens on the login screen, with no session, so it comes
 * back without the instance settings. Called once the session exists, before
 * anything that renders from them.
 */
async function ensureFullConfig() {
  if (!Auth.token || AppConfig.scope === 'full') return AppConfig;
  return loadAppConfig();
}

/**
 * /api/config answers anonymously with branding and little else — the login and
 * first-run screens are the only things that read it before anybody signs in.
 * Everything the app proper needs (departments, locations, lifecycles, the
 * handover templates) arrives only when the request carries a session, so the
 * token goes along whenever we have one.
 */
async function loadAppConfig() {
  try {
    const headers = Auth.token ? { authorization: `Bearer ${Auth.token}` } : undefined;
    const res = await fetch('/api/config', headers ? { headers } : undefined);
    const json = await res.json();
    if (json.success) AppConfig = json.data;
  } catch { /* offline default */ }
  return AppConfig;
}

/**
 * Companies (holding + subsidiaries) — loaded once per session and shared by
 * every form that shows a company picker. Not part of /api/config: that endpoint
 * is public, and the entity list is only for signed-in users.
 */
const Companies = {
  _promise: null,
  _list: [],

  /** Resolves to the option list; safe to await repeatedly. */
  load() {
    if (!this._promise) {
      this._promise = api('/companies/options')
        .then((rows) => { this._list = Array.isArray(rows) ? rows : []; return this._list; })
        .catch(() => { this._promise = null; return this._list; });
    }
    return this._promise;
  },

  /** Cached list — call load() first if you need it populated. */
  list() { return this._list; },

  /** Only the ones a new record may be filed under. */
  active() { return this._list.filter((c) => c.active !== false); },

  byId(id) { return this._list.find((c) => c.id === id) || null; },

  nameOf(id) { const c = this.byId(id); return c ? c.name : ''; },

  defaultId() {
    const d = this._list.find((c) => c.isDefault) || this._list[0];
    return d ? d.id : null;
  },

  /** True once a second entity exists — the UI stays single-company until then. */
  isMulti() { return this._list.filter((c) => c.active !== false).length > 1; },

  /**
   * Logos are excluded from the picker list (they are base64 blobs, one per
   * entity), so anything that prints a company letterhead fetches the one it
   * needs and keeps it. Prefetch before you need it — `logo()` is synchronous.
   */
  _logos: {},

  async loadLogo(id) {
    if (!id) return null;
    if (this._logos[id] !== undefined) return this._logos[id];
    const c = await api('/companies/' + encodeURIComponent(id)).catch(() => null);
    this._logos[id] = (c && c.logo) || null;
    return this._logos[id];
  },

  logo(id) { return (id && this._logos[id]) || null; },

  /** Drop the cache after a create/edit/delete in the Firmalar screen. */
  invalidate() { this._promise = null; this._list = []; this._logos = {}; },
};

class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// Words a refusal can hold that have a name of their own on the screens.
const SERVER_WORDS = {
  field: { cost: 'providers.colCost', salvageValue: 'asset.f.salvage', noticeDays: 'ctr.f.noticePeriod', totalStock: 'srv.f.totalStock',
    minimumStockAlertLevel: 'srv.f.minimumStock', expectedStock: 'srv.f.totalStock', impact: 'tk.impact', category: 'tk.category',
    assignee: 'tk.assignee', serialNumber: 'asset.f.serial', assetTag: 'asset.f.assetTag', imei: 'asset.f.imei', brand: 'asset.f.brand', model: 'asset.f.model' },
  status: { ticket: 'tk.status.', problem: 'pr.status.', change: 'ch.status.' },
};

/**
 * A refusal in the reader's language. The server names it with `details.code`
 * and sends the values; the sentence is `srv.<code>` in i18n.js. Without a code,
 * or with one this page does not know, the server's own sentence is kept.
 */
function serverText(message, details) {
  const key = 'srv.' + details?.code, text = t(key);
  if (!details?.code || text === key) return message;
  const word = (name) => (SERVER_WORDS.field[name] ? t(SERVER_WORDS.field[name]) : name);
  return text.replace(/\{(\w+)\}/g, (_, name) => {
    const value = details[name];
    if (value == null) return '';
    if (name === 'field') return word(value);
    if (name === 'fields') return value.map(word).join(', ');
    if (name === 'from' || name === 'to') return t(SERVER_WORDS.status[details.entity] + value);
    return value;
  }).replace(/\s*:\s*$/, '');
}

// English sentences already stored in histories and notifications, and the text
// shown for each. {1}, {2} are the parts to keep; the stored line never changes.
const STORED = [
  [/^linked$/, 'linked'], [/^unlinked$/, 'unlinked'], [/^linked to problem$/, 'linked'], [/^unlinked from problem$/, 'unlinked'],
  [/^assigned$/, 'assigned'], [/^unassigned$/, 'unassigned'],
  [/^linked to (\S+)$/, 'linkedTo'], [/^(.+) linked to this ticket$/, 'linkedHere'], [/^unlinked from the other ticket$/, 'unlinked'],
  [/^unlinked from (\S+)$/, 'unlinkedFrom'], [/^(\S+) unlinked$/, 'unlinkedFrom'], [/^followed (\S+)$/, 'followed'],
  [/^Auto-closed after (\d+) day\(s\) resolved$/, 'autoClosed'], [/^closed as spam — bulk mail$/, 'spam'], [/^closed as spam — (.+)$/, 'spamWhy'],
  [/^\w+ → closed · spam \(SLA cleared(?:, erasing a recorded .+)?\)$/, 'spam'], [/^(new|open|in_progress|pending|resolved|closed|cancelled) — with (\S+)$/, 'withTicket'],
  [/^Approver assigned after organization update$/, 'approverFound'], [/^Assigned missing approval step · .+$/, 'approverFound'],
  [/^Sent to (.+)$/, 'sentTo'], [/^(.+): request approvals are switched off$/, 'approvalsOff'],
  [/^(.+) added to the blocked senders list$/, 'blocked'], [/^(\d\/5) · comment left$/, 'rated'],
  [/^SLA breach mail sent to (.+)$/, 'slaSent'], [/^SLA breach mail not sent \(.+\) — would have gone to (.+)$/, 'slaNotSent'],
  [/^SLA breach not escalated: nobody is assigned/, 'slaNobody'], [/^Requester replied — ticket stays closed$/, 'replyClosed'],
  [/^A requester needs your approval\.$/, 'needsApproval'], [/^(.+) needs your approval\.$/, 'needsApprovalFrom'], [/^Decided by (.+)\.$/, 'decidedBy'],
  [/^(.+) — approved$/, 'approved'], [/^(.+) — rejected$/, 'rejected'], [/^(\S+) · Awaiting approver$/, 'awaitingApprover'],
];

/** One stored line in the reader's language; anything else, such as what a person typed, comes back unchanged. */
function storedText(line) {
  const raw = String(line ?? '');
  for (const [shape, key] of STORED) {
    const m = shape.exec(raw);
    if (m) return t('sto.' + key).replace(/\{(\d)\}/g, (_, n) => (key === 'withTicket' && n === '1' ? t('tk.status.' + m[1]) : m[n]));
  }
  // "Rule name: category → Network, priority → urgent, assigned"
  const rule = /^(.*?): ((?:(?:category|impact|urgency|priority) → |assigned|no eligible assignment).*)$/.exec(raw);
  if (!rule) return raw;
  const changes = rule[2].split(', ').map((part) => {
    const [, what, value] = /^(category|impact|urgency|priority) → (.+)$/.exec(part) || [];
    if (what) return `${t('tk.' + what)} → ${what === 'category' ? value : t('tk.priority.' + value)}`;
    const key = { assigned: 'assigned', 'assigned by workload': 'assigned', 'no eligible assignment': 'nobodyFree' }[part];
    return key ? t('sto.' + key) : part;
  });
  return `${rule[1]}: ${changes.join(', ')}`;
}

// A burst of fresh connections can fail before an HTTP response exists.
// Retry only portal lists and the read-only session check, once, with jitter. Never replay a write,
// an HTTP error (including 429), or a request from a previous session.
async function fetchPortalRead(path, options, current = () => true) {
  try {
    return await fetch('/api' + path, options);
  } catch (err) {
    const list = options.method === 'GET' && /^\/me\/(tickets|notifications|zimmet|verification)(?:\?|$)/.test(path);
    const verify = options.method === 'POST' && path === '/auth/verify-token';
    if (err.name !== 'TypeError' || !(list || verify)) throw err;
    await new Promise(resolve => setTimeout(resolve, 250 + Math.random() * 750));
    if (!current()) throw err;
    return fetch('/api' + path, options);
  }
}

async function api(path, { method = 'GET', body, sessionToken = Auth.token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (sessionToken) headers.Authorization = 'Bearer ' + sessionToken;

  const token = Auth.token;
  const res = await fetchPortalRead(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }, () => token === Auth.token).catch((err) => {
    // No response at all: offline, server down, or an ad blocker dropped the
    // request. The browser only says "Failed to fetch"; the type stays as it is.
    if (err.name === 'TypeError') err.message = t('error.unreachable');
    throw err;
  });

  let json = {};
  try { json = await res.json(); } catch { /* non-JSON */ }

  // A 401 normally means the session expired → clear it and bounce to login.
  // BUT the credential-verification endpoints below return 401 for a wrong
  // password/MFA code, which is NOT a session problem. Auto-logging out there
  // dumped the user on the login screen instead of showing "wrong code" — e.g.
  // a failed "disable MFA" attempt looked like a logout. Let the caller show the
  // error; a genuinely expired session still surfaces on the next request.
  const credentialCheck401 = [
    '/auth/login', '/auth/mfa/verify', '/auth/mfa/disable',
    '/auth/mfa/enable', '/auth/mfa/setup', '/auth/password',
  ].some((p) => path.startsWith(p));
  if (res.status === 401 && !credentialCheck401) {
    Auth.clear();
    window.dispatchEvent(new Event('itacm:logout'));
    throw new ApiError(401, json.error || 'Session expired');
  }
  if (json.details?.code === 'scan_unavailable' || json.details?.code === 'upload_blocked') {
    const key = json.details.code === 'upload_blocked' ? 'error.uploadBlocked' : 'error.scanUnavailable';
    throw new ApiError(res.status, t(key), json.details);
  }
  const refused = { phone_invalid: 'error.phoneInvalid', phone_taken: 'error.phoneTaken', purchase_future: 'error.purchaseFuture', last_owner: 'error.lastOwner' }[json.details?.code];
  if (refused) {
    throw new ApiError(res.status, t(refused).replace('{value}', refused === 'error.lastOwner' ? t('role.Owner') : json.details.value || ''), json.details);
  }
  if (res.status === 409 && json.details?.code === 'stale_edit') {
    throw new ApiError(409, t('error.staleEdit'), json.details);
  }
  const ruled = {
    department_cycle: 'error.departmentCycle', duplicate_tag: 'assets.tagTaken', stock_short: 'stock.short',
    ticket_resolution_required: 'error.resolutionRequired', ticket_approval_pending: 'error.approvalPending',
    change_end_before_start: 'error.changeEnd', maintenance_asset_unknown: 'error.maintenanceAsset',
    maintenance_duplicate: 'error.maintenanceDuplicate',
  }[json.details?.code];
  if (ruled) throw new ApiError(res.status, t(ruled).replace('{value}', () => json.details.value || ''), json.details);
  if (res.status === 429) {
    const seconds = Number(res.headers.get('Retry-After'));
    const message = seconds > 0
      ? t('error.retryAfter').replace('{n}', Math.ceil(seconds))
      : t('error.busy');
    throw new ApiError(429, message, json.details);
  }
  // Files and rows can be refused one by one, inside a refusal or an accepted request.
  for (const row of [json.details?.failures, json.data?.errors].flatMap((list) => (Array.isArray(list) ? list : []))) {
    if (!row?.code) continue;
    for (const name of ['reason', 'error']) if (row[name]) row[name] = serverText(row[name], row);
  }
  if (!res.ok || json.success === false) {
    throw new ApiError(res.status, serverText(json.error, json.details) || ('HTTP ' + res.status), json.details);
  }
  return json.data;
}

/* ---- login ---- */

async function loginWithPassword(email, password, { rememberMe = false } = {}) {
  const data = await api('/auth/login', { method: 'POST', body: { email, password, rememberMe: !!rememberMe } });
  if (data.mfaRequired) return data;
  const profile = await api('/auth/verify-token', { method: 'POST', sessionToken: data.token });
  Auth.save(data.token, profile, { remember: !!rememberMe || !!data.rememberMe });
  return profile;
}

async function loginWithMfa({ mfaToken, code, backupCode, rememberMe = false }) {
  const body = { mfaToken, rememberMe: !!rememberMe };
  if (backupCode) body.backupCode = backupCode;
  else body.code = code;
  const data = await api('/auth/mfa/verify', { method: 'POST', body });
  const profile = await api('/auth/verify-token', { method: 'POST', sessionToken: data.token });
  Auth.save(data.token, profile, { remember: !!rememberMe || !!data.rememberMe });
  return { ...profile, mfaUnreadable: !!data.mfaUnreadable };
}

async function loginWithSsoTicket(ticket) {
  const data = await api('/auth/sso/exchange', { method: 'POST', body: { ticket } });
  const profile = await api('/auth/verify-token', { method: 'POST', sessionToken: data.token });
  Auth.save(data.token, profile, { remember: true });
  return profile;
}

async function logout() {
  try {
    if (Auth.token) await api('/auth/logout', { method: 'POST' });
  } catch { /* still clear locally */ }
  Auth.clear();
  window.dispatchEvent(new Event('itacm:logout'));
}

/** Normalize employee list API ({ items, total } or legacy array). */
function employeeList(data) {
  if (Array.isArray(data)) return { items: data, total: data.length };
  return data || { items: [], total: 0 };
}

// Only for complete reports and breakdowns. Regular lists stay paginated.
// Assets and employees return { items, total }. Repairs and receipts return arrays.
async function fetchInventoryPages(path, limit = 2000) {
  const items = [];
  const prefix = path + (path.includes('?') ? '&' : '?') + 'limit=' + limit + '&offset=';
  for (;;) {
    const page = await api(prefix + items.length);
    const rows = Array.isArray(page) ? page : page.items;
    // A server still running an older version may ignore offset.
    if (items.length && rows[0]?.id && rows[0].id === items[0].id) throw new Error(t('error.crashMsg'));
    items.push(...rows);
    if (rows.length < limit || items.length >= page.total) return items;
  }
}
