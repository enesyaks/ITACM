const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../public/js/i18n');
const { mailReason, mailActivity, mailFailedTitle } = require('../public/js/mail-status');

const LANGS = ['en','tr','de','fr','es','it','pt','nl','pl','ru','ar','ja'];
const inLang = (lang, fn) => { global.t = (key) => text(key, lang); try { return fn(); } finally { delete global.t; } };

test('every stored mail code is explained in every language', () => {
  for (const lang of LANGS) {
    inLang(lang, () => {
      for (const code of ['UNCONFIRMED ETIMEDOUT', 'UNCONFIRMED RESTART', 'NO_ACCESS', 'EXPIRED', 'REFUSED 2', 'DEFERRED']) {
        const { icon, text: said } = mailReason(code);
        assert.ok(icon && said, lang + ' ' + code);
        assert.doesNotMatch(said, /NO_ACCESS|EXPIRED|REFUSED|UNCONFIRMED|RESTART|DEFERRED|mail\.err|\{n\}/, lang + ' ' + code);
      }
      assert.match(mailReason('REFUSED 2').text, /2/);
    });
  }
});

test('an unconfirmed delivery is never presented as a plain failure', () => {
  inLang('en', () => {
    assert.equal(mailReason('UNCONFIRMED ETIMEDOUT').unconfirmed, true);
    const line = mailActivity('mail_failed', 'Reply was NOT delivered to ann@example.com (UNCONFIRMED ETIMEDOUT)');
    assert.match(line.title, /Not confirmed/);
    assert.doesNotMatch(line.title, /not delivered/);
  });
});

test('codes without a text keep the words of the mail server', () => {
  inLang('en', () => {
    assert.equal(mailReason('ECONNREFUSED').text, 'ECONNREFUSED');
    assert.equal(mailReason('constructor').text, 'constructor');
    assert.equal(mailReason(null).text, '');
  });
});

test('ticket activity and the notification are written in the reader language', () => {
  inLang('tr', () => {
    assert.deepEqual(mailActivity('mail_queued', 'Reply to ann@example.com is delayed and will be retried (451)'),
      { icon: 'schedule', title: 'Yanıt: gecikti, yeniden denenecek', text: 'ann@example.com · 451' });
    assert.equal(mailActivity('mail_delivered', 'Resolution notice delivered to ann@example.com').text, 'ann@example.com');
    assert.match(mailActivity('mail_failed', 'Notice was NOT delivered to the requester (the recipient no longer has access)').text, /^Gönderilmedi/);
    assert.equal(mailActivity('mail_failed', 'something else').text, 'something else');
    assert.equal(mailActivity('status', 'open'), null);
    assert.equal(mailFailedTitle('INC-7 · Reply not delivered'), 'INC-7 · Yanıt: iletilemedi');
    assert.equal(mailFailedTitle('Something'), 'Something');
  });
});
