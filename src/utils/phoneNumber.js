/**
 * Phone numbers of mobile lines.
 *
 * A number is stored the way it was typed; `phoneKey` is what makes two
 * spellings the same line.
 */
'use strict';
const { HttpError } = require('./httpError');

/** Trimmed, without the invisible direction marks that phones add when copying a contact. */
const cleanPhone = (raw) => String(raw).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
  .replace(/\s+/g, ' ').trim();

/**
 * Digits with the country code. Numbers written the national way are read as
 * Turkish, as the line list already does when it formats them.
 */
function phoneKey(raw) {
  const s = cleanPhone(raw);
  const digits = s.replace(/\D/g, '');
  const abroad = s.startsWith('+') || digits.startsWith('00');
  const full = digits.replace(/^00/, '');
  const turkish = (abroad ? /^900?([2-58]\d{9})$/ : /^(?:900?|0)?([2-58]\d{9})$/).exec(full);
  return turkish ? '90' + turkish[1] : full;
}

/** The number to store, or 400. E.164 allows 15 digits; 7 is a short national number (444 12 34). */
function parsePhone(raw) {
  const s = typeof raw === 'string' ? cleanPhone(raw) : '';
  if (!s) throw HttpError.badRequest('phoneNumber is required');
  const digits = s.replace(/\D/g, '').replace(/^00/, '').length;
  if (!/^\+?[\d\s().\-/]+$/.test(s) || digits < 7 || digits > 15) {
    throw HttpError.badRequest('phoneNumber must be a phone number, for example +90 5xx xxx xx xx', { code: 'phone_invalid' });
  }
  return s;
}

module.exports = { cleanPhone, phoneKey, parsePhone };
