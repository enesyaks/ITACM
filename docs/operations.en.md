# ITACM · Operations and API guide

[← README](../README.md)

## 🌍 Deploying to a server

The compose file works unchanged on any host with Docker. Put a reverse proxy (Caddy / Nginx / Traefik) with TLS in front of port 8000 and set `CORS_ORIGINS` to your frontend's origin if it differs.

### One-command HTTPS (built-in Caddy profile)

The simplest path — no certbot, nginx, or manual certificates. The compose file ships an optional **Caddy** service (behind the `tls` profile) that fetches and renews a Let's Encrypt certificate automatically.

1. Point a DNS **A/AAAA record** for your domain at the host.
2. In `.env` set **`APP_DOMAIN=itacm.company.com`**, **`TRUST_PROXY=1`**, and **`APP_URL=https://itacm.company.com`** (or set the App URL in-app under **Integrations → Notifications**, so email links use the real domain).
3. Start with the profile:

```bash
docker compose --profile tls up -d
```

Caddy listens on 80/443, redirects HTTP→HTTPS, proxies to the app, and renews the certificate on its own. With the proxy in front you don't need to expose the app port publicly — set `API_PORT=127.0.0.1:8000` in `.env` to keep it host-local. Want certificate-expiry emails? Add `{ email you@example.com }` to the top of the `Caddyfile`.

> **Behind Cloudflare?** Don't use the `tls` profile above — Caddy can't complete a Let's Encrypt challenge through Cloudflare's orange-cloud proxy. Use the `cloudflare` profile instead (next section).

### Behind Cloudflare — end-to-end TLS (Origin Certificate)

When your domain is **proxied by Cloudflare** (orange cloud), the turnkey path is a **Cloudflare Origin Certificate** — a cert Cloudflare pre-issues for your origin, so there's no Let's Encrypt challenge to break. You get full end-to-end HTTPS with SSL/TLS mode **Full (strict)**.

1. **DNS** — in Cloudflare, add an **A record**: your hostname → the server's public IP, **Proxied** (orange cloud). *(once)*
2. **Origin Certificate** — Cloudflare → **SSL/TLS → Origin Server → Create Certificate** (keep defaults, list your hostname). Save the two blocks into `./certs`: *(once)*
   - Origin Certificate → `certs/origin.pem`
   - Private Key → `certs/origin.key`  (then `chmod 600 certs/origin.key`)
3. In `.env`: set `APP_DOMAIN`, `TRUST_PROXY=1`, `APP_URL=https://your-domain`, and keep the app host-local: `API_PORT=127.0.0.1:8000`.
4. Start with the profile:

```bash
docker compose --profile cloudflare up -d
```

5. Cloudflare → **SSL/TLS → Overview → Full (strict)**, then open the origin firewall for Cloudflare: `sudo ufw allow 443/tcp` (port 80 on the origin is no longer needed). Keep the record proxied. *(once)*

Caddy serves 443 with the Cloudflare-trusted certificate and proxies to the app; the key/cert are git-ignored (see `certs/README.md`). The `tls` and `cloudflare` profiles are mutually exclusive — pick the one that matches your setup.

### Behind a reverse proxy / Cloudflare

Rate-limiting and brute-force protection key on the client IP, so when a proxy sits in front you **must** tell the app to trust it — otherwise every visitor is bucketed under the proxy's IP and legitimate users get throttled as one:

- Set **`TRUST_PROXY=1`** in `.env`. The app then resolves the real client from `CF-Connecting-IP` (behind Cloudflare) or `X-Forwarded-For`. With no trusted proxy declared it uses the raw TCP peer, so headers can't be forged to dodge limits.
- **Lock the origin to the proxy.** With `TRUST_PROXY=1` the app trusts those IP headers, so a client reaching the origin directly could spoof them. Use a **Cloudflare Tunnel** (origin has no public port), or firewall the origin to [Cloudflare's IP ranges](https://www.cloudflare.com/ips/) + enable Authenticated Origin Pulls.
- In Cloudflare, **turn OFF Rocket Loader, Auto Minify (JS/HTML) and Email Obfuscation** — they rewrite/inject scripts and the strict `script-src 'self'` CSP will block them. Use SSL mode **Full (strict)** and a cache rule that **bypasses `/api/*`**.

### Shared-IP offices (NAT)

Limits key on **who**, not only **where**: a coarse per-IP guard, a per-user fair-use limit once you're logged in, and a per-**account** login lockout (persisted, so one colleague's mistyped password never locks the rest of the office out). So many people sharing one office IP are normally fine.

