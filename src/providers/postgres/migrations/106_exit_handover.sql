ALTER TABLE hr_requests
  ADD COLUMN IF NOT EXISTS org_proposal jsonb,
  ADD COLUMN IF NOT EXISTS org_plan jsonb,
  ADD COLUMN IF NOT EXISTS transfer_at timestamptz,
  ADD COLUMN IF NOT EXISTS transferred_at timestamptz,
  ADD COLUMN IF NOT EXISTS acting_review_at timestamptz,
  ADD COLUMN IF NOT EXISTS acting_reminded_at timestamptz;
CREATE INDEX IF NOT EXISTS hr_transfer_due ON hr_requests(transfer_at)
  WHERE prepared_by IS NOT NULL AND transferred_at IS NULL AND fulfilled_at IS NULL;
