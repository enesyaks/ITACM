const test = require('node:test');
const assert = require('node:assert/strict');
const text = require('../public/js/i18n');

test('Lifecycle navigation and return reminders are translated for each workspace language', () => {
  const languages = ['en','tr','de','fr','es','it','pt','nl','pl','ru','ar','ja'];
  for (const key of ['nav.purchases','lc.loans','lc.bookings','lc.disposal','lc.late','lc.returnDue']) {
    for (const lang of languages) {
      assert.notEqual(text(key, lang), key);
      if (lang !== 'en') assert.notEqual(text(key, lang), text(key, 'en'), lang+' '+key);
    }
  }
});
