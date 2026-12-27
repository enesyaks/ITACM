/**
 * Guard: text the validator skips must be exactly the text PostgreSQL skips.
 *
 * The guard used to strip comments with a regular expression that did not know
 * about string literals. `SELECT '--', cost FROM assets` was therefore cut at the
 * literal: the rest of the query was invisible to the validator AND to the
 * permission mapping, while the server still executed it. These cases cover the
 * whole class (every quoting form, comment nesting, line endings), not the one
 * string that was reported.
 *
 * Static (no DB): node --test tests/ai-sql-bypass.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  validateSql, withLimit, referencedResources, confidentialResourcesTouched,
} = require('../src/providers/ai/sqlGuard');

// Each prefix tries to make a naive scanner lose track of what follows.
const PREFIXES = {
  'line comment in a string': "SELECT '--', ",
  'block comment opened in a string': "SELECT '/*', ",
  'doubled quote then comment': "SELECT 'it''s --', ",
  'dollar quoted comment': 'SELECT $$--$$, ',
  'tagged dollar quote': "SELECT $q$ ' -- $$ $q$, ",
  'quoted identifier holding a comment': 'SELECT 1 AS "--", ',
  'quoted identifier holding a block comment': 'SELECT 1 AS "/*", ',
  'quote inside a comment': "SELECT /* ' */ 1, ",
  'nested block comment': "SELECT /* /* */ ' */ 1, ",
  'carriage return ends a line comment': "SELECT 1, -- x\r ",
  'quoted identifier with a doubled quote': 'SELECT 1 AS "a""--", ',
};

test('hidden text cannot carry a blocked function past the validator', () => {
  for (const [name, prefix] of Object.entries(PREFIXES)) {
    for (const tail of [
      "set_config('role', 'none', true)",
      "query_to_xml('select 1', true, true, '')",
      '(SELECT count(*) FROM public.users)',
      '(SELECT count(*) FROM pg_roles)',
    ]) {
      assert.throws(() => validateSql(prefix + tail), { status: 400 }, `${name}: ${tail}`);
    }
  }
});

test('hidden text cannot carry a view or a cost column past the permission mapping', () => {
  for (const [name, prefix] of Object.entries(PREFIXES)) {
    const sql = `${prefix}cost FROM assets`;
    assert.deepEqual(referencedResources(sql), ['asset'], name);
    assert.deepEqual(confidentialResourcesTouched(sql), ['asset'], name);
  }
});

test('quoted identifiers are mapped like bare ones', () => {
  assert.deepEqual(referencedResources('SELECT 1 FROM "ai"."contracts"'), ['contract']);
  assert.deepEqual(confidentialResourcesTouched('SELECT "cost_amount" FROM "contracts"'), ['contract']);
  assert.throws(() => validateSql(`SELECT "set_config"('role', 'none', true)`), { status: 400 });
  assert.throws(() => validateSql('SELECT * FROM "public"."users"'), { status: 400 });
  assert.throws(() => validateSql('SELECT * FROM "pg_roles"'), { status: 400 });
});

test('literal forms with their own escape rules are refused', () => {
  for (const sql of [
    "SELECT E'\\' -- ', cost FROM assets",
    "SELECT e'x'",
    "SELECT U&'\\0063ost'",
    'SELECT U&"\\0063ost" FROM assets',
    'SELECT U&"c!006fst" UESCAPE \'!\' FROM assets',
    "SELECT B'1'", "SELECT X'1F'", "SELECT N'x'",
  ]) assert.throws(() => validateSql(sql), { status: 400 }, sql);
});

test('unterminated or unknown syntax is refused', () => {
  for (const sql of [
    "SELECT 'open", 'SELECT "open', 'SELECT $$open', 'SELECT /* open', 'SELECT /* /* */ 1',
    'SELECT 1 \\ 2', 'SELECT $1', 'SELECT (1', 'SELECT 1)', 'SELECT 1; SELECT 2', 'SELECT 1\u0000',
    'SELECT ""', 'TABLE assets', 'SELECT 1 UNION TABLE assets',
  ]) assert.throws(() => validateSql(sql), { status: 400 }, JSON.stringify(sql));
});

