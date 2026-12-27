/**
 * Inbound mail does not run mailparser's own HTML-to-text conversion: its time
 * still grows with the square of very wide markup, and the poller parses
 * unauthenticated, attacker-supplied email. These tests pin the extractor's jobs:
 *   1. an HTML-only message still yields readable body text (no content loss), and
 *   2. deeply nested / oversized hostile markup is handled in bounded time.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { simpleParser } = require('mailparser');
const { htmlToText, MAIL_PARSE_OPTIONS, TRUNCATED_NOTE } = require('../src/utils/htmlToText');

test('HTML-only email keeps readable body text', () => {
  const html = '<html><body><p>Merhaba <b>d&uuml;nya</b>, bu bir '
    + '<a href="https://x">bağlantı</a>.</p><p>İkinci paragraf.</p></body></html>';
  const text = htmlToText(html);
  assert.match(text, /Merhaba dünya, bu bir bağlantı \[https:\/\/x\]\./);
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
    '<a name="b=>">Metin</a>',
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
  // A quadratic scan of 2M characters takes minutes; a linear one milliseconds. Two seconds tells them apart even on a slow, busy machine.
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
    'open links': '<a href="https://x.test">',
    'links with text': '<a href=https://x.test>x</a>',
    'title openers': '<title>',
    'invisible characters': '&zwnj;',
  };
  for (const [name, unit] of Object.entries(shapes)) {
    for (const prefix of ['', '<b>', 'x']) {
      const start = process.hrtime.bigint();
      const text = htmlToText(prefix + unit.repeat(Math.ceil(2000000 / unit.length)));
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(ms < 2000, `${name}: ${Math.round(ms)} ms`);
      assert.ok(text.length <= 20000, `${name}: output must be bounded`);
    }
  }
});

test('whitespace does not use up the output limit', () => {
  const indented = `${' '.repeat(60)}<tr>\n`.repeat(340);
  assert.equal(htmlToText(`<table>${indented}</table>ASIL METIN`), 'ASIL METIN');
  assert.equal(htmlToText(`${'&nbsp;'.repeat(9000)}ASIL METIN`), 'ASIL METIN');
  assert.equal(htmlToText(`${'&nbsp;&zwnj;'.repeat(9000)}ASIL METIN`), 'ASIL METIN');
  assert.equal(htmlToText(`${'<br>'.repeat(30000)}ASIL METIN`), 'ASIL METIN');
  assert.equal(htmlToText('می&zwnj;خواهم'), 'می\u200cخواهم', 'a joiner inside a word stays');
});

test('an embedded image, stylesheet or comment does not cut the text after it', () => {
  const big = 'A'.repeat(600000);
  for (const html of [
    `<p>Merhaba</p><img src="data:image/png;base64,${big}"><p>Asıl sorun</p>`,
    `<p>Merhaba</p><img src=data:image/png;base64,${big}><p>Asıl sorun</p>`,
    `<p>Merhaba</p><td style="background:url('data:image/png;base64,${big}')"><p>Asıl sorun</p>`,
    `<p>Merhaba</p><style>${big}</style><p>Asıl sorun</p>`,
    `<p>Merhaba</p><!--[if mso]>${big}<![endif]--><p>Asıl sorun</p>`,
  ]) assert.match(htmlToText(html), /^Merhaba\n+Asıl sorun$/, html.slice(0, 60));
});

test('text that is cut says so, and only then', () => {
  for (const html of [`<p>${'söz '.repeat(20000)}</p>son`, `${'<b></b>'.repeat(60000)}son`]) {
    const text = htmlToText(html);
    assert.ok(text.endsWith(TRUNCATED_NOTE), 'marks the cut');
    assert.ok(text.length <= 20000, 'note included in the limit');
  }
  assert.ok(!htmlToText(`<p>${'söz '.repeat(3000)}</p>`).includes(TRUNCATED_NOTE));
  assert.ok(!htmlToText('<p>önce</p><!-- açık').includes(TRUNCATED_NOTE));
});

test('a link keeps its address next to its text', () => {
  for (const [html, want] of [
    ['<a href="https://kotu.test/giris?a=1&amp;b=2">tıkla</a> dedi', 'tıkla [https://kotu.test/giris?a=1&b=2] dedi'],
    ["<a class=x HREF = 'http://kotu.test'>https://banka.test</a>", 'https://banka.test [http://kotu.test]'],
    ['<a href=https://x.test/y>tıkla</a>', 'tıkla [https://x.test/y]'],
    ['<a href="https://x.test"><div>tıkla</div></a>son', 'tıkla [https://x.test]\nson'],
    ['<a href="https://x.test"><img src="cid:a"></a>', '[https://x.test]'],
    ['<a href="mailto:a@x.test">yaz</a>', 'yaz [mailto:a@x.test]'],
    // the text already is the address
    ['<a href="https://x.test/">https://x.test</a>', 'https://x.test'],
    ['<a href="https://x.test/?a=1&amp;b=2">https://x.test/?a=1&amp;b=2</a>', 'https://x.test/?a=1&b=2'],
    ['<a href="mailto:a@x.test">a@x.test</a>', 'a@x.test'],
    // schemes that are not an address to show
    ['<a href="javascript:alert(1)">tıkla</a>', 'tıkla'],
    ['<a href="data:text/html,x">tıkla</a>', 'tıkla'],
    ['<a href="#ust">tıkla</a> <a name="x">y</a>', 'tıkla y'],
    // left open, or opened twice
    ['<a href="https://x.test">tıkla', 'tıkla [https://x.test]'],
    ['<a href="https://x.test">bir<a href="https://y.test">iki</a>', 'bir [https://x.test]iki [https://y.test]'],
    ['<abbr href="https://x.test">kısa</abbr>', 'kısa'],
  ]) assert.equal(htmlToText(html), want, html);
});

test('a link address cannot smuggle layout into the text', () => {
  assert.equal(htmlToText('<a href="https://x.test/a\n\nb c&#8238;d">t</a>'), 't [https://x.test/ab%20c%E2%80%AEd]');
  const text = htmlToText(`<a href="https://x.test/${'a'.repeat(50000)}">t</a> son`);
  assert.ok(text.length < 3000 && text.endsWith('…] son'), 'a huge address is shortened');
});

test('the document title is not part of the message', () => {
  assert.equal(htmlToText('<head><title>Haftalık bülten</title></head><p>Merhaba</p>'), 'Merhaba');
});

/* ---- through the real mailparser, with the options the poller uses ---- */

