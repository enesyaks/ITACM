const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('Group members include accounts that work with the role of the same name (020 G47)',
  db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
    await db.setup();
    t.after(() => db.teardown());
    const { query } = require('../../src/providers/postgres/pool');
    const permissions = require('../../src/providers/postgres/permissionService');

    const own = await permissions.createPermissionGroup({ name: 'Viewer helpers' }, db.IT_USER);
    const add = (name, group) => query(
      `INSERT INTO users(username,email,password_hash,role,permission_group_id)
       VALUES ($1,$2,'x','Viewer',$3)`, [name, `${name}@test.local`, group]);
    const before = (await permissions.listPermissionGroups()).find((g) => g.is_system && g.name === 'Viewer');
    await add('role-only', null);
    await add('in-own-group', own.id);

    const groups = await permissions.listPermissionGroups();
    const viewer = groups.find((g) => g.id === before.id);
    assert.equal(Number(viewer.user_count), Number(before.user_count) + 1);
    assert.equal(Number(groups.find((g) => g.id === own.id).user_count), 1);

    const names = (id) => permissions.getPermissionGroup(id).then((g) => g.users.map((u) => u.username));
    assert.ok((await names(viewer.id)).includes('role-only'));
    assert.ok(!(await names(viewer.id)).includes('in-own-group'));
    assert.deepEqual(await names(own.id), ['in-own-group']);
  });
