ALTER TABLE hr_requests
 ADD COLUMN IF NOT EXISTS close_at timestamptz,
 ADD COLUMN IF NOT EXISTS prepared_by uuid REFERENCES users(id),
 ADD COLUMN IF NOT EXISTS successor_id uuid REFERENCES employees(id),
 ADD COLUMN IF NOT EXISTS exit_error text,
 ADD COLUMN IF NOT EXISTS completed_by uuid REFERENCES users(id);
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS hr_request_id uuid REFERENCES hr_requests(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS approval_hr_link ON approval_requests(hr_request_id) WHERE hr_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hr_due ON hr_requests(close_at) WHERE prepared_by IS NOT NULL AND fulfilled_at IS NULL;
