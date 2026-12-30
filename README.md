<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · IT asset management and service desk

ITACM is an open-source application for IT teams that runs on your own server. It keeps devices, employee handovers, licenses, purchases and support tickets in one place, so you can see who has a device, what went wrong with it and what it has cost.

[![v1.26.0](https://img.shields.io/badge/release-v1.26.0-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.26.0)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/languages-12-26375D?style=flat-square)](public/js/i18n.js)

[**Türkçe**](README.tr.md) &nbsp;•&nbsp; [Modules](#modules) &nbsp;•&nbsp; [Installation](#installation) &nbsp;•&nbsp; [Guides](#guides) &nbsp;•&nbsp; [Releases](https://github.com/enesyaks/ITACM/releases) &nbsp;•&nbsp; [Website](https://itacm.site/)

[![ITACM product tour with demo data](docs/media/tour-en.webp)](https://enesyaks.github.io/ITACM/media/itacm-en.mp4)

</div>

## Modules

| Area | Modules |
| --- | --- |
| **Assets** | [Inventory](#inventory) · [Purchasing and budget](#purchasing-and-budget) · [Maintenance and data disposal](#maintenance-and-data-disposal) · [Suppliers and contracts](#suppliers-and-contracts) |
| **People** | [Handovers and checks](#handovers-and-checks) · [Employee portal](#employee-portal) · [Companies and employees](#companies-and-employees) |
| **Support** | [Service desk](#service-desk) |
| **Administration** | [Reports and calendar](#reports-and-calendar) · [Automation and assistant](#automation-and-assistant) · [Permissions and system health](#permissions-and-system-health) |

### Inventory

Devices, software licenses, mobile lines and consumables share one inventory.

<p align="center">
  <a href="docs/screenshots/en/assets.png"><img src="docs/screenshots/en/assets.png" width="400" alt="Hardware inventory: device list with status, location and assignment"></a>
  <a href="docs/screenshots/en/topology.png"><img src="docs/screenshots/en/topology.png" width="400" alt="Network topology: connections between devices"></a>
</p>

- **Device profiles** show warranty, book value, tickets and repairs together.
- **Barcodes:** Count stock by barcode and [print labels](docs/screenshots/en/labels.png).
- **Network:** View network topology and rack layouts.
- **Phone:** Check the inventory [on a phone](docs/screenshots/en/assets-phone.png) too.

### Handovers and checks

Hand over several devices in one step and get a PDF receipt from your company's template. It can include a [return and signature page](docs/screenshots/en/receipt2.png).

<p align="center">
  <a href="public/media/tour/en/handover.webp"><img src="public/media/tour/en/handover.webp" width="560" alt="Handover screen: employee selection and handover basket"></a>
  <a href="docs/screenshots/en/receipt.png"><img src="docs/screenshots/en/receipt.png" width="230" alt="PDF handover receipt"></a>
</p>

- **Online confirmation:** Employees confirm or dispute each device separately.
- **Loans:** Set return dates, [reserve shared equipment](docs/screenshots/en/reservations.png) and review [extension requests](docs/screenshots/en/loan-review.png).
- **Equipment checks:** Ask employees to confirm the equipment they hold.
- **License checks:** Ask employees or their managers which software they still need.
- Run a check once or on a schedule, for the people or departments you choose.

### Employee portal

Employees see their equipment, confirm deliveries, request loan extensions, report loss or damage and follow their tickets.

<p align="center">
  <a href="docs/screenshots/en/loan-request.png"><img src="docs/screenshots/en/loan-request.png" width="820" alt="An employee requesting more time for a loan"></a>
</p>

### Service desk

Tickets come in from the portal or by email and can be linked to the affected device.

<p align="center">
  <a href="docs/screenshots/en/board.png"><img src="docs/screenshots/en/board.png" width="620" alt="Service desk board"></a>
  <a href="docs/screenshots/en/tickets-phone.png"><img src="docs/screenshots/en/tickets-phone.png" width="179" alt="Service desk on a phone"></a>
</p>

- **Workflow:** Set service targets, approval steps, assignment rules and ticket templates.
- **Follow-up:** Link duplicate tickets and collect ratings.
- **Records:** Manage problems, changes and knowledge base articles.

### Purchasing and budget

Compare quotes, route approvals by department and amount, and record orders.

<p align="center">
  <a href="docs/screenshots/en/budget-summary.png"><img src="docs/screenshots/en/budget-summary.png" width="820" alt="Department budgets and what is left of them on the Purchasing page"></a>
</p>

- **Receiving:** Receive up to 100 devices at a time by serial number, including partial deliveries.
- **Budget:** Set a yearly budget per department. What is left appears on the quote, the approval and the order; going over it shows a warning and does not stop the order.
- **Renewal:** Filter devices near the end of their life in Hardware or Network & Server, select them and add them to purchasing. [See devices due for renewal](docs/screenshots/en/renewal-plan.png).
- **Old devices:** Once the new ones arrive, hand them over, take the old ones back, and wipe or sell them from the same order.

### Maintenance and data disposal

Record faults, repair costs and return dates.

<p align="center">
  <a href="public/media/tour/en/maintenance.webp"><img src="public/media/tour/en/maintenance.webp" width="380" alt="Devices at repair shops and their costs"></a>
  <a href="docs/screenshots/en/disposal.png"><img src="docs/screenshots/en/disposal.png" width="420" alt="Requesting approval for data disposal"></a>
</p>

- **Data disposal:** Request approval, attach evidence, have a second person verify it and download the PDF record.

### Companies and employees

Define companies, departments and reporting lines.

<p align="center">
  <a href="public/media/tour/en/employees.webp"><img src="public/media/tour/en/employees.webp" width="620" alt="Employee directory with assigned device counts"></a>
</p>

- **Several companies:** A group can keep its companies in one installation, each with its own logo and handover terms.
- **Joiners and leavers:** Prepare equipment for new hires, and plan returns and transfers for people who leave.

### Suppliers and contracts

Keep supplier contacts, [contract documents](docs/screenshots/en/providers.png) and end dates.

<p align="center">
  <a href="public/media/tour/en/providers.webp"><img src="public/media/tour/en/providers.webp" width="620" alt="Suppliers and contracts"></a>
</p>

### Reports and calendar

[Build your own reports](docs/screenshots/en/builder.png), and view costs and service levels on the executive dashboard.

<p align="center">
  <a href="public/media/tour/en/dashboard.webp"><img src="public/media/tour/en/dashboard.webp" width="400" alt="Dashboard overview"></a>
  <a href="public/media/tour/en/reports.webp"><img src="public/media/tour/en/reports.webp" width="400" alt="Ready-made reports"></a>
</p>

- **Scheduled summaries:** Schedule PDF or Excel summaries.
- **IT calendar:** Shows upcoming dates and exports them to ICS.

### Automation and assistant

- **Rules:** Create rules that email Owners or open a ticket when a condition is met.
- **AI assistant (optional):** Answers questions about your data using a local Ollama model or an external provider. It is off by default.

### Permissions and system health

Manage roles and permission groups, active sessions, trusted networks and multi-factor authentication.

<p align="center">
  <a href="public/media/tour/en/users.webp"><img src="public/media/tour/en/users.webp" width="530" alt="Roles and permission groups"></a>
  <a href="docs/screenshots/en/storage.png"><img src="docs/screenshots/en/storage.png" width="270" alt="System health and storage"></a>
</p>

- **Monitoring:** Audit log, integration errors, storage use and backups.

### Integrations and interface

**Integrations:** Active Directory/LDAP, Microsoft Entra ID, OpenID Connect sign-in, Microsoft 365 license counts, SMTP and IMAP (including Microsoft and Google mailboxes through OAuth), webhooks, Amazon S3 and MinIO.

**Interface:** 12 languages, dark mode, phone layouts and barcode scanning with the camera.

## Installation

ITACM runs with Docker Compose, which starts three services: the application, PostgreSQL and the ClamAV virus scanner. For step-by-step instructions, see the [visual installation guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en).

**1. Download and start**

Ubuntu 24.04: on a new server with Git, the installer asks before adding any missing packages.

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh
```

Other systems: you need Git, Docker with Compose, and Node.js 22.13 or later for the setup wizard.

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
npm run setup
docker compose up -d
```

If you chose HTTPS in the wizard, start ITACM with the command it prints.

**2. Open the address**

Go to the address shown in the terminal, `http://localhost:8000` by default.

**3. Enter the setup key**

The first-run screen asks for a private setup key. Read it on the server:

```bash
docker compose exec api node scripts/setup-key.js
```

> [!NOTE]
> ClamAV downloads virus signatures on first start. File uploads are refused until it is ready. Check progress with `docker compose logs clamav`.

<details>
<summary><b>Installing without Node.js, and ClamAV requirements</b></summary>

- **Without Node.js:** Copy `.env.example` to `.env`, set `POSTGRES_PASSWORD` and `JWT_SECRET`, then start Compose.
- **Memory:** Leave extra memory for the scanner.
- **ARM servers:** The Compose file uses the `linux/amd64` ClamAV image, so ARM needs emulation.
- **Without Compose:** Set `CLAMAV_HOST` and `CLAMAV_PORT` to a ClamAV service on a private network.

</details>

## Guides

| Guide | Contents |
| --- | --- |
| [Visual installation guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en) | Step-by-step installation |
| [Operations guide](docs/operations.en.md) | HTTPS, settings, sign-in options and API |
| [Updating](docs/operations.en.md#updating) | Moving to a new version. Back up first. |
| [Storage and backups](docs/operations.en.md#storage-and-backups) | Scheduled backups, NAS, S3 and MinIO |
| [Microsoft Entra ID](docs/ENTRA.tr.md) | Sign-in and directory sync, in Turkish |
| [Changelog](CHANGELOG.md) | Release notes |

## Security

- Owner accounts must use multi-factor authentication. Repeated failed sign-ins lock the account temporarily.
- Passwords are stored as bcrypt hashes. Saved mail, directory and AI provider credentials are encrypted in the database.
- Documents can be PDF, PNG, JPEG or WebP, up to 8 MiB. Their type is checked and ClamAV scans them before they are stored.

> [!IMPORTANT]
> Use HTTPS before opening ITACM to the internet, and keep the database and ClamAV on a private network.

Please report vulnerabilities privately, as described in the [security policy](SECURITY.md).

## Development

The server uses Node.js and Express. The interface is plain JavaScript with no build step. Tests need Node.js 22.13 or later, and `test:db` also needs Docker.

```bash
npm ci
npm run lint
npm test
npm run test:db
```

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

[MIT](LICENSE)
