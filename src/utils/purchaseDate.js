/** Purchase dates: a real day that has already begun somewhere on Earth. */
'use strict';

/** Tomorrow in UTC can already be today for the person typing it (UTC+14 at most). */
const isFutureDay = (date) => date.getTime() > Date.now() + 14 * 3600 * 1000;

module.exports = { isFutureDay };
