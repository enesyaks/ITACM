<div align="center">

![ITACM · IT Asset Control Pro](docs/media/itacm.svg)

# ITACM · IT asset management and service desk

ITACM is an open-source web application for teams that manage equipment, software licenses and support requests on their own infrastructure. Open a device record to see who has it, what went wrong and when it may need replacing.

[![v1.23.1](https://img.shields.io/badge/release-v1.23.1-5146D9?style=flat-square)](https://github.com/enesyaks/ITACM/releases/tag/v1.23.1)
[![MIT](https://img.shields.io/badge/license-MIT-147C73?style=flat-square)](LICENSE)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-1267AD?style=flat-square)](docker-compose.yml)
[![12 languages](https://img.shields.io/badge/languages-12-26375D?style=flat-square)](public/js/i18n.js)

[**Türkçe**](README.tr.md) &nbsp; • &nbsp; [Features](#features) &nbsp; • &nbsp; [Visual guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en) &nbsp; • &nbsp; [Releases](https://github.com/enesyaks/ITACM/releases) &nbsp; • &nbsp; [Website](https://itacm.site/)

[![ITACM product tour with demo data](docs/media/tour-en.webp)](https://enesyaks.github.io/ITACM/media/itacm-en.mp4)

</div>

## From a new hire’s first day to equipment return

HR requests a laptop and a monitor for a new employee. IT reserves both, scans their barcodes with a phone and sends a digital handover request. Only the laptop arrives. The employee confirms it in the portal and disputes the missing monitor. IT follows up on the linked support ticket.

If the laptop later needs repair, IT can link a temporary replacement to the repair record. The employee can check the return date and request more time. When the employee leaves, HR and IT can review outstanding equipment and transfer reporting responsibilities.

## Features

| Area | What your team can do |
| --- | --- |
| **Inventory and handovers** | Track hardware, mobile lines, software licenses and consumables. Count stock by barcode, print company-specific receipts or collect digital confirmations. |
| **Employee portal** | Employees can see their assigned equipment, report missing or damaged items and follow their support requests. |
| **Service desk** | Link requests from email or the portal to devices. Route tickets to queues, request approvals and track service targets. |
| **HR and organization** | Manage companies, departments and reporting lines. Coordinate onboarding, departures and transfers of responsibility. |
| **Purchasing and budgets** | Compare quotes, record partial deliveries and track contracts. Share read-only department summaries with selected managers in the optional refresh budget module. |
| **Security and operations** | Review role-based permissions, active sessions and MFA status. Monitor system health, storage and backups. |

**Integrations** · Sync users with AD/LDAP or Microsoft Entra ID, review Microsoft 365 license usage and connect email through SMTP and IMAP. Store backups in S3 or MinIO.

**On mobile** · Scan a barcode in the browser to look up a device or add it to a handover basket. The interface supports 12 languages and dark mode.

## Inside ITACM

| **Request a loan extension** | **IT review** |
| --- | --- |
| ![Request a loan extension](docs/screenshots/en/loan-request.png) | ![IT review](docs/screenshots/en/loan-review.png) |
| **Replacement forecast** | **Budget vs actual** |
| ![Replacement forecast](docs/screenshots/en/renewal-plan.png) | ![Budget vs actual](docs/screenshots/en/budget-summary.png) |

Employees with a temporary device can request an extension in **My Assets**. IT reviews requests under **Hardware → Lifecycle → Loans**.

**Refresh budget** is optional. Once the Owner enables it in company settings, IT administrators can share department summaries from **Plan vs actual**.

[Set a budget and share it with a manager](docs/screenshots/en/budget-access.png) · [Mobile view](docs/screenshots/en/loan-extension.png) · [Reservations](docs/screenshots/en/reservations.png) · [Data disposal](docs/screenshots/en/disposal.png)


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

</details>

## Getting started

ITACM runs a Node.js application and PostgreSQL database with Docker Compose. Employees and IT staff access it through a web browser.

- [Visual installation guide](https://enesyaks.github.io/ITACM/install-guide.html?lang=en) · Install ITACM and create your first workspace
- [Operations guide](docs/operations.en.md) · Deployment, upgrades, migration and API access
- [Storage and backups](docs/operations.en.md#storage-and-backups) · Plan backups and recovery
- [Microsoft Entra ID guide in Turkish](docs/ENTRA.tr.md) · Sign-in and directory synchronization

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [MIT license](LICENSE)
