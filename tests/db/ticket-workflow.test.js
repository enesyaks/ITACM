const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('service desk lifecycle', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/ticketService');
  const {
    rows: [user],
  } = await query('SELECT id,username,email FROM users LIMIT 1');
  const actor = { ...user, uid: user.id, role: 'Owner' };
  const defaults = (await svc.getWorkflow()).defaults;
  const targets = await svc.getSlaConfig();
  const create = async () =>
    (
      await svc.createTicket(
        { subject: 'Printer issue', category: 'Printing', impact: 'medium', urgency: 'medium' },
        actor
      )
    ).id;
  const read = async (id) => (await query('SELECT * FROM tickets WHERE id=$1', [id])).rows[0];
  const move = (id, status) => svc.updateTicket(id, { status }, actor);
  await t.test('reject cycles without exits, contradictory automatic closure and invalid targets', async () => {
    await assert.rejects(svc.saveWorkflow({ ...defaults, open: ['pending'], pending: ['open'] }), /final state/);
    await assert.rejects(
      svc.saveWorkflow({ transitions: { ...defaults, resolved: [] }, autoCloseResolvedDays: 1 }),
      /Auto-close/
    );
    await assert.rejects(svc.saveWorkflow({ transitions: defaults, autoCloseResolvedDays: 1.5 }), /integer/);
    for (const responseMins of [0, 0.5, null, 100001, targets.high.resolveMins + 1]) {
      await assert.rejects(svc.saveSlaConfig({ ...targets, high: { ...targets.high, responseMins } }));
    }
    assert.deepEqual(await svc.getSlaConfig(), targets);
  });
  await t.test('retargeting after multiple pauses preserves time already credited', async () => {
    const id = await create();
    await move(id, 'open');
    for (let i = 0; i < 2; i++) {
      await move(id, 'pending');
      await query("UPDATE tickets SET sla_paused_at=now()-interval '10 minutes' WHERE id=$1", [id]);
      await move(id, 'in_progress');
    }
    await svc.updateTicket(id, { priority: 'urgent' }, actor);
    const row = await read(id);
    assert.ok(Number(row.sla_pause_ms) >= 1200000);
    assert.equal(
      +row.resolve_due_at - Number(row.sla_pause_ms) - +row.created_at,
      targets.urgent.resolveMins * 60000
    );
    assert.equal(+row.response_due_at - +row.created_at, targets.urgent.responseMins * 60000);
  });
  await t.test('a pause cannot erase a resolution breach', async () => {
    const id = await create();
    await move(id, 'open');
    await query("UPDATE tickets SET resolve_due_at=now()-interval '1 hour' WHERE id=$1", [id]);
    await move(id, 'pending');
    assert.equal((await svc.getTicket(id, actor)).sla.resolve.state, 'breached');
    assert.ok((await svc.stats()).breached >= 1);
    await svc.sweepSlaBreaches();
    assert.ok((await read(id)).resolve_breached_at);
  });
  await t.test('a custom reopening transition starts a new wait and clears completion dates', async () => {
    await svc.saveWorkflow({
      transitions: { ...defaults, resolved: ['closed', 'pending'] },
      autoCloseResolvedDays: 1,
    });
    const id = await create();
    await query("UPDATE tickets SET status='resolved',resolved_at=now()-interval '2 days' WHERE id=$1", [id]);
    await svc.sweepAutoCloseResolved();
    assert.equal((await read(id)).status, 'resolved');
    await move(id, 'pending');
    const row = await read(id);
    assert.equal(row.resolved_at, null);
    assert.ok(row.sla_paused_at);
    await query(
      "UPDATE tickets SET status='resolved',sla_paused_at=NULL,resolved_at=now()-interval '2 days',assignee_user_id=$2 WHERE id=$1",
      [id, user.id]
    );
    await svc.sweepAutoCloseResolved();
    assert.equal((await read(id)).status, 'closed');
    await svc.resetWorkflow();
  });
  await t.test('ticket pages have stable distinct rows', async () => {
    const first = await svc.listTickets({ limit: 1 });
    const second = await svc.listTickets({ limit: 1, offset: 1 });
    assert.notEqual(first[0].id, second[0].id);
  });
  await t.test('automation preview uses an empty draft and a failed replacement rolls back', async () => {
    const rules = require('../../src/providers/postgres/ticketRuleService');
    const draft = { name: 'Printer routing', enabled: true, conditions: [], actions: { setPriority: 'high' } };
    const saved = await rules.saveRules([draft], 'QA');
    assert.equal((await rules.testRules({}, [])).matched.length, 0);
    assert.equal((await rules.testRules({})).matched.length, 1);
    await assert.rejects(rules.saveRules([{ ...draft, id: require('node:crypto').randomUUID() }], 'QA'));
    assert.equal((await rules.listRules())[0].id, saved[0].id);
  });
  await t.test('employee ticket history pages keep the requester and ordering', async () => {
    const email = 'desk-portal@test.local';
    const employee = await db.makeEmployee({ email });
    const ids = [];
    for (let i = 0; i < 2; i++)
      ids.push((await svc.createTicket({ subject: 'New laptop', requesterEmployeeId: employee.id }, actor)).id);
    const a = await svc.listMyTickets({ email }, { limit: 1 });
    const b = await svc.listMyTickets({ email }, { limit: 1, offset: 1 });
    assert.deepEqual(new Set([a[0].id, b[0].id]), new Set(ids));
    assert.deepEqual(await svc.listMyTickets({ email }, { limit: 1, offset: 2 }), []);
  });
  await t.test(
    'template edits roll back together with reminders and preserve parallel approval groups',
    async () => {
      const templates = require('../../src/providers/postgres/requestTemplateService');
      const config = async () => (await query('SELECT approvals FROM app_settings WHERE id=1')).rows[0].approvals;
      const before = await config();
      const template = await templates.createTemplate({ name: 'Original' });
      const original = {
        id: template.id,
        name: 'Changed',
        approvalLevels: [{ levels: ['manager', 'department'], mode: 'all' }],
      };
      const approvals = { enabled: true, reminderDays: 2, escalateDays: 5 };
      await assert.rejects(
        templates.saveEditor({ items: [original, { name: '', approvalLevels: [] }], removed: [], approvals })
      );
      assert.deepEqual(await config(), before);
      assert.equal((await templates.getTemplate(template.id)).name, 'Original');
      const [row] = await templates.saveEditor({ items: [original], removed: [], approvals });
      assert.deepEqual(row.approvalLevels, original.approvalLevels);
      assert.equal((await config()).reminderDays, 2);
      assert.deepEqual((await config()).policy, before?.policy);
    }
  );
});
