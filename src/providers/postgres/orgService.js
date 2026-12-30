/**
 * Organization structure service.
 *
 * Departments are the single source of truth for the company department list:
 * settingsService.getSettings().departments reads names FROM this table, so
 * adding a department here (or via the Product Catalog UI, which now routes to
 * addDepartment) shows up everywhere — employee form, filters and the org chart.
 *
 * Teams belong to a department and have a lead; employees carry a team_id and an
 * optional manager_employee_id override. resolveApprover() walks that hierarchy
 * and is consumed by approvalService (which is otherwise passive).
 */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

/* ============================ Departments ============================ */

/** Plain sorted name list — the shape settingsService + the UI dropdowns expect. */
async function listDepartmentNames() {
  const { rows } = await query('SELECT name FROM departments ORDER BY name');
  return rows.map((r) => r.name);
}

async function requireActiveEmployee(id, run = query) {
  if (!isUuid(id)) throw HttpError.badRequest('Invalid employee id');
  const result = await run("SELECT 1 FROM employees WHERE id = $1 AND status = 'Active'", [id]);
  if (!result.rowCount) throw HttpError.badRequest('Choose an active employee');
}

async function addDepartment(name, managerEmployeeId = null) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (!clean || clean.length > 60) throw HttpError.badRequest('Department name is required (max 60 chars)', { code: 'name_required', max: 60 });
  await withTransaction(async (client) => {
    // Serialize name checks, including names that differ only in case.
    await client.query('LOCK TABLE departments IN SHARE ROW EXCLUSIVE MODE');
    const run = client.query.bind(client);
    if (managerEmployeeId) await requireActiveEmployee(managerEmployeeId, run);
    const { rows } = await run('SELECT name FROM departments');
    const key = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase().normalize('NFD').replace(/\u0307/g, '');
    if (rows.some((row) => key(row.name) === key(clean))) {
      throw HttpError.badRequest(`Department "${clean}" already exists`, { code: 'name_exists', value: clean });
    }
    await run('INSERT INTO departments (name, manager_employee_id) VALUES ($1,$2)', [clean, managerEmployeeId || null]);
  });
  return listDepartmentNames();
}

async function removeDepartment(name, options = {}) {
  await withTransaction((client) => removeDepartmentTx(client.query.bind(client), name, options));
  return listDepartmentNames();
}

async function removeDepartmentTx(run, name, { reassignTo } = {}) {
  const clean = String(name || '').trim();
  await run('LOCK TABLE departments IN SHARE ROW EXCLUSIVE MODE');
  const { rows } = await run('SELECT id FROM departments WHERE name = $1 FOR UPDATE', [clean]);
  if (!rows[0]) throw HttpError.notFound(`Department "${clean}" not found`, { code: 'name_missing', value: clean });
  const deptId = rows[0].id;

  // Resolve the reassignment target once — both teams and employees move here.
  const target = String(reassignTo || '').trim();
  let destId = null;
  if (target) {
    if (target === clean) throw HttpError.badRequest('Pick a different department to move employees to', { code: 'department_same' });
    const dest = await run('SELECT id FROM departments WHERE name = $1', [target]);
    if (!dest.rows[0]) throw HttpError.badRequest(`Target department "${target}" not found`, { code: 'name_missing', value: target });
    destId = dest.rows[0].id;
  }

  // Teams belong to a department (FK ON DELETE CASCADE). When a target is given,
  // move them across so team membership survives; otherwise keep the old guard.
  const teamCount = await run('SELECT COUNT(*)::int AS n FROM teams WHERE department_id = $1', [deptId]);
  if (teamCount.rows[0].n > 0) {
    if (!destId) throw HttpError.badRequest('Remove or move the teams in this department first', { code: 'department_has_teams' });
    const teamRows = await run('SELECT id, name FROM teams WHERE department_id = $1', [deptId]);
    for (const tm of teamRows.rows) {
      // Rename any team that would clash with one already in the target
      // (unique on department_id, name) so nothing is lost to the constraint.
      const clash = await run(
        'SELECT 1 FROM teams WHERE department_id = $1 AND lower(name) = lower($2)', [destId, tm.name]
      );
      const newName = clash.rows[0] ? `${tm.name} (${clean})`.slice(0, 60) : tm.name;
      await run('UPDATE teams SET department_id = $1, name = $2 WHERE id = $3', [destId, newName, tm.id]);
    }
  }

  const empCount = await run('SELECT COUNT(*)::int AS n FROM employees WHERE department = $1', [clean]);
  if (empCount.rows[0].n > 0) {
    if (!destId) {
      throw HttpError.badRequest(`${empCount.rows[0].n} employee(s) are still in "${clean}" — reassign them first`, { code: 'department_in_use', value: clean, count: empCount.rows[0].n });
    }
    await run('UPDATE employees SET department = $2 WHERE department = $1', [clean, target]);
  }

  if (destId) await movePurchases(run, clean, target, deptId);
  else if ((await run(`SELECT 1 FROM purchase_budgets WHERE department = $1 UNION ALL
      SELECT 1 FROM purchase_budget_policy WHERE department=$1 UNION ALL
      SELECT 1 FROM purchase_drafts WHERE (department = $1 OR budget_department=$1) AND received_at IS NULL AND cancelled_at IS NULL LIMIT 1`, [clean])).rowCount) {
    throw HttpError.badRequest(`"${clean}" has a budget or an open purchase. Choose a department to move them to.`, { code: 'department_has_purchases', value: clean });
  }
  await run('DELETE FROM departments WHERE id = $1', [deptId]);
}

