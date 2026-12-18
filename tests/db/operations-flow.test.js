'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('Provider, portal and notification workflows', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const svc = require('../../src/providers/postgres/providerService');
  const auth = require('../../src/providers/postgres/authProvider');
  const employees = require('../../src/providers/postgres/employeeService');
  const mail = require('../../src/providers/postgres/notificationService');
  await t.test('calendar boundaries and partial contract edits', async () => {
    const provider = await svc.createProvider({ name: 'Example supplier' });
    const body = { providerId: provider.id, title: 'Support', startDate: '2024-02-29', endDate: '2024-03-01' };
    await assert.rejects(svc.createContract({ ...body, startDate: '2025-02-29' }), /Invalid date/);
    const saved = await svc.createContract(body);
    await assert.rejects(svc.updateContract(saved.id, { endDate: '2024-02-28' }), /End date/);
    for (const noticeDays of [-1, 0.4])
      await assert.rejects(svc.updateContract(saved.id, { noticeDays }), /Notice/);
    const edited = await svc.updateContract(saved.id, { noticeDays: 0 });
    assert.equal(edited.startDate, body.startDate);
    assert.equal(edited.noticeDays, 0);
    assert.ok((await svc.summary()).contracts.expired >= 1);
  });
  await t.test('web access can be paused and restored with the same account', async () => {
    const {
      rows: [employee],
    } = await query(
      `INSERT INTO employees(full_name,email) VALUES ('Flow Test','flow@example.invalid') RETURNING id`
    );
    const {
      rows: [portal],
    } = await query(
      `INSERT INTO users(username,email,password_hash,role,status) VALUES ('flow','flow@example.invalid','unused','Portal','Active') RETURNING id`
    );
    const {
      rows: [actor],
    } = await query("SELECT id AS uid,username,email,role FROM users WHERE role='Owner' LIMIT 1");
    for (const status of ['Disabled', 'Active']) {
      await auth.setUserStatus(portal.id, status, actor);
      const profile = await employees.getEmployee(employee.id);
      assert.equal(profile.portalUserId, portal.id);
      assert.equal(profile.hasPortalAccess, status === 'Active');
    }
    assert.ok(
      (await query('SELECT sessions_revoked_at FROM users WHERE id=$1', [portal.id])).rows[0].sessions_revoked_at
    );
  });
  await t.test('HR recipients use configured list, skip actor and deduplicate addresses', () => {
    assert.deepEqual(mail.hrRecipients([' A@org ', 'a@org', 'B@org'], ['c@org'], 'b@org'), ['a@org']);
    assert.deepEqual(mail.hrRecipients([], ['c@org', 'C@org'], null), ['c@org']);
  });
  await t.test('early renewal cannot erase paid time', async () => {
    const svc = require('../../src/providers/postgres/licenseService');
    const l = await svc.createLicense({ softwareName: 'Flow', expirationDate: '2095-10-10', totalSeats: 1 });
    await assert.rejects(svc.renewLicense(l.id, { expirationDate: '2094-10-10' }), /extend/);
    await svc.renewLicense(l.id, { expirationDate: '2096-10-10' });
  });

  await t.test(
    'HR requests notify eligible staff even when email is off and notify the creator on cancellation',
    async () => {
      const hr = require('../../src/providers/postgres/hrRequestService');
      const {
        rows: [actor],
      } = await query(
        `INSERT INTO users(username,email,password_hash,role,status) VALUES ('personnel','hr@example.invalid','unused','HR','Active') RETURNING id AS uid,username,email,role`
      );
      const {
        rows: [owner],
      } = await query("SELECT id AS uid,username,email,role FROM users WHERE role='Owner' LIMIT 1");
      const {
        rows: [desk],
      } = await query(
        `INSERT INTO users(username,email,password_hash,role,status) VALUES ('itdesk','desk@example.invalid','unused','Helpdesk','Active') RETURNING id AS uid,username,email,role`
      );
      const config = await mail.saveMailConfig({
        notify: { enabled: false, hrRequests: true, hrTo: [' HR@org.invalid ', 'hr@org.invalid'] },
      });
      assert.deepEqual(config.notify.hrTo, ['hr@org.invalid']);
      const file = await hr.createOnboardRequest(
        { personalEmail: 'private@example.org', fullName: 'Hire', eventDate: '2031-07-03', items: [{ category: 'Laptop', qty: 1 }] },
        actor
      );
      const employee = await db.makeEmployee();
      await hr.createOffboardRequest({ employeeId: employee.id, eventDate: '2031-08-01' }, actor);
      await hr.cancelRequest(file.id, owner, 'Updated plan');
      for (let i = 0; i < 40; i++) {
        const { rows } = await query(
          "SELECT type,user_id,link FROM notifications WHERE type IN ('hr_status','hr_request')"
        );
        if (rows.length >= 5) {
          for (const person of [owner, desk])
            assert.equal(rows.filter((r) => r.user_id === person.uid && r.type === 'hr_request').length, 2);
          assert.deepEqual(
            rows.filter((r) => r.user_id === actor.uid).map((r) => r.link),
            ['#/hr']
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail('missing HR notifications');
    }
  );
  await t.test('turning off HR mail does not turn off the summary schedule', async () => {
    await mail.saveMailConfig({ notify: { enabled: true, hrRequests: false, to: [] } });
    assert.equal((await mail.runAlertDigest()).reason, 'no recipients');
    assert.equal((await mail.sendHrRequestNotice({})).reason, 'notifications disabled');
  });
  await t.test('mobile inventory pages have stable ordering and no overlap', async () => {
    const lines = require('../../src/providers/postgres/lineService');
    for (const n of [3, 1, 2]) await lines.createLine({ phoneNumber: '555000000' + n, status: 'Active' });
    const opts = { search: '555000000', limit: 2 };
    const items = [...(await lines.listLines(opts)), ...(await lines.listLines({ ...opts, offset: 2 }))];
    assert.deepEqual(
      items.map((l) => l.phoneNumber),
      ['5550000001', '5550000002', '5550000003']
    );
  });
});
