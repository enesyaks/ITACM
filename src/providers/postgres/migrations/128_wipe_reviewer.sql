-- Existing unassigned requests retain their independent-review rule.
ALTER TABLE asset_wipes ADD COLUMN IF NOT EXISTS reviewer_id uuid CHECK (reviewer_id <> owner_id);
