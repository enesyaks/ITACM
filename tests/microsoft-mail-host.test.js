'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { microsoftMailHost, PROVIDERS } = require('../src/utils/mailOAuth');

test('Microsoft mail servers are matched by their full name', () => {
  for (const h of [PROVIDERS.microsoft.imapHost, PROVIDERS.microsoft.smtpHost, 'outlook.office365.us', 'outlook-dod.office365.us', 'partner.outlook.cn', 'smtp.partner.outlook.cn']) {
    assert.equal(microsoftMailHost(h), h);
    assert.equal(microsoftMailHost(` ${h.toUpperCase()} `), h);
  }
  assert.equal(microsoftMailHost(''), '');
  for (const h of ['outlook.office365.com.evil.test', 'evil-outlook.office365.com', 'x.outlook.office365.com', 'office365.com', 'outlook.office365.com@evil.test',
    'outlook.office365.com:993', 'outlook.office365.com\0.evil.test', 'outlook.office365.com/', 'imap.gmail.com', '127.0.0.1', 'constructor', 'οutlook.office365.com']) {
    assert.throws(() => microsoftMailHost(h), (err) => err.details.code === 'mail_microsoft_host' && err.status === 400, h);
  }
});
