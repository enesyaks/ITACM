-- Older sessions used company_id for branding only. Preserve their original all-company scope.
ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS company_scoped boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS count_scan_asset_idx ON stock_count_scans(count_id,asset_id) WHERE asset_id IS NOT NULL;
