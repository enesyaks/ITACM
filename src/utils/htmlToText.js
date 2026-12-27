/**
 * Bounded, linear-time plain-text extraction from an HTML email body.
 *
 * mailparser can do this itself, but the time its conversion takes grows with the
 * square of very wide markup (3.15.12: seconds for a 1.6 MB run of <img>), and the
 * inbound mail poller parses attacker-supplied email with no authentication. So
 * simpleParser is called with MAIL_PARSE_OPTIONS and HTML-only mail comes here.
 *
 * This is a single forward pass whose cost is O(n) whatever the markup looks like.
 * It is a best-effort readable preview, not a faithful HTML renderer: it strips
 * tags and comments, drops <script>/<style>/<title> content, turns block-level
 * tags into line breaks, writes a link's address after its text and decodes a
 * small fixed set of entities. The result is stored and later shown HTML-escaped
 * by the UI, so no markup survives into the page.
 */

/**
 * mailparser options that go with this extractor.
 * keepCidLinks: otherwise every inline image is pasted into the HTML as base64.
 */
const MAIL_PARSE_OPTIONS = Object.freeze({ skipHtmlToText: true, keepCidLinks: true });

// How many characters are looked at one by one. Far larger than any legitimate
// readable body, small enough to stay cheap on a hostile message. Long stretches
// that are jumped over (comments, stylesheets, attribute values such as embedded
// images) do not count: they are skipped by a native search and are not text.
const MAX_INPUT = 200000;
const MAX_OUTPUT = 20000;
const MAX_URL = 2000;
const TRUNCATED_NOTE = '— ⚠ İleti çok uzun; metin burada kesildi.';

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

