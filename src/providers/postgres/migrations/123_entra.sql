ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS entra_config jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS entra_people(
 tenant uuid NOT NULL, oid uuid NOT NULL, profile jsonb NOT NULL,
 employee_id uuid UNIQUE REFERENCES employees(id) ON DELETE SET NULL,
 user_id uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL,
 managed boolean NOT NULL DEFAULT false, managed_user boolean NOT NULL DEFAULT false,
 photo bytea, ignored boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant,oid)
);
CREATE TABLE IF NOT EXISTS entra_runs(
 id bigserial PRIMARY KEY, started timestamptz NOT NULL DEFAULT now(),
 actor text NOT NULL, mode text NOT NULL, summary jsonb NOT NULL
);
