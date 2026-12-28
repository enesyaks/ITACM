// Something this request needs is out of reach for a moment: the database is
// restarting, refuses connections or has none left. PostgreSQL classes 08, 53
// and 57P; Node's network codes; and pg's own errors, which carry no code.
const CODES = /^(08\w{3}|53\w{3}|57P\d\d|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE)$/;
const WORDS = /^(Connection terminated|Client has encountered a connection error|timeout exceeded when trying to connect|timeout expired)/;

const isOutage = (err) => !!err && (CODES.test(err.code || '') || WORDS.test(err.message || ''));

module.exports = { isOutage };
