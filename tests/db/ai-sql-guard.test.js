/**
 * advanced_query against a real PostgreSQL.
 *
 * The validator is one layer; the database is the other. `runConfined` skips the
 * validator on purpose, so these tests show what a query can reach if it ever gets
 * past it: nothing but the ai.* views, with no way back to the privileged role.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

const opts = { skip: db.skipReason || false };
let guard;
let pool;

before(async () => {
  if (db.skipReason) return;
  await db.setup();
  guard = require('../../src/providers/ai/sqlGuard');
  ({ pool } = require('../../src/providers/postgres/pool'));
  await db.makeAsset({ brand: 'Dell' });
  await db.makeAsset({ brand: 'Dell' });
  await db.makeAsset({ brand: 'Lenovo' });
  await db.makeEmployee({ department: 'IT' });
  await pool.query("UPDATE assets SET cost = 1234.50, purchase_date = '2025-03-01'");
});
after(async () => { if (!db.skipReason) await db.teardown(); });

test('SC1: a string literal no longer hides a role change and a read of public.users', opts, async () => {
  const attack = "SELECT '--', set_config('role', session_user::text, true), "
    + "query_to_xml('select email from public.users', true, true, '')";
  await assert.rejects(() => guard.runReadOnlyQuery(attack), { status: 400 });
});

test('the role cannot be undone from inside the query', opts, async () => {
  const { rows: [{ me }] } = await pool.query('SELECT session_user::text AS me');
  for (const sql of [
    "SELECT set_config('role', 'none', true)",
    `SELECT set_config('role', '${me}', true)`,
    `SELECT set_config('role', '${me}', false)`,
    `SELECT set_config('session_authorization', '${me}', true)`,
    'RESET ROLE', 'SET ROLE NONE', 'RESET SESSION AUTHORIZATION',
  ]) await assert.rejects(() => guard.runConfined(sql), sql);

  const [row] = await guard.runConfined('SELECT current_user::text AS u');
  assert.equal(row.u, guard.AI_ROLE);
});

test('without the validator, base tables and writes are still out of reach', opts, async () => {
  for (const sql of [
    'SELECT email FROM public.users',
    "SELECT query_to_xml('select email from public.users', true, true, '')",
    "SELECT table_to_xml('public.users', true, true, '')",
    'SELECT cost FROM public.assets',
  ]) await assert.rejects(() => guard.runConfined(sql), /permission denied/i, sql);

  await assert.rejects(() => guard.runConfined('CREATE TABLE public.x (i int)'));
  await assert.rejects(() => guard.runConfined("SELECT set_config('transaction_read_only', 'off', true)"));
  await assert.rejects(() => guard.runConfined("SELECT pg_read_file('/etc/passwd')"), /permission denied/i);
});

test('nothing leaks into the pooled connection afterwards', opts, async () => {
  await guard.runReadOnlyQuery('SELECT count(*) FROM assets');
  await assert.rejects(() => guard.runConfined('SELECT 1 / 0'));
  const { rows: [r] } = await pool.query(
    `SELECT current_user = session_user AS same, current_setting('transaction_read_only') AS ro,
            (SELECT count(*)::int FROM pg_proc WHERE proname = 'itacm_ai_run') AS fns`
  );
  assert.deepEqual(r, { same: true, ro: 'off', fns: 0 });
});

test('valid queries return their columns in order, with the limit applied', opts, async () => {
  const out = await guard.runReadOnlyQuery(
    'SELECT brand AS "Marka", count(*) AS adet, avg(cost) AS ort FROM assets GROUP BY brand ORDER BY adet DESC -- not'
  );
  assert.deepEqual(out.columns, ['Marka', 'adet', 'ort']);
  assert.deepEqual(out.rows, [{ Marka: 'Dell', adet: 2, ort: 1234.5 }, { Marka: 'Lenovo', adet: 1, ort: 1234.5 }]);
  assert.match(out.sql, /LIMIT 200$/);
});

test('the dialect the guard accepts is valid PostgreSQL', opts, async () => {
  for (const sql of [
    "WITH t(b, n) AS (SELECT brand, count(*) FROM ai.assets GROUP BY brand) SELECT b, n, rank() OVER (ORDER BY n DESC) FROM t",
    "SELECT brand, round((avg(extract(epoch FROM age(now(), purchase_date))) / 31557600)::numeric, 1) AS yaş FROM assets GROUP BY brand",
    "SELECT a.brand, e.department FROM assets a LEFT JOIN employees e ON a.current_employee_id = e.id, teams t",
    "SELECT count(*) FROM ((SELECT id FROM teams) UNION (SELECT id FROM departments)) u",
    "SELECT s.d::date FROM generate_series(now() - interval '7 days', now(), interval '1 day') AS s(d)",
    "SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY total_seats) FROM licenses",
    "SELECT count(*) FILTER (WHERE status = 'closed') FROM tickets WHERE created_at > date '2020-01-01'",
    "SELECT 'it''s -- fine', $q$ /* also fine $q$, (ARRAY[1, 2])[1]",
    "SELECT category, count(*) AS assets FROM assets GROUP BY category ORDER BY assets DESC",
  ]) await assert.doesNotReject(() => guard.runReadOnlyQuery(sql), sql);
});

test('the column list used to spot whole-row reads matches the live views', opts, async () => {
  for (const [view, columns] of Object.entries(guard.COLUMNS_OF_CONFIDENTIAL_VIEWS)) {
    const { rows } = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'ai' AND table_name = $1", [view]
    );
    assert.deepEqual([...columns].sort(), rows.map((r) => r.column_name).sort(), view);
  }
});