If a busy office still hits the coarse per-IP guard, exempt its **public egress IP** — find it from an office machine with `curl ifconfig.me`:

```bash
# .env  (single IP; comma-separate or use a CIDR for a range)
RATE_LIMIT_TRUSTED_CIDRS=203.0.113.7/32
```

Then `docker compose up -d`. The exemption relaxes only the coarse per-IP guard — **authentication and the per-account login lockout still apply**. Behind a proxy/ALB you must also set `TRUST_PROXY=1`, or the app sees the proxy's IP instead of the office's and the match won't fire.

### Single sign-on (OpenID Connect)

Let staff sign in with your identity provider (Google Workspace, Microsoft Entra, Okta, Auth0, Keycloak…). It's **invite-only and secure by design**:

- SSO **never creates accounts** — it signs in a user who already exists in ITACM, matched by their **verified** email (`email_verified` required), then by the stable `(issuer, subject)` pair afterwards. Unknown or unverified emails are refused, so nobody self-provisions.
- Authorization Code flow with **PKCE**; all token exchange is server-side and the ID token is validated against the provider's JWKS (`openid-client`). The finished session reaches the browser via a **single-use** handoff ticket, never a long-lived token in the URL.
- **Local password login stays available** as a break-glass path — if the IdP is down, an Owner can still get in.

**Configure it from the UI** (recommended): sign in as Owner/Admin → **Integrations → Single sign-on (SSO)**. The panel shows the exact **redirect URI** to register at your provider, takes the issuer / client ID / client secret (the secret is **encrypted at rest** and never shown again), and has a **Test connection** button that verifies the provider before you enable it. Options:

- **Allowed email domains** — restrict sign-in to e.g. `company.com`.
- **Require SSO for staff** (optional, off by default) — when on, only an Owner may still use a password; everyone else must use SSO.
- Custom **login-button label**.

Then register the redirect URI **verbatim** at the provider — `https://<your-host>/api/auth/sso/callback` — enable, and a "Sign in with SSO" button appears on the login screen. Behind a proxy/ALB, set `TRUST_PROXY=1`. Admins can see which accounts are SSO-linked in **IT Users** and **unlink** one there.

> Prefer env vars? The same settings exist as `SSO_ENABLED`, `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_REDIRECT_URI`, `SSO_ALLOWED_DOMAINS`, `SSO_BUTTON_LABEL`, `SSO_REQUIRE` (see below). UI config takes precedence once an issuer is saved there; otherwise the env values are used.

### Directory (Active Directory / LDAP)

Point ITACM at your AD (or any LDAP server) for two independent things — each switchable on its own, both off by default. Configure both under **Integrations → Directory**; the service-account password is **encrypted at rest** and never returned to the browser.

**Sign-in.** Staff authenticate with their directory password. Like SSO it is **invite-only**: the directory verifies the password of an account that already exists in ITACM, and a successful bind never creates one at the login screen. A directory outage looks like a wrong password, so keep one Owner with a local password as the break-glass path.

**Sync.** A run reads the directory and keeps people in step:

- **Employees** — creates and updates name, email, department and job title, and resolves `manager` into ITACM's own manager link, so the **approval chain routes itself** off the org structure your directory already knows.
- **Portal logins** — optionally gives each synced employee a self-service login so they can see their own assets straight away. They sign in with their **directory password**: no temporary password is issued and nobody is asked to change one, which is what would otherwise strand a directory user on the "set a new password" screen. Granting web access by hand from the employee page behaves the same way once the person is directory-backed.
- **IT accounts** — an optional **group → role** mapping provisions `Admin` / `Helpdesk` / `Viewer` / `HR` operator accounts from directory group membership. **`Owner` can never be granted this way**, and a sync never touches an existing Owner. Membership is read from `memberOf` when the directory supplies it (AD always does) and from the group objects themselves otherwise (OpenLDAP without the memberof overlay).
- **Passwords stay in the directory** — a directory-backed account holds no local password, so the account screen shows where to change it instead of a form that cannot work, and the API refuses the change outright. That is not cosmetic: a local password on a directory account would be a second way in that disabling the person in AD could not revoke.
- **Audit trail** — a run records the accounts it creates, re-roles, or disables by name, not just how many. Reviewing who gained access after a nightly sync does not mean diffing the user list by hand.
- **Leavers** — optionally deactivates employees who disappear from the directory. This is guarded: if more than **30%** of synced employees are missing in one run, deactivation is skipped and reported, because that is a filter mistake rather than a third of the company resigning.

People are keyed on the directory's **immutable object id** (`objectGUID` on AD, `entryUUID` on OpenLDAP), not the DN — someone who is renamed or moved to another OU keeps their record instead of coming back as a duplicate. Run it **manually**, **preview it first** (a dry run that writes nothing and shows exactly what would change), or schedule it **hourly / daily**. Attribute names are all configurable; the defaults are Active Directory's.

For managed platforms (Railway, Render, Fly.io, Cloud Run…), deploy the `Dockerfile`, attach a Postgres add-on, and set the same environment variables (`DATABASE_URL`, `PGSSL=true`, `JWT_SECRET`, `ADMIN_*`, and `TRUST_PROXY=1` since these run behind a load balancer). The schema and migrations are applied automatically on startup.

---

## Updating