/**
 * Budgets and purchases keep the department as text, so they move by name. Two
 * budgets for the same year and currency are added together, as their purchases
 * are; the audit log keeps the amounts that were merged. Extra-approver rules move
 * beside the ones already there, so an amount never needs fewer approvals than
 * before. Budget sharing ends with the old department (FK cascade): carried over,
 * it would open the whole merged budget. The log names who had it.
 */
async function movePurchases(run, from, to, fromId) {
  const { rows: budgets } = await run(
    'DELETE FROM purchase_budgets WHERE department = $1 RETURNING fiscal_year, currency, amount', [from]);
  for (const b of budgets) {
    await run(
      `INSERT INTO purchase_budgets(department, fiscal_year, currency, amount) VALUES ($1,$2,$3,$4)
       ON CONFLICT (department, fiscal_year, currency) DO UPDATE SET amount = purchase_budgets.amount + EXCLUDED.amount`,
      [to, b.fiscal_year, b.currency, b.amount]);
  }
  await run('UPDATE purchase_budget_policy SET department=$2 WHERE department=$1',[from,to]);
  await run('UPDATE purchase_drafts SET budget_department=$2 WHERE budget_department=$1',[from,to]);
  const { rowCount: purchases } = await run('UPDATE purchase_drafts SET department = $2 WHERE department = $1', [from, to]);
  const { rows: [{ rules }] } = await run(
    "SELECT count(*)::int AS rules FROM center_policy, jsonb_array_elements(rules) x WHERE id = 1 AND x->>'department' = $1", [from]);
  if (rules) {
    await run(`UPDATE center_policy SET rules = (SELECT jsonb_agg(CASE WHEN x->>'department' = $1
        THEN x || jsonb_build_object('department', $2::text) ELSE x END ORDER BY n)
      FROM jsonb_array_elements(rules) WITH ORDINALITY AS e(x, n)) WHERE id = 1`, [from, to]);
  }
  const shares = (await run('SELECT user_id FROM renewal_access WHERE department_id = $1', [fromId])).rows.map((r) => r.user_id);
  if (budgets.length || purchases || rules || shares.length) {
    await run("INSERT INTO system_audit_log(action, summary, meta) VALUES ('budget.merge', $1, $2)",
      [`${from} → ${to}`, JSON.stringify({ from, to, budgets, purchases, rules, shares })]);
  }
}

async function moveDepartment(id, parent) {
  if (!isUuid(id) || (parent !== null && !isUuid(parent))) throw HttpError.badRequest('Invalid department');
  return withTransaction(async client => {
    await client.query('LOCK TABLE departments IN SHARE ROW EXCLUSIVE MODE');
    const { rows } = await client.query('SELECT id,parent_id FROM departments');
    const parents = new Map(rows.map(d => [d.id,d.parent_id]));
    const key = id.toLowerCase();
    const seen = new Set([key]);
    if (!parents.has(key)) throw HttpError.notFound('Department not found');
    for (let next = parent?.toLowerCase(); next; next = parents.get(next)) {
      if (!parents.has(next)) throw HttpError.notFound('Department not found');
      if (seen.has(next)) throw HttpError.conflict('Department cycle', {code:'department_cycle'});
      seen.add(next);
    }
    await client.query('UPDATE departments SET parent_id=$2 WHERE id=$1',[id,parent]);
    return {id,parentId:parent};
  });
}

