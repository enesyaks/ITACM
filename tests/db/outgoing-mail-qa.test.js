const net = require('node:net');
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('./helpers/db');

function fakeImap(messages, box = {}) {
  const seen = [];
  const ranges = [];
  const state = { streaming: false, delivered: 0, dropped: false };
  const guard = () => {
    if (state.streaming) throw new Error('Connection not available');
    if (state.dropped) throw new Error('Connection not available');
  };
  class ImapFlow {
    on() {}
    async connect() {}
    async getMailboxLock() {
      this.mailbox = {
        exists: box.exists != null ? box.exists : messages.length,
        uidNext: box.uidNext != null ? box.uidNext : 1,
        uidValidity: box.uidValidity != null ? box.uidValidity : '900',
      };
      return { release() {} };
    }
    async search(range) { guard(); ranges.push(range); return messages.map((m) => m.uid); }
    async fetchOne(uid) {
      guard();
      if (box.dropAfter != null && state.delivered >= box.dropAfter) {
        state.dropped = true;
        throw new Error('Connection not available');
      }
      state.delivered += 1;
      return messages.find((m) => String(m.uid) === String(uid)) || null;
    }
    async *fetch(range) {
      guard(); ranges.push(range); state.streaming = true;
      try { for (const m of messages) yield m; } finally { state.streaming = false; }
    }
    async messageFlagsAdd(uid) { guard(); seen.push(Number(uid)); return true; }
    async logout() { guard(); }
    async close() {}
  }
  return { ImapFlow, seen, ranges };
}

function stub(name, exports) {
  const id = require.resolve(name);
  const prev = require.cache[id];
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] };
  return () => { if (prev) require.cache[id] = prev; else delete require.cache[id]; };
}

