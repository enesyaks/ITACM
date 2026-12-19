CREATE TABLE IF NOT EXISTS inbox_preferences(
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 muted text[] NOT NULL DEFAULT '{}'
);
CREATE OR REPLACE FUNCTION inbox_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_notify('itacm_inbox',NEW.user_id::text);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS inbox_change ON notifications;
CREATE TRIGGER inbox_change AFTER INSERT OR UPDATE OF read_at ON notifications
 FOR EACH ROW EXECUTE FUNCTION inbox_changed();
DROP TRIGGER IF EXISTS prefs_change ON inbox_preferences;
CREATE TRIGGER prefs_change AFTER INSERT OR UPDATE ON inbox_preferences
 FOR EACH ROW EXECUTE FUNCTION inbox_changed();

CREATE TABLE IF NOT EXISTS outgoing_mail(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), state text NOT NULL,
 recipients integer NOT NULL, topic text NOT NULL, payload text, error_code text, attempts integer NOT NULL DEFAULT 1,
 retried_by uuid
);
CREATE INDEX IF NOT EXISTS outgoing_recent ON outgoing_mail(created_at DESC);
