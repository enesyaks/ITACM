/**
 * Reads one SELECT the way PostgreSQL does, for sqlGuard.
 *
 * Everything the guard decides — is this a single read-only statement, which
 * views does it touch, does it surface a cost column — has to be decided on the
 * same tokens the server will execute. Regular expressions over the raw text
 * could not do that: a comment marker inside a string literal hid the rest of the
 * query from them. So the text is tokenised first, and only then judged.
 *
 * It is a deliberately small dialect and it FAILS CLOSED: functions, types and
 * relations are allow-lists, and a construct this file does not know is refused,
 * never passed through. To support a new function, add it to FUNCTIONS after
 * checking that it cannot run SQL, change a setting, or read outside its arguments.
 */
'use strict';

const { HttpError } = require('../../utils/httpError');

const words = (s) => new Set(s.trim().split(/\s+/));

const FORBIDDEN = words(`
  insert update delete merge upsert into drop alter create truncate grant revoke comment copy call do
  vacuum analyze reindex cluster lock set reset show begin start commit rollback savepoint release
  execute prepare deallocate listen notify unlisten discard refresh import declare fetch move close
  attach detach`);

// Server metadata reachable without parentheses, or worth a clear message.
const SYSTEM = /^(pg_.*|information_schema|version|current_database|current_catalog|current_schemas?|current_user|session_user|system_user|current_role|current_setting|set_config|txid_current|inet_(server|client)_(addr|port)|lo_(import|export|get|put)|dblink.*)$/;

const KEYWORDS = words(`
  select from where group by having order limit offset window union intersect except all distinct
  on using join left right full inner outer cross natural lateral as and or not in is null true false
  between like ilike similar to escape case when then else end exists any some array row
  asc desc nulls first last over partition range rows groups unbounded preceding following current
  exclude ties no others filter within grouping sets rollup cube values with recursive materialized
  at zone symmetric for both leading trailing`);

// Keywords that end an operand: what follows them may be an alias, not a value.
const OPERAND_KEYWORDS = words('null true false end');
// Keywords an opening parenthesis may follow.
const PAREN_KEYWORDS = words(`
  select where by having limit offset all distinct on and or not in like ilike to escape when then else case
  exists any some array row over filter grouping sets rollup cube values between from is`);

const FUNCTIONS = words(`
  count sum avg min max string_agg array_agg bool_and bool_or every stddev stddev_pop stddev_samp
  variance var_pop var_samp corr percentile_cont percentile_disc mode
  json_agg jsonb_agg json_object_agg jsonb_object_agg
  row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value
  abs ceil ceiling floor round trunc sign sqrt power exp ln log mod div greatest least width_bucket random
  coalesce nullif cast
  lower upper initcap length char_length character_length trim btrim ltrim rtrim left right
  substring substr replace translate split_part concat concat_ws position strpos reverse lpad rpad
  regexp_replace regexp_match regexp_matches regexp_split_to_array regexp_split_to_table format starts_with
  ascii chr md5 to_char to_number to_date to_timestamp
  now age date date_trunc date_part date_bin extract make_date make_interval make_timestamp
  justify_days justify_hours justify_interval isfinite
  clock_timestamp statement_timestamp transaction_timestamp
  array_length cardinality array_to_string string_to_array array_position array_remove unnest generate_series
  to_json to_jsonb row_to_json json_build_object jsonb_build_object json_build_array jsonb_build_array
  json_array_length jsonb_array_length json_array_elements jsonb_array_elements
  json_array_elements_text jsonb_array_elements_text json_each jsonb_each json_each_text jsonb_each_text
  json_object_keys jsonb_object_keys json_typeof jsonb_typeof
  json_extract_path_text jsonb_extract_path_text`);

const TABLE_FUNCTIONS = words(`
  generate_series unnest regexp_split_to_table regexp_matches
  json_array_elements jsonb_array_elements json_array_elements_text jsonb_array_elements_text
  json_each jsonb_each json_each_text jsonb_each_text json_object_keys jsonb_object_keys`);

// Functions whose own argument syntax contains the word FROM.
const FROM_ARGUMENT = words('extract substring trim');

const TYPES = words(`
  int int2 int4 int8 integer smallint bigint numeric decimal real float float4 float8 double
  text varchar char character bpchar bool boolean date time timetz timestamp timestamptz interval
  uuid json jsonb`);
