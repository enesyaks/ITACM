/**
 * Who may do what, over the real HTTP routes: API keys, permission groups,
 * account status, department scope on receipts, and the audit trail.
 *
 * Preconditions carry a "setup:" message. All identities and keys are invented.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('access rules', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close().then(() => db.teardown()));
  const { call, login, group, query } = app;
  const { SYSTEM_GROUPS } = require('../../src/providers/postgres/permissionService');
  const OWNER_GROUP = '00000000-0000-0000-0000-000000000001';
  const ADMIN_GROUP = '00000000-0000-0000-0000-000000000002';
  if (SYSTEM_GROUPS) assert.equal(SYSTEM_GROUPS.OWNER, OWNER_GROUP);

  const owner = await login('Owner');
  let n = 0;
  const newAsset = () => { n += 1; return { assetTag: `QA-${Date.now()}-${n}`, brand: 'Dell', model: 'X', category: 'Laptop', serialNumber: `SN-${Date.now()}-${n}` }; };
  const newKey = async (who, role, scopes = ['*']) => {
    const r = await call(who, 'POST', '/api/integrations/api-keys', { name: 'QA', role, scopes });
    assert.equal(r.status, 201, `setup: key created (${JSON.stringify(r.body)})`);
    return { apiKey: r.body.data.apiKey };
  };

  const { rows: [seeded] } = await query("SELECT permission_group_id FROM users WHERE email='owner@test.local'");
  t.diagnostic(`fresh install: seeded Owner permission group = ${seeded && seeded.permission_group_id}`);

  await t.test('SC2: a Viewer key made by a grouped Owner stays a Viewer', async () => {
    const plain = await newKey(owner, 'Viewer');
    assert.equal((await call(plain, 'POST', '/api/assets', newAsset())).status, 403, 'setup: key of an ungrouped Owner is refused');

    const grouped = await login('Owner');
    const put = await call(grouped, 'PUT', `/api/auth/users/${grouped.id}/permission-group`, { groupId: OWNER_GROUP });
    assert.equal(put.status, 200, 'setup: Owner placed in the Owner group through the app');
    const key = await newKey(grouped, 'Viewer');
    const write = await call(key, 'POST', '/api/assets', newAsset());
    const users = await call(key, 'GET', '/api/auth/users');
    assert.deepEqual({ createAsset: write.status, listUsers: users.status }, { createAsset: 403, listUsers: 403 });
  });

  await t.test('SC2: a key stops working when its creator is deleted', async () => {
    const creator = await login('Admin');
    const key = await newKey(creator, 'Helpdesk');
    assert.equal((await call(key, 'GET', '/api/assets')).status, 200, 'setup: key works');
    assert.equal((await call(owner, 'PUT', `/api/auth/users/${creator.id}/status`, { status: 'Disabled' })).status, 200);
    assert.equal((await call(key, 'GET', '/api/assets')).status, 401, 'setup: a disabled creator already stops it');
    assert.equal((await call(owner, 'DELETE', `/api/auth/users/${creator.id}`)).status, 200, 'setup: creator deleted');
    assert.equal((await call(key, 'GET', '/api/assets')).status, 401);
  });

  await t.test('SC3: a grouped Admin cannot lift their own restriction', async () => {
    const gid = await group([['user_management', 'read'], ['user_management', 'update']]);
    const limited = await login('Admin', { groupId: gid });
    assert.equal((await call(limited, 'GET', '/api/assets')).status, 403, 'setup: the group keeps assets away');
    assert.equal(
      (await call(limited, 'PUT', `/api/auth/users/${limited.id}/permission-group`, { groupId: ADMIN_GROUP })).status, 403,
      'setup: taking the Admin group is refused');
    const lift = await call(limited, 'PUT', `/api/auth/users/${limited.id}/permission-group`, { groupId: null });
    const after = await call(limited, 'GET', '/api/assets');
    assert.deepEqual({ removeGroup: lift.status, readAssets: after.status }, { removeGroup: 403, readAssets: 403 });
  });

  await t.test('SC4: a demoted Owner loses Owner power', async () => {
    const former = await login('Owner');
    assert.equal((await call(owner, 'PUT', `/api/auth/users/${former.id}/permission-group`, { groupId: OWNER_GROUP })).status, 200, 'setup: grouped');
    assert.equal((await call(owner, 'PUT', `/api/auth/users/${former.id}/role`, { role: 'Viewer' })).status, 200, 'setup: demoted');
    const { rows: [row] } = await query('SELECT role FROM users WHERE id=$1', [former.id]);
    assert.equal(row.role, 'Viewer', 'setup: the role really changed');
    const write = await call(former, 'POST', '/api/assets', newAsset());
    const users = await call(former, 'GET', '/api/auth/users');
    assert.deepEqual({ createAsset: write.status, listUsers: users.status }, { createAsset: 403, listUsers: 403 });
  });

  await t.test('SC4: an Admin cannot disable an Owner or another Admin', async () => {
    const admin = await login('Admin');
    const otherAdmin = await login('Admin');
    const otherOwner = await login('Owner');
    const a = await call(admin, 'PUT', `/api/auth/users/${otherAdmin.id}/status`, { status: 'Disabled' });
    const o = await call(admin, 'PUT', `/api/auth/users/${otherOwner.id}/status`, { status: 'Disabled' });
    assert.deepEqual({ admin: a.status, owner: o.status }, { admin: 403, owner: 403 });
  });

  await t.test('SC4: an Admin cannot delete another Admin (already held by the route)', async () => {
    const target = await login('Admin');
    for (const groupId of [null, ADMIN_GROUP]) {
      const admin = await login('Admin', { groupId });
      assert.equal((await call(admin, 'DELETE', `/api/auth/users/${target.id}`)).status, 403);
    }
  });

  await t.test('SC11: department scope covers receipts and archived documents', async () => {
    const far = await db.makeEmployee({ department: 'Finans' });
    const { rows: [h] } = await query(
      `INSERT INTO handovers (employee_id, employee_name, it_user_id, items, ack_token)
       VALUES ($1,'Uzak Kisi','x','[{"assetTag":"T-1","brand":"D","model":"M"}]',$2) RETURNING id`,
      [far.id, 'qa-invented-ack-token-0001']);
    const docs = require('../../src/providers/postgres/documentService');
    const { rows: [doc] } = await query(
      `INSERT INTO handover_documents (handover_id, employee_id, employee_name, kind, filename, mime, byte_size, content)
       VALUES ($1,$2,'Uzak Kisi','scan','z.pdf','application/pdf',11,$3) RETURNING id`,
      [h.id, far.id, Buffer.from('%PDF-1.4 qa')]);
    assert.ok((await docs.getDocument(doc.id)).buffer, 'setup: the file is readable');
    const dept = ['department', ['IT']];
    const who = await login('Helpdesk', { groupId: await group([
      ['employee', 'read', ...dept], ['employee', 'view_handover', ...dept],
      ['handover', 'read'], ['handover', 'update'],
      ['handover_document', 'read'], ['handover_document', 'download'], ['handover_document', 'delete'],
    ]) });
    assert.equal((await call(who, 'GET', `/api/employees/${far.id}`)).status, 403, 'setup: the person is out of scope');
    assert.equal((await call(who, 'GET', `/api/employees/${far.id}/documents`)).status, 403, 'setup: their archive is out of scope');
    const list = await call(who, 'GET', '/api/handovers');
    const got = {
      listed: list.status === 200 && list.body.data.some((r) => r.id === h.id),
      receipt: (await call(who, 'GET', `/api/handovers/${h.id}`)).status < 300,
      pdf: (await call(who, 'GET', `/api/handovers/${h.id}/pdf`)).status < 300,
      ackLink: (await call(who, 'GET', `/api/handovers/${h.id}/ack-link`)).status < 300,
      download: (await call(who, 'GET', `/api/documents/${doc.id}/download`)).status < 300,
      remove: (await call(who, 'DELETE', `/api/documents/${doc.id}`)).status < 300,
    };
    assert.deepEqual(got, { listed: false, receipt: false, pdf: false, ackLink: false, download: false, remove: false });
  });

  await t.test('SC2: a recreated account does not revive the keys of the deleted one', async () => {
    const creator = await login('Admin');
    const key = await newKey(creator, 'Viewer');
    assert.equal((await call(owner, 'DELETE', `/api/auth/users/${creator.id}`)).status, 200, 'setup: creator deleted');
    await query("INSERT INTO users (username,email,password_hash,role) VALUES ('again',$1,'x','Admin')", [creator.email]);
    assert.equal((await call(key, 'GET', '/api/assets')).status, 401);
  });

  await t.test('SC2: a restricted creator cannot make a key stronger than themselves', async () => {
    const limited = await login('Admin', { groupId: await group([['integration', 'manage'], ['integration', 'read']]) });
    const denied = await call(limited, 'POST', '/api/integrations/api-keys', { name: 'QA', role: 'Helpdesk', scopes: ['*'] });
    assert.equal(denied.status, 403);
    // Installs older than migration 022 hold their Admins in the built-in group,
    // which lacks the newer modules; that alone must not lock them out.
    await newKey(await login('Admin', { groupId: ADMIN_GROUP }), 'Helpdesk');
  });

  await t.test('SC2: a key made with a key depends on the person behind it', async () => {
    const creator = await login('Owner');
    const parent = await newKey(creator, 'Admin');
    const child = await newKey(parent, 'Viewer');
    assert.equal((await call(child, 'GET', '/api/assets')).status, 200, 'setup: key works');
    assert.equal((await call(owner, 'PUT', `/api/auth/users/${creator.id}/status`, { status: 'Disabled' })).status, 200);
    assert.equal((await call(child, 'GET', '/api/assets')).status, 401);
  });

  await t.test('SC3: deleting the group is not a way out of it', async () => {
    const gid = await group([['user_management', 'read'], ['user_management', 'delete']]);
    const limited = await login('Admin', { groupId: gid });
    assert.equal((await call(limited, 'DELETE', `/api/auth/permission-groups/${gid}`)).status, 403);
    assert.equal((await call(limited, 'GET', '/api/assets')).status, 403);
    assert.equal((await call(owner, 'DELETE', `/api/auth/permission-groups/${gid}`)).status, 200, 'an Owner still can');
  });

  await t.test('SC3: a restricted Admin cannot free a colleague, an unrestricted one can', async () => {
    const colleague = await login('Helpdesk', { groupId: await group([['dashboard', 'read']]) });
    const limited = await login('Admin', { groupId: await group([['user_management', 'update']]) });
    const path = `/api/auth/users/${colleague.id}/permission-group`;
    assert.equal((await call(limited, 'PUT', path, { groupId: null })).status, 403);
    assert.equal((await call(await login('Admin'), 'PUT', path, { groupId: null })).status, 200);
  });

  await t.test('SC4: demotion keeps a restricting group and drops a stronger one', async () => {
    const custom = await group([['dashboard', 'read']]);
    const groupAfter = async (from, groupId, to) => {
      const who = await login(from, { groupId });
      assert.equal((await call(owner, 'PUT', `/api/auth/users/${who.id}/role`, { role: to })).status, 200, 'setup: role changed');
      return (await query('SELECT permission_group_id AS g FROM users WHERE id=$1', [who.id])).rows[0].g;
    };
    assert.equal(await groupAfter('Owner', OWNER_GROUP, 'Admin'), null);
    assert.equal(await groupAfter('Admin', ADMIN_GROUP, 'Helpdesk'), null);
    assert.equal(await groupAfter('Admin', custom, 'Helpdesk'), custom);
  });

  await t.test('SC4: an Admin cannot get around the rule by demoting first', async () => {
    const admin = await login('Admin');
    const other = await login('Admin');
    const helpdesk = await login('Helpdesk');
    assert.equal((await call(admin, 'PUT', `/api/auth/users/${other.id}/role`, { role: 'Viewer' })).status, 403);
    assert.equal((await call(admin, 'PUT', `/api/auth/users/${helpdesk.id}/role`, { role: 'Viewer' })).status, 200);
    assert.equal((await call(admin, 'PUT', `/api/auth/users/${helpdesk.id}/status`, { status: 'Disabled' })).status, 200);
  });

  await t.test('SC4: an Owner may disable another Owner, never the last active one', async () => {
    const { setUserStatus } = require('../../src/providers/postgres/authProvider');
    const other = await login('Owner');
    assert.equal((await call(owner, 'PUT', `/api/auth/users/${other.id}/status`, { status: 'Disabled' })).status, 200);
    const { rows: rest } = await query("UPDATE users SET status='Disabled' WHERE role='Owner' AND id<>$1 AND status='Active' RETURNING id", [owner.id]);
    try {
      await assert.rejects(() => setUserStatus(owner.id, 'Disabled', { uid: other.id, role: 'Owner' }), (e) => e.status === 409);
    } finally {
      await query("UPDATE users SET status='Active' WHERE id=ANY($1)", [rest.map((r) => r.id)]);
    }
  });

  await t.test('SC11: people inside the scope, and unscoped staff, keep their access', async () => {
    const near = await db.makeEmployee({ department: 'IT' });
    const { rows: [h] } = await query(
      `INSERT INTO handovers (employee_id, employee_name, it_user_id, items, ack_token)
       VALUES ($1,'Yakin Kisi','x','[{"assetTag":"T-2","brand":"D","model":"M"}]','qa-invented-ack-token-0002') RETURNING id`, [near.id]);
    const { rows: [doc] } = await query(
      `INSERT INTO handover_documents (handover_id, employee_id, employee_name, kind, filename, mime, byte_size, content)
       VALUES ($1,$2,'Yakin Kisi','scan','z.pdf','application/pdf',11,$3) RETURNING id`, [h.id, near.id, Buffer.from('%PDF-1.4 qa')]);
    const rest = [['handover', 'read'], ['handover', 'update'], ['handover_document', 'download'], ['handover_document', 'delete']];
    const dept = ['department', ['it']];
    const callers = [
      await login('Helpdesk', { groupId: await group([['employee', 'read', ...dept], ['employee', 'view_handover', ...dept], ...rest]) }),
      await login('Helpdesk'),
    ];
    for (const who of callers) {
      const list = await call(who, 'GET', '/api/handovers?departments=Finans');
      assert.equal(list.status === 200 && list.body.data.some((r) => r.id === h.id), true);
      for (const path of [`/api/handovers/${h.id}`, `/api/handovers/${h.id}/pdf`, `/api/handovers/${h.id}/ack-link`, `/api/documents/${doc.id}/download`]) {
        assert.equal((await call(who, 'GET', path)).status, 200, path);
      }
    }
    assert.equal((await call(callers[0], 'DELETE', `/api/documents/${doc.id}`)).status, 200);
  });

  await t.test('audit: a change made with an API key is on record, traceable to the key', async () => {
    const key = await newKey(owner, 'Helpdesk');
    const asset = newAsset();
    assert.equal((await call(key, 'POST', '/api/assets', asset)).status, 201, 'setup: asset created');
    let row;
    for (let i = 0; i < 40 && !row; i += 1) { // written after the response is sent
      ({ rows: [row] } = await query("SELECT * FROM system_audit_log WHERE action='asset.create' AND entity_label=$1", [asset.assetTag]));
      if (!row) await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(row, 'the change left no audit record');
    const { rows: [k] } = await query('SELECT id FROM api_keys WHERE key_prefix=$1', [key.apiKey.slice(0, 14)]);
    assert.equal(row.actor_id, null);
    assert.equal(row.actor_email, `apikey:${key.apiKey.slice(0, 14)}`);
    assert.equal(row.actor_name, 'QA (API key)');
    assert.equal(row.meta.actorRef, `apikey:${k.id}`);
    assert.equal(JSON.stringify(row).includes(key.apiKey), false, 'the key itself is never written');
    const seen = await call(owner, 'GET', `/api/audit?q=${asset.assetTag}`);
    assert.equal(JSON.stringify(seen.body).includes('QA (API key)'), true, 'and it shows on the audit screen');
  });

  await t.test('migration 134 links existing keys to their creator and clears stale Owner groups', async () => {
    const sql = require('node:fs').readFileSync(require.resolve('../../src/providers/postgres/migrations/134_key_owner.sql'), 'utf8');
    const creator = await login('Admin');
    const demoted = await login('Viewer', { groupId: OWNER_GROUP });
    const add = async (prefix, createdBy, age) => (await query(
      `INSERT INTO api_keys (name,key_prefix,key_hash,role,created_by,created_at)
       VALUES ('old',$1,'x','Viewer',$2,now()-$3::interval) RETURNING id`, [prefix, createdBy, age])).rows[0].id;
    const direct = await add('itacm_mig00001', creator.email, '0s');
    const nested = await add('itacm_mig00002', 'apikey:itacm_mig00001', '0s');
    const older = await add('itacm_mig00003', creator.email, '1 day'); // made by an earlier account with this address
    const orphan = await add('itacm_mig00004', 'gone@test.local', '0s');
    await query(sql);
    const { rows } = await query('SELECT id, created_by_id AS c FROM api_keys WHERE id=ANY($1)', [[direct, nested, older, orphan]]);
    const by = Object.fromEntries(rows.map((r) => [r.id, r.c]));
    assert.deepEqual([by[direct], by[nested], by[older], by[orphan]], [creator.id, creator.id, null, null]);
    assert.equal((await query('SELECT permission_group_id AS g FROM users WHERE id=$1', [demoted.id])).rows[0].g, null);
  });
});
