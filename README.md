<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · IT asset management and service desk

ITACM is an open-source, self-hosted application for IT teams. It connects inventory, employee handovers and support requests so teams can see who has a device, which issues it has had and how much it has cost to repair.

[![v1.24.0](https://img.shields.io/badge/release-v1.24.0D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.24.0)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/languages-12-26375D?style=flat-square)](public/js/i18n.js)

[**Türkçe**](README.tr.md) &nbsp; • &nbsp; [Features](#features) &nbsp; • &nbsp; [Visual guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en) &nbsp; • &nbsp; [Releases](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Website](https://itacm.site/)

[![ITACM product tour with demo data](docs/media/tour-en.webp)](https://enesyaks.github.io/ITACM/media/itacm-en.mp4)

</div>

## Features

| Module | What it does |
| --- | --- |
| **Inventory** | Tracks devices, software licenses, mobile lines and consumables. Supports barcode stock counts and network topology maps. |
| **Purchasing and receiving** | Compare quotes, request approval and record orders under **Hardware**. Scan serial barcodes or paste one serial per line to receive up to 100 devices at once. Each gets its own asset tag. Partial deliveries keep the remaining quantity open. |
| **License reviews** | Ask employees or their managers which assigned software they still need. Run a one-time review or schedule recurring campaigns for selected teams and departments. |
| **Handovers** | Reserve shared equipment for an employee, track loans and review requests to extend return dates. Use company-specific PDF receipts, digital confirmation and periodic asset checks. |
| **Employee portal** | Employees can review assigned equipment, confirm deliveries, report losses or damage and follow support requests. |
| **Service desk** | Connects portal and email requests to affected devices. Teams can route tickets, request approvals and track service targets. |
| **Maintenance and repair** | Keeps faults, warranty details, repair costs and return dates with each device. |
| **HR and organization** | Maps companies, departments and reporting lines. Helps teams prepare equipment for new hires and coordinate returns and transfers when employees leave. |
| **Suppliers and contracts** | Tracks suppliers and contract dates. Refresh budgets compare planned spending with delivered value. |
| **Reporting and automation** | Includes custom reports, an IT calendar with customizable event types and rules that send notifications, email or create tickets when conditions are met. |
| **Security and administration** | Manages role-based access, sessions and multi-factor authentication. Covers audit logs, system health and backups. |

**Integrations** · AD/LDAP, Microsoft Entra ID, Microsoft 365 license reporting, SMTP, IMAP and S3-compatible storage including MinIO.

**Interface** · 12 languages, dark mode, mobile browsers and barcode scanning with a phone camera.

## Inside ITACM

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

[Equipment loans](docs/screenshots/en/loan-request.png) · [Replacement forecast](docs/screenshots/en/renewal-plan.png) · [Budget report](docs/screenshots/en/budget-summary.png)

</details>

## Getting started

ITACM runs a Node.js application and PostgreSQL database with Docker Compose. Employees and IT staff access it through a web browser.

- [Visual installation guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en) · Install ITACM and create your first workspace
- [Operations guide](docs/operations.en.md) · Deployment, upgrades, migration and API access
- [Storage and backups](docs/operations.en.md#storage-and-backups) · Plan backups and recovery
- [Microsoft Entra ID guide in Turkish](docs/ENTRA.tr.md) · Sign-in and directory synchronization

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [MIT license](LICENSE)

## Security

ITACM is built with defense in depth. Authentication uses JWT with a pinned signing algorithm, bcrypt password hashing and mandatory TOTP MFA for the Owner account, with per-account brute-force lockout. Access is governed by role- and permission-based authorization, with no-privilege-escalation guards and path-confined Portal/HR accounts. Outbound requests (webhooks, SMTP, directory and AI integrations) are protected against SSRF, uploads are verified by content type and scanned by ClamAV, and the optional AI query feature runs inside a read-only, column-restricted sandbox. Secrets are encrypted at rest and responses carry a strict Content-Security-Policy and related hardening headers.

To report a vulnerability, see the [Security policy](SECURITY.md).

## File scanning and service desk permissions

Compose starts ClamAV with persistent signature storage. Allow extra memory for database reloads and verify updates with `docker compose logs clamav`. Standalone Node deployments need a running ClamD at `CLAMAV_HOST` and `CLAMAV_PORT` (default `127.0.0.1:3310`). Keep the [ClamD socket](https://docs.clamav.net/manual/Usage/ClamdProtocol.html) on a trusted private network.

PDF, PNG, JPEG and WebP document uploads (8 MiB maximum) and raster logos require a clean scan before storage. SVG logos are no longer accepted. During startup, overload or a 15-second scan timeout, uploads return 503. Inbound mail keeps the reply and skips unscanned attachments. Existing files are not rescanned. [Scanning is one layer of protection](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

Owners can independently toggle `ticket:report`, `ticket:configure` and `ticket:workload` in the Helpdesk system group. Ungrouped Helpdesk users inherit those switches. Explicit groups use their own matrix. Review existing grants after upgrade. Enabling `ticket:manage` no longer grants those actions and existing explicit grants remain in place. Grant workload to custom groups that need the team panel.
