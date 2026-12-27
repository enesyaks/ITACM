/**
 * Bounded, linear-time plain-text extraction from an HTML email body.
 *
 * We deliberately do NOT use mailparser's built-in html-to-text conversion
 * (simpleParser is called with { skipHtmlToText: true }): its
 * html-to-text -> htmlparser2 -> domutils path has known quadratic-time ReDoS
 * and stack-overflow advisories on deeply nested or very wide markup, and the
 * inbound mail poller parses attacker-supplied email with no authentication.
 *
 * This extractor is a single forward pass over the input with a hard length
 * cap, so its cost is O(n) and bounded regardless of how hostile the markup is.
 * It is a best-effort readable preview, not a faithful HTML renderer: it strips
 * tags, drops <script>/<style> content, turns block-level tags into line breaks
 * and decodes a small fixed set of entities. The result is stored and later
 * shown HTML-escaped by the UI, so no markup survives into the page.
 */

// Far larger than any legitimate readable body, small enough to stay cheap on a
// hostile message. The ticket body itself is capped again by the caller.
const MAX_INPUT = 200000;
const MAX_OUTPUT = 20000;

// Tags after which a line break reads more naturally.
const BLOCK_TAGS = new Set([
  'br', 'p', 'div', 'tr', 'li', 'ul', 'ol', 'table', 'blockquote',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'header', 'footer',
]);

// Named entities mapped to their Unicode code point. This is the HTML4 set
// (ASCII specials, the Latin-1 supplement, and the common typographic/symbol
// references) — the entities that actually turn up in email. Case-sensitive, as
// HTML requires (&Uuml; and &uuml; differ). It is static data, so lookup is O(1).
const NAMED_ENTITIES = {
  quot: 34, amp: 38, apos: 39, lt: 60, gt: 62,
  nbsp: 160, iexcl: 161, cent: 162, pound: 163, curren: 164, yen: 165, brvbar: 166,
  sect: 167, uml: 168, copy: 169, ordf: 170, laquo: 171, not: 172, shy: 173, reg: 174,
  macr: 175, deg: 176, plusmn: 177, sup2: 178, sup3: 179, acute: 180, micro: 181,
  para: 182, middot: 183, cedil: 184, sup1: 185, ordm: 186, raquo: 187, frac14: 188,
  frac12: 189, frac34: 190, iquest: 191,
  Agrave: 192, Aacute: 193, Acirc: 194, Atilde: 195, Auml: 196, Aring: 197, AElig: 198,
  Ccedil: 199, Egrave: 200, Eacute: 201, Ecirc: 202, Euml: 203, Igrave: 204, Iacute: 205,
  Icirc: 206, Iuml: 207, ETH: 208, Ntilde: 209, Ograve: 210, Oacute: 211, Ocirc: 212,
  Otilde: 213, Ouml: 214, times: 215, Oslash: 216, Ugrave: 217, Uacute: 218, Ucirc: 219,
  Uuml: 220, Yacute: 221, THORN: 222, szlig: 223,
  agrave: 224, aacute: 225, acirc: 226, atilde: 227, auml: 228, aring: 229, aelig: 230,
  ccedil: 231, egrave: 232, eacute: 233, ecirc: 234, euml: 235, igrave: 236, iacute: 237,
  icirc: 238, iuml: 239, eth: 240, ntilde: 241, ograve: 242, oacute: 243, ocirc: 244,
  otilde: 245, ouml: 246, divide: 247, oslash: 248, ugrave: 249, uacute: 250, ucirc: 251,
  uuml: 252, yacute: 253, thorn: 254, yuml: 255,
  OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, circ: 710, tilde: 732,
  ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207,
  ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220,
  rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225, bull: 8226, hellip: 8230,
  permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, oline: 8254,
  frasl: 8260, euro: 8364, trade: 8482,
};

// Decode named entities plus numeric references. The regex uses only bounded
// character classes, so it is linear with no catastrophic backtracking. Named
// lookups are case-sensitive; only the hex marker of a numeric ref is not.
function decodeEntities(input) {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body) => {
    if (body[0] === '#') {
      const cp = (body[1] === 'x' || body[1] === 'X')
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try { return String.fromCodePoint(cp); } catch { return match; }
      }
      return match;
    }
    if (!Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body)) return match;
    try { return String.fromCodePoint(NAMED_ENTITIES[body]); } catch { return match; }
  });
}

function htmlToText(html) {
  if (!html || typeof html !== 'string') return '';
  const src = html.length > MAX_INPUT ? html.slice(0, MAX_INPUT) : html;
  const n = src.length;
  const out = [];
  let i = 0;
  let drop = 0; // >0 while inside a <script> or <style> element

  while (i < n && out.length < MAX_OUTPUT) {
    const c = src[i];
    if (c === '<') {
      const close = src.indexOf('>', i + 1);
      if (close === -1) break; // unterminated tag: nothing useful follows
      const raw = src.slice(i + 1, close).trim();
      const isEnd = raw[0] === '/';
      const name = raw.replace(/^\//, '').split(/[\s/>]/, 1)[0].toLowerCase();
      const selfClosing = raw.endsWith('/');
      if (name === 'script' || name === 'style') {
        if (isEnd) { if (drop > 0) drop -= 1; } else if (!selfClosing) { drop += 1; }
      } else if (drop === 0 && BLOCK_TAGS.has(name)) {
        out.push('\n');
      }
      i = close + 1;
      continue;
    }
    if (drop === 0) out.push(c);
    i += 1;
  }

  let text = decodeEntities(out.join(''));
  // Collapse horizontal whitespace, tidy line breaks, keep paragraph breaks.
  text = text
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

module.exports = { htmlToText };
