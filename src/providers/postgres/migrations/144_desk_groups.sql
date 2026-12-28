-- The built-in Helpdesk and Admin groups predate the service desk, so their
-- members could not open a ticket, while colleagues with the same role and no
-- group could. Give the two groups the ticket rights of that role, nothing else.
--
-- An Owner can edit these groups. No release granted them ticket rights before,
-- so a grant that is there, or that the audit log shows was given, was made by
-- hand: such a group is left alone, and a single right taken back stays away.
-- `report`, `configure` and `workload` alone do not count: 1.24.0 asked for them
-- to be set on the Helpdesk group for people without a group.
WITH given AS (
  SELECT group_id::text AS grp, action FROM permission_entries WHERE resource = 'ticket'
  UNION
  SELECT lower(split_part(meta->>'path', '/', 5)), meta->'body'->>'action'
    FROM system_audit_log
   WHERE meta->>'path' ~* '^/api/auth/permission-groups/[0-9a-f-]{36}/entries(/|$)'
     AND meta->>'method' IN ('POST', 'PUT')
     AND meta->'body'->>'resource' = 'ticket'
)
INSERT INTO permission_entries (group_id, resource, action)
SELECT g.id, 'ticket', r.action
  FROM permission_groups g
  JOIN (VALUES
    ('00000000-0000-0000-0000-000000000003'::uuid, ARRAY['read','create','update','assign','manage']),
    ('00000000-0000-0000-0000-000000000002'::uuid, ARRAY['read','create','update','assign','manage','report','configure','workload'])
  ) AS role(id, actions) ON role.id = g.id
 CROSS JOIN LATERAL unnest(role.actions) AS r(action)
 WHERE g.is_system
   AND NOT EXISTS (SELECT 1 FROM given WHERE given.grp = g.id::text
     AND (given.action = r.action OR given.action IN ('read','create','update','assign','manage')));
