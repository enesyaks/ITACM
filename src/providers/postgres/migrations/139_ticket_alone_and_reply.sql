-- A ticket linked to another is measured through that one. When it is reopened
-- after its master is done, nobody else measures it: the first time it is solved
-- that way is kept here, with the target and waiting time it was measured against.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS alone_resolved_at TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS alone_resolve_due_at TIMESTAMPTZ;
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS alone_sla_pause_ms BIGINT;

-- The requester answered while an approval still held the ticket. Work starts when
-- the approval is over; without this mark the ticket would go on waiting for them.
ALTER TABLE tickets ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ;
