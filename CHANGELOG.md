# Changelog

All notable changes to **ITACM — IT Asset Control Pro** are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/) and the
project adheres to [Semantic Versioning](https://semver.org/).

## [1.26.1] — 2026-12-30

### Security

- Fix [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr) by replacing the bundled minimatch 11.0.10 with 11.0.31. The ExcelJS 6.0.2 runtime and browser code are unchanged. Archiver is now installed separately by npm.
- Add a regression test that reads a streamed Excel export using the browser import library.

### Upgrade

Rebuild the application image or run npm ci from the complete release source, including the vendor directory. No new database migrations since v1.26.0.

## [1.26.0] — 2026-12-30

### Before you upgrade

Back up PostgreSQL and uploaded files and retain your existing JWT_SECRET. Migrations 145–148 run at startup. Restore the matching backups if you need to roll back. Review the purchasing budget policy after upgrading. The initial policy charges the requesting department. Administrators can choose a central department or turn tracking off.

### What's new

- **Purchasing** — Attach files and notes to supplier quotes, compare offers side by side and see the request description before choosing. Rejections show the reason and the next action.
- **Licenses** — Reclaim seats after a user reports they no longer need them. Authorized staff can assign directly or send an assignment for approval from either the employee or license screen.
- **Notifications** — Open the relevant approval directly and manage personal notifications by type.
- **Service Desk** — Find active templates and quick requests, follow aligned request milestones and see localized satisfaction receipts in light and dark themes. The first rating is preserved across channels.

### Fixes

Resolved 32 QA findings across approvals, inventory, Service Desk and integrations, including SLA calendar handling.

## [1.25.0] — 2026-12-28

### Before you upgrade
Back up PostgreSQL and uploaded files, and keep your `JWT_SECRET`. Database migrations 133–144 run at start-up. To return to an older version, restore the backup; starting the old image alone is not enough.

- **API keys:** Keys with wider access than the permission group of the account that created them are revoked during the upgrade. **Integrations** shows the reason. If an external system uses one, create a new key from an account with suitable access.
- **Budget sharing:** The renewal module switch is gone. If the module was off or never turned on, earlier budget shares are deleted. The audit log records who had which department; share again if needed. If the module was on, shares are kept. The budget screen is now available in every installation to administrators with access.
- **Health check:** `/api/health` no longer returns `dataDir.path` or `dataDir.error`. If your monitoring reads them, use `dataDir.writable`. It now returns 200 instead of 503 while every connection is busy but the database still answers.
- **Empty server settings:** Saving empty SMTP, IMAP or LDAP settings when no server is stored now returns 400. Check any scripts that call these endpoints.
- **Microsoft mail method:** If incoming or outgoing mail uses the Microsoft method with a server that is not Microsoft's, mail stops and the screen gives the reason. Correct the server name after the upgrade and resend any messages marked as failed.
- **Older backups:** Two-step verification keys are now encrypted at rest. Backups made before this version hold them as plain text. Delete old backups you no longer need, local and remote. If others may have seen one, set up two-step verification again for the accounts in it.
- **`JWT_SECRET`:** If this value changes, authenticator codes stop working. A backup code or the `--clear-mfa` command is needed; see the operations guide.
- **Resolving tickets:** A resolution code and note are now required. Tools that resolve tickets through the API must send both.

### Purchasing and budgets
- Orders and budgets share one **Purchasing** menu. Old addresses redirect there.
- Filter ageing devices in Hardware or Network & Servers and add them to a purchase in bulk.
- See the remaining budget on quotes, approvals and orders. Going over shows a warning and does not block the order.
- Choose which old devices a partial delivery replaces. Return, dispose of or sell the old device, or keep it in use.
- The purchase price is recorded on received devices.
- Deleting a department with a budget, open purchases or teams asks where they should move.

### Verification
- Send device and phone line checks to managers instead of employees.
- Items nobody could confirm wait for IT in their own review list.

### Service Desk
- The resolution clock stops while a ticket is waiting, resolved or in approval, and continues with the time left.
- A reply to a resolved ticket reopens it. Closed tickets stay closed.
- Reports count the first resolution, leave out waiting time and show tickets nobody answered.
- People in the built-in Helpdesk and Admin permission groups can now open, answer, assign and resolve tickets, and receive ticket notifications. If you set ticket permissions on these groups yourself, your settings are kept. An administrator without ticket access can no longer add people to these groups.

### Email and backups
- Outgoing email is retried after temporary failures, and delivery problems appear on the ticket. Replies also reach senders without an account.
- Unencrypted mail connections need your explicit permission. Existing settings keep working.
- If a remote backup upload fails, only the remote copy is retried and the screen gives the reason. Packages with missing documents are not restored.
- Use `NODE_EXTRA_CA_CERTS` for your own certificate authority.

### Interface
- Irreversible actions are confirmed in one consistent window that explains what will happen.
- Server messages and record history appear in your language, in all 12 languages.
- Buttons and notifications are readable in the dark theme. Device details open with an ad blocker on.
- A short database outage no longer signs you out.

### Security
- Tighter limits for API keys, permission groups, roles and department scope.
- Stricter checks on the AI assistant's data queries and user scope.
- Stronger handling and ticket matching of incoming email.
- Responses to signed-out visitors no longer include server details.
- A workspace can no longer be left without an active Owner.

We recommend updating for these fixes.

## [1.24.0] — 2026-12-21

### File scanning

- Scan PDF and image uploads with ClamAV before storage. Reject blocked files and return HTTP 503 if scanning cannot complete.
- Accept PNG, JPEG and WebP logos. SVG logo uploads are no longer supported.
- Keep incoming email replies even if an attachment cannot be accepted. Existing files are not rescanned.

### Service Desk access

- Control Report, Settings and Team workload independently with `ticket:report`, `ticket:configure` and `ticket:workload`. The UI and API enforce the same permissions.
- Ungrouped Helpdesk accounts inherit these switches from the Helpdesk system group. All three are off by default. Custom groups use their own grants.

### Performance and inventory

- Move password checks off the HTTP event loop. Configure a separate, finite request quota for offices sharing one public IP.
- Protect stock movements, license assignments and repair transitions against conflicting updates.

### Upgrade

Back up PostgreSQL and uploaded files. Update the Compose configuration and run `docker compose up -d --build` to start the new ClamAV service. Check signature updates with `docker compose logs clamav`. Standalone deployments require a private ClamD endpoint configured with `CLAMAV_HOST` and `CLAMAV_PORT`. Uploads remain unavailable until the scanner is ready.

Review existing group grants. `ticket:manage` no longer grants reporting or configuration automatically. Explicit grants remain in place. Enable `ticket:workload` for groups that need the team panel.

## [1.23.2] — 2026-12-21

### Hardware purchasing and receiving

- Open **Hardware → Purchasing** to compare quotes, route approvals and record orders.
- Scan serial barcodes or paste up to 100 serial numbers per delivery. Each new device gets an inventory tag and a receipt linked to the order.
- Receive partial shipments and track the outstanding quantity. Duplicate serials roll back the batch. Existing devices must be eligible stock.

### License reviews

- Ask employees or managers to review assigned software independently of hardware checks.
- Schedule recurring campaigns for teams and departments, send reminders and track responses.

### Daily operations

- Reserve equipment for an employee, review loan extension requests in the approval inbox and select a reviewer for data disposal.
- Choose which event types appear on the IT calendar.
- Helpdesk can load eligible assignees without user administration access. Portal and Helpdesk screens skip unnecessary privileged requests.

### Upgrade

Back up PostgreSQL and uploaded files before updating. This release includes migrations 128–131 for disposal reviewers, loan approvals, reservations and license campaigns.

## [1.23.1] — 2026-12-20

### Loan extensions

Employees can request more time in **My Assets**. IT can approve or decline with a reason. Review history, in-app notifications and email updates keep both sides informed. Approval resets reminders.

### Refresh budget

- Set annual department budgets as Owner or unrestricted IT administrator. Share read-only summaries with selected managers and revoke access at any time.
- Compare approved commitments, orders and delivered amounts by currency. Track partial deliveries, flag overspending and export Excel reports.
- Link renewal drafts to the original asset and prevent duplicate open drafts.
- Use the new screens in 12 languages, including mobile and dark mode.

### Upgrade

Back up PostgreSQL first. Startup applies migrations 126 and 127. Refresh budget remains off by default. Configure mail delivery for email notifications.

## [1.23.0] — 2026-12-20

- Set a return date in the handover basket and optionally link an open repair. Overdue equipment stays assigned until returned.
- Reserve shared equipment for a date range. Release the booking before handover.
- Request disposal approval, attach evidence, collect independent verification and download a PDF record. The evidence requirement for sales and scrapping is opt-in.
- Localize lifecycle screens in 12 languages. Disposal certificates use a bilingual Turkish/English format.
- Add an optional Owner-only refresh budget, disabled by default. Apply database migration 125.

## [1.22.0] — 2026-12-20

- Limit employee imports to direct members of mapped Entra groups. Keep AD/LDAP and local sign-in available.
- Compare tenant-wide Microsoft 365 seats with linked employees and departments. Estimate the annual cost of unused seats from your monthly unit price.
- Review integration failures and recovery notifications. Optionally queue one Service Desk ticket on the third consecutive failure.
- Find duplicate serial numbers, missing warranty dates, inactive assignees and missing departments. Open the affected records from the report.
- Apply migration 124 for integration health and optional ticket escalation.

## [1.21.0] — 2026-12-20

- Enable Microsoft sign-in alongside local accounts and AD/LDAP. Review matching accounts before linking identities.
- Sync people, managers and optional photos through Microsoft Graph. Preview changes and schedule hourly or daily updates.
- Map direct group memberships to ITACM roles, review conflicts and inspect sync history from the Owner console.
- Manage the integration on desktop or mobile with dark mode and 12 interface languages.

- Apply PostgreSQL migration 123 for configuration, linked identities and sync history.

## [1.20.1] — 2026-12-20

- Complete 292 previously untranslated interface entries across the supported languages.
- Show a multi-department verification campaign under each relevant department without duplicating the event in the IT calendar.
- Reject year zero before querying the calendar. Add regression checks for date boundaries, duplicate plans and untranslated entries.

## [1.20.0] — 2026-12-20

- Plan maintenance and review upcoming deadlines in the IT calendar. Export filtered events with reminders to ICS.
- Route purchases by department and amount, review aging approvals and require rejection reasons.
- Manage sessions, temporary locks, group MFA and trusted networks in Security Center.
- Review costs and service levels in the executive dashboard. Owners can enable monthly PDF reports.
- Localize the new screens in all 12 interface languages. Personal security settings remain available from the sidebar profile.

### Upgrade from v1.19

Back up PostgreSQL and uploaded files. Apply migration `122_operations_center.sql`. Review `calendar:read`, `executive:read` and `security:manage` in the permission matrix. Configure SMTP for email delivery.

## [1.19.0] — 2026-12-20

- Review active sessions, failed sign-ins, account lockouts and local MFA coverage in the new Security Center.
- Search the permission matrix by module or permission key. The matrix reads the server schema and supports mobile layouts and dark mode.
- Delegate security monitoring, storage visibility, automation, purchasing and scheduled summaries separately. Scheduled reports recheck permissions before delivery.
- Record invalid MFA sign-in attempts without storing the submitted code.

### Upgrading from v1.18

Back up PostgreSQL and uploaded files before upgrading. Apply migration `121_center_permissions.sql` and review custom groups. The built-in Admin group gets Security Center and storage read access. Backup configuration and recovery remain Owner-only.

## [1.18.0] — 2026-12-20

- Route device sales to a manager or allow direct sales according to company policy.
- Review logins, revoke other sessions and opt into browser notifications from Dashboard → Account security.
- Customize dashboard cards, monitor SLA deadlines and review team workload.
- Schedule PDF and Excel summaries, record partial receipts and track missing assets by company.

### Upgrade

Back up PostgreSQL and uploaded files before upgrading. Apply migrations 119 and 120. Configure `VAPID_SUBJECT` and HTTPS for Web Push and SMTP for scheduled reports.

## [1.17.0] — 2026-12-20

### Backup and recovery
- Notify active owners and admins when a backup fails or a remote upload fails. Email delivery requires SMTP.
- Check database connectivity, storage access, backup tools, SMTP configuration and backup freshness.
- Verify local, Amazon S3 or MinIO backup pairs and export a recovery package for a fresh installation. The package limit is 2 GiB.
- Fix imports into PostgreSQL 16 from newer dump clients and roll back staged documents if database restoration fails.

### Automation center
- Create up to 30 custom rules, preview new matches and run saved rules manually or every five minutes.
- Send owner email digests or open grouped Service Desk requests. Review outcomes and retry failed actions.

### Upgrade
- Back up the database, documents and original `JWT_SECRET` before upgrading. Apply migrations 117 and 118. Remote recovery requires list and read permissions.

## [1.16.4] — 2026-12-20

### Product tours
- Explore five common tasks after first sign-in, or open the full tour from Help. Only modules available to the signed-in account appear.
- View 16 module screenshots in each of 12 languages. Use the numbered markers, zoom, keyboard controls or direct module links.

### Backups
- Owners can review the last 12 backup results and the last successful remote upload under the current settings.
- Incomplete SQL and document pairs no longer count towards the daily backup or retention limit.

### Ubuntu installation
- Select an assigned private IPv4 address for trusted LAN access, or keep the default local SSH tunnel. LAN mode uses unencrypted HTTP.
- For installations created by the Ubuntu script, switch with `bash scripts/install-ubuntu.sh --lan <server-ip>` or return to local access with `bash scripts/install-ubuntu.sh --local`.

### Upgrade
Keep the existing environment and volumes. Rebuild the API using your usual Compose profile to apply migration 116.

## [1.16.3] — 2026-12-19

### Ubuntu installer
- Select a local port with `--port` on first install. The installer checks for occupied ports when `ss` is available.
- Resume interrupted installations with the saved port and credentials. Incomplete or duplicate installer settings stop startup before provisioning.
- Improve Buildx package selection and add installer regression tests.

### Fresh install on Ubuntu 24.04
```bash
git clone --branch v1.16.3 https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh --port 8080
```

Omit `--port 8080` for the default port 8000. To resume, keep the original `.env` and run `bash scripts/install-ubuntu.sh` from the same directory. Existing deployments should use their usual Compose upgrade procedure.

## [1.16.2] — 2026-12-19

### Ubuntu 24.04 quick start
On a fresh server with Git installed, run

```bash
git clone --branch v1.16.2 https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh
```

- The installer asks before installing missing packages, checks Docker permissions and waits for healthy services. Host Node.js and npm are optional.
- Fresh Ubuntu installations bind to loopback. Follow the displayed SSH tunnel instructions for remote access and create the Owner account in the browser.
- The setup key no longer appears in application logs. Run `docker compose exec api node scripts/setup-key.js` privately on the server. Use sudo if required.
- Existing installations should retain their .env and volumes and rebuild with their usual Compose profile. The new installer is for fresh installations.

### Verification
Clean Docker startup and web setup passed. Ubuntu package installation and permission handling were simulated.

## [1.16.1] — 2026-12-19

### Added
- Owners can schedule daily backups, set local retention, test bucket access and start manual backups from System health and storage.
- Amazon S3 and MinIO support with encrypted credentials, HTTPS, restricted private destinations and redacted audit entries.

### Fixed
- The setup wizard hides password input, checks Docker Compose and detects Docker socket permission errors.
- The installation guide now covers Ubuntu 24.04 and the first-login password file.

### Upgrade
Rebuild the API container to install the new dependencies and apply migration 115. Existing environment defaults remain active until an Owner saves settings. The connection test checks bucket access only. Run a manual backup to verify uploads and configure retention on the bucket separately.

## [1.16.0] — 2026-12-19

### Digital handovers and inventory verification

- Confirm or dispute individual devices. Reuse the original incident when IT requests approval again and export confirmation evidence as a PDF.
- Schedule verification campaigns by department or employee. Track missing and damaged devices through linked tickets.
- Scan equipment into a shared handover basket or reserve it for onboarding.

### Operations and reliability

- Review storage use, disk alerts and retention settings. Scheduled backups now include matching database and document archives.
- Follow live notifications, mute selected events and retry eligible outbound messages.
- Start with a redesigned setup wizard, optional service desk and password confirmation. Explore updated mobile lines, consumables and repair views.

### Upgrade notes

Back up your database, documents and environment before updating. Rebuild the Compose services with your existing profile to apply log rotation and PostgreSQL shared memory settings. Migrations run on startup. Automatic backups remain opt-in. S3 and MinIO copies use a server-side rclone remote.

## [1.15.0] — 2026-12-18

### HR workflows and mobile improvements

- Plan reporting line changes for offboarding, review acting assignments and schedule access closure. IT can request additional approval for an exit.
- Choose a personal or corporate address for onboarding mail.
- Import historical handover PDFs directly into employee archives without creating manager approvals. Prefer recipient fields over issuer signatures and label imported documents separately.
- Improve mobile dark mode, compact tables and the PDF review picker.


## [1.14.0] — 2026-12-18

### Handover form designer

- Choose from ten A4 designs for each company or use the workspace default.
- Customize fields, headings, signature labels and the return section. Duplicate a shared template to tailor it for one company.
- Preview four or 25 devices, browse pages and enlarge the form before saving.
- Keep the selected design and the live preview in sync when switching templates or companies.
- Use the employee’s company template for new handovers and retain the original design on issued forms.

## [1.13.0] — 2026-12-16

### Device and Employee 360°

- Open the assigned employee from a device or inspect a device from an employee profile. Close the detail panel to return to the previous record.
- Review warranty, book value, lifecycle history, linked tickets and repair records in the device profile.
- Search long equipment lists by asset tag, model or serial number. On narrow screens, assigned devices, infrastructure and mobile lines appear as cards.
- Navigate profile tabs with the keyboard and see pending handover acknowledgements and scheduled onboarding in the employee profile.

### Documentation and fixes

- Play a silent product preview in both READMEs and open the full video with a click.

- Update the locked semver dependency to 7.8.6.
- Complete missing locale entries and check all 12 languages for missing values and placeholder mismatches.
- Allow a handover for an employee with only mobile lines. Prevent printing an incomplete current inventory.
- Add a guided installation page with a product tour and separate local, TLS and Cloudflare commands.

## [1.12.0] — 2026-12-16

### Service desk and approvals

- Assign an active ticket to yourself directly from the detail view. The action follows existing update and assignment permissions.
- Staff and requesters can see the current approval step and outstanding names. Parallel approvals distinguish a single required response from unanimous approval.
- Improve workflow transitions, SLA tracking, subtasks, employee replies, notifications and onboarding and offboarding mail routing.

### Inventory and operations

- Paginate long handovers across A4 sheets with a shared reference, continuous numbering and signatures on each sheet. The optional return form appears on the last sheet.
- Refresh the dashboard, device inventory, network topology, catalog, providers, contracts, reporting and barcode previews for desktop and mobile.
- Add operations and procurement tracking, import queues and license responsibility records. Improve department and manager assignment.

### Dependencies and upgrade

- Replace ExcelJS 4.4.0 with the pinned @andreeewill/exceljs 6.0.2 fork for workbook import, export and streaming. This removes the original glob and unzipper packages from the installed dependency tree.
- Use Node.js 22.13 or later for native installs. The Docker image uses Node.js 26. Back up the database and document storage before applying migrations 098 through 103.

## [1.11.0] — 2026-11-15

### Added
- **Several companies under one roof (holding support).** A group that runs more
  than one legal entity can now register each of them in **Product Catalog →
  Companies**, optionally nested under a parent, each with its own logo, address,
  tax details and handover terms. Devices, employees, mobile lines, licences,
  contracts, consumables and stock counts all carry an owning company, and the
  Hardware and Employees lists gain a Company column and filter.

  The **zimmet form is issued under the employee's own company** — its logo,
  address and terms head the page. A device belonging to a sister company can
  still be handed to that employee: the form then adds an **Owner Company** column
  naming the actual owner on those rows, and a clause stating that the equipment
  is that company's property and is handed over for business use only. A third
  document option, **one document per owner company**, splits the basket so each
  entity gets a form covering just its own property. The letterhead and each
  line's owner are snapshotted onto the receipt when it is created, so a reprint
  years later matches the signed original even after a rename or a transfer.

  Reports gain a **company scope selector** that applies to every preset report
  and the KPI tiles, a Company column on the row-level reports, and two new ones:
  **Inventory by Company** and **Cross-Company Assignments** — the list of devices
  sitting with someone who works for a different group company. The AI assistant
  can query the company dimension too.

  Every branding field is optional and falls back to the workspace values from
  Settings, so a single-company install is untouched: no extra column, no extra
  filter, no company picker, and the existing Settings screen still renames the
  company on the zimmet header exactly as before.
- **Connect a mailbox by signing in (delegated OAuth2), the Jira-style flow.**
  Instead of typing a client secret per mailbox, an operator registers ITACM once
  as an OAuth app (Microsoft and/or Google, with the shown redirect URI), then
  clicks **Connect Microsoft** / **Connect Google**, signs in at the provider, and
  ITACM keeps a refresh token. One connection serves both email-to-ticket (IMAP)
  and outgoing mail (SMTP) — pick **Connected mailbox (OAuth)** as the auth method
  on either. The refresh token is stored encrypted and rotated automatically; the
  connection can be disconnected from the same screen. Works for Gmail/Workspace
  (`https://mail.google.com/`) and Microsoft 365 / Outlook.
- **Microsoft 365 mailboxes (OAuth2) for email-to-ticket and outbound mail.**
  Microsoft turned basic auth (username + password) off for Exchange Online and,
  since 2024, for Outlook.com — a password no longer connects there. Both the IMAP
  poller and the SMTP sender can now authenticate with **Microsoft app-only OAuth2**
  (client-credentials): set the tenant, client ID and client secret from an Entra
  ID app registration (granted `IMAP.AccessAsApp` / `SMTP.SendAsApp`, scoped to the
  one mailbox), and ITACM mints and refreshes its own tokens — no interactive
  sign-in, suited to an unattended service-desk mailbox. Password auth stays the
  default and is unchanged for Gmail, iCloud, Zoho and other IMAP hosts. The token
  layer is provider-agnostic, so Google OAuth2 slots in next.
- **Email-to-ticket is now a two-way thread.** A staff reply to a ticket that came
  in by email is sent to the requester with a dedicated, editable **Service desk —
  reply** template (Integrations → Email templates), the subject carrying
  `[REQ-1234]` so the answer threads back. When the requester replies to that
  email, their message is appended to the ticket as a public comment and any
  attachments (PDF/PNG/JPEG/WebP, ≤8MB, checked by magic bytes) are carried across
  — inline signature images are ignored. A reply is appended only when the sender
  is the ticket's own requester (or DMARC-authenticated), so no one can post into a
  ticket by guessing its number.
- **Open a skipped mail anyway.** A message a filter refused is kept with its
  mailbox id, and the Blocked-senders sheet gains an **Open anyway** action that
  re-fetches it and turns it into a ticket despite the filter. The skip list is
  now durable rather than in-memory, so it survives a restart.
- **The requester is told their ticket exists.** A new editable **ticket
  acknowledgement** template is sent when a ticket is created: the number, the
  subject echoed back, the priority it landed on, and a link that opens that very
  ticket — staff land on the ticket detail, a Portal or HR account on the same
  ticket in its own self-service view. A requester the install knows always gets
  it; a sender matching no employee only does once the desk turns on **answer
  senders who are not in the system** under Integrations → SMTP, because replying
  to a stranger confirms the mailbox is live.
- **Requesters can rate a resolved ticket straight from the mail.** CSAT used to
  be given only inside the Portal, which most requesters never open. The
  resolution mail now carries five star links; the page they open asks for one
  confirming click (mail scanners follow links, and a scanner's score cannot be
  told apart from a person's), takes an optional comment, is localised and works
  without JavaScript. A link rates one ticket once, for thirty days from the
  resolution; a spent link shows the score given, an expired one says so and
  points at replying to the mail instead, and reopening the ticket voids the link
  — a fresh one is sent if it is resolved again.
- **Link duplicate reports to one ticket and close them together.** The ticket
  detail lists the requester's other open tickets (matched by sender address for
  emailed tickets too) and ticking one links it to the ticket being worked.
  Resolving or closing the master carries its followers with it, each notified
  under its own number and given the master's resolution note if it has none. It
  is deliberately not a merge: every ticket keeps its requester and history.
  Followers also take the master's impact, urgency and category — so priority and
  SLA target follow — and get its assignee when they have none; a follower that
  already has an owner is never reassigned. Links are one hop deep.
- **Adverts are closed as adverts.** The bulk-mail filter gains a disposition:
  open no ticket (as before) or record one that is already closed with the new
  resolution **spam** — no SLA clock, no assignment rules, no acknowledgement — so
  a newsletter is on the record without counting against response times. For
  marketing that gets past the header-only filter, the ticket detail offers
  **Close as an advert**: it closes the ticket as spam, replaces its category,
  removes its SLA (recorded in the activity trail), takes linked duplicates with
  it, and asks whether to block the sender too.
- **VIP requesters.** An employee can be flagged VIP, and their tickets are
  raised one step of **urgency** — which the priority matrix carries into
  priority and the SLA clock — rather than being pinned to a priority. In the
  new-ticket form the raise happens visibly and can be dialled back; on the
  server it applies only where nobody chose an urgency (Portal, inbound email,
  API). The badge shows in the directory, the profile, the queue and the ticket
  detail, and the assistant can answer questions about VIP tickets.
- **An advanced tab behind the service-desk report, and an Excel workbook.** The
  new tab shows the backlog curve (opened minus resolved across the window), SLA
  compliance by priority and by agent with the ticket count beside every
  percentage, the biggest overruns, CSAT per agent, fleet age and devices per
  company. The same data downloads as a real `.xlsx` — fifteen sheets with frozen
  headers, filters and in-cell data bars — and a CSV gives one row per ticket with
  both SLA clocks beside their targets. Sections follow the user's permissions
  rather than refusing the whole report. The daily trend chart now fills the panel
  on short ranges and labels only as many days as fit.
- **The AI assistant can see the service desk.** Asked how many tickets were
  opened, it used to count audit-log entries, because it had no ticket data at
  all. It now has curated, read-only views of tickets, problems and changes —
  names resolved, free-text bodies and comments left out — subject to the same
  per-record permissions as the UI.
- **Pick the IMAP folder from the mailbox.** A **List folders** button on
  email-to-ticket asks the mailbox what folders it has and offers them as
  suggestions (Gmail's `[Gmail]/All Mail` included), since a mistyped folder
  fails with the same error as a wrong password. A server that refuses the
  listing leaves the field typable.
- **HR names the new hire's manager and legal entity on the onboarding ticket.**
  The employee record does not exist when HR files the ticket, so neither could
  be set and nobody set them afterwards. The onboard form now has a manager
  picker and, on installs with more than one company, an entity picker that
  defaults to the holding; both are shown to IT in the review dialog and written
  to the employee on approval. The manager must be an active employee and the
  entity a live company, checked when the ticket is filed. An existing employee's
  manager is only filled in, never overwritten, and employees created through the
  HR flow now always get a company instead of none.

### Changed
- **The new-ticket form follows the order the call goes.** It opens with **who
  the ticket is for**, and picking a person narrows the asset picker to the
  devices they hold (a **Show all** link backs out) and shows their department
  and device count. Section headings gave way to three quiet groups — who, what is
  wrong, how it is handled — so the form fits without scrolling, the subject (the
  only required field) stands out, and impact, urgency and category share a row.
  The template picker is now searchable and shows each template's category and
  approval chain before you pick it.
- **Requesters are mailed only what is news.** Status-change mail used to go out
  on every transition, including the desk's own bookkeeping. The requester now
  gets a mail when the ticket is **resolved** (its own template, quoting the
  resolution note, with the rating links) or **cancelled**, and nothing for the
  steps in between. Assignee notifications are unchanged. The resolution note no
  longer saves on blur: it has a **Send** button (or Ctrl/Cmd+Enter), and a note
  typed but not yet sent rides along with the status change, so the mail is never
  sent empty.
- **Approval mails open the thing being approved.** A ticket approval mail links
  to that ticket, whose detail carries Approve / Reject; other approvals open the
  inbox at that request, and the requester's decision mail opens their own
  ticket. Portal and HR approvers are carried to the approval on their own page.
  A link to something already decided says so instead of opening a blank page.
  Templates gain `{{approvalUrl}}` and `{{requestUrl}}`.
- **Integrations is one pane at a time.** The fifteen configuration sections sit
  behind a sticky side nav with a filter box, fronted by an overview board that
  shows what is actually live (active webhooks, API keys, customised mail
  templates and so on). Sections can be linked to directly. Behaviour and
  permissions are unchanged.
- **The mailbox OAuth callback page looks like ITACM and keeps an error on
  screen.** A refusal from the provider (`redirect_uri_mismatch`, revoked
  consent, expired state) is shown in the provider's own words with what to
  check, and no longer auto-dismisses after 2.5 seconds. A manual poll now reports
  every outcome — created, appended, filtered, duplicate, failed — and says why an
  empty run was empty instead of a bare "0 tickets".
- **Product catalogue redesigned.** Every word list on the page — categories,
  brands and models, locations, departments, CPU/RAM/storage, legal entities,
  ticket and supplier categories — shares one index, one layout and a search.
  Category lifespans come first, drawn as lengths on one shared scale, and are
  **set by dragging** the bar (keyboard and screen-reader accessible) as well as by
  typing. A model's bar shows how far it departs from its category's figure, so
  an override is visible at a glance and an inheriting model draws nothing. Each
  entry shows how many assets use it, so dead wood is easy to spot. Ticket
  categories now add and remove with an immediate save like the other lists.
- **Consumables shows what to order.** Stock is drawn against each item's own
  minimum, short items come first ordered by how short they are, and handing one
  out is a minus button beside the count. The status pill, the table header and
  the column picker are gone; edit and delete appear on hover or focus.
- **Maintenance leads with how long a device has been away.** Each repair shows
  the elapsed day count as its headline, longest first, grouped by service
  company. Notes only announce themselves when there are any, and **Came back**
  appears on hover.
- **Mobile Lines reads as the bill.** The page opens with one sentence — the
  monthly cost and how much of it goes to lines nobody holds — and lists idle
  lines first. Lines reserved for an onboarding sit in their own group and stay
  out of the idle total. Numbers are grouped as they are read aloud, money stays
  aligned down the page, and the row rearranges itself on a phone. The column
  picker is gone; the SIM serial is still searchable and on the edit form.
- **Phone cards for the service-desk lists.** On a phone, tickets, problems,
  changes, Portal requests and knowledge-base articles are now a card each instead
  of a stack of label/value rows: the subject or title first, priority or risk as
  the card's coloured left edge, status as the only filled chip, and extra lines
  only when they carry something (an asset, a VIP requester, a pending approval, an
  SLA that is still running).
- **The HR requests screen and the onboarding device picker are redesigned.** The
  onboard form is split into sections, and its equipment checklist is a grid of
  tiles with a quantity stepper (1–99); the offboard form gains an explanatory
  note, and the requests list filters with a segmented control showing a count per
  status. In the onboarding-due dialog, reserving devices happens in a titled
  panel with hardware and lines in counted groups, a selection counter, a clear
  link and a **Reserve selected** button that stays disabled until something is picked.
- **Handover signatures carry the form's date.** Both signature boxes on a
  handover print the transaction date in the PDF and on screen instead of asking
  for it by hand; a form with no usable date keeps the write-in line. Return
  signatures are unchanged.
- CI now tests on Node 22, the floor the app already declares.

### Fixed
- **Email-to-ticket no longer opens the same ticket over and over.** The poller's
  only guard against re-reading a message was the IMAP `\Seen` flag, which iCloud
  (and any second mail client on the mailbox) resets — so every couple of minutes
  the same email opened the same ticket again. Messages are now de-duplicated by
  Message-ID (a content hash when the header is missing), recorded durably, so a
  message becomes a ticket at most once whatever the mailbox does with the flag.
- **Email-to-ticket on a well-used mailbox reaches today's mail.** Pointed at an
  inbox with thousands of unread messages, every poll started at the oldest and
  never got to new mail; and the connection dropped partway through each run, so
  the poller opened one ticket and then stalled on it. The first poll now adopts
  what is already in the mailbox as history and says so; later polls read only
  newer mail, at most 25 messages per run, keeping their place message by message.
  Mail somebody already opened in a mail client still becomes a ticket, and a
  message is only marked read once there is a record of what happened to it, so
  nothing vanishes without a trace.
- **Replies reach the ticket and carry their files.** When outgoing and incoming
  mail use different mailboxes, a requester's reply went to the sending account,
  which nothing polls; ticket mail now sets the intake mailbox as Reply-To. Files
  attached to a staff reply are now sent with it (up to 12MB, public attachments
  only). Nobody is mailed about their own action any more. Staff replies to
  requesters, which were silently not being sent because the reply template was
  never registered, go out again, and the template preview shows sample ticket
  data instead of raw placeholders.
- **A reply lands on the ticket without the whole thread it quoted.** Inbound
  bodies are trimmed where the sender's mail client started quoting, judged by
  quoting markers rather than wording; a reply that is nothing but a quote is kept
  as is.
- **Mailbox failures say what failed.** A failed IMAP test logs the auth method,
  host, account, folder and the server's own response, instead of a bare "Command
  failed", and starting a mailbox OAuth flow logs the redirect URI in use — the
  usual cause of `redirect_uri_mismatch`, and the Settings App URL silently
  overrides `APP_URL`. No passwords or tokens are logged.
- **An OAuth SMTP mailbox can be saved without a password.** Choosing **Connected
  mailbox (OAuth)** with the password left blank was refused with "SMTP password
  is missing".
- **A template approval chain that opens nothing now says why.** With request
  approvals switched off, tickets from a template with an approval step looked
  like tickets that needed none. The ticket now records why no chain opened
  (module off, no requester, nobody to ask), and the template dialog warns under
  the switch while approvals are off.
- **An HR account can open a ticket of its own.** A confined HR login was limited
  to HR requests and My assets, so it could not raise a ticket, and ticket links
  in its mail bounced it home. It now reaches its own tickets, the help centre and
  its notifications, and a mailed ticket link opens the ticket — nothing beyond
  the self-service routes HR was already allowed.
- **A ticket opened from the report has a way back.** Opening a ticket from the
  report's agent drill-down wiped the report; the detail now opens on top with a
  Back button.
- **Onboarding device picker keeps its selection.** Typing in the filter cleared
  the ticks on devices already picked while they were still reserved on save; the
  ticks now survive filtering, phone search
  matches digits regardless of spaces, the remaining English strings are
  translated, and the **Delivered** pill on HR requests is styled.
- Smaller fixes: the **Show all** link under the asset picker works; the
  knowledge-base priority stripe no longer covers the first letter of a title on
  phones; filtered-out catalogue rows no longer keep rendering.

### Security
- **`/api/config` no longer describes the organisation to anonymous callers.** The
  public answer the login screen needs used to include the postal address,
  departments, offices, asset-tag scheme, approval policy and handover templates.
  Anonymous callers now get only branding, language and setup state; the rest is
  sent once signed in.
- **Confined roles (Portal, HR) are checked against a normalised path.** Path
  traversal and encoded forms such as `/api/me/../tickets` are refused rather than
  matched by prefix. It was not exploitable behind the current router, but no
  longer depends on that.
- **Three holes in the new ticket mail features closed.** A crafted From header
  could get a whole domain blocked (a blocked address taken from a message now
  needs a local part); a Helpdesk agent could write to the mail blocklist through
  **Close as an advert** (blocking now requires integration management, checked
  before anything is written); and a Portal requester could see the master
  ticket's subject and status through a duplicate link (link fields are dropped
  from self-service payloads).
- **The public rating page is rate-limited and its scripts run under a nonce.**
  `/csat` falls under the per-IP limit, unexpected errors are not echoed to the
  public, and the rating and mailbox-OAuth pages carry a per-response CSP nonce —
  the OAuth page's script, which strips the signed state from the address bar, had
  never been allowed to run.
- **The mailbox OAuth callback is bound to the browser that started it** with an
  HttpOnly cookie, like SSO, and its signed state is verified with a pinned
  algorithm.
- **The AI assistant treats tool results as data.** Ticket subjects written by
  Portal users now reach the model, so text inside query results is never taken
  as instructions.

### Dependencies
- nodemailer 9.0 → 10.3, imapflow 1.7 → 2.10, ldapts 8 → 9.2, dotenv 17 → 18,
  mailparser 3.9 → 3.14, body-parser 2.4, express 5.3, pdfjs-dist 6.4,
  openid-client 6.8.8, ip-address 10.7.5, brace-expansion, and the
  production-minor-patch group. exceljs is new, for the report workbook.

## [1.10.0] — 2026-09-06

### Added
- **Email-to-ticket can now refuse a sender.** A mailbox pointed at a real inbox
  turns everything it finds into a ticket — a newsletter digest arrives and
  becomes an incident like any request. Integrations → Email-to-ticket gains a
  **Blocked senders** sheet: add a single address (`news@medium.com`) or a whole
  domain (`medium.com`, subdomains included) and that mail never opens a ticket.
  The list lives on its own endpoint, so editing it cannot save a half-typed
  connection form, and vice versa.

  An optional switch also skips newsletters and automated mail. It reads
  **headers only** — `List-Unsubscribe`, `List-Id`, `Precedence: bulk`,
  `Auto-Submitted`, `X-Auto-Response-Suppress`, `Feedback-ID` — the markers a
  mass-sending platform sets and a person writing to the desk does not. Nothing
  is judged by subject or body wording, which is how a real request from a
  supplier would have been dropped. It is **off by default**, because a desk fed
  by a mailing list would trip `List-Id` on every genuine message. Skipping an
  auto-reply also breaks the acknowledgement ↔ out-of-office loop.

  Neither rule deletes anything: the message stays in the mailbox, the last 25
  refusals are listed in the sheet with sender, subject and reason (in memory,
  cleared on restart), and each carries a one-click **Block** for its sender. A
  manual fetch reports what the filters skipped alongside what it created.
- **Inbound tickets now reach the person who wrote in.** Notifications key off the
  requester's employee row, so a ticket with no match notified nobody — which was
  every inbound ticket. The sender is now matched to an employee by From: address.
  Matching does not imply the identity was proven: an unauthenticated sender keeps
  a visible "matched, not verified" flag, and the identity-sensitive path
  (cross-linking a note into another ticket by number) stays gated on a
  DMARC-authenticated sender.
- **Directory sign-ins are named in the audit log.** An LDAP/AD sync records which
  accounts it creates and which it re-roles, so a role change that arrives through
  the directory is no longer invisible in the log.
- **Access log.** One line per API request on stdout — who, when, what, from where
  — for answering "what did this person do at 14:30" without standing up a new
  table. Credentials in the path are redacted, query values are dropped (keys
  kept), and the real client IP is recorded from behind the tunnel.
- **Refused sign-ins are recorded** and kept for seven days, so a burst of failed
  logins is visible after the fact.
- **SSO tells you why a sign-in was refused** and offers an account picker instead
  of a dead end when the wrong account was used.
- **SLA breaches get their own editable email template**, shown alongside the
  others on the mail-templates screen.
- **Send a ticket to a named approver**, not only up the org chart — with a guard
  that stops an agent routing a ticket to their own employee row and approving it.
- **Portal request creation, redesigned.** Choose the request kind first, then
  describe it; request types are grouped by category and searchable; and a
  request's detail view shows its journey rather than restating its properties.
- **Bulk zimmet trusts a scan as far as it was read.** OCR read-quality now caps
  how much an exact name match is trusted, so a poorly-read scan cannot claim
  certainty.
- **Seed data**: a year of service-desk history sized from headcount, and a script
  that backfills the employee rows the role:it approval route depends on.

### Changed
- **Node floor raised to 22.** pdfjs 6.3 calls `Promise.withResolvers` (Node 22),
  so the app no longer claims support for a runtime its PDF pipeline cannot start
  on. Node 20 has reached end of life.
- **OIDC client ported to openid-client v6** (the v5 `Issuer`/`generators` API was
  removed upstream; SSO could not have worked against it).

### Fixed
- **Bulk zimmet import: "No readable forms found in the upload."** pdfjs 6.3 moved
  `destroy()` off the document proxy, and the old call threw from cleanup after the
  pages had already been read — so a file that parsed fine came back unreadable.
- **Zimmet import now names the reason it refused a file** (password-protected,
  damaged, not a PDF) and says which file — at both readers, pdf-lib and pdfjs.
- **An out-of-range OCR score can no longer fail a whole batch** — it is clamped
  before it reaches the column check.
- **Access log strips bidi override characters**, which could otherwise reverse how
  the ip and user at the end of a line render in a terminal or in Grafana.
- **Local password changes are refused on directory-managed accounts**, and the
  account screen renders the note explaining why; `directoryManaged` is now sent on
  the profile the UI actually reads.
- **The migration restore survives psql closing the pipe mid-restore** (EPIPE),
  which had been crashing the import.
- **`--reset` is refused on a database that holds real data.**
- Smaller fixes: the SSO retry control looks like a control and follows the theme;
  the portal request picker leads with its two open-ended kinds.

### Security
- **Confidential cost columns are gated in the AI `advanced_query`**, so a prompt
  cannot read a salary band or cost ceiling it has no permission for.

### Dependencies
- pdfjs-dist 6.2 → 6.3, pdfkit 0.20.1, qs 6.16.0, and the production-minor-patch
  group.

## [1.9.5] — 2026-09-01

### Fixed
- **A directory user could still be asked to set a new password.** 1.9.2 stopped
  *issuing* one when web access is granted, but any account already carrying the
  `must change password` flag — set before it was directory-backed, or by a
  later password reset — still hit the "set a new password" screen on sign-in.
  For someone authenticating against AD that prompt is a dead end: whatever they
  set is ignored, because the directory decides the password. A session proved
  by the directory now carries a signed marker and skips that gate, and a stale
  flag is cleared the first time the directory verifies the account.

  MFA enrolment is deliberately **not** skipped: a directory password is one
  factor, and an Owner still has to enrol. Accounts with no directory link keep
  the temporary-password flow and the forced change exactly as before.

## [1.9.4] — 2026-09-01

### Fixed
- **1.9.3 stopped deactivating anyone who had already left.** Scoping
  deactivation to a directory fingerprint meant rows linked before that release
  carry none — and a person already removed from the directory can never be
  reached by a run to have one filled in, so they stayed Active forever. A sync
  now claims the unstamped rows when this install has never recorded a
  different fingerprint: they can only have come from the directory configured
  now. If a second fingerprint is on file the install genuinely talks to more
  than one directory, a NULL is ambiguous, and those rows stay untouched —
  which is the protection 1.9.3 added in the first place. Reported from a real
  install where a user deleted in AD refused to go inactive.

### Added
- **The sync summary says why people were skipped.** A run reporting
  "3 skipped" now breaks that down — no email address, no unique id attribute,
  no display name, or an email that already belongs to someone else — so a
  mis-mapped attribute is visible instead of looking like a silent no-op.
  Directory accounts without a mailbox (service and machine accounts) are the
  usual answer.

## [1.9.3] — 2026-09-01

### Fixed
- **A sync against one directory could deactivate another directory's people.**
  "Deactivate employees who disappear from the directory" compared a run's
  results against *every* directory-linked employee, whichever server they came
  from. Point the integration somewhere else — a test instance, a domain
  migration, a typo in the base DN — and everyone from the previous directory is
  missing from that run, so they are deactivated. The 30% safety limit does not
  catch it when the two populations are mixed. Every row a sync touches is now
  stamped with a fingerprint of the server and search base, and deactivation
  only considers rows carrying the fingerprint of the directory that actually
  reported the absence. Rows with no fingerprint — linked before this release,
  or by hand — are left alone rather than assumed to belong to the current
  directory. Found while testing the deletion path against a second directory.

### Changed
- **A leaver's portal login is disabled along with their employee record.**
  Sign-in already failed for someone removed from the directory — it no longer
  vouches for them — but the account stayed `Active`, which is a loose end: turn
  directory sign-in off later, or set a local password on it, and a leaver has a
  working login again. Deactivation now disables the matching Portal account and
  revokes its sessions. Staff accounts sharing the address are untouched, as
  everywhere else in this integration.

## [1.9.2] — 2026-09-01

### Fixed
- **A directory user granted web access was handed a password the directory
  does not own.** Granting portal access always minted a temporary password and
  set `must_change_password`, whoever the employee was. For someone synced from
  AD that is the wrong password *and* a trap: signing in with their real
  directory credentials landed them on the "set a new password" screen, which
  they cannot clear, so it looked as though their password had been changed.
  Granting access now checks whether the employee is directory-backed and
  directory sign-in is on; if so no temporary password is issued, the forced
  change stays off, and the account is linked by directory object id so the only
  way in is the person's own AD password. The mail and the confirmation dialog
  say that instead of showing a blank credential. Employees who are not in the
  directory keep the temporary-password flow exactly as before.

### Added
- **Directory sync can create the portal logins itself.** A new
  *"Give synced employees a self-service portal login"* switch under
  Integrations → Directory means a person synced from AD can sign in without an
  admin granting access one by one — which was the only way to get in, since
  directory sign-in is invite-only and needs an account to authenticate against.
  The accounts carry no password of their own and are never asked to change one.
  A staff account that happens to share an address is left untouched; an
  existing portal login only gets its directory link filled in. Like the IT
  account provisioning it already sat next to, the switch requires the
  user-management permission, and it warns if directory sign-in is still off.

## [1.9.1] — 2026-09-01

### Security
A full-application review followed the 1.9.0 one, which had only covered the
new endpoints. Two findings, both the same shape as the directory ones:

- **SSO sign-in could be enabled without the user-management right.** Turning
  SSO on while choosing the issuer lets you stand up an identity provider that
  asserts `email_verified` for an existing address and sign in as that user, so
  `integration:manage` alone — the group you would hand someone for SMTP and
  webhooks — was enough to take over any account. Enabling it now requires
  `user_management:manage|update`, gated on the value being saved so an enabled
  switch cannot be kept while the issuer underneath it is re-pointed. This is
  the SSO twin of the directory gate added in 1.9.0.
- **One `jwt.verify` did not pin its algorithm.** The SSO PKCE stash cookie was
  verified without `algorithms: ['HS256']`, unlike every other verify in the
  codebase. Pinned for consistency.

Everything else the review exercised came back clean: SQL injection (all
dynamic SQL is code-controlled identifiers with bound values, ORDER BY is
whitelisted), command injection (`spawn` with an argument array, no shell),
path traversal on document download, stored and reflected XSS, JWT tampering
and `alg: none`, session revocation after logout, the role × endpoint matrix,
portal and HR confinement, horizontal access between portal accounts, mass
assignment, account lockout, secret exposure in responses, logs and the audit
trail, upload type sniffing, and the AI query guard's view-to-permission map.

## [1.9.0] — 2026-09-01

Two features aimed at the gaps most often raised against GLPI, and the
permission gates that attacking them turned out to need.

### Added
- **Service-desk automation rules.** "When a ticket is opened, if <conditions>
  then <actions>", configured from Service Desk → Automation rules. Conditions
  read the subject, description, category, type, source (staff / portal /
  email), requester name, email, department and request template; actions set
  the category, impact, urgency, priority, assignee or an internal note. Rules
  run in order at creation time only and write through plain SQL rather than
  `updateTicket`, so a rule can never trigger another evaluation pass. A later
  rule overrides an earlier one per field and `stopOnMatch` lets a specific rule
  shield a catch-all. Changing the priority re-targets the SLA clocks from
  creation. Text comparison folds Turkish and accented characters, so a rule
  written "yazıcı" also matches a subject typed "YAZICI". The editor carries a
  dry-run tester that evaluates unsaved drafts, and every rule keeps a match
  counter so one that never fires is visible without reading the audit log.
- **Active Directory / LDAP.** Sign-in and directory sync, each switchable on
  its own and both off by default, under Integrations → Directory. Sign-in is
  invite-only like SSO: the directory verifies the password of an account that
  already exists here and never creates one at the login screen. Sync creates
  and updates employees, resolves `manager` into the manager link the approval
  chain routes on, optionally provisions IT accounts from a group→role mapping,
  and optionally deactivates leavers. People are keyed on the directory's
  immutable object id (`objectGUID` on AD, `entryUUID` on OpenLDAP) rather than
  the DN, so a rename or an OU move updates the row instead of duplicating the
  person. Group membership is read from `memberOf` where the directory supplies
  it and from the group objects otherwise — what OpenLDAP without the memberof
  overlay needs. Run it manually, preview it first (a dry run that writes
  nothing), or schedule it hourly / daily. Attribute names are configurable;
  the defaults are Active Directory's.

### Security
Found while attacking the new endpoints with a least-privilege account holding
only `integration:manage`:

- **Directory sync could provision Admin accounts without the user-management
  right.** A holder of `integration:manage` — the group you would hand someone
  to look after SMTP and webhooks, and which is refused by
  `POST /api/auth/users` — could point the integration at a directory of their
  own, map one of its groups to `Admin`, and sign in as the account the sync
  created. `createUsers` now requires `user_management:create|manage`, checked
  on the value being saved rather than the transition, so an enabled switch
  cannot be kept while the directory underneath it is re-pointed.
- **Directory sign-in could be enabled without the user-management right.**
  Whoever turns it on while choosing the server can stand up a directory that
  answers yes to any bind for an existing address. `loginEnabled` now requires
  the same right.
- **Employee sync wrote employee rows without an employee right.**
  `syncEmployees` and `deactivateMissing` now require `employee:update|manage`,
  enforced both when saving the configuration and when triggering a run.
- **Credentials embedded in the directory URL** (`ldap://user:pass@host`) were
  stored and echoed back in cleartext; they are now rejected, since the bind
  password has an encrypted field precisely so it never sits there.
- **A rule that assigns tickets** now requires `ticket:assign`, the action
  `updateTicket` already re-checks on every manual assignee change.
- **Reading the rule set** moved from `ticket:read` to `ticket:configure` — it
  carries internal triage notes and shows who work is routed to.

Deactivation carries its own guard: if more than 30% of synced employees are
missing from one run it is skipped and reported, because that is a filter
mistake rather than a third of the company resigning.

### Fixed
- **The SLA claim in both READMEs did not match the code.** The timers run on a
  24/7 clock and pause while a ticket is *pending*; there is no business-hours
  calendar. The documentation now says so.

### Changed
- CI runs the unit suite with `--test-concurrency=1`. Running one child process
  per test file in parallel intermittently produced "Unable to deserialize
  cloned data" on Node 24 with no code change involved — the same commit passed
  on a re-run. The suite takes about a second, so serialising it costs nothing.

## [1.8.3] — 2026-08-31

### Fixed
- **A decimal asset cost was rejected with a 500 error.** Registering hardware with
  a non-integer purchase cost (e.g. `42999.50`) crashed the insert with
  `invalid input syntax for type integer`. The cause was `COALESCE($30, 0)` in the
  asset INSERT: the untyped integer literal `0` made PostgreSQL infer the bound
  cost parameter as an integer, so any value with decimals failed. The parameter
  is now cast to `numeric`, so fractional costs (money always has them) are stored
  correctly. Found during a full end-to-end pass over every module.

## [1.8.2] — 2026-08-31

Full-codebase security review (whole app, not just the Service Desk). One
confidentiality gap fixed; the rest of the review came back clean.

### Security
- **Asset costs were not gated by `view_confidential`.** The financial-access
  control (already applied to contracts, licences, mobile lines and maintenance)
  was never wired into the asset routes, so any read-capable user without the
  confidential-cost permission — including the read-only **Viewer** role — could
  read every asset's purchase `cost`, `salvageValue` and derived `bookValue` on
  the list and detail endpoints, and could set a cost on create/update. The asset
  routes now redact those fields on read and reject a cost write from a caller
  without the permission, matching the other resources. `bookValue` and
  `salvageValue` were added to the redaction set so a derived figure can't leak
  the cost back out.

### Reviewed and clean (no change needed)
- Query layer is uniformly parameterized; the AI advanced-query feature is
  contained by a dedicated read-only DB role (`itacm_ai_ro`, `ai.*` views only,
  read-only transaction) on top of its keyword/validator denylist.
- JWT algorithm is pinned (`HS256`); webhook delivery uses a pinned
  resolve-then-connect SSRF guard; the update check targets a fixed host.
- Role confinement (Portal → `/api/me/*`, HR lane, Viewer read-only) verified
  against a live instance; uploads go through the magic-byte guard; the migration
  restore rejects path-traversal and symlink escapes; record updates are
  whitelist-based (no mass assignment).

## [1.8.1] — 2026-08-30

Hardening + correctness release for the Service Desk module (security review and a
full test pass over the approval workflow).

### Security
- **Email-to-ticket sender spoofing fixed.** The DMARC check trusted any
  `Authentication-Results` header, including one a sender embedded in the message —
  so a forged `dmarc=pass` alongside the provider's real `dmarc=fail` let anyone
  open a ticket "as the CEO" and inject staff-only notes into arbitrary ticket
  numbers. The verdict is now believed only from an Owner-pinned **trusted
  authserv-id**, a real `dmarc=fail` vetoes, and the pass is bound to the exact
  From domain. Ships **fail-closed**: with no authserv-id configured, no inbound
  mail is attributed to a real requester. Configure it in **Integrations → Email
  (IMAP)**.
- **Stored IMAP password no longer exfiltratable.** `Test connection` merged the
  request body over the saved config and re-injected the decrypted password, so a
  user with `integration:manage` could make the server log in to a host of their
  choosing with a credential they cannot read. The test now refuses to reuse the
  stored password for a different host/account, and the **SSRF host guard** that
  SMTP already used is applied to IMAP save / test / poll (blocks localhost,
  private/reserved IPs and internal names). The connection error returned to the
  client is generic, so the endpoint is no longer a network oracle.
- A failed IMAP connection no longer crashes the process (the async `error` event
  is handled).

### Fixed
- **Approval chain could skip a mandatory approver.** When a step in the middle of
  a chain could not be resolved (e.g. `department` with no department manager on
  file), the request finalized as *approved* and silently skipped every later
  step — including a fixed finance approver. Unresolvable steps are now **skipped
  over**, not treated as the end of the chain; the same fix applies when the first
  step is the unresolvable one.
- **Service-request approvals could be under-routed by the requester.** A template's
  fixed (e.g. finance) approver was dropped whenever the requester's self-declared
  `amount` was missing or zero. A missing/zero amount now **fails closed** — the
  fixed approver stays; it is dropped only for a real amount provably below the
  threshold.
- **Self-approval guard tightened.** No org shape can now resolve an approver to
  the requester themselves, including a `manager2` skip-level that loops back
  through a reporting cycle.
- Portal requesters can now **withdraw their own pending request**
  (`POST /api/me/approvals/:id/cancel`); previously the withdraw path was reachable
  only by staff.

## [1.8.0] — 2026-08-30

### Added
- **Service Desk — an ITIL-aligned ITSM module** next to the inventory. Ships
  **off by default**; enable it from Settings (nothing appears in the nav until
  you do).
  - **Incidents & service requests** with **Impact × Urgency** priority, SLA
    response/resolution timers (pause while pending, breach markers,
    auto-escalation), a Jira-style **workflow editor** (custom status
    transitions + *auto-close resolved*), canned replies, saved list views, a
    Kanban board, bulk actions, CSV export and **CSAT** on closure.
  - **Request templates + multi-step approval chains** (manager → manager's
    manager → department, sequential or parallel *any*/*all*), with delegation,
    reminders and escalation. Approvals reuse the existing generic approval
    engine and resolve approvers from the org chart.
  - **Employee self-service Portal** — the same login employees use for their
    assets — to open requests, follow their tickets, reply, attach files and
    approve what is routed to them.
  - **Three-level visibility** on comments & attachments (*public*,
    *approver-only*, *IT-only*), enforced in the SQL `WHERE` clause of every
    read path.
  - **Problem management** (root cause / workaround, linked incidents) and
    **Change enablement** (type, risk, CAB approval, schedule, rollback plan).
  - **Knowledge Base** with staff authoring, inline PDF/image attachments and a
    published-only Help Center in the portal (deflection).
  - **Email-to-ticket over IMAP** — polls a mailbox, opens tickets and
    cross-links `[REQ-1234]` replies. Sender identity is attributed only on a
    provider-verified **DMARC pass**, so a forged `From` cannot open a ticket as
    someone else.
  - **"Similar past tickets"** panel showing how comparable tickets were
    resolved.
- **Per-employee manager** (`reports to`) in the employee form, and an HTML **org
  tree** rebuilt around it — fold/unfold, avatars, and set-manager straight from
  the chart. Approval chains resolve through it.

### Changed
- Express upgraded from 4.x to **5.2**; base image moved to `node:26-alpine`.
- `README.md` documents the Service Desk; `README.tr.md` caught up with the
  Service Desk module and the SSO support added in 1.7.0.

### Security
- Staff-only ticket documents are no longer downloadable by approvers.
- Inbound email sender identity is DMARC-gated (see above).

## [1.7.0] — 2026-08-18

### Added
- **Single sign-on via OpenID Connect** (invite-only, off by default). Staff sign
  in with your identity provider (Google Workspace, Microsoft Entra, Okta, Auth0,
  Keycloak…). Authorization Code flow with **PKCE**; all token exchange is
  server-side and the ID token is validated against the provider's JWKS
  (`openid-client`). The session reaches the browser via a **single-use** handoff
  ticket.
  - **Invite-only & secure**: signs in a user who already exists in ITACM, matched
    by their **verified** email (`email_verified` required), then by the stable
    `(issuer, subject)` pair. Unknown/unverified emails and disallowed domains are
    refused; it never creates accounts or elevates roles. Local password login
    stays as a break-glass path.
  - **Configure from the UI** (Integrations → SSO): issuer, client ID, encrypted
    client secret (never shown again), the exact redirect URI to register, a
    **Test connection** check, allowed email domains, and a custom button label.
    Env vars (`SSO_*`) work as a fallback.
  - Optional **Require SSO for staff** (`SSO_REQUIRE`) — only an Owner may still
    use a password. Admins can see SSO-linked accounts in IT Users and **unlink**
    one. SSO sign-ins are recorded in the audit log.

## [1.6.0] — 2026-08-18

### Added
- **Automatic nightly database backups** (opt-in, `BACKUP_ENABLED=1`). Once a
  day at `BACKUP_HOUR` the scheduler streams `pg_dump --clean | gzip` into
  `DATA_DIR/backups` and **verifies** each archive by fully decompressing it and
  confirming the dump header — a truncated or corrupt backup is caught
  immediately, not discovered at restore time. Keeps the newest `BACKUP_KEEP`
  copies and records every outcome in the audit log. Tune with `BACKUP_HOUR`,
  `BACKUP_KEEP`, `BACKUP_DIR`; store copies off-box too.

## [1.5.3] — 2026-08-17

### Security
- **Outbound SSRF filter hardening.** The private/reserved-IP guard that vets
  Owner-configured SMTP hosts (and other outbound targets) only unwrapped the
  dotted-decimal `::ffff:` spelling, so IPv4-mapped IPv6 in hex
  (`::ffff:7f00:1` = 127.0.0.1, `::ffff:a9fe:a9fe` = 169.254.169.254), a
  fully-expanded loopback (`0:0:0:0:0:0:0:1`), NAT64 (`64:ff9b::/96`) and
  deprecated IPv4-compatible (`::a.b.c.d`) literals slipped through. The filter
  now canonicalizes every IPv6 form to its embedded IPv4 / loopback before
  applying the rules, and strips any zone-id suffix.
- **AI advanced-query catalog lockdown.** The read-only role is confined to the
  curated `ai.*` views, but `pg_catalog` is always implicitly on the
  `search_path`, so unqualified system-catalog reads (`pg_roles`, `pg_settings`,
  `pg_database`, …) and server-metadata functions (`version()`,
  `current_database()`, …) still leaked server version, config and role names.
  The query validator now rejects any `pg_*` / `information_schema` reference and
  those metadata functions. No business data was ever exposed (the role holds no
  table privileges); this closes the remaining metadata disclosure.

## [1.5.2] — 2026-08-16

### Changed
- The account-lockout audit event now shows a friendly, translated label
  (short title + explanation, all 12 languages) instead of an English
  segment-derived fallback. It reads cleanly in the audit log under the
  Authentication source.

## [1.5.1] — 2026-08-16

### Fixed
- The v1.5.0 rate-limit settings are now passed through `docker-compose.yml`
  (they are listed explicitly, so they previously never reached the container).
  Setting `RATE_LIMIT_TRUSTED_CIDRS` — or any other threshold — in `.env` now
  takes effect. Documented the office / shared-IP (NAT) setup and every new
  variable in the README.

## [1.5.0] — 2026-08-16

### Added
- **Identity-based abuse protection.** Rate limits were keyed only on IP, so a
  whole office behind one NAT IP was throttled — and could lock each other
  out — as a single visitor. They now key on *who*, not only *where*:
  - **Per-account login lockout**, persisted on the user (migration 052), so
    one person's mistyped password never locks colleagues out and the lock
    survives a restart. Crossing into a locked state is written to the audit log.
  - **Per-user fair-use limit** for interactive (JWT) sessions — each user gets
    their own request budget instead of sharing an IP bucket. API keys are exempt.
  - **Trusted-network exemption** (`RATE_LIMIT_TRUSTED_CIDRS`) for the coarse
    per-IP guard and the per-IP login backstop — e.g. the office egress behind
    NAT. Authentication and the per-account lockout are never exempted.
- All thresholds and windows are environment-tunable (`API_RATE_LIMIT`,
  `USER_RATE_LIMIT`, `LOGIN_FAIL_LIMIT`, `LOGIN_LOCK_MIN`, …) — see `.env.example`.

## [1.4.4] — 2026-08-16

### Fixed
- **Filing an HR request no longer hangs on email.** Creating an
  onboarding/offboarding request waited for the best-effort IT-notification
  email, so a slow or unreachable SMTP server stalled the requester's submit
  until the timeout. The notification now runs in the background; the submit
  returns immediately and the outcome is still recorded (notified_at /
  notify_error).
- **The cancel reason is now visible.** When IT rejects a request, the reason
  was saved but never shown. The HR request list now displays it (full text
  on hover) on cancelled rows.

## [1.4.3] — 2026-08-16

### Fixed
- **Slow actions no longer look frozen.** Confirmation dialogs (grant portal
  access, deletes, revokes) and the onboarding/offboarding request submit
  buttons now show a spinner while the request is in flight, instead of
  sitting idle.
- **Granting portal access hung ~15s** when SMTP was unreachable. The SMTP
  connect/greeting timeouts are shortened to 8s (socket 12s), so a
  misconfigured mail server fails fast and the temporary password is
  revealed without the long wait.

### Changed
- Rejecting an onboarding/offboarding request now opens an in-app reason
  dialog instead of the browser's native `prompt()`.

## [1.4.2] — 2026-08-16

### Added
- A subtle light that travels around the login card's frame — a masked
  conic-gradient beam with a soft glow, purely decorative and frozen under
  `prefers-reduced-motion`.

## [1.4.1] — 2026-08-16

### Changed
- **Redesigned the login and two-step verification screens.** A clean,
  corporate look on a light technical ground: framed inputs with leading
  icons, a distinct card, and a footer that shows the running app version.
  The change is presentational plus input handling — every form id, field
  name, error box and submit handler is unchanged, so authentication and
  server-side MFA verification behave exactly as before.

### Added
- A **password reveal** toggle on the login field.
- **Segmented six-digit MFA entry** — one box per digit with auto-advance,
  backspace, and arrow-key navigation. Pasting (or an authenticator that
  autofills every digit into one box) distributes across all six. A
  hidden **backup-code** toggle covers the "can't reach my phone" case, and
  the boxes shake on a rejected code.
- The running version is shown on the login footer.
- New `login.*` interface strings translated across all twelve UI languages.

## [1.4.0] — 2026-08-13

### Added
- **Bulk historical zimmet PDF import** (Employees → Zimmet Import). Drop in the
  old handover forms — one PDF or many, several forms per file — and the server
  splits them into individual documents, reads the assignee's name, matches it
  to an employee and files each form on that profile. Nothing is written until
  you review the matches and confirm: split forms sit in staging, a discarded or
  abandoned batch is cleaned up (automatically after 24 hours), and every form
  shows its confidence — auto-matched, uncertain, or no match. Gated on
  `handover_document:upload` + `employee:view_handover`, and confined to the
  user's own `employee:read` department scope, so the bulk path can never file a
  document the per-employee upload would refuse.
- **OCR for scanned forms.** A scanned PDF is a picture, not text, so there is no
  name to read. With OCR on, the server reads the scan itself and the rest of the
  pipeline is unchanged — a multi-form *scan* still splits correctly. Off by
  default; toggle it in **Settings → Integrations** (`ZIMMET_OCR` is only the
  starting default, and the toggle needs no restart). Turkish + English, roughly
  2 seconds per page, and with the language data on disk nothing leaves the
  machine. Rows read by OCR are badged so they get a second look.
- The assignment picker searches the roster by name or department, Turkish-aware
  — typing "ayse" finds "Ayşe" — instead of a plain dropdown of every employee.

### Fixed
- **Turkish uppercase was invisible to every form heuristic.** JavaScript's `/i`
  flag does not relate `İ` (U+0130) to `i`, so a form titled "ZİMMET TESLİM
  TUTANAĞI" — the normal casing — matched nothing: multi-form PDFs collapsed into
  one document and "TESLİM ALAN:" never yielded a name. All marker and label
  matching now runs on Turkish-folded text.
- **Multi-page forms were shredded.** The form marker was matched anywhere on the
  page, so body copy ("…işbu zimmet tutanağı…") started a new form on every page
  and split one 3-page form into three. Only a short heading near the top of a
  page starts a form now.
- A match no longer reports high confidence when the runner-up is itself an
  excellent match (two employees with near-identical names) — that case asks.
- The Zimmet Import nav entry checked only one of the two permissions its API
  requires, so a group holding just `handover_document:upload` saw a menu item
  the server then refused.

## [1.3.36] — 2026-08-11

### Fixed
- A request with a malformed JSON body now returns **400 “Invalid JSON body”**
  instead of a generic 500 (it’s a client mistake, not a server crash).

## [1.3.35] — 2026-08-10

### Added
- **Suggested salvage value.** When entering the purchase cost on a new or
  edited asset, the salvage field is pre-filled with a suggestion derived from
  the cost and the category’s EOL window — longer-life gear keeps more residual
  value (≤24 mo 5%, ≤48 mo 10%, ≤72 mo 15%, >72 mo 20%). A hint shows the
  reasoning; it only auto-fills until you type your own and stays fully editable.

## [1.3.34] — 2026-08-10

### Fixed
- **Reports are fully localized.** Report tables were half-translated — only a
  handful of column names had translations and every summary line was hardcoded
  English, so screens like the depreciation / book-value report mixed Turkish
  headers with English ones (PURCHASE COST, SALVAGE, BOOK VALUE…) and an English
  summary. All report column headers and summaries now go through i18n.

## [1.3.33] — 2026-08-10

### Fixed
- **Sell permission now stands alone.** The sale button appeared (and the server
  allowed selling) for a permission group that had `asset:manage` but not
  `asset:sell`, because both checks fell back to manage. Selling is a sensitive
  action that must not come from manage (like export / view_confidential): the
  button and the Sold transition now require `asset:sell` specifically. Owner and
  role-based Admin/Helpdesk still get it via fallback.

### Docs
- README lists all six roles (adds HR and Portal) and the custom permission
  matrix; corrects the document upload cap to 8 MB.

## [1.3.32] — 2026-08-10

### Added
- **Dedicated “sell” permission.** Marking an asset Sold is now its own
  `asset:sell` action in the permission matrix instead of riding on
  asset:update — custom permission groups must be granted it explicitly
  (role-based Admin/Helpdesk and `manage` keep it). The sale dialog now
  **requires the approving manager’s name** and offers a **currency selector**
  (defaults to the app currency) next to the price.

### Fixed
- **Deleting a department with teams** no longer fails: when you pick a target
  to move employees to, the department’s teams move across as well (any name
  clash is renamed), so the department can actually be removed.
- **Product Catalog** screen is now fully localized (headers, buttons, hints,
  toasts) instead of hardcoded English.
- The **“clear default location”** control is a tidy, aligned round icon button.

## [1.3.31] — 2026-08-10

### Added
- **Customizable table columns.** A gear button on every listing table
  (Hardware, Employees, Licenses, Consumables, Mobile Lines, Network,
  Contracts, Maintenance) opens a small panel to show/hide columns and
  drag to reorder them. The layout is remembered per browser until reset,
  and CSV exports follow the visible columns (Network keeps its full export).

### Fixed
- Column panel header showed the wrong label ("Ünvan") — now "Görünecek sütunlar".
- On narrow layouts the column panel was drawn under the table's sticky action
  column; it now renders above the table.

## [1.3.30] — 2026-08-09

### Fixed
- **Mobile keyboard** no longer drops while searching Employees, Network and
  the Providers contract list (search updates results in place).
- **Editing a phone** no longer reports its own IMEI as a duplicate.
- **CSV export** keeps Turkish (and other non-ASCII) characters intact.
- A wrong password / MFA code no longer logs you out to the sign-in screen.
- HR onboarding/offboarding cancel uses a styled dialog; the onboarding due
  modal can cancel a scheduled onboarding and refreshes the list on complete.

### Added
- **Sell** action on the device detail (buyer / price / date), so a device can
  be sold without going through offboarding.
- **Consumables** can be edited and deleted, not just stock-adjusted.
- Mobile lines reject a duplicate SIM serial; the import template ships IMEI
  columns.
- License cancel warns (and can revoke seats) when the license is still held;
  deleting a department offers to move its employees first; the default location
  can be cleared; the catalog brand field lists existing brands per category.
- An **HR account placed in a permission group** is broadened by that group
  (e.g. + Employees) while keeping its HR screens.

### Security
- Assets can no longer be created directly with `Assigned`/`In Repair` status.
- `/dashboard/stats` scopes recent-handover names and fleet financials to the
  caller's permissions instead of `dashboard:read` alone.

## [1.3.29] — 2026-08-06

### Fixed
- **CSV/Excel import** no longer errors on rows without an IMEI, and now flags
  duplicate/existing IMEIs per row instead of aborting the whole import.
- **License key** is no longer overwritten with its masked form when a
  non-privileged user edits a license.
- Per-user `custom_constraints` are now actually applied (list and detail).
- Handover acknowledgement page labels mobile lines correctly.

### Changed
- Text responses are gzip-compressed and static assets are cache-headed
  (~70% smaller first load); one duplicate per-request user lookup removed;
  large inventory imports batched into set-based inserts.

### Security
- Assets can no longer be created directly with `Assigned`/`In Repair` status,
  which bypassed the handover and maintenance flows.

## [1.3.28] — 2026-08-06

### Added
- **Secondary IMEI (IMEI 2)** on Phone/Tablet forms for dual-SIM devices.
  Search, detail, CSV, import, and stock-count scan cover both IMEIs; values
  must be unique across primary/secondary and across assets.

## [1.3.27] — 2026-08-06

### Fixed
- **Startup migration for IMEI.** Refreshing `ai.assets` after adding `imei`
  failed on existing databases (`cannot change name of view column "brand" to
  "imei"`). The migration now drops and recreates the view (and re-grants
  `itacm_ai_ro`).

## [1.3.26] — 2026-08-06

### Added
- **Primary IMEI on phones and tablets.** Hardware add/edit shows an IMEI field
  for Phone/Tablet (first / primary IMEI). Stored as a first-class column with
  uniqueness when set; included in hardware search, detail view, CSV export,
  stock-count scan/match, and optional CSV import.

### Fixed
- **Owner recovery after `reset-password --clear-mfa`.** Changing the temporary
  password was blocked with "Owners must enable MFA before using the app"
  because `/api/auth/password` was not allowlisted while MFA was cleared.
  Password change now completes first; MFA re-enrolment follows.

## [1.3.25] — 2026-08-04

### Fixed
- **"My zimmet" (self-service) table headers now translate.** The Devices,
  Software and Mobile-lines table headers on the employee self-service page were
  passed to `t()` as English literals (`t('Category')`…), so — since those keys
  do not exist — they showed English in every language. Moved them to real
  12-language keys. (Found by an app-wide i18n coverage sweep.)
- **AI assistant code blocks no longer double-escape.** `renderMarkdown` escaped
  fenced-code content twice (so `<` showed as `&lt;`); it now uses private-use
  placeholders to escape exactly once, and the old brittle un-escaping of
  `&lt;code…&gt;` markers is gone (a small hardening too).

### Added
- **Guard test** asserting every `ai.*` view is mapped in
  `sqlGuard.VIEW_PERMISSIONS`, so a future view can't become readable through
  `advanced_query` with only `ai:use` (bypassing per-resource RBAC).

### Security
- Completed a deep security/pentest pass (AI SQL guard + curated views, SSRF with
  DNS pinning, JWT/session handling, SQL injection, command injection, uploads,
  IDOR, XSS). No exploitable High/Medium findings; see the audit notes.

## [1.3.24] — 2026-08-04

### Fixed
- **Failed hardware search no longer leaves the list stuck on skeleton rows.**
  When the in-place search refetch (added in 1.3.23) errored — e.g. a dropped
  connection — it returned early and left the ghost rows painted. It now repaints
  the current rows before showing the error, so the list stays usable. (Found in a
  security/bug audit.)

## [1.3.23] — 2026-08-04

### Fixed
- **Hardware search keeps the keyboard open on mobile.** Each keystroke used to
  re-render the whole hardware view, which rebuilt the search box and — on phones —
  closed the on-screen keyboard (a programmatic re-focus can't reopen it), so you
  could barely type. Search now refetches and repaints **only the results region**,
  leaving the search box mounted: the keyboard stays up, focus is kept and no
  character is dropped. Filters/sort/pagination still do a full navigation as before.

### Added
- **Copy button next to the serial number** in the asset detail. A small button
  beside "Serial No" copies the value to the clipboard (with a checkmark + toast).

## [1.3.22] — 2026-08-04

### Fixed
- **Hardware list no longer gets stuck on empty/ghost rows after a return, repair
  or scrap.** After such an action the list refreshes with the same filters, so
  the URL hash is unchanged and the browser fires no `hashchange` — the freshly
  painted skeleton was then never replaced and the table looked permanently empty.
  The refresh now re-runs the view explicitly when the hash does not change, so the
  skeleton is always replaced with fresh data (and the action's result actually
  shows without a manual reload).

## [1.3.21] — 2026-08-04

### Added
- **Skeleton on the first paint of the hardware list too.** 1.3.19 ghosted the
  rows only on in-view search/filter refetches, which flash by when the API is
  fast. Opening the hardware page (or arriving from another view) now shows a full
  skeleton — header, metric cards, toolbar and ghost rows — while the first load
  is in flight, so the loading state is actually visible. In-view search still
  ghosts just the rows and keeps the search box mounted.

## [1.3.20] — 2026-08-04

### Fixed
- **Front-end updates now reach browsers on a normal refresh — no hard-refresh
  needed.** The JS/CSS in `index.html` are cache-busted with manual `?v=` query
  strings that had not been bumped for the files changed in 1.3.14–1.3.19, so a
  cached browser kept running the old scripts after `git pull` (this is why the
  search fix, the scanner gate and the localisations appeared not to take). Bumped
  the `?v=` on every changed asset (app.css, i18n.js, ui.js, mobile-shell.js and
  the assets/onboarding/hr/dashboard/catalog/users views) so the browser fetches
  the new versions automatically.

## [1.3.19] — 2026-08-04

### Fixed
- **Search no longer drops the last character you type.** Typing e.g. `1337` in
  the hardware search could lose the final digit: the debounced search re-renders
  the list, and any keystroke entered while the results were being fetched landed
  in an input that was about to be replaced. The debounced search now mirrors the
  live value and restores it (and re-applies it) after the re-render, so fast
  typing survives. This applies to every debounced search box in the app.

### Added
- **Skeleton loading for the hardware list.** When a search, filter, sort or page
  change refetches, the list now shows shimmering ghost rows instead of feeling
  like a full-page refresh.

## [1.3.18] — 2026-08-03

### Fixed
- **Mobile modal action bar no longer covers the screen.** On phones the modal
  footer stacked every action button full-width in a single column, so an
  action-heavy dialog — e.g. the asset detail with Close / QR / Label / Edit /
  Duplicate / Repair / Handover — produced a ~7-row footer that filled the lower
  half of the screen and pushed the body content behind it. The footer is now a
  2-column grid (a lone trailing button spans the full width), roughly halving its
  height so the scrollable body keeps its room.

## [1.3.17] — 2026-08-03

### Fixed
- **Barcode/QR scanner: closed the last un-gated entry point.** v1.3.14 hid the
  scanner from users without inventory access on the desktop topbar and the mobile
  center FAB, but the **"Scan asset" item in the mobile "More" sheet** was still
  shown to everyone. It is now gated on the same `asset:read` permission, so Portal
  (self-service), HR and other restricted users no longer see any way to open the
  camera scanner.

## [1.3.16] — 2026-08-03

### Fixed
- **Localized the Onboarding wizard, reports, status badges and the catalog-model
  dialog.** Several surfaces still showed English inside a non-English UI:
  - Onboarding wizard field labels (Full name / Email / Department / Title /
    Notes), the stock filter, "no stock / no free lines" empty states, the
    review step (Employee / Reserved assets / Reserved lines) and the
    Cancel / Back / Next buttons.
  - Asset **status badges** (In Stock / Assigned / In Repair / Reserved / Scrap /
    Sold, plus Active / Inactive) now translate everywhere via a single display
    helper — the canonical English value is unchanged, so filters and exports
    keep working. The **EOL / EOL soon** lifecycle pills are localized too.
  - **Report** chrome: Print / Export CSV buttons, the "first 100 of N rows"
    preview note, the row-count footer, common column headers and the
    "N assigned assets across M employees" summary. CSV exports keep English
    headers for stable downstream parsing.
  - The **Add catalog model** dialog (title, field labels, placeholder, submit
    button and success toast).

### Changed
- **HR onboarding email is now optional for HR — IT fills it in.** HR often does
  not know a new hire's address when filing the ticket. The HR onboarding form no
  longer requires an email; when IT acknowledges the request on the dashboard, it
  prompts for a valid email (only when the ticket has none) and saves it onto the
  request before provisioning the employee. A new migration
  (`046_hr_request_optional_email.sql`) rebuilds the pending-onboard dedup index so
  it only applies to tickets that actually carry an email.

## [1.3.15] — 2026-08-03

### Fixed
- **Localized the New IT User and Transfer Ownership dialogs.** Their field labels,
  hints and buttons were hardcoded in English regardless of the selected UI
  language; they now use the 12-language i18n. The New IT User dialog also notes
  that if the person already has web (self-service) access it must be removed first
  (one login per person).

## [1.3.14] — 2026-08-03

### Fixed
- **Barcode/QR scanner no longer offered to users without inventory access.** The
  mobile center scan FAB (and the desktop topbar scan button) showed for Portal
  self-service and HR accounts even though they can't read assets — the scan looks
  an asset up by its tag, so it was useless (and would prompt for the camera) for
  them. Both are now gated on `asset:read`; the mobile nav keeps its layout with an
  empty center when the scanner is hidden.

## [1.3.13] — 2026-08-03

### Added
- **`npm run update` — one-command update.** Backs up the database, `git pull`s,
  and rebuilds with the compose profile your `.env` implies — plain
  (`docker compose up`), own domain (`--profile tls`), or Cloudflare
  (`--profile cloudflare`, detected from `APP_DOMAIN` + `certs/origin.pem`) — so
  you never have to remember which `--profile` / `--build` flag to pass. Then it
  prints the version now running. `npm run update -- --dry-run` previews the
  detected command without changing anything. `.env` and `certs/` are untouched.

## [1.3.12] — 2026-08-03

### Added
- **Running version shown in the sidebar.** A small, muted label (e.g. `v1.3.12`)
  now sits at the bottom of the left sidebar so the current version is visible at
  a glance (previously only under Help → About). It reads what the backend reports
  at `/api/config`, so after an update it reflects the running build — a quick way
  to confirm a rebuild actually took effect.

## [1.3.11] — 2026-08-03

### Added
- **Manual "Check now" button for software updates** (Integrations → Software
  updates, Owner). The automatic check runs at most once a day; this button forces
  an immediate check against GitHub and shows the result inline — "you're on the
  latest version (vX)", "update available: vX", or "couldn't reach the update
  server". It runs regardless of the auto-check toggle (clicking is explicit
  consent). New `POST /api/integrations/update-check` (integration:manage); the
  check awaits the result and ignores the daily throttle.

## [1.3.10] — 2026-08-03

### Added
- **`npm run setup` now configures HTTPS interactively.** The new-install wizard
  asks how the app will be reached — local HTTP, own domain (auto HTTPS via
  Caddy), or behind Cloudflare — and writes the matching `.env` (`APP_DOMAIN`,
  `APP_URL`, `TRUST_PROXY`, host-local `API_PORT`) plus the exact
  `docker compose --profile …` start command. For the Cloudflare path it walks
  you through creating an Origin Certificate and lets you **paste the certificate
  and key straight in**, writing `certs/origin.pem` / `certs/origin.key` (key
  `chmod 600`) for you — no manual file editing. It then prints the steps only you
  can do (DNS record, Cloudflare SSL mode, firewall).

## [1.3.9] — 2026-08-03

### Changed
- **AI assistant is now a matrix-controlled permission (`ai:use`).** Previously
  every non-Portal/HR user could open the assistant; it now requires the new
  `ai:use` permission, so access is granted per group in the IAM matrix. Owner
  and Admin get it by default (migration 045 + role fallback); Helpdesk, Viewer
  and custom groups must be granted it explicitly. `/api/ai/status`, `/query` and
  `/exports/:id` enforce it, so the launcher simply doesn't appear for users who
  lack it. The assistant's tools still apply each user's own per-resource RBAC on
  top of this.

## [1.3.8] — 2026-08-03

### Documentation
- **Cloudflare HTTPS guide completed + update pitfall fixed.** The "Behind
  Cloudflare" section now includes the DNS A-record and firewall (`443`) steps,
  so it's a full from-scratch walkthrough. The Updating section now warns that if
  you started with an HTTPS profile (`--profile tls` / `--profile cloudflare`)
  you must pass the **same flag** when updating — otherwise the reverse-proxy
  container isn't recreated and HTTPS goes down. Docs only.

## [1.3.7] — 2026-08-03

### Documentation
- **README brought up to date with the AI assistant** (added in 1.3.0 but not
  documented): a new Feature-highlights entry, a Modules-table row, `/api/ai/*`
  in the API reference, and `AI_*` / `APP_URL` / `APP_DOMAIN` in the
  configuration reference. No code changes.

## [1.3.6] — 2026-08-03

### Added
- **Turnkey HTTPS behind Cloudflare (Origin Certificate).** New
  `docker compose --profile cloudflare up -d` serves the app on 443 with a
  Cloudflare Origin Certificate instead of Let's Encrypt — which cannot be issued
  behind Cloudflare's orange-cloud proxy. Drop the cert/key from Cloudflare
  (SSL/TLS → Origin Server) into `certs/`, set `APP_DOMAIN`, keep the api
  host-local, and switch Cloudflare to Full (strict) for end-to-end TLS. New
  `Caddyfile.cloudflare` and `caddy-cf` service; `certs/` keys are git-ignored
  (with a README); README and `.env.example` now document both HTTPS paths (`tls`
  for direct, `cloudflare` for proxied). Off by default; the standard stack is
  unchanged.

## [1.3.5] — 2026-08-03

### Fixed
- **Onboarding tour no longer shows developer setup notes.** The "See the product
  in action" step listed "drop your own video at /media/how-it-works.mp4" and
  "set ONBOARDING_VIDEO_URL" — internal setup instructions that don't belong in an
  end-user wizard. Replaced with a single plain-language line (EN + TR); the step
  still falls back to the built-in animated demo reel when no video is configured.

## [1.3.4] — 2026-08-03

### Added
- **Loading states.** A first-load **boot splash** (centered spinner + product
  name) now covers the brief gap before the app picks onboarding / login /
  dashboard — no more blank flash on startup, with a failsafe so it can never
  stick. Page navigation shows a proper **spinner** in the content area instead
  of plain "Loading…" text, matching the 404 / 403 / error screens.

## [1.3.3] — 2026-08-03

### Added
- **One-command automatic HTTPS (Caddy `tls` compose profile).** `docker compose
  --profile tls up -d` runs a bundled Caddy reverse proxy that fetches and renews
  a Let's Encrypt certificate for `APP_DOMAIN` on its own — HTTP→HTTPS redirect
  included, no certbot / nginx / manual certificates. Off by default, so the
  standard stack is unchanged. New `Caddyfile`; documented in the README and
  `.env.example` (`APP_DOMAIN`, plus the `TRUST_PROXY=1` / `APP_URL` pairing).

## [1.3.2] — 2026-08-03

### Added
- **"App URL" setting (Integrations → Notifications).** The public address this
  instance is reached at, used for links in outbound email (alert digest,
  handover, owner-transfer). Previously those links came only from the
  undocumented `APP_URL` / `PUBLIC_URL` env var and defaulted to
  `http://localhost:8000`, so a deployed instance mailed broken localhost links.
  It's now set in-app (no `.env` editing), validated and normalized (http/https,
  trailing slash stripped), localized across 12 languages. The env var remains a
  fallback and is documented in `.env.example`.

## [1.3.1] — 2026-08-03

### Fixed
- **AI assistant launcher advertised the wrong shortcut.** The floating launcher
  showed `⌘K`, but `⌘K` is bound to global search, so it never opened the
  assistant (the working shortcut is `⌘J`). Corrected the badge and tooltip to
  `⌘J` across all 12 locales; clicking the launcher continues to work.
- **Department-scoped employee directory was inaccessible.** A user whose
  `employee:read` grant carried a department constraint got a 403 on the whole
  directory — the list gate evaluated the constraint against an empty context and
  failed closed, before the row-scoping filter could run. List reads are now
  gated on the capability (`requireCapability`) and the department scope is
  enforced on the rows, so such users see exactly their department(s). Fails
  safe: no grant → still 403; cross-department detail reads remain blocked.

### Security
- **body-parser bumped to 1.20.6** (from 1.20.5) to clear a low-severity DoS
  advisory (GHSA-v422-hmwv-36x6). `npm audit`: 0 vulnerabilities. Follows a deep
  security review (auth/JWT, IAM constraints, injection, SSRF, path-traversal,
  CSV formula injection, XSS/CSP) that surfaced no exploitable High/Critical/
  Medium issues.

### Added
- **Designed 404 / 403 / error screens.** Unknown routes now show a localized
  404 page (previously a silent redirect to the dashboard); routes the user
  cannot open show a 403 "access denied" page; a view that fails to load shows an
  error screen with Retry / Home actions. All render in the content area with the
  navigation intact, in the selected language (12 locales).

## [1.3.0] — 2026-08-02

### Added
- **AI assistant (natural-language queries).** A provider-agnostic chat
  assistant answers questions about the inventory in the selected UI language.
  Works with a local Ollama model or a cloud API (OpenAI, DeepSeek, Anthropic,
  Groq, Mistral, Together, OpenRouter, or a custom endpoint), with streaming
  answers, result tables, CSV export, auto charts, and a collapsible "show SQL"
  view. **Disabled by default** — an admin enables it under Integrations → AI.
- **Guarded advanced queries.** For analytical questions the assistant can run a
  read-only `advanced_query` against a curated `ai.*` view schema — never the
  base tables. Executed under a low-privilege NOLOGIN role via `SET LOCAL ROLE`
  in a read-only, statement-timed transaction (always rolled back), behind an
  app-side single-SELECT validator.

### Security
- **Per-resource RBAC on `advanced_query`.** Every `ai.*` view maps to an app
  permission; the caller must hold read on each view a query touches, so the
  assistant cannot surface data (contracts, costs, lines…) a role is denied
  elsewhere. Matching is fail-safe (can only withhold, never grant).
- **`ai.contracts` hardened with `security_barrier`** (migration 044) to block
  leaky-qual oracles across the Confidential-row filter.
- **Per-user rate limit on `/api/ai/query`** (default 20/min, `AI_QUERY_RATE_MAX`
  to override) to contain provider cost and abuse.
- **SSRF-safe outbound** to AI endpoints (DNS-pinned; private/reserved/metadata
  addresses blocked) and **encrypted-at-rest, masked** provider API keys.

### Migrations
- `042_ai_settings.sql`, `043_ai_query_schema.sql`, `044_ai_contracts_security_barrier.sql`
  run automatically on start.

### Fixed
- **Handover screen fully localized.** The document-generation panel and other
  handover UI strings (In Stock Only, Single/Separate document, Confirm & Print,
  basket labels, condition-note fields, acknowledgement modal, etc.) were
  hardcoded in English; they now follow the selected language across 12 locales.

## [1.2.24] — 2026-07-30

### Added
- **Server-side account recovery: `npm run reset-password`.** Resets an Owner/IT
  user password (forces a change on next login, revokes sessions) and, with
  `--clear-mfa`, removes their TOTP so a locked-out Owner who lost their
  authenticator can regain access. Runs only on the box/container (no network
  endpoint), so it adds no attack surface. Docs: README recovery section.

## [1.2.23] — 2026-07-30

### Added
- **Startup guard: refuse to boot on a missing/weak `JWT_SECRET`** (< 32 chars).
  A short signing key makes session tokens forgeable; the server now exits with
  clear guidance (`openssl rand -hex 32`) instead of running insecurely. Existing
  installs generated by `npm run setup` (64-char key) are unaffected.

## [1.2.22] — 2026-07-30

### Fixed
- **CRITICAL: `src/utils/setupAccess.js` was corrupted** with non-code text
  prepended by an external edit tool, which committed into 1.2.21 and crash-
  looped the API (`Unexpected identifier`). Restored the file and rebuilt it.

### Changed
- **Rate-limit / brute-force IP now resolves the real client behind a trusted
  proxy.** When `TRUST_PROXY` is set (e.g. behind Cloudflare + nginx/Traefik),
  `rateLimitIp` uses `CF-Connecting-IP` (then `req.ip`) so limits are per-visitor
  instead of bucketing every user under the proxy IP. With no proxy declared it
  still uses the unspoofable TCP peer, so headers cannot be forged to dodge limits.

## [1.2.21] — 2026-07-30

### Changed
- **Removed the fleet-value strip from the dashboard** (Fleet Purchase Value /
  Current Book Value / Depreciated). Per-asset book value on the asset detail and
  the Asset Depreciation / Book Value report are unchanged.

## [1.2.20] — 2026-07-29

### Fixed
- **Portal (self-service) users appeared in the IT Users operators list and the
  role dropdown mis-displayed them as 'Owner'.** Granting an employee web access
  creates a `Portal` login (confined to `/api/me`); it is not an IT operator.
  `listUsers()` now excludes `Portal` accounts, so they no longer surface in the
  operators table. Defensive frontend guard added: a user whose role is not in
  the dropdown options now shows that role (disabled) instead of defaulting the
  browser to the first option ('Owner').

## [1.2.19] — 2026-07-29

### Changed
- **IT Users / IAM screens localized in all 12 languages.** The IT Users list
  (subtitle, buttons, permission-group cards incl. built-in descriptions, the
  operators table + status/role columns) and the IAM permissions-matrix modal
  chrome (warnings, matrix header, resource/actions columns, buttons) now go
  through the i18n layer. The technical permission tokens (read/create/asset/…)
  stay as-is since they mirror the API identifiers.

## [1.2.18] — 2026-07-29

### Added
- **Custom report builder: filter Hardware Assets by assignment + employee.** A
  new **Assignment** filter (All / Assigned / Unassigned) and a multi-select
  **Assigned to (employees)** filter let you build a custom report scoped to one
  or more specific holders.

### Changed
- **Custom report builder localized in all 12 languages** — data-source cards,
  step labels, filter labels / options, column chips, Generate/preview text and
  the generated custom-report title/columns now go through the i18n layer.

## [1.2.17] — 2026-07-29

### Changed
- **Help & tips modal localized in all 12 languages.** UI-tips toggle, page-tip
  callout, guided-tour / replay-intro buttons, keyboard shortcuts, role
  descriptions and the About text now go through the i18n layer.

## [1.2.16] — 2026-07-29

### Changed
- **Reports module localized in all 12 languages.** The page subtitle, KPI stat
  tiles, range selector, Ready/Build-your-own tabs, search, group filter pills,
  and all 20 preset report titles + descriptions + the Open action now go
  through the i18n layer.

## [1.2.15] — 2026-07-29

### Changed
- **Maintenance & Repair and Stock Count localized in all 12 languages.** Wired
  the maintenance list (filters, columns, In-Repair pill, Notes/Close), the
  close-repair dialog, the repair notes & documents modal, and the stock-count
  session table (columns, Open/Closed pills, Continue/Result) through t().

## [1.2.14] — 2026-07-29

### Changed
- **Hardware list header and Product Catalog EOL tables localized in all 12
  languages.** The hardware page subtitle + "managed separately" note and the
  per-model / per-category lifecycle (EOL) tables (Brand/Model/Lifecycle columns,
  "mo" unit, Delete) now go through t().

## [1.2.13] — 2026-07-29

### Changed
- **Provider / contract forms and the license "Assigned" modal localized in all
  12 languages.** Wired the provider and contract form fields (website, company
  / support contact fields, billing, dates, cost, owner, etc.) and the license
  holders modal (Users/Devices headers, Revoke/Close, empty state) through t().
  Also fixed the EN/TR-only `hr.status` key that was poisoning the reverse-index
  lookup for the word "Status" in other languages.

## [1.2.12] — 2026-07-29

### Changed
- **Consumables and Mobile Lines localized in all 12 languages.** Wired their
  list views (columns, status pills, empty states, action buttons), the
  new/adjust consumable dialogs and the new/edit mobile-line form (labels,
  placeholders, status options) + toasts through the i18n layer.

## [1.2.11] — 2026-07-29

### Changed
- **Hardware (asset) detail modal localized in all 12 languages.** Its overview/
  specs/infrastructure labels, lifecycle bar, licenses/note/custom-field/history/
  repair sections, footer actions and the return dialog were hardcoded English
  and now go through the i18n layer (new `hw.d.*` keys, all 12 languages).

## [1.2.10] — 2026-07-29

### Changed
- **Employees module localized in all 12 languages.** Wired the directory list
  (header, search, columns, filter chips, empty states, action titles), the
  person-detail modal (assigned assets/software/lines/contracts, handover
  receipts, documents tab) and the portal-credentials dialog through the i18n
  layer, filling DE, FR, ES, IT, PT, NL, PL, RU, AR, JA.

## [1.2.9] — 2026-07-29

### Changed
- **Asset form and License module now ship real translations for all 12
  languages** (previously EN/TR only). Every `asset.f.*` and `lic.*` key is
  filled for DE, FR, ES, IT, PT, NL, PL, RU, AR, JA. Continues the 12-language
  coverage started with the dashboard; RU/AR/JA are machine-assisted.

## [1.2.8] — 2026-07-29

### Changed
- **Dashboard now ships real translations for all 12 languages** (not just EN/TR
  with English fallback). Every `dash.*` string is filled for DE, FR, ES, IT, PT,
  NL, PL, RU, AR, JA. Start of expanding the whole UI to genuine 12-language
  coverage; RU/AR/JA are machine-assisted and benefit from a native review.

## [1.2.7] — 2026-07-29

### Fixed
- **Dashboard was largely in English regardless of language.** Localized the
  whole dashboard: KPI cards, fleet-value strip, scheduled-onboarding and HR
  panels, recent-handover and EOL tables, the "Attention Required" cards, asset
  distribution and license-expiry panels, and the location breakdown popup
  (new `dash.*` keys with Turkish; other languages fall back to English).

## [1.2.6] — 2026-07-29

### Fixed
- **License list view + renew/cancel/assign dialogs were still English.**
  Continued the localization pass: page header, table headings, status pills,
  row hints, action-button titles, empty state, and the renew/cancel/assign
  dialog fields / toasts now use the i18n layer (Turkish; others fall back to
  English). Part of the ongoing full-app localization.

## [1.2.5] — 2026-07-29

### Fixed
- **License add/edit form was always in English.** Wired its labels, section
  headings, hints, placeholders, dropdown options, buttons and the renew/cancel/
  assign dialog titles through the i18n layer (new `lic.f.*` keys with Turkish;
  other languages fall back to English). Continues the form-i18n pass started
  with the asset form in 1.2.4.

## [1.2.4] — 2026-07-29

### Fixed
- **Add/Edit asset form was always in English**, ignoring the selected UI
  language. Its labels, section headings, hints, placeholders and buttons were
  hardcoded. They now go through the i18n layer (~50 new `asset.f.*` keys, with
  Turkish translations; other languages fall back to English as usual). Purely
  technical labels (MAC, OS, CPU/RAM/STORAGE) are intentionally left untranslated.

## [1.2.3] — 2026-07-29

### Fixed
- **Report print stopped after one page.** Printing a preset report (e.g. Full
  Inventory, 300+ rows) reused the one-page handover-receipt print styles, which
  clamp the sheet to a single A4 page (`max-height` + `overflow: hidden`), so
  every row past the first page was clipped. Report prints now carry a
  `receipt-report` modifier that lets the table flow across as many pages as
  needed, repeats the column header on each page, and avoids splitting a row.

## [1.2.2] — 2026-07-29

### Fixed
- **Update popups showed a raw `<span class="ms">…</span>` tag in the title.**
  `openModal` escapes its title (by design), but the "Update available" and
  "System updated" dialogs embedded an icon as HTML in the title string, so the
  markup rendered as literal text. `openModal` now takes an optional `icon`
  parameter and both dialogs pass a plain-text title — the rocket / update icon
  renders correctly again.

## [1.2.1] — 2026-07-29

### Fixed
- **Dashboard & asset create/update returned "Internal server error" on 1.2.0.**
  The depreciation feature referenced an `assets.cost` column that was never
  created — the `NUMERIC cost` column lives on `maintenance_logs`, not `assets`.
  Added migration `041_asset_cost.sql` (and the matching `schema.sql` column) so
  the dashboard EOL/fleet-value query and asset writes work. Existing 1.2.0
  installs pick up the column automatically on next start.
- **Guided sidebar tour (coach-marks) was cut off at the bottom.** Taller steps
  now measure their real height and clamp their position so the whole card —
  including the Skip / Next buttons — always stays on-screen.

## [1.2.0] — 2026-07-29

### Added
- **Straight-line asset depreciation / book value.** Every asset now carries a
  **purchase cost** and an optional **salvage value**; the current **book value**
  is computed straight-line over the *same* lifecycle window the EOL engine
  already resolves (per-asset → catalog model → category default). Shown on the
  asset detail ("Book value · N% depreciated") and rolled up on the dashboard as
  **Fleet Purchase Value / Current Book Value / Depreciated** (active inventory),
  and exportable as a new **Asset Depreciation / Book Value** preset report
  (Reports → Hardware) with per-asset cost, salvage, book value and totals.
  - The lifecycle-resolution rule was extracted into a pure, unit-tested
    `src/utils/depreciation.js` shared by the asset service and the dashboard EOL
    engine, so EOL dates and book values can never drift apart.
  - Schema: one nullable `assets.salvage_value` column (migration
    `040_asset_salvage_value.sql`); the existing `assets.cost` column is now
    editable from the asset form. A category with a 0 lifecycle is excluded from
    depreciation (keeps full value), matching its EOL behaviour.
- **Scheduled automatic alert digests.** The alert digest (expired/expiring
  licenses, low stock, EOL overdue, onboarding due) can now be sent
  automatically on a **daily** or **weekly** cadence, configured under
  **Integrations → SMTP & alert digest** (Auto-send: Off / Daily / Weekly, with
  a time-of-day and — for weekly — a weekday, in server local time). Previously
  the digest only fired when an admin clicked **Run digest now**.
  - A lightweight in-process scheduler (1-minute tick, no new dependency) runs
    `runScheduledDigest()`; all "is it due / already ran today" logic lives in
    the pure, unit-tested `src/utils/digestSchedule.js`.
  - The cadence is stored inside the existing `app_settings.notify_json`
    (`schedule`, `hour`, `weekday`, plus a server-managed `lastRunDate` guard) —
    **no schema migration required**. Default is `off`, so existing instances
    are unchanged until an Owner/Admin opts in.

## [1.1.1] — 2026-07-27

### Added
- **Owner toggle for the upstream update check** under **Integrations →
  Software updates**. The preference is persisted in `app_settings.update_check`
  (nullable — `NULL` inherits the `UPDATE_CHECK` env default, `TRUE`/`FALSE` is
  an explicit Owner choice), so the check can be turned on/off from the UI
  without editing `.env`.

### Changed
- `/api/config` now reflects the effective (DB-or-env) update-check state when
  computing `updateAvailable`.

## [1.1.0] — 2026-07-26

### Added
- **In-app update notice.** The running app version is now surfaced through
  `/api/config` and `/api/health`. When the server starts on a newer version
  than the browser last acknowledged, the **Owner** gets a one-time popup on
  their next login/reload announcing the new version, with a link to the
  release notes. Fully self-hosted — no outbound calls, no CSP change. Each
  browser stores the last-seen version in `localStorage` (`itacm_seen_version`)
  and never fires on a fresh install or a rollback.
- App version is shown in **Help → About**.
- **Opt-in upstream update check** (`UPDATE_CHECK=1`). When on, the server asks
  the GitHub Releases API — at most once a day — whether a release newer than the
  running version exists, and shows the Owner an "update available" popup with a
  link to the release. Off by default; offline / air-gapped installs never reach
  out. Configurable via `UPDATE_CHECK_REPO` and `UPDATE_CHECK_TOKEN`
  (`GITHUB_TOKEN` also accepted). _(Made toggleable from the UI in 1.1.1.)_
- `CHANGELOG.md` and a documented update path (see README "Updating").

### Changed
- `/api/health` and `/api/config` responses now include a `version` field;
  `/api/config` also carries `updateAvailable` when the upstream check is on.

## [1.0.0] — Initial release

- Self-hosted IT asset management on PostgreSQL + Docker Compose with a
  built-in web UI: hardware & infrastructure inventory, employees, transactional
  handovers (zimmet) with signed PDF receipts, licenses, consumables, contracts,
  maintenance, providers, approval workflows, org chart, HR onboarding/offboarding
  requests, document archive, audit trail, IAM roles (Owner/Admin/Helpdesk/
  Viewer/Portal/HR), MFA, and a 12-language UI.

[1.1.1]: https://github.com/enesyaks/ITACM/releases/tag/v1.1.1
[1.1.0]: https://github.com/enesyaks/ITACM/releases/tag/v1.1.0
[1.0.0]: https://github.com/enesyaks/ITACM/releases/tag/v1.0.0
