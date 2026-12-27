'use strict';
/**
 * Who may still receive a mail, asked at the moment it is sent.
 *
 * A mail can leave hours after it was written (a retry), and the people it was
 * written for change in between: an agent loses the desk role, a ticket gets
 * another requester, an approval is decided. `message.audience` names the rule;
 * a message without one is not restricted.
 */
const { query } = require('./pool');

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

const USER = `SELECT id AS uid, email, role, permission_group_id AS "permissionGroupId",
  custom_constraints AS "customConstraints", status FROM users`;

/** The same question GET /api/tickets/:id asks before it answers. */
async function mayRead(user, resource) {
  return !!user && user.status === 'Active'
    && require('./permissionService').checkPermission(user, resource, 'read');
}

async function userMayReadTickets(userId) {
  if (!userId) return false;
  return mayRead((await query(USER + ' WHERE id = $1', [userId])).rows[0], 'ticket');
}

/** Address on file for the requester: the employee's, else the one that wrote in. */
async function ticketRequesterEmail(ticketId) {
  const { rows } = await query(
    `SELECT CASE WHEN t.requester_employee_id IS NULL THEN t.requester_email ELSE e.email END AS email
       FROM tickets t LEFT JOIN employees e ON e.id = t.requester_employee_id WHERE t.id = $1`, [ticketId]
  );
  return (rows[0] && rows[0].email) || null;
}

/**
 * Addresses that belong to an account are held to that account's permissions.
 * One that belongs to nobody is a mailbox the Owner configured, and stays.
 */
async function readers(addresses, resource) {
  const out = [];
  for (const address of addresses) {
    const { rows } = await query(USER + ' WHERE lower(email) = lower($1)', [String(address).trim()]);
    if (!rows.length || await mayRead(rows[0], resource)) out.push(address);
  }
  return out;
}

async function pendingApprovers(addresses, approvalId) {
  const { rows } = await query(
    `SELECT e.email FROM approval_requests r JOIN employees e ON e.id = r.approver_employee_id
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(r.step_state) = 'array' THEN r.step_state ELSE '[]'::jsonb END) s
           WHERE s->>'status' = 'pending' AND s->>'employeeId' = e.id::text)
      WHERE r.id = $1 AND r.status = 'pending'`, [approvalId]
  );
  return addresses.filter((a) => rows.some((r) => same(r.email, a)));
}

/** @returns {Promise<string[]>} the recipients of `message` who may have it now */
async function allowed(message) {
  const list = (Array.isArray(message.to) ? message.to : [message.to]).filter(Boolean);
  const rule = message.audience;
  if (!rule) return list;
  if (rule.kind === 'user') {
    const user = (await query(USER + ' WHERE id = $1', [rule.userId])).rows[0];
    return await mayRead(user, 'ticket') ? list.filter((a) => same(a, user.email)) : [];
  }
  if (rule.kind === 'requester') {
    const email = await ticketRequesterEmail(rule.ticketId);
    return list.filter((a) => same(a, email));
  }
  if (rule.kind === 'readers') return readers(list, rule.resource);
  if (rule.kind === 'approver') return pendingApprovers(list, rule.approvalId);
  return []; // an unknown rule must not fall open
}

module.exports = { allowed, readers, userMayReadTickets, ticketRequesterEmail };
