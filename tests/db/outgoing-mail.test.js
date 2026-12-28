/**
 * The outgoing queue: what is retried, what is not, and that nothing leaves
 * twice. A scripted relay on a real socket stands in for the mail server, since
 * the difference between "refused" and "the line went dead" only exists there.
 */
const net = require('node:net');
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

/** `relay.script(stage, address)` may return a reply, 'drop' to cut the line, or nothing. */
function makeRelay() {
  const relay = { received: [], script: () => null };
  relay.server = net.createServer((sock) => {
    let body = null;
    let rcpt = [];
    const answer = (stage, usual, arg) => {
      const said = relay.script(stage, arg);
      if (said === 'drop') { sock.destroy(); return false; }
      sock.write((said || usual) + '\r\n');
      return !said;
    };
    sock.write('220 relay ESMTP\r\n');
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (body !== null) {
        body += text;
        const end = body.indexOf('\r\n.\r\n');
        if (end < 0) return;
        const raw = body.slice(0, end);
        body = null;
        if (relay.script('body') !== 'drop') { if (answer('accept', '250 OK')) relay.received.push({ raw, rcpt }); }
        else { relay.received.push({ raw, rcpt }); sock.destroy(); }
        return;
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') sock.write('250-relay\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd === 'MAIL') { rcpt = []; if (!answer('mail', '250 OK') && sock.destroyed) return; }
        else if (cmd === 'RCPT') { const a = /<(.*?)>/.exec(line)[1]; if (answer('rcpt', '250 OK', a)) rcpt.push(a); }
        else if (cmd === 'DATA') { if (answer('data', '354 go')) body = ''; }
        else if (cmd === 'AUTH') sock.write('235 accepted\r\n');
        else if (cmd === 'QUIT') sock.end('221 bye\r\n');
        else sock.write('250 OK\r\n');
      }
    });
  });
  return relay;
}

