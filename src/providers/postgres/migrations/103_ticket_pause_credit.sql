-- Cumulative completed waits. Prior deadlines are preserved as recorded.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS sla_pause_ms BIGINT NOT NULL DEFAULT 0 CHECK (sla_pause_ms >= 0);
