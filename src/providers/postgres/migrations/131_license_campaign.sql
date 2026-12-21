ALTER TABLE verification_plans ADD COLUMN IF NOT EXISTS audience_type text NOT NULL DEFAULT 'equipment'
 CHECK (audience_type IN ('equipment','employee','manager'));
ALTER TABLE verification_items ADD COLUMN IF NOT EXISTS reviewer_id uuid;
ALTER TABLE verification_items DROP CONSTRAINT IF EXISTS verification_items_result_check;
ALTER TABLE verification_items ADD CONSTRAINT verification_items_result_check CHECK
 (result IN ('held','missing','damaged','returned','expired','using','unused','notMine','unrouted'));
CREATE INDEX IF NOT EXISTS verification_reviewer ON verification_items(reviewer_id) WHERE reviewer_id IS NOT NULL;

-- Match orgService.resolveApprover: active override, team lead, department head.
CREATE OR REPLACE VIEW license_review_targets AS
SELECT a.id,a.employee_id,e.department,e.full_name,l.software_name,
 coalesce(direct.id,lead.id,head.id) AS manager_id
FROM license_assignments a
JOIN licenses l ON l.id=a.license_id AND l.cancelled_at IS NULL AND l.status IS DISTINCT FROM 'cancelled'
JOIN employees e ON e.id=a.employee_id AND e.status='Active'
LEFT JOIN teams t ON t.id=e.team_id
LEFT JOIN departments d ON d.id=t.department_id OR (t.department_id IS NULL AND d.name=e.department)
LEFT JOIN employees direct ON direct.id=e.manager_employee_id AND direct.id<>e.id AND direct.status='Active'
LEFT JOIN employees lead ON lead.id=t.lead_employee_id AND lead.id<>e.id AND lead.status='Active'
LEFT JOIN employees head ON head.id=d.manager_employee_id AND head.id<>e.id AND head.status='Active'
WHERE a.revoked_at IS NULL;

CREATE OR REPLACE FUNCTION retire_license_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.revoked_at IS NOT DISTINCT FROM OLD.revoked_at
    AND NEW.employee_id=OLD.employee_id AND NEW.license_id=OLD.license_id THEN RETURN NEW; END IF;
 UPDATE verification_items SET result='returned',answered=now()
 WHERE kind IN ('license','license_manager') AND item_id=OLD.id AND result IS NULL;
 RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS retire_seat_review ON license_assignments;
CREATE TRIGGER retire_seat_review AFTER UPDATE OF revoked_at, employee_id, license_id OR DELETE ON license_assignments
 FOR EACH ROW EXECUTE FUNCTION retire_license_review();
