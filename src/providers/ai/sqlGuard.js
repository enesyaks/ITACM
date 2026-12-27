const { pool } = require('../postgres/pool');
const { HttpError } = require('../../utils/httpError');
const { tokenize, identifiers, analyze } = require('./sqlParser');

const AI_ROLE = 'itacm_ai_ro';
const STATEMENT_TIMEOUT = '5000ms';
const MAX_ROWS = 200;
const MAX_SQL_LEN = 4000;
const MAX_CELL_CHARS = 400;

// Each ai.* view maps to the app permission a user must already hold to read it,
// so advanced_query cannot bypass the per-resource RBAC the other tools enforce.
const VIEW_PERMISSIONS = {
  assets: 'asset',
  asset_history: 'asset',
  catalog_models: 'catalog',
  // Company names are configuration, not inventory — but a query only ever joins
  // them to something else, and that something already carries its own gate.
  companies: 'catalog',
  employees: 'employee',
  departments: 'employee',
  teams: 'employee',
  licenses: 'license',
  license_assignments: 'license',
  contracts: 'contract',
  providers: 'provider',
  mobile_lines: 'line',
  consumables: 'consumable',
  maintenance: 'maintenance',
  stock_counts: 'stock_count',
  handovers: 'handover',
  tickets: 'ticket',
  problems: 'problem',
  changes: 'change',
  audit_log: 'audit',
};

const VIEWS = new Set(Object.keys(VIEW_PERMISSIONS));

// Return the distinct app resources a query touches: every identifier — bare,
// quoted or schema-qualified — that is a view name. Over-matching a column/alias
// that happens to share a view name only ADDS a required permission, so the check
// is fail-safe: it can never grant access, only withhold it.
function referencedResources(rawSql) {
  const names = identifiers(tokenize(rawSql).tokens);
  const resources = new Set();
  for (const [view, resource] of Object.entries(VIEW_PERMISSIONS)) {
    if (names.has(view)) resources.add(resource);
  }
  return [...resources];
}

// Cost / financial columns of the ai.* views that the REST layer hides behind
// `<resource>:view_confidential` (see utils/financialAccess). advanced_query runs
// under the ai_ro role, which CAN read these columns — so without this the tool
// would hand a user with only `<resource>:read` the very figures redactCosts()
// masks for them elsewhere. Column names are the snake_case ai.* view columns.
const CONFIDENTIAL_COLUMNS_BY_RESOURCE = {
  asset: ['cost', 'salvage_value'],
  contract: ['cost_amount'],
  license: ['purchase_amount'],
  line: ['monthly_cost'],
  maintenance: ['cost'],
};

// Every column of the views that carry a confidential one. `a.<something else>` is
// not a column: PostgreSQL then reads it as a function applied to the whole row
// (`a.row_to_json`, `a.text`), which hands out the cost columns unnamed.
const COLUMNS_OF_CONFIDENTIAL_VIEWS = {
  assets: `id asset_tag serial_number imei imei2 brand model category status current_employee_id
    current_employee_name responsible_employee_name location mac_ethernet mac_wifi specs notes
    firmware_version warranty_end_date purchase_date cost salvage_value lifecycle_months infra_role
    rack mgmt_ip created_at updated_at company_id`.split(/\s+/),
  contracts: `id provider_id title contract_number category status start_date end_date renewal_date
    notice_days auto_renew cost_amount cost_currency billing_cycle owner_employee_name visibility
    created_at`.split(/\s+/),
  licenses: `id software_name vendor total_seats used_seats status expiration_date purchase_type
    purchase_date purchase_amount purchase_currency provider_id contract_id created_at
    company_id`.split(/\s+/),
  mobile_lines: `id phone_number operator plan sim_serial monthly_cost status current_employee_id
    current_employee_name reserved_for_employee_id created_at updated_at`.split(/\s+/),
  maintenance: `id asset_id asset_tag service_company issue_description cost sent_date return_date
    previous_status resolution_note`.split(/\s+/),
};

// Resources whose CONFIDENTIAL columns this query could surface: it names one of
// those columns anywhere (SELECT, WHERE, HAVING…), expands columns with `*`, or
// uses a whole row as a value. An alias does not help (`cost AS revenue` still
// names `cost`), and renaming by position is refused by the parser. Fail-safe: it
// can only ADD a required view_confidential check, never remove one.
function confidentialResourcesTouched(rawSql) {
  const { tokens } = tokenize(rawSql);
  const names = identifiers(tokens);
  const { ranges, bare, qualified, wildcard } = analyze(tokens, VIEWS);

  const wholeRow = new Set(); // views read as a row
  for (const name of bare) for (const view of ranges.get(name) || []) wholeRow.add(view);
  for (const [name, column] of qualified) {
    for (const view of ranges.get(name) || []) {
      const known = COLUMNS_OF_CONFIDENTIAL_VIEWS[view];
      if (known && !known.includes(column)) wholeRow.add(view);
    }
  }
  const rowResources = new Set([...wholeRow].map((view) => VIEW_PERMISSIONS[view]));

  return referencedResources(rawSql).filter((resource) => {
    const cols = CONFIDENTIAL_COLUMNS_BY_RESOURCE[resource];
    return cols && (wildcard || rowResources.has(resource) || cols.some((c) => names.has(c)));
  });
}

