-- A renewal contact does not consume a seat. Unset pools use their contract owner.
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS responsible_employee_id uuid REFERENCES employees(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS license_responsible_employee_idx ON licenses(responsible_employee_id)
  WHERE responsible_employee_id IS NOT NULL;
