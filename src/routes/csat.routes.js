/**
 * Public satisfaction rating, from the link in a resolution email.
 *
 * No session, by design: the people whose opinion the desk most needs are the
 * ones with no account — a supplier, a customer, an employee who has never
 * opened the portal. The per-ticket bearer token in the URL is the whole
 * authority, so it names one ticket and grants nothing else.
 *
 * The GET never writes. Mail providers follow links in messages to scan them,
 * and a score recorded by a scanner is worse than no score at all: it cannot be
 * told apart from a real one. So the link chooses a rating and the person
 * confirms it.
 */
const express = require('express');

const router = express.Router();
const { asyncHandler } = require('../utils/asyncHandler');
const { ticketService, settingsService } = require('../services');
const { renderCsatPage, language } = require('../utils/csatPage');

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

async function pageOptions(req, res) {
  const settings = await settingsService.getSettings().catch(() => ({}));
  const explicit = language(req.query.lang);
  return {
    lang: explicit || language(settings.language) || 'en',
    followPreference: req.method === 'GET' && !explicit,
    company: settings.companyName || 'ITACM',
    nonce: res.locals.cspNonce, token: req.params.token, windowDays: ticketService.CSAT_WINDOW_DAYS,
  };
}

function score(value) {
  return ['1','2','3','4','5'].includes(value) ? Number(value) : 0;
}

// Read the stored state again after a refused submission. In particular a
// second tab must see the first score, never the value from its own form.
async function show(req, res, options, failure = null) {
  let ticket;
  try {
    ticket = await ticketService.getByCsatToken(req.params.token);
  } catch (err) {
    const gone = err.status === 404;
    return res.status(gone ? 404 : 503).type('html').send(renderCsatPage({
      ...options, error: gone ? 'gone' : 'unavailable',
    }));
  }
  const error = ticket.state === 'ok' ? failure?.error : ticket.state;
  return res.status(failure?.status || 200).type('html').send(renderCsatPage({
    ...options, ticket, error, done: ticket.state === 'rated' && req.query.sent === '1',
    picked: ticket.state === 'rated' ? ticket.csatRating : score(failure ? req.body?.rating : req.query.r),
    comment: failure && typeof req.body?.comment === 'string' ? req.body.comment.slice(0,4000) : '',
  }));
}

router.get('/:token', asyncHandler(async (req, res) => show(req, res, await pageOptions(req, res))));

router.post('/:token', express.urlencoded({ extended: false, limit: '64kb' }), asyncHandler(async (req, res) => {
  const options = await pageOptions(req, res);
  const rating = score(req.body?.rating);
  if (!rating) return show(req, res, options, { status:400, error:'invalid' });
  try {
    await ticketService.submitCsatByToken(req.params.token, {
      rating, comment: typeof req.body.comment === 'string' ? req.body.comment : '',
    });
    // Reloading the receipt must not replay the form.
    return res.redirect(303, '/csat/' + encodeURIComponent(req.params.token) + '?lang=' + options.lang + '&sent=1');
  } catch (err) {
    return show(req, res, options, { status:err.status || 503, error:'retry' });
  }
}));

module.exports = router;
