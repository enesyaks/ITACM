-- Reopening a ticket used to erase its resolution, and with it a line in a report
-- somebody had already read. The first resolution is kept, together with the
-- target and the waiting time it was measured against. Empty for a ticket that
-- was never reopened. Reopenings from before this change left no trace to restore.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS reopened_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS first_resolved_at TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS first_resolve_due_at TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS first_sla_pause_ms BIGINT;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS first_closed_at TIMESTAMPTZ;
