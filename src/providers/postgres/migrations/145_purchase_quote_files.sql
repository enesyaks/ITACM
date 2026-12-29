CREATE TABLE IF NOT EXISTS purchase_quote_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES purchase_drafts(id) ON DELETE CASCADE,
  filename text NOT NULL,
  mime text NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 8388608)
);
CREATE INDEX IF NOT EXISTS purchase_quote_files_parent ON purchase_quote_files(purchase_id);
