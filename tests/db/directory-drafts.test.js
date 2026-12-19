const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('directory drafts do not overwrite live AD settings', db.skipReason ? {skip:db.skipReason} : {}, async t => {
  await db.setup();
  t.after(()=>db.teardown());
  const svc = require('../../src/providers/postgres/ldapService');
  const ldap = require('../../src/utils/ldapClient');
  const before = await svc.getConfig();
  const draft = {enabled:true,url:'ldaps://directory.test',baseDn:'dc=test',bindDn:'cn=test',bindPassword:'example',syncEmployees:true};
  t.mock.method(ldap,'connect',async cfg=>{assert.equal(cfg.url,draft.url);return {};});
  t.mock.method(ldap,'close',async ()=>{});
  t.mock.method(ldap,'search',async ()=>[]);
  assert.equal((await svc.testConnection(draft)).sampleCount,0);
  await assert.rejects(svc.runSync({dryRun:true,draft,trigger:'preview'}),/no people/);
  assert.deepEqual(await svc.getConfig(),before);
  const {query} = require('../../src/providers/postgres/pool');
  const email = 'directory-person@test.local';
  t.mock.method(ldap,'search',async ()=>[{dn:'cn=person',objectGUID:'abcdef',mail:email,displayName:'Directory Person'}]);
  await svc.saveConfig({...draft,syncEmployees:false,createUsers:true,deactivateMissing:true});
  await svc.runSync();
  assert.equal((await query('SELECT id FROM employees WHERE email=$1',[email])).rowCount,0);
  assert.equal((await svc.getConfig()).deactivateMissing,false);
  await svc.saveConfig(draft);
  await assert.rejects(svc.testConnection({...draft,url:'ldaps://another.test',bindPassword:''}),/Re-enter/);
});
