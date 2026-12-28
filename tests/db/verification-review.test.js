'use strict';
// 022: "not in my team" and "nobody to ask" are for IT to look at, close, and forget.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./helpers/db');

test('IT closes what nobody could confirm (022)', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(async () => { await app.close(); await db.teardown(); });
  const { query, call } = app;
  const v = require('../../src/providers/postgres/verificationService');
  const lic = require('../../src/providers/postgres/licenseService');
  await query("UPDATE app_settings SET ticketing_enabled=true, language='tr'");
  const admin = await app.login('Admin');
  let n = 0;
  const person = async (department, managerId = null) => {
    const p = await app.login('Portal', { managerId });
    await query('UPDATE employees SET department=$2,full_name=$3 WHERE id=$1', [p.emp.id, department, 'Kisi ' + (n += 1)]);
    return { ...p, name: 'Kisi ' + n, caller: { ...p.user, role: 'Portal' } };
  };
  /** A department with a manager, someone holding a device, a line and a seat, and someone without a manager. */
  const team = async () => {
    const department = 'Ekip ' + (n += 1);
    const boss = await person(department), holder = await person(department, boss.emp.id);
    const asset = await db.makeAsset({ status: 'Assigned' }), line = await db.makeLine(), product = await db.makeLicense();
    await query('UPDATE assets SET current_employee_id=$2 WHERE id=$1', [asset.id, holder.emp.id]);
    await query('UPDATE mobile_lines SET current_employee_id=$2 WHERE id=$1', [line.id, holder.emp.id]);
    await lic.assignLicense(product.id, holder.emp.id, db.IT_USER);
    return { department, boss, holder, asset, line, product };
  };
  const url = (seats) => (seats ? '/api/licenses' : '/api/handovers') + '/verification';
  const start = async (tm, { seats = false, reviewBy = 'manager', kinds = ['assets'] } = {}) => {
    const res = await call(admin, 'POST', url(seats), { months: 0, departments: [tm.department], reviewBy, ...(seats ? {} : { kinds }) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  };
  /** A finished campaign may be repeated at once: close what is still open in it. */
  const end = (tm) => query(`UPDATE verification_items i SET result='expired' FROM employees e WHERE e.id=i.employee_id AND e.department=$1 AND i.result IS NULL`, [tm.department]);
  const board = async (seats, who = admin) => (await call(who, 'GET', url(seats))).body.data;
  const open = async (tm, seats = false) => (await board(seats)).review.items.filter((i) => i.department === tm.department).map((i) => i.result).sort();
  const answer = async (who, body) => {
    const [check] = (await v.mine(who.caller)).checks;
    return v.answer(check.id, body, who.caller);
  };
  const noManager = (tm) => query('UPDATE employees SET manager_employee_id=NULL WHERE id=$1', [tm.holder.emp.id]);
  const close = (seats, ids, who = admin) => call(who, 'POST', url(seats) + '/review', { ids });

  await t.test('they are a list of their own and leave the recent notifications alone', async () => {
    const tm = await team();
    await noManager(tm);
    await query(`INSERT INTO assets(id,asset_tag,category,brand,model,serial_number,qr_code_string,status,current_employee_id)
      SELECT gen_random_uuid(),'MANY-'||g,'Laptop','A','B','MANY-'||g,'MANY-'||g,'Assigned',$1 FROM generate_series(1,120) g`, [tm.holder.emp.id]);
    await start(tm);
    const data = await board(false);
    assert.deepEqual([data.issues.length, data.review.items.length, data.review.total], [0, 100, 121]);
    const row = data.review.items[0];
    assert.deepEqual([row.name, row.department, row.result, row.kind], [tm.holder.name, tm.department, 'unrouted', 'assets_manager']);
    assert.ok(row.id && row.label && row.at);
    assert.equal((await close(false, data.review.items.map((i) => i.id))).body.data.count, 100);
    const rest = (await board(false)).review;
    assert.deepEqual([rest.total, rest.items.length], [21, 21]);
    assert.equal((await close(false, rest.items.map((i) => i.id))).status, 200);
    assert.equal((await board(false)).review.total, 0);
    const { rounds } = await board(false);
    const [detail] = (await call(admin, 'GET', `${url(false)}/${rounds[0].id}`)).body.data;
    assert.ok(detail.closed && detail.closedBy === admin.user.username);
    assert.equal(rounds[0].unrouted, 121, 'the campaign keeps its own count');
  });

  await t.test('licenses work the same, on their own screen', async () => {
    const tm = await team();
    await start(tm, { seats: true });
    await answer(tm.boss, { result: 'notMine' });
    assert.deepEqual([await open(tm, true), await open(tm)], [['notMine'], []]);
    const [row] = (await board(true)).review.items;
    assert.equal(row.reviewer, tm.boss.name);
    assert.equal((await close(false, [row.id])).status, 404, 'not from the other screen');
    assert.equal((await close(true, [row.id])).status, 200);
    assert.equal((await close(true, [row.id])).body.data.count, 0, 'twice is harmless');
    assert.deepEqual(await open(tm, true), []);
    // Unused seats are a finding, not a question without an answer.
    await start(tm, { seats: true });
    await answer(tm.boss, { result: 'unused' });
    assert.deepEqual([(await board(true)).issues.map((i) => i.result), await open(tm, true)], [['unused'], []]);
  });

  await t.test('a return or a hand-over drops it, for devices, lines and licenses', async () => {
    const tm = await team();
    await start(tm, { kinds: ['assets', 'mobile_lines'] });
    await answer(tm.boss, { result: 'notMine' });
    await answer(tm.boss, { result: 'notMine' });
    await start(tm, { seats: true });
    await answer(tm.boss, { result: 'notMine' });
    assert.deepEqual([await open(tm), await open(tm, true)], [['notMine', 'notMine'], ['notMine']]);
    const give = (holder) => query('UPDATE assets SET current_employee_id=$2 WHERE id=$1', [tm.asset.id, holder]);
    await give(null);
    assert.deepEqual(await open(tm), ['notMine']);
    await give(tm.holder.emp.id);
    assert.deepEqual(await open(tm), ['notMine'], 'the same person getting it again does not bring it back');
    await query('UPDATE mobile_lines SET current_employee_id=$2 WHERE id=$1', [tm.line.id, tm.boss.emp.id]);
    await query('UPDATE license_assignments SET revoked_at=now() WHERE employee_id=$1', [tm.holder.emp.id]);
    assert.deepEqual([await open(tm), await open(tm, true)], [[], []]);
  });

  await t.test('it still drops after a restart, which applies schema.sql again', async () => {
    await query(fs.readFileSync(path.join(__dirname, '../../src/providers/postgres/schema.sql'), 'utf8'));
    const tm = await team();
    await start(tm);
    await answer(tm.boss, { result: 'notMine' });
    await query('DELETE FROM assets WHERE id=$1', [tm.asset.id]);
    assert.deepEqual(await open(tm), []);
  });

  for (const seats of [false, true]) {
    await t.test(`a later answer drops it, another unanswered campaign does not add to it (${seats ? 'license' : 'device'})`, async () => {
      const tm = await team();
      await noManager(tm);
      await start(tm, { seats });
      await start(tm, { seats });
      assert.deepEqual(await open(tm, seats), ['unrouted'], 'one line per record');
      await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [tm.holder.emp.id, tm.boss.emp.id]);
      await start(tm, { seats });
      assert.deepEqual(await open(tm, seats), ['unrouted'], 'being asked is not an answer');
      await answer(tm.boss, { result: 'notMine' });
      assert.deepEqual(await open(tm, seats), ['notMine']);
      await start(tm, { seats });
      await end(tm);
      assert.deepEqual(await open(tm, seats), ['notMine'], 'an expired question answers nothing');
      await start(tm, { seats, reviewBy: 'employee' });
      await answer(tm.holder, { result: seats ? 'using' : 'held' });
      assert.deepEqual(await open(tm, seats), []);
    });
  }

  await t.test('permission and department scope', async () => {
    const [near, far] = [await team(), await team()];
    for (const tm of [near, far]) { await start(tm); await answer(tm.boss, { result: 'notMine' }); }
    const id = async (tm) => (await board(false)).review.items.find((i) => i.department === tm.department).id;
    const [a, b] = [await id(near), await id(far)];
    const scoped = await app.login('Helpdesk', { groupId: await app.group([
      ['employee', 'read', 'department', [near.department]], ['handover', 'read'], ['handover', 'update']]) });
    const reader = await app.login('Helpdesk', { groupId: await app.group([['employee', 'read'], ['handover', 'read']]) });
    const seen = (await board(false, scoped)).review;
    assert.deepEqual([seen.items.map((i) => i.id), seen.total], [[a], 1]);
    assert.equal((await close(false, [a], reader)).status, 403);
    assert.equal((await close(false, [a], near.boss)).status, 403);
    assert.equal((await close(false, [a, b], scoped)).status, 404);
    assert.deepEqual([await open(near), await open(far)], [['notMine'], ['notMine']], 'nothing is half done');
    assert.equal((await close(false, [a], scoped)).status, 200);
    for (const ids of [[], 'x', ['x'], undefined, Array(501).fill(a)]) assert.equal((await close(false, ids)).status, 400);
    // Only these two kinds of answer can be closed: a lost device stays open in its ticket.
    await start(near);
    await answer(near.boss, { result: 'missing', note: 'Yok' });
    const lost = (await board(false)).issues.find((i) => i.name === near.holder.name);
    assert.equal((await close(false, [lost.id])).status, 404);
  });

  await t.test('the ticket subject is in the language of the installation', async () => {
    const subject = async (language, body, kind) => {
      await query('UPDATE app_settings SET language=$1', [language]);
      const tm = await team();
      await start(tm, { kinds: [kind], reviewBy: 'employee' });
      const { ticket } = await answer(tm.holder, body);
      return (await query('SELECT subject FROM tickets WHERE id=$1', [ticket])).rows[0].subject;
    };
    assert.match(await subject('tr', { result: 'missing', note: 'x' }, 'assets'), /^Zimmet · Kayıp · /);
    assert.match(await subject('de', { result: 'damaged', note: 'x' }, 'mobile_lines'), /^Übergabe · Beschädigt · /);
    assert.match(await subject('en', { result: 'missing', note: 'x' }, 'assets'), /^Handover · Missing · /);
  });

  await t.test('upgrade: records of returned items are not brought up again', async () => {
    const [gone, kept] = [await team(), await team()];
    for (const tm of [gone, kept]) { await start(tm); await answer(tm.boss, { result: 'notMine' }); }
    await query('UPDATE assets SET current_employee_id=NULL WHERE id=$1', [gone.asset.id]);
    await query('UPDATE verification_items SET closed_at=NULL');
    await query(fs.readFileSync(path.join(__dirname, '../../src/providers/postgres/migrations/143_verification_review.sql'), 'utf8'));
    assert.deepEqual([await open(gone), await open(kept)], [[], ['notMine']]);
  });
});
