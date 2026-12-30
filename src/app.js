/** Express app — served by server.js (local & Docker). */
const path = require('path');
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const config = require('./config');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // TRUST_PROXY: only enable behind a real reverse proxy that strips/sets
  // X-Forwarded-For. Default OFF so clients cannot spoof req.ip (setup token /
  // rate-limit bypass). Set TRUST_PROXY=1 (or hop count) when nginx/traefik sits in front.
  (() => {
    const raw = String(process.env.TRUST_PROXY || '').trim().toLowerCase();
    if (!raw || raw === '0' || raw === 'false' || raw === 'no') {
      app.set('trust proxy', false);
    } else if (/^\d+$/.test(raw)) {
      app.set('trust proxy', Number(raw));
    } else if (raw === '1' || raw === 'true' || raw === 'yes') {
      app.set('trust proxy', 1);
    } else {
      app.set('trust proxy', false);
    }
  })();

  // Baseline security headers (no external dependency needed). CSP allows
  // our own scripts and bundled fonts. blob: is required so authenticated
  // document previews (PDF iframe / image) can render from createObjectURL.
  const CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: https:",
    "frame-src 'self' blob: https://www.youtube-nocookie.com",
    "child-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'self' blob:",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  app.use((req, res, next) => {
    // A per-response nonce for the handful of pages this server renders itself
    // (the mailbox-OAuth callback, the satisfaction page). They cannot use an
    // external file — they are standalone, sessionless pages sent to someone who
    // may not have the app open at all — so without this their inline script is
    // dropped by script-src 'self' and the page silently loses behaviour. A
    // nonce is per-response and unguessable, so it grants nothing to injected
    // markup the way 'unsafe-inline' would.
    res.locals.cspNonce = require('crypto').randomBytes(16).toString('base64');
    const headers = {
      'Content-Security-Policy': CSP.replace("script-src 'self'", `script-src 'self' 'nonce-${res.locals.cspNonce}'`),
      'Strict-Transport-Security': 'max-age=15552000; includeSubDomains',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      // camera=(self) — stock-count barcode scanning on phones needs getUserMedia.
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
    };
    // Allow document preview iframes; keep DENY for everything else.
    if (!/\/documents\/[^/]+\/download\/?$/.test(req.path)) {
      headers['X-Frame-Options'] = 'DENY';
    }
    res.set(headers);
    next();
  });

  // Coarse abuse guard for the whole API — a per-IP DoS backstop only. The real
  // brute-force protection is per-account (login lockout) and the fair-use limit
  // is per-user (after auth). Trusted networks (e.g. the office egress behind
  // NAT) are exempt so a shared IP isn't throttled as one visitor.
  const { rateLimitIp } = require('./utils/setupAccess');
  const { ipInCidrList } = require('./utils/ipMatch');
  const API_LIMIT = config.security.apiRateLimit;
  const API_WINDOW = config.security.apiRateWindowMs;
  const TRUSTED_CIDRS = config.security.trustedCidrs;
  // Shared company egress can have a larger, finite API budget. It does
  // not grant the login-failure exemption of trusted networks.
  const { officeCidrs, officeRateLimit } = config.security;
  const officeEnabled = Number.isSafeInteger(officeRateLimit) && officeRateLimit > 0 && officeCidrs.length > 0;
  const apiHits = new Map();
  const ipGuard = (req, res, next) => {
    const ipKey = rateLimitIp(req);
    if (TRUSTED_CIDRS.length && ipInCidrList(ipKey, TRUSTED_CIDRS)) return next();
    const now = Date.now();
    let entry = apiHits.get(ipKey);
    if (!entry || now > entry.resetAt) {
      const limit = officeEnabled && ipInCidrList(ipKey, officeCidrs) ? officeRateLimit : API_LIMIT;
      entry = { count: 0, resetAt: now + API_WINDOW, limit };
      apiHits.set(ipKey, entry);
    }
    if (++entry.count > entry.limit) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil((entry.resetAt - now) / 1000)));
      if (req.baseUrl === '/api') return res.status(429).json({ success: false, error: 'Too many requests — slow down' });
      return res.status(429).type('text').send('Too many requests — slow down');
    }
    // Memory guard: sweep only EXPIRED buckets so a flood of throwaway IPs cannot
    // wipe live counters and reset an active abuser's window.
    if (apiHits.size > 10000) {
      for (const [key, e] of apiHits) {
        if (now > e.resetAt) apiHits.delete(key);
      }
    }
    next();
  };
  app.use('/api', ipGuard);
  // /csat is a page, not an API, but it is just as unauthenticated and it does
  // touch the database — so it gets the same backstop rather than being the one
  // public door with no meter on it.
  app.use('/csat', ipGuard);

  // CORS: same-origin only unless CORS_ORIGINS is configured explicitly.
  app.use(cors({ origin: config.corsOrigins.length ? config.corsOrigins : false }));

  // 1MB JSON everywhere, except the document-scan upload route which has its
  // own larger (12MB) parser — otherwise this global parser would reject the
  // scan before the route is reached.
  const jsonSmall = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    // Document-upload routes carry base64 scans and use their own 12MB parser;
    // skip the small global parser so it doesn't reject them first.
    if (req.method === 'POST' && /^\/api\/(employees|maintenance|providers|contracts|licenses|tickets|kb)\/[^/]+\/documents\/?$/.test(req.path)) return next();
    if (req.method === 'POST' && /^\/api\/me\/tickets\/[^/]+\/documents\/?$/.test(req.path)) return next();
    if (req.method === 'POST' && /^\/api\/dashboard\/purchases\/?$/.test(req.path)) return next();
    if (req.method === 'POST' && req.path === '/api/import/inventory') return next(); // big CSV payloads
    if (req.method === 'POST' && req.path === '/api/import/zimmet/analyze') return next(); // base64 PDFs, own 80mb parser
    if (req.method === 'POST' && /^\/api\/integrations\/sync\//.test(req.path)) return next(); // sync JSON up to 6mb on route
    if (req.method === 'POST' && req.path === '/api/setup/migrate') return next(); // raw migration archive body
    if(req.method==='POST' && req.path==='/api/assets/lifecycle')return next();
    return jsonSmall(req, res, next);
  });

  // Gzip text responses. The SPA ships ~1.7MB of uncompressed JS/CSS, which
  // compresses to ~0.5MB, and only the optional Caddy "tls" profile was doing
  // any encoding — a plain `docker compose up` served it raw.
  app.use(compression({
    filter(req, res) {
      // NEVER compress SSE: the AI assistant streams tokens over
      // text/event-stream and a compression buffer would hold every token back
      // until the stream closed, turning live output into one late dump.
      if (String(res.getHeader('Content-Type') || '').includes('text/event-stream')) return false;
      return compression.filter(req, res);
    },
  }));

  // Built-in web UI (public/) — served by the same process, no build step.
  // Long max-age is safe because every script/style is loaded with a ?v=
  // cache-buster that is bumped on release; index.html holds those pointers and
  // must therefore always be revalidated, or clients pin an old bundle forever.
  app.get('/js/vendor/exceljs.min.js', (req,res) => res.sendFile(require.resolve('@andreeewill/exceljs/dist/exceljs.min.js')));
  app.use(express.static(PUBLIC_DIR, {
    maxAge: '30d',
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')||filePath.endsWith('/sw.js')||filePath.endsWith('.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
    },
  }));

  // One line per API request on stdout, for "what did this person do at 14:30".
  // Separate from the audit log below, which records what CHANGED and keeps it
  // permanently; this is traffic, and it answers a question the audit log cannot
  // because reads never reach it.
  app.use('/api', require('./utils/accessLog').accessLog);

  // Capture successful mutating API calls into system_audit_log (fire-and-forget).
  // Must be registered BEFORE routes so res.on('finish') is attached in time.
  app.use('/api', (req, res, next) => {
    res.on('finish', () => {
      try {
        const { auditService } = require('./providers');
        if (auditService && typeof auditService.logFromRequest === 'function') {
          auditService.logFromRequest(req, res).catch(() => {});
        }
      } catch { /* ignore */ }
    });
    next();
  });

  // Liveness + DB readiness. Returns 503 when the database can't answer so that
  // Docker/orchestrator healthchecks detect a degraded API (process up, DB down).
  // Anybody can read this, so the folder and the reason stay in the log.
  let dataDirProblem = null;
  app.get('/api/health', async (req, res) => {
    const connected = await require('./providers').ping();
    const dataDir = { writable: false };
    try {
      const fs = require('fs');
      const probe = require('path').join(config.dataDir, '.itacm-health');
      fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      dataDir.writable = true;
      dataDirProblem = null;
    } catch (err) {
      // Probed every half minute: log a problem when it appears or changes.
      if (dataDirProblem !== err.message) console.error('[health] data folder is not writable:', err.message);
      dataDirProblem = err.message;
    }
    res.status(connected ? 200 : 503).json({
      success: connected,
      service: 'itacm-backend',
      backend: config.backend,
      version: config.appVersion,
      db: { connected },
      dataDir,
    });
  });

  // Public bootstrap info for the UI: branding + onboarding state (no secrets).
  /**
   * What an anonymous caller may learn from /api/config.
   *
   * The endpoint has to be public — the login and first-run screens render
   * before anybody has a session — but it used to answer with the WHOLE
   * settings row. That handed anyone who could reach the URL the company's
   * postal address, its department list, every office and warehouse name, the
   * asset-tag scheme, the hardware vocabulary, the approval policy and the
   * handover terms: no credentials, but a ready-made map of the organisation
   * for anyone writing a phishing mail.
   *
   * So the anonymous answer is now an allowlist of what those two screens
   * actually read — branding, language, whether setup is done — and the rest
   * arrives once the caller proves who they are.
   */
  const PUBLIC_SETTINGS_KEYS = ['companyName', 'companyLogo', 'onboarded', 'language'];

  app.get('/api/config', async (req, res) => {
    let settings = { companyName: 'IT Asset Control Pro', companyLogo: null, onboarded: false };
    let configError = null;
    let reachable = false;
    try {
      const { settingsService, probe } = require('./providers');
      // The login page waits for this answer: ask first, with the health check's limit.
      await probe();
      reachable = true;
      settings = await settingsService.getSettings();
      // Ensure a setup key exists (logged once) before UI loads — never return it here.
      if (!settings.onboarded) await settingsService.ensureSetupToken();
    } catch (err) {
      // The message holds the database address, and this answer is public.
      console.error('[config] settings could not be read:', err.message);
      configError = 'The server cannot answer right now. Try again shortly.';
    }
    const onboardingVideoUrl = String(process.env.ONBOARDING_VIDEO_URL || '').trim() || null;
    const { roleRequiresMfa } = require('./utils/mfaPolicy');
    // UI uses this to skip the mandatory Owner MFA enrollment modal when off.
    const ownerMfaRequired = roleRequiresMfa('Owner');
    // Opt-in upstream update check (null unless UPDATE_CHECK is on AND a newer
    // release than the running version has been seen).
    let updateAvailable = null;
    try { updateAvailable = require('./utils/updateCheck').getUpdateInfo(settings.updateCheck).updateAvailable; }
    catch { /* never block config on the update check */ }
    // Whether to show the SSO button on the login screen (no secrets — just a
    // flag + label). Resolved from the store (DB config wins, else env).
    let sso = { enabled: false, label: '' };
    if (reachable) try {
      const ssoCfg = await require('./providers/postgres/ssoService').getSsoConfig();
      if (ssoCfg.ready) sso = { enabled: true, label: ssoCfg.buttonLabel };
    } catch { /* SSO stays off if it can't be resolved */ }
    // A session, if this caller has one. Never a 401: the endpoint stays public,
    // an unreadable or absent token simply means the anonymous answer.
    let signedIn = false;
    try {
      const [scheme, token] = String(req.headers.authorization || '').split(' ');
      if (reachable && scheme === 'Bearer' && token) {
        if (token.startsWith('itacm_')) {
          signedIn = !!(await require('./providers/postgres/apiKeyService').verifyRawKey(token));
        } else {
          signedIn = !!(await require('./providers').authProvider.verifyToken(token));
        }
      }
    } catch { signedIn = false; }

    const visible = signedIn
      ? settings
      : Object.fromEntries(PUBLIC_SETTINGS_KEYS
        .filter((k) => settings[k] !== undefined)
        .map((k) => [k, settings[k]]));

    res.json({
      success: true,
      data: {
        backend: config.backend,
        version: config.appVersion,
        updateAvailable,
        configError,
        onboardingVideoUrl,
        ownerMfaRequired,
        entraEnabled: reachable && await require('./providers/postgres/entraService').loginConfig().then(()=>true,()=>false),
        sso,
        // Which answer this is. The client uses it to notice it is holding the
        // anonymous one and fetch again once it has a session.
        scope: signedIn ? 'full' : 'public',
        ...visible,
      },
    });
  });

  app.use('/api', require('./routes/setup.routes'));
  app.use('/api/storage', require('./routes/storage.routes'));
  app.use('/api/migrations', require('./routes/migrations.routes'));
  app.use('/api/auth', require('./routes/auth.routes'));
  app.use('/api/dashboard', require('./routes/dashboard.routes'));
  app.use('/api/assets', require('./routes/assets.routes'));
  app.use('/api/tickets', require('./routes/tickets.routes'));
  app.use('/api/problems', require('./routes/problems.routes'));
  app.use('/api/changes', require('./routes/changes.routes'));
  app.use('/api/request-templates', require('./routes/request-templates.routes'));
  app.use('/api/kb', require('./routes/kb.routes'));
  app.use('/api/employees', require('./routes/employees.routes'));
  app.use('/api/org', require('./routes/org.routes'));
  app.use('/api/companies', require('./routes/companies.routes'));
  app.use('/api/approvals', require('./routes/approvals.routes'));
  app.use('/api/onboardings', require('./routes/onboarding.routes'));
  app.use('/api/handovers', require('./routes/handovers.routes'));
  app.use('/api/maintenance', require('./routes/maintenance.routes'));
  app.use('/api/licenses', require('./routes/licenses.routes'));
  app.use('/api/consumables', require('./routes/consumables.routes'));
  app.use('/api/catalog', require('./routes/catalog.routes'));
  app.use('/api/documents', require('./routes/documents.routes'));
  app.use('/api/counts', require('./routes/counts.routes'));
  app.use('/api/lines', require('./routes/lines.routes'));
  app.use('/api/providers', require('./routes/providers.routes'));
  app.use('/api/contracts', require('./routes/contracts.routes'));
  app.use('/api/import/zimmet', require('./routes/zimmetImport.routes'));
  app.use('/api/import', require('./routes/import.routes'));
  app.use('/api/audit', require('./routes/audit.routes'));
  app.use('/api/integrations', require('./routes/integrations.routes'));
  app.use('/api/ack', require('./routes/ack.routes'));
  // Not under /api: this is a page a person opens from an email, not an endpoint.
  app.use('/csat', require('./routes/csat.routes'));
  app.use('/api/me', require('./routes/me.routes'));
  app.use('/api/hr', require('./routes/hr.routes'));
  app.use('/api/ai', require('./routes/ai.routes'));

  // API + missing static assets stay 404; anything else falls back to the SPA shell.
  app.use((req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/media/')) {
      return notFoundHandler(req, res);
    }
    // Never SPA-fallback known static extensions (avoids HTML as "video" 200s).
    if (/\.(js|css|map|png|jpe?g|gif|svg|webp|ico|mp4|webm|pdf|woff2?)$/i.test(req.path)) {
      return notFoundHandler(req, res);
    }
    // SPA shell — same rule as the static handler: never let a client pin it.
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
