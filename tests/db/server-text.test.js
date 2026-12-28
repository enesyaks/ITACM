/** Card 020: refusals keep their status and English `error`, and say which one they are. G59: an empty server. */
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('refusals carry a code', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  await query('UPDATE app_settings SET ticketing_enabled=true WHERE id=1');
  const app = await require('./helpers/http').startApp();
  t.after(() => app.close());
  const owner = await app.login('Owner');
  const check = async (method, path, body, status, error, details, who = owner) => {
    const res = await app.call(who, method, path, body);
    assert.equal(res.status, status, path + ' ' + JSON.stringify(res.body));
    if (error instanceof RegExp) assert.match(res.body.error, error); else assert.equal(res.body.error, error);
    for (const [k, v] of Object.entries(details)) assert.deepEqual(res.body.details?.[k], v, path + ' ' + k);
  };

  await t.test('G1: sign-in', () => check('POST', '/api/auth/login', { email: owner.email, password: 'wrong-one' }, 401,
    'Invalid email or password', { code: 'login_invalid' }, null));

  await t.test('G17/G46/G74: records', async () => {
    const emp = { email: 'var@test.local' };
    await db.makeEmployee(emp);
    await check('POST', '/api/employees', { fullName: 'A', email: emp.email }, 409,
      `An employee with email ${emp.email} already exists`, { code: 'employee_exists', value: emp.email });
    const model = { category: 'Laptop', brand: 'Dell', model: 'X1' };
    await app.call(owner, 'POST', '/api/catalog', model);
    await check('POST', '/api/catalog', model, 409, 'Dell X1 already exists in Laptop', { code: 'name_exists', value: 'Dell X1' });
    await check('POST', '/api/problems', { title: ' ' }, 400, 'A title is required', { code: 'title_required' });
    await check('POST', '/api/changes', { title: ' ' }, 400, 'A title is required', { code: 'title_required' });
  });

  await t.test('G43: company settings', () => check('PUT', '/api/settings', { companyName: '' }, 400,
    'companyName is required (max 80 chars)', { code: 'company_name_required' }));

  await t.test('G57: a file that is not a PDF', async () => {
    const files = [{ filename: 'bozuk.pdf', base64: Buffer.from('not a pdf').toString('base64') }];
    await check('POST', '/api/import/zimmet/analyze', { files }, 400, /^Unsupported or potentially unsafe file/, { code: 'file_type', value: 'bozuk.pdf' });
  });

  await t.test('G71: import rows', async () => {
    const svc = require('../../src/providers/postgres/importService');
    const row = { serialNumber: 'S1', brand: 'Dell', model: 'X1', category: 'Laptop' };
    const { errors } = await svc.importInventory([row, row, { ...row, serialNumber: 'S2', location: 'Mars' }], { dryRun: true });
    assert.equal(errors[0].error, 'duplicate serialNumber "S1" in the file');
    assert.deepEqual([errors[0].row, errors[0].code, errors[0].field, errors[0].value], [3, 'file_duplicate', 'serialNumber', 'S1']);
    assert.match(errors[1].error, /^unknown location "Mars"/);
    assert.deepEqual([errors[1].code, errors[1].value], ['location_unknown', 'Mars']);
  });

  const smtp = { host: '', port: 587, user: '', pass: '', from: '', secure: false, authMethod: 'password' };
  const put = (path, body) => app.call(owner, 'PUT', '/api/integrations/' + path, body);
  const needsServer = (res, error) => {
    assert.deepEqual([res.status, res.body.details?.code], [400, 'server_required'], JSON.stringify(res.body));
    assert.equal(res.body.error, error);
  };

  await t.test('G59: SMTP without a server', async () => {
    const shown = async () => (await app.call(owner, 'GET', '/api/integrations/notifications')).body.data.notify;
    // The screen sends its notification choices in the same request.
    needsServer(await put('notifications', { smtp, notify: { ...(await shown()), hrTo: [], receiptInvite: false, receiptResults: false } }), 'SMTP host is required');
    needsServer(await put('notifications', { smtp }), 'SMTP host is required');
    needsServer(await put('notifications', { smtp: { ...smtp, from: 'it@test.local' }, notify: { ticketUpdates: true } }), 'SMTP host is required');
    assert.equal((await put('notifications', { smtp, notify: { ...(await shown()), ticketUpdates: true } })).status, 200, 'choices are saved without a server');
    assert.equal((await shown()).ticketUpdates, true);
    await query(`UPDATE app_settings SET smtp_json='{"host":"mail.example.com","port":587}'::jsonb WHERE id=1`);
    assert.equal((await put('notifications', { smtp, notify: await shown() })).status, 200, 'emptying it turns mail off');
    assert.equal((await query("SELECT smtp_json->>'host' AS h FROM app_settings WHERE id=1")).rows[0].h, '');
  });

  await t.test('G59: mailbox and directory without a server', async () => {
    const imap = { enabled: false, host: '', user: '', pass: '', folder: 'INBOX', authMethod: 'password' };
    needsServer(await put('inbound-mail', imap), 'IMAP host is required');
    needsServer(await put('inbound-mail', { ...imap, enabled: true }), 'IMAP host is required to enable email-to-ticket');
    await query(`UPDATE app_settings SET imap_json='{"enabled":true,"host":"mail.example.com"}'::jsonb WHERE id=1`);
    assert.equal((await put('inbound-mail', imap)).status, 200);
    const ldap = { enabled: false, url: '', bindDn: '', baseDn: '', bindPassword: '' };
    needsServer(await put('ldap', ldap), 'A directory URL is required (ldap:// or ldaps://)');
    await query(`UPDATE app_settings SET ldap_json='{"enabled":true,"url":"ldap://dc.example.com"}'::jsonb WHERE id=1`);
    assert.equal((await put('ldap', ldap)).status, 200);
  });
});
