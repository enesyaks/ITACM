/**
 * What inbound mail may and may not do: answer robots, lose a message, open two
 * tickets, write on somebody else's ticket, or drop a file without a word.
 *
 * Run: npm run test:db
 */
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

test('inbound and outgoing mail', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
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

  await t.test('a temporary insert failure is retried on the next poll', async () => {
    const imap = fakeImap([message(101, 'Retry insert')], { uidNext: 102 });
    const undo = stub('imapflow', imap);
    try {
      await query(`
        CREATE FUNCTION fail_ticket() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'temporary failure'; END; $$;
        CREATE TRIGGER fail_insert BEFORE INSERT ON tickets FOR EACH ROW EXECUTE FUNCTION fail_ticket()
      `);
      try {
        assert.equal((await inbound.poll()).failed, 1);
      } finally {
        await query('DROP TRIGGER fail_insert ON tickets; DROP FUNCTION fail_ticket()');
      }
      await inbound.poll();
      await ticket('Retry insert');
    } finally { undo(); }
  });

  await t.test('a stale processing claim is recovered after a crash', async () => {
    await query(`INSERT INTO inbound_mail_log (message_id, imap_uid, from_addr, subject, status, processed_at)
      VALUES ('<qa012-102@test.local>', 102, $1, 'Interrupted', 'processing', now() - interval '1 hour')`, [ali]);
    await open(102, 'Interrupted');
  });

  await t.test('a quoted-printable NUL in the body still opens a ticket', async () => {
    await open(103, 'NUL body', {
      headers: ['Content-Type: text/plain', 'Content-Transfer-Encoding: quoted-printable'],
      body: 'bas=00son',
    });
  });

  await t.test('only normal mail gets an acknowledgement with bulk filtering off', async () => {
    const normal = await open(104, 'Normal mail');
    assert.ok(await waitForMail(ali, normal.number), 'normal mail got no acknowledgement');
    const auto = await open(105, 'Automatic reply', { headers: ['Auto-Submitted: auto-replied'] });
    assert.ok(!await waitForMail(ali, auto.number), 'an automatic reply was acknowledged');
  });

  await t.test('acknowledgements identify themselves as automatic', async () => {
    const tk = await open(106, 'Receipt header');
    const raw = await waitForMail(ali, tk.number);
    assert.ok(raw, 'missing acknowledgement');
    assert.match(raw.split('\r\n\r\n')[0], /^Auto-Submitted: auto-(generated|replied)\b/im);
  });

  await t.test('a new ticket keeps its PDF attachment', async (t) => {
    t.after(stub('../../src/utils/uploadScanner', { scanBuffer: async () => {} }));
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF').toString('base64');
    const tk = await open(107, 'Attached report', {
      headers: ['Content-Type: multipart/mixed; boundary="parts"'],
      body: [
        '--parts', 'Content-Type: text/plain', '', 'Rapor ekte.',
        '--parts', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="report.pdf"',
        'Content-Transfer-Encoding: base64', '', pdf, '--parts--',
      ].join('\n'),
    });
    const docs = await query('SELECT filename FROM ticket_documents WHERE ticket_id = $1', [tk.id]);
    assert.equal(docs.rowCount, 1);
  });

  await t.test('a forwarded message keeps the original content on a new ticket', async () => {
    const tk = await open(108, 'Forwarded report', {
      body: 'Bilginize.\n\n-----Original Message-----\nFrom: someone@example.com\n\nasil icerik',
    });
    assert.match(tk.description, /asil icerik/);
  });

  await t.test('a DMARC pass does not let a stranger reply to another requester’s ticket', async () => {
    const tk = await open(109, 'Private request');
    assert.equal(tk.requester_employee_id, employee.id);
    const result = await poll(message(110, `Re: [${tk.number}] Private request`, {
      from: 'other@yabanci.example',
      headers: ['Authentication-Results: mx.test.local; dmarc=pass header.from=yabanci.example'],
    }));
    assert.equal(result.failed, 0);
    const comments = await query('SELECT id FROM ticket_comments WHERE ticket_id = $1 AND NOT staff_only', [tk.id]);
    assert.equal(comments.rowCount, 0);
  });

  const logOf = async (uid) => (await query('SELECT * FROM inbound_mail_log WHERE imap_uid = $1', [uid])).rows[0];
  const count = async (sql, params) => (await query(`SELECT count(*)::int AS n FROM ${sql}`, params)).rows[0].n;
  const tickets = (subject) => count('tickets WHERE subject = $1', [subject]);
  /** Run `fn` while every write matched by `when` is refused, as in an outage. */
  async function refusing(table, event, when, fn) {
    await query(`CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'outage' USING ERRCODE = '57P03'; END; $$;
      CREATE TRIGGER refuse BEFORE ${event} ON ${table} FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION refuse()`);
    try { return await fn(); } finally { await query(`DROP TRIGGER refuse ON ${table}; DROP FUNCTION refuse()`); }
  }
  async function withBox(messages, fn) {
    const undo = stub('imapflow', fakeImap(messages, { uidNext: 9999 }));
    try { return await fn(); } finally { undo(); }
  }
  const pdf = (text) => Buffer.from(`%PDF-1.4\n${text}\n%%EOF`).toString('base64');
  const withFiles = (text, files) => ({
    headers: ['Content-Type: multipart/mixed; boundary="parts"'],
    body: [
      '--parts', 'Content-Type: text/plain; charset=utf-8', '', text,
      ...files.flatMap(([name, data, type = 'application/octet-stream', disposition = 'attachment']) => [
        '--parts', `Content-Type: ${type}`, `Content-Disposition: ${disposition}; filename="${name}"`,
        'Content-Transfer-Encoding: base64', '', data]),
      '--parts--',
    ].join('\n'),
  });

  await t.test('E1: a robot that does not say so gets ten receipts an hour, not one per mail', async () => {
    const robot = 'robot@test.local';
    await db.makeEmployee({ email: robot, status: 'Active' });
    await withBox(Array.from({ length: 13 }, (_, i) => message(201 + i, `Robot ${i}`, { from: robot })), () => inbound.poll());
    const until = Date.now() + 1500;
    while (Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    assert.equal(received.filter((m) => m.includes(`To: ${robot}\r\n`)).length, 10);
    assert.equal(await count("tickets WHERE requester_email = $1", [robot]), 13, 'every mail still became a ticket');
  });

  await t.test('E2: a failure after the ticket was written does not write another', async () => {
    const m = message(220, 'Half done');
    await withBox([m], async () => {
      await refusing('inbound_mail_log', 'UPDATE', "NEW.status = 'created'", () => inbound.poll());
      assert.equal((await logOf(220)).status, 'failed');
      assert.equal(await tickets('Half done'), 1);
      await inbound.poll();
    });
    assert.equal(await tickets('Half done'), 1);
    assert.equal((await logOf(220)).status, 'created');
  });

  await t.test('E2: a reply that failed halfway is not added twice', async () => {
    const tk = await open(221, 'Reply target');
    await withBox([message(222, `Re: [${tk.number}] x`, { body: 'tek yanit' })], async () => {
      await refusing('inbound_mail_log', 'UPDATE', "NEW.status = 'appended'", () => inbound.poll());
      await inbound.poll();
    });
    assert.equal(await count("ticket_comments WHERE ticket_id = $1 AND body LIKE 'tek yanit%'", [tk.id]), 1);
    assert.equal((await logOf(222)).status, 'appended');
  });

  await t.test('E2: many polls at once open one ticket per message, also when recovering', async () => {
    const boxes = [230, 231, 232].map((uid) => message(uid, `Racing ${uid}`));
    await query(`INSERT INTO inbound_mail_log (message_id, imap_uid, from_addr, subject, status, processed_at)
      VALUES ('<qa012-230@test.local>', 230, $1, 'Racing 230', 'processing', now() - interval '1 day')`, [ali]);
    await withBox(boxes, () => Promise.all(Array.from({ length: 6 }, () => inbound.poll())));
    for (const uid of [230, 231, 232]) assert.equal(await tickets(`Racing ${uid}`), 1, `uid ${uid}`);
  });

  await t.test('E2: even without the lock, one message cannot become two tickets', async () => {
    const parsed = { subject: 'No lock', text: 'x', from: { value: [{ address: ali }] } };
    const workId = require('node:crypto').randomUUID();
    const cfg = await inbound.getConfigRaw();
    const done = await Promise.allSettled(Array.from({ length: 5 }, () => inbound.createFromEmail(parsed, cfg, { workId })));
    assert.ok(done.some((d) => d.status === 'fulfilled'));
    assert.equal(await tickets('No lock'), 1);
    assert.equal((await inbound.createFromEmail(parsed, cfg, { workId })).ticketId, workId);
    assert.equal(await tickets('No lock'), 1);
  });

  await t.test('E2: a claim left by the old version is not repeated if its ticket exists', async () => {
    // What the old code leaves when it stops between the ticket and its record.
    const tk = await ticketService.createTicket({ type: 'incident', subject: 'Old crash' }, actor, { source: 'email', senderEmail: ali });
    const target = await open(240, 'Old reply target');
    await query("INSERT INTO ticket_comments (ticket_id, author_name, body) VALUES ($1, 'ali', 'eski yanit')", [target.id]);
    await query(`INSERT INTO inbound_mail_log (message_id, imap_uid, from_addr, subject, status, processed_at) VALUES
      ('<qa012-241@test.local>', 241, $1, 'Old crash', 'processing', now() - interval '6 minutes'),
      ('<qa012-242@test.local>', 242, $1, 'Re', 'processing', now() - interval '6 minutes')`, [ali]);
    await withBox([message(241, 'Old crash'), message(242, `Re: [${target.number}] x`, { body: 'eski yanit' })], () => inbound.poll());
    assert.equal(await tickets('Old crash'), 1);
    assert.equal((await logOf(241)).ticket_id, tk.id);
    assert.equal(await count("ticket_comments WHERE body LIKE 'eski yanit%'"), 1);
  });

  await t.test('E2: a message that keeps failing holds nobody up, stops, and can be opened by hand', async () => {
    const box = [message(250, 'Stubborn'), message(251, 'Next in line')];
    await withBox(box, async () => {
      await refusing('tickets', 'INSERT', "NEW.subject = 'Stubborn'", async () => {
        await inbound.poll();
        assert.equal(await tickets('Next in line'), 1);
        for (let i = 0; i < 12; i++) {
          await query('UPDATE inbound_mail_log SET retry_at = now() WHERE retry_at IS NOT NULL');
          await inbound.poll();
        }
      });
      const row = await logOf(250);
      assert.equal(row.status, 'failed');
      assert.equal(row.attempts, 10, 'a limited number of attempts');
      assert.equal(row.retry_at, null);
      await inbound.poll();
      assert.equal(await tickets('Stubborn'), 0, 'left to a person');

      const shown = (await inbound.getBlocklist()).recentSkips.find((x) => x.uid === 250);
      assert.equal(shown.status, 'failed');
      assert.match(shown.reason, /outage/);
      const both = await Promise.allSettled([inbound.release(shown.messageId), inbound.release(shown.messageId)]);
      assert.deepEqual(both.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    });
    assert.equal(await tickets('Stubborn'), 1);
  });

  await t.test('E2: an outage while re-reading a finished message does not reopen it', async () => {
    const tk = await ticketService.createTicket({ type: 'incident', subject: 'Finished' }, actor, { source: 'email', senderEmail: ali });
    await query(`INSERT INTO inbound_mail_log (message_id, imap_uid, from_addr, subject, status, ticket_id, processed_at)
      VALUES ('<qa012-255@test.local>', 255, $1, 'Finished', 'created', $2, now() - interval '1 day')`, [ali, tk.id]);
    await withBox([message(255, 'Finished')], async () => {
      const pg = require('../../src/providers/postgres/pool').pool;
      const real = pg.query;
      let cut = false;
      pg.query = function (sql, ...rest) { // the first claim hits a dropped connection
        if (!cut && /INSERT INTO inbound_mail_log/.test(sql)) { cut = true; return Promise.reject(new Error('dropped')); }
        return real.call(this, sql, ...rest);
      };
      try { await inbound.poll(); } finally { pg.query = real; }
      assert.equal(cut, true);
      assert.equal((await logOf(255)).status, 'created');
      await inbound.poll();
    });
    assert.equal(await tickets('Finished'), 1);
  });

  await t.test('E2: a different message under the same uid is never used instead', async () => {
    await query(`INSERT INTO inbound_mail_log (message_id, imap_uid, from_addr, subject, status, processed_at)
      VALUES ('<gone@test.local>', 260, $1, 'Gone', 'processing', now() - interval '1 hour'),
             ('<gone-too@test.local>', 260, $1, 'Gone too', 'skipped', now())`, [ali]);
    await withBox([message(260, 'Somebody else')], async () => {
      await inbound.poll();
      await assert.rejects(inbound.release('<gone-too@test.local>'), /no longer in the mailbox/);
    });
    const { rows } = await query("SELECT status, retry_at FROM inbound_mail_log WHERE message_id = '<gone@test.local>'");
    assert.deepEqual(rows[0], { status: 'failed', retry_at: null });
    assert.equal(await tickets('Somebody else'), 1, 'as itself, once');
  });

  const verified = (domain) => [`Authentication-Results: mx.test.local; dmarc=pass header.from=${domain}`];
  const publicComments = (id) => count("ticket_comments WHERE ticket_id = $1 AND NOT staff_only", [id]);

  await t.test('E4: a stranger gets a ticket of their own that says nothing about the other', async () => {
    const tk = await open(270, 'Confidential');
    await poll(message(271, `Re: [${tk.number}] Confidential`, { from: 'x@yabanci.example', headers: verified('yabanci.example') }));
    const { rows: [own] } = await query("SELECT * FROM tickets WHERE requester_email = 'x@yabanci.example'");
    assert.doesNotMatch(own.description, new RegExp(tk.number));
    assert.equal(await publicComments(own.id), 0, 'the pointer is for staff only');
    assert.equal(await count('ticket_comments WHERE ticket_id = $1 AND staff_only', [own.id]), 1);
  });

  await t.test('E4: who has business on a ticket can reply to it', async () => {
    const tk = await open(280, 'Shared work');
    const user = (name, role) => query(`INSERT INTO users (username, email, password_hash, role, permission_group_id)
      SELECT $1::text, $1::text || '@test.local', 'x', $2::text, id FROM permission_groups WHERE name = $2::text`, [name, role]);
    await query(`INSERT INTO permission_entries (group_id, resource, action)
      SELECT id, 'ticket', 'read' FROM permission_groups WHERE name = 'Helpdesk' ON CONFLICT DO NOTHING`);
    await user('desk1', 'Helpdesk');
    await user('viewer1', 'Viewer');
    await query("UPDATE tickets SET assignee_user_id = (SELECT id FROM users WHERE username = 'viewer1') WHERE id = $1", [tk.id]);
    const reply = async (uid, from, headers) => {
      const before = await publicComments(tk.id);
      await poll(message(uid, `Re: [${tk.number}] x`, { from, headers }));
      return (await publicComments(tk.id)) - before;
    };
    assert.equal(await reply(281, ali), 1, 'the requester');
    assert.equal(await reply(282, 'desk1@test.local', verified('test.local')), 1, 'staff who can open it');
    assert.equal(await reply(283, 'desk1@test.local'), 0, 'an unverified address claiming to be staff');
    assert.equal(await reply(284, 'viewer1@test.local', verified('test.local')), 0, 'an assignee who cannot open it');

    const boss = await db.makeEmployee({ email: 'boss@test.local', status: 'Active' });
    const { rows: [ar] } = await query(`INSERT INTO approval_requests (type, status, step_state)
      VALUES ('ticket_request', 'pending', $1::jsonb) RETURNING id`, [JSON.stringify([{ employeeId: boss.id, name: 'Boss', status: 'pending' }])]);
    await query('UPDATE tickets SET approval_request_id = $2 WHERE id = $1', [tk.id, ar.id]);
    assert.equal(await reply(285, 'boss@test.local', verified('test.local')), 1, 'the approver it waits on');
  });

  await t.test('E4: somebody without a record can answer on the ticket they raised', async () => {
    const from = 'musteri@example.com';
    const tk = await open(290, 'From outside', { from });
    await poll(message(291, `Re: [${tk.number}] From outside`, { from, body: 'ek bilgi' }));
    assert.equal(await publicComments(tk.id), 1);
  });

  await t.test('E5: files that cannot be kept are named on the ticket with the reason', async (t2) => {
    const virus = pdf('EVIL');
    t2.after(stub('../../src/utils/uploadScanner', { scanBuffer: async (buf) => {
      if (buf.includes('EVIL')) throw Object.assign(new Error('blocked'), { details: { code: 'upload_blocked' } });
    } }));
    const tk = await open(300, 'Mixed files', withFiles('Ekler', [
      ['iyi.pdf', pdf('a')], ['kotu.pdf', virus], ['betik.exe', Buffer.from('MZ not allowed here').toString('base64')],
      ['buyuk.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(9 * 1024 * 1024)]).toString('base64')],
      ['satirici.pdf', pdf('b'), 'application/pdf', 'inline'],
    ]));
    const docs = (await query('SELECT filename FROM ticket_documents WHERE ticket_id = $1 ORDER BY 1', [tk.id])).rows.map((r) => r.filename);
    assert.deepEqual(docs, ['iyi.pdf', 'satirici.pdf']);
    const { rows: [note] } = await query('SELECT body, internal FROM ticket_comments WHERE ticket_id = $1', [tk.id]);
    assert.match(note.body, /kotu\.pdf — virüs taramasında engellendi/);
    assert.match(note.body, /betik\.exe — dosya türü/);
    assert.match(note.body, /buyuk\.pdf — 8 MB/);
    assert.equal(note.internal, false, 'the sender has to see it too');
  });

  await t.test('E5: with the scanner down the reply is kept and says which file is missing', async (t2) => {
    let calls = 0;
    t2.after(stub('../../src/utils/uploadScanner', { scanBuffer: async () => {
      calls++; throw Object.assign(new Error('down'), { details: { code: 'scan_unavailable' } });
    } }));
    const tk = await open(310, 'Scanner down');
    await poll(message(311, `Re: [${tk.number}] x`, withFiles('Buyrun', [['bir.pdf', pdf('1')], ['iki.pdf', pdf('2')]])));
    const bodies = (await query('SELECT body FROM ticket_comments WHERE ticket_id = $1 ORDER BY created_at', [tk.id])).rows.map((r) => r.body);
    assert.match(bodies[0], /^Buyrun/);
    assert.match(bodies[1], /bir\.pdf — virüs taraması yapılamadı\n• iki\.pdf/);
    assert.equal(calls, 1, 'not waited for once per file');
  });

  await t.test('E5: trying again does not store a file twice', async (t2) => {
    t2.after(stub('../../src/utils/uploadScanner', { scanBuffer: async () => {} }));
    await withBox([message(320, 'Files once', withFiles('x', [['a.pdf', pdf('1')], ['a.pdf', pdf('2')], ['z.zip', 'UEsDBA==']]))], async () => {
      await refusing('inbound_mail_log', 'UPDATE', "NEW.status = 'created'", () => inbound.poll());
      await inbound.poll();
    });
    const tk = await ticket('Files once');
    assert.equal(await count('ticket_documents WHERE ticket_id = $1', [tk.id]), 2);
    assert.equal(await count('ticket_comments WHERE ticket_id = $1', [tk.id]), 1, 'one note about the zip');
  });

  await t.test('E6: a reply is still trimmed', async () => {
    const tk = await open(330, 'Trim me');
    await poll(message(331, `Re: [${tk.number}] x`, { body: 'Tamam.\n\n-----Original Message-----\neski metin' }));
    const { rows: [c] } = await query('SELECT body FROM ticket_comments WHERE ticket_id = $1', [tk.id]);
    assert.doesNotMatch(c.body, /eski metin/);
  });
});