async function setDepartmentManager(departmentId, employeeId) {
  if (!isUuid(departmentId)) throw HttpError.notFound('Department not found');
  if (employeeId != null) await requireActiveEmployee(employeeId);
  const { rowCount } = await query(
    'UPDATE departments SET manager_employee_id = $2 WHERE id = $1',
    [departmentId, employeeId || null]
  );
  if (!rowCount) throw HttpError.notFound('Department not found');
  return getDepartment(departmentId);
}

async function getDepartment(id) {
  const { rows } = await query(
    `SELECT d.*, m.full_name AS manager_name
     FROM departments d LEFT JOIN employees m ON m.id = d.manager_employee_id
     WHERE d.id = $1`, [id]
  );
  return mapRow(rows[0]);
}

/* ============================== Teams =============================== */

async function createTeam({ name, departmentId }) {
  const clean = String(name || '').trim();
  if (!clean || clean.length > 60) throw HttpError.badRequest('Team name is required (max 60 chars)', { code: 'name_required', max: 60 });
  if (!isUuid(departmentId)) throw HttpError.badRequest('A valid department is required');
  const dept = await query('SELECT 1 FROM departments WHERE id = $1', [departmentId]);
  if (!dept.rows.length) throw HttpError.notFound('Department not found');
  const dup = await query(
    'SELECT 1 FROM teams WHERE department_id = $1 AND lower(name) = lower($2)', [departmentId, clean]
  );
  if (dup.rows.length) throw HttpError.badRequest(`Team "${clean}" already exists in this department`, { code: 'name_exists', value: clean });
  const { rows } = await query(
    'INSERT INTO teams (name, department_id) VALUES ($1, $2) RETURNING *', [clean, departmentId]
  );
  return mapRow(rows[0]);
}

async function updateTeam(id, { name, leadEmployeeId }) {
  if (!isUuid(id)) throw HttpError.notFound('Team not found');
  const sets = [];
  const params = [id];
  if (name !== undefined) {
    const clean = String(name || '').trim();
    if (!clean || clean.length > 60) throw HttpError.badRequest('Team name is required (max 60 chars)', { code: 'name_required', max: 60 });
    params.push(clean);
    sets.push(`name = $${params.length}`);
  }
  if (leadEmployeeId !== undefined) {
    if (leadEmployeeId != null) await requireActiveEmployee(leadEmployeeId);
    params.push(leadEmployeeId || null);
    sets.push(`lead_employee_id = $${params.length}`);
  }
  if (!sets.length) return getTeam(id);
  const { rowCount } = await query(`UPDATE teams SET ${sets.join(', ')} WHERE id = $1`, params);
  if (!rowCount) throw HttpError.notFound('Team not found');
  return getTeam(id);
}

async function getTeam(id) {
  const { rows } = await query(
    `SELECT t.*, l.full_name AS lead_name
     FROM teams t LEFT JOIN employees l ON l.id = t.lead_employee_id
     WHERE t.id = $1`, [id]
  );
  return mapRow(rows[0]);
}

/** Delete a team; its members fall back to team-less (department direct members). */
async function deleteTeam(id) {
  if (!isUuid(id)) throw HttpError.notFound('Team not found');
  const { rowCount } = await query('DELETE FROM teams WHERE id = $1', [id]);
  if (!rowCount) throw HttpError.notFound('Team not found');
  return { success: true };
}

/* ===================== Employee ↔ team membership ==================== */

/** Move an employee into a team (and adopt that team's department), or clear it. */
async function assignEmployeeToTeam(employeeId, teamId) {
  if (!isUuid(employeeId)) throw HttpError.notFound('Employee not found');
  let departmentName;
  if (teamId != null) {
    if (!isUuid(teamId)) throw HttpError.badRequest('Invalid team id');
    const { rows } = await query(
      `SELECT d.name FROM teams t JOIN departments d ON d.id = t.department_id WHERE t.id = $1`,
      [teamId]
    );
    if (!rows[0]) throw HttpError.notFound('Team not found');
    departmentName = rows[0].name;
  }
  const { rowCount } = await query(
    `UPDATE employees
       SET team_id = $2,
           department = COALESCE($3, department)
     WHERE id = $1`,
    [employeeId, teamId || null, departmentName || null]
  );
  if (!rowCount) throw HttpError.notFound('Employee not found');
  return { success: true };
}

/* =============================== Tree =============================== */

