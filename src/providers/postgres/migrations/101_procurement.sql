CREATE TABLE IF NOT EXISTS purchase_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 item text NOT NULL,
 quantity integer NOT NULL CHECK(quantity > 0),
 consumable_id uuid REFERENCES consumables(id) ON DELETE RESTRICT,
 requester_id uuid REFERENCES employees(id) ON DELETE RESTRICT,
 department text,
 quotes jsonb NOT NULL DEFAULT '[]',
 selected integer,
 approval_id uuid UNIQUE REFERENCES approval_requests(id) ON DELETE RESTRICT,
 created_at timestamptz DEFAULT now(),
 ordered_at timestamptz,
 received_at timestamptz,
 invoice_ref text,
 asset_id uuid UNIQUE REFERENCES assets(id) ON DELETE RESTRICT,
 warranty_end date,
 cancelled_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_stock_draft ON purchase_drafts(consumable_id)
 WHERE received_at IS NULL AND cancelled_at IS NULL;
CREATE TABLE IF NOT EXISTS purchase_budgets (
 department text NOT NULL, fiscal_year integer NOT NULL, currency text NOT NULL,
 amount numeric(16,2) NOT NULL CHECK(amount>=0),
 PRIMARY KEY(department,fiscal_year,currency)
);
