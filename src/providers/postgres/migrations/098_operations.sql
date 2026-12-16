-- Opt-in notifications, with a unique reminder per resource and due date.
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS operations_json jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS operation_events (
  kind text NOT NULL, resource_id uuid NOT NULL, occurrence text NOT NULL,
  label text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(kind, resource_id, occurrence)
);
CREATE INDEX IF NOT EXISTS operation_events_recent ON operation_events(created_at DESC);
-- A later device transfer must not move historical repair costs to another company.
-- Unknown past owners stay unknown.
ALTER TABLE maintenance_logs ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES companies(id) ON DELETE SET NULL;