/** Refuse anything but one read-only SELECT over the ai.* views; returns it without comments. */
function validateSql(raw) {
  const sql = String(raw || '').trim();
  if (!sql) throw HttpError.badRequest('SQL is empty');
  if (sql.length > MAX_SQL_LEN) throw HttpError.badRequest('SQL is too long');
  const { tokens, text } = tokenize(sql);
  if (!tokens.length) throw HttpError.badRequest('SQL is empty');
  analyze(tokens, VIEWS);
  return text;
}

function withLimit(sql) {
  return analyze(tokenize(sql).tokens, VIEWS).limited ? sql : `${sql}\nLIMIT ${MAX_ROWS}`;
}

function clampCell(v) {
  if (v == null) return null;
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > MAX_CELL_CHARS ? `${s.slice(0, MAX_CELL_CHARS)}…` : v;
  }
  if (typeof v === 'string' && v.length > MAX_CELL_CHARS) return `${v.slice(0, MAX_CELL_CHARS)}…`;
  return v;
}

let roleAvailable = null;
async function isAvailable() {
  if (roleAvailable != null) return roleAvailable;
  try {
    const { rows } = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [AI_ROLE]);
    roleAvailable = rows.length > 0;
  } catch {
    roleAvailable = false;
  }
  return roleAvailable;
}

// The query runs inside a SECURITY DEFINER function owned by the read-only role.
// `SET LOCAL ROLE` alone is not a boundary: the session user is privileged, so a
// query able to call set_config('role', …) could undo it. Inside such a function
// PostgreSQL refuses to change role or session_authorization at all, so even a
// query that got past the validator stays on the ai.* views. The function lives
// in pg_temp and is rolled back with the transaction: no migration, no leftovers.
const RUNNER_SQL = `
  CREATE FUNCTION pg_temp.itacm_ai_run(q text) RETURNS SETOF json
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = ai, pg_temp AS $runner$
  DECLARE r record;
  BEGIN
    FOR r IN EXECUTE q LOOP
      RETURN NEXT row_to_json(r);
    END LOOP;
  END $runner$`;

/** Second layer on its own: run `sql` confined to the read-only role. No validation here. */
async function runConfined(sql) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
    await client.query('SET LOCAL standard_conforming_strings = on'); // what the tokenizer assumes
    await client.query(`SET LOCAL ROLE ${AI_ROLE}`);
    try {
      await client.query(RUNNER_SQL);
    } catch (err) {
      console.error('[ai-sql] could not prepare the confined runner:', err.message);
      throw HttpError.badRequest('Advanced query is unavailable on this install (the AI role may not create temporary objects)');
    }
    // Cannot be switched back once the transaction has run a query.
    await client.query('SET TRANSACTION READ ONLY');
    const { rows } = await client.query('SELECT pg_temp.itacm_ai_run($1) AS r', [sql]);
    return rows.map((x) => x.r);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

async function runReadOnlyQuery(rawSql) {
  if (!(await isAvailable())) {
    throw HttpError.badRequest('Advanced query is unavailable on this install (AI read-only role not provisioned)');
  }
  const finalSql = withLimit(validateSql(rawSql));

  let allRows;
  try {
    allRows = await runConfined(finalSql);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const msg = String(err?.message || 'query failed');
    if (/statement timeout/i.test(msg)) throw HttpError.badRequest('Query timed out (too heavy) — narrow it down');
    if (/permission denied/i.test(msg)) throw HttpError.badRequest('Query touched a table outside the allowed ai.* views');
    throw HttpError.badRequest(`Query error: ${msg.replace(/^error:\s*/i, '').slice(0, 200)}`);
  }

  const columns = Object.keys(allRows[0] || {});
  const rows = allRows.slice(0, MAX_ROWS).map((r) => {
    const out = {};
    for (const c of columns) out[c] = clampCell(r[c]);
    return out;
  });
  return {
    columns,
    rows,
    rowCount: allRows.length,
    truncated: allRows.length > MAX_ROWS,
    sql: finalSql,
  };
}

module.exports = {
  validateSql,
  withLimit,
  runReadOnlyQuery,
  runConfined,
  isAvailable,
  referencedResources,
  confidentialResourcesTouched,
  CONFIDENTIAL_COLUMNS_BY_RESOURCE,
  COLUMNS_OF_CONFIDENTIAL_VIEWS,
  VIEW_PERMISSIONS,
  AI_ROLE,
  MAX_ROWS,
};
