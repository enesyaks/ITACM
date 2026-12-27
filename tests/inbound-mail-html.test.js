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

test('comments never reach the text', () => {
  for (const [html, want] of [
    ['a<!-- gizli -->b', 'ab'],
    ['a<!-- x > y <b>gizli</b> -->b', 'ab'],
    ['a<!-- "tek tırnak\' -->b', 'ab'],
    ['a<!---->b', 'ab'],
    ['a<!-->b', 'ab'],
    ['a<!--->b', 'ab'],
    ['a<!-- gizli --!>b', 'ab'],
    ['a<!-- <!-- iç --> b', 'a b'],
    ['a<!doctype html>b<?xml version="1.0"?>c', 'abc'],
  ]) assert.equal(htmlToText(html), want, html);
});

test('Outlook conditional blocks: hidden ones go, visible ones stay', () => {
  const officeSettings = '<!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96'
    + '</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->';
  assert.equal(htmlToText(`<head>${officeSettings}</head><p>Merhaba</p>`), 'Merhaba');
  assert.equal(htmlToText('<!--[if mso]><table><tr><td>Outlook</td></tr></table><![endif]--><p>Metin</p>'), 'Metin');
  assert.equal(htmlToText('<![if !mso]><p>Görünür</p><![endif]>'), 'Görünür');
  assert.equal(htmlToText('<!--[if !mso]><!--><p>Görünür</p><!--<![endif]-->'), 'Görünür');
});

test('a > inside a quoted attribute does not end the tag', () => {
  for (const html of [
    '<p title="a>b">Metin</p>',
    "<p title='a>b'>Metin</p>",
    '<p title = "a>b" class=x>Metin</p>',
    '<p title="it\'s > 1">Metin</p>',
    '<img alt="1 > 0"/>Metin',
    '<a href="https://x/?a=1&b=>">Metin</a>',
  ]) assert.equal(htmlToText(html), 'Metin', html);
});

test('a stray quote outside an attribute value does not swallow the message', () => {
  for (const html of [
    "<p it's>Metin</p>",
    '<p ">Metin</p>',
    '<p class=a"b>Metin</p>',
    '<a href=/x?q="1>Metin</a>',
    '<p =">Metin</p>',
  ]) assert.equal(htmlToText(html), 'Metin', html);
});

test('script and style end at their own closing tag, whatever they contain', () => {
  assert.equal(htmlToText('<script>if (a<b && c="x) { }</script>Metin'), 'Metin');
  assert.equal(htmlToText('<style><!-- p > a { content: "<" } --></style >Metin'), 'Metin');
  assert.equal(htmlToText('<SCRIPT>"</style>"</SCRIPT>Metin'), 'Metin');
});

test('a < that opens no tag is text', () => {
  assert.equal(htmlToText('<p>3 < 5 ve 7 > 2</p>'), '3 < 5 ve 7 > 2');
});

test('unterminated comment, quote or script drops the rest and keeps what came before', () => {
  for (const tail of ['<!-- x <p>gizli</p>', '<!--', '<p title="x>gizli', "<p title='", '<script>gizli', '<p', '</p', '<![if']) {
    assert.equal(htmlToText(`<p>önce</p>${tail}`), 'önce', tail);
  }
});

test('cost grows with the input, not with its shape', () => {
  // A quadratic scan of 200k characters takes tens of seconds; a linear one a few
  // milliseconds. Two seconds tells them apart even on a slow, busy machine.
  const shapes = {
    'deep nesting': '<div>',
    'nested inline tags (no output)': '<b><i>',
    'wide list': '<li>x</li>',
    'comment openers': '<!--',
    'closed comments': '<!---->',
    'comments with a near miss': '<!-- --!-->',
    'conditional openers': '<![if mso]>',
    'angle brackets': '<',
    'angle brackets with letters': '<a',
    'closing brackets': '</',
    'open double quotes': '<a b="',
    'open single quotes': "<a b='",
    'alternating quotes': '<a b="\'>',
    'quotes without a value': '<a ">',
    'equals signs': '<a =',
    'empty scripts': '<script></script>',
    'script openers': '<script>',
    'script near misses': '<style></script>',
    ampersands: '&amp',
    'numeric references': '&#1',
    whitespace: ' \n',
  };
  for (const [name, unit] of Object.entries(shapes)) {
    for (const prefix of ['', '<b>', 'x']) {
      const start = process.hrtime.bigint();
      const text = htmlToText(prefix + unit.repeat(Math.ceil(400000 / unit.length)));
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(ms < 2000, `${name}: ${Math.round(ms)} ms`);
      assert.ok(text.length <= 20000, `${name}: output must be bounded`);
    }
  }
});
