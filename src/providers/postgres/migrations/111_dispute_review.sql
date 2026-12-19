ALTER TABLE handovers ADD COLUMN IF NOT EXISTS dispute_log jsonb NOT NULL DEFAULT '[]';
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS reclaimed_at timestamptz;
