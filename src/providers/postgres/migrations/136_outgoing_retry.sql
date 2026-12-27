-- Automatic retry of outgoing mail.
-- next_at:   when a queued row may be picked up; doubles as the lease of the
--            attempt under way. NULL on mail that is never retried automatically.
-- handed_at: the message body started to leave during the current attempt. A row
--            abandoned after this point may have been delivered, so it is never
--            sent again on its own.
ALTER TABLE outgoing_mail ADD COLUMN IF NOT EXISTS next_at timestamptz;
ALTER TABLE outgoing_mail ADD COLUMN IF NOT EXISTS handed_at timestamptz;
CREATE INDEX IF NOT EXISTS outgoing_due ON outgoing_mail(next_at) WHERE state='queued' AND next_at IS NOT NULL;
