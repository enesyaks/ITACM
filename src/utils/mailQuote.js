/**
 * Trim the conversation a reply carries back with it.
 *
 * Every mail client answers by quoting what it is answering: Gmail prefixes the
 * original with '>' under a "… tarihinde şunu yazdı:" line, Outlook draws a rule
 * of underscores and repeats the headers, older clients write
 * "-----Original Message-----". Left alone, each reply on a ticket pastes the
 * whole thread again — so the third reply contains the second, which contains
 * the first, and the worklog becomes unreadable while the desk's own footer and
 * logo alt-text pile up inside it.
 *
 * Nothing here guesses at meaning: every rule keys on a structural marker a
 * client wrote, never on what the person said. And the trim is refused when it
 * would leave nothing behind, because a mangled reply is worse than a long one —
 * the caller then keeps the original text and a human decides.
 *
 * Pure — no IMAP, no DB — so the shapes real clients produce can be pinned in
 * tests.
 */

const SEPARATOR = /^-{2,}\s*(original message|originalnachricht|message d'origine|mensaje original|i̇letilen ileti|iletilen ileti|forwarded message)\s*-{2,}$/;

/**
 * Does this line open a quoted original? It must carry evidence that a client
 * wrote it — its own separator, or the fixed opening and ending of an
 * attribution — so an ordinary sentence ending in "wrote:" survives.
 *
 * One line at a time, and only tests that read the line once: this runs on mail
 * from anyone, and patterns over the whole text took seconds on blank lines.
 */
function opensQuote(rawLine) {
  const line = rawLine.trim().toLowerCase();
  if (!line) return false;
  if (/^_{10,}$/.test(line)) return true; // Outlook's rule above the repeated headers
  if (line.startsWith('--')) return SEPARATOR.test(line);
  const colon = line.endsWith(':');
  const s = colon ? line.slice(0, -1).trimEnd() : line;
  // Gmail/Apple Mail, Turkish: "<a@b.com> adresine sahip kullanıcı 10 Eyl 2026 Per, 10:11 tarihinde şunu yazdı:"
  if (s.endsWith('yazdı')) return s.includes('tarihinde');
  if (!colon) return false;
  return (/^on\b/.test(s) && /\bwrote$/.test(s)) // "On Wed, 10 Sep 2026 at 10:11, Someone <a@b.com> wrote:"
    || (/^am\b/.test(s) && s.includes('schrieb'))
    || (/^le\b/.test(s) && /\ba\s+écrit$/.test(s))
    || (/^el\b/.test(s) && s.endsWith('escribió'))
    || (/^il\b/.test(s) && /\bha\s+scritto$/.test(s))
    || (/^em\b/.test(s) && s.endsWith('escreveu'))
    || (/^op\b/.test(s) && s.includes('schreef'))
    || s.endsWith('napisał(a)')
    || s.endsWith('написал(а)');
}

/** Where the first such line starts, or -1. */
function firstAttribution(text) {
  let offset = 0;
  for (const line of text.split('\n')) {
    // At 0 the message IS the quote: there is nothing to keep, and cutting there
    // would throw the whole reply away.
    if (offset > 0 && opensQuote(line)) return offset;
    offset += line.length + 1;
  }
  return -1;
}

/** The first line of a '>' quote block, but only once real text precedes it. */
function firstQuoteBlock(text) {
  const lines = text.split('\n');
  let sawContent = false;
  let offset = 0;
  for (const line of lines) {
    if (/^\s*>/.test(line)) {
      if (sawContent) return offset;
    } else if (line.trim()) {
      sawContent = true;
    }
    offset += line.length + 1;
  }
  return -1;
}

/**
 * @param {string} raw the plain-text body of an inbound reply
 * @returns {string} just what this person wrote, or '' when that is nothing
 */
function stripQuotedReply(raw) {
  const text = String(raw == null ? '' : raw).replace(/\r\n/g, '\n');
  if (!text.trim()) return '';

  let cut = firstAttribution(text);
  const q = firstQuoteBlock(text);
  if (q > 0 && (cut === -1 || q < cut)) cut = q;

  if (cut === -1) return text.replace(/\n{3,}/g, '\n\n').trim();

  let kept = text.slice(0, cut).replace(/\n{3,}/g, '\n\n').trim();
  // The cut can land below the attribution rather than above it: clients wrap
  // "<a@b.com> adresine sahip kullanıcı 10 Eyl 2026 Per, 10:11 / tarihinde şunu
  // yazdı:" across lines, and plenty of languages are not listed above at all.
  // So the paragraph sitting immediately over the cut is dropped when it reads
  // like an attribution — it names a date or an address and does not end like a
  // sentence. Anything a person actually wrote ends in punctuation or carries
  // neither.
  const paras = kept.split(/\n\s*\n/);
  const last = (paras[paras.length - 1] || '').trim();
  if (last && /@|\b\d{4}\b/.test(last) && !/[.!?]$/.test(last)) {
    paras.pop();
    kept = paras.join('\n\n').trim();
  }
  return kept;
}

module.exports = { stripQuotedReply };
