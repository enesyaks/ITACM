'use strict';
/**
 * Reads what a failed delivery means: the real cause, whether trying again can
 * help, and whether the message may already have been accepted.
 */
const NETWORK = new Set(['ECONNECTION', 'ETIMEDOUT', 'EDNS', 'ESOCKET', 'ETLS', 'EPIPE', 'ECONNRESET',
  'ECONNREFUSED', 'ECONNABORTED', 'EHOSTUNREACH', 'EHOSTDOWN', 'ENETUNREACH', 'ENETDOWN', 'ENOTFOUND', 'EAI_AGAIN']);

/**
 * @param {Error} err       from nodemailer or the token / DNS step before it
 * @param {boolean} bodySent the whole message left before the failure
 * @returns {{code:string, temporary:boolean, unconfirmed:boolean, network:boolean}}
 */
function describe(err, bodySent = false) {
  const reply = Number(err && err.responseCode) || 0;
  const code = String((err && (err.originalCode || err.responseCode || err.code || err.status)) || 'SMTP').slice(0, 32);
  // The server answered: its word is final either way, and nothing was accepted.
  if (reply >= 400) return { code, temporary: reply < 500, unconfirmed: false, network: false };
  const certificate = /certificate|self[- ]signed|altname|ssl routines|tls_|unsupported protocol/i
    .test(`${(err && err.message) || ''} ${code}`) || /^(CERT|ERR_TLS|DEPTH_ZERO|UNABLE_TO)/.test(code);
  const network = !certificate && (NETWORK.has(err && err.code) || NETWORK.has(code));
  // Everything left and then the line went dead: it may have been delivered.
  if (bodySent) return { code, temporary: false, unconfirmed: true, network };
  return { code, temporary: network, unconfirmed: false, network };
}

module.exports = { describe };
