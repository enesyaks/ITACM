CREATE TABLE IF NOT EXISTS asset_loans(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), asset_id uuid NOT NULL REFERENCES assets,
 employee_id uuid NOT NULL REFERENCES employees, handover_id uuid NOT NULL REFERENCES handovers,
 started date NOT NULL DEFAULT current_date,due date NOT NULL CHECK(due>=started),
 requested date, requester uuid, reminded date, returned timestamptz, repair_id uuid REFERENCES maintenance_logs
);
CREATE UNIQUE INDEX IF NOT EXISTS loan_open ON asset_loans(asset_id) WHERE returned IS NULL;
CREATE TABLE IF NOT EXISTS asset_wipes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),asset_id uuid NOT NULL REFERENCES assets,
 state text NOT NULL CHECK(state IN ('pending','approved','evidence','verified','cancelled','closed')),
 purpose text NOT NULL CHECK(purpose IN ('Sold','Scrap')), serial text, owner_id uuid NOT NULL,
 operator_id uuid, evidence bytea, mime text, details jsonb, history jsonb NOT NULL DEFAULT '[]'
);
CREATE UNIQUE INDEX IF NOT EXISTS wipe_open ON asset_wipes(asset_id) WHERE state NOT IN ('cancelled','closed');
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS renewals_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS renewal_prices(asset_id uuid PRIMARY KEY REFERENCES assets ON DELETE CASCADE,price numeric(14,2) NOT NULL CHECK(price>0));
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS require_wipe boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION guard_asset_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE w asset_wipes;
BEGIN
 SELECT * INTO w FROM asset_wipes WHERE asset_id=OLD.id AND state NOT IN ('cancelled','closed');
 IF w.id IS NOT NULL AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.serial_number IS DISTINCT FROM OLD.serial_number OR NEW.current_employee_id IS DISTINCT FROM OLD.current_employee_id) THEN
   IF w.state!='verified' OR NEW.status<>w.purpose OR NEW.serial_number IS DISTINCT FROM w.serial THEN
     RAISE EXCEPTION 'Pending disposal review' USING ERRCODE='23514';
   END IF;
   UPDATE asset_wipes SET state='closed',history=history||jsonb_build_array(jsonb_build_object('action',NEW.status,'at',now())) WHERE id=w.id;
 ELSIF NEW.status IN ('Sold','Scrap') AND NEW.status<>OLD.status AND (SELECT require_wipe FROM app_settings WHERE id=1) THEN
   RAISE EXCEPTION 'Verified disposal evidence required' USING ERRCODE='23514';
 END IF;
 IF OLD.status='Assigned' AND (NEW.status!='Assigned' OR NEW.current_employee_id IS DISTINCT FROM OLD.current_employee_id) THEN
   IF NEW.status!='In Stock' AND EXISTS(SELECT FROM asset_loans WHERE asset_id=OLD.id AND returned IS NULL) THEN RAISE EXCEPTION 'Return loan first' USING ERRCODE='23514'; END IF;
   UPDATE asset_loans SET returned=now() WHERE asset_id=OLD.id AND returned IS NULL;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS lifecycle_guard ON assets;
CREATE TRIGGER lifecycle_guard BEFORE UPDATE ON assets FOR EACH ROW EXECUTE FUNCTION guard_asset_lifecycle();
CREATE TABLE IF NOT EXISTS loan_slots(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),asset_id uuid NOT NULL REFERENCES assets,
 starts date NOT NULL,ends date NOT NULL CHECK(ends>=starts),purpose text NOT NULL,
 created_by uuid NOT NULL, cancelled_by uuid,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS loan_slots_open ON loan_slots(asset_id,ends) WHERE cancelled_by IS NULL;
CREATE OR REPLACE FUNCTION guard_loan_slot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status<>OLD.status AND NEW.status IN ('Assigned','Reserved','Sold','Scrap') AND EXISTS(
 SELECT FROM loan_slots WHERE asset_id=NEW.id AND ends>=current_date AND cancelled_by IS NULL) THEN
 RAISE EXCEPTION 'Equipment reservation must be released first' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS slot_guard ON assets;
CREATE TRIGGER slot_guard BEFORE UPDATE ON assets FOR EACH ROW EXECUTE FUNCTION guard_loan_slot();
