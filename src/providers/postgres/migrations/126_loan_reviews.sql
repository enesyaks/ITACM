ALTER TABLE asset_loans ADD COLUMN IF NOT EXISTS review_log jsonb NOT NULL DEFAULT '[]';
ALTER TABLE purchase_drafts ADD COLUMN IF NOT EXISTS renewal_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS renewal_draft_open ON purchase_drafts(renewal_asset_id)
 WHERE renewal_asset_id IS NOT NULL AND cancelled_at IS NULL AND received_at IS NULL;
