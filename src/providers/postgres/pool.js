const { Pool, Client } = require('pg');
const config = require('../../config');

function sslConfig() {
  if (!config.pgSsl) return undefined;
  if (config.pgSslInsecure) {
    console.warn('[pool] PGSSL_INSECURE=true — TLS certificate verification is disabled');
    return { rejectUnauthorized: false };
  }
  // Default: verify server cert (use NODE_EXTRA_CA_CERTS or system trust store).
  return { rejectUnauthorized: true };
}

// Gives up on a connection that is never completed. Set on the client: the pool's
// own option would also refuse requests that only wait for a free connection.
class BoundedClient extends Client {
  constructor(options) { super({ ...options, connectionTimeoutMillis: 10000 }); }
}

const connection = { connectionString: config.databaseUrl, ssl: sslConfig() };
const pool = new Pool({ ...connection, Client: BoundedClient, max: 10 });

// Without this, an error on an idle client (DB restart, network blip) is emitted
// as an 'error' event on the pool with no listener → unhandled → process crash.
// Log it instead; the pool discards the bad client and hands out a fresh one.
pool.on('error', (err) => {
  console.error('[pool] idle client error:', err.message);
});

const query = (text, params) => pool.query(text, params);

/** True if a DB error is an authentication failure (wrong POSTGRES_PASSWORD). */
const isAuthError = (err) => err && (err.code === '28P01' || /password authentication failed/i.test(err.message || ''));

const PROBE_MS = 2000;
let probing = null;

/** Ask on a connection of its own, for when the pool has none to give. */
async function askOutsidePool() {
  const client = new Client({ ...connection, connectionTimeoutMillis: PROBE_MS, query_timeout: PROBE_MS });
  client.on('error', () => {});
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch (err) {
    // "Too many clients" is an answer: the DB is busy, not frozen.
    if (err.code !== '53300') throw err;
  } finally {
    client.end().catch(() => {});
  }
}

const poolIsFull = () => pool.idleCount + pool.options.max - pool.totalCount <= pool.waitingCount;

/** Throws unless the DB answers within `timeoutMs`. A frozen DB takes connections
 *  and never replies, so callers at the same moment share one query, and that
 *  query's connection is closed when it runs out of time. A full pool is not an
 *  outage, so the question never waits for a free connection. */
async function probe(timeoutMs = PROBE_MS) {
  probing ||= (poolIsFull() ? askOutsidePool() : pool.query({ text: 'SELECT 1', query_timeout: PROBE_MS }))
    .finally(() => { probing = null; });
  let timer;
  try {
    await Promise.race([
      probing,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('the database did not answer in time')), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Lightweight liveness probe for the health endpoint: true or false, never throws. */
const ping = (timeoutMs) => probe(timeoutMs).then(() => true, () => false);

/** BEGIN/COMMIT/ROLLBACK wrapper — the Postgres equivalent of firestore.runTransaction(). */
async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, withTransaction, probe, ping, isAuthError };
