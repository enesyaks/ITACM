'use strict';
// Seal the authenticator keys that older versions stored as plain text. SQL cannot
// do this: the key comes from JWT_SECRET, which never reaches the database.
// Safe to repeat: sealed values are skipped, and a value changed meanwhile is kept.
const { sealMfaSecret, MFA_PREFIX } = require('../../../utils/secretCrypto');

module.exports = async (client) => {
  for (const column of ['mfa_secret', 'mfa_pending_secret']) {
    const { rows } = await client.query(
      `SELECT id, ${column} AS plain FROM users WHERE ${column} <> '' AND NOT starts_with(${column}, $1)`, [MFA_PREFIX]);
    for (const { id, plain } of rows) {
      await client.query(`UPDATE users SET ${column} = $2 WHERE id = $1 AND ${column} = $3`, [id, sealMfaSecret(plain), plain]);
    }
  }
};
