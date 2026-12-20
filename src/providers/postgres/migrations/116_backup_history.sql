ALTER TABLE backup_status
  ADD COLUMN IF NOT EXISTS history jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS last_upload timestamptz,
  ADD COLUMN IF NOT EXISTS upload_revision integer;