const LITERAL_TYPES = words('date time timetz timestamp timestamptz interval');

const bad = (msg) => HttpError.badRequest(msg);

/* ------------------------------- tokens ------------------------------- */

const IDENT_START = /[A-Za-z_\u0080-\uffff]/;
const IDENT_PART = /[A-Za-z0-9_\u0080-\uffff]/;
const OPERATOR = /[-+*/<>=~!@#%^&|?]/;
// PostgreSQL folds unquoted names in ASCII only; toLowerCase() would also fold
// look-alikes such as the Kelvin sign onto a plain letter.
const fold = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * @returns {{ tokens: {t:string, v:string}[], text: string }} t is one of
 * word | name (quoted identifier) | string | number | op | punct. `text` is the
 * input with every comment replaced by a space, and is what gets executed.
 */
function tokenize(raw) {
  const s = String(raw || '');
  const tokens = [];
  let text = '';
  let i = 0;
  const push = (t, v, end) => {
    tokens.push({ t, v });
    text += s.slice(i, end);
    i = end;
  };
  while (i < s.length) {
    const c = s[i];
    const two = s.slice(i, i + 2);
    if (/[ \t\n\r\f\v]/.test(c)) { text += c; i += 1; continue; }

    if (two === '--') {
      while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i += 1; // CR ends it too
      text += ' ';
      continue;
    }
    if (two === '/*') { // these nest
      let depth = 1;
      i += 2;
      while (depth > 0) {
        if (i >= s.length) throw bad('Query has an unterminated comment');
        const pair = s.slice(i, i + 2);
        if (pair === '/*') { depth += 1; i += 2; } else if (pair === '*/') { depth -= 1; i += 2; } else i += 1;
      }
      text += ' ';
      continue;
    }

    if (c === "'" || c === '"') {
      let j = i + 1;
      let v = '';
      for (;;) {
        if (j >= s.length) throw bad('Query has an unterminated quote');
        if (s[j] === c) {
          if (s[j + 1] !== c) break;
          j += 1;
        }
        v += s[j];
        j += 1;
      }
      if (v.includes('\0') || (c === '"' && !v)) throw bad('Query contains an unsupported name');
      push(c === '"' ? 'name' : 'string', v, j + 1);
      continue;
    }
    if (c === '$') {
      const tag = /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.exec(s.slice(i));
      if (!tag) throw bad('Query contains an unsupported character: $');
      const end = s.indexOf(tag[0], i + tag[0].length);
      if (end < 0) throw bad('Query has an unterminated quote');
      push('string', s.slice(i + tag[0].length, end), end + tag[0].length);
      continue;
    }

    if (IDENT_START.test(c)) {
      let j = i + 1;
      while (j < s.length && IDENT_PART.test(s[j])) j += 1;
      const v = fold(s.slice(i, j));
      // E'', B'', X'', N'' and U&'' / U&"" have their own escape rules.
      if (s[j] === '$' || (s[j] === "'" && /^[ebxn]$/.test(v)) || (v === 'u' && /^&['"]/.test(s.slice(j)))) {
        throw bad('Query uses an unsupported literal form');
      }
      push('word', v, j);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1] || ''))) {
      const m = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][-+]?[0-9]+)?/.exec(s.slice(i))[0];
      if (/[A-Za-z0-9_$.\u0080-\uffff]/.test(s[i + m.length] || '')) throw bad('Query contains an unsupported number');
      push('number', m, i + m.length);
      continue;
    }
    if (OPERATOR.test(c)) {
      let j = i;
      while (j < s.length && OPERATOR.test(s[j]) && !['--', '/*'].includes(s.slice(j, j + 2))) j += 1;
      push('op', s.slice(i, j), j);
      continue;
    }
    if (two === '::') { push('punct', '::', i + 2); continue; }
    if ('()[],.;:'.includes(c)) { push('punct', c, i + 1); continue; }
    throw bad(`Query contains an unsupported character: ${JSON.stringify(c)}`);
  }
  if (tokens.length && tokens[tokens.length - 1].v === ';' && tokens[tokens.length - 1].t === 'punct') {
    tokens.pop(); // one trailing semicolon is fine
    text = text.replace(/;\s*$/, '');
  }
  return { tokens, text: text.trim() };
}

