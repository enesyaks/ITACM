ALTER TABLE departments ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES departments(id) ON DELETE SET NULL;
ALTER TABLE problems ADD COLUMN IF NOT EXISTS portal_notice text;

-- Delivery metadata only. Never persist a target URL, payload or signature.
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id bigserial PRIMARY KEY,
  hook_id text NOT NULL,
  event text NOT NULL,
  status_code int,
  outcome text NOT NULL CHECK (outcome IN ('sent','failed','blocked')),
  attempted_at timestamptz NOT NULL DEFAULT now()
);
