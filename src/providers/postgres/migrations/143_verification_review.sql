-- "Not in my team" and "nobody to ask" wait for IT until someone closes them, the
-- item is returned or handed over, or a later campaign is answered. The columns and
-- the device and line trigger are in schema.sql, which is applied on every start.
ALTER TABLE verification_items ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE verification_items ADD COLUMN IF NOT EXISTS closed_by uuid;
CREATE INDEX IF NOT EXISTS verification_item ON verification_items(item_id);

CREATE OR REPLACE FUNCTION retire_license_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.revoked_at IS NOT DISTINCT FROM OLD.revoked_at
    AND NEW.employee_id=OLD.employee_id AND NEW.license_id=OLD.license_id THEN RETURN NEW; END IF;
 UPDATE verification_items SET result='returned',answered=now()
 WHERE kind IN ('license','license_manager') AND item_id=OLD.id AND result IS NULL;
 UPDATE verification_items SET closed_at=now()
 WHERE kind IN ('license','license_manager') AND item_id=OLD.id AND result IN ('notMine','unrouted') AND closed_at IS NULL;
 RETURN OLD;
END $$;

-- Records from before: what is no longer with that person needs no decision.
UPDATE verification_items i SET closed_at=now()
WHERE i.result IN ('notMine','unrouted') AND i.closed_at IS NULL AND NOT CASE
  WHEN i.kind IN ('license','license_manager') THEN
    EXISTS (SELECT FROM license_assignments a WHERE a.id=i.item_id AND a.employee_id=i.employee_id AND a.revoked_at IS NULL)
  WHEN i.kind='assets_manager' THEN
    EXISTS (SELECT FROM assets a WHERE a.id=i.item_id AND a.current_employee_id=i.employee_id)
  ELSE EXISTS (SELECT FROM mobile_lines l WHERE l.id=i.item_id AND l.current_employee_id=i.employee_id) END;

-- The renewal module switch is gone. Where it was off (the default), a budget shared
-- earlier could not be read; it must not open by itself now. Sharing again is up to
-- an administrator, and the audit log says who had which department.
WITH ended AS (
  DELETE FROM renewal_access
  WHERE NOT EXISTS (SELECT FROM app_settings WHERE id=1 AND renewals_enabled)
  RETURNING user_id,department_id
)
INSERT INTO system_audit_log(action,summary,meta)
SELECT 'renewal.access',concat_ws(' · ',u.email,d.name),
  jsonb_build_object('user',u.id,'email',u.email,'department',d.id,'departmentName',d.name,'enabled',false,'reason','module_off')
FROM ended JOIN users u ON u.id=ended.user_id JOIN departments d ON d.id=ended.department_id;
