-- Separate from hr_requests: the HR list, audit events and notices never
-- include the private address or bearer-token digest in their row mappings.
CREATE TABLE IF NOT EXISTS hr_onboard_contacts (
  request_id UUID PRIMARY KEY REFERENCES hr_requests(id) ON DELETE CASCADE,
  personal_email TEXT NOT NULL,
  new_employee_id UUID REFERENCES employees(id) ON DELETE CASCADE,
  invite_hash TEXT UNIQUE,
  expires_at TIMESTAMPTZ,
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL
);
