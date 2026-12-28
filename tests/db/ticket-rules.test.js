/** Card 021: what a ticket, a change, a maintenance plan and a start date may hold. */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('service desk rules', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const settings = require('../../src/providers/postgres/settingsService');
  await query('UPDATE app_settings SET ticketing_enabled=true WHERE id=1');
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close());
  const owner = await app.login('Owner');

  const read = async (id) => (await query('SELECT * FROM tickets WHERE id=$1', [id])).rows[0];
  const patch = (id, body) => app.call(owner, 'PATCH', `/api/tickets/${id}`, body);
  const refused = (r, code, status = 400) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.equal(r.body.details?.code, code);
  };
  const workable = async (extra = {}) => {
    const tk = await svc.createTicket({ subject: 'Yazici', category: 'Donanim', impact: 'medium', urgency: 'medium', ...extra }, owner.user);
    await svc.updateTicket(tk.id, { status: 'open', assigneeUserId: owner.id }, owner.user);
    return tk.id;
  };
  const SOLVED = { status: 'resolved', resolutionCode: 'fixed', resolutionNote: 'Toner degisti' };

  await t.test('S3: a ticket is not resolved without both a code and a note', async () => {
    const id = await workable();
    for (const body of [{}, { resolutionCode: 'fixed' }, { resolutionNote: 'Toner' }, { resolutionCode: 'fixed', resolutionNote: '   ' }]) {
      refused(await patch(id, { status: 'resolved', ...body }), 'ticket_resolution_required');
    }
    assert.equal((await read(id)).status, 'open');
    assert.equal((await patch(id, SOLVED)).status, 200);
    assert.equal((await read(id)).status, 'resolved');
  });

  await t.test('S3: what was saved earlier counts', async () => {
    const id = await workable();
    await patch(id, { resolutionCode: 'workaround', resolutionNote: 'Yedek yazici' });
    assert.equal((await patch(id, { status: 'resolved' })).status, 200);
  });

  await t.test('S3: neither can be emptied afterwards, but both can be corrected', async () => {
    const id = await workable();
    await patch(id, SOLVED);
    for (const status of ['resolved', 'closed']) {
      if (status === 'closed') assert.equal((await patch(id, { status })).status, 200);
      for (const body of [{ resolutionCode: null }, { resolutionNote: '' }, { resolutionNote: '  ' }]) {
        refused(await patch(id, body), 'ticket_resolution_required');
      }
      assert.equal((await patch(id, { resolutionCode: 'workaround', resolutionNote: `duzeltme ${status}` })).status, 200);
    }
    const row = await read(id);
    assert.deepEqual([row.resolution_code, row.resolution_note], ['workaround', 'duzeltme closed']);
  });

  await t.test('S3: closing past the resolved step asks for them too; an old ticket can still be closed', async () => {
    const wf = await svc.getWorkflow();
    await svc.saveWorkflow({ transitions: { ...wf.transitions, open: [...wf.transitions.open, 'closed'] } });
    const id = await workable();
    refused(await patch(id, { status: 'closed' }), 'ticket_resolution_required');
    await svc.saveWorkflow({ transitions: wf.defaults });
    await query("UPDATE tickets SET status='resolved', resolved_at=now() WHERE id=$1", [id]);
    assert.equal((await patch(id, { status: 'closed' })).status, 200);
  });

  await t.test('G24: work does not start while an approval is out', async () => {
    await settings.saveSettings({ approvals: { enabled: true } });
    const boss = await db.makeEmployee();
    const emp = await db.makeEmployee();
    await query('UPDATE employees SET manager_employee_id=$2 WHERE id=$1', [emp.id, boss.id]);
    const id = await workable({ requesterEmployeeId: emp.id });
    await svc.sendToApproval(id, { level: 'manager' }, owner.user);
    refused(await patch(id, { status: 'in_progress' }), 'ticket_approval_pending');
    assert.equal((await read(id)).status, 'open');
    assert.equal((await patch(id, { status: 'pending' })).status, 200, 'waiting for the requester is still possible');
    const request = (await read(id)).approval_request_id;
    await query("UPDATE approval_requests SET status='approved', decided_at=now() WHERE id=$1", [request]);
    assert.equal((await patch(id, { status: 'in_progress' })).status, 200);
  });

  await t.test('G30: a change cannot end before it starts, whichever end is moved', async () => {
    const made = await app.call(owner, 'POST', '/api/changes', { title: 'Switch' });
    const move = (body) => app.call(owner, 'PATCH', `/api/changes/${made.body.data.id}`, body);
    refused(await move({ scheduledStart: '2027-01-10T10:00:00Z', scheduledEnd: '2027-01-10T09:00:00Z' }), 'change_end_before_start');
    assert.equal((await move({ scheduledStart: '2027-01-10T10:00:00Z' })).status, 200);
    refused(await move({ scheduledEnd: '2027-01-09T10:00:00Z' }), 'change_end_before_start');
    assert.equal((await move({ scheduledEnd: '2027-01-10T12:00:00Z' })).status, 200);
    refused(await move({ scheduledStart: '2027-01-10T13:00:00Z' }), 'change_end_before_start');
    assert.equal((await move({ scheduledStart: null })).status, 200);
    assert.equal((await move({ title: 'Switch 2' })).status, 200);
  });

  await t.test('G38: an unknown tag and a repeated plan are told apart', async () => {
    const asset = await db.makeAsset();
    const { rows: [{ asset_tag: tag }] } = await query('SELECT asset_tag FROM assets WHERE id=$1', [asset.id]);
    const plan = (x) => app.call(owner, 'POST', '/api/dashboard/calendar', { tag: x, title: 'Fan', day: '2027-02-01' });
    const unknown = await plan('YOK-1');
    refused(unknown, 'maintenance_asset_unknown', 409);
    assert.equal(unknown.body.details.value, 'YOK-1');
    assert.ok((await plan(tag)).status < 300);
    refused(await plan(tag), 'maintenance_duplicate', 409);
    await query("UPDATE assets SET status='Scrap' WHERE id=$1", [asset.id]);
    refused(await plan(tag), 'maintenance_asset_unknown', 409);
  });

  await t.test('S4: a start date in the past is saved', async () => {
    const emp = await db.makeEmployee();
    const r = await app.call(owner, 'POST', '/api/onboardings', { employeeId: emp.id, startDate: '2020-01-02' });
    assert.ok(r.status < 300, JSON.stringify(r.body));
  });
});