Releases are tagged (`v1.1.0`, …) and listed under [Releases](https://github.com/enesyaks/ITACM/releases); see [`CHANGELOG.md`](../CHANGELOG.md) for what changed. Schema migrations run automatically on startup.

**The easy way — one command:**

```bash
npm run update            # or: npm run update -- --dry-run  (preview only)
```

This backs up the database, pulls the latest code, and rebuilds with the compose profile your `.env` implies (plain / `tls` / `cloudflare`) — so you never have to remember which `--profile` or `--build` flag to pass — then prints the version now running. Your `.env` and `certs/` are left untouched.

**Or do it manually:**

```bash
git pull                       # or: docker compose pull  (if you use a published image)
docker compose up -d --build
```

> **Using an HTTPS profile manually?** If you started with `--profile tls` or `--profile cloudflare`, include the **same flag** when you update — otherwise the reverse-proxy (Caddy) container isn't recreated and HTTPS goes down. (`npm run update` handles this for you.)
> ```bash
> docker compose --profile cloudflare up -d --build
> ```

Take a backup first (`npm run backup`) — it's a one-liner and makes rollback trivial. After the new version boots, the running version is exposed at `GET /api/health` (`version` field) and shown in **Help → About**. The first time the **Owner** signs in on a newer version, a popup announces the update so at least the people running the instance know it changed.

**Optional — get told when a new release is out.** The Owner can turn this on under **Integrations → Software updates** (or set `UPDATE_CHECK=1` as the default). The server then asks GitHub once a day whether a newer release exists; if so, the Owner sees an "update available" popup (with a link to the release). It's **off by default** so offline / air-gapped installs never reach out. Configure the repo with `UPDATE_CHECK_REPO` and, for a private repo or higher rate limits, `UPDATE_CHECK_TOKEN` (`GITHUB_TOKEN` also works).

---

## 💾 Backup & recovery

PostgreSQL holds assets, employees, receipts, contracts, settings (SMTP, company, zimmet templates) and audit history. **Uploaded document files** live under the `app-data` volume (`DATA_DIR/documents`), not only in the database.

```bash
npm run backup                 # → backups/itacm-YYYYMMDD-HHMMSS.sql.gz  (DB only)
npm run restore backups/itacm-20260707-120000.sql.gz   # replaces current DB (asks to confirm)

# Full system move (DB + documents) — also available in the UI:
npm run migrate:export         # → migrations/itacm-migrate-… (+ .zip if available)
npm run migrate:import path/to/itacm-migrate-… [--yes]
```

First open of a fresh install offers **New workspace** or **Migrate from another server**. Copy `JWT_SECRET` from the source `.env` to the target (required for SMTP password decrypt). Owner can also export from **Integrations → System migration**.

Copy the `backups/` / `migrations/` folders somewhere safe, or schedule DB backups with cron, e.g. daily at 02:00:

```cron
0 2 * * *  cd /path/to/ITACM && npm run backup
```

### Changing the database password

`POSTGRES_PASSWORD` is fixed when the database volume is first created. **Editing it in `.env` and restarting will not work** — the API will fail to authenticate. To rotate it safely, without losing any data:

```bash
npm run change-db-password
```

> [!WARNING]
> **Never run `docker compose down -v`.** The `-v` flag deletes the database volume and permanently destroys all your data. If the API ever reports `password authentication failed`, run `npm run change-db-password` (or restore the previous password in `.env`) — do not wipe the volume.

### Recovering a locked-out Owner (forgot password / lost MFA)

There is **no network "forgot password" endpoint** — by design, so no one can reset an account remotely. Recovery runs on the server (shell access to the box = proof you are the legitimate operator):

```bash
# reset the password (forces a change on next login, revokes all sessions)
docker compose exec api npm run reset-password -- owner@example.com

# also clear two-step verification — for anyone who lost their authenticator (an Owner sets it up again at next login)
docker compose exec api npm run reset-password -- owner@example.com --clear-mfa

# set a specific password instead of a generated one
docker compose exec api npm run reset-password -- owner@example.com --password 'NewStrongPass123'
```

> [!IMPORTANT]
> **Authenticator keys and `JWT_SECRET`.** Two-step verification keys are encrypted with a key derived from `JWT_SECRET`. If that value changes or is lost, codes from the app stop working and the sign-in screen says why. Passwords are not affected. This affects **everyone** who uses two-step verification, not only Owners. Sign in with a backup code and set up two-step verification again. For any account without a backup code, run the `--clear-mfa` command above with that person's email. The command also resets the password and re-enables a disabled account.
>
> **Backups made before this version still hold these keys as plain text.** Delete old backups you no longer need, local and remote. If one may have been seen by others, set up two-step verification again for the accounts in it.

> A server-side attacker who already has shell/DB access can of course do this too — but they could also read `JWT_SECRET` from `.env` and forge any session. Server compromise is total for **any** self-hosted app; protect the host (key-only SSH, firewall, `chmod 600 .env`, off-site encrypted backups, ideally a Cloudflare Tunnel so the origin has no public ports).

---

## ⚙️ Configuration reference

| Variable | Required | Description |
|---|:---:|---|
| `PORT` / `API_PORT` | – | HTTP port (default `8000`) |
| `CORS_ORIGINS` | – | Comma-separated allowed origins (blank = same-origin) |
| `DATABASE_URL` | ✅ | `postgres://user:pass@host:5432/db` (or `POSTGRES_URL`) |
| `PGSSL` | – | `true` for managed Postgres over TLS |
| `JWT_SECRET` | ✅ | Min 32 chars — `openssl rand -hex 32` |
| `JWT_EXPIRES_IN` | – | Token lifetime (default `12h`) |
| `ADMIN_EMAIL` / `ADMIN_USERNAME` / `ADMIN_PASSWORD` | – | First-run Owner seed (password auto-generated if empty) |
| `TRUST_PROXY` | – | `1` (or a hop count) when behind a reverse proxy / Cloudflare, so rate limits key on the real client IP. Off by default. |
| `RATE_LIMIT_TRUSTED_CIDRS` | – | Comma-separated IPs/CIDRs exempt from the coarse per-IP API guard — e.g. your office egress IP behind NAT (`203.0.113.7/32`). Authentication and the per-account login lockout are never exempted. Blank by default. |
| `API_RATE_LIMIT` / `API_RATE_WINDOW_SEC` | – | Coarse per-IP API guard — requests per window (default `1000` / `300`s). |
| `USER_RATE_LIMIT` / `USER_RATE_WINDOW_SEC` | – | Per-user fair-use limit for logged-in sessions (default `600` / `300`s). |
| `LOGIN_FAIL_LIMIT` / `LOGIN_LOCK_MIN` | – | Failed logins before an account is locked, and how long it stays locked (default `10` / `15` min). Keyed per-account and persisted in the DB. |
| `BACKUP_ENABLED` | – | `1` turns on automatic nightly `pg_dump` backups (off by default). |
| `BACKUP_HOUR` / `BACKUP_KEEP` / `BACKUP_DIR` | – | Backup hour `0–23` (default `3`), how many to retain (default `7`), and where they land (default `DATA_DIR/backups`). Each archive is verified as a complete, restorable dump; keep off-box copies too. |
| `SSO_ENABLED` | – | `1` turns on invite-only OpenID Connect sign-in (off by default). Also configurable in the UI (Integrations → SSO), which takes precedence once an issuer is saved there. |
| `SSO_ISSUER` / `SSO_CLIENT_ID` / `SSO_CLIENT_SECRET` / `SSO_REDIRECT_URI` | – | OIDC provider settings. The redirect URI (`https://<host>/api/auth/sso/callback`) must be registered verbatim at the IdP. Via env the secret stays in `.env`; via the UI it is encrypted in the DB. |
| `SSO_ALLOWED_DOMAINS` / `SSO_BUTTON_LABEL` | – | Optional: restrict sign-in to these email domains, and the login-screen button text. |
| `SSO_REQUIRE` | – | Optional. `1` requires staff to use SSO — only an Owner may still sign in with a password (break-glass). Off by default. |
| `APP_URL` | – | Public URL used in outbound email links. Prefer setting it in-app (Integrations → Notifications → App URL); this env var is the fallback. Defaults to `http://localhost:8000`. |
| `APP_DOMAIN` | – | Domain for the HTTPS compose profiles (`--profile tls` / `--profile cloudflare`). |
| `AI_ENABLED` / `AI_PROVIDER` / `AI_MODEL` / `AI_BASE_URL` / `AI_API_KEY` | – | AI assistant defaults (optional). Normally configured in **Integrations → AI**, not via env. Assistant is off unless enabled. |
| `ZIMMET_OCR` | – | Default for reading **scanned** zimmet PDFs with OCR. Only a default — the **Settings → Integrations** toggle is stored in the database and overrides it, so turning OCR on or off needs no restart. Off unless set. |
| `ZIMMET_OCR_LANGS` / `ZIMMET_OCR_LANG_PATH` / `ZIMMET_OCR_MAX_PAGES` | – | OCR languages (default `tur+eng`), the directory holding `<lang>.traineddata` (default `DATA_DIR/tessdata` — with the files there the server never reaches the internet; grab them from [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast)), and the per-batch page budget (default `40`). |

With docker compose, `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` feed both the database container and the API's `DATABASE_URL`.

---

## 🔌 API reference

All responses are `{ success, data }` or `{ success: false, error, details? }`. All endpoints (except `login` / `health`) require `Authorization: Bearer <TOKEN>`. Every router applies `authenticate`; writes/deletes additionally require a role.

| Method | Endpoint | Roles | Description |
|---|---|---|---|
| POST | `/api/auth/login` | public | Email/password → JWT |
| POST | `/api/auth/verify-token` | any | Validate token, return profile + permissions |
| GET/POST | `/api/auth/users` | Admin | List / create IT users |
| PATCH | `/api/auth/users/:uid/role` · `/status` | Admin/Owner | Change role · disable/enable (audited) |
| DELETE | `/api/auth/users/:uid` | Owner | Delete an IT user (audited) |
| GET | `/api/dashboard/stats` | all | KPIs, alerts, recent activity |
| GET | `/api/assets` · `/:id` | all | Inventory list (`?status=&category=&search=`) · detail + history |
| POST/PUT | `/api/assets` · `/:id` | Admin, Helpdesk | Create / update hardware & infra |
| POST | `/api/assets/:id/return` | Admin, Helpdesk | Return an assigned asset to stock |
| POST | `/api/handovers` | Admin, Helpdesk | **Atomic handover basket** (below) |
| GET | `/api/handovers` · `/:id` | all | Receipts (feed the printable form) |
| GET/POST | `/api/onboardings` … `/:id/complete` · `/cancel` | Admin, Helpdesk | Schedule / complete / cancel onboarding |
| POST | `/api/employees/:id/offboard` | Admin, Helpdesk | Transactional offboarding disposition |
| GET/POST | `/api/maintenance` · `/:id/close` | Admin, Helpdesk | Repair logs / send / close (`{scrap:true}`) |
| GET | `/api/employees` | all | Directory + handover selector |
| POST/PUT | `/api/employees` · `/:id` | Admin, Helpdesk | Create / update |
| GET/POST | `/api/licenses` · `/:id/assign` · `/revoke` | Admin, Helpdesk | Seat pools + atomic claim/release |
| GET/POST | `/api/lines` · `/:id/assign` · `/unassign` | Admin, Helpdesk | Mobile lines + history |
| GET/POST | `/api/providers` · `/contracts` | Admin, Helpdesk | Vendors & contracts (+ document upload/download) |
| GET/POST | `/api/consumables` · `/:id/adjust` | Admin, Helpdesk | Stock + atomic movements |
| GET/POST | `/api/counts` · `/:id/scan` · `/close` | Admin, Helpdesk | Physical stock-count sessions |
| GET/PUT | `/api/catalog/*` | Admin, Helpdesk | Catalog, locations, departments, settings |
| POST | `/api/import/inventory` | Owner, Admin | Excel/CSV migration (dry-run + commit) |
| POST | `/api/import/zimmet/analyze` · `/commit` | `handover_document:upload` + `employee:view_handover` | **Bulk zimmet PDF import** — split + name-match into a staged batch, then attach to profiles |
| GET | `/api/documents/:id/download` | Owner, Admin, Helpdesk | Stream a stored handover document (auth required) |
| GET | `/api/audit` · `/:bucket/:id` | Owner, Admin | Unified audit timeline + event detail |
| POST | `/api/ai/query` | staff | **AI assistant** — SSE streaming, agentic tool loop, guarded read-only queries (per-user rate-limited) |
| GET | `/api/ai/status` | staff | Assistant availability (provider/model) |
| GET/PUT/DELETE | `/api/ai/config` | integration:read / manage | Read / save / clear AI settings (API key encrypted, masked) |
| GET/POST/PUT | `/api/tickets` · `/:id` · `/:id/comments` · `/documents` | `ticket:*` | Incidents/requests — list, detail, create, update, comment, attachments (3-level visibility), CSAT |
| GET/PUT | `/api/tickets/workflow` · `/sla` · `/categories/manage` · `/report` | ticket:read / configure / report | Status transitions + auto-close, SLA policy, managed categories, desk reports |
| GET/PUT/POST | `/api/tickets/rules` · `/rules/test` | ticket:read / configure | **Automation rules** — ordered condition→action set applied at ticket creation; `test` dry-runs a sample (or the unsaved draft) without touching a ticket |
| GET/POST | `/api/approvals` · `/:id/decide` | `approval:*` | Approval requests + approve/reject (delegation, escalation) |
| GET/POST/PUT | `/api/problems` · `/api/changes` | `problem:*` / `change:*` | Problem & change management (linked incidents, risk, schedule) |
| GET/POST | `/api/kb` · `/:id` | `kb:*` | Knowledge-base articles + attachments |
| GET/POST/PATCH/DELETE | `/api/companies` · `/options` · `/:id` · `/:id/default` | settings:manage (`/options`: any) | **Companies** — legal entities with their own branding, address and handover terms; `options` feeds the pickers for every caller |
| GET/PUT | `/api/integrations/inbound-mail` · `/test` · `/poll` · `/blocklist` · `/release` | integration:read / manage | Email-to-ticket (IMAP) — config (password encrypted, masked), test connection, manual poll, blocked senders + bulk-mail filter, re-open a filtered message anyway |
| GET/PUT/POST | `/api/integrations/mail-oauth/apps` · `/status` · `/start` · `/callback` · `/disconnect` | integration:read / manage (`callback`: state-bound) | **Connected mailbox (OAuth2)** — register the Microsoft / Google app once, sign in, keep an encrypted refresh token that serves both IMAP and SMTP |
| GET/PUT/POST | `/api/integrations/ldap` · `/test` · `/preview` · `/sync` · `/runs` | integration:read / manage | **Directory (AD/LDAP)** — config (bind password encrypted, masked), bind test, dry-run preview, run a sync, run history |
| GET/POST | `/api/me/tickets` · `/approvals/:id/context` · `/kb` | Portal (self-service) | Own tickets + replies, approver worklog for pending approvals, published KB — scoped to the caller |

<details>
<summary><b>The atomic handover basket — how it works</b></summary>

<br />

```http
POST /api/handovers
{
  "employeeId": "…",
  "documentType": "single",
  "items": [
    { "assetId": "…", "conditionNote": "New, sealed box" },
    { "assetId": "…", "conditionNote": "Used, good condition" }
  ]
}
```

In **one transaction** (Postgres `BEGIN … FOR UPDATE`): every asset is validated as `In Stock` → the receipt document is created → each asset flips to `Assigned` bound to the employee → the employee's `activeAssetCount` is incremented → one audit row is written per asset.

If **any** asset is locked, the API returns `409` with a per-asset conflict list and **nothing is written**. Row locks / transaction retries make it impossible for two operators to hand over the same laptop concurrently.

</details>

---

## 🔒 Security notes

- **Secrets never live in the repo.** `.env` is git-ignored; the setup wizard writes it with `0600` permissions and generates a strong `JWT_SECRET` and DB password for you. Database backups (`backups/`) are git-ignored too.
- **Auth:** passwords are bcrypt-hashed (cost 12); JWTs are signed HS256 with the algorithm **pinned** on verify; login uses a single error message and a constant-time compare (dummy hash for unknown emails) so it can't be used to enumerate accounts; every request re-checks the user row so role changes / disables / deletes apply instantly; **`Owner` accounts must have TOTP MFA enabled** — until they do, the middleware blocks every route except MFA enrolment, token verification and logout.
- **Access control:** every API router mounts `authenticate`, and mutating routes add `requireRole(...)`. The audit log **redacts** sensitive keys (passwords, tokens, keys) before persisting.
- **Service-desk boundaries:** Portal users are path-confined to `/api/me/*` and every read is scoped to their own employee record; ticket comments & attachments carry three visibility levels (**public / approver-only / IT-only**) enforced in the SQL `WHERE` clause of every read path, so internal notes never reach a requester and IT-only notes never reach an approver; **email-to-ticket** attributes a requester (and cross-links `[REQ-N]`) only on a provider-verified **DMARC pass**, so a forged `From` can't open a ticket as someone else, and an emailed reply is appended to a ticket only when the sender is that ticket's own requester (or DMARC-authenticated), so no one can post into a ticket by guessing its number. OAuth refresh tokens for connected mailboxes are stored encrypted and rotated; the connect flow binds its `state` to the browser and pins the JWT algorithm.
- **Uploads:** document routes validate the real file type by **magic bytes** (not the client's claim) and cap each file at 8 MB; downloads set a sanitized `Content-Disposition`. All SQL is parameterized; all rendered values are HTML-escaped.
- **Abuse protection keys on identity, not just IP:** a per-**account** login lockout (persisted, `LOGIN_FAIL_LIMIT` / `LOGIN_LOCK_MIN`, audited on trip) so a shared office IP never locks colleagues out; a per-**user** fair-use limit for logged-in sessions; and a coarse per-IP API guard as a DoS backstop, with trusted networks exemptable (`RATE_LIMIT_TRUSTED_CIDRS`). All thresholds are env-tunable.
- **Hardening:** strict Content-Security-Policy (no inline scripts, self-only), HSTS, nosniff / frame-deny / referrer / permissions-policy headers, same-origin-only CORS by default, 1 MB default body limit, `x-powered-by` disabled, a one-shot onboarding endpoint that locks itself after first use, and an `npm audit`-clean dependency tree.
- **Transport:** front the API with HTTPS (Caddy / Nginx / Traefik). Set `CORS_ORIGINS` to your exact frontend origin if it differs.

## Storage and backups

Open **Settings → System health and storage**. Owners can scan for unlinked files and set notification and outbound mail retention. Scans never delete documents. Disk readings cover the filesystem containing DATA_DIR.

Set BACKUP_ENABLED=1 to schedule database and document backups. Keep both matching files (.sql.gz and .documents.tar.gz). Schedule a quiet window because the two archives are captured sequentially. Keep JWT_SECRET separately. Test restoration on an isolated host.

For NAS storage, set NAS_BACKUP_PATH to an existing writable mount and include compose.nas.yml alongside docker-compose.yml. Check that the mount is available before starting.

As Owner, open Settings → System health and storage over HTTPS or localhost. Saving the daily schedule overrides the environment defaults. Choose local retention, provider, existing bucket, region, prefix and dedicated credentials. For private MinIO, set `MINIO_ALLOWED_ORIGINS=https://minio.example.com:9000` on the server and recreate the API container. Use trusted HTTPS origins separated by commas. Store JWT_SECRET securely apart from backups to recover encrypted credentials.

If your own certificate authority signed the MinIO certificate, copy the authority's PEM file into the data directory, put its path in `.env` and recreate the API container. The file is read once at start-up.

```sh
docker compose cp minio-ca.crt api:/app/data/minio-ca.crt
# .env
NODE_EXTRA_CA_CERTS=/app/data/minio-ca.crt
docker compose up -d api
```

The connection check uses HeadBucket. Verify write permissions with a manual backup and check both objects. Configure remote retention on the bucket.

When an upload fails, the local backup stays and only the remote copy is tried again, after 5, 15, 45, 120 and 240 minutes, five times at most. A newer backup takes its place.

Retention applies only to complete pairs the application wrote itself, named `itacm-<date>_<time>-<milliseconds>`. Files you place in the folder by hand are never deleted. The remains of an interrupted backup are removed within a few minutes of the next start and the run is listed as failed.

### Restoring a large backup by hand

Restoring from the screen is limited to 2 GiB. A larger backup is still taken, but the screen says it cannot be restored there. On a fresh installation, in the folder with docker-compose.yml and with the source server's JWT_SECRET, run the steps below. They replace the target database with the backup. Use your own names instead of `itacm` if you changed POSTGRES_USER or POSTGRES_DB.

```sh
docker compose up -d          # wait until the first page opens; this also creates the database roles
docker compose stop api
gzip -dc itacm-BACKUP.sql.gz | docker compose exec -T db psql -v ON_ERROR_STOP=1 --single-transaction -U itacm -d itacm
docker compose run --rm --no-deps -T api tar xzf - -C /app/data < itacm-BACKUP.documents.tar.gz
docker compose up -d
```

Then sign in with a restored Owner account and open a few documents to check.

Alternatively run rclone config on the host. Configure an S3 remote with the appropriate provider, endpoint, region and credentials. With a remote named archive and a bucket named itacm, copy the newest complete pair from the host-accessible backup directory using

```sh
ITACM_BACKUP_REMOTE=archive:itacm bash scripts/copy-backup.sh /mnt/nas/itacm
```

Schedule that command separately after the backup. The script does not remove remote objects. Keep credentials outside the repository.
