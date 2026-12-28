/**
 * When may a mail connection run without encryption?
 *
 * Only when somebody said so. Without implicit TLS (`secure`) the connection
 * starts in the clear and has to be upgraded with STARTTLS; a server, or anyone
 * between us and it, can simply not offer that. So the upgrade is required on
 * every port unless `allowPlain` is set. With it set, STARTTLS is still used
 * whenever it is offered.
 */

/**
 * The effective setting of a stored configuration. Settings saved before the
 * choice existed keep working as they did: `legacy` says whether that
 * configuration was able to run in the clear.
 */
function storedAllowPlain(stored, { secure, legacy }) {
  if (secure) return false;
  return typeof stored.allowPlain === 'boolean' ? stored.allowPlain : !!legacy;
}

/**
 * The setting for a configuration being saved or tested. A form that does not
 * mention the choice keeps it for the same server and port, and never gains it.
 */
function requestedAllowPlain(input, next, current) {
  if (next.secure) return false;
  if (input.allowPlain != null) return input.allowPlain === true;
  return !!current.allowPlain && next.host === current.host && next.port === current.port;
}

/** May a stored secret be reused, or would it travel somewhere new or weaker? */
function canReuseSecret(next, current) {
  return next.host === current.host && next.user === current.user
    && !(next.allowPlain && !current.allowPlain);
}

module.exports = { storedAllowPlain, requestedAllowPlain, canReuseSecret };
