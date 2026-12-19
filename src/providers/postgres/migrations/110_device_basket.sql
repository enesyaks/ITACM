CREATE TABLE IF NOT EXISTS handover_device_basket (
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  asset_id uuid REFERENCES assets(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,asset_id)
);
CREATE INDEX IF NOT EXISTS basket_asset_idx ON handover_device_basket(asset_id);

-- A reservation or assignment invalidates every draft, even if returned later.
CREATE OR REPLACE FUNCTION clear_device_baskets() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM handover_device_basket WHERE asset_id=NEW.id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS clear_device_baskets ON assets;
CREATE TRIGGER clear_device_baskets AFTER UPDATE OF status,category ON assets
FOR EACH ROW WHEN (NEW.status <> 'In Stock' OR NEW.category IN ('Network','Server'))
EXECUTE FUNCTION clear_device_baskets();
