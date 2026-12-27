const test = require('node:test');
const assert = require('node:assert/strict');
const { describe } = require('../src/utils/mailFailure');

const err = (props, message = 'x') => Object.assign(new Error(message), props);

test('only passing faults are worth another attempt', () => {
  for (const e of [err({ code: 'ESOCKET', originalCode: 'ECONNREFUSED' }), err({ code: 'ETIMEDOUT' }),
    err({ code: 'EDNS', originalCode: 'ENOTFOUND' }), err({ code: 'EENVELOPE', responseCode: 451 }),
    err({ code: 'EAUTH', responseCode: 454 })]) assert.equal(describe(e).temporary, true, e.code);
  for (const e of [err({ code: 'EAUTH', responseCode: 535 }), err({ code: 'EENVELOPE', responseCode: 550 }),
    err({ code: 'EMESSAGE' }), err({ code: 'QA' }), err({}),
    err({ code: 'ESOCKET', originalCode: 'DEPTH_ZERO_SELF_SIGNED_CERT' }, 'self-signed certificate')]) {
    assert.equal(describe(e).temporary, false, e.code);
  }
});

test('the code names the real cause', () => {
  assert.equal(describe(err({ code: 'ESOCKET', originalCode: 'ECONNREFUSED' })).code, 'ECONNREFUSED');
  assert.equal(describe(err({ code: 'EENVELOPE', responseCode: 451 })).code, '451');
});

test('silence after the whole message left is not a reason to send it again', () => {
  const lost = describe(err({ code: 'ETIMEDOUT' }), true);
  assert.deepEqual([lost.temporary, lost.unconfirmed], [false, true]);
  assert.equal(describe(err({ code: 'EMESSAGE', responseCode: 451 }), true).temporary, true, 'an answer is an answer');
});
