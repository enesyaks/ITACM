const test = require('node:test'),
  assert = require('node:assert/strict'),
  db = require('./helpers/db');
test(
  'Portal loan extensions and annual purchase balances',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const root = '../../src/providers/postgres/',
      { query } = require(root + 'pool'),
      l = require(root + 'lifecycle'),
      h = require(root + 'handoverService'),
      p = require(root + 'procurementService'),
      r = require(root + 'renewalReport'),
      mail = require(root + 'notificationService');
    const u = (await query("SELECT id uid,email,role FROM users WHERE role='Owner'")).rows[0];
    const person = (
      await query(
        "INSERT INTO users(username,email,password_hash,role) VALUES('Portal','p@example.org','unused','Portal') RETURNING id uid,email,role",
      )
    ).rows[0];
    const a = await db.makeAsset({ assetTag: 'LT-004' }),
      e = await db.makeEmployee({ email: person.email });
    const {
      rows: [{ today, year }],
    } = await query('SELECT current_date::text today,extract(year from now())::int AS year');
    await h.executeHandover({ employeeId: e.id, items: [{ assetId: a.id }], loanDue: today }, u);
    const sent = [];
    t.mock.method(mail, 'getMailConfig', async () => ({ smtp: { host: 'example.invalid' } }));
    t.mock.method(mail, 'sendMail', async (m) => sent.push(m.to));
    const [{ id }] = await l.mine(person);
    assert.deepEqual(await l.mine(u), []);
    const ask = (actor = person, reason = 'More time', due = '2099-03-01') =>
      l.change({ action: 'extend', id, due, reason }, actor, true);
    const decide = (action, version, reason) => l.change({ id, action, version, reason }, u);
    await assert.rejects(ask(u));
    await assert.rejects(ask(person, ' '));
    await assert.rejects(ask(person, 'Time', today));
    await assert.rejects(l.change({ action: 'return', id }, person, true));
    const race = await Promise.allSettled([ask(), ask()]);
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(
      (await query("SELECT * FROM notifications WHERE link LIKE '#/approvals?open=loan-%' AND user_id=$1", [u.uid]))
        .rowCount,
      1,
    );
    const notices = async (user) =>
      (await query("SELECT title,link FROM notifications WHERE user_id=$1 AND body=$2", [
        user.uid, 'LT-004 · 2099-03-01',
      ])).rows;
    const [inbox] = await l.loanApprovals(u,false);
    assert.equal(inbox.id, 'loan-'+id+'-1');
    assert.equal(inbox.payload.reason, 'More time');
    assert.deepEqual(await l.loanApprovals(person,false),[]);
    const receipt = await notices(person);
    assert.equal(receipt.length, 1);
    assert.equal(receipt[0].link, '#/zimmetlerim');
    assert.notEqual(receipt[0].title, (await notices(u))[0].title);
    await assert.rejects(decide('deny', 1, ' '));
    await assert.rejects(l.change({ id, action: 'accept', version: 1 }, person));
    await decide('deny', 1, 'Stock needed');
    assert.deepEqual(await l.loanApprovals(u,false),[]);
    const [result] = await l.mine(person);
    assert.equal(result.due, today);
    assert.equal(result.review_log[1].reason, 'Stock needed');
    await ask();
    await assert.rejects(decide('accept', 1));
    await query('UPDATE asset_loans SET reminded=current_date WHERE id=$1', [id]);
    await decide('accept', 3);
    assert.equal((await l.mine(person))[0].due, '2099-03-01');
    assert.equal((await query('SELECT reminded FROM asset_loans WHERE id=$1', [id])).rows[0].reminded, null);
    assert.deepEqual(sent, [u.email, person.email, u.email, person.email]);
    assert.equal((await notices(person)).length, 4);
    const it = (await query(
      "INSERT INTO users(username,email,password_hash,role) VALUES('IT','loan-staff@example.org','unused','Admin') RETURNING id uid,email,role",
    )).rows[0];
    await l.change({ action: 'extend', id, due: '2099-04-01' }, it);
    await new Promise(setImmediate); // mail dispatch runs after commit
    assert.deepEqual(sent.slice(4).sort(), [person.email, u.email].sort());
    await assert.rejects(l.change({ action: 'accept', id, version: 5 }, it));
    assert.deepEqual(await l.loanApprovals(it,false),[]);
    assert.equal((await l.loanApprovals(it,true))[0].status,'pending');
    await decide('accept', 5);
    assert.equal((await l.loanApprovals(it,true))[0].status,'approved');
    await new Promise(setImmediate); // mail dispatch runs after commit
    assert.deepEqual(sent.slice(6).sort(), [person.email, it.email].sort());
    await l.change({ action: 'return', id }, u);
    await assert.rejects(ask());
    assert.deepEqual(await l.mine(person), []);
    const create = (actor) =>
      p.change({ action: 'create', quantity: 1, item: 'Refresh', renewalAssetId: a.id }, actor);
    await assert.rejects(create(u));
    await assert.rejects(r.report(u, year));
    await query('UPDATE app_settings SET renewals_enabled=true');
    await assert.rejects(r.report(person, year));
    await assert.rejects(create(person));
    await assert.rejects(r.report(u, 2201));
    const draft = await create(u);
    await assert.rejects(create(u));
    assert.equal((await r.report(u, year)).drafts[0].asset, 'LT-004');
    await query(
      `INSERT INTO purchase_budgets VALUES ('IT',$1,'TRY',100),('IT',$1,'USD',20),('IT',$1-1,'TRY',800)`,
      [year],
    );
    await query(
      `UPDATE purchase_drafts SET department='IT',selected=0,quotes='[{"currency":"TRY","total":70}]',ordered_at=now() WHERE id=$1`,
      [draft.id],
    );
    await query(`INSERT INTO purchase_drafts(item,quantity,department,received_quantity,ordered_at,quotes,selected,cancelled_at)
 VALUES ('Partial',4,'IT',1,now(),'[{"currency":"TRY","total":40}]',0,null),
 ('Cancelled',1,'IT',0,now(),'[{"currency":"TRY","total":990}]',0,now()),
 ('No budget',1,'HR',1,now(),'[{"currency":"EUR","total":60}]',0,null)`);
    await query(
      `WITH a AS (INSERT INTO approval_requests(type,approver_employee_id,status) VALUES('purchase',$1,'approved') RETURNING id)
 INSERT INTO purchase_drafts(item,quantity,department,quotes,selected,approval_id)
 SELECT 'Approved',1,'IT','[{"currency":"TRY","total":5}]',0,id FROM a`,
      [e.id],
    );
    const data = await r.report(u, year);
    const row = data.rows.find((x) => x.currency === 'TRY');
    assert.equal(row.available, -15);
    assert.equal(row.actual, 10);
    assert.equal(row.approved, 5);
    assert.equal(row.ordered, 110);
    assert.equal(row.items.find((x) => x.item === 'Refresh').asset, 'LT-004');
    assert.equal(data.rows.find((x) => x.currency === 'USD').available, 20);
    assert.equal(data.rows.find((x) => x.currency === 'EUR').available, null);
    assert.equal((await r.report(u, year - 1)).rows[0].available, 800);
    const access = require(root + 'renewalAccess');
    const admin = (
      await query(
        "INSERT INTO users(username,email,password_hash,role) VALUES('IT manager','it@example.org','unused','Admin') RETURNING id uid,email,role",
      )
    ).rows[0];
    const dept = (
      await query(
        "INSERT INTO departments(name) VALUES('IT') ON CONFLICT(name) DO UPDATE SET name='IT' RETURNING id",
      )
    ).rows[0];
    const grant = { user: person.uid, department: dept.id, enabled: true };
    await assert.rejects(access.grant(admin, grant));
    await query('UPDATE departments SET manager_employee_id=$1 WHERE id=$2', [e.id, dept.id]);
    assert.equal(
      (await access.settings(admin)).managers.some((m) => m.id === person.uid),
      true,
    );
    await assert.rejects(access.settings({ ...admin, customConstraints: { department: ['IT'] } }));
    await assert.rejects(access.grant(person, grant));
    await access.grant(admin, grant);
    await assert.rejects(access.grant(admin, grant));
    const auth = require(root + 'authProvider');
    assert.equal((await auth.getVerifiedProfile(person)).permissions.viewRenewals, true);
    await l.change({ action: 'price', id: a.id, price: 155 }, admin);
    assert.equal((await l.list(admin, true)).assets.find((x) => x.id === a.id).price, 155);
    const subset = await r.report(person, year);
    assert.equal(subset.rows.length, 2);
    assert.ok(subset.rows.every((x) => x.department === 'IT' && x.items.length === 0));
    assert.deepEqual(subset.drafts, []);
    await assert.rejects(l.list(person, true));
    await assert.rejects(access.settings(person));
    await assert.rejects(l.change({ action: 'price', id: a.id, price: 50 }, person));
    await query('UPDATE departments SET manager_employee_id=NULL WHERE id=$1', [dept.id]);
    await assert.rejects(r.report(person, year));
    await access.grant(admin, { ...grant, enabled: false });
    await query('UPDATE departments SET manager_employee_id=$1 WHERE id=$2', [e.id, dept.id]);
    await assert.rejects(r.report(person, year));
    assert.equal((await auth.getVerifiedProfile(person)).permissions.viewRenewals, false);
    assert.equal((await query("SELECT 1 FROM system_audit_log WHERE action='renewal.access'")).rowCount, 2);
    const book = new (require('@andreeewill/exceljs').Workbook)();
    await book.xlsx.load(Buffer.from(await r.excel(data, 'tr'), 'base64'));
    assert.equal(book.worksheets.length, 2);
    assert.equal(book.worksheets[1].rowCount, 5);
    assert.equal(book.worksheets[0].getCell('A1').value, 'Yıl');
  },
);
