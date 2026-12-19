ALTER TABLE verification_plans ADD COLUMN IF NOT EXISTS departments text[];
ALTER TABLE verification_plans ADD COLUMN IF NOT EXISTS include_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE verification_plans ADD COLUMN IF NOT EXISTS exclude_ids uuid[] NOT NULL DEFAULT '{}';
UPDATE verification_plans SET departments=ARRAY[department] WHERE department IS NOT NULL AND departments IS NULL;
