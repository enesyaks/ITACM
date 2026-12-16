const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('./helpers/db');

test('organization assignments', db.skipReason ? { skip: db.skipReason } : {}, async (t) => {
  await db.setup();
  t.after(() => db.teardown());
  const { query } = require('../../src/providers/postgres/pool');
  const org = require('../../src/providers/postgres/orgService');
  const emp = require('../../src/providers/postgres/employeeService');
  const settings = require('../../src/providers/postgres/settingsService');
  const person = async (id) => (await org.getOrgTree()).people.find((p) => p.id === id);

  await t.test('empty catalog stays empty, including after settings edits and removal of last unit', async () => {
    assert.deepEqual((await settings.getSettings()).departments, []);
    await query(`UPDATE app_settings SET departments='["Ghost"]'`);
    await settings.saveSettings({ companyName: 'Acme', language: 'tr' });
    assert.deepEqual((await settings.getSettings()).departments, []);
    await org.addDepartment('  New   Unit  ');
    await assert.rejects(org.addDepartment('new unit'), /already exists/);
    assert.deepEqual(await org.removeDepartment('New Unit'), []);
    assert.deepEqual((await settings.getSettings()).departments, []);
  });

  const boss = await emp.ensureEmployeeForEmail({ fullName: 'Manager', email: 'boss@test.local' });
  const staff = await db.makeEmployee({ department: 'Design' });
  const inactive = await db.makeEmployee({ status: 'Inactive' });
  assert.equal(boss.department, null);
  assert.equal((await person(staff.id)).departmentId, null);
  assert.equal((await org.getOrgTree()).reporting.length, 0);
  await assert.rejects(org.addDepartment('Design', inactive.id), /active employee/);
  await org.addDepartment('Design', boss.id);
  const dept = (await org.getOrgTree()).departments[0];
  await t.test('matching an imported name activates inherited management without persisting an override', async () => {
    assert.equal(dept.memberCount, 1);
    assert.equal((await person(staff.id)).managerSource, 'department');
    assert.equal((await emp.getEmployee(staff.id)).managerEmployeeId, null);
    await org.setDepartmentManager(dept.id, null);
    assert.equal((await person(staff.id)).manager, null);
    await org.setDepartmentManager(dept.id, boss.id);
    await assert.rejects(org.removeDepartment('Design'));
  });
  await t.test('overrides, team and department agree with approvals, and transfers clear the team', async () => {
    const team = await org.createTeam({ name: 'UX', departmentId: dept.id });
    const lead = await db.makeEmployee();
    const direct = await db.makeEmployee();
    await org.assignEmployeeToTeam(staff.id, team.id);
    await org.updateTeam(team.id, { leadEmployeeId: lead.id });
    await assert.rejects(emp.updateEmployee(staff.id, { managerEmployeeId: inactive.id }), /active employee/);
    await emp.updateEmployee(staff.id, { managerEmployeeId: direct.id });
    assert.equal((await person(staff.id)).managerSource, 'direct');
    assert.equal((await org.resolveApprover(staff.id)).id, direct.id);
    await emp.updateEmployee(staff.id, { managerEmployeeId: null });
    assert.equal((await person(staff.id)).managerSource, 'team');
    assert.equal((await org.resolveApprover(staff.id)).id, lead.id);
    await query("UPDATE employees SET status='Inactive' WHERE id=$1", [lead.id]);
    assert.equal((await person(staff.id)).managerSource, 'department');
    assert.equal((await org.resolveApprover(staff.id)).id, boss.id);
    await emp.updateEmployee(staff.id, { department: null });
    assert.equal((await emp.getEmployee(staff.id)).teamId, null);
    assert.equal((await person(staff.id)).manager, null);
  });
  await t.test('inherited self links and mixed cycles do not create recursive charts', async () => {
    await emp.updateEmployee(boss.id, { department: 'Design' });
    assert.equal((await person(boss.id)).manager, null);
    await emp.updateEmployee(staff.id, { department: 'Design' });
    await emp.updateEmployee(boss.id, { managerEmployeeId: staff.id });
    const tree = await org.getOrgTree();
    assert.equal(tree.people.find((p) => p.id === staff.id).managerSource, 'cycle');
    assert.doesNotThrow(() => JSON.stringify(tree));
  });
});
