-- A message counts as handled only once its ticket or reply is written. Until
-- now one that failed, or was cut short by a restart, was never looked at again.
--
-- work_id   the id its ticket (or reply) is written under. Decided before the
--           work starts and kept across retries, so a retry finds what an
--           earlier attempt already wrote instead of writing it twice.
--           NULL marks a row from before this migration.
-- attempts  how often it has been tried.
-- retry_at  when to try again. NULL on a failed row = left to a person.
ALTER TABLE inbound_mail_log ADD COLUMN IF NOT EXISTS work_id UUID;
ALTER TABLE inbound_mail_log ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inbound_mail_log ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS inbound_mail_log_open ON inbound_mail_log (processed_at)
  WHERE status IN ('processing', 'failed');
