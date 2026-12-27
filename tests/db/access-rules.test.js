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

  await t.test('SC11: the assistant follows the same department scope', async () => {
    const { executeTool } = require('../../src/providers/ai/tools');
    const docs = require('../../src/providers/postgres/documentService');
    const person = async (department, fullName) => {
      const e = await db.makeEmployee({ department, fullName });
      const { rows: [h] } = await query(
        `INSERT INTO handovers (employee_id, employee_name, it_user_id, items) VALUES ($1,$2,'x','[{"assetTag":"T-9"}]') RETURNING id`, [e.id, fullName]);
      await docs.saveDocument({ handoverId: h.id, employeeId: e.id, filename: 'z.pdf', mime: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 ${fullName}`) });
    };
    await person('Finans', 'Asistan Uzak');
    await person('IT', 'Asistan Yakin');
    const as = async (entries) => ({ uid: owner.id, role: 'Helpdesk', permissionGroupId: await group([['ai', 'use'], ['asset', 'read'], ...entries]) });
    const dept = ['department', ['IT']];
    const run = async (user, name, args) => {
      try { return JSON.stringify(await executeTool(name, args, { user, lang: 'en' })); } catch (e) { return `refused ${e.status}`; }
    };
    const SQL = 'SELECT employee_name FROM ai.handovers';
    const ask = async (user) => ({
      handovers: await run(user, 'query_operations', { domain: 'handover' }),
      count: await run(user, 'query_operations', { domain: 'handover', search: 'Asistan', mode: 'count' }),
      documents: await run(user, 'document_summary', { search: 'Asistan' }),
      unified: await run(user, 'unified_search', { search: 'Asistan' }),
      history: await run(user, 'handover_history', { employee: 'Asistan Uzak' }),
      sql: await run(user, 'advanced_query', { sql: SQL }),
    });

    // Reads every person, but their receipts, archive and history only for IT.
    const scoped = await ask(await as([['employee', 'read'], ['employee', 'view_handover', ...dept], ['employee', 'view_history', ...dept],
      ['handover', 'read'], ['handover_document', 'read']]));
    assert.equal(scoped.handovers.includes('Asistan Uzak'), false, 'handover list');
    assert.equal(scoped.handovers.includes('Asistan Yakin'), true, 'own department stays visible');
    assert.equal(JSON.parse(scoped.count).meta.totalMatched, 1, 'the count is scoped too');
    assert.equal(scoped.documents.includes('Asistan Uzak'), false, 'document summary');
    assert.equal(scoped.documents.includes('Asistan Yakin'), true);
    assert.equal(JSON.parse(scoped.documents).meta.totalMatched, 1, 'document total');
    const sections = JSON.parse(scoped.unified).rows;
    const from = sections.findIndex((r) => r.id === 'sec-doc');
    assert.equal(JSON.stringify(sections.slice(from)).includes('Asistan Uzak'), false, 'unified search');
    assert.equal(scoped.history, 'refused 403', 'history');
    assert.equal(JSON.parse(scoped.sql).error, true, 'free SQL cannot be narrowed, so it is refused');

    // "manage" must not widen a read grant that is limited to a department.
    const manager = await as([['employee', 'read', ...dept], ['employee', 'manage']]);
    assert.equal(await run(manager, 'find_employees', { search: 'Asistan' }), 'refused 403');
    assert.equal(JSON.parse(await run(manager, 'advanced_query', { sql: 'SELECT full_name FROM ai.employees' })).error, true);

    const open = await ask({ uid: owner.id, role: 'Helpdesk' });
    for (const key of ['handovers', 'documents', 'unified', 'sql']) assert.equal(open[key].includes('Asistan Uzak'), true, `unscoped staff keep ${key}`);
    assert.equal(open.history.startsWith('refused'), false);
  });

  await t.test('SC4: an Admin cannot re-enable an account the rule protects', async () => {
    const admin = await login('Admin');
    const enable = async (who, target) => (await call(who, 'PUT', `/api/auth/users/${target.id}/status`, { status: 'Active' })).status;
    for (const role of ['Admin', 'Owner']) {
      const target = await login(role);
      assert.equal((await call(owner, 'PUT', `/api/auth/users/${target.id}/status`, { status: 'Disabled' })).status, 200, 'setup: disabled by an Owner');
      assert.equal(await enable(admin, target), 403, role);
      assert.equal(await enable(owner, target), 200, role);
    }
    const helpdesk = await login('Helpdesk');
    await call(admin, 'PUT', `/api/auth/users/${helpdesk.id}/status`, { status: 'Disabled' });
    assert.equal(await enable(admin, helpdesk), 200);
  });

  await t.test('SC4: handing over ownership takes the Owner group away', async () => {
    const { authenticator } = require('otplib');
    const secret = authenticator.generateSecret();
    const from = await login('Owner', { groupId: OWNER_GROUP });
    const to = await login('Admin');
    await query('UPDATE users SET mfa_secret=$2 WHERE id=$1', [from.id, secret]);
    await query('UPDATE users SET mfa_enabled=true WHERE id=$1', [to.id]);
    const moved = await call(from, 'POST', '/api/auth/owner/transfer', { targetUserId: to.id, code: authenticator.generate(secret) });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const { rows: [row] } = await query('SELECT role, permission_group_id AS g FROM users WHERE id=$1', [from.id]);
    assert.deepEqual(row, { role: 'Admin', g: null });
  });

  await t.test('migration 134 revokes old keys that would outgrow their creator\'s group', async () => {
    const sql = require('node:fs').readFileSync(require.resolve('../../src/providers/postgres/migrations/134_key_owner.sql'), 'utf8');
    const custom = await group([['asset', 'read'], ['integration', 'manage'], ['integration', 'read']]);
    const HELPDESK_GROUP = SYSTEM_GROUPS.HELPDESK;
    const VIEWER_GROUP = SYSTEM_GROUPS.VIEWER;
    let i = 0;
    const old = async (groupId, role, createdBy) => {
      i += 1;
      const prefix = `itacm_rev${String(i).padStart(5, '0')}`;
      const by = createdBy || (await login('Admin', { groupId })).email;
      const { rows: [k] } = await query(
        "INSERT INTO api_keys (name,key_prefix,key_hash,role,created_by) VALUES ('old',$1,'x',$2,$3) RETURNING id", [prefix, role, by]);
      return { id: k.id, prefix };
    };
    const restricted = await old(custom, 'Helpdesk');
    const nested = await old(null, 'Viewer', `apikey:${restricted.prefix}`);
    const weaker = await old(VIEWER_GROUP, 'Helpdesk');
    const manual = await old(custom, 'Viewer');
    await query("UPDATE api_keys SET revoked_at='2020-01-01' WHERE id=$1", [manual.id]);
    const plain = await old(null, 'Helpdesk');
    const builtIn = await old(HELPDESK_GROUP, 'Helpdesk');
    const adminGroup = await old(ADMIN_GROUP, 'Helpdesk');
    await query(sql);

    // A key made after the upgrade by somebody in a custom group.
    const later = await login('Admin', { groupId: await group([['integration', 'manage'], ['integration', 'read']]) });
    const { rows: [fresh] } = await query(
      `INSERT INTO api_keys (name,key_prefix,key_hash,role,created_by,created_by_id)
       VALUES ('new','itacm_new00001','x','Viewer',$1,$2) RETURNING id`, [later.email, later.id]);
    await query(sql);

    const listed = (await call(owner, 'GET', '/api/integrations/api-keys')).body.data;
    const state = ({ id }) => { const k = listed.find((r) => r.id === id); return [!!k.revokedAt, k.revokedReason]; };
    assert.deepEqual({
      restricted: state(restricted), nested: state(nested), weaker: state(weaker), manual: state(manual),
      plain: state(plain), builtIn: state(builtIn), adminGroup: state(adminGroup), fresh: state(fresh),
    }, {
      restricted: [true, 'creator_restricted'], nested: [true, 'creator_restricted'], weaker: [true, 'creator_restricted'], manual: [true, null],
      plain: [false, null], builtIn: [false, null], adminGroup: [false, null], fresh: [false, null],
    });
    assert.equal(new Date(listed.find((r) => r.id === manual.id).revokedAt).getUTCFullYear(), 2020, 'an earlier revocation keeps its date');
  });
});
