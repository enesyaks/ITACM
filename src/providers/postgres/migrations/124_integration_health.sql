CREATE TABLE IF NOT EXISTS integration_health (
  service text PRIMARY KEY,
  checked_at timestamptz NOT NULL,
  failures integer NOT NULL DEFAULT 0
);
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS integration_tickets boolean NOT NULL DEFAULT false;
