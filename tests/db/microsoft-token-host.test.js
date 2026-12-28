/**
 * Card 033: an access token issued by Microsoft goes to Microsoft's mail servers
 * and nowhere else, whether the server name comes from a test request or from the
 * saved settings, and never without encryption.
 *
 * Real clients against a local server that records what it is sent. The token is
 * made up; the token request is answered here and never leaves the machine.
 *
 * Run: npm run test:db
 */
const dns = require('node:dns');
const net = require('node:net');
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

const TOKEN = 'made-up-token-for-this-test';
const TENANT = 'tenant.test.local';

/** A server without TLS that offers token sign-in and keeps every line. */
async function recorder(greeting, answer) {
  const lines = [];
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    sock.write(greeting);
    sock.on('data', (chunk) => { for (const l of chunk.toString().split('\r\n').filter(Boolean)) { lines.push(l); sock.write(answer(l)); } });
  });
  server.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  return { lines, port: server.address().port, close: () => server.close() };
}
const imapServer = () => recorder('* OK [CAPABILITY IMAP4rev1 AUTH=XOAUTH2 SASL-IR] ready\r\n', (l) => {
  const [tag, cmd] = l.split(' ');
  return /^CAPABILITY$/i.test(cmd) ? `* CAPABILITY IMAP4rev1 AUTH=XOAUTH2 SASL-IR\r\n${tag} OK done\r\n` : `${tag} NO no\r\n`;
});
const smtpServer = () => recorder('220 x ESMTP\r\n', (l) => (/^EHLO/i.test(l) ? '250-x\r\n250 AUTH XOAUTH2\r\n' : /^QUIT/i.test(l) ? '221 bye\r\n' : '535 no\r\n'));