/** Full department → team → member tree, plus an "unassigned" bucket. */
async function getOrgTree(run = query, includeActing = false) {
  const [deptRes, teamRes, empRes] = await Promise.all([
    run(`SELECT d.id, d.name, d.parent_id, d.manager_employee_id, m.full_name AS manager_name
           FROM departments d LEFT JOIN employees m ON m.id = d.manager_employee_id
           ORDER BY d.name`),
    run(`SELECT t.id, t.name, t.department_id, t.lead_employee_id, l.full_name AS lead_name
           FROM teams t LEFT JOIN employees l ON l.id = t.lead_employee_id
           ORDER BY t.name`),
    run(`SELECT id, full_name, title, department, team_id, manager_employee_id, status
           FROM employees WHERE status = 'Active' ORDER BY full_name`),
  ]);

  const active = new Map(empRes.rows.map((r) => [r.id, r]));
  const person = (r) => ({ id: r.id, fullName: r.full_name, title: r.title, department: r.department });
  const teamsById = new Map();
  const teams = teamRes.rows.map((t) => {
    const node = {
      id: t.id, name: t.name, departmentId: t.department_id,
      lead: active.has(t.lead_employee_id) ? { id: t.lead_employee_id, fullName: t.lead_name } : null,
      members: [],
    };
    teamsById.set(t.id, node);
    return node;
  });

  const deptByName = new Map();
  const departments = deptRes.rows.map((d) => {
    const node = {
      id: d.id, name: d.name, parentId: d.parent_id,
      manager: active.has(d.manager_employee_id) ? { id: d.manager_employee_id, fullName: d.manager_name } : null,
      teams: teams.filter((t) => t.departmentId === d.id),
      directMembers: [],
      memberCount: 0,
    };
    deptByName.set(d.name, node);
    return node;
  });

  const unassigned = [];
  for (const r of empRes.rows) {
    if (r.team_id && teamsById.has(r.team_id)) {
      teamsById.get(r.team_id).members.push(person(r));
    } else if (r.department && deptByName.has(r.department)) {
      deptByName.get(r.department).directMembers.push(person(r));
    } else {
      unassigned.push(person(r));
    }
  }
  for (const d of departments) {
    d.memberCount = d.directMembers.length + d.teams.reduce((n, t) => n + t.members.length, 0);
  }

  const deptById = new Map(departments.map((d) => [d.id, d]));
  const people = empRes.rows.map((r) => {
    const team = teamsById.get(r.team_id);
    const dept = team ? deptById.get(team.departmentId) : deptByName.get(r.department);
    const candidates = [
      ['direct', r.manager_employee_id],
      ['team', team?.lead?.id],
      ['department', dept?.manager?.id],
    ];
    const match = candidates.find(([, id]) => id !== r.id && active.has(id));
    return {
      ...person(r), departmentId: dept?.id || null, department: dept?.name || r.department,
      teamId: team?.id || null, team: team?.name || null, managerSource: match?.[0] || null,
      manager: match ? { id: match[1], fullName: active.get(match[1]).full_name } : null,
    };
  });
  const reporting = buildReportingTree(people, deptRes.rows, teamRes.rows);
  const tree = { departments, unassigned, people, reporting };
  if (includeActing) {
    const assignments = await run(`SELECT id,acting_review_at,org_plan FROM hr_requests
      WHERE acting_review_at IS NOT NULL AND transferred_at IS NOT NULL ORDER BY acting_review_at`);
    const current = new Map(people.map(p=>['person:'+p.id,p.manager]));
    for (const d of departments) current.set('department:'+d.id,d.manager);
    for (const team of teams) current.set('team:'+team.id,team.lead);
    tree.acting = assignments.rows.map(r=>({
      id:r.id,reviewAt:r.acting_review_at,
      rows:r.org_plan.rows.filter(row=>current.get(row.key)?.id===row.to)
        .map(row=>({name:row.name,manager:current.get(row.key).fullName})),
    }));
  }
  return tree;
}

