-- Only restore links supported by a matching verification and requester.
UPDATE tickets t SET asset_id=i.item_id
FROM verification_items i JOIN assets a ON a.id=i.item_id
WHERE t.id=i.review_ticket AND t.requester_employee_id=i.employee_id
  AND i.kind='assets' AND i.result IN ('missing','damaged') AND t.asset_id IS NULL;

ALTER TABLE handovers ADD COLUMN IF NOT EXISTS delivery_mode text NOT NULL DEFAULT 'legacy';
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS reminded_at timestamptz;
ALTER TABLE handovers ADD COLUMN IF NOT EXISTS reminder_days integer;
ALTER TABLE verification_plans ADD COLUMN IF NOT EXISTS duration_seconds integer NOT NULL DEFAULT 1209600;
ALTER TABLE verification_items DROP CONSTRAINT IF EXISTS verification_items_result_check;
ALTER TABLE verification_items ADD CONSTRAINT verification_items_result_check
  CHECK (result IN ('held','missing','damaged','returned','expired'));
