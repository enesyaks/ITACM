-- Preserve default Admin visibility. Custom groups require an explicit grant.
INSERT INTO permission_entries(group_id,resource,action)
SELECT g.id,r.name,'read' FROM permission_groups g
CROSS JOIN (VALUES ('security'),('storage')) r(name)
WHERE g.id='00000000-0000-0000-0000-000000000002'
AND NOT EXISTS (SELECT 1 FROM permission_entries e WHERE e.group_id=g.id AND e.resource=r.name AND e.action='read');
