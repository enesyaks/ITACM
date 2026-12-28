const { HttpError } = require('../utils/httpError');
const { isOutage } = require('../utils/outage');

/** Refusals raised by the lifecycle triggers on `assets` (migration 125), whichever screen caused the change. */
const LIFECYCLE = {
  'Pending disposal review': { code: 'disposal_pending' },
  'Verified disposal evidence required': { code: 'disposal_evidence' },
  'Return loan first': { code: 'loan_open' },
  'Equipment reservation must be released first': { code: 'reservation_open' },
};

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({
      success: false,
      error: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  if (err?.code === '23514' && Object.hasOwn(LIFECYCLE, err.message)) {
    return res.status(409).json({ success: false, error: err.message, details: LIFECYCLE[err.message] });
  }

  // express.json body-parser limit
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({
      success: false,
      error: 'Upload too large — maximum is 8MB (PDF, PNG, JPEG or WebP)',
    });
  }

  // Malformed JSON body — a client mistake (400), not a server crash (500).
  if (err && (err.type === 'entity.parse.failed'
    || (err instanceof SyntaxError && err.status === 400 && 'body' in err))) {
    return res.status(400).json({ success: false, error: 'Invalid JSON body' });
  }

  if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
    // Log the detailed message (incl. path) server-side; never return it — the
    // filesystem path is internal and must not leak to clients.
    console.error('Storage permission error:', err.message);
    return res.status(500).json({
      success: false,
      error: 'Document storage is not writable on the server',
    });
  }

  if (isOutage(err)) {
    // Host and port are internal: they go to the log only.
    console.error('Service out of reach:', err.message);
    return res.status(503).json({
      success: false, error: 'The server cannot answer right now. Try again shortly.', details: { code: 'unavailable' },
    });
  }

  console.error('Unhandled error:', err);
  return res.status(500).json({ success: false, error: 'Internal server error', details: { code: 'internal' } });
}

function notFoundHandler(req, res) {
  res.status(404).json({ success: false, error: `Route not found: ${req.method} ${req.path}` });
}

module.exports = { errorHandler, notFoundHandler };