function smtpSink() {
  const received = [];
  const server = net.createServer((sock) => {
    let data = false;
    let body = '';
    sock.write('220 sink ESMTP\r\n');
    sock.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (data) {
        body += text;
        if (body.includes('\r\n.\r\n')) {
          data = false;
          received.push(body.slice(0, body.indexOf('\r\n.\r\n')));
          body = '';
          sock.write('250 OK queued\r\n');
        }
        return;
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-sink\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd === 'AUTH') sock.write('235 accepted\r\n');
        else if (cmd === 'MAIL' || cmd === 'RCPT') sock.write('250 OK\r\n');
        else if (cmd === 'DATA') { data = true; sock.write('354 go ahead\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    });
    sock.on('error', () => {});
  });
  return { server, received };
}

const ali = 'ali@test.local';

function message(uid, subject, { from = ali, headers = [], body = 'Ariza var' } = {}) {
  const source = [
    `From: ${from}`, 'To: help@test.local', `Subject: ${subject}`,
    `Message-ID: <qa012-${uid}@test.local>`, 'MIME-Version: 1.0',
    ...headers, '', body, '',
  ].join('\n').replace(/\n/g, '\r\n');
  return { uid, source: Buffer.from(source) };
}

test('outgoing mail: replies, access and manual retry', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const { server, received } = smtpSink();
  server.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = server.address().port;
  const priorAllow = process.env.SMTP_ALLOW_PRIVATE;
  process.env.SMTP_ALLOW_PRIVATE = '1';
  t.after(() => {
    if (priorAllow === undefined) delete process.env.SMTP_ALLOW_PRIVATE;
    else process.env.SMTP_ALLOW_PRIVATE = priorAllow;
    return new Promise((r) => server.close(r)).then(() => db.teardown());
  });

  const { query } = require('../../src/providers/postgres/pool');
  const inbound = require('../../src/providers/postgres/inboundMailService');
  const ticketService = require('../../src/providers/postgres/ticketService');
  const notify = require('../../src/providers/postgres/notificationService');
  const mailHistory = require('../../src/providers/postgres/mailHistory');

  const { rows: [owner] } = await query("SELECT id, username, email, role FROM users WHERE role = 'Owner' LIMIT 1");
  const actor = { ...owner, uid: owner.id };
  const employee = await db.makeEmployee({ email: ali, status: 'Active' });
  await notify.saveMailConfig({
    smtp: { host: '127.0.0.1', port, secure: false, allowPlain: true, user: 'desk', pass: 'secret', from: 'desk@itacm.test' },
    notify: { enabled: true, to: ['ops@itacm.test'], ticketUpdates: true, ticketAck: true, ackUnknownSenders: false },
  });

  const configure = (extra = {}) => query(
    'UPDATE app_settings SET imap_json = $1::jsonb WHERE id = 1',
    [JSON.stringify({
      enabled: true, host: '10.0.0.5', user: 'help@test.local', folder: 'INBOX', ...extra,
    })]
  );

  t.beforeEach(async () => {
    await query('DELETE FROM inbound_mail_log');
    await query('UPDATE app_settings SET ticketing_enabled = true');
    await configure({
      blockBulk: false, authServId: 'mx.test.local',
      watch: { folder: 'INBOX', uidValidity: '900', uid: 100 },
    });
  });

  async function poll(msg) {
    const undo = stub('imapflow', fakeImap([msg], { uidNext: msg.uid + 1 }));
    try { return await inbound.poll(); } finally { undo(); }
  }

  async function ticket(subject) {
    const { rows } = await query('SELECT * FROM tickets WHERE subject = $1', [subject]);
    assert.equal(rows.length, 1, `expected one ticket for ${subject}`);
    return rows[0];
  }

  async function open(uid, subject, opts) {
    await poll(message(uid, subject, opts));
    return ticket(subject);
  }

  async function waitForMail(to, number, text = '') {
    const until = Date.now() + 3000;
    while (Date.now() < until) {
      const raw = received.find((mail) => mail.includes(`To: ${to}\r\n`)
        && mail.includes(`[${number}]`) && mail.includes(text));
      if (raw) return raw;
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  await t.test('a public staff reply reaches an unknown sender', async () => {
    const from = 'outside@example.com';
    const tk = await open(111, 'External request', { from });
    const body = 'Sorun giderildi.';
    await ticketService.addComment(tk.id, { body, internal: false }, actor);
    assert.ok(await waitForMail(from, tk.number, body), 'the sender received no reply');
  });

  await t.test('an assignee who lost ticket access gets no requester replies', async () => {
    const { rows: [agent] } = await query(`INSERT INTO users (username, email, password_hash, role, permission_group_id)
      VALUES ('agent', 'agent@test.local', 'x', 'Helpdesk',
        (SELECT id FROM permission_groups WHERE is_system AND name = 'Helpdesk')) RETURNING id`);
    const tk = await open(113, 'Reassigned access');
    await query('UPDATE tickets SET assignee_user_id = $2 WHERE id = $1', [tk.id, agent.id]);
    await poll(message(114, `Re: [${tk.number}] x`, { body: 'first reply' }));
    assert.ok(await waitForMail('agent@test.local', tk.number, 'first reply'), 'the built-in Helpdesk group reads tickets, so its member is told');
    await query(`UPDATE users SET role = 'Viewer', permission_group_id =
      (SELECT id FROM permission_groups WHERE name = 'Viewer') WHERE id = $1`, [agent.id]);
    await poll(message(115, `Re: [${tk.number}] x`, { body: 'second reply' }));
    assert.ok(!await waitForMail('agent@test.local', tk.number, 'second reply'), 'reply text went to a user without access');
  });

  await t.test('a failed ticket mail with only the company logo can be retried', async () => {
    const logo = { filename: 'logo.png', content: Buffer.from('89504e470d0a1a0a', 'hex'),
      cid: 'companylogo', contentType: 'image/png' };
    const mail = { topic: 'ticket', to: ali, subject: 'Update', html: '<img src="cid:companylogo">', attachments: [logo] };
    await assert.rejects(mailHistory.track(mail, async () => {
      throw Object.assign(new Error('relay unavailable'), { code: 'QA012' });
    }), /relay unavailable/);
    const { rows } = await query("SELECT payload FROM outgoing_mail WHERE topic = 'ticket' AND state = 'failed' AND error_code = 'QA012'");
    assert.equal(rows.length, 1);
    assert.ok(rows[0].payload, 'missing retry payload');
  });
});
