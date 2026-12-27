-- An API key belongs to an account, not to an e-mail address: matching on the
-- address let a key outlive its creator, and come back to life when somebody
-- recreated an account under the same address.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS created_by_id UUID REFERENCES users(id) ON DELETE SET NULL;
-- Why the system, rather than a person, revoked a key.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS revoked_reason TEXT;

-- Link each key to the person behind it: by address (an account younger than the
-- key did not create it), or through the key it was created with.
--
-- A key used to be held back by its creator's permission group and now acts with
-- its own role alone. One that would gain reach that way is revoked instead: the
-- creator sits in a custom group, or in a built-in one weaker than the key. An
-- Owner key was never held back by a group.
--
-- Only keys not linked yet are touched, so running this again leaves alone the
-- keys created since: the application links those itself.
WITH RECURSIVE linked AS (
  SELECT k.id, k.key_prefix, k.role, u.id AS uid
    FROM api_keys k
    JOIN users u ON u.id = k.created_by_id
      OR (k.created_by_id IS NULL AND u.email = k.created_by AND u.created_at <= k.created_at)
  UNION
  SELECT c.id, c.key_prefix, c.role, p.uid
    FROM api_keys c JOIN linked p ON c.created_by = 'apikey:' || p.key_prefix
   WHERE c.created_by_id IS NULL
), verdict AS (
  SELECT l.id, l.uid, l.role <> 'Owner' AND CASE u.permission_group_id
      WHEN '00000000-0000-0000-0000-000000000001' THEN false
      WHEN '00000000-0000-0000-0000-000000000002' THEN false
      WHEN '00000000-0000-0000-0000-000000000003' THEN l.role = 'Admin'
      WHEN '00000000-0000-0000-0000-000000000004' THEN l.role <> 'Viewer'
      ELSE u.permission_group_id IS NOT NULL END AS outgrows
    FROM linked l JOIN users u ON u.id = l.uid
)
UPDATE api_keys k
   SET created_by_id = v.uid,
       revoked_at = CASE WHEN v.outgrows THEN COALESCE(k.revoked_at, now()) ELSE k.revoked_at END,
       revoked_reason = CASE WHEN v.outgrows AND k.revoked_at IS NULL THEN 'creator_restricted' END
  FROM verdict v
 WHERE v.id = k.id AND k.created_by_id IS NULL;

-- Accounts demoted before role changes cleared it still sat in the built-in
-- Owner group, which grants everything whatever the role says.
UPDATE users SET permission_group_id = NULL
 WHERE permission_group_id = '00000000-0000-0000-0000-000000000001' AND role <> 'Owner';
