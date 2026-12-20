ALTER TABLE purchase_drafts ADD COLUMN IF NOT EXISTS expected_delivery date;
ALTER TABLE permission_groups ADD COLUMN IF NOT EXISTS require_mfa boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS admin_lock_until timestamptz;
CREATE TABLE IF NOT EXISTS it_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
 planned date NOT NULL, title text NOT NULL, created_by uuid REFERENCES users(id) ON DELETE SET NULL,
 UNIQUE(asset_id,planned,title)
);
CREATE TABLE IF NOT EXISTS center_policy (
 id int PRIMARY KEY CHECK(id=1), trusted inet[] NOT NULL DEFAULT '{}', rules jsonb NOT NULL DEFAULT '[]',
 monthly_pdf boolean NOT NULL DEFAULT false, last_pdf date
);
INSERT INTO center_policy(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS center_events (
 id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), kind text NOT NULL,
 actor uuid REFERENCES users(id) ON DELETE SET NULL, subject uuid REFERENCES users(id) ON DELETE SET NULL,
 detail text, dedup text UNIQUE
);
CREATE INDEX IF NOT EXISTS center_event_time ON center_events(at DESC);
INSERT INTO permission_entries(group_id,resource,action)
SELECT g.id,'calendar','read' FROM permission_groups g
WHERE g.id='00000000-0000-0000-0000-000000000002'
AND NOT EXISTS(SELECT 1 FROM permission_entries e WHERE e.group_id=g.id AND resource='calendar' AND action='read');
