-- ITACM — IT Asset Control Pro: PostgreSQL schema (idempotent).
-- Applied automatically on server startup (see migrate.js).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('Admin', 'Helpdesk', 'Viewer')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS employees (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name          TEXT NOT NULL,
  email              TEXT NOT NULL UNIQUE,
  department         TEXT,
  title              TEXT,
  status             TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
  active_asset_count INTEGER NOT NULL DEFAULT 0,
  start_date         DATE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS start_date DATE;

CREATE TABLE IF NOT EXISTS assets (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_tag             TEXT NOT NULL UNIQUE,
  serial_number         TEXT,
  brand                 TEXT NOT NULL,
  model                 TEXT NOT NULL,
  category              TEXT NOT NULL,
  mac_ethernet          TEXT,
  mac_wifi              TEXT,
  imei                  TEXT,
  imei2                 TEXT,
  specs                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                TEXT NOT NULL DEFAULT 'In Stock'
                        CHECK (status IN ('In Stock', 'Assigned', 'In Repair', 'Scrap', 'Sold', 'Reserved')),
  current_employee_id   UUID REFERENCES employees(id),
  current_employee_name TEXT,
  warranty_end_date     TIMESTAMPTZ,
  qr_code_string        TEXT NOT NULL,
  notes                 TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assets_status   ON assets (status, asset_tag);
CREATE INDEX IF NOT EXISTS idx_assets_category ON assets (category);
-- Serial uniqueness: see migrations/034_asset_serial_unique.sql
-- Primary IMEI (phones/tablets): see migrations/047_asset_imei.sql
ALTER TABLE assets ADD COLUMN IF NOT EXISTS imei TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS imei2 TEXT;

CREATE TABLE IF NOT EXISTS licenses (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  software_name   TEXT NOT NULL,
  vendor          TEXT,
  license_key     TEXT NOT NULL,
  total_seats     INTEGER NOT NULL CHECK (total_seats >= 1),
  used_seats      INTEGER NOT NULL DEFAULT 0 CHECK (used_seats >= 0),
  expiration_date TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (used_seats <= total_seats)
);
CREATE INDEX IF NOT EXISTS idx_licenses_expiration ON licenses (expiration_date);

-- License renew / cancel lifecycle (also in 016_license_status.sql)
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE licenses DROP CONSTRAINT IF EXISTS licenses_status_check;
ALTER TABLE licenses ADD CONSTRAINT licenses_status_check CHECK (status IN ('active', 'cancelled'));
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS cancelled_by TEXT;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS cancelled_note TEXT;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS renewed_at TIMESTAMPTZ;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS renewed_by TEXT;
CREATE INDEX IF NOT EXISTS idx_licenses_status_exp ON licenses (status, expiration_date);

CREATE TABLE IF NOT EXISTS consumables (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_name                 TEXT NOT NULL,
  total_stock               INTEGER NOT NULL DEFAULT 0 CHECK (total_stock >= 0),
  minimum_stock_alert_level INTEGER NOT NULL DEFAULT 0,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS handovers (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id      UUID NOT NULL REFERENCES employees(id),
  employee_name    TEXT NOT NULL,
  it_user_id       TEXT NOT NULL,
  transaction_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  document_type    TEXT NOT NULL DEFAULT 'single' CHECK (document_type IN ('single', 'separate')),
  items            JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_handovers_employee ON handovers (employee_id, transaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_handovers_date     ON handovers (transaction_date DESC);

CREATE TABLE IF NOT EXISTS maintenance_logs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id          UUID NOT NULL REFERENCES assets(id),
  asset_tag         TEXT NOT NULL,
  service_company   TEXT NOT NULL,
  issue_description TEXT NOT NULL,
  cost              NUMERIC(12, 2) NOT NULL DEFAULT 0,
  sent_date         TIMESTAMPTZ NOT NULL DEFAULT now(),
  return_date       TIMESTAMPTZ,
  previous_status   TEXT,
  previous_employee JSONB,
  resolution_note   TEXT
);
CREATE INDEX IF NOT EXISTS idx_maintenance_asset ON maintenance_logs (asset_id, sent_date DESC);
CREATE INDEX IF NOT EXISTS idx_maintenance_open  ON maintenance_logs (sent_date DESC) WHERE return_date IS NULL;

CREATE TABLE IF NOT EXISTS asset_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id    UUID NOT NULL REFERENCES assets(id),
  asset_tag   TEXT NOT NULL,
  employee_id UUID,
  action_type TEXT NOT NULL CHECK (action_type IN ('assigned', 'returned', 'sent_to_repair')),
  notes       TEXT NOT NULL DEFAULT '',
  changed_by  TEXT NOT NULL,
  "timestamp" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_history_asset ON asset_history (asset_id, "timestamp" DESC);

-- Denormalized names so the audit trail is readable without joins
ALTER TABLE asset_history ADD COLUMN IF NOT EXISTS employee_name   TEXT;
ALTER TABLE asset_history ADD COLUMN IF NOT EXISTS changed_by_name TEXT;

-- Login auditing
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS login_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,
  ip          TEXT,
  user_agent  TEXT,
  "timestamp" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_logs_user ON login_logs (user_id, "timestamp" DESC);

-- Software (license) assignment to employees — "yazılım zimmeti"
CREATE TABLE IF NOT EXISTS license_assignments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id       UUID NOT NULL REFERENCES licenses(id),
  software_name    TEXT NOT NULL,
  employee_id      UUID NOT NULL REFERENCES employees(id),
  employee_name    TEXT NOT NULL,
  assigned_by      TEXT NOT NULL,
  assigned_by_name TEXT,
  assigned_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at       TIMESTAMPTZ,
  revoked_by       TEXT
);
CREATE INDEX IF NOT EXISTS idx_lic_assign_emp ON license_assignments (employee_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_lic_assign_lic ON license_assignments (license_id, assigned_at DESC);

CREATE INDEX IF NOT EXISTS idx_history_employee ON asset_history (employee_id, "timestamp" DESC);

-- Company branding & onboarding (single-row settings table)
CREATE TABLE IF NOT EXISTS app_settings (
  id           INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name TEXT NOT NULL DEFAULT 'IT Asset Control Pro',
  company_logo TEXT,
  onboarded    BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO app_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Editable handover-form terms text (NULL → application default)
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS handover_terms TEXT;

-- Purchase date replaces warranty in the UI (column kept for compatibility)
ALTER TABLE assets ADD COLUMN IF NOT EXISTS purchase_date TIMESTAMPTZ;
UPDATE assets SET purchase_date = created_at WHERE purchase_date IS NULL;

-- Product catalog: brand/model lists that feed the asset form dropdowns
CREATE TABLE IF NOT EXISTS catalog_models (
  id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL,
  brand    TEXT NOT NULL,
  model    TEXT NOT NULL,
  UNIQUE (category, brand, model)
);

-- Repair progress notes: free-form updates while a device is in service
ALTER TABLE maintenance_logs ADD COLUMN IF NOT EXISTS progress_notes JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE asset_history DROP CONSTRAINT IF EXISTS asset_history_action_type_check;
ALTER TABLE asset_history ADD CONSTRAINT asset_history_action_type_check
  CHECK (action_type IN (
    'assigned',
    'returned',
    'sent_to_repair',
    'repair_update',
    'created',
    'updated',
    'placed',
    'responsible_changed',
    'status_changed',
    'sold'
  ));

-- Asset lifecycle statuses (existing DBs may still have an older CHECK)
ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_status_check;
ALTER TABLE assets ADD CONSTRAINT assets_status_check
  CHECK (status IN ('In Stock', 'Assigned', 'In Repair', 'Scrap', 'Sold', 'Reserved'));

-- Category lifecycle durations (months); NULL -> application defaults
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS lifecycles JSONB;

-- Office locations list (array of strings stored as JSONB)
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS locations JSONB;

-- Physical location of each asset (denormalized string)
ALTER TABLE assets ADD COLUMN IF NOT EXISTS location TEXT;

-- Optional per-asset lifecycle override in months (NULL -> use the model /
-- category default). EOL months resolve in this order:
--   asset.lifecycle_months -> catalog_models.lifecycle_months -> app_settings.lifecycles[category] -> app default
ALTER TABLE assets ADD COLUMN IF NOT EXISTS lifecycle_months INTEGER;

-- Purchase cost + optional salvage (residual) value for straight-line depreciation.
-- cost 0 -> no book value is shown; salvage NULL/0 -> depreciates down to zero.
ALTER TABLE assets ADD COLUMN IF NOT EXISTS cost NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS salvage_value NUMERIC(12, 2);

-- Optional per-model lifecycle (months) on the catalog, so e.g. Apple MacBooks
-- run a 5-year lifecycle while other laptops keep the Laptop category default.
-- NULL -> fall through to the category default.
ALTER TABLE catalog_models ADD COLUMN IF NOT EXISTS lifecycle_months INTEGER;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS default_location TEXT;

-- Hardware spec dropdown lists (cpu/ram/storage); NULL -> defaults
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS spec_options JSONB;

-- Owner role (highest privilege) + Portal role (self-service employee login,
-- can only see their own zimmet): relax the users.role CHECK constraint.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('Owner', 'Admin', 'Helpdesk', 'Viewer', 'Portal', 'HR'));

-- Document storage provider config (Owner-managed): local | sharepoint | gdrive
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS document_storage JSONB;

-- Customizable Zimmet Tutanağı (handover form) template (Owner-managed).
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS handover_template JSONB;
-- Multiple named templates (array). When set, takes precedence; handover_template
-- stays mirrored as the default for backward compatibility.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS handover_templates JSONB;

-- Which template was used when the handover was created (reprint/PDF).
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS template_id TEXT;

-- Per-employee handover document archive (generated PDFs + uploaded signed scans).
-- Bytes live on the filesystem (storage_path); content is legacy BYTEA fallback.
CREATE TABLE IF NOT EXISTS handover_documents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  handover_id      UUID REFERENCES handovers(id) ON DELETE SET NULL,
  employee_id      UUID NOT NULL,
  employee_name    TEXT,
  kind             TEXT NOT NULL CHECK (kind IN ('generated', 'scan')),
  filename         TEXT NOT NULL,
  mime             TEXT NOT NULL,
  byte_size        INTEGER NOT NULL,
  content          BYTEA,
  storage_path     TEXT,
  uploaded_by      TEXT,
  uploaded_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_docs_employee ON handover_documents (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_docs_handover ON handover_documents (handover_id);

-- Repair paperwork (service invoices, reports, photos) attached to a maintenance
-- log. Kept per asset so it stays accessible from the device after the repair is
-- closed. Bytes on filesystem (storage_path); content is legacy BYTEA fallback.
CREATE TABLE IF NOT EXISTS maintenance_documents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  maintenance_id   UUID REFERENCES maintenance_logs(id) ON DELETE CASCADE,
  asset_id         UUID NOT NULL,
  asset_tag        TEXT,
  filename         TEXT NOT NULL,
  mime             TEXT NOT NULL,
  byte_size        INTEGER NOT NULL,
  content          BYTEA,
  storage_path     TEXT,
  uploaded_by      TEXT,
  uploaded_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_maint_docs_asset ON maintenance_documents (asset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_maint_docs_log ON maintenance_documents (maintenance_id);

-- Who executed a handover, denormalised: reprints must show the ORIGINAL
-- assigner, not whoever happens to be logged in.
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS it_user_name TEXT;

-- IT users can be disabled (kept for audit) or deleted by an Owner.
ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Active';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check CHECK (status IN ('Active', 'Disabled'));

-- MFA (TOTP) + JWT logout denylist — also 018_auth_mfa_revoke.sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_backup_hashes TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_pending_secret TEXT;
-- Forced password change after portal temp-password email — also 030_must_change_password.sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
-- Per-account brute-force lockout — also 052_login_lockout.sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until       TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_failed_at     TIMESTAMPTZ;
-- Single-provider SSO (OIDC) link — also 053_sso_identity.sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_iss TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS oidc_sub TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc
  ON users (oidc_iss, oidc_sub) WHERE oidc_sub IS NOT NULL;

CREATE TABLE IF NOT EXISTS jwt_denylist (
  jti         TEXT PRIMARY KEY,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jwt_denylist_exp ON jwt_denylist (expires_at);

-- Admin actions on IT accounts (disable/enable/delete) — permanent audit trail
-- that survives the account itself (no FK on purpose).
CREATE TABLE IF NOT EXISTS user_admin_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_email TEXT NOT NULL,
  target_name  TEXT,
  action       TEXT NOT NULL CHECK (action IN (
    'disabled', 'enabled', 'deleted', 'role_changed',
    'ownership_granted', 'ownership_transferred',
    'portal_access_granted', 'portal_access_reset',
    'portal_access_revoked'
  )),
  detail       TEXT,
  by_name      TEXT NOT NULL,
  "timestamp"  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_user_admin_logs ON user_admin_logs (target_email, "timestamp" DESC);

-- Portal self-service audit actions: relax the action CHECK on existing DBs
-- (must mirror the list in CREATE TABLE above).
ALTER TABLE user_admin_logs DROP CONSTRAINT IF EXISTS user_admin_logs_action_check;
ALTER TABLE user_admin_logs ADD CONSTRAINT user_admin_logs_action_check
  CHECK (action IN (
    'disabled', 'enabled', 'deleted', 'role_changed',
    'ownership_granted', 'ownership_transferred',
    'portal_access_granted', 'portal_access_reset',
    'portal_access_revoked'
  ));

-- Unified system audit log (API mutations + readable timeline)
CREATE TABLE IF NOT EXISTS system_audit_log (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action       TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'system',
  summary      TEXT NOT NULL DEFAULT '',
  actor_id     UUID,
  actor_email  TEXT,
  actor_name   TEXT,
  entity_type  TEXT,
  entity_id    TEXT,
  entity_label TEXT,
  meta         JSONB,
  ip           TEXT,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_system_audit_created ON system_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_audit_source ON system_audit_log (source, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_audit_actor ON system_audit_log (actor_email, created_at DESC);

-- Company departments list (managed in Product Catalog, feeds the employee form)
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS departments JSONB;

-- Physical stock counts: a session collects scans (barcode/QR/manual) from any
-- signed-in device; closing it compares scans against the live inventory.
CREATE TABLE IF NOT EXISTS stock_counts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  location        TEXT,
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at       TIMESTAMPTZ,
  summary         JSONB
);
CREATE TABLE IF NOT EXISTS stock_count_scans (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id        UUID NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  raw             TEXT NOT NULL,
  asset_id        UUID,
  asset_tag       TEXT,
  matched         BOOLEAN NOT NULL DEFAULT FALSE,
  scanned_by_name TEXT,
  scanned_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (count_id, raw)
);
CREATE INDEX IF NOT EXISTS idx_scans_count ON stock_count_scans (count_id, scanned_at DESC);

-- Mobile line (SIM / phone number) inventory — assignable to employees like
-- other zimmet types.
CREATE TABLE IF NOT EXISTS mobile_lines (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_number          TEXT NOT NULL UNIQUE,
  operator              TEXT,
  plan                  TEXT,
  sim_serial            TEXT,
  commitment_end        DATE,
  commitment_notified   DATE,
  puk_cipher            TEXT,
  monthly_cost          NUMERIC(10, 2),
  status                TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Suspended', 'Cancelled')),
  current_employee_id   UUID REFERENCES employees(id),
  current_employee_name TEXT,
  reserved_for_employee_id UUID REFERENCES employees(id),
  notes                 TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lines_employee ON mobile_lines (current_employee_id);
ALTER TABLE mobile_lines ADD COLUMN IF NOT EXISTS reserved_for_employee_id UUID REFERENCES employees(id);
CREATE INDEX IF NOT EXISTS idx_lines_reserved
  ON mobile_lines (reserved_for_employee_id) WHERE reserved_for_employee_id IS NOT NULL;

-- Mobile line assign / take-back audit (feeds employee history timeline)
CREATE TABLE IF NOT EXISTS mobile_line_history (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id         UUID NOT NULL REFERENCES mobile_lines(id) ON DELETE CASCADE,
  phone_number    TEXT NOT NULL,
  employee_id     UUID,
  employee_name   TEXT,
  action_type     TEXT NOT NULL CHECK (action_type IN ('line_assigned', 'line_unassigned')),
  notes           TEXT NOT NULL DEFAULT '',
  changed_by      TEXT,
  changed_by_name TEXT,
  "timestamp"     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_line_history_employee ON mobile_line_history (employee_id, "timestamp" DESC);
CREATE INDEX IF NOT EXISTS idx_line_history_line ON mobile_line_history (line_id, "timestamp" DESC);

-- UI language default for the instance (per-browser override in localStorage)
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS language TEXT;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS company_address TEXT;
-- Default currency for costs (ISO 4217). Contracts can override per agreement.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS currency TEXT;
-- Leading text for auto asset tags: PREFIX-#### (e.g. IT-1001). Network/Server stay manual.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS asset_tag_prefix TEXT;

-- Link network/server appliances to a software license pool (optional)
ALTER TABLE assets ADD COLUMN IF NOT EXISTS license_id UUID REFERENCES licenses(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_assets_license ON assets (license_id) WHERE license_id IS NOT NULL;

-- Site owner for Network/Server (not personal zimmet)
ALTER TABLE assets ADD COLUMN IF NOT EXISTS responsible_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS responsible_employee_name TEXT;
CREATE INDEX IF NOT EXISTS idx_assets_responsible ON assets (responsible_employee_id)
  WHERE responsible_employee_id IS NOT NULL;

-- Network/Server enrichment
ALTER TABLE assets ADD COLUMN IF NOT EXISTS infra_role TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS rack TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS rack_unit TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS firmware_version TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS firmware_updated_at TIMESTAMPTZ;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS mgmt_ip TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS parent_asset_id UUID REFERENCES assets(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_assets_infra_role ON assets (infra_role) WHERE infra_role IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assets_parent ON assets (parent_asset_id) WHERE parent_asset_id IS NOT NULL;

-- Many parents per Network/Server device (HA / dual-uplink topologies)
CREATE TABLE IF NOT EXISTS asset_parent_links (
  child_asset_id  UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  parent_asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (child_asset_id, parent_asset_id),
  CHECK (child_asset_id <> parent_asset_id)
);
CREATE INDEX IF NOT EXISTS idx_asset_parent_links_parent ON asset_parent_links (parent_asset_id);
CREATE INDEX IF NOT EXISTS idx_asset_parent_links_child ON asset_parent_links (child_asset_id);
INSERT INTO asset_parent_links (child_asset_id, parent_asset_id)
SELECT id, parent_asset_id FROM assets
 WHERE parent_asset_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- Many licenses per Network/Server appliance
CREATE TABLE IF NOT EXISTS asset_licenses (
  asset_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  license_id UUID NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  PRIMARY KEY (asset_id, license_id)
);
CREATE INDEX IF NOT EXISTS idx_asset_licenses_license ON asset_licenses (license_id);

ALTER TABLE assets ADD COLUMN IF NOT EXISTS rack_u_start INTEGER
  CHECK (rack_u_start IS NULL OR (rack_u_start >= 1 AND rack_u_start <= 60));
ALTER TABLE assets ADD COLUMN IF NOT EXISTS rack_u_size INTEGER
  CHECK (rack_u_size IS NULL OR (rack_u_size >= 1 AND rack_u_size <= 20));

-- Barcode/asset-label design: sizes (mm) + which fields to print
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS label_config JSONB;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS setup_token TEXT;

-- One-time hygiene for filenames stored BEFORE the upload guard sanitised them:
-- strip quotes and control characters so they can never disturb the
-- Content-Disposition header. New uploads are sanitised at the route.
UPDATE handover_documents SET filename = regexp_replace(filename, '["[:cntrl:]]', '', 'g')
 WHERE filename ~ '["[:cntrl:]]';
UPDATE maintenance_documents SET filename = regexp_replace(filename, '["[:cntrl:]]', '', 'g')
 WHERE filename ~ '["[:cntrl:]]';

-- IT providers (ISP / MSP / vendors) and commercial contracts
CREATE TABLE IF NOT EXISTS providers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  TEXT NOT NULL,
  category              TEXT NOT NULL DEFAULT 'Other',
  status                TEXT NOT NULL DEFAULT 'Active'
                        CHECK (status IN ('Active', 'Inactive')),
  website               TEXT,
  phone                 TEXT,
  email                 TEXT,
  support_email         TEXT,
  support_phone         TEXT,
  support_portal        TEXT,
  account_number        TEXT,
  tax_id                TEXT,
  contact_name          TEXT,
  contact_role          TEXT,
  contact_email         TEXT,
  contact_phone         TEXT,
  notes                 TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_providers_status ON providers (status, name);
CREATE INDEX IF NOT EXISTS idx_providers_category ON providers (category, name);

CREATE TABLE IF NOT EXISTS provider_contacts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id   UUID NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  role          TEXT,
  email         TEXT,
  phone         TEXT,
  is_primary    BOOLEAN NOT NULL DEFAULT false,
  sort_order    INT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_provider_contacts_provider
  ON provider_contacts (provider_id, sort_order, name);

CREATE TABLE IF NOT EXISTS contracts (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id           UUID NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  title                 TEXT NOT NULL,
  contract_number       TEXT,
  category              TEXT NOT NULL DEFAULT 'Other',
  status                TEXT NOT NULL DEFAULT 'Active'
                        CHECK (status IN ('Draft', 'Active', 'Expired', 'Cancelled', 'Renewed')),
  start_date            DATE,
  end_date              DATE,
  renewal_date          DATE,
  notice_days           INTEGER CHECK (notice_days IS NULL OR notice_days >= 0),
  auto_renew            BOOLEAN NOT NULL DEFAULT false,
  cost_amount           NUMERIC(14, 2),
  cost_currency         TEXT NOT NULL DEFAULT 'TRY',
  billing_cycle         TEXT NOT NULL DEFAULT 'Annual'
                        CHECK (billing_cycle IN ('Monthly', 'Quarterly', 'Annual', 'One-time', 'Other')),
  owner_employee_id     UUID REFERENCES employees(id) ON DELETE SET NULL,
  owner_employee_name   TEXT,
  visibility            TEXT NOT NULL DEFAULT 'Public'
                        CHECK (visibility IN ('Public', 'Confidential')),
  notes                 TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contracts_provider ON contracts (provider_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts (status, end_date);
CREATE INDEX IF NOT EXISTS idx_contracts_end ON contracts (end_date);
CREATE INDEX IF NOT EXISTS idx_contracts_visibility ON contracts (visibility);

CREATE TABLE IF NOT EXISTS provider_documents (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id        UUID NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  provider_name      TEXT,
  filename           TEXT NOT NULL,
  mime               TEXT NOT NULL,
  byte_size          INTEGER NOT NULL CHECK (byte_size >= 0),
  content            BYTEA,
  storage_path       TEXT,
  uploaded_by        TEXT,
  uploaded_by_name   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_provider_docs_provider
  ON provider_documents (provider_id, created_at DESC);

CREATE TABLE IF NOT EXISTS contract_documents (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id        UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  provider_id        UUID NOT NULL,
  contract_title     TEXT,
  provider_name      TEXT,
  filename           TEXT NOT NULL,
  mime               TEXT NOT NULL,
  byte_size          INTEGER NOT NULL CHECK (byte_size >= 0),
  content            BYTEA,
  storage_path       TEXT,
  uploaded_by        TEXT,
  uploaded_by_name   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contract_docs_contract
  ON contract_documents (contract_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contract_docs_provider
  ON contract_documents (provider_id, created_at DESC);

ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS provider_categories JSONB;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS contract_categories JSONB;

-- License ↔ provider / contract purchase link + proofs (also migration 017)
ALTER TABLE licenses
  ADD COLUMN IF NOT EXISTS provider_id UUID REFERENCES providers(id) ON DELETE SET NULL;
ALTER TABLE licenses
  ADD COLUMN IF NOT EXISTS contract_id UUID REFERENCES contracts(id) ON DELETE SET NULL;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS purchase_type TEXT;
ALTER TABLE licenses DROP CONSTRAINT IF EXISTS licenses_purchase_type_check;
ALTER TABLE licenses
  ADD CONSTRAINT licenses_purchase_type_check
  CHECK (purchase_type IS NULL OR purchase_type IN ('contract', 'invoice'));
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS invoice_number TEXT;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS purchase_date DATE;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS purchase_amount NUMERIC(14, 2);
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS purchase_currency TEXT;
CREATE INDEX IF NOT EXISTS idx_licenses_provider ON licenses (provider_id)
  WHERE provider_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_licenses_contract ON licenses (contract_id)
  WHERE contract_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS license_documents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id       UUID NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  provider_id      UUID REFERENCES providers(id) ON DELETE SET NULL,
  kind             TEXT NOT NULL DEFAULT 'invoice'
                   CHECK (kind IN ('invoice', 'contract', 'other')),
  filename         TEXT NOT NULL,
  mime             TEXT,
  byte_size        INTEGER NOT NULL DEFAULT 0,
  content          BYTEA,
  storage_path     TEXT,
  uploaded_by      TEXT,
  uploaded_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_license_documents_license
  ON license_documents (license_id, created_at DESC);

-- Employee onboarding (scheduled zimmet with Reserved stock)
CREATE TABLE IF NOT EXISTS employee_onboardings (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id      UUID NOT NULL REFERENCES employees(id),
  start_date       DATE NOT NULL,
  status           TEXT NOT NULL DEFAULT 'scheduled'
                   CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  notes            TEXT NOT NULL DEFAULT '',
  created_by       TEXT,
  created_by_name  TEXT,
  completed_at     TIMESTAMPTZ,
  handover_id      UUID REFERENCES handovers(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_onboardings_one_scheduled
  ON employee_onboardings (employee_id) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_onboardings_due
  ON employee_onboardings (start_date) WHERE status = 'scheduled';

CREATE TABLE IF NOT EXISTS onboarding_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_id   UUID NOT NULL REFERENCES employee_onboardings(id) ON DELETE CASCADE,
  asset_id        UUID REFERENCES assets(id),
  line_id         UUID REFERENCES mobile_lines(id),
  condition_note  TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (asset_id IS NOT NULL AND line_id IS NULL)
    OR (asset_id IS NULL AND line_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_onboarding_items_asset
  ON onboarding_items (asset_id) WHERE asset_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_onboarding_items_line
  ON onboarding_items (line_id) WHERE line_id IS NOT NULL;

-- Product extensions (also migration 019_product_extensions.sql)
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS smtp_json JSONB NOT NULL DEFAULT '{}'::jsonb;
-- UI-managed SSO (OIDC) config; client secret stored encrypted — also 054_sso_settings.sql
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sso_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS notify_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS webhooks_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS custom_field_defs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity        TEXT NOT NULL CHECK (entity IN ('asset', 'employee', 'contract')),
  field_key     TEXT NOT NULL,
  label         TEXT NOT NULL,
  field_type    TEXT NOT NULL DEFAULT 'text'
                  CHECK (field_type IN ('text', 'number', 'date', 'select')),
  options_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  required      BOOLEAN NOT NULL DEFAULT false,
  sort_order    INT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (entity, field_key)
);
CREATE INDEX IF NOT EXISTS idx_custom_field_defs_entity ON custom_field_defs (entity, sort_order);

CREATE TABLE IF NOT EXISTS custom_field_values (
  entity        TEXT NOT NULL CHECK (entity IN ('asset', 'employee', 'contract')),
  entity_id     UUID NOT NULL,
  field_key     TEXT NOT NULL,
  value_text    TEXT,
  PRIMARY KEY (entity, entity_id, field_key)
);
CREATE INDEX IF NOT EXISTS idx_custom_field_values_entity ON custom_field_values (entity, entity_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  key_prefix    TEXT NOT NULL,
  key_hash      TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'Helpdesk'
                  CHECK (role IN ('Owner', 'Admin', 'Helpdesk', 'Viewer')),
  scopes        TEXT[] NOT NULL DEFAULT ARRAY['*']::text[],
  created_by    TEXT,
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON api_keys (key_prefix) WHERE revoked_at IS NULL;

ALTER TABLE handovers ADD COLUMN IF NOT EXISTS ack_token TEXT;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS ack_at TIMESTAMPTZ;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS ack_name TEXT;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS ack_ip TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_handovers_ack_token
  ON handovers (ack_token) WHERE ack_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS software_installs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hostname        TEXT,
  asset_tag       TEXT,
  asset_id        UUID REFERENCES assets(id) ON DELETE SET NULL,
  software_name   TEXT NOT NULL,
  version         TEXT,
  source          TEXT NOT NULL DEFAULT 'sync',
  dedupe_key      TEXT NOT NULL,
  seen_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_software_installs_dedupe ON software_installs (dedupe_key);
CREATE INDEX IF NOT EXISTS idx_software_installs_name ON software_installs (lower(software_name));
CREATE INDEX IF NOT EXISTS idx_software_installs_asset ON software_installs (asset_id);

-- Organization chart: departments (with a manager), teams (with a lead) and the
-- employee hierarchy columns. See migration 036 for the promotion/seed details.
CREATE TABLE IF NOT EXISTS departments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                TEXT NOT NULL UNIQUE,
  manager_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS teams (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             TEXT NOT NULL,
  department_id    UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  lead_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (department_id, name)
);
CREATE INDEX IF NOT EXISTS idx_teams_dept ON teams (department_id);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS team_id UUID REFERENCES teams(id) ON DELETE SET NULL;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS manager_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS approval_delegate_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS approval_delegate_until DATE;
CREATE INDEX IF NOT EXISTS idx_emp_team ON employees (team_id) WHERE team_id IS NOT NULL;

-- Generic approval workflow. Ships passive — gated by app_settings.approvals.enabled.
CREATE TABLE IF NOT EXISTS approval_requests (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type                  TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  requester_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
  requester_name        TEXT,
  approver_employee_id  UUID REFERENCES employees(id) ON DELETE SET NULL,
  approver_name         TEXT,
  levels                JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_level         INTEGER NOT NULL DEFAULT 0,
  payload               JSONB NOT NULL DEFAULT '{}'::jsonb,
  resource_ref          TEXT,
  summary               TEXT,
  decided_by            TEXT,
  decided_at            TIMESTAMPTZ,
  decision_note         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_approvals_approver_status ON approval_requests (approver_employee_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_requester ON approval_requests (requester_employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approval_requests (status, created_at DESC);
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS approvals JSONB;

-- Owner-toggleable opt-in upstream update check (see src/utils/updateCheck.js).
-- NULL = inherit the UPDATE_CHECK env default; TRUE/FALSE = explicit Owner choice.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS update_check BOOLEAN;


-- HR onboarding/offboarding requests (also migration 038_hr_role_and_requests.sql)
CREATE TABLE IF NOT EXISTS hr_requests (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type            TEXT NOT NULL CHECK (type IN ('onboard', 'offboard')),
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'acknowledged', 'cancelled')),
  employee_id     UUID REFERENCES employees(id) ON DELETE SET NULL,
  full_name       TEXT NOT NULL DEFAULT '',
  email           TEXT NOT NULL DEFAULT '',
  department      TEXT NOT NULL DEFAULT '',
  title           TEXT NOT NULL DEFAULT '',
  event_date      DATE NOT NULL,
  notes           TEXT NOT NULL DEFAULT '',
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  onboarding_id   UUID REFERENCES employee_onboardings(id) ON DELETE SET NULL,
  notified_at     TIMESTAMPTZ,
  notify_error    TEXT,
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at    TIMESTAMPTZ,
  cancelled_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  cancel_reason   TEXT NOT NULL DEFAULT '',
  -- Set when the scheduled onboarding completes and the kit is handed over
  -- (also migration 039_hr_request_fulfilled.sql).
  fulfilled_at    TIMESTAMPTZ,
  fulfilled_handover_id UUID REFERENCES handovers(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The new hire's manager, named by HR at filing time and copied onto the
-- employee when IT acknowledges (also migration 096_hr_request_manager.sql).
ALTER TABLE hr_requests
  ADD COLUMN IF NOT EXISTS manager_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL;
-- NOTE: no standalone index on fulfilled_at here. schema.sql runs BEFORE the
-- migrations, and on an existing database CREATE TABLE IF NOT EXISTS skips the
-- table entirely — so the column above does not exist yet at this point and an
-- index referencing it would abort startup. Migration 039 adds both.
-- Separate from hr_requests: the HR list, audit events and notices never
-- include the private address or bearer-token digest in their row mappings.
CREATE TABLE IF NOT EXISTS hr_onboard_contacts (
  request_id UUID PRIMARY KEY REFERENCES hr_requests(id) ON DELETE CASCADE,
  personal_email TEXT NOT NULL,
  new_employee_id UUID REFERENCES employees(id) ON DELETE CASCADE,
  invite_hash TEXT UNIQUE,
  expires_at TIMESTAMPTZ,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_hr_requests_status ON hr_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_requests_type ON hr_requests (type, status);
CREATE INDEX IF NOT EXISTS idx_hr_requests_created_by ON hr_requests (created_by, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_requests_pending_onboard_email
  ON hr_requests (lower(email)) WHERE type = 'onboard' AND status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_requests_pending_offboard_emp
  ON hr_requests (employee_id) WHERE type = 'offboard' AND status = 'pending' AND employee_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS hr_request_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  UUID NOT NULL REFERENCES hr_requests(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,
  qty         INT NOT NULL DEFAULT 1 CHECK (qty >= 1 AND qty <= 99),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hr_request_items_req ON hr_request_items (request_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_request_items_unique
  ON hr_request_items (request_id, category);

-- ITIL service desk (optional module) — also 055_ticketing.sql
CREATE TABLE IF NOT EXISTS tickets (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number                 TEXT NOT NULL UNIQUE,
  type                   TEXT NOT NULL DEFAULT 'incident'
                           CHECK (type IN ('incident', 'request')),
  subject                TEXT NOT NULL,
  description            TEXT,
  status                 TEXT NOT NULL DEFAULT 'new'
                           CHECK (status IN ('new', 'open', 'in_progress', 'pending', 'resolved', 'closed', 'cancelled')),
  priority               TEXT NOT NULL DEFAULT 'medium'
                           CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  category               TEXT,
  requester_employee_id  UUID REFERENCES employees(id) ON DELETE SET NULL,
  requester_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  assignee_user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  asset_id               UUID REFERENCES assets(id) ON DELETE SET NULL,
  created_by             UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_name        TEXT,
  first_response_at      TIMESTAMPTZ,
  resolved_at            TIMESTAMPTZ,
  closed_at              TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- 093: duplicate tickets link to one master, and the email intake records the
-- address a ticket arrived from (a sender matching nobody has no other identity).
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS linked_to_id UUID REFERENCES tickets(id) ON DELETE SET NULL;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS requester_email TEXT;

CREATE INDEX IF NOT EXISTS idx_tickets_status    ON tickets (status, assignee_user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_requester ON tickets (requester_employee_id);
CREATE INDEX IF NOT EXISTS idx_tickets_asset     ON tickets (asset_id);
CREATE INDEX IF NOT EXISTS idx_tickets_created   ON tickets (created_at DESC);
-- 095: the requester rates the resolution from the mail, via a per-ticket bearer
-- token (never returned by a read API).
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS csat_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_csat_token ON tickets (csat_token) WHERE csat_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_linked ON tickets (linked_to_id) WHERE linked_to_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_requester_email ON tickets (lower(requester_email)) WHERE requester_email IS NOT NULL;

CREATE TABLE IF NOT EXISTS ticket_comments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id      UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  author_name    TEXT,
  body           TEXT NOT NULL,
  internal       BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_comments ON ticket_comments (ticket_id, created_at);
-- Three visibility levels (080): public (default) → internal (staff + approvers,
-- hidden from requester) → staff_only (IT team only, approvers don't see it).
ALTER TABLE ticket_comments ADD COLUMN IF NOT EXISTS staff_only BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS ticket_activity (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  actor_name  TEXT,
  action      TEXT NOT NULL,
  detail      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_activity ON ticket_activity (ticket_id, created_at);

CREATE SEQUENCE IF NOT EXISTS ticket_incident_seq START 1001;
CREATE SEQUENCE IF NOT EXISTS ticket_request_seq  START 1001;

ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS ticketing_enabled BOOLEAN NOT NULL DEFAULT false;

-- Ticket SLA (056): per-priority response/resolution due timestamps + breach markers.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS response_due_at      TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolve_due_at       TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS response_breached_at TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolve_breached_at  TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_tickets_response_due ON tickets (response_due_at)
  WHERE response_breached_at IS NULL AND first_response_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_resolve_due ON tickets (resolve_due_at)
  WHERE resolve_breached_at IS NULL AND resolved_at IS NULL;

-- Configurable SLA targets (057): { priority: { responseMins, resolveMins } }.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sla_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Canned responses (058): array of { title, body }.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS ticket_canned_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS ticket_categories_json JSONB;

-- Editable ticket workflow (078): { transitions: { <from>: [<to>, ...] } }.
-- Empty/absent = fall back to the built-in default transition map in code.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS ticket_workflow_json JSONB;
-- Email-to-ticket inbound IMAP config (081): encrypted mailbox settings.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS imap_json JSONB;

-- Knowledge base (068).
CREATE TABLE IF NOT EXISTS kb_articles (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title        TEXT NOT NULL,
  body         TEXT,
  category     TEXT,
  published    BOOLEAN NOT NULL DEFAULT false,
  author_name  TEXT,
  views        INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kb_published ON kb_articles (published, updated_at DESC);
CREATE TABLE IF NOT EXISTS kb_documents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id       UUID NOT NULL REFERENCES kb_articles(id) ON DELETE CASCADE,
  filename         TEXT NOT NULL,
  mime             TEXT NOT NULL,
  byte_size        INTEGER NOT NULL,
  content          BYTEA,
  storage_path     TEXT,
  uploaded_by      TEXT,
  uploaded_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kb_documents ON kb_documents (article_id, created_at);

-- SLA clock-stop while 'pending' (059).
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS sla_paused_at TIMESTAMPTZ;

-- Ticket attachments (060).
CREATE TABLE IF NOT EXISTS ticket_documents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id        UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  filename         TEXT NOT NULL,
  mime             TEXT NOT NULL,
  byte_size        INTEGER NOT NULL,
  content          BYTEA,
  storage_path     TEXT,
  uploaded_by      TEXT,
  uploaded_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_documents ON ticket_documents (ticket_id, created_at);
ALTER TABLE ticket_documents ADD COLUMN IF NOT EXISTS internal BOOLEAN NOT NULL DEFAULT false;
-- Attachments raised as part of a worklog reply link back to that comment (079),
-- so they can render beneath it. NULL = a standalone ticket attachment.
ALTER TABLE ticket_documents ADD COLUMN IF NOT EXISTS comment_id UUID REFERENCES ticket_comments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_ticket_documents_comment ON ticket_documents (comment_id);
-- IT-team-only attachments (080): internal AND hidden from approvers too.
ALTER TABLE ticket_documents ADD COLUMN IF NOT EXISTS staff_only BOOLEAN NOT NULL DEFAULT false;

-- ITIL Problem Management (062).
CREATE TABLE IF NOT EXISTS problems (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number           TEXT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  description      TEXT,
  status           TEXT NOT NULL DEFAULT 'new'
                     CHECK (status IN ('new', 'investigating', 'known_error', 'resolved', 'closed')),
  priority         TEXT NOT NULL DEFAULT 'medium'
                     CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  root_cause       TEXT,
  workaround       TEXT,
  assignee_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_name  TEXT,
  resolved_at      TIMESTAMPTZ,
  closed_at        TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_problems_status ON problems (status, created_at DESC);
CREATE SEQUENCE IF NOT EXISTS problem_seq START 1001;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS problem_id UUID REFERENCES problems(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tickets_problem ON tickets (problem_id);

-- ITIL Change Enablement (063).
CREATE TABLE IF NOT EXISTS changes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number              TEXT NOT NULL UNIQUE,
  title               TEXT NOT NULL,
  description         TEXT,
  type                TEXT NOT NULL DEFAULT 'normal'
                        CHECK (type IN ('standard', 'normal', 'emergency')),
  status              TEXT NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected',
                                          'scheduled', 'implementing', 'completed', 'failed', 'closed', 'cancelled')),
  risk                TEXT NOT NULL DEFAULT 'medium' CHECK (risk IN ('low', 'medium', 'high')),
  implementation_plan TEXT,
  rollback_plan       TEXT,
  assignee_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  requested_by_name   TEXT,
  approver_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  approver_name       TEXT,
  approval_note       TEXT,
  approved_at         TIMESTAMPTZ,
  scheduled_start     TIMESTAMPTZ,
  scheduled_end       TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  closed_at           TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_changes_status ON changes (status, created_at DESC);
CREATE SEQUENCE IF NOT EXISTS change_seq START 1001;

-- Impact × Urgency prioritization (064).
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS impact  TEXT CHECK (impact  IN ('low', 'medium', 'high'));
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS urgency TEXT CHECK (urgency IN ('low', 'medium', 'high'));

-- ITIL closure: resolution categorization + note, and requester CSAT (065).
-- 094 added 'spam': junk mail is recorded and closed in the same act, and can
-- then be excluded from the averages the desk is judged by.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolution_code TEXT
  CHECK (resolution_code IN ('fixed', 'workaround', 'no_fault', 'duplicate',
                             'not_reproducible', 'user_education', 'spam'));
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS resolution_note TEXT;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS csat_rating  SMALLINT CHECK (csat_rating BETWEEN 1 AND 5);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS csat_comment TEXT;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS csat_at      TIMESTAMPTZ;

-- Service Request templates + approval chain (066).
CREATE TABLE IF NOT EXISTS request_templates (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  description     TEXT,
  category        TEXT,
  approval_levels JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled         BOOLEAN NOT NULL DEFAULT true,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  amount_threshold NUMERIC,   -- gate the fixed final approver (emp:) on request amount; NULL = always
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_request_templates_enabled ON request_templates (enabled, sort_order);
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS approval_request_id UUID REFERENCES approval_requests(id) ON DELETE SET NULL;

-- Parallel approvers within one step (067).
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS step_state JSONB;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS step_mode  TEXT CHECK (step_mode IN ('any', 'all'));
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS history    JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS last_reminded_at TIMESTAMPTZ;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ;

-- Persistent per-user in-app notifications (bell menu).
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications (user_id) WHERE read_at IS NULL;

-- Service-desk automation rules (082): "when a ticket is opened, if
-- <conditions> then <actions>". Evaluated in `position` order at creation
-- time only, so a rule never fires on its own edits.
CREATE TABLE IF NOT EXISTS ticket_rules (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  enabled         BOOLEAN NOT NULL DEFAULT true,
  position        INTEGER NOT NULL DEFAULT 0,
  match_all       BOOLEAN NOT NULL DEFAULT true,
  conditions      JSONB NOT NULL DEFAULT '[]'::jsonb,
  actions         JSONB NOT NULL DEFAULT '{}'::jsonb,
  stop_on_match   BOOLEAN NOT NULL DEFAULT false,
  match_count     INTEGER NOT NULL DEFAULT 0,
  last_matched_at TIMESTAMPTZ,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_rules_order ON ticket_rules (position, created_at);

-- Active Directory / LDAP integration (083). Config in app_settings.ldap_json
-- (bind password encrypted); directory identity on employees + users, keyed by
-- the immutable objectGUID/entryUUID rather than the DN, which moves with the OU.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS ldap_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE employees ADD COLUMN IF NOT EXISTS ldap_guid TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS ldap_dn   TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS ldap_synced_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_ldap_guid ON employees (ldap_guid) WHERE ldap_guid IS NOT NULL;

ALTER TABLE users ADD COLUMN IF NOT EXISTS ldap_guid TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ldap_dn   TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_ldap_guid ON users (ldap_guid) WHERE ldap_guid IS NOT NULL;

CREATE TABLE IF NOT EXISTS ldap_sync_runs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  trigger      TEXT NOT NULL DEFAULT 'manual',
  dry_run      BOOLEAN NOT NULL DEFAULT false,
  created      INTEGER NOT NULL DEFAULT 0,
  updated      INTEGER NOT NULL DEFAULT 0,
  deactivated  INTEGER NOT NULL DEFAULT 0,
  skipped      INTEGER NOT NULL DEFAULT 0,
  error        TEXT,
  actor_name   TEXT
);
CREATE INDEX IF NOT EXISTS idx_ldap_sync_runs_started ON ldap_sync_runs (started_at DESC);

-- Which directory a person was synced from (084) — deactivation is scoped to
-- one source so a run against a second directory cannot sweep the first's people.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS ldap_source TEXT;
ALTER TABLE users     ADD COLUMN IF NOT EXISTS ldap_source TEXT;
CREATE INDEX IF NOT EXISTS idx_employees_ldap_source ON employees (ldap_source) WHERE ldap_source IS NOT NULL;

-- Multi-company (holding) support — mirror of migrations/089_companies.sql.
-- One row per legal entity; `parent_id` puts a subsidiary under its group.
-- A NULL logo/address/terms means "inherit the group default from app_settings",
-- so a single-company install never has to touch this table.
CREATE TABLE IF NOT EXISTS companies (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id            UUID REFERENCES companies(id) ON DELETE SET NULL,
  name                 TEXT NOT NULL,
  legal_name           TEXT,
  code                 TEXT,
  logo                 TEXT,
  address              TEXT,
  tax_office           TEXT,
  tax_no               TEXT,
  email                TEXT,
  phone                TEXT,
  handover_terms       TEXT,
  handover_template_id TEXT,
  is_default           BOOLEAN NOT NULL DEFAULT FALSE,
  active               BOOLEAN NOT NULL DEFAULT TRUE,
  notes                TEXT NOT NULL DEFAULT '',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_name ON companies (lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_code ON companies (lower(code)) WHERE code IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_companies_parent ON companies (parent_id) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_one_default ON companies ((is_default)) WHERE is_default;

INSERT INTO companies (name, is_default)
SELECT COALESCE(NULLIF(btrim(s.company_name), ''), 'IT Asset Control Pro'), TRUE
  FROM app_settings s
 WHERE s.id = 1
   AND NOT EXISTS (SELECT 1 FROM companies);

ALTER TABLE employees     ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
-- Which entity an HR onboarding ticket was filed under, applied to the employee
-- when IT acknowledges (also migration 097_hr_request_company.sql). Stated here
-- rather than beside the hr_requests table above: schema.sql runs top to bottom
-- and `companies` is created on this line's side of the file.
ALTER TABLE hr_requests   ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE assets        ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE mobile_lines  ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE licenses      ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE contracts     ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE consumables   ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE stock_counts  ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE handovers     ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE handovers     ADD COLUMN IF NOT EXISTS company_snapshot JSONB;

CREATE INDEX IF NOT EXISTS idx_employees_company    ON employees (company_id)    WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assets_company       ON assets (company_id)       WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_lines_company        ON mobile_lines (company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_licenses_company     ON licenses (company_id)     WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contracts_company    ON contracts (company_id)    WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_consumables_company  ON consumables (company_id)  WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stock_counts_company ON stock_counts (company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_handovers_company    ON handovers (company_id)    WHERE company_id IS NOT NULL;

-- Cross-company baskets can print one document per owning company.
ALTER TABLE handovers DROP CONSTRAINT IF EXISTS handovers_document_type_check;
ALTER TABLE handovers ADD CONSTRAINT handovers_document_type_check
  CHECK (document_type IN ('single', 'separate', 'per_company'));

-- Cumulative completed waits. Prior deadlines are preserved as recorded.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS sla_pause_ms BIGINT NOT NULL DEFAULT 0 CHECK (sla_pause_ms >= 0);

-- Portal acknowledgements share the existing receipt, never its bearer URL.
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS disputed_at timestamptz;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS dispute_reason text;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS response_user uuid;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS review_ticket uuid;
CREATE TABLE IF NOT EXISTS verification_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department text,
  months int NOT NULL,
 next_run timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS verification_rounds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES verification_plans,
 started timestamptz NOT NULL DEFAULT now(),
  due timestamptz NOT NULL DEFAULT now()+interval '14 days',
 reminded boolean DEFAULT false,
  escalated boolean DEFAULT false
);
CREATE TABLE IF NOT EXISTS verification_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES verification_rounds,
 employee_id uuid NOT NULL,
  kind text NOT NULL,
  item_id uuid NOT NULL,
  label text NOT NULL,
 result text CHECK(result IN ('held','missing','damaged','returned')),
  note text,
 answered timestamptz,
  response_user uuid,
  review_ticket uuid
);
CREATE INDEX IF NOT EXISTS verification_round_items ON verification_items(round_id);
CREATE UNIQUE INDEX IF NOT EXISTS verification_open ON verification_items(kind,item_id) WHERE result IS NULL;
CREATE INDEX IF NOT EXISTS verification_employee ON verification_items(employee_id,answered);
-- When IT closed a "not in my team" or "nobody to ask" record; without a name it closed by itself.
ALTER TABLE verification_items ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE verification_items ADD COLUMN IF NOT EXISTS closed_by uuid;
CREATE OR REPLACE FUNCTION retire_verification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.current_employee_id IS NOT DISTINCT FROM NEW.current_employee_id THEN RETURN NEW; END IF;
 UPDATE verification_items SET result='returned', answered=now()
 WHERE kind IN (TG_TABLE_NAME,TG_TABLE_NAME||'_manager') AND item_id=OLD.id AND result IS NULL;
 UPDATE verification_items SET closed_at=now()
 WHERE kind=TG_TABLE_NAME||'_manager' AND item_id=OLD.id AND result IN ('notMine','unrouted') AND closed_at IS NULL;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS retire_asset_check ON assets;
CREATE TRIGGER retire_asset_check AFTER UPDATE OF current_employee_id OR DELETE ON assets FOR EACH ROW EXECUTE FUNCTION retire_verification();
DROP TRIGGER IF EXISTS retire_line_check ON mobile_lines;
CREATE TRIGGER retire_line_check AFTER UPDATE OF current_employee_id OR DELETE ON mobile_lines FOR EACH ROW EXECUTE FUNCTION retire_verification();

ALTER TABLE verification_plans ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'app'
  CHECK(channel IN ('app','email','both'));

-- Enqueue in the transaction that changes the receipt. Covers portal and link decisions.
CREATE TABLE IF NOT EXISTS verification_mail (
  event text NOT NULL,
  source_id uuid NOT NULL,
  recipient uuid NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  ready_at timestamptz DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event,source_id,recipient)
);
CREATE OR REPLACE FUNCTION queue_receipt_mail() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind text;
BEGIN
  IF TG_OP='INSERT' AND NEW.ack_token IS NOT NULL THEN kind='handover_confirm';
  ELSIF TG_OP='UPDATE' AND NEW.ack_at IS NOT NULL AND OLD.ack_at IS NULL THEN kind='handover_accepted';
  ELSIF TG_OP='UPDATE' AND NEW.disputed_at IS NOT NULL AND OLD.disputed_at IS NULL THEN kind='handover_disputed';
  ELSE RETURN NEW;
  END IF;
  INSERT INTO verification_mail(event,source_id,recipient)
  SELECT kind,NEW.id,NEW.employee_id FROM app_settings WHERE id=1
    AND notify_json->>'enabled'='true'
    AND notify_json->>(CASE WHEN kind='handover_confirm' THEN 'receiptInvite' ELSE 'receiptResults' END)='true'
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS receipt_mail ON handovers;
CREATE TRIGGER receipt_mail AFTER INSERT OR UPDATE OF ack_at,disputed_at ON handovers
FOR EACH ROW EXECUTE FUNCTION queue_receipt_mail();