test('only known functions, types and relations are accepted', () => {
  for (const sql of [
    "SELECT query_to_xml('select 1', true, true, '')",
    "SELECT query_to_xml_and_xmlschema('select 1', true, true, '')",
    "SELECT table_to_xml('assets', true, true, '')",
    "SELECT schema_to_xml('public', true, true, '')",
    "SELECT database_to_xml(true, true, '')",
    "SELECT cursor_to_xml('c', 1, true, true, '')",
    "SELECT ts_stat('select 1')",
    "SELECT has_table_privilege('users', 'select')",
    'SELECT made_up(1)',
    'SELECT ai.made_up(1)',
    "SELECT nextval('x')",
    "SELECT 'public.users'::regclass",
    "SELECT CAST('users' AS regclass)",
    "SELECT regclass 'users'",
    'SELECT * FROM users',
    'SELECT * FROM public.users',
    'SELECT * FROM db.ai.assets',
    'SELECT * FROM assets, public.users',
    'SELECT * FROM assets a JOIN public.users u ON true',
    'SELECT * FROM (assets a CROSS JOIN public.users u)',
    'SELECT * FROM assets a JOIN licenses l ON a.id = l.id, public.users',
    'SELECT * FROM assets WHERE id IN (SELECT id FROM public.users)',
    'SELECT * FROM assets WHERE id IS DISTINCT FROM (SELECT id FROM public.users)',
    'SELECT 1 UNION SELECT id FROM public.users',
    'SELECT extract(year FROM (SELECT created_at FROM public.users))',
    "SELECT * FROM query_to_xml('select 1', true, true, '')",
    'SELECT user',
  ]) assert.throws(() => validateSql(sql), { status: 400 }, sql);
});

test('renaming columns by position cannot hide a cost column', () => {
  assert.throws(() => validateSql('SELECT x FROM assets AS a(x)'), { status: 400 });
  assert.throws(() => validateSql('SELECT x FROM assets lower(x)'), { status: 400 });
  assert.throws(() => validateSql('SELECT x FROM (assets a CROSS JOIN teams t) AS j(x)'), { status: 400 });
  assert.deepEqual(confidentialResourcesTouched('WITH t(x) AS (SELECT * FROM assets) SELECT x FROM t'), ['asset']);
});

test('reading a whole row counts as reading its cost columns', () => {
  for (const sql of [
    'SELECT a FROM assets a',
    'SELECT assets FROM assets',
    'SELECT row_to_json(a) FROM assets a',
    'SELECT a::text FROM assets a',
    'SELECT a.row_to_json FROM assets a',
    'SELECT a.text FROM ai.assets AS a',
    'SELECT (a).cost FROM assets a',
    'SELECT x.brand FROM assets a, LATERAL (SELECT a.*) x',
    'SELECT brand FROM assets a ORDER BY a',
    'SELECT "First" FROM assets "First"',
    'SELECT brand, * FROM assets',
    'SELECT DISTINCT ON (brand) * FROM assets',
  ]) assert.deepEqual(confidentialResourcesTouched(sql), ['asset'], sql);
});

test('syntax that would hide a whole-row read is refused', () => {
  for (const sql of [
    "SELECT overlay('' placing a::text from 1) FROM assets a",
    'SELECT brand placing a FROM assets a',
    'SELECT j FROM (assets a CROSS JOIN teams t) j',
    'SELECT j::text FROM (assets a CROSS JOIN teams t) AS j',
  ]) assert.throws(() => validateSql(sql), { status: 400 }, sql);
});

