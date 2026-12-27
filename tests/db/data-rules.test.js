/** Card 020, wave A: what the inventory forms may store and what the cards count. */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

test('card 020 data rules', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const http = await require('./helpers/http').startApp();
  t.after(() => http.close().then(() => db.teardown()));
  const { call, login, query } = http;
  const owner = await login('Owner');
  const post = (path, body) => call(owner, 'POST', path, body);

  await t.test('G11: a line needs a real phone number', async () => {
    for (const phoneNumber of ['abc', '', '   ', '12', '+90 555 abc 11 33', '5+5511122233', '+1234567890123456', '()- .', '٥٥٥', 5551112233]) {
      assert.equal((await post('/api/lines', { phoneNumber })).status, 400, JSON.stringify(phoneNumber));
    }
    for (const phoneNumber of ['+90 532 100 00 01', '0532 100 00 02', '+1 (415) 555-0100', '0049 151 23456789', '444 12 34', '\u202a+90 532 100 00 03\u202c']) {
      const r = await post('/api/lines', { phoneNumber });
      assert.equal(r.status, 201, `${phoneNumber}: ${r.body.error}`);
    }
    const { rows } = await query("SELECT count(*)::int n FROM mobile_lines WHERE phone_number ~ '[^0-9+() -]'");
    assert.equal(rows[0].n, 0, 'invisible marks from a pasted contact are not stored');
  });

  await t.test('G12: one number is one line, however it is written', async () => {
    const first = await post('/api/lines', { phoneNumber: '+90 555 000 11 33' });
    assert.equal(first.status, 201);
    assert.equal(first.body.data.phoneNumber, '+90 555 000 11 33', 'the number is kept as it was typed');
    for (const phoneNumber of ['+905550001133', '0090 555 000 11 33', '90 555 000 11 33', '0 (555) 000-11-33', '555 000 11 33', '+90 (0)555 000 11 33']) {
      const r = await post('/api/lines', { phoneNumber });
      assert.equal(r.status, 409, phoneNumber);
      assert.match(JSON.stringify(r.body), /\+90 555 000 11 33/, 'names the line that has it');
    }
    assert.equal((await post('/api/lines', { phoneNumber: '+1 555 000 1133' })).status, 201, 'another country is another number');

    const other = await post('/api/lines', { phoneNumber: '+90 555 000 11 44' });
    for (const status of ['Active', 'Cancelled']) {
      const r = await call(owner, 'PUT', `/api/lines/${other.body.data.id}`, { phoneNumber: '05550001133', status });
      assert.equal(r.status, 409, `edit to a taken number (${status})`);
    }
    assert.equal((await call(owner, 'PUT', `/api/lines/${first.body.data.id}`, { phoneNumber: '+905550001133' })).status, 200, 'own number, new spelling');
  });

  await t.test('G12: two people adding the same number at once make one line', async () => {
    const forms = ['+90 555 222 00 01', '+905552220001', '05552220001', '5552220001', '905552220001', '00905552220001'];
    const got = await Promise.all(forms.map((phoneNumber) => post('/api/lines', { phoneNumber })));
    assert.deepEqual(got.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
  });

  await t.test('G11/G12: lines saved before this rule stay editable', async () => {
    const legacy = await db.makeLine({ phoneNumber: 'depo hattı' });
    const twinA = await db.makeLine({ phoneNumber: '+90 555 333 00 01' });
    await db.makeLine({ phoneNumber: '+905553330001' });
    for (const [line, phoneNumber] of [[legacy, 'depo hattı'], [twinA, '+90 555 333 00 01']]) {
      const r = await call(owner, 'PUT', `/api/lines/${line.id}`, { phoneNumber, notes: 'x' });
      assert.equal(r.status, 200, r.body.error);
    }
    assert.equal((await call(owner, 'PUT', `/api/lines/${legacy.id}`, { phoneNumber: 'başka' })).status, 400);
  });

  await t.test('G13: the hardware cards count what the hardware list shows', async () => {
    const cats = ['Laptop', 'Monitor'];
    for (const [category, status] of [['Laptop', 'In Stock'], ['Laptop', 'Assigned'], ['Monitor', 'In Repair'], ['Monitor', 'Sold'], ['Network', 'In Stock'], ['Server', 'Assigned']]) {
      await db.makeAsset({ category, status });
    }
    const q = `categories=${cats.join(',')}`;
    const list = (await call(owner, 'GET', `/api/assets?${q}`)).body.data;
    const sum = await call(owner, 'GET', `/api/assets/summary?${q}`);
    assert.equal(sum.status, 200);
    const n = (s) => list.items.filter((x) => x.status === s).length;
    assert.equal(list.items.length, list.total);
    assert.deepEqual(sum.body.data, { total: list.total, inStock: n('In Stock'), assigned: n('Assigned'), inRepair: n('In Repair') });
    assert.equal((await call(await login('Portal'), 'GET', `/api/assets/summary?${q}`)).status, 403);
  });

  await t.test('G15: a count without a name gets a local date', async () => {
    const r = await post('/api/counts', {});
    const now = new Date();
    const local = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
    assert.equal(r.body.data.name, `Stock count ${local}`);
  });

  await t.test('G18: equipment cannot be bought in the future', async () => {
    const base = { brand: 'Dell', model: 'X', category: 'Laptop' };
    let n = 0;
    const add = (purchaseDate) => post('/api/assets', { ...base, serialNumber: `G18-${n += 1}`, purchaseDate });
    assert.equal((await add('2099-01-01')).status, 400);
    assert.equal((await add('abc')).status, 400);
    assert.equal((await add(day(3))).status, 400);
    const ok = await add(day(0));
    assert.equal(ok.status, 201);
    assert.equal((await add(null)).status, 201);
    const id = ok.body.data.id;
    assert.equal((await call(owner, 'PUT', `/api/assets/${id}`, { purchaseDate: '2099-01-01' })).status, 400);

    await query("UPDATE assets SET purchase_date='2099-05-05' WHERE id=$1", [id]);
    const keep = await call(owner, 'PUT', `/api/assets/${id}`, { purchaseDate: '2099-05-05', model: 'Y' });
    assert.equal(keep.status, 200, 'a date saved earlier does not block other edits');
    assert.equal((await call(owner, 'PUT', `/api/assets/${id}`, { purchaseDate: day(-30) })).status, 200);
  });

  await t.test('G18: the import preview names a future purchase date', async () => {
    const r = await post('/api/import/inventory', { dryRun: true, rows: [
      { serialNumber: 'G18-I1', brand: 'Dell', model: 'X', category: 'Laptop', purchaseDate: '2099-01-01' },
      { serialNumber: 'G18-I2', brand: 'Dell', model: 'X', category: 'Laptop', purchaseDate: day(-1) },
    ] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(JSON.stringify(r.body.data.errors), /future/);
    assert.equal(r.body.data.errors.length, 1);
  });

  await t.test('G19: a second item with the same name is asked about first', async () => {
    const add = (body) => post('/api/consumables', body);
    const first = await add({ itemName: 'QA Kablo', totalStock: 5 });
    assert.equal(first.status, 201);
    const again = await add({ itemName: '  qa   kablo ', totalStock: 3 });
    assert.equal(again.status, 409);
    assert.match(JSON.stringify(again.body), /duplicate_name/);
    const { rows: [c] } = await query("INSERT INTO companies (name) VALUES ('G19 Co') RETURNING id");
    assert.equal((await add({ itemName: 'QA Kablo', companyId: c.id })).status, 201, 'another company keeps its own stock');
    assert.equal((await add({ itemName: 'QA Kablo', allowDuplicate: true })).status, 201, 'a deliberate second item is possible');

    const other = await add({ itemName: 'QA Fare' });
    const rename = (body) => call(owner, 'PATCH', `/api/consumables/${other.body.data.id}`, body);
    assert.equal((await rename({ itemName: 'QA KABLO' })).status, 409);
    assert.equal((await rename({ itemName: 'QA fare', totalStock: 2 })).status, 200);
    assert.equal((await rename({ itemName: 'QA Kablo', allowDuplicate: true })).status, 200);
    assert.equal((await rename({ itemName: 'QA Kablo', totalStock: 4 })).status, 200, 'an unchanged name is not asked about again');

    const race = await Promise.all(Array.from({ length: 5 }, () => add({ itemName: 'QA Yaris' })));
    assert.equal(race.filter((r) => r.status === 201).length, 1);
  });

  await t.test('G20: a start date is the day that was entered, whatever zone the server runs in', async () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ['Europe/Istanbul', 'America/New_York']) {
        process.env.TZ = tz;
        const e = await db.makeEmployee({ email: `g20-${tz.slice(0, 3)}@test.local` });
        const { rows: [o] } = await query("INSERT INTO employee_onboardings (employee_id, start_date, status) VALUES ($1,'2026-01-09','scheduled') RETURNING id", [e.id]);
        const get = async (path) => (await call(owner, 'GET', path)).body.data;
        assert.equal((await get(`/api/onboardings/${o.id}`)).startDate, '2026-01-09');
        assert.equal((await get('/api/onboardings?due=1')).find((x) => x.id === o.id).startDate, '2026-01-09');
        assert.equal((await get('/api/dashboard/stats')).alerts.onboardingDue.find((x) => x.id === o.id).startDate, '2026-01-09');
      }
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  await t.test('G21: the summary says how many inactive people still hold devices', async () => {
    const summary = async () => (await call(owner, 'GET', '/api/employees?limit=1')).body.data.summary;
    const before = await summary();
    const e = await db.makeEmployee({ email: 'g21@test.local' });
    await query("UPDATE employees SET status='Inactive' WHERE id=$1", [e.id]);
    const none = await summary();
    assert.equal(none.inactive, before.inactive + 1);
    assert.equal(none.inactiveWithAssets, 0);
    await query('UPDATE employees SET active_asset_count=1 WHERE id=$1', [e.id]);
    assert.equal((await summary()).inactiveWithAssets, 1);
  });
});
