-- Each approval step has its own clock. Reminders and escalation used to count
-- from the opening of the request, so a second approver could lose the step
-- hours after receiving it. NULL means the first step: it starts at created_at.
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS step_started_at TIMESTAMPTZ;

-- When the final approval is being carried out (a seat assigned, a device
-- scrapped). It keeps a second decision out without holding a row lock across
-- that work; an old stamp left by a crash is ignored, so the request can be
-- decided again.
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS deciding_at TIMESTAMPTZ;

-- Nobody recorded when the current step of a waiting request began. Start the
-- clock now, so that the upgrade itself does not send it to the next manager.
UPDATE approval_requests SET step_started_at = now()
 WHERE status = 'pending' AND step_started_at IS NULL;