// Do not turn isolated employees into a very wide row of unrelated roots.
// In a legacy cycle, drop the weakest inherited link before a direct assignment.
function buildReportingTree(people, deptRows, teamRows) {
  const deptManagerIds = new Set(deptRows.map((d) => d.manager_employee_id));
  const leadIds = new Set(teamRows.map((t) => t.lead_employee_id));
  const byId = new Map(people.map((p) => [p.id, p]));
  const done = new Set();
  const weight = { department: 1, team: 2, direct: 3 };
  for (const person of people) {
    const path = new Map();
    let node = person;
    while (node && !done.has(node.id)) {
      if (path.has(node.id)) {
        const cycle = [...path.values()].slice(path.get(node.id).index);
        const cut = cycle.reduce((a, b) => weight[a.person.managerSource] <= weight[b.person.managerSource] ? a : b).person;
        cut.manager = null;
        cut.managerSource = 'cycle';
        break;
      }
      path.set(node.id, { person: node, index: path.size });
      node = byId.get(node.manager?.id);
    }
    for (const id of path.keys()) done.add(id);
  }
  const nodes = new Map(people.map((p) => [p.id, {
    id: p.id, fullName: p.fullName, title: p.title, department: p.department,
    isDeptManager: deptManagerIds.has(p.id), isTeamLead: leadIds.has(p.id), children: [],
  }]));
  for (const p of people) {
    if (p.manager) nodes.get(p.manager.id).children.push(nodes.get(p.id));
  }
  const roots = people.filter((p) => !p.manager && nodes.get(p.id).children.length).map((p) => nodes.get(p.id));

  // Biggest org branch first keeps the widest sub-tree on the left of the chart.
  const sortRec = (list) => {
    list.sort((a, b) => b.children.length - a.children.length
      || String(a.fullName).localeCompare(String(b.fullName)));
    list.forEach((n) => sortRec(n.children));
  };
  sortRec(roots);

  const countRec = (n) => {
    n.reportCount = n.children.reduce((sum, c) => sum + 1 + countRec(c), 0);
    return n.reportCount;
  };
  roots.forEach(countRec);
  return roots;
}

/* ===================== Approver resolution ==================== */

/**
 * Resolve the approver for an employee at a given level.
 *   level 'manager'    → direct-manager override, else team lead
 *   level 'department' → the employee's department manager
 * Never returns the requester themselves (self-approval guard) — returns null so
 * the caller can fall back (e.g. to an Owner).
 */
async function resolveApprover(employeeId, level = 'manager', run = query) {
  if (!isUuid(employeeId)) return null;
  const { rows } = await run(
    `SELECT e.id, e.manager_employee_id, e.team_id, e.department,
            t.lead_employee_id, t.department_id
     FROM employees e LEFT JOIN teams t ON t.id = e.team_id
     WHERE e.id = $1`, [employeeId]
  );
  const emp = rows[0];
  if (!emp) return null;

  const nameOf = async (id) => {
    if (!id || id === employeeId) return null;
    const r = await run("SELECT id, full_name FROM employees WHERE id = $1 AND status = 'Active'", [id]);
    return r.rows[0] ? { id: r.rows[0].id, fullName: r.rows[0].full_name } : null;
  };

  const departmentApprover = async () => {
    let deptId = emp.department_id;
    if (!deptId && emp.department) {
      const d = await run('SELECT id FROM departments WHERE name = $1', [emp.department]);
      deptId = d.rows[0] && d.rows[0].id;
    }
    if (!deptId) return null;
    const d = await run('SELECT manager_employee_id FROM departments WHERE id = $1', [deptId]);
    return nameOf(d.rows[0] && d.rows[0].manager_employee_id);
  };

  if (level === 'department') return departmentApprover();

  // Skip-level: the manager's manager (walk two hops up the reporting line).
  if (level === 'manager2') {
    const m1 = await resolveApprover(employeeId, 'manager', run);
    const m2 = m1 ? await resolveApprover(m1.id, 'manager') : null;
    return m2?.id === employeeId ? null : m2;
  }

  // level === 'manager'
  const direct = await nameOf(emp.manager_employee_id);
  if (direct) return direct;
  const lead = await nameOf(emp.lead_employee_id);
  if (lead) return lead;
  // Requester is the lead (or no lead) → escalate to the department manager.
  return departmentApprover();
}

// Closing an acting assignment retains the current chart and the original audit snapshot.
async function confirmHandover(id,actorId) {
  if (!isUuid(id)) throw HttpError.badRequest('Invalid handover');
  return withTransaction(async tx=>{
    const {rows:[request]}=await tx.query(`UPDATE hr_requests SET acting_review_at=NULL
      WHERE id=$1 AND transferred_at IS NOT NULL AND acting_review_at IS NOT NULL RETURNING id,org_plan`,[id]);
    if (!request) throw HttpError.conflict('Assignment already reviewed');
    await require('./orgHandover').audit(tx,request,actorId,'employee.handover.confirmed',request.org_plan);
    return {id};
  });
}

module.exports = {
  confirmHandover,
  requireActiveEmployee,
  listDepartmentNames,
  addDepartment,
  removeDepartment,
  moveDepartment, setDepartmentManager,
  getDepartment,
  createTeam,
  updateTeam,
  getTeam,
  deleteTeam,
  assignEmployeeToTeam,
  getOrgTree,
  resolveApprover,
};
