-- Keep the signed document immutable. Each answer belongs to one snapshot item.
CREATE TABLE IF NOT EXISTS receipt_parts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 parent_id uuid NOT NULL REFERENCES handovers(id) ON DELETE CASCADE,
 employee_id uuid NOT NULL, employee_name text, it_user_id text,
 transaction_date timestamptz NOT NULL, delivery_mode text NOT NULL DEFAULT 'digital',
 items jsonb NOT NULL CHECK(jsonb_array_length(items)=1),
 ack_token text DEFAULT gen_random_uuid()::text, ack_at timestamptz, ack_name text, ack_ip text,
 disputed_at timestamptz, dispute_reason text, response_user uuid,
 review_ticket uuid, reclaimed_at timestamptz, reminder_days integer, reminded_at timestamptz,
 dispute_log jsonb NOT NULL DEFAULT '[]',
 CHECK(ack_at IS NULL OR disputed_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS receipt_item_key ON receipt_parts(parent_id,(coalesce(items->0->>'assetId',items->0->>'lineId')));
CREATE INDEX IF NOT EXISTS receipt_part_owner ON receipt_parts(employee_id);
CREATE OR REPLACE FUNCTION split_digital_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO receipt_parts(parent_id,employee_id,employee_name,it_user_id,transaction_date,items,reminder_days)
    SELECT NEW.id,NEW.employee_id,NEW.employee_name,NEW.it_user_id,NEW.transaction_date,jsonb_build_array(i),NEW.reminder_days
    FROM jsonb_array_elements(NEW.items) i ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS split_receipt ON handovers;
CREATE TRIGGER split_receipt AFTER INSERT OR UPDATE OF ack_token ON handovers
FOR EACH ROW WHEN (NEW.delivery_mode='digital' AND NEW.ack_token IS NOT NULL AND jsonb_array_length(NEW.items)>1)
EXECUTE FUNCTION split_digital_receipt();
UPDATE handovers SET ack_token=ack_token WHERE delivery_mode='digital' AND ack_token IS NOT NULL
 AND ack_at IS NULL AND disputed_at IS NULL AND jsonb_array_length(items)>1;
CREATE OR REPLACE VIEW receipt_units AS
 SELECT id,id AS receipt_id,employee_id,employee_name,it_user_id,transaction_date,items,ack_at,ack_name,
 disputed_at,dispute_reason,review_ticket,reclaimed_at,dispute_log,delivery_mode,ack_token
 FROM handovers h WHERE NOT EXISTS(SELECT FROM receipt_parts p WHERE p.parent_id=h.id)
 UNION ALL
 SELECT id,parent_id,employee_id,employee_name,it_user_id,transaction_date,items,ack_at,ack_name,
 disputed_at,dispute_reason,review_ticket,reclaimed_at,dispute_log,delivery_mode,ack_token FROM receipt_parts;
DROP TRIGGER IF EXISTS part_mail ON receipt_parts;
CREATE TRIGGER part_mail AFTER UPDATE OF ack_at,disputed_at ON receipt_parts FOR EACH ROW EXECUTE FUNCTION queue_receipt_mail();
UPDATE notifications SET link='#/handover?verification=1&dispute='||h.id::text
 FROM handovers h WHERE type='handover_dispute' AND body='HF-'||upper(left(h.id::text,8))
 AND user_id::text=h.it_user_id;
