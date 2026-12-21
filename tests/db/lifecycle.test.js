const test = require('node:test'),
  assert = require('node:assert/strict'),
  db = require('./helpers/db');
test(
  'Loans, physical return and two-person disposal',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    t.mock.method(require('../../src/utils/uploadScanner'), 'scanBuffer', async () => {});
    await db.setup();
    t.after(() => db.teardown());
    const root = '../../src/providers/postgres/',
      { query } = require(root + 'pool'),
      l = require(root + 'lifecycle'),
      h = require(root + 'handoverService');
    const u = (await query("SELECT id uid,role,email FROM users WHERE role='Owner'")).rows[0];
    const other = { uid: require('crypto').randomUUID(), role: 'Admin', email: 'test@example.org' };
    const a = await db.makeAsset({ assetTag: 'TEST-123' }),
      e = await db.makeEmployee({ email: u.email });
    const give = (loanDue) => h.executeHandover({ employeeId: e.id, items: [{ assetId: a.id }], loanDue }, u);
    await assert.rejects(give('2000-01-01'));
    const due = (await query('SELECT current_date::text d')).rows[0].d;
    await give(due);
    await l.remind();
    await l.remind();
    assert.equal(
      (await query("SELECT id FROM notifications WHERE type='handover' AND body LIKE 'TEST-123%'")).rowCount,
      1,
    );
    await query('UPDATE asset_loans SET started=current_date-4,due=current_date-1,reminded=NULL');
    await l.remind();
    assert.equal((await query('SELECT status FROM assets WHERE id=$1', [a.id])).rows[0].status, 'Assigned');
    const list = await l.list(u);
    const id = list.loans[0].id;
    assert.equal(list.loans[0].days, -1);
    await l.change({ id, action: 'extend', due: '2099-01-01' }, u);
    await assert.rejects(l.change({ id, action: 'accept', version: 1 }, u));
    await l.change({ id, action: 'accept', version: 1 }, other);
    await l.change({ id, action: 'return' }, u);
    await assert.rejects(l.change({ id, action: 'return' }, u));
    await assert.rejects(l.list(u, true));
    await assert.rejects(l.change({ id: a.id, action: 'price', price: 900 }, u));
    const settings = require(root + 'settingsService');
    await settings.saveSettings({ renewalsEnabled: true });
    // Unrestricted IT administrators plan budgets, scoped administrators cannot.
    await assert.rejects(l.list({ ...other, customConstraints: { department: ['IT'] } }, true));
    await l.change({ id: a.id, action: 'price', price: 900 }, u);
    assert.equal((await l.list(u, true)).assets.find((x) => x.id === a.id).price, 900);
    assert.equal((await l.list(u)).assets.find((x) => x.id === a.id).price, undefined);
    await settings.saveSettings({ renewalsEnabled: false });
    await assert.rejects(l.list(u, true));
    await settings.saveSettings({ renewalsEnabled: true });
    assert.equal((await l.list(u, true)).assets.find((x) => x.id === a.id).price, 900);
    await settings.saveSettings({ renewalsEnabled: false });
    const booking = { action: 'book', id: a.id, starts: due, ends: due, purpose: 'Meeting' };
    const personal = { ...booking, kind: 'employee', employeeId: e.id };
    await assert.rejects(l.change({ ...personal, employeeId: null }, u));
    await assert.rejects(l.change({ ...personal, employeeId: other.uid }, u));
    await assert.rejects(l.change({ ...personal, kind: 'meeting' }, u));
    await l.change(personal, u);
    const slot = (await l.list(u)).slots[0];
    assert.equal(slot.employee_id, e.id);
    assert.notEqual(slot.purpose, booking.purpose);
    await assert.rejects(l.change(booking, u));
    await l.change({ action: 'release', id: slot.id }, u);
    await l.change(booking, u);
    await assert.rejects(l.change(booking, u));
    await assert.rejects(give(due));
    await l.change({ action: 'release', id: (await l.list(u)).slots[0].id }, u);
    await l.change({ action: 'policy', enabled: true }, u);
    await assert.rejects(query("UPDATE assets SET status='Sold' WHERE id=$1", [a.id]));
    const mail = require(root + 'notificationService');
    const sent = [];
    t.mock.method(mail, 'getMailConfig', async () => ({ smtp: { host: 'example.invalid' }, notify: {appUrl:'https://test.example.org'} }));
    t.mock.method(mail, 'sendMail', async m => sent.push(m));
    const manager = (await query(
      "INSERT INTO users(username,email,password_hash,role) VALUES('Manager','manager@example.org','unused','Admin') RETURNING id uid,email,role",
    )).rows[0];
    const start = reviewer => l.change({ id: a.id, action: 'start', purpose: 'Scrap', reviewer }, u);
    await assert.rejects(start());
    await assert.rejects(start(u.uid));
    await assert.rejects(start(other.uid));
    await start(manager.uid);
    assert.equal(sent.length,1);
    assert.equal(sent[0].to,manager.email);
    const w = (await l.list(u)).wipes[0];
    const act = (action, user, b = {}) => l.change({ id: w.id, action, ...b }, user);
    await assert.rejects(give(due));
    await assert.rejects(act('approve', u));
    await assert.rejects(act('approve', other));
    assert.equal(w.reviewer_id,manager.uid);
    assert.ok(sent[0].text.includes('#/assets?wipe='+w.id));
    await act('approve', manager);
    await assert.rejects(act('approve', manager));
    assert.equal(sent.length,2);
    assert.equal(sent[1].to,u.email);
    assert.equal((await query("SELECT * FROM notifications WHERE link=$1",['#/assets?wipe='+w.id])).rowCount,2);
    const legacy = await db.makeAsset({assetTag:'TEST-LEGACY'});
    const {rows:[old]} = await query(
      "INSERT INTO asset_wipes(asset_id,state,purpose,owner_id) VALUES($1,'pending','Sold',$2) RETURNING id",
      [legacy.id, u.uid],
    );
    const route = actor => l.change({id:old.id,action:'routeWipe',reviewer:manager.uid}, actor);
    await assert.rejects(route(other));
    await route(u);
    await assert.rejects(route(u));
    assert.equal(sent.length,3);
    await l.change({id:old.id,action:'cancel'}, u);
    await act('upload', u, {
      disk: 'A',
      method: 'wipe',
      vendor: 'Lab',
      base64: Buffer.from('%PDF-1.4 mock').toString('base64'),
    });
    await assert.rejects(act('verify', u));
    await assert.rejects(l.certificate(w.id));
    await act('verify', other);
    assert.equal(
      Buffer.from(await l.certificate(w.id), 'base64')
        .subarray(0, 5)
        .toString(),
      '%PDF-',
    );
    await assert.rejects(query("UPDATE assets SET status='Sold' WHERE id=$1", [a.id]));
    await query("UPDATE assets SET status='Scrap' WHERE id=$1", [a.id]);
    assert.equal((await l.list(u)).wipes.find(x => x.id === w.id).state, 'closed');
  },
);