// One reference, bounded so that no run of characters is scanned twice. Named
// lookups are case-sensitive; only the hex marker of a numeric ref is not.
const ENTITY = /&(?:#[xX]([0-9a-fA-F]{1,8})|#([0-9]{1,10})|([a-zA-Z][a-zA-Z0-9]{0,31}));/y;

/** The character a reference at `at` stands for and where it ends, or null. */
function entityAt(src, at) {
  ENTITY.lastIndex = at;
  const m = ENTITY.exec(src);
  if (!m) return null;
  let cp;
  if (m[1]) cp = parseInt(m[1], 16);
  else if (m[2]) cp = parseInt(m[2], 10);
  else if (Object.hasOwn(NAMED_ENTITIES, m[3])) cp = NAMED_ENTITIES[m[3]];
  if (!(cp > 0 && cp <= 0x10ffff)) return null;
  return { char: String.fromCodePoint(cp), end: ENTITY.lastIndex };
}

function decodeEntities(input) {
  return input.replace(/&[#a-zA-Z0-9]{1,32};/g, (ref) => entityAt(ref, 0)?.char ?? ref);
}

/** An http(s)/mailto address as shown to a reader, or null for anything else. */
function linkAddress(href) {
  // Browsers drop line breaks and tabs inside an address; anything else that
  // would move or hide text on screen is shown percent-encoded.
  const url = decodeEntities(href.slice(0, 8192)).replace(/[\t\r\n]/g, '').trim()
    .replace(/[\s\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, encodeURIComponent);
  if (!/^(?:https?:\/\/|mailto:)./i.test(url)) return null;
  return url.length > MAX_URL ? `${url.slice(0, MAX_URL)}…` : url;
}

/** Does the link text already spell out its address? */
function sameAddress(text, url) {
  const bare = (x) => x.replace(/^mailto:/i, '').replace(/\/$/, '');
  return bare(text) === bare(url);
}

const SPACE = /\s/;
const TAG_NAME = /[^\s/>]+/y;
const UNQUOTED = /[^\s>]*/y;
const COMMENT_END = /--!?>/g;
const RAW_TEXT_END = {
  script: /<\/script(?=[\s/>])/gi, style: /<\/style(?=[\s/>])/gi, title: /<\/title(?=[\s/>])/gi,
};
// Zero-width characters newsletters pad their preview line with. Kept inside a
// word (Persian and emoji need the joiners), dropped where they only take up room.
const INVISIBLE = /[\u00ad\u034f\u200b-\u200f\u2060\ufeff]/;

/** Index just past the match of a global regex searched from `from`, or -1. */
function endOf(regex, src, from) {
  regex.lastIndex = from;
  return regex.test(src) ? regex.lastIndex : -1;
}

/**
 * Whatever is left open (a comment, a quoted value, a tag, a script) hides the
 * rest of the message, as it does in a browser. It also keeps this linear: every
 * search either moves past what it scanned or ends the loop.
 *
 * @returns {string} at most MAX_OUTPUT characters; ends with TRUNCATED_NOTE when
 *   the message had more than the limits allow.
 */
function htmlToText(html) {
  if (!html || typeof html !== 'string') return '';
  const src = html;
  const n = src.length;
  // Leaves space for the note and for the last push (a line break and one character).
  const room = MAX_OUTPUT - TRUNCATED_NOTE.length - 8;
  let limit = MAX_INPUT;
  let i = 0;

  /** `length` characters were jumped over; short jumps still cost their overhead. */
  const jumped = (length) => { limit += Math.max(0, length - 32); };

  /**
   * Find the `>` that ends a tag, scanning from just after its name. As in a
   * browser, a quote only opens a value right after `name=`; anywhere else
   * (`<p it's>`) it is an ordinary character.
   * @returns {{ end: number, href: string|null }} end is -1 if the tag never
   *   ends, and `limit` or beyond if the input limit was reached inside it.
   */
  function readTag(from) {
    let j = from;
    let nameStart = -1; // of the current attribute; its value may follow an `=`
    let nameEnd = -1;
    let href = null;
    while (j < n) {
      if (j >= limit) return { end: j, href };
      const c = src[j];
      if (c === '>') return { end: j, href };
      if (c === '=' && nameStart !== -1) {
        const isHref = href === null
          && src.slice(nameStart, Math.min(nameEnd === -1 ? j : nameEnd, nameStart + 5)).toLowerCase() === 'href';
        nameStart = -1;
        j += 1;
        while (j < n && SPACE.test(src[j])) j += 1;
        let start = j;
        let end;
        if (src[j] === '"' || src[j] === "'") {
          start = j + 1;
          end = src.indexOf(src[j], start);
          if (end === -1) return { end: -1, href };
          j = end + 1;
        } else {
          UNQUOTED.lastIndex = j;
          UNQUOTED.test(src);
          end = UNQUOTED.lastIndex;
          j = end;
        }
        if (isHref) href = src.slice(start, end);
        jumped(end - start);
        continue;
      }
      if (c === '/') nameStart = -1;
      else if (SPACE.test(c)) {
        if (nameStart !== -1 && nameEnd === -1) nameEnd = j;
      } else if (nameStart === -1 || nameEnd !== -1) {
        nameStart = j;
        nameEnd = -1;
      }
      j += 1;
    }
    return { end: -1, href };
  }

  // Whitespace is held back until something visible follows, so padding neither
  // uses up the output limit nor ends up at either end of the text.
  const out = [];
  let length = 0;
  let breaks = 0;
  let space = false;
  let link = null; // { url, at }: the open <a>, and where its text starts in `out`
  const push = (text) => { out.push(text); length += text.length; };
  function emit(char) {
    if (SPACE.test(char)) {
      if (char === '\n') breaks += 1;
      else space = true;
      return;
    }
    if (INVISIBLE.test(char) && (!length || breaks || space || out[out.length - 1] === char)) return;
    if (length) {
      if (breaks) push(breaks > 1 ? '\n\n' : '\n');
      else if (space) push(' ');
    }
    breaks = 0;
    space = false;
    push(char);
  }
  let full = false;
  function closeLink() {
    if (!link) return;
    const { url, at } = link;
    link = null;
    const text = out.slice(at).join('').trim();
    if (sameAddress(text, url)) return;
    if (length + url.length + 5 > room) { full = true; return; }
    if (text) push(` [${url}]`); // before any held-back line break
    else { emit('['); push(`${url}]`); }
  }

  let open = false; // something never ended: the rest is hidden, not cut
  while (i < n && i < limit && length < room && !full) {
    const c = src[i];
    if (c === '&') {
      const entity = entityAt(src, i);
      emit(entity ? entity.char : c);
      i = entity ? entity.end : i + 1;
      continue;
    }
    if (c !== '<') { emit(c); i += 1; continue; }

    if (src.startsWith('<!--', i)) {
      // Covers <!--[if mso]>…<![endif]--> too: to anything but Outlook it is one
      // comment. The search starts on the opener's own dashes: <!--> is complete.
      const end = endOf(COMMENT_END, src, i + 2);
      if (end === -1) { open = true; break; }
      jumped(end - i);
      i = end;
      continue;
    }

    const isEnd = src[i + 1] === '/';
    const nameAt = i + (isEnd ? 2 : 1);
    if (!/[a-zA-Z]/.test(src[nameAt] || '')) {
      if (isEnd || src[i + 1] === '!' || src[i + 1] === '?') {
        // <!doctype>, <?xml?>, and <![if !mso]>, whose content is visible.
        const end = src.indexOf('>', nameAt);
        if (end === -1) { open = true; break; }
        jumped(end - i);
        i = end + 1;
      } else { // "3 < 5"
        emit('<');
        i += 1;
      }
      continue;
    }

    TAG_NAME.lastIndex = nameAt;
    const name = TAG_NAME.exec(src)[0].toLowerCase();
    const tag = readTag(nameAt + name.length);
    if (tag.end === -1) { open = true; break; }
    if (src[tag.end] !== '>') { i = tag.end; break; } // input limit
    i = tag.end + 1;
    if (!isEnd && src[tag.end - 1] !== '/' && Object.hasOwn(RAW_TEXT_END, name)) {
      const end = endOf(RAW_TEXT_END[name], src, i); // the closing tag's own `>` …
      if (end === -1) { open = true; break; }
      jumped(end - i);
      const closing = readTag(end); // … may follow spaces
      if (closing.end === -1) { open = true; break; }
      i = closing.end + 1;
    } else if (name === 'a') {
      closeLink();
      const url = !isEnd && tag.href !== null ? linkAddress(tag.href) : null;
      if (url) link = { url, at: out.length };
    } else if (BLOCK_TAGS.has(name)) {
      breaks += 1;
    }
  }
  const cut = !open && i < n;
  closeLink();
  const text = out.join('');
  return cut || full ? `${text}\n\n${TRUNCATED_NOTE}`.trim() : text;
}

module.exports = { htmlToText, MAIL_PARSE_OPTIONS, TRUNCATED_NOTE };
