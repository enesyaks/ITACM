'use strict';

/**
 * Service-request templates. Each template carries an ordered approval chain of
 * org levels (resolved at request time via orgService.resolveApprover). Employees
 * pick a template in the portal; the request then routes through those approvers
 * before the service desk fulfils it.
 */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

// Approval levels that resolveApprover understands.
const LEVELS = new Set(['manager', 'manager2', 'department']);

// A level is an org-level string ('manager') OR a fixed-person token 'emp:<uuid>'
// (used to route a step to a specific approver, e.g. the finance sign-off).
// Role-team approval steps: role:it (the IT/Helpdesk team) or role:<RoleName>.
const ROLE_TOKENS = new Set(['role:it', 'role:Owner', 'role:Admin', 'role:Helpdesk']);
function isValidLevel(l) {
  const s = String(l);
  if (LEVELS.has(s)) return true;
  if (ROLE_TOKENS.has(s)) return true;
  if (s.startsWith('emp:')) return isUuid(s.slice(4));
  return false;
}

// An element is a level string ('manager' / 'emp:<uuid>') → single-approver step,
// or an object { levels:[...], mode:'any'|'all' } → parallel step.
function cleanLevels(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const el of input.slice(0, 6)) {
    if (el && typeof el === 'object' && Array.isArray(el.levels)) {
      const levels = el.levels.map(String).filter(isValidLevel);
      if (levels.length) out.push({ levels, mode: el.mode === 'all' ? 'all' : 'any' });
    } else if (isValidLevel(el)) {
      out.push(String(el));
    }
  }
  return out;
}

// A threshold is a non-negative number, or null (fixed approver always applies).
function cleanAmount(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function listTemplates({ enabledOnly = false } = {}) {
  const { rows } = await query(
    `SELECT id, name, description, category, approval_levels AS "approvalLevels", enabled,
            sort_order AS "sortOrder", amount_threshold AS "amountThreshold", created_at AS "createdAt"
       FROM request_templates ${enabledOnly ? 'WHERE enabled = true' : ''}
      ORDER BY sort_order, name`
  );
  return mapRows(rows).map((r) => ({ ...r, amountThreshold: r.amountThreshold == null ? null : Number(r.amountThreshold) }));
}

async function getTemplate(id, run = query) {
  if (!isUuid(id)) throw HttpError.notFound('Template not found');
  const { rows } = await run('SELECT * FROM request_templates WHERE id = $1', [id]);
  if (!rows[0]) throw HttpError.notFound('Template not found');
  const r = mapRow(rows[0]);
  return { ...r, amountThreshold: r.amountThreshold == null ? null : Number(r.amountThreshold) };
}

async function createTemplate(body, run = query) {
  const name = String((body && body.name) || '').trim().slice(0, 160);
  if (!name) throw HttpError.badRequest('A template name is required');
  const { rows } = await run(
    `INSERT INTO request_templates (name, description, category, approval_levels, enabled, sort_order, amount_threshold)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING id`,
    [name,
      body.description ? String(body.description).trim().slice(0, 2000) : null,
      body.category ? String(body.category).trim().slice(0, 120) : null,
      JSON.stringify(cleanLevels(body.approvalLevels)),
      body.enabled !== false,
      Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0,
      cleanAmount(body.amountThreshold)]
  );
  return getTemplate(rows[0].id, run);
}

async function updateTemplate(id, body, run = query) {
  await getTemplate(id, run);
  const sets = [];
  const vals = [];
  const set = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
  if (body.name !== undefined) { const n = String(body.name).trim().slice(0, 160); if (!n) throw HttpError.badRequest('A template name is required'); set('name', n); }
  if (body.description !== undefined) set('description', body.description ? String(body.description).trim().slice(0, 2000) : null);
  if (body.category !== undefined) set('category', body.category ? String(body.category).trim().slice(0, 120) : null);
  if (body.approvalLevels !== undefined) set('approval_levels', JSON.stringify(cleanLevels(body.approvalLevels)));
  if (body.enabled !== undefined) set('enabled', !!body.enabled);
  if (body.sortOrder !== undefined) set('sort_order', Number(body.sortOrder) || 0);
  if (body.amountThreshold !== undefined) set('amount_threshold', cleanAmount(body.amountThreshold));
  if (sets.length) { vals.push(id); await run(`UPDATE request_templates SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals); }
  return getTemplate(id, run);
}

async function deleteTemplate(id, run = query) {
  if (!isUuid(id)) throw HttpError.notFound('Template not found');
  await run('DELETE FROM request_templates WHERE id = $1', [id]);
  return { id, deleted: true };
}

// Only delete records explicitly removed in this editor. Another operator may
// have added a template since the dialog opened.
async function saveEditor({ items, removed, approvals } = {}) {
  if (!Array.isArray(items) || !Array.isArray(removed) || !removed.every(id=>isUuid(id))
      || typeof approvals?.enabled !== 'boolean'
      || ![approvals.reminderDays, approvals.escalateDays].every(n=>Number.isInteger(n) && n>=0 && n<=90)) {
    throw HttpError.badRequest('Invalid template configuration');
  }
  const ids = [...items.map(item=>item?.id).filter(Boolean), ...removed];
  if (new Set(ids).size !== ids.length) throw HttpError.badRequest('Duplicate template');
  const { enabled, reminderDays, escalateDays } = approvals;
  return withTransaction(async client => {
    const run = client.query.bind(client);
    await run(`UPDATE app_settings SET approvals=COALESCE(approvals,'{}'::jsonb) || $1::jsonb WHERE id=1`,
      [JSON.stringify({enabled,reminderDays,escalateDays})]);
    const saved = [];
    for (const item of items) {
      const levels=item?.approvalLevels;
      if (!Array.isArray(levels) || levels.length>6 || !levels.every(level=>
        typeof level === 'string' ? isValidLevel(level) :
          Array.isArray(level?.levels) && level.levels.length && level.levels.every(isValidLevel) && ['all','any'].includes(level.mode))) {
        throw HttpError.badRequest('Invalid approval chain');
      }
      if (item.amountThreshold != null && cleanAmount(item.amountThreshold) == null) {
        throw HttpError.badRequest('Invalid approval threshold');
      }
      saved.push(item.id ? await updateTemplate(item.id,item,run) : await createTemplate(item,run));
    }
    for(const id of removed) await deleteTemplate(id,run);
    return saved;
  });
}

module.exports = { saveEditor, listTemplates, getTemplate, createTemplate, updateTemplate, deleteTemplate, LEVELS };
