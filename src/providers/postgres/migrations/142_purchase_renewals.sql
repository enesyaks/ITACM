-- 008: the devices a purchase replaces. One draft can replace many; the old
-- purchase_drafts.renewal_asset_id column stays and is copied here once.
CREATE TABLE IF NOT EXISTS purchase_renewals (
  draft_id    uuid NOT NULL REFERENCES purchase_drafts(id) ON DELETE CASCADE,
  asset_id    uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  replaced_by uuid UNIQUE REFERENCES assets(id) ON DELETE SET NULL,
  replaced_at timestamptz,
  released_at timestamptz,
  PRIMARY KEY (draft_id, asset_id)
);
-- Open = waiting for its replacement. A device can wait in one draft only.
CREATE UNIQUE INDEX IF NOT EXISTS renewal_open ON purchase_renewals(asset_id)
  WHERE replaced_at IS NULL AND released_at IS NULL;
CREATE INDEX IF NOT EXISTS renewal_asset ON purchase_renewals(asset_id);

-- True when the department was taken from the devices; the requester then cannot change it.
ALTER TABLE purchase_drafts ADD COLUMN IF NOT EXISTS device_department boolean NOT NULL DEFAULT false;

INSERT INTO purchase_renewals(draft_id, asset_id, replaced_by, replaced_at, released_at)
SELECT p.id, p.renewal_asset_id, CASE WHEN p.received_at IS NOT NULL THEN p.asset_id END, p.received_at, p.cancelled_at
FROM purchase_drafts p WHERE p.renewal_asset_id IS NOT NULL
ON CONFLICT DO NOTHING;
