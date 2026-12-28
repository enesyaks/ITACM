'use strict';
/* What the server's mail records mean, in the reader's language. Shared by the
   outbox, the ticket activity list and the notifications. */

// code -> [icon, text key]
const MAIL_REASONS = {
  UNCONFIRMED: ['help', 'mail.err.unconfirmed'],
  NO_ACCESS: ['person_off', 'mail.err.noAccess'],
  EXPIRED: ['timer_off', 'mail.err.expired'],
  UNREADABLE: ['timer_off', 'mail.err.expired'],
  REFUSED: ['person_off', 'mail.err.refused'],
  DEFERRED: ['schedule', 'mail.err.deferred'],
  TAKEN: ['schedule', ''],
  'the recipient no longer has access': ['person_off', 'mail.err.noAccess'],
  'ticket notifications off': ['notifications_off', 'mail.err.off'],
  MICROSOFT_HOST: ['dns', 'srv.mail_microsoft_host'],
  'no smtp host': ['dns', 'mail.err.noServer'],
};

/** Explain a stored reason. An unknown one is shown as it is: it is the server's own words. */
function mailReason(reason) {
  const raw = String(reason || '').trim();
  const [, code, rest] = /^(UNCONFIRMED|REFUSED)(?: (.*))?$/.exec(raw) || [null, raw, ''];
  const known = Object.hasOwn(MAIL_REASONS, code) ? MAIL_REASONS[code] : null;
  if (!known) return { icon: 'error', text: raw, unconfirmed: false };
  const text = known[1] ? t(known[1]).replace('{n}', rest || '1') : '';
  // The technical cause of an unconfirmed delivery helps whoever checks the server.
  return { icon: known[0], unconfirmed: code === 'UNCONFIRMED',
    text: code === 'UNCONFIRMED' && rest && rest !== 'RESTART' ? `${text} (${rest})` : text };
}

const MAIL_TOPICS = { Reply: 'mail.topic.reply', 'Resolution notice': 'mail.topic.resolution', Notice: 'mail.topic.notice' };
const MAIL_EVENTS = {
  mail_delivered: ['mark_email_read', 'mail.state.delivered'],
  mail_queued: ['schedule', 'mail.state.queued'],
  mail_failed: ['error', 'mail.state.failed'],
};

/** A mail_* line of the ticket activity list, or null for any other activity. */
function mailActivity(action, detail) {
  const event = Object.hasOwn(MAIL_EVENTS, action) ? MAIL_EVENTS[action] : null;
  if (!event) return null;
  const raw = String(detail || '');
  const m = /^(Reply|Resolution notice|Notice) (?:delivered to|was NOT delivered to|to) (.+?)(?: is delayed and will be retried)?(?: \((.*)\))?$/.exec(raw);
  if (!m) return { icon: event[0], title: t(event[1]), text: raw };
  const why = mailReason(m[3]);
  return {
    icon: why.unconfirmed ? why.icon : event[0],
    title: `${t(MAIL_TOPICS[m[1]])}: ${t(why.unconfirmed ? 'mail.unconfirmed' : event[1])}`,
    text: [m[2] === 'the requester' ? '' : m[2], why.text].filter(Boolean).join(' · '),
  };
}

/** Title of a ticket_mail_failed notification: "TK-7 · Reply not delivered". */
function mailFailedTitle(title) {
  const m = /^(.*) · (Reply|Resolution notice|Notice) not delivered$/.exec(String(title || ''));
  return m ? `${m[1]} · ${t(MAIL_TOPICS[m[2]])}: ${t('mail.state.failed')}` : String(title || '');
}

if (typeof module !== 'undefined') module.exports = { mailReason, mailActivity, mailFailedTitle };