/** Every identifier in the query, quoted or not, lower-cased. Never literals. */
function identifiers(tokens) {
  return new Set(tokens.filter((k) => k.t === 'word' || k.t === 'name').map((k) => k.v.toLowerCase()));
}

/* ------------------------------ structure ------------------------------ */

/**
 * Walk the statement, refusing anything outside the dialect.
 *
 * @param {{t:string,v:string}[]} tokens
 * @param {{has:(name:string)=>boolean}} views names readable in the ai schema
 * @returns {{ ranges: Map<string,Set<string>>, bare: string[], qualified: [string,string][], wildcard: boolean, limited: boolean }}
 *   ranges: name usable in the query -> views it stands for;
 *   bare: unqualified names used as a value (a range name here is a whole row);
 *   qualified: [range, column] pairs; limited: the outer query has its own LIMIT.
 */
function analyze(tokens, views) {
  const ranges = new Map();
  const bare = [];
  const qualified = [];
  const ctes = new Set();
  let wildcard = false;
  let limited = false;

  const newFrame = (kind, extra = {}) => ({ kind, clause: 'start', aliases: new Set(), ...extra });
  const stack = [newFrame('query', { top: true })];
  let i = 0;
  const at = (n = 0) => tokens[i + n] || { t: 'end', v: '' };
  const isP = (k, v) => k.t === 'punct' && k.v === v;
  const isW = (k, v) => k.t === 'word' && k.v === v;
  const isName = (k) => k.t === 'name' || (k.t === 'word' && !KEYWORDS.has(k.v));
  const describe = (k) => (k.t === 'end' ? 'end of query' : k.v.slice(0, 40));
  const unsupported = (k = at()) => bad(`Unsupported SQL near "${describe(k)}"`);

  /** Does the token before `i` complete a value? Then a name here is an alias. */
  function afterOperand() {
    const p = at(-1);
    if (['name', 'string', 'number'].includes(p.t)) return true;
    if (p.t === 'word') return !KEYWORDS.has(p.v) || OPERAND_KEYWORDS.has(p.v) || isP(at(-2), '.');
    return isP(p, ')') || isP(p, ']');
  }

  function parseType() {
    const k = at();
    if (k.t !== 'word' || !TYPES.has(k.v)) throw bad(`Query uses a blocked type: ${describe(k)}`);
    i += 1;
    if (k.v === 'double') { if (!isW(at(), 'precision')) throw unsupported(); i += 1; }
    if (k.v === 'character' && isW(at(), 'varying')) i += 1;
    if (isP(at(), '(')) {
      i += 1;
      while (at().t === 'number' || isP(at(), ',')) i += 1;
      if (!isP(at(), ')')) throw unsupported();
      i += 1;
    }
    if ((k.v === 'time' || k.v === 'timestamp') && ['with', 'without'].includes(at().v)
      && isW(at(1), 'time') && isW(at(2), 'zone')) i += 3;
    while (isP(at(), '[') && isP(at(1), ']')) i += 2;
  }

  /** `(a, b, c)` — plain names only. */
  function parseColumnList() {
    i += 1;
    for (;;) {
      if (!isName(at())) throw unsupported();
      i += 1;
      if (isP(at(), ')')) { i += 1; return; }
      if (!isP(at(), ',')) throw unsupported();
      i += 1;
    }
  }

  /** At a CTE name: consume `name [(cols)] AS [[NOT] MATERIALIZED] (`. */
  function parseCteHead() {
    const name = at();
    if (!isName(name) || SYSTEM.test(name.v.toLowerCase())) throw unsupported();
    ctes.add(name.v);
    i += 1;
    if (isP(at(), '(')) parseColumnList();
    if (!isW(at(), 'as')) throw unsupported();
    i += 1;
    if (isW(at(), 'not')) i += 1;
    if (isW(at(), 'materialized')) i += 1;
    if (!isP(at(), '(')) throw unsupported();
    i += 1;
    stack.push(newFrame('query'));
  }

  function addRange(name, view) {
    if (!ranges.has(name)) ranges.set(name, new Set());
    if (view) ranges.get(name).add(view);
  }

  /** FROM clause, where a relation is expected. */
  function parseRelation(f) {
    if (isW(at(), 'lateral')) i += 1;
    if (isP(at(), '(')) {
      i += 1;
      f.item = { kind: 'paren' };
      f.expect = false;
      stack.push(newFrame('query', { nested: f.item }));
      return;
    }
    const k = at();
    if (!isName(k) && !isP(at(1), '(')) throw unsupported();
    if (isP(at(1), '(')) {
      if (!TABLE_FUNCTIONS.has(k.v)) throw bad(`Query uses a blocked function: ${describe(k)}`);
      i += 2;
      f.item = { kind: 'function' };
      f.expect = false;
      stack.push(newFrame('call', { fn: k.v }));
      return;
    }
    let name = k;
    i += 1;
    if (isP(at(), '.')) {
      if (k.v !== 'ai') throw bad(`Query references a blocked schema: ${describe(k)}`);
      name = at(1);
      i += 2;
      if (!['word', 'name'].includes(name.t) || !views.has(name.v) || isP(at(), '.') || isP(at(), '(')) {
        throw bad(`Query references a blocked relation: ${describe(name)}`);
      }
    } else if (!views.has(name.v) && !ctes.has(name.v)) {
      throw bad(`Query references a blocked relation: ${describe(name)}`);
    }
    const view = views.has(name.v) ? name.v : null;
    addRange(name.v, view);
    f.item = { kind: 'relation', view };
    f.expect = false;
  }

  /** FROM clause, right after a relation: optional alias and column list. */
  function parseAlias(f) {
    const { item } = f;
    f.item = null;
    const explicit = isW(at(), 'as');
    if (explicit) i += 1;
    if (!isName(at())) {
      if (explicit) throw unsupported();
      return;
    }
    const alias = at().v;
    // A name that is also a keyword would be misread wherever it is used later.
    if (KEYWORDS.has(alias)) throw unsupported();
    // An alias over a whole join would stand for every row in it.
    if (item.kind === 'paren' || item.kind === 'join') throw unsupported();
    addRange(alias, item.view);
    i += 1;
    if (!isP(at(), '(')) return;
    // `assets AS a(x, y)` renames columns by position, so a cost column would no
    // longer be named anywhere. Only allowed where the source is itself checked.
    if (item.kind !== 'function' && item.kind !== 'query') throw unsupported();
    parseColumnList();
  }

  function toClause(f, clause) {
    f.clause = clause;
    f.expect = clause === 'from';
    f.item = null;
    i += 1;
  }

  /** Keywords that move a query frame along. Returns true when consumed. */
  function clauseKeyword(f, w) {
    if (f.kind === 'group' && f.first && ['select', 'with', 'values'].includes(w)) f.kind = 'query';
    if (f.kind === 'group' && f.sub && ['union', 'intersect', 'except', 'order', 'limit', 'offset'].includes(w)) f.kind = 'query';
    if (f.kind !== 'query') {
      if (w === 'from') {
        if (f.kind === 'call' && FROM_ARGUMENT.has(f.fn) && !f.from) { f.from = true; i += 1; return true; }
        throw unsupported();
      }
      if (['select', 'with', 'values', 'where', 'union', 'intersect', 'except', 'having', 'limit', 'offset', 'window', 'join'].includes(w)) {
        if (w === 'where' && f.filter && f.first) return false;
        throw unsupported();
      }
      return false;
    }
    switch (w) {
      case 'select':
      case 'values':
        if (f.clause !== 'start' && f.clause !== 'with') throw unsupported();
        if (f.nested) f.nested.kind = 'query';
        toClause(f, w);
        return true;
      case 'with':
        if (f.clause !== 'start' || !f.first) throw unsupported();
        if (f.nested) f.nested.kind = 'query';
        toClause(f, 'with');
        if (isW(at(), 'recursive')) i += 1;
        parseCteHead();
        return true;
      case 'from':
        if (f.clause !== 'select') throw unsupported();
        toClause(f, 'from');
        return true;
      case 'union':
      case 'intersect':
      case 'except':
        if (f.nested) f.nested.kind = 'query';
        toClause(f, 'start');
        f.setOp = true;
        if (isW(at(), 'all') || isW(at(), 'distinct')) i += 1;
        return true;
      case 'where':
      case 'having':
      case 'window':
        toClause(f, w);
        return true;
      case 'group':
      case 'order':
        if (!isW(at(1), 'by')) throw unsupported();
        toClause(f, w);
        i += 1;
        return true;
      case 'limit':
        if (f.top) limited = true;
        toClause(f, w);
        return true;
      case 'offset':
        toClause(f, w);
        return true;
      default:
        return false;
    }
  }

  function openParen(f) {
    const p = at(-1);
    let frame;
    if (f.clause === 'start' && f.kind === 'query') {
      frame = newFrame('query');
      f.clause = 'body';
    } else if (p.t === 'word' && !isP(at(-2), '.') && PAREN_KEYWORDS.has(p.v)) {
      frame = newFrame('group', { filter: p.v === 'filter' });
    } else if (f.clause === 'window' && isW(p, 'as')) {
      frame = newFrame('group');
    } else if (p.t === 'word' && p.v === 'group' && isW(at(-2), 'within')) {
      frame = newFrame('group');
    } else if (p.t === 'op' || isP(p, '(') || isP(p, ',') || isP(p, '[')) {
      frame = newFrame('group');
    } else throw unsupported(p.t === 'end' ? at() : p);
    f.sub = true;
    i += 1;
    stack.push(frame);
  }

  while (i < tokens.length) {
    const f = stack[stack.length - 1];
    const k = at();
    f.first = f.first === undefined;

    if (k.t === 'word' && !isP(at(-1), '.') && FORBIDDEN.has(k.v)) {
      throw bad(`Query contains a forbidden keyword: ${k.v}`);
    }
    if ((k.t === 'word' || k.t === 'name') && SYSTEM.test(k.v.toLowerCase())) {
      throw bad('Query references a blocked system catalog or server-metadata function');
    }

    // --- places with their own grammar ---
    if (f.kind === 'query' && f.clause === 'start') {
      // `FROM (a JOIN b ON …)`: a parenthesised join, not a sub-query.
      const isQuery = k.t === 'word' && ['select', 'with', 'values'].includes(k.v);
      if (f.nested && f.first && !isQuery) {
        if (!isP(k, '(')) f.nested.kind = 'join';
        f.clause = 'from';
        f.expect = true;
      } else if (!isQuery && !isP(k, '(')) {
        throw bad('Only read-only SELECT / WITH queries are allowed');
      }
    }
    if (f.kind === 'query' && f.clause === 'from') {
      if (f.expect) { parseRelation(f); continue; }
      if (f.item) {
        const before = i;
        parseAlias(f);
        if (i > before) continue;
      }
    }
    if (f.kind === 'query' && f.clause === 'with' && isP(k, ',')) { i += 1; parseCteHead(); continue; }

    // --- punctuation ---
    if (isP(k, '(')) {
      if (f.kind === 'query' && f.clause === 'from') throw unsupported();
      openParen(f);
      continue;
    }
    if (isP(k, ')')) {
      if (stack.length === 1 || f.kind === 'bracket') throw bad('Query has unbalanced parentheses');
      if (f.kind === 'query' && (f.clause === 'start' || f.expect)) throw unsupported();
      stack.pop();
      i += 1;
      continue;
    }
    if (isP(k, '[')) { stack.push(newFrame('bracket')); i += 1; continue; }
    if (isP(k, ']')) {
      if (f.kind !== 'bracket') throw bad('Query has unbalanced brackets');
      stack.pop();
      i += 1;
      continue;
    }
    if (isP(k, ';')) throw bad('Only a single statement is allowed');
    if (isP(k, '::')) { i += 1; parseType(); continue; }
    if (isP(k, ':') && f.kind !== 'bracket') throw unsupported();
    if (isP(k, ',')) {
      if (f.kind === 'query' && (f.clause === 'from' || f.clause === 'on')) toClause(f, 'from');
      else i += 1;
      continue;
    }

    // --- operators: a `*` with no value on one side of it expands columns ---
    if (k.t === 'op') {
      if (k.v.startsWith('*')) {
        const n = at(1);
        const next = ['string', 'number', 'op', 'name'].includes(n.t) || isP(n, '(')
          || (n.t === 'word' && (!KEYWORDS.has(n.v) || ['case', 'null', 'array', 'left', 'right'].includes(n.v)));
        const countAll = f.kind === 'call' && f.fn === 'count' && isP(at(-1), '(') && isP(n, ')');
        if (!countAll && !(afterOperand() && next)) wildcard = true;
      }
      i += 1;
      continue;
    }

    if (k.t === 'word' || k.t === 'name') {
      // After a dot any word is a column name.
      if (isP(at(-1), '.')) {
        if (isP(at(1), '(')) throw bad(`Query uses a blocked function: ${describe(k)}`);
        const q = at(-2);
        if (q.t === 'word' || q.t === 'name') qualified.push([q.v, k.v]);
        i += 1;
        continue;
      }
      // After AS: a type inside CAST, otherwise an output alias.
      if (isW(at(-1), 'as') && !(f.kind === 'query' && f.clause === 'window')) {
        if (f.kind === 'call' && f.fn === 'cast') { parseType(); continue; }
        f.aliases.add(k.v);
        i += 1;
        if (isP(at(), '(') || isP(at(), '.')) throw unsupported();
        continue;
      }
      const keywordOnly = k.t === 'word' && KEYWORDS.has(k.v) && !FUNCTIONS.has(k.v);
      if (isP(at(1), '(') && !keywordOnly) {
        if (!FUNCTIONS.has(k.v) || afterOperand()) throw bad(`Query uses a blocked function: ${describe(k)}`);
        i += 2;
        stack.push(newFrame('call', { fn: k.v }));
        continue;
      }
    }

    if (k.t === 'word' && KEYWORDS.has(k.v)) {
      // IS [NOT] DISTINCT FROM is an operator, not a FROM clause.
      if (k.v === 'distinct' && isW(at(1), 'from')
        && (isW(at(-1), 'is') || (isW(at(-1), 'not') && isW(at(-2), 'is')))) { i += 2; continue; }
      if (k.v === 'group' && isW(at(-1), 'within')) { i += 1; continue; }
      if (clauseKeyword(f, k.v)) continue;
      if (f.kind === 'query' && (f.clause === 'from' || f.clause === 'on')) {
        if (k.v === 'join') { toClause(f, 'from'); continue; }
        if (f.clause === 'from') {
          if (k.v === 'on') { toClause(f, 'on'); continue; }
          if (k.v === 'using' && isP(at(1), '(')) { i += 1; parseColumnList(); continue; }
          if (!['left', 'right', 'full', 'inner', 'outer', 'cross', 'natural'].includes(k.v)) throw unsupported();
        }
      }
      i += 1;
      continue;
    }

    if (f.kind === 'query' && ['from', 'start', 'body', 'with'].includes(f.clause)) throw unsupported();

    if (k.t === 'word' || k.t === 'name') {
      if (at(1).t === 'string') { // date '2026-01-01'
        if (k.t !== 'word' || !LITERAL_TYPES.has(k.v) || afterOperand()) throw unsupported();
        i += 2;
        continue;
      }
      if (isW(k, 'user')) throw bad('Query references a blocked server-metadata function');
      if (isW(k, 'collate') && afterOperand() && at(1).t === 'name') { i += 2; continue; }
      if (afterOperand()) { // SELECT count(*) total
        // Nothing may follow an alias directly. If a value does, `k` is really an
        // operator word this file does not know, and that value would go unchecked.
        const n = at(1);
        if (isName(n) || ['string', 'number'].includes(n.t) || isP(n, '(')) throw unsupported();
        f.aliases.add(k.v);
      }
      else if (!isP(at(1), '.')) {
        // ORDER BY <output alias> is the alias, even when a table has that name.
        const next = at(1);
        const wholeKey = (isW(at(-1), 'by') || isP(at(-1), ','))
          && (next.t === 'end' || isP(next, ',') || isP(next, ')')
            || (next.t === 'word' && ['asc', 'desc', 'nulls', 'limit', 'offset'].includes(next.v)));
        if (!(f.kind === 'query' && f.clause === 'order' && wholeKey && f.aliases.has(k.v))) bare.push(k.v);
      }
    }
    i += 1;
  }

  const last = stack[0];
  if (stack.length > 1) throw bad('Query has unbalanced parentheses');
  if (last.clause === 'start' || last.clause === 'with' || last.expect) throw bad('SQL is incomplete');
  return { ranges, bare, qualified, wildcard, limited };
}

module.exports = { tokenize, identifiers, analyze };