test('outgoing mail queue', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const relay = makeRelay();
  await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
  const priorAllow = process.env.SMTP_ALLOW_PRIVATE;
  process.env.SMTP_ALLOW_PRIVATE = '1';
  t.after(async () => {
    if (priorAllow === undefined) delete process.env.SMTP_ALLOW_PRIVATE; else process.env.SMTP_ALLOW_PRIVATE = priorAllow;
    await new Promise((r) => relay.server.close(r));
    await db.teardown();
  });

  const { query } = require('../../src/providers/postgres/pool');
  const mail = require('../../src/providers/postgres/notificationService');
  const history = require('../../src/providers/postgres/mailHistory');
  const tickets = require('../../src/providers/postgres/ticketService');
  const docs = require('../../src/providers/postgres/documentService');

  const smtp = { host: '127.0.0.1', port: relay.server.address().port, secure: false, allowPlain: true, user: 'desk', pass: 'secret', from: 'desk@itacm.test' };
  const notify = { enabled: true, to: ['ops@itacm.test'], ticketUpdates: true, ticketAck: true, ackUnknownSenders: false };
  await mail.saveMailConfig({ smtp, notify });
  const { rows: [owner] } = await query("SELECT id, username, email, role FROM users WHERE role='Owner' LIMIT 1");
  const actor = { ...owner, uid: owner.id };

  const letter = (extra) => ({ topic: 'ticket', to: 'someone@example.com', subject: 'Hello', text: 'Body', ...extra });
  const last = async () => (await query('SELECT * FROM outgoing_mail ORDER BY created_at DESC LIMIT 1')).rows[0];
  const row = async (id) => (await query('SELECT * FROM outgoing_mail WHERE id=$1', [id])).rows[0];
  const due = () => query("UPDATE outgoing_mail SET next_at=now()-interval '1 second' WHERE state='queued'");
  const until = async (fn) => {
    for (let i = 0; i < 150; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); }
    return null;
  };
  const agent = async (name) => (await query(`INSERT INTO users(username,email,password_hash,role)
    VALUES ($1::text,$1::text||'@test.local','x','Helpdesk') RETURNING id,email`, [name])).rows[0];
  const demote = (id) => query(`UPDATE users SET role='Viewer',permission_group_id=
    (SELECT id FROM permission_groups WHERE name='Viewer') WHERE id=$1`, [id]);
  const outsider = async (subject, email = 'outside@example.com') => tickets.createTicket(
    { type: 'incident', subject, description: 'x' }, actor, { source: 'email', senderEmail: email });
  const trail = async (id, action) => (await query(
    'SELECT detail FROM ticket_activity WHERE ticket_id=$1 AND action=$2', [id, action])).rows.map((r) => r.detail);

  t.beforeEach(async () => {
    relay.received.length = 0;
    relay.script = () => null;
    await query('DELETE FROM outgoing_mail');
  });

  await t.test('a 4xx is retried by itself and delivered once, with the same Message-ID', async () => {
    relay.script = (stage) => (stage === 'accept' ? '451 4.7.1 greylisted' : null);
    const res = await mail.sendMail(letter());
    assert.equal(res.queued, true);
    let r = await last();
    assert.equal(r.state, 'queued');
    assert.equal(r.error_code, '451');
    assert.ok(r.next_at > new Date() && r.next_at < new Date(Date.now() + 90000), 'about a minute away');
    assert.ok(!r.payload.includes('someone@example.com'), 'stored encrypted');
    assert.equal(await mail.drainMail(), 0, 'not before it is due');
    relay.script = () => null;
    await due();
    assert.equal(await mail.drainMail(), 1);
    assert.equal(await mail.drainMail(), 0);
    assert.equal(relay.received.length, 1);
    assert.match(relay.received[0].raw, new RegExp(`Message-ID: <${r.id}@itacm.test>`, 'i'));
    r = await row(r.id);
    assert.deepEqual([r.state, r.payload, r.error_code, r.attempts], ['sent', null, null, 2]);
  });

  await t.test('a refused connection is temporary and names its cause', async () => {
    const spare = net.createServer();
    await new Promise((r) => spare.listen(0, '127.0.0.1', r));
    const { port } = spare.address();
    await new Promise((r) => spare.close(r));
    await mail.saveMailConfig({ smtp: { ...smtp, port } });
    try {
      assert.equal((await mail.sendMail(letter())).queued, true);
      assert.equal((await last()).error_code, 'ECONNREFUSED');
    } finally { await mail.saveMailConfig({ smtp }); }
  });

  await t.test('a 5xx is final: no retry, real code, manual retry offered', async () => {
    relay.script = (stage) => (stage === 'rcpt' ? '550 no such user' : null);
    await assert.rejects(mail.sendMail(letter()), (e) => e.status === 400);
    const r = await last();
    assert.deepEqual([r.state, r.error_code, r.next_at], ['failed', '550', null]);
    assert.equal(await mail.drainMail(), 0);
    assert.equal((await history.list()).find((x) => x.id === r.id).retry, true);
  });

  await t.test('attempts are spaced out and end', async () => {
    relay.script = (stage) => (stage === 'mail' ? '421 try later' : null);
    await mail.sendMail(letter());
    const { id } = await last();
    let before = 0;
    for (const minutes of history.DELAYS) {
      const r = await row(id);
      const wait = (r.next_at - r.updated_at) / 60000;
      assert.equal(Math.round(wait), minutes);
      assert.ok(wait > before);
      before = wait;
      await due();
      await mail.drainMail();
    }
    const r = await row(id);
    assert.deepEqual([r.state, r.attempts, r.error_code], ['failed', history.DELAYS.length + 1, '421']);
  });

  await t.test('mail older than a day is given up, not sent', async () => {
    relay.script = (stage) => (stage === 'mail' ? '421 try later' : null);
    await mail.sendMail(letter());
    relay.script = () => null;
    await query("UPDATE outgoing_mail SET created_at=now()-interval '25 hours'");
    await due();
    assert.equal(await mail.drainMail(), 0);
    assert.equal(relay.received.length, 0);
    assert.equal((await last()).state, 'failed');
  });

  await t.test('a line that dies after the whole message left is not sent again', async () => {
    relay.script = (stage) => (stage === 'body' ? 'drop' : null);
    await assert.rejects(mail.sendMail(letter()));
    const r = await last();
    assert.equal(r.state, 'failed');
    assert.match(r.error_code, /^UNCONFIRMED /);
    relay.script = () => null;
    assert.equal(await mail.drainMail(), 0);
    assert.equal(relay.received.length, 1);
  });

  await t.test('a line that dies before the message is retried', async () => {
    relay.script = (stage) => (stage === 'data' ? 'drop' : null);
    assert.equal((await mail.sendMail(letter())).queued, true);
  });

  await t.test('after a restart an untouched message is sent, a half-sent one is not', async () => {
    // Two processes died mid-attempt; only the second had started on the body.
    let release;
    const stuck = new Promise((r) => { release = r; });
    const never = history.track(letter({ subject: 'Untouched' }), () => stuck);
    const first = await until(last);
    const half = history.track(letter({ subject: 'Half sent' }), async (m, meta) => { await meta.onBody(); return stuck; });
    await until(async () => (await query('SELECT 1 FROM outgoing_mail WHERE handed_at IS NOT NULL')).rowCount);
    assert.equal(await mail.drainMail(), 0, 'both attempts still hold their lease');
    await due();
    assert.equal(await mail.drainMail(), 1);
    assert.deepEqual(relay.received.map((m) => /Subject: (.*)/.exec(m.raw)[1].trim()), ['Untouched']);
    release({ sent: true });
    await Promise.all([never, half]);
    const states = (await query('SELECT id,state,error_code,attempts FROM outgoing_mail')).rows;
    assert.equal(states.find((s) => s.id === first.id).attempts, 2);
    assert.equal(states.find((s) => s.id !== first.id).error_code, 'UNCONFIRMED RESTART');
  });

  await t.test('a worker that lost its lease cannot send', async () => {
    const slow = history.track(letter(), async (m, meta) => {
      await due();
      await mail.drainMail();
      await meta.onBody();
      assert.fail('the slow worker was allowed to send');
    });
    assert.equal((await slow).queued, true, 'not reported as a failure: the other worker has it');
    assert.equal(relay.received.length, 1);
    assert.equal((await last()).state, 'sent');
  });

  await t.test('two servers draining together deliver every message once', async () => {
    relay.script = (stage) => (stage === 'mail' ? '421 later' : null);
    for (let i = 0; i < 12; i++) await mail.sendMail(letter({ subject: `Mail ${i}` }));
    relay.script = () => null;
    await due();
    // A second module instance has its own in-process guard, as a second server does.
    const id = require.resolve('../../src/providers/postgres/mailHistory');
    const cached = require.cache[id];
    delete require.cache[id];
    const other = require('../../src/providers/postgres/mailHistory');
    require.cache[id] = cached;
    let send;
    const real = history.drain;
    history.drain = async (fn) => { send = fn; return 0; };
    await mail.drainMail();
    history.drain = real;
    await Promise.all([history.drain(send), other.drain(send)]);
    assert.deepEqual(relay.received.map((m) => /Subject: (.*)/.exec(m.raw)[1].trim()).sort(),
      Array.from({ length: 12 }, (_, i) => `Mail ${i}`).sort());
  });

  await t.test('only the recipients told to wait are tried again', async () => {
    relay.script = (stage, to) => (stage === 'rcpt' && to === 'b@example.com' ? '450 later' : null);
    await mail.sendMail(letter({ topic: 'digest', to: ['a@example.com', 'b@example.com'] }));
    relay.script = () => null;
    await due();
    await mail.drainMail();
    assert.deepEqual(relay.received.map((m) => m.rcpt), [['a@example.com'], ['b@example.com']]);
  });

  await t.test('passwords and invitations are never stored or queued', async () => {
    relay.script = (stage) => (stage === 'mail' ? '421 later' : null);
    await assert.rejects(mail.sendPortalAccessEmail({ to: 'new@example.com', username: 'New', tempPassword: 'Secret-1' }));
    await assert.rejects(mail.sendMail({ to: 'new@example.com', subject: 'Invitation', text: 'https://x/#token' }));
    const { rows } = await query('SELECT state,payload,next_at FROM outgoing_mail');
    assert.deepEqual(rows, [{ state: 'failed', payload: null, next_at: null }, { state: 'failed', payload: null, next_at: null }]);
  });

  await t.test('a reply with a file is retried with it, unless the file was made internal', async () => {
    const reply = async (subject) => {
      const tk = await outsider(subject);
      const buffer = Buffer.from('%PDF-1.4 report');
      const file = await docs.saveTicketDoc({ ticketId: tk.id, filename: 'report.pdf', mime: 'application/pdf', buffer, uploadedBy: owner.id, uploadedByName: 'x' });
      relay.script = (stage) => (stage === 'mail' ? '421 later' : null);
      const res = await mail.sendTicketReply({ to: 'outside@example.com', ticketId: tk.id, ticketNumber: tk.number, subject,
        replyText: 'See file', files: [{ id: file.id, filename: 'report.pdf', mime: 'application/pdf', byteSize: buffer.length }],
        audience: { kind: 'requester', ticketId: tk.id } });
      assert.equal(res.queued, true);
      relay.script = () => null;
      return file;
    };
    await reply('With file');
    await due();
    await mail.drainMail();
    assert.match(relay.received.at(-1).raw, /filename=report\.pdf/);
    const hidden = await reply('File withdrawn');
    await query('UPDATE ticket_documents SET internal=true WHERE id=$1', [hidden.id]);
    await due();
    await mail.drainMail();
    assert.equal(relay.received.length, 2);
    assert.doesNotMatch(relay.received.at(-1).raw, /filename=report\.pdf/);
  });

  await t.test('an outsider gets replies and the resolution; the technician sees a failure', async () => {
    const tk = await outsider('Outside');
    await tickets.addComment(tk.id, { body: 'Answer one' }, actor);
    assert.ok(await until(() => relay.received.find((m) => m.raw.includes('Answer one'))));
    await tickets.addComment(tk.id, { body: 'Secret note', internal: true }, actor);

    relay.script = (stage) => (stage === 'rcpt' ? '550 unknown' : null);
    await tickets.addComment(tk.id, { body: 'Answer two' }, actor);
    const [lost] = await until(async () => { const r = await trail(tk.id, 'mail_failed'); return r.length && r; });
    assert.match(lost, /Reply was NOT delivered to outside@example\.com/);
    assert.ok(await until(async () => (await query(
      "SELECT 1 FROM notifications WHERE user_id=$1 AND type='ticket_mail_failed' AND link LIKE '%'||$2", [owner.id, tk.id])).rowCount));

    relay.script = () => null;
    await query("UPDATE tickets SET category='x' WHERE id=$1", [tk.id]);
    await tickets.updateTicket(tk.id, { status: 'in_progress', impact: 'low', assigneeUserId: owner.id }, actor);
    await tickets.updateTicket(tk.id, { status: 'resolved', resolutionCode: 'fixed', resolutionNote: 'Cable replaced' }, actor);
    assert.ok(await until(() => relay.received.find((m) => m.raw.includes('Cable replaced') && m.rcpt[0] === 'outside@example.com')));
    assert.ok(!relay.received.some((m) => m.raw.includes('Secret note')));
  });

  await t.test('a reply that cannot leave because mail is off is visible for an outsider', async () => {
    const tk = await outsider('Mail off');
    await mail.saveMailConfig({ notify: { ...notify, ticketUpdates: false } });
    try {
      await tickets.addComment(tk.id, { body: 'Nobody hears this' }, actor);
      const lines = await until(async () => { const r = await trail(tk.id, 'mail_failed'); return r.length && r; });
      assert.match(lines[0], /ticket notifications off/);
    } finally { await mail.saveMailConfig({ notify }); }
  });

  await t.test('a delayed reply leaves both its delay and its delivery on the ticket', async () => {
    const tk = await outsider('Delayed');
    relay.script = (stage) => (stage === 'mail' ? '421 later' : null);
    await tickets.addComment(tk.id, { body: 'Late answer' }, actor);
    assert.ok(await until(async () => (await trail(tk.id, 'mail_queued')).length));
    relay.script = () => null;
    await due();
    await mail.drainMail();
    assert.equal((await trail(tk.id, 'mail_delivered')).length, 1);
  });

  await t.test('requester replies reach the assignee until access is taken away', async () => {
    const desk = await agent('reply-agent');
    const tk = await outsider('Assignee replies');
    await query('UPDATE tickets SET assignee_user_id=$2 WHERE id=$1', [tk.id, desk.id]);
    const reply = (body) => tickets.notifyInboundReply({ id: tk.id, actorName: 'R', actorEmail: 'outside@example.com', body });
    reply('first reply');
    assert.ok(await until(() => relay.received.find((m) => m.rcpt[0] === desk.email && m.raw.includes('first reply'))));
    await demote(desk.id);
    reply('second reply');
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(relay.received.length, 1);
  });

  await t.test('access is asked again when a queued mail finally leaves', async () => {
    const desk = await agent('queued-agent');
    const tk = await outsider('Queued access');
    relay.script = (stage) => (stage === 'mail' ? '421 later' : null);
    await mail.sendTicketNotification({ to: desk.email, ticketId: tk.id, ticketNumber: tk.number, subject: 'x', event: 'assigned',
      audience: { kind: 'user', userId: desk.id } });
    relay.script = () => null;
    await demote(desk.id);
    await due();
    await mail.drainMail();
    assert.equal(relay.received.length, 0);
    const r = await last();
    assert.deepEqual([r.state, r.error_code, r.payload], ['failed', 'NO_ACCESS', null]);
  });

  await t.test('a queued reply does not follow the ticket to a new requester', async () => {
    const tk = await outsider('Moved');
    relay.script = (stage) => (stage === 'mail' ? '421 later' : null);
    await tickets.addComment(tk.id, { body: 'For the first person' }, actor);
    assert.ok(await until(async () => (await trail(tk.id, 'mail_queued')).length));
    relay.script = () => null;
    await query("UPDATE tickets SET requester_email='other@example.com' WHERE id=$1", [tk.id]);
    await due();
    await mail.drainMail();
    assert.equal(relay.received.length, 0);
  });

  await t.test('an SLA breach goes to nobody who cannot open the ticket', async () => {
    const lost = await agent('sla-lost');
    const viewer = await agent('sla-viewer');
    const tk = await outsider('SLA');
    await demote(lost.id);
    await demote(viewer.id);
    await mail.saveMailConfig({ notify: { ...notify, to: [viewer.email, 'ops@itacm.test'] } });
    try {
      await query("UPDATE tickets SET assignee_user_id=$2,response_due_at=now()-interval '1 hour' WHERE id=$1", [tk.id, lost.id]);
      await tickets.sweepSlaBreaches();
      const sent = await until(() => relay.received.find((m) => m.raw.includes(tk.number)));
      assert.deepEqual(sent.rcpt, ['ops@itacm.test']);
    } finally { await mail.saveMailConfig({ notify }); }
  });

  await t.test('assignee without access gets no in-app notice either', async () => {
    const desk = await agent('bell-agent');
    const tk = await outsider('Bell');
    await query('UPDATE tickets SET assignee_user_id=$2 WHERE id=$1', [tk.id, desk.id]);
    await demote(desk.id);
    tickets.notifyInboundReply({ id: tk.id, actorName: 'R', actorEmail: 'outside@example.com', body: 'ping' });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await query('SELECT 1 FROM notifications WHERE user_id=$1', [desk.id])).rowCount, 0);
    assert.equal(relay.received.length, 0);
  });
});
