// File signatures are a preliminary filter. Scan the same bytes we store.
const scanner = require('./uploadScanner');
const { HttpError } = require('./httpError');

const MAX_BYTES = 8 * 1024 * 1024; // 8MB
const EXT = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Detect the true type from the leading bytes; null if not an allowed type. */
function sniffType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) return 'application/pdf'; // %PDF
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp'; // RIFF..WEBP
  return null;
}

/** Drop path separators, control chars (code < 32 or 127) and quotes; keep unicode
 *  letters (incl. Turkish) and cap the length. */
function safeFilename(name, fallbackExt) {
  const raw = String(name || '').split(/[\\/]/).pop() || '';
  let base = Array.from(raw)
    .filter((ch) => { const c = ch.charCodeAt(0); return c >= 32 && c !== 127 && ch !== '"'; })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) base = `document.${fallbackExt || 'bin'}`;
  base = base.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 120);
  const ext = String(fallbackExt || 'bin').toLowerCase();
  if (base.toLowerCase().endsWith('.' + ext)) return base;
  return base.slice(0, 119 - ext.length) + '.' + ext;
}

/**
 * Validate a base64 upload. Returns { buffer, mime, filename } with the mime
 * derived from the actual bytes and a sanitised filename, or throws 400.
 */
async function validateUpload({ base64, filename } = {}) {
  if (!base64) throw HttpError.badRequest('base64 file content is required');
  const buffer = Buffer.from(String(base64).split(',').pop(), 'base64');
  if (!buffer.length) throw HttpError.badRequest('Empty file', { code: 'file_empty', value: filename });
  if (buffer.length > MAX_BYTES) throw HttpError.badRequest('File exceeds the 8MB limit', { code: 'file_large', value: filename, max: 8 });
  const mime = sniffType(buffer);
  if (!mime) {
    throw HttpError.badRequest('Unsupported or potentially unsafe file — only PDF, PNG, JPEG or WebP are accepted', { code: 'file_type', value: filename });
  }
  await scanner.scanBuffer(buffer);
  return { buffer, mime, filename: safeFilename(filename, EXT[mime]) };
}

async function validateLogo(logo) {
  if (logo == null) return;
  if (typeof logo !== 'string' || logo.length > 400000) throw HttpError.badRequest('Invalid logo (max ~300KB)', { code: 'logo_invalid' });
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(logo);
  if (!match) throw HttpError.badRequest('Logo must be a PNG, JPEG or WebP data:image URL', { code: 'logo_invalid' });
  const bytes = Buffer.from(match[2], 'base64');
  if (sniffType(bytes) !== match[1]) throw HttpError.badRequest('Invalid logo content', { code: 'logo_invalid' });
  await scanner.scanBuffer(bytes);
}

module.exports = { validateLogo, validateUpload, sniffType, safeFilename, MAX_BYTES };
