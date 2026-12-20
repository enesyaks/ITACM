const test = require('node:test'),
  assert = require('node:assert/strict'),
  db = require('./helpers/db');
test(
  'Loans, physical return and two-person disposal',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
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
    await assert.rejects(l.change({ id, action: 'accept' }, u));
    await l.change({ id, action: 'accept' }, other);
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
    await l.change(booking, u);
    await assert.rejects(l.change(booking, u));
    await assert.rejects(give(due));
    await l.change({ action: 'release', id: (await l.list(u)).slots[0].id }, u);
    await l.change({ action: 'policy', enabled: true }, u);
    await assert.rejects(query("UPDATE assets SET status='Sold' WHERE id=$1", [a.id]));
    await l.change({ id: a.id, action: 'start', purpose: 'Scrap' }, u);
    const w = (await l.list(u)).wipes[0];
    const act = (action, user, b = {}) => l.change({ id: w.id, action, ...b }, user);
    await assert.rejects(give(due));
    await assert.rejects(act('approve', u));
    await act('approve', other);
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
    assert.equal((await l.list(u)).wipes[0].state, 'closed');
  },
);
