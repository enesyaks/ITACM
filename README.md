<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

## Track the laptop. Confirm the handover. Resolve the ticket.

Self-hosted inventory and service desk for IT teams. Scan equipment with your phone, collect per-device approvals and keep the repair history with the asset.

[![v1.23.1](https://img.shields.io/badge/release-v1.23.1-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.23.1)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/languages-12-26375D?style=flat-square)](public/js/i18n.js)

[**Türkçe**](README.tr.md) &nbsp; • &nbsp; [Install ITACM](#quick-start) &nbsp; • &nbsp; [Visual guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en) &nbsp; • &nbsp; [Releases](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Website](https://itacm.site/)

[![ITACM product tour with demo data](docs/media/tour-en.webp)](https://enesyaks.github.io/ITACM/media/itacm-en.mp4)

</div>

## v1.23.1 · Loan extensions and department budgets

**Need the replacement laptop for another week?** Open **My Assets → Loans**, choose a new return date and explain why. IT reviews the request under **Hardware → Lifecycle → Loans**. Approval updates the due date and resets reminders. A rejection keeps the original date and records the reason. Both sides can see the history. Email requires a configured mail transport.

### Plan and share a budget

1. The Owner enables **Refresh budget** in company settings. The module is off by default.
2. The Owner or an unrestricted IT administrator opens **Plan vs actual → Set budget** and selects a year, department, currency and amount.
3. Use **Share budget** to give an active manager read-only access to a department summary. Managers can refresh the page to see the module. Purchase details, Excel exports and access controls stay with budget administrators.

**How to read the figures** — The report covers all purchases by order year, separately for each currency. Approved purchases awaiting an order reserve funds in the current year. A 10,000 order with half the units received commits 10,000 and shows 5,000 delivered. Delivery value is included in the order total.

Back up PostgreSQL before upgrading. Startup applies migrations 126 and 127.

## v1.23 · From checkout to return

A laptop goes in for repair. Issue a temporary replacement from the **Handover Basket**, set a due date and link the open repair. The loan starts at checkout. An overdue device stays assigned until IT records its return.

| Where | What you can do |
|---|---|
| **Hardware → Lifecycle → Loans** | Track due dates, request an extension for another reviewer to approve and confirm physical returns. |
| **Reservations** | Book shared equipment for a meeting or a person. Release the reservation before checkout. |
| **Data disposal** | Select stock for sale or scrapping, request approval, upload evidence and have a second person verify it. Download the bilingual PDF and finish on the device record. |
| **Company settings → Refresh budget** | Owners can enable this separate module. Compare 12, 24 and 36-month forecasts by department and create purchase drafts. |

**Off by default** — The refresh budget retains saved prices when disabled. Score weights apply to the current view. The disposal evidence requirement is a separate opt-in policy.

## v1.22 · Microsoft 365 and integration health

| Where to start | What to check |
|---|---|
| **Licenses → Microsoft 365** | Compare tenant-wide seat totals with linked employees by department. Enter a monthly price to estimate the annual cost of unused seats. |
| **Integrations → Overview** | Review the latest SMTP, IMAP, LDAP and Entra operations. Owners receive failure and recovery alerts. Optionally queue one ticket on the third consecutive failure. |
| **Integrations → Data quality** | Open records with repeated serial numbers, missing warranty dates, inactive assignees or missing departments. |

**Upgrade** — Back up PostgreSQL before migration 124. Microsoft 365 reporting is optional. ITACM does not import device inventory from Entra or Intune.

### Microsoft Entra ID setup

**Keep your existing AD/LDAP setup and add Microsoft sign-in.** Local accounts remain available. Owners can review identity matches before linking an existing account.

1. Register a single-tenant web app with the redirect URI `https://your-host/api/auth/sso/callback`. Grant Microsoft Graph application permission `User.Read.All` and, for group rules, `GroupMember.Read.All` with admin consent.
2. Open **Integrations → Microsoft Entra ID** as Owner. Enter the tenant and client IDs, configure a client secret or certificate, test the connection and save.
3. Preview the directory and run the first sync manually. Group rules assign roles to managed accounts in priority order. In v1.22, enable **Import only mapped groups** to limit imports to direct members. Optional Microsoft 365 seat reporting requires the application permission `LicenseAssignment.Read.All`.
4. Review conflicts, test Microsoft sign-in with a pilot account and schedule hourly or daily updates. Check sync history for failures.

**Upgrading?** Back up PostgreSQL before migration 123. Entra ID stays off until configured. Keep a local Owner account for recovery.

## v1.20 · Plan work, review approvals and track costs

| Start here | What you can do |
|---|---|
| **IT calendar** | Switch between day, week and month. Filter by company, department or event type. Schedule maintenance and export the filtered dates with reminders to an ICS file. |
| **Approvals** | Find requests waiting longer than seven days. Add purchase approval steps by department, currency and amount. Revising an approved purchase before ordering requires fresh approval. Rejections require a reason. |
| **Security Center** | Review new browser alerts and security events. End sessions or temporarily lock an account for 30 minutes. Owners can require MFA by group and configure trusted networks for failed sign-in emails. |
| **Executive dashboard** | Compare hardware and repair spending, license estimates and service desk performance. Owners can opt into a monthly PDF by email. |

**Access after upgrading** — Back up the database and files, then apply migration `122_operations_center.sql`. Built-in Admins receive `calendar:read`. Calendar events also require access to the source modules. Grant `executive:read` only to groups that may see organization-wide figures. Session controls require both `security:read` and `security:manage`.

The calendar export is a snapshot. Import it into your calendar application to use reminders. Configure SMTP for email alerts and monthly reports.

## v1.19 · Security Center and group permissions

Open **Dashboard → Security Center** to review access across the organization. Click your name in the sidebar to manage personal sessions and MFA.

| View | What to check |
|---|---|
| Active sessions | Compare account, IP, browser and expiry. A valid session can be idle. |
| Failed sign-ins | Search by account or IP over 24 hours, 7 days or 30 days. Invalid MFA codes are logged without storing the code. |
| Review signals | Investigate lockouts, repeated failures and sessions from multiple IPs. Shared networks and VPNs can explain some patterns. |
| MFA coverage | Filter accounts without local MFA. External identity provider policies are outside this count. |

In **IT Users → Permission groups**, search for a permission such as `security:read`. The matrix now uses the server’s permission definitions.

- **View access** — `security:read` and `storage:read` are enabled for the built-in Admin group. Backup settings and recovery remain Owner-only.
- **Operational access** — `automation:manage` controls rules. `procurement:manage` requires `dashboard:read`.
- **Scheduled summaries** — grant `report_schedule:manage`, `report:read` and `report:export` together. ITACM checks access again before sending organization-wide summaries.

## v1.18 · From stock count to sale

| Task | Start here |
|---|---|
| Review sessions | Click your name in the sidebar to open **Account security**. Review recent logins and end other sessions. |
| Sell a device | Open **Sell** in device details. Request manager approval or complete a direct sale when policy permits. |
| Investigate missing equipment | Scope the count by company. Keep the tab open to retry offline scans, then open one ticket for missing items. |
| Balance the queue | Review team workload and filter tickets due within the next 60 minutes. |
| Receive part of an order | Record the quantity delivered. The balance stays open for the next delivery. |
| Schedule a summary | Users with scheduling and export access can schedule daily or weekly PDF and Excel summaries to their own address. |

For browser notifications, opt in under **Account security** over HTTPS. Set `VAPID_SUBJECT` to your administrator contact during deployment.

## New in v1.17 · From alerts to action

| When this happens | What ITACM can do |
|---|---|
| A warranty expires in 30 days | Open a Service Desk request. A single matching device is linked to its ticket. |
| Several licenses are about to expire | Send owners one email digest per rule and run. |
| A remote upload fails | Notify owners and admins while keeping the local copy. Repeated failures of the same kind stay grouped until recovery. |

**Automation center** · Users with automation access can create up to 30 custom rules. Choose a condition, threshold, optional label filter and action. Preview new matches before enabling the five-minute schedule. Review delivery history and retry failed actions.

**System health and storage** · Run diagnostics or select a complete local, S3 or MinIO backup. Verify the database and documents, then download the recovery package (up to 2 GiB). Import it during setup on a fresh instance. Keep the original `JWT_SECRET` available for encrypted settings. Remote recovery needs bucket listing and object read access.

## One handover, two different answers

A new hire gets a laptop but the monitor never arrives. They confirm the laptop and dispute the monitor. IT can request approval again or take back just that item. The dispute stays with the original support ticket.

| **01 · Prepare** | **02 · Deliver** | **03 · Verify** |
| --- | --- | --- |
| Reserve equipment for a new hire. Scan a barcode from the shelf. | Print a company receipt or request digital confirmation. | Schedule checks by department. Turn missing or damaged items into linked tickets. |

## Inside ITACM

| **Inventory** | **Service desk** |
| --- | --- |
| ![Hardware inventory](docs/screenshots/en/assets.png) | ![Service desk](docs/screenshots/en/board.png) |
| **First run** | **System health and storage** |
| ![Setup](docs/screenshots/en/setup.png) | ![System health](docs/screenshots/en/storage.png) |

<details>
<summary>See the two-page receipt, mobile views and more screens</summary>

<p>
  <a href="docs/screenshots/en/receipt.png"><img src="docs/screenshots/en/receipt.png" width="29%" alt="Receipt, first page"></a>
  <a href="docs/screenshots/en/receipt2.png"><img src="docs/screenshots/en/receipt2.png" width="29%" alt="Receipt, returns and signatures"></a>
  <a href="docs/screenshots/en/assets-phone.png"><img src="docs/screenshots/en/assets-phone.png" width="19%" alt="Mobile inventory"></a>
  <a href="docs/screenshots/en/tickets-phone.png"><img src="docs/screenshots/en/tickets-phone.png" width="19%" alt="Mobile tickets"></a>
</p>

[Network topology](docs/screenshots/en/topology.png) · [Contracts](docs/screenshots/en/providers.png) · [Report builder](docs/screenshots/en/builder.png) · [Barcode labels](docs/screenshots/en/labels.png)

</details>

## Quick start

### Ubuntu 24.04 · Fresh installation

Start with Git installed. The script requests approval for missing packages, checks Docker access and waits for both services. No host Node.js or npm installation is required.

```sh
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh
```

**Choose access** — Press Enter for local access only. From another computer, run the suggested SSH command and open [ITACM](http://127.0.0.1:8000). For direct access on a trusted LAN, enter a listed server IP and open the printed LAN URL. HTTP is unencrypted. Use HTTPS in production.

For installations created with this script, run `bash scripts/install-ubuntu.sh --lan 10.42.0.12` with your own server IP to switch modes. Use `bash scripts/install-ubuntu.sh --local` to return to local access. Run the displayed key command on the server and paste the key only into the web wizard.

**If port 8000 is busy**, start with `bash scripts/install-ubuntu.sh --port 8080`. To resume an interrupted installation, keep `.env` and run `bash scripts/install-ubuntu.sh` again. The installer reuses the saved port and secrets. To change the port later, edit only the `API_PORT=127.0.0.1:8080` line. Use the same port in your browser and SSH tunnel.

### Other platforms and domain setup

For a local installation, install Git, Node.js 22.13 or newer with npm, and Docker with Compose v2.

```sh
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
npm run setup
```

Choose **New installation**, enter the administrator email and select **Local / plain HTTP**. The wizard creates `.env`. To restrict access to this computer, set `API_PORT=127.0.0.1:8000` in that file before starting.

```sh
docker compose up -d
docker compose ps
```

Open **[localhost:8000](http://localhost:8000)** and complete workspace setup. Run `docker compose exec api node scripts/setup-key.js` on the server for the private setup key. Use the same administrator email as in the wizard.

> For phone camera access, use HTTPS. For an existing installation, follow the [migration and recovery guide](docs/operations.en.md) before creating a new workspace.

## What else can you manage?

| Area | Tasks |
| --- | --- |
| Inventory | Track mobile lines, licenses, consumables, repairs and network connections. Run physical stock counts. |
| Service desk | Route requests to queues, request approvals, track SLA targets and separate internal notes from employee replies. |
| Purchasing | Compare quotes, approve orders, receive stock and track supplier contracts. |
| Organization | Manage companies, departments and reporting lines. Connect AD/LDAP or configure OpenID Connect. |
| Reporting | Review depreciation, build reports and inspect the audit log. |

## Run and maintain ITACM

The browser UI needs no build step. Docker Compose runs the Node.js API and PostgreSQL 16. Keep both volumes when upgrading. `db-data` holds database records and `app-data` holds uploaded files. **Running `docker compose down -v` deletes both.**

[Deployment, backups and API](docs/operations.en.md) · [Configuration](.env.example) · [Changelog](CHANGELOG.md) · [Security policy](SECURITY.md)

[Storage and backup configuration](docs/operations.en.md#storage-and-backups)

### Development

```sh
npm ci
npm run lint
npm test
npm run test:db
```

The database suite uses Docker to start a temporary PostgreSQL instance. For local development, configure a reachable database in `.env` and run `npm run dev`.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
