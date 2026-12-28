-- Device and line campaigns may ask the holder's manager, as license campaigns do.
ALTER TABLE verification_plans DROP CONSTRAINT IF EXISTS verification_plans_audience_type_check;
ALTER TABLE verification_plans ADD CONSTRAINT verification_plans_audience_type_check
 CHECK (audience_type IN ('equipment','equipment_manager','employee','manager'));
-- What an equipment campaign asks about. Existing plans keep asking for both.
ALTER TABLE verification_plans ADD COLUMN IF NOT EXISTS kinds text[] NOT NULL DEFAULT '{assets,mobile_lines}'
 CHECK (cardinality(kinds)>0 AND kinds <@ '{assets,mobile_lines}'::text[]);

-- One answer to "who is the manager" for every kind of campaign, moved here from
-- license_review_targets. Matches orgService.resolveApprover: active override,
-- team lead, department head.
CREATE OR REPLACE VIEW review_people AS
SELECT e.id,e.department,e.full_name,coalesce(direct.id,lead.id,head.id) AS manager_id
FROM employees e
LEFT JOIN teams t ON t.id=e.team_id
LEFT JOIN departments d ON d.id=t.department_id OR (t.department_id IS NULL AND d.name=e.department)
LEFT JOIN employees direct ON direct.id=e.manager_employee_id AND direct.id<>e.id AND direct.status='Active'
LEFT JOIN employees lead ON lead.id=t.lead_employee_id AND lead.id<>e.id AND lead.status='Active'
LEFT JOIN employees head ON head.id=d.manager_employee_id AND head.id<>e.id AND head.status='Active'
WHERE e.status='Active';

CREATE OR REPLACE VIEW review_targets AS
SELECT 'license' AS kind,a.id,a.employee_id,l.software_name AS label,p.department,p.full_name,p.manager_id
FROM license_assignments a JOIN review_people p ON p.id=a.employee_id
JOIN licenses l ON l.id=a.license_id AND l.cancelled_at IS NULL AND l.status IS DISTINCT FROM 'cancelled'
WHERE a.revoked_at IS NULL
UNION ALL
SELECT 'assets',a.id,a.current_employee_id,concat_ws(' · ',a.asset_tag,a.brand,a.model),p.department,p.full_name,p.manager_id
FROM assets a JOIN review_people p ON p.id=a.current_employee_id
UNION ALL
SELECT 'mobile_lines',a.id,a.current_employee_id,concat_ws(' · ',a.phone_number,a.operator),p.department,p.full_name,p.manager_id
FROM mobile_lines a JOIN review_people p ON p.id=a.current_employee_id;
DROP VIEW IF EXISTS license_review_targets;
