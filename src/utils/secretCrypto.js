/** Encrypt app secrets at rest (SMTP passwords) with a key derived from JWT_SECRET. */
const crypto = require('crypto');
const config = require('../config');

const PREFIX = 'enc:v1:';

function derivedKey() {
  return crypto.createHash('sha256').update(String(config.jwtSecret || ''), 'utf8').digest();
}

function seal(text, prefix, key) {
  if (!text) return '';
  if (text.startsWith(prefix)) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return prefix + Buffer.concat([iv, tag, enc]).toString('base64url');
}

function open(text, prefix, key) {
  if (!text) return '';
  if (!text.startsWith(prefix)) return text; // legacy plaintext until next save
  try {
    const buf = Buffer.from(text.slice(prefix.length), 'base64url');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

const encryptSecret = (plain) => seal(String(plain || ''), PREFIX, derivedKey());
const decryptSecret = (stored) => open(String(stored || ''), PREFIX, derivedKey());

// Authenticator keys get a key of their own, so opening one kind of secret opens no other.
const MFA_PREFIX = 'enc:mfa1:';
function mfaKey() {
  if (!config.jwtSecret) throw new Error('JWT_SECRET is required to protect authenticator keys');
  return Buffer.from(crypto.hkdfSync('sha256', config.jwtSecret, '', 'itacm-mfa-v1', 32));
}
const sealMfaSecret = (plain) => seal(String(plain || ''), MFA_PREFIX, mfaKey());
/** '' when the value was sealed with another JWT_SECRET. */
const openMfaSecret = (stored) => open(String(stored || ''), MFA_PREFIX, mfaKey());

module.exports = { encryptSecret, decryptSecret, PREFIX, sealMfaSecret, openMfaSecret, MFA_PREFIX };
