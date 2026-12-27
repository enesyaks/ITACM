-- An API key belongs to an account, not to an e-mail address: matching on the
-- address let a key outlive its creator, and come back to life when somebody
-- recreated an account under the same address.
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS created_by_id UUID REFERENCES users(id) ON DELETE SET NULL;

-- Keys created by a person. An account younger than the key did not create it.
UPDATE api_keys k SET created_by_id = u.id
  FROM users u
 WHERE k.created_by_id IS NULL AND u.email = k.created_by AND u.created_at <= k.created_at;

-- Keys created with another key belong to the person behind the first one.
WITH RECURSIVE chain AS (
  SELECT id, key_prefix, created_by_id FROM api_keys WHERE created_by_id IS NOT NULL
  UNION
  SELECT c.id, c.key_prefix, p.created_by_id
    FROM api_keys c JOIN chain p ON c.created_by = 'apikey:' || p.key_prefix
)
UPDATE api_keys k SET created_by_id = chain.created_by_id
  FROM chain WHERE chain.id = k.id AND k.created_by_id IS NULL;

-- Accounts demoted before role changes cleared it still sat in the built-in
-- Owner group, which grants everything whatever the role says.
UPDATE users SET permission_group_id = NULL
 WHERE permission_group_id = '00000000-0000-0000-0000-000000000001' AND role <> 'Owner';
