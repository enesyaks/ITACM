/**
 * Drives the real Express app over loopback with signed-in callers.
 * Every credential made here is invented and lives in the scratch database.
 */
'use strict';
const jwt = require('jsonwebtoken');
const db = require('./db');

let seq = 0;

/** Call after db.setup(). */
async function startApp() {
  const { query } = require('../../../src/providers/postgres/pool');
  const config = require('../../../src/config');
  const server = require('../../../src/app').createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  /** A session for an existing users row. */
  const session = (row) => jwt.sign(
    { sub: row.id, email: row.email, role: row.role, jti: require('node:crypto').randomUUID() },
    config.jwtSecret, { expiresIn: '1h', issuer: 'itacm', algorithm: 'HS256' }
  );

  /** A user with an employee twin. Owners get MFA so the enrolment gate stays out of the way. */
  const login = async (role, { groupId = null, managerId = null, passwordHash = 'not-a-real-hash', employee = true } = {}) => {
    seq += 1;
    const email = `qa_${role.toLowerCase()}_${Date.now()}_${seq}@test.local`;
    const emp = employee ? await db.makeEmployee({ email }) : null;
    if (managerId) await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [emp.id, managerId]);
    const { rows: [u] } = await query(
      `INSERT INTO users (username, email, password_hash, role, permission_group_id, mfa_enabled)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, username, email, role`,
      [`qa_${role}_${seq}`, email, passwordHash, role, groupId, role === 'Owner']
    );
    return { id: u.id, user: { uid: u.id, id: u.id, username: u.username, email, role }, email, emp, token: session(u) };
  };

  /** A custom permission group. entries: [resource, action, constraintType?, constraintValue?] */
  const group = async (entries = []) => {
    seq += 1;
    const { rows: [g] } = await query(
      'INSERT INTO permission_groups (name, description, is_system) VALUES ($1, $2, false) RETURNING id',
      [`QA group ${Date.now()} ${seq}`, 'test']
    );
    for (const [resource, action, type = null, value = null] of entries) {
      await query(
        `INSERT INTO permission_entries (group_id, resource, action, constraint_type, constraint_value)
         VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [g.id, resource, action, type, value == null ? null : JSON.stringify(value)]
      );
    }
    return g.id;
  };

  /** Returns { status, body }. `who` is a login() result, { apiKey } or null. */
  const call = async (who, method, path, body) => {
    const headers = {};
    if (who && who.token) headers.authorization = `Bearer ${who.token}`;
    if (who && who.apiKey) headers['x-api-key'] = who.apiKey;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    return { status: res.status, body: parsed };
  };

  return { base, call, login, group, query, close: () => new Promise((r) => server.close(r)) };
}

module.exports = { startApp };
