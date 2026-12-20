CREATE TABLE IF NOT EXISTS renewal_access (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
 department_id uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
 granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
 granted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,department_id)
);
