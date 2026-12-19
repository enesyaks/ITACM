CREATE TABLE IF NOT EXISTS backup_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL, hour int NOT NULL CHECK(hour BETWEEN 0 AND 23),
 keep int NOT NULL CHECK(keep BETWEEN 1 AND 365),
 destination text, revision integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS backup_status (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 outcome text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