test('a Microsoft token only goes to Microsoft', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const prior = process.env.SMTP_ALLOW_PRIVATE;
  process.env.SMTP_ALLOW_PRIVATE = '1';
  const imap = await imapServer(); const smtp = await smtpServer();
  const realFetch = global.fetch;
  let tokens = 0;
  global.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/login\.microsoftonline\.com\//);
    tokens++;
    return { ok: true, status: 200, json: async () => ({ access_token: TOKEN, expires_in: 3600 }) };
  };
  t.mock.method(dns.promises, 'lookup', async (h) => [{ address: h === '127.0.0.1' ? h : '198.51.100.7', family: 4 }]);
  for (const level of ['warn', 'error', 'log']) t.mock.method(console, level, () => {});
  t.after(async () => {
    global.fetch = realFetch;
    if (prior === undefined) delete process.env.SMTP_ALLOW_PRIVATE; else process.env.SMTP_ALLOW_PRIVATE = prior;
    imap.close(); smtp.close();
    await db.teardown();
  });
  const { query } = require('../../src/providers/postgres/pool');
  const { encryptSecret } = require('../../src/utils/secretCrypto');
  const { forgetMailToken } = require('../../src/utils/mailOAuth');
  const inbound = require('../../src/providers/postgres/inboundMailService');
  const mail = require('../../src/providers/postgres/notificationService');

  const app = { authMethod: 'oauth2_ms', oauthTenant: TENANT, oauthClientId: 'client', oauthClientSecret: 'made-up', user: 'desk@test.local' };
  const box = { ...app, enabled: true, secure: false, allowPlain: true, folder: 'INBOX' };
  const relay = { ...app, secure: false, allowPlain: true, from: 'desk@test.local' };
  const store = (column, value) => query(`UPDATE app_settings SET ${column} = $1::jsonb WHERE id = 1`,
    [JSON.stringify({ ...value, oauthClientSecret: encryptSecret(value.oauthClientSecret) })]);
  const evilImap = { host: '127.0.0.1', port: imap.port, secure: false, allowPlain: true };
  const evilSmtp = { host: '127.0.0.1', port: smtp.port };
  const refusal = (err) => err.status === 400 && err.details?.code === 'mail_microsoft_host';
  t.beforeEach(() => { tokens = 0; imap.lines.length = 0; smtp.lines.length = 0; forgetMailToken({ provider: 'microsoft', tenant: TENANT, clientId: 'client' }); });
  const nothingLeft = () => {
    assert.deepEqual([...imap.lines, ...smtp.lines], [], 'the other server was not even contacted');
    assert.equal(tokens, 0, 'no token was requested for it');
  };

  await t.test('IMAP: a test or folder list with another server', async () => {
    await store('imap_json', box);
    await assert.rejects(inbound.testConnection(evilImap), refusal);
    await assert.rejects(inbound.listFolders(evilImap), refusal);
    nothingLeft();
  });

  await t.test('IMAP: saved settings with another server', async () => {
    await store('imap_json', { ...box, ...evilImap });
    await query(`INSERT INTO inbound_mail_log (message_id, imap_uid, status) VALUES ('m1', 1, 'skipped')`);
    await assert.rejects(inbound.poll(), refusal);
    await assert.rejects(inbound.testConnection({}), refusal);
    await assert.rejects(inbound.release('m1'), refusal);
    nothingLeft();
  });

  await t.test('IMAP: such settings can be switched off, but not saved as active', async () => {
    await assert.rejects(inbound.saveConfig({ ...box, ...evilImap }), refusal);
    assert.equal((await inbound.saveConfig({ ...box, ...evilImap, enabled: false })).enabled, false);
    assert.equal((await inbound.saveConfig({ ...box, host: '' })).enabled, true);
  });

  await t.test('SMTP: a test message with another server, also when a token is already cached', async () => {
    await store('smtp_json', { ...relay, host: '' });
    await assert.rejects(mail.sendTestEmail('a@test.local', { ...relay, ...evilSmtp }), refusal);
    nothingLeft();
  });

  await t.test('SMTP: saved settings with another server', async () => {
    await assert.rejects(mail.saveMailConfig({ smtp: { ...relay, ...evilSmtp } }), refusal);
    await store('smtp_json', { ...relay, ...evilSmtp });
    await assert.rejects(mail.sendTestEmail('a@test.local'), refusal);
    nothingLeft();
    // A queued ticket mail fails for good and says why in the outbox.
    await assert.rejects(mail.sendMail({ topic: 'ticket', to: 'a@test.local', subject: 's', text: 't' }), refusal);
    const { rows } = await query("SELECT state, error_code FROM outgoing_mail WHERE topic = 'ticket'");
    assert.deepEqual(rows, [{ state: 'failed', error_code: 'MICROSOFT_HOST' }]);
  });

  await t.test('a password account keeps its own server', async () => {
    await inbound.saveConfig({ enabled: true, ...evilImap, user: 'u', pass: 'made-up' });
    await assert.rejects(inbound.testConnection({}), (err) => err.details.code === 'imap_failed');
    assert.ok(imap.lines.length);
    await assert.rejects(inbound.testConnection({ ...evilImap, host: 'mail.other.test' }), (err) => err.details.code === 'secret_again');
  });

  await t.test('Microsoft’s own servers are used, always encrypted', async () => {
    const seen = [];
    t.mock.method(require('imapflow'), 'ImapFlow', function ImapFlow(options) {
      seen.push(options);
      return { on() {}, connect: async () => {}, list: async () => [], logout: async () => {}, close() {} };
    });
    t.mock.method(require('nodemailer'), 'createTransport', (options) => {
      seen.push(options);
      return { use() {}, sendMail: async () => ({}) };
    });
    await store('imap_json', box);
    await store('smtp_json', { ...relay, host: '' });
    await inbound.listFolders({ host: '', secure: false, allowPlain: true });
    await inbound.listFolders({ host: 'Outlook.Office365.US', secure: false, allowPlain: true });
    await mail.sendTestEmail('a@test.local');
    await mail.sendTestEmail('a@test.local', { ...relay, host: 'smtp.partner.outlook.cn', port: 587 });
    assert.deepEqual(seen.map((o) => o.host), ['outlook.office365.com', 'outlook.office365.us', 'smtp.office365.com', 'smtp.partner.outlook.cn']);
    assert.deepEqual(seen.map((o) => o.doSTARTTLS ?? o.requireTLS), [true, true, true, true]);
    assert.ok(seen.every((o) => o.auth.accessToken === TOKEN));
  });
});
