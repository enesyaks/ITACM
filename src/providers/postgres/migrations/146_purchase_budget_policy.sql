-- Routing belongs to the requester. Charging is fixed separately at submission.
CREATE TABLE IF NOT EXISTS purchase_budget_policy (
  id integer PRIMARY KEY CHECK (id=1),
  mode text NOT NULL CHECK (mode IN ('department','central','off')),
  department text,
  CHECK ((mode='central') = (department IS NOT NULL))
);
INSERT INTO purchase_budget_policy(id,mode) VALUES (1,'department') ON CONFLICT DO NOTHING;

ALTER TABLE purchase_drafts ADD COLUMN IF NOT EXISTS budget_mode text NOT NULL DEFAULT 'department'
  CHECK (budget_mode IN ('department','central','off'));
ALTER TABLE purchase_drafts ADD COLUMN IF NOT EXISTS budget_department text;
ALTER TABLE purchase_drafts ADD COLUMN IF NOT EXISTS request_description text NOT NULL DEFAULT '';
