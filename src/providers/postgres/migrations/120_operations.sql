ALTER TABLE login_logs ADD COLUMN IF NOT EXISTS session_jti text;
ALTER TABLE login_logs ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE INDEX IF NOT EXISTS login_session_lookup ON login_logs(user_id,expires_at) WHERE session_jti IS NOT NULL;
ALTER TABLE purchase_drafts ADD COLUMN IF NOT EXISTS received_quantity integer NOT NULL DEFAULT 0;
UPDATE purchase_drafts SET received_quantity=quantity WHERE received_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS purchase_receipts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),draft_id uuid NOT NULL REFERENCES purchase_drafts ON DELETE CASCADE,
 units integer NOT NULL CHECK(units>0),invoice text NOT NULL,asset_id uuid UNIQUE REFERENCES assets(id),
 created_at timestamptz NOT NULL DEFAULT now(),request_id uuid UNIQUE
);
ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS issue_ticket uuid REFERENCES tickets(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS report_schedules(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 report text NOT NULL, format text NOT NULL, frequency text NOT NULL,hour int NOT NULL,next_at timestamptz NOT NULL,
 last_state text,last_at timestamptz, UNIQUE(user_id,report,format,frequency,hour)
);
CREATE TABLE IF NOT EXISTS push_devices(
 endpoint text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 session_jti text NOT NULL, subscription jsonb NOT NULL, checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS push_keys text;
CREATE INDEX IF NOT EXISTS schedule_due_idx ON report_schedules(next_at);
