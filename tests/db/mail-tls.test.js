/**
 * Does a password ever leave without encryption unless somebody chose that?
 *
 * Real clients (imapflow, nodemailer) against real sockets: servers that offer no
 * TLS, exactly what a mailbox looks like to us when somebody in between removes
 * STARTTLS from the answer. What matters is what the server got to see.
 *
 * Run: npm run test:db
 */
const net = require('node:net');
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

/** A server without TLS that records every line it is sent. */
async function plainServer(greeting, answer) {
  const lines = [];
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    sock.write(greeting);
    sock.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) { lines.push(line); sock.write(answer(line)); }
    });
  });
  server.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { lines, port: server.address().port, close: () => server.close() };
}

const imapServer = () => plainServer('* OK [CAPABILITY IMAP4rev1] ready\r\n', (line) => {
  const [tag, cmd] = line.split(' ');
  if (/^LOGIN$/i.test(cmd)) return `${tag} OK [CAPABILITY IMAP4rev1] in\r\n`;
  if (/^CAPABILITY$/i.test(cmd)) return `* CAPABILITY IMAP4rev1\r\n${tag} OK done\r\n`;
  if (/^(SELECT|EXAMINE)$/i.test(cmd)) return `* 0 EXISTS\r\n* OK [UIDVALIDITY 1] x\r\n* OK [UIDNEXT 1] x\r\n${tag} OK done\r\n`;
  if (/^(LIST|LSUB)$/i.test(cmd)) return `* LIST () "/" INBOX\r\n${tag} OK done\r\n`;
  if (/^LOGOUT$/i.test(cmd)) return `* BYE\r\n${tag} OK done\r\n`;
  return `${tag} OK done\r\n`;
});
const smtpServer = () => plainServer('220 x ESMTP\r\n', (line) => {
  if (/^(EHLO|HELO)/i.test(line)) return '250-x\r\n250 AUTH PLAIN LOGIN\r\n';
  if (/^AUTH/i.test(line)) return '235 ok\r\n';
  if (/^DATA/i.test(line)) return '354 go\r\n';
  if (line === '.' || /^(MAIL|RCPT|QUIT)/i.test(line)) return '250 ok\r\n';
  if (/^STARTTLS/i.test(line)) return '502 no\r\n';
  return '';
});

test('mail connections are encrypted unless plain was chosen', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const prior = process.env.SMTP_ALLOW_PRIVATE;
  process.env.SMTP_ALLOW_PRIVATE = '1';
  const imap = await imapServer();
  const smtp = await smtpServer();
  const other = await imapServer();
  t.after(async () => {
    if (prior === undefined) delete process.env.SMTP_ALLOW_PRIVATE; else process.env.SMTP_ALLOW_PRIVATE = prior;
    for (const s of [imap, smtp, other]) s.close();
    await db.teardown();
  });
  const { query } = require('../../src/providers/postgres/pool');
  const { encryptSecret } = require('../../src/utils/secretCrypto');
  const inbound = require('../../src/providers/postgres/inboundMailService');
  const mail = require('../../src/providers/postgres/notificationService');
  const box = { enabled: true, host: '127.0.0.1', port: imap.port, secure: false, user: 'u', pass: 'gizli', folder: 'INBOX' };
  const relay = { host: '127.0.0.1', port: smtp.port, secure: false, user: 'u', pass: 'gizli', from: 'u@test.local' };
  const store = (column, value) => query(`UPDATE app_settings SET ${column} = $1::jsonb WHERE id = 1`,
    [JSON.stringify({ ...value, pass: encryptSecret(value.pass) })]);
  t.beforeEach(() => { for (const s of [imap, smtp, other]) s.lines.length = 0; });
  const sawPassword = (s) => s.lines.some((l) => /LOGIN|AUTH|gizli/i.test(l.replace(/CAPABILITY.*/i, '')));

  await t.test('IMAP: refused before the password is sent, and the message says why', async () => {
    await assert.rejects(inbound.testConnection(box), /does not offer an encrypted connection/);
    assert.equal(sawPassword(imap), false);
    await inbound.saveConfig(box);
    assert.equal((await inbound.getConfig()).allowPlain, false);
    assert.equal((await inbound.poll()).skipped, true);
    assert.equal(sawPassword(imap), false);
  });

  await t.test('IMAP: works once plain is chosen', async () => {
    assert.deepEqual(await inbound.testConnection({ ...box, allowPlain: true }), { ok: true });
    assert.equal(sawPassword(imap), true);
  });

  await t.test('IMAP: a connection saved without TLS before the upgrade keeps working and is flagged', async () => {
    await store('imap_json', box);
    assert.equal((await inbound.getConfig()).allowPlain, true);
    assert.equal((await inbound.poll()).skipped, undefined);
    // The form of today does not send the field: saving it changes nothing.
    await inbound.saveConfig({ ...box, pass: '' });
    assert.equal((await inbound.getConfig()).allowPlain, true);
    assert.deepEqual(await inbound.testConnection({}), { ok: true });
  });

  await t.test('IMAP: the stored password does not follow to a weaker or different connection', async () => {
    await inbound.saveConfig({ ...box, allowPlain: false }); // STARTTLS required
    await assert.rejects(inbound.testConnection({ allowPlain: true }), /Enter the IMAP password/);
    await assert.rejects(inbound.testConnection({ port: other.port }), /does not offer an encrypted/);
    await assert.rejects(inbound.saveConfig({ ...box, pass: '', allowPlain: true }), /Re-enter the IMAP password/);
    await assert.rejects(inbound.saveConfig({ ...box, pass: '', host: '10.0.0.9' }), /Re-enter the IMAP password/);
    assert.equal(sawPassword(imap) || sawPassword(other), false);
    // Back to TLS is always fine.
    await inbound.saveConfig({ ...box, pass: '', secure: true, port: 993 });
    assert.equal((await inbound.getConfigRaw()).pass, 'gizli');
  });

  await t.test('SMTP: the same rules on any port', async () => {
    await assert.rejects(mail.sendTestEmail('a@test.local', relay), /did not start an encrypted connection/);
    assert.equal(sawPassword(smtp), false);
    await mail.saveMailConfig({ smtp: relay });
    await assert.rejects(mail.saveMailConfig({ smtp: { ...relay, pass: '', allowPlain: true } }), /Re-enter the SMTP password/);
    await mail.saveMailConfig({ smtp: { ...relay, allowPlain: true } });
    assert.equal((await mail.sendTestEmail('a@test.local')).sent, true);
  });

  await t.test('SMTP: a relay saved without TLS keeps working, port 587 stays strict', async () => {
    await store('smtp_json', relay);
    assert.equal((await mail.getMailConfig()).smtp.allowPlain, true);
    assert.equal((await mail.sendTestEmail('a@test.local')).sent, true);
    await store('smtp_json', { ...relay, port: 587 });
    assert.equal((await mail.getMailConfig()).smtp.allowPlain, false);
  });
});
