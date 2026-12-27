/**
 * Inbound mail no longer runs mailparser's html-to-text conversion: that path
 * (html-to-text -> htmlparser2 -> domutils) has quadratic-time ReDoS and
 * stack-overflow advisories, and the poller parses unauthenticated, attacker-
 * supplied email. These tests pin the replacement extractor's two jobs:
 *   1. an HTML-only message still yields readable body text (no content loss), and
 *   2. deeply nested / oversized hostile markup is handled in bounded time.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { htmlToText } = require('../src/utils/htmlToText');

test('HTML-only email keeps readable body text', () => {
  const html = '<html><body><p>Merhaba <b>d&uuml;nya</b>, bu bir '
    + '<a href="https://x">bağlantı</a>.</p><p>İkinci paragraf.</p></body></html>';
  const text = htmlToText(html);
  assert.match(text, /Merhaba dünya, bu bir bağlantı\./);
  assert.match(text, /İkinci paragraf\./);
  // Paragraphs become line breaks, not a single run-on line.
  assert.ok(text.includes('\n'), 'block tags should produce line breaks');
  // No markup survives.
  assert.ok(!text.includes('<'), 'tags must be stripped');
});

test('script and style content is dropped', () => {
  const html = '<style>.a{color:red}</style><p>Gövde</p>'
    + '<script>alert(document.cookie)</script>';
  const text = htmlToText(html);
  assert.equal(text, 'Gövde');
  assert.ok(!/alert|color:red/.test(text));
});

test('named and numeric entities decode', () => {
  assert.equal(htmlToText('<p>a &amp; b &lt; c &#39;q&#39; &#x41;</p>'), "a & b < c 'q' A");
});

test('empty / non-HTML input is safe', () => {
  assert.equal(htmlToText(''), '');
  assert.equal(htmlToText(null), '');
  assert.equal(htmlToText(undefined), '');
  assert.equal(htmlToText(12345), '');
});

test('deeply nested hostile markup is handled in bounded time', () => {
  // The shape that trips quadratic-time HTML parsers: tens of thousands of
  // unclosed nested tags. The extractor must finish quickly with bounded output.
  const hostile = '<div>'.repeat(200000) + 'x';
  const start = Date.now();
  const text = htmlToText(hostile);
  const ms = Date.now() - start;
  assert.ok(ms < 2000, `extraction should be fast, took ${ms}ms`);
  assert.ok(text.length <= 20000, 'output must be bounded');
});

test('very wide hostile markup is handled in bounded time', () => {
  const hostile = '<br>'.repeat(500000);
  const start = Date.now();
  const text = htmlToText(hostile);
  const ms = Date.now() - start;
  assert.ok(ms < 2000, `extraction should be fast, took ${ms}ms`);
  assert.ok(text.length <= 20000, 'output must be bounded');
});

test('unterminated tag does not hang or leak markup', () => {
  const text = htmlToText('<p>before<div style="');
  assert.equal(text, 'before');
});
