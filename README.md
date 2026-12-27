<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · IT asset management and service desk

ITACM is an open-source application for IT teams that runs on your own server. It keeps devices, employee handovers, licenses, purchases and support tickets in one place, so you can see who has a device, what went wrong with it and what it has cost.

[![v1.24.0](https://img.shields.io/badge/release-v1.24.0-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.24.0)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/languages-12-26375D?style=flat-square)](public/js/i18n.js)

[**Türkçe**](README.tr.md) &nbsp; • &nbsp; [Modules](#modules) &nbsp; • &nbsp; [Installation](#installation) &nbsp; • &nbsp; [Visual guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en) &nbsp; • &nbsp; [Releases](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Website](https://itacm.site/)

[![ITACM product tour with demo data](docs/media/tour-en.webp)](https://enesyaks.github.io/ITACM/media/itacm-en.mp4)

</div>

| **Inventory** | **Service desk** |
| --- | --- |
| ![Hardware inventory](docs/screenshots/en/assets.png) | ![Service desk](docs/screenshots/en/board.png) |
| **Network topology** | **System health and storage** |
| ![Network topology](docs/screenshots/en/topology.png) | ![System health](docs/screenshots/en/storage.png) |

<details>
<summary>See the two-page receipt, mobile views and more screens</summary>

<p>
  <a href="docs/screenshots/en/receipt.png"><img src="docs/screenshots/en/receipt.png" width="29%" alt="Receipt, first page"></a>
  <a href="docs/screenshots/en/receipt2.png"><img src="docs/screenshots/en/receipt2.png" width="29%" alt="Receipt, returns and signatures"></a>
  <a href="docs/screenshots/en/assets-phone.png"><img src="docs/screenshots/en/assets-phone.png" width="19%" alt="Mobile inventory"></a>
  <a href="docs/screenshots/en/tickets-phone.png"><img src="docs/screenshots/en/tickets-phone.png" width="19%" alt="Mobile tickets"></a>
</p>

[Network topology](docs/screenshots/en/topology.png) · [Contracts](docs/screenshots/en/providers.png) · [Report builder](docs/screenshots/en/builder.png) · [Barcode labels](docs/screenshots/en/labels.png)

[Equipment loans](docs/screenshots/en/loan-request.png) · [Replacement forecast](docs/screenshots/en/renewal-plan.png) · [Budget report](docs/screenshots/en/budget-summary.png) · [Reservations](docs/screenshots/en/reservations.png) · [Data disposal](docs/screenshots/en/disposal.png)

</details>

## Modules

| Module | What you can do |
| --- | --- |
| **Inventory** | Track devices, software licenses, mobile lines and consumables. Count stock by barcode, print labels and view network topology and rack layouts. Device profiles show warranty, book value, tickets and repairs. |
| **Handovers and loans** | Hand over several devices in one step and print a PDF receipt from your company's template. Employees confirm or dispute each device online. Set return dates, reserve shared equipment and review extension requests. |
| **Asset and license checks** | Ask employees to confirm the equipment they hold. Ask them or their managers which software they still need. Run a check once or on a schedule, for chosen people or departments. |
| **Purchasing and refresh budget** | Compare quotes, route approvals by department and amount, and record orders. Receive up to 100 devices at a time by serial number, including partial deliveries. The optional refresh budget compares planned and delivered spending per department. |
| **Maintenance and disposal** | Record faults, repair costs and return dates. Request approval for data disposal, attach evidence, have a second person verify it and download a PDF record. |
| **Service desk** | Open tickets from the portal or by email and link them to devices. Set service targets, approval steps, assignment rules and ticket templates. Link duplicates, collect ratings, and manage problems, changes and a knowledge base. |
| **Employee portal** | Employees see their equipment, confirm deliveries, request loan extensions, report loss or damage and follow their tickets. |
| **HR and organization** | Define companies, departments and reporting lines. A group can keep several companies in one installation, each with its own logo and handover terms. Prepare equipment for new hires and plan returns and transfers for leavers. |
| **Suppliers and contracts** | Keep supplier contacts, contract documents and end dates. |
| **Reports and calendar** | Build custom reports, view costs and service levels on the executive dashboard, and schedule PDF or Excel summaries. The IT calendar shows upcoming dates and exports to ICS. |
| **Automation and assistant** | Create rules that email Owners or open a ticket when a condition is met. The optional AI assistant answers questions about your data using a local Ollama model or an external provider. It is off by default. |
| **Administration** | Manage roles and permission groups, active sessions, trusted networks and multi-factor authentication. Review the audit log, integration errors, storage use and backups. |

**Integrations:** Active Directory/LDAP, Microsoft Entra ID, OpenID Connect sign-in, Microsoft 365 license counts, SMTP and IMAP (including Microsoft and Google mailboxes through OAuth), webhooks, Amazon S3 and MinIO.

**Interface:** 12 languages, dark mode, phone layouts and barcode scanning with the camera.

## Installation

ITACM runs with Docker Compose, which starts three services: the application, PostgreSQL and the ClamAV virus scanner.

**Ubuntu 24.04.** On a new server with Git, the installer sets up missing packages after asking you:

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
bash scripts/install-ubuntu.sh
```

**Other systems.** You need Git, Docker with Compose, and Node.js 22.13 or later for the setup wizard:

```bash
git clone https://github.com/enesyaks/ITACM.git
cd ITACM
npm run setup
docker compose up -d
```

If you chose an HTTPS option in the wizard, start ITACM with the command it prints. Without Node.js, copy `.env.example` to `.env`, set `POSTGRES_PASSWORD` and `JWT_SECRET`, then start Compose.

Open the address shown in the terminal, `http://localhost:8000` by default. The first-run screen asks for a private setup key. Read it on the server:

```bash
docker compose exec api node scripts/setup-key.js
```

**ClamAV requirements**

- Leave extra memory for the scanner. It downloads virus signatures on first start, and file uploads are refused until it is ready. Check progress with `docker compose logs clamav`.
- The Compose file uses the `linux/amd64` ClamAV image, so ARM servers need emulation.
- If you run the application without Compose, set `CLAMAV_HOST` and `CLAMAV_PORT` to a ClamAV service on a private network.

## Guides

- [Visual installation guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en): step-by-step installation
- [Operations guide](docs/operations.en.md): HTTPS, settings, sign-in options and API
- [Updating](docs/operations.en.md#updating): back up first, then move to a new version
- [Storage and backups](docs/operations.en.md#storage-and-backups): scheduled backups, NAS, S3 and MinIO
- [Microsoft Entra ID](docs/ENTRA.tr.md): sign-in and directory sync, in Turkish
- [Changelog](CHANGELOG.md): what changed in each version

## Security

- Owner accounts must use multi-factor authentication. Repeated failed sign-ins lock the account temporarily.
- Passwords are stored as bcrypt hashes. Saved mail, directory and AI provider credentials are encrypted in the database.
- Uploaded documents can be PDF, PNG, JPEG or WebP, up to 8 MiB. Their type is checked and ClamAV scans them before they are stored.
- Use HTTPS before opening ITACM to the internet, and keep the database and ClamAV on a private network.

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