const mime = (html, image) => [
  'From: a@x.test', 'Subject: t', 'MIME-Version: 1.0', 'Content-Type: multipart/related; boundary=B', '',
  '--B', 'Content-Type: text/html; charset=utf-8', '', html,
  ...(image ? ['--B', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-ID: <a>',
    'Content-Disposition: inline; filename=a.png', '', image.toString('base64').replace(/.{76}/g, '$&\n')] : []),
  '--B--', '',
].join('\r\n');

test('a mail with an inline image yields all of its text', async () => {
  const parsed = await simpleParser(mime('<p>Merhaba</p><img src="cid:a"><p>Asıl sorun</p>', Buffer.alloc(300000, 7)), MAIL_PARSE_OPTIONS);
  assert.match(htmlToText(parsed.html), /^Merhaba\n+Asıl sorun$/);
  assert.equal(parsed.attachments.length, 1);
  assert.equal(parsed.attachments[0].related, true, 'still recognised as an embedded image');
});

test('a very wide mail is parsed in time that grows with its size', async () => {
  // mailparser's own conversion needs about 4 s for 1.6 MB of the first shape and
  // four times that for 3.2 MB; without it both take well under 0.2 s.
  for (const unit of ['<img src="cid:a">', '<li>', '<a href="https://x.test">x</a>', '<p>x</p>']) {
    const source = mime(unit.repeat(Math.ceil(3200000 / unit.length)), Buffer.alloc(100, 7));
    const start = process.hrtime.bigint();
    const parsed = await simpleParser(source, MAIL_PARSE_OPTIONS);
    htmlToText(parsed.html);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 4000, `${unit}: ${Math.round(ms)} ms`);
  }
});
