CREATE TABLE IF NOT EXISTS operation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  title text NOT NULL,
  action text NOT NULL CHECK(action IN ('email','ticket')),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','done','failed')),
  summary text NOT NULL,
  asset_id uuid REFERENCES assets(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS operation_jobs_recent ON operation_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS operation_jobs_pending ON operation_jobs(created_at) WHERE state IN ('queued','running');
