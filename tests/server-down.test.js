/** Card 025: a database that is away for a moment is told as such, in the reader's language, and signs nobody out. */
process.env.JWT_SECRET ||= 'test-only-secret-at-least-32-characters-long';
process.env.DATABASE_URL ||= 'postgres://nobody@127.0.0.1:1/none';
const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../public/js/i18n');
const { authProvider } = require('../src/providers');
const { authenticate, requirePermission } = require('../src/middleware/auth');
const { errorHandler } = require('../src/middleware/errorHandler');

const LANGS = ['en', 'tr', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ru', 'ar', 'ja'];
const away = [
  Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), { code: 'ECONNREFUSED' }),
  Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' }),
  Object.assign(new Error('sorry, too many clients already'), { code: '53300' }),
  new Error('Connection terminated unexpectedly'),
];

/** What the browser would get for an error. */
function answer(err) {
  const log = console.error;
  console.error = () => {};
  const out = {};
  const res = { status(code) { out.status = code; return res; }, json(body) { out.body = body; return res; } };
  try { errorHandler(err, {}, res, () => {}); } finally { console.error = log; }
  return out;
}

test('025: a database that is away answers 503 with a code and leaks no address', () => {
  for (const err of away) {
    const { status, body } = answer(err);
    assert.equal(status, 503, err.message);
    assert.equal(body.details.code, 'unavailable');
    assert.doesNotMatch(JSON.stringify(body), /10\.0\.0\.5|terminat|clients/);
  }
  const bug = answer(new TypeError('x is not a function'));
  assert.equal(bug.status, 500);
  assert.equal(bug.body.details.code, 'internal');
});

test('025: both sentences exist in twelve languages', () => {
  for (const key of ['srv.unavailable', 'srv.internal']) {
    const all = LANGS.map((lang) => text(key, lang));
    assert.ok(!all.includes(key), key);
    assert.equal(new Set(all).size, LANGS.length, key);
  }
});

test('025: an outage during the session check is not an invalid session', async (t) => {
  for (const err of [...away, new Error('anything else')]) {
    t.mock.method(authProvider, 'verifyToken', async () => { throw err; });
    let passed;
    await authenticate({ headers: { authorization: 'Bearer x' } }, {}, (e) => { passed = e; });
    assert.equal(answer(passed).status, away.includes(err) ? 503 : 401, err.message);
    t.mock.restoreAll();
  }
});

test('025: an outage during a permission check is not a missing permission', async (t) => {
  t.mock.method(require('../src/providers/postgres/pool').pool, 'query', async () => { throw away[0]; });
  let passed;
  await requirePermission('asset', 'read')({ user: { uid: 'u', role: 'Viewer', permissionGroupId: 'g' }, headers: {}, params: {}, query: {} }, {}, (e) => { passed = e; });
  assert.equal(answer(passed).status, 503);
});
