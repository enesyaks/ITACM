const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');
test(
  'operations preview, deduplication and snapshot export',
  db.skipReason ? { skip: db.skipReason } : {},
  async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const { query } = require('../../src/providers/postgres/pool');
    const ops = require('../../src/providers/postgres/operationsService');
    await query("INSERT INTO consumables(item_name,total_stock) VALUES ('Paper',4),('Pen',5)");
    const asset = await db.makeAsset();
    await query("UPDATE assets SET cost=200,purchase_date=now()-interval '47 months' WHERE id=$1", [asset.id]);
    const licenses = require('../../src/providers/postgres/licenseService');
    const email = 'contact@example.test';
    const employee = await db.makeEmployee({ email });
    await query(
      "INSERT INTO users(username,email,password_hash,role) VALUES('Renewal contact',$1,'unused','Viewer')",
      [email]
    );
    const {
      rows: [due],
    } = await query('SELECT current_date+15 AS date');
    const pool = await licenses.createLicense({
      softwareName: 'Renewal',
      totalSeats: 3,
      expirationDate: due.date,
      responsibleEmployeeId: employee.id,
    });
    assert.equal(pool.responsibleEmployeeName, employee.full_name);
    assert.equal(pool.usedSeats, 0);
    const updated = await licenses.updateLicense(pool.id, { totalSeats: 4 });
    assert.equal(updated.responsibleEmployeeId, employee.id);
    const inactive = await db.makeEmployee({ status: 'Inactive' });
    await assert.rejects(
      licenses.updateLicense(pool.id, { responsibleEmployeeId: inactive.id }),
      /active employee/
    );
    await query('INSERT INTO asset_licenses(asset_id,license_id) VALUES($1,$2)', [asset.id, pool.id]);
    const data = await ops.overview();
    assert.equal(data.alerts.find((x) => x.kind === 'stock').total, 1);
    assert.equal(data.alerts.find((x) => x.kind === 'license').total, 1);
    assert.ok(!data.issues.some((x) => x.kind === 'unused'));
    assert.equal(data.projection.length, 12);
    assert.equal(+data.projection[1].cost, 200);
    assert.equal(await ops.run(), 0);
    assert.throws(() => ops.thresholds({ sla: 110 }));
    assert.throws(() => ops.thresholds({ actions: { license: 'draft' } }));
    const partial = { ...data.config, enabled: true, actions: { stock: 'owner', license: 'off' } };
    assert.ok(!(await ops.overview(partial)).alerts.some((x) => x.kind === 'license'));
    await ops.save(partial);
    await ops.run();
    assert.equal((await query('SELECT id FROM purchase_drafts')).rowCount, 0);
    assert.equal((await query("SELECT * FROM operation_events WHERE kind='license'")).rowCount, 0);
    await ops.save({ ...data.config, enabled: true });
    await Promise.all([ops.run(), ops.run()]);
    assert.equal((await ops.overview()).history.filter((x) => x.kind === 'stock').length, 1);
    const notices = await query(
      `SELECT n.body FROM notifications n JOIN users u ON u.id=n.user_id
        WHERE u.email=$1 AND n.type='operations'`,
      [email]
    );
    assert.deepEqual(notices.rows, [{ body: 'Renewal' }]);
    const cleared = await licenses.updateLicense(pool.id, { responsibleEmployeeId: null });
    assert.equal(cleared.responsibleEmployeeId, null);
    const stream = new (require('node:stream').PassThrough)();
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    await ops.exportWorkbook(stream);
    const book = new (require('@andreeewill/exceljs').Workbook)();
    await book.xlsx.load(Buffer.concat(chunks));
    assert.equal(book.worksheets[0].getRow(2).getCell(8).value, 200);
  }
);
