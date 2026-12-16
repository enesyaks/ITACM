CREATE TABLE IF NOT EXISTS inventory_import_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','done','failed')),
 payload jsonb,
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS inventory_imports_queue ON inventory_import_jobs(created_at) WHERE state='queued';
