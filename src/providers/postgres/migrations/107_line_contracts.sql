ALTER TABLE mobile_lines
  ADD COLUMN IF NOT EXISTS commitment_end date,
  ADD COLUMN IF NOT EXISTS commitment_notified date,
  ADD COLUMN IF NOT EXISTS puk_cipher text;
CREATE INDEX IF NOT EXISTS lines_commitment_end ON mobile_lines(commitment_end)
  WHERE status <> 'Cancelled' AND commitment_end IS NOT NULL;
CREATE INDEX IF NOT EXISTS line_timeline ON mobile_line_history(line_id,"timestamp" DESC);
