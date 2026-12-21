const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('Helpdesk matrix switches are independent of manage and of one another',
  db.skipReason ? { skip: db.skipReason } : {}, async t => {
    await db.setup();
    t.after(() => db.teardown());
    const iam = require('../../src/providers/postgres/permissionService');
    const owner = { role: 'Owner' };
    const group = iam.SYSTEM_GROUPS.HELPDESK;
    const users = [{ role: 'Helpdesk' }, { role: 'Helpdesk', permissionGroupId: group }];
    const actions = ['report', 'configure', 'workload'];
    const verify = async enabled => {
      for (const user of users) {
        const profile = await iam.getUserPermissions(user);
        for (const action of actions) {
          const visible = profile.some(p => p.resource === 'ticket' && p.action === action && p.allowed);
          assert.equal(visible, action === enabled);
          assert.equal(await iam.checkPermission(user, 'ticket', action), visible);
          assert.equal(await iam.hasResourceAction(user, 'ticket', action), visible);
        }
        assert.equal(await iam.checkPermission(user, 'ticket', 'update'), true);
      }
    };
    await iam.addPermissionEntry(group, { resource: 'ticket', action: 'manage' }, owner);
    await verify(null);
    for (const action of actions) {
      await iam.addPermissionEntry(group, { resource: 'ticket', action }, owner);
      await verify(action);
      await iam.deletePermissionEntriesForAction(group, 'ticket', action, owner);
    }
    await verify(null);
  });