test('ordinary analytics keep working and are not over-flagged', () => {
  const ok = [
    "SELECT department, count(*) AS total FROM employees WHERE status = 'Active' GROUP BY department ORDER BY total DESC LIMIT 5",
    'SELECT category, count(*) AS assets FROM assets GROUP BY category ORDER BY assets DESC',
    "SELECT brand, round(avg(extract(epoch FROM age(now(), purchase_date)) / 31557600)::numeric, 1) AS ortalama_yaş FROM assets GROUP BY brand",
    "SELECT date_trunc('month', created_at)::date AS ay, count(*) FILTER (WHERE status = 'closed') AS kapali FROM tickets GROUP BY 1 ORDER BY 1",
    "SELECT brand AS \"Marka Adı\", count(*) FROM assets a GROUP BY 1 HAVING count(*) > 1",
    'WITH t AS (SELECT brand, count(*) AS n FROM assets GROUP BY brand) SELECT t.brand, t.n, rank() OVER (ORDER BY t.n DESC) FROM t',
    'WITH t(b, n) AS (SELECT brand, count(*) FROM assets GROUP BY brand) SELECT b FROM t WHERE n > 1',
    "SELECT e.full_name, d.name FROM employees e LEFT JOIN departments d ON d.name = e.department WHERE e.start_date > now() - interval '90 days'",
    "SELECT l.software_name, x.n FROM licenses l CROSS JOIN LATERAL (SELECT count(*) AS n FROM license_assignments la WHERE la.license_id = l.id AND la.revoked_at IS NULL) x",
    "SELECT CASE WHEN status IN ('In Stock', 'Reserved') THEN 'boşta' ELSE 'kullanımda' END AS durum, count(*) FROM assets GROUP BY 1",
    "SELECT count(*) FROM audit_log WHERE action = 'update' OR summary ILIKE '%delete; -- drop%'",
    'SELECT s.d::date FROM generate_series(now() - interval \'7 days\', now(), interval \'1 day\') AS s(d)',
    'SELECT v.k FROM (VALUES (1), (2)) AS v(k)',
    "SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY total_seats) FROM licenses",
    "SELECT brand FROM assets WHERE status = 'In Stock' UNION ALL (SELECT brand FROM assets WHERE status = 'Assigned') ORDER BY brand",
    'SELECT asset_tag, at FROM asset_history ORDER BY at DESC',
    'SELECT CAST(total_seats AS numeric(10,2)) * 2 FROM licenses',
    "SELECT created_at::timestamp with time zone AT TIME ZONE 'Europe/Istanbul' FROM tickets",
    "SELECT string_agg(DISTINCT brand, ', ' ORDER BY brand) FROM assets",
    'SELECT brand FROM assets WHERE current_employee_id IS NOT DISTINCT FROM NULL',
    "SELECT a.brand FROM assets a JOIN maintenance m USING (id), teams t",
    "SELECT count(*) FROM ((SELECT id FROM teams) UNION (SELECT id FROM departments)) u",
    'SELECT EXISTS (SELECT 1 FROM tickets), ARRAY(SELECT id FROM teams), (ARRAY[1, 2])[1]',
    '(SELECT 1) UNION (SELECT 2)',
    'SELECT brand FROM assets ORDER BY brand COLLATE "C" DESC',
    "SELECT now() - interval '1' day + interval '2 hours'",
    'SELECT a.brand FROM (assets a CROSS JOIN teams t)',
    'SELECT 1 -- trailing note',
    'SELECT 1;',
  ];
  for (const sql of ok) {
    assert.doesNotThrow(() => validateSql(sql), sql);
    assert.deepEqual(confidentialResourcesTouched(sql), [], sql);
  }
});

test('the row limit is judged on the query, not on literals or comments', () => {
  assert.match(withLimit(validateSql("SELECT 'limit 5'")), /LIMIT 200$/);
  assert.match(withLimit(validateSql('SELECT 1 -- limit 5')), /LIMIT 200$/);
  assert.match(withLimit(validateSql('SELECT id FROM (SELECT id FROM teams LIMIT 5) t')), /LIMIT 200$/);
  assert.doesNotMatch(withLimit(validateSql('SELECT id FROM teams LIMIT 5 OFFSET 2')), /LIMIT 200/);
});
