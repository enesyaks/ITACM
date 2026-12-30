const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('review regressions', db.skipReason ? { skip: db.skipReason } : {}, async t => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const { assetService, permissionService, ticketService, orgService } = require('../../src/providers/postgres');

  await t.test('SLA skips holidays and weekends and credits only working time', async () => {
    const cfg = await ticketService.getSlaConfig();
    const calendar = { start: '09:00', end: '17:00', holidays: ['2026-12-31', '2027-01-01'] };
    await assert.rejects(ticketService.saveSlaConfig({ ...cfg, calendar: { ...calendar, end: '09:00' } }));
    await assert.rejects(ticketService.saveSlaConfig({ ...cfg, calendar: { ...calendar, holidays: ['2027-02-29'] } }));
    assert.deepEqual((await ticketService.saveSlaConfig({ ...cfg, calendar })).calendar, calendar);
    const from = '2026-12-30T16:45:00+03:00';
    const { rows: [r] } = await query(
      `SELECT due, sla_work_wait($1, due, $2) = interval '30 minutes' AS counted,
              sla_work_due($1, interval '30 minutes', NULL) AS continuous
         FROM sla_work_due($1, interval '30 minutes', $2) due`, [from, calendar]);
    assert.equal(r.due.toISOString(), '2027-01-04T06:15:00.000Z');
    assert.equal(r.counted, true);
    assert.equal(r.continuous.toISOString(), '2026-12-30T14:15:00.000Z');
    const { rows: [owner] } = await query('SELECT id, username FROM users ORDER BY created_at LIMIT 1');
    const actor = { ...owner, uid: owner.id, role: 'Owner' };
    const ticket = await ticketService.createTicket({ subject: 'Calendar pause', category: 'Hardware' }, actor);
    await ticketService.updateTicket(ticket.id, { status: 'open', assigneeUserId: owner.id }, actor);
    await ticketService.updateTicket(ticket.id, { status: 'pending' }, actor);
    await ticketService.saveSlaConfig(cfg);
    await ticketService.updateTicket(ticket.id, { status: 'in_progress' }, actor);
    const { rows: [resumed] } = await query('SELECT sla_calendar, sla_paused_at FROM tickets WHERE id=$1', [ticket.id]);
    assert.equal(resumed.sla_paused_at, null);
    assert.deepEqual(resumed.sla_calendar, calendar);
  });

  await t.test('inventory and summary match the company granted to the reader', async () => {
    const owner = { ...db.IT_USER, role: 'Owner' };
    const group = await permissionService.createPermissionGroup({ name: 'Company reader' }, owner);
    const company = await db.makeCompany();
    const other = await db.makeCompany();
    const device = await db.makeAsset({ companyId: company.id });
    await db.makeAsset({ companyId: other.id });
    await db.makeAsset();
    const entry = { resource: 'asset', action: 'read', constraintType: 'company', constraintValue: [company.id] };
    await assert.rejects(permissionService.addPermissionEntry(group.id, { ...entry, constraintValue: [] }, owner));
    await assert.rejects(permissionService.addPermissionEntry(group.id, { ...entry, action: 'update' }, owner));
    await permissionService.addPermissionEntry(group.id, entry, owner);
    const scope = await permissionService.getConstraintScope({ role: 'Viewer', permissionGroupId: group.id }, 'asset', 'read', 'company');
    assert.deepEqual(scope, [company.id]);
    assert.deepEqual((await assetService.listAssets({}, null, scope)).items.map(a => a.id), [device.id]);
    assert.equal((await assetService.listAssets({ companyId: other.id }, null, scope)).items.length, 0);
    assert.equal((await assetService.assetSummary({ readCompanies: scope })).total, 1);
  });

  await t.test('parallel department moves cannot form a cycle', async () => {
    const { rows: [a, b] } = await query("INSERT INTO departments(name) VALUES ('QA Top'),('QA Sub') RETURNING id");
    const results = await Promise.allSettled([orgService.moveDepartment(a.id,b.id), orgService.moveDepartment(b.id,a.id)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.find(r => r.status === 'rejected').reason.details.code, 'department_cycle');
  });
});
