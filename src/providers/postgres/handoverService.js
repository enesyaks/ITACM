/**
 * Handover service (postgres) — the atomic Handover Basket.
 *
 * One SQL transaction with SELECT ... FOR UPDATE row locks:
 * validate every basket asset is "In Stock" (and lines are free/Active),
 * create the receipt, flip assets to "Assigned", assign mobile lines,
 * bump the employee counter, append audit rows. Any conflict throws →
 * ROLLBACK. Row locks make concurrent baskets over the same laptop/line
 * impossible.
 */
const { query, withTransaction } = require('./pool');
const { mapRow, mapRows, isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');

const MAX_BASKET_SIZE = 100;

async function executeHandover({ employeeId, loanDue=null,repairId=null, deliveryMode='form', reminderDays=3, documentType = 'single', items = [], lines = [], templateId = null }, itUser, opts = {}) {
  const allowReservedForEmployeeId = opts.allowReservedForEmployeeId || null;
  if (!employeeId || !isUuid(employeeId)) throw HttpError.badRequest('A valid employeeId is required');
  if (!['single', 'separate', 'per_company'].includes(documentType)) {
    throw HttpError.badRequest('documentType must be "single", "separate" or "per_company"');
  }

  const assetItems = (Array.isArray(items) ? items : []).filter((i) => i && i.assetId);
  // Accept lines as a top-level array, or mixed into items as { lineId }.
  const lineItems = [
    ...(Array.isArray(lines) ? lines : []),
    ...(Array.isArray(items) ? items : []).filter((i) => i && i.lineId && !i.assetId),
  ];

  if (assetItems.length === 0 && lineItems.length === 0) {
    throw HttpError.badRequest('The handover basket is empty');
  }
  if (assetItems.length + lineItems.length > MAX_BASKET_SIZE) {
    throw HttpError.badRequest(`Basket exceeds the maximum of ${MAX_BASKET_SIZE} items`);
  }

  if(loanDue && (lineItems.length||!assetItems.length))throw HttpError.badRequest('Temporary loans require hardware only');
  const assetIds = assetItems.map((i) => i.assetId);
  if (new Set(assetIds).size !== assetIds.length) {
    throw HttpError.badRequest('Duplicate assets in the basket');
  }
  if (assetIds.length && !assetIds.every(isUuid)) {
    throw HttpError.badRequest('Basket contains an invalid assetId');
  }

  const lineIds = lineItems.map((i) => i.lineId);
  if (new Set(lineIds).size !== lineIds.length) {
    throw HttpError.badRequest('Duplicate mobile lines in the basket');
  }
  if (lineIds.length && !lineIds.every(isUuid)) {
    throw HttpError.badRequest('Basket contains an invalid lineId');
  }

  // An onboarding already holds a connection and has loaded its settings.
  // Never open a nested transaction or borrow a second pool connection here.
  const digital=deliveryMode==='digital';
  if (!['form','digital'].includes(deliveryMode) || (digital && (!Number.isInteger(reminderDays) || reminderDays<0 || reminderDays>90))) {
    throw HttpError.badRequest('Invalid delivery mode or reminder interval');
  }
  if (opts.client) return writeReceipt(opts.client, opts.groupSettings);
  const settings = await require('./settingsService').getSettings();
  return withTransaction((client) => writeReceipt(client, settings));

  async function writeReceipt(t, groupSettings) {
    const empRes = await t.query('SELECT * FROM employees WHERE id = $1 FOR UPDATE', [employeeId]);
    const employee = empRes.rows[0];
    if (!employee) throw HttpError.notFound(`Employee ${employeeId} not found`);
    if (employee.status !== 'Active') {
      throw HttpError.conflict(`Employee ${employee.full_name} is inactive — cannot receive assets`);
    }

    if (digital && !(await t.query("SELECT 1 FROM users WHERE lower(email)=lower($1) AND status='Active'",[employee.email])).rowCount) {
      throw HttpError.conflict('Digital confirmation requires an active portal account');
    }
    const conflicts = [];
    const byAsset = new Map();
    if (assetIds.length) {
      const assetRes = await t.query(
        'SELECT * FROM assets WHERE id = ANY($1::uuid[]) FOR UPDATE',
        [assetIds]
      );
      const blocked=await t.query(`SELECT asset_id FROM loan_slots WHERE asset_id=ANY($1) AND cancelled_by IS NULL AND ends>=current_date UNION SELECT asset_id FROM asset_wipes WHERE asset_id=ANY($1) AND state NOT IN ('closed','cancelled')`,[assetIds]);
      if(blocked.rowCount)throw HttpError.conflict('Rezervasyon veya imha süreci var / Equipment reserved or pending disposal');
      assetRes.rows.forEach((a) => byAsset.set(a.id, a));
      for (const item of assetItems) {
        const asset = byAsset.get(item.assetId);
        if (!asset) {
          conflicts.push({ assetId: item.assetId, reason: 'Asset no longer exists' });
        } else if (asset.category === 'Network' || asset.category === 'Server') {
          conflicts.push({
            assetId: asset.id,
            assetTag: asset.asset_tag,
            reason: 'Network/Server equipment is managed via location + responsible person (not personal handover)',
          });
        } else if (asset.status === 'In Stock') {
          /* ok */
        } else if (
          asset.status === 'Reserved'
          && allowReservedForEmployeeId
          && allowReservedForEmployeeId === employee.id
        ) {
          /* onboarding complete may consume Reserved stock for this employee */
        } else {
          conflicts.push({
            assetId: asset.id,
            assetTag: asset.asset_tag,
            reason: `Asset is "${asset.status}"${asset.current_employee_name ? ` (held by ${asset.current_employee_name})` : ''}`,
          });
        }
      }
    }

    const byLine = new Map();
    if (lineIds.length) {
      const lineRes = await t.query(
        'SELECT * FROM mobile_lines WHERE id = ANY($1::uuid[]) FOR UPDATE',
        [lineIds]
      );
      lineRes.rows.forEach((l) => byLine.set(l.id, l));
      for (const item of lineItems) {
        const line = byLine.get(item.lineId);
        if (!line) {
          conflicts.push({ lineId: item.lineId, reason: 'Mobile line no longer exists' });
        } else if (line.current_employee_id) {
          conflicts.push({
            lineId: line.id,
            phoneNumber: line.phone_number,
            reason: `Line is already assigned to ${line.current_employee_name}`,
          });
        } else if (
          line.reserved_for_employee_id
          && line.reserved_for_employee_id !== employee.id
        ) {
          conflicts.push({
            lineId: line.id,
            phoneNumber: line.phone_number,
            reason: 'Line is reserved for another employee onboarding',
          });
        } else if (
          line.reserved_for_employee_id
          && line.reserved_for_employee_id === employee.id
          && !allowReservedForEmployeeId
        ) {
          conflicts.push({
            lineId: line.id,
            phoneNumber: line.phone_number,
            reason: 'Line is reserved for onboarding — complete onboarding or release the reservation first',
          });
        } else if (line.status !== 'Active') {
          conflicts.push({
            lineId: line.id,
            phoneNumber: line.phone_number,
            reason: `Line status is "${line.status}" (only Active lines can be assigned)`,
          });
        }
      }
    }

    if (conflicts.length > 0) {
      throw HttpError.conflict('Handover rejected: one or more basket items are unavailable', conflicts);
    }

    // Whose letterhead this form carries, and who owns each line on it. The
    // employee's company heads the document; a device belonging to a sister
    // company keeps its own owner on its row, because the receipt has to say
    // whose property the person is signing for.
    const companyNames = new Map();
    const companyIds = new Set([
      employee.company_id,
      ...assetItems.map((i) => byAsset.get(i.assetId)?.company_id),
      ...lineItems.map((i) => byLine.get(i.lineId)?.company_id),
    ].filter(Boolean));
    if (companyIds.size) {
      const { rows: coRows } = await t.query(
        'SELECT id, name FROM companies WHERE id = ANY($1::uuid[])',
        [[...companyIds]]
      );
      coRows.forEach((c) => companyNames.set(c.id, c.name));
    }
    const ownerOf = (companyId) => ({
      ownerCompanyId: companyId || null,
      ownerCompanyName: companyId ? (companyNames.get(companyId) || null) : null,
    });

    const receiptAssets = assetItems.map((item) => {
      const a = byAsset.get(item.assetId);
      return {
        kind: 'asset',
        assetId: a.id,
        assetTag: a.asset_tag,
        brand: a.brand,
        model: a.model,
        category: a.category,
        serialNumber: a.serial_number,
        macAddress: a.mac_ethernet || a.mac_wifi || null,
        conditionNote: (loanDue?'İade / Due '+loanDue+' · ':'')+(item.conditionNote || ''),
        ...ownerOf(a.company_id),
      };
    });

    const receiptLines = lineItems.map((item) => {
      const l = byLine.get(item.lineId);
      return {
        kind: 'line',
        lineId: l.id,
        phoneNumber: l.phone_number,
        operator: l.operator || null,
        plan: l.plan || null,
        simSerial: l.sim_serial || null,
        conditionNote: item.conditionNote || '',
        // Asset-shaped aliases so older receipt renderers still show something.
        category: 'Mobile Line',
        brand: l.operator || 'Mobile',
        model: l.phone_number,
        serialNumber: l.sim_serial || l.phone_number,
        macAddress: null,
        assetTag: l.phone_number,
        ...ownerOf(l.company_id),
      };
    });

    const receiptItems = [...receiptAssets, ...receiptLines];

    if (assetIds.length) {
      await t.query(
        `UPDATE assets SET status = 'Assigned', current_employee_id = $1,
                current_employee_name = $2, updated_at = now()
         WHERE id = ANY($3::uuid[])`,
        [employee.id, employee.full_name, assetIds]
      );

      for (const item of receiptAssets) {
        await t.query(
          `INSERT INTO asset_history
             (asset_id, asset_tag, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
           VALUES ($1, $2, $3, $4, 'assigned', $5, $6, $7)`,
          [item.assetId, item.assetTag, employee.id, employee.full_name,
           item.conditionNote, itUser.uid, itUser.username || itUser.email]
        );
      }

      await t.query(
        'UPDATE employees SET active_asset_count = active_asset_count + $2 WHERE id = $1',
        [employee.id, receiptAssets.length]
      );
    }

    if (lineIds.length) {
      await t.query(
        `UPDATE mobile_lines SET current_employee_id = $2, current_employee_name = $3,
                reserved_for_employee_id = NULL, updated_at = now()
         WHERE id = ANY($1::uuid[])`,
        [lineIds, employee.id, employee.full_name]
      );
      const by = itUser.uid || null;
      const byName = itUser.username || itUser.email || 'IT';
      for (const item of receiptLines) {
        await t.query(
          `INSERT INTO mobile_line_history
             (line_id, phone_number, employee_id, employee_name, action_type, notes, changed_by, changed_by_name)
           VALUES ($1,$2,$3,$4,'line_assigned',$5,$6,$7)`,
          [item.lineId, item.phoneNumber, employee.id, employee.full_name,
           [item.operator, item.plan].filter(Boolean).join(' · ') || item.conditionNote || '',
           by, byName]
        );
      }
    }

    // Freeze the letterhead onto the row. A signed receipt must reprint years
    // later exactly as it was issued, even after the person transfers to another
    // group company or the company is renamed.
    const headerCompanyId = employee.company_id || null;
    const branding = await require('./companyService')
      .resolveBranding(headerCompanyId, groupSettings, { client: t });

    // An explicit per-receipt choice wins. Freeze the resolved fields as well as
    // the ID so later edits to the shared preset do not change archived forms.
    const templates = groupSettings.handoverTemplates || [];
    const chosen = templates.find(tpl => tpl.id === templateId)
      || templates.find(tpl => tpl.id === branding.handoverTemplateId)
      || templates[0];
    if (chosen) branding.receiptTemplate = chosen;
    const chosenId = chosen?.id || null;
    const ackToken = digital ? require('crypto').randomBytes(24).toString('hex') : null;
    const handoverRes = await t.query(
      `INSERT INTO handovers (employee_id, employee_name, it_user_id, it_user_name, document_type, items,
                              template_id, ack_token, company_id, company_snapshot, delivery_mode, reminder_days)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10::jsonb, $11, $12) RETURNING id, ack_token`,
      [employee.id, employee.full_name, itUser.uid, itUser.username || itUser.email || null,
       documentType, JSON.stringify(receiptItems),
       chosenId, ackToken,
       headerCompanyId, branding ? JSON.stringify(branding) : null, deliveryMode,digital ? reminderDays : null]
    );

    if(loanDue)await require('./lifecycle').loan(t,handoverRes.rows[0].id,employee.id,assetIds,loanDue,repairId);
    if (digital) await t.query(`INSERT INTO notifications(user_id,type,title,link)
      SELECT id,'handover','Zimmet teslim onayı · Confirm receipt','#/zimmetlerim'
      FROM users WHERE status='Active' AND lower(email)=(SELECT lower(email) FROM employees WHERE id=$1)`,[employee.id]);
    return {
      handoverId: handoverRes.rows[0].id,
      ackToken: handoverRes.rows[0].ack_token,
      employee: { id: employee.id, fullName: employee.full_name },
      documentType,
      templateId: chosenId,
      itemCount: receiptItems.length,
      assetCount: receiptAssets.length,
      lineCount: receiptLines.length,
      companyId: headerCompanyId,
      companyName: branding ? branding.companyName : null,
      // Which sister companies' property is on this form — the UI badges these.
      ownerCompanyIds: [...new Set(receiptItems.map((i) => i.ownerCompanyId).filter(Boolean))],
      items: receiptItems,
    };
  }
}

async function getHandover(handoverId) {
  if (!isUuid(handoverId)) throw HttpError.notFound(`Handover ${handoverId} not found`);
  // Join the assigner's account so reprints can show the ORIGINAL name — and
  // only fall back to the current user when that account is disabled/deleted.
  const { rows } = await query(
    `SELECT h.*, (SELECT jsonb_agg(jsonb_build_object('id',p.id,'tag',coalesce(p.items->0->>'phoneNumber',p.items->0->>'assetTag'),
              'ackAt',p.ack_at,'disputedAt',p.disputed_at,'reclaimedAt',p.reclaimed_at,'reason',p.dispute_reason))
              FROM receipt_parts p WHERE p.parent_id=h.id) AS parts, (u.id IS NOT NULL AND u.status = 'Active') AS it_user_active
     FROM handovers h
     LEFT JOIN users u ON u.id::text = h.it_user_id
     WHERE h.id = $1`,
    [handoverId]
  );
  if (!rows[0]) throw HttpError.notFound(`Handover ${handoverId} not found`);
  return redactHandoverSecrets(mapRow(rows[0]));
}

/** 403 when the receipt's or document's owner is outside `departments` (null = everywhere). */
async function assertInDepartments(table, id, departments) {
  if (!departments || !isUuid(id)) return;
  const { rows } = await query(
    `SELECT e.department FROM ${table} r LEFT JOIN employees e ON e.id = r.employee_id WHERE r.id = $1`, [id]);
  // An unknown id falls through to the caller's own 404.
  if (rows[0] && !departments.includes(String(rows[0].department || '').toLowerCase())) {
    throw HttpError.forbidden('Access denied: outside your department scope');
  }
}
const assertReceiptScope = (id, departments) => assertInDepartments('handovers', id, departments);
const assertDocumentScope = (id, departments) => assertInDepartments('handover_documents', id, departments);

async function listHandovers({ employeeId, companyId, departments, limit = 50, offset = 0 } = {}) {
  const params = [];
  const conds = [];
  if (employeeId) {
    if (!isUuid(employeeId)) return [];
    params.push(employeeId);
    conds.push(`employee_id = $${params.length}`);
  }
  // The company whose letterhead the form carried, not the device owner — the
  // scope a report means when it asks for "Acme's handovers".
  if (companyId) {
    if (companyId === 'none') conds.push('company_id IS NULL');
    else if (!isUuid(companyId)) return [];
    else { params.push(companyId); conds.push(`company_id = $${params.length}`); }
  }
  if (departments) {
    // Matched here, not with SQL lower(): the detail check compares in JS too, and
    // the two disagree on letters such as the Turkish dotted capital I.
    const { rows: used } = await query('SELECT DISTINCT department FROM employees WHERE department IS NOT NULL');
    params.push(used.map((r) => r.department).filter((d) => departments.includes(d.toLowerCase())));
    conds.push(`employee_id IN (SELECT id FROM employees WHERE department = ANY($${params.length}::text[]))`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const start = Number(offset);
  params.push(Math.min(Number(limit) || 50, 200), Number.isSafeInteger(start) && start > 0 ? start : 0);
  const { rows } = await query(
    `SELECT handovers.*,
            (SELECT jsonb_agg(jsonb_build_object('id',p.id,'tag',coalesce(p.items->0->>'phoneNumber',p.items->0->>'assetTag'),
              'ackAt',p.ack_at,'disputedAt',p.disputed_at,'reclaimedAt',p.reclaimed_at,'reason',p.dispute_reason))
              FROM receipt_parts p WHERE p.parent_id=handovers.id) AS parts,
            (SELECT c.name FROM companies c WHERE c.id = handovers.company_id) AS company_name
       FROM handovers ${where} ORDER BY transaction_date DESC, id LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return mapRows(rows).map(redactHandoverSecrets);
}

/**
 * Never expose ack_token on read APIs — it is a bearer secret for the public
 * /api/ack routes. Only the create receipt returns it once to the assigner.
 */
function redactHandoverSecrets(h) {
  if (!h) return h;
  const pending = h.parts?h.parts.some(p=>!p.ackAt&&!p.disputedAt&&!p.reclaimedAt):!!h.ackToken && !h.ackAt;
  delete h.ackToken;
  delete h.ackIp;
  if(h.parts?.length && h.parts.every(p=>p.ackAt))h.ackAt=h.parts.map(p=>p.ackAt).sort().pop();
  h.ackPending = pending;
  h.acknowledged = !!h.ackAt;
  return h;
}

/** Staff-only: re-fetch the raw ack token for link sharing (Helpdesk+). */
async function getAckLink(handoverId) {
  if (!isUuid(handoverId)) throw HttpError.notFound(`Handover ${handoverId} not found`);
  const { rows } = await query(
    `SELECT id, ack_token, ack_at FROM handovers WHERE id = $1 AND NOT EXISTS(SELECT FROM receipt_parts WHERE parent_id=$1)`,
    [handoverId]
  );
  if (!rows[0]) throw HttpError.notFound(`Handover ${handoverId} not found`);
  if (!rows[0].ack_token) throw HttpError.notFound('No acknowledgement link for this handover');
  return {
    handoverId: rows[0].id,
    ackToken: rows[0].ack_token,
    acknowledged: !!rows[0].ack_at,
  };
}

async function getByAckToken(token) {
  const tok = String(token || '').trim();
  if (!tok || tok.length < 16) throw HttpError.notFound('Acknowledgement link not found');
  const { rows } = await query('SELECT * FROM handovers h WHERE ack_token = $1 AND NOT EXISTS(SELECT FROM receipt_parts WHERE parent_id=h.id)', [tok]);
  if (!rows[0]) throw HttpError.notFound('Acknowledgement link not found');
  const h = mapRow(rows[0]);
  return {
    handoverId: h.id,
    employeeName: h.employeeName,
    documentType: h.documentType,
    itemCount: Array.isArray(h.items) ? h.items.length : 0,
    items: (h.items || []).map((it) => ({
      // Receipt items carry `kind`; mobile lines also carry an assetTag alias for
      // older renderers, so `assetTag ? 'asset' : 'line'` would mislabel them all.
      type: it.kind || it.type || (it.lineId ? 'line' : 'asset'),
      label: it.assetTag || it.phoneNumber || it.brand || 'item',
      detail: [it.brand, it.model].filter(Boolean).join(' '),
    })),
    acknowledged: !!h.ackAt,
    ackAt: h.ackAt || null,
    ackName: h.ackName || null,
  };
}

async function confirmAck(token, { name } = {}, meta = {}) {
  const preview = await getByAckToken(token);
  if (preview.acknowledged) return preview;
  const nm = String(name || preview.employeeName || 'Employee').trim().slice(0, 120);
  const { rows } = await query(
    `UPDATE handovers SET ack_at = now(), ack_name = $2, ack_ip = $3
     WHERE ack_token = $1 AND ack_at IS NULL AND NOT EXISTS(SELECT FROM receipt_parts WHERE parent_id=handovers.id)
     RETURNING *`,
    [token, nm, meta.ip || null]
  );
  if(rows[0]?.review_ticket){
    await require('./verificationService').resolveConfirmedTicket(rows[0].review_ticket,rows[0].id,'HF-'+rows[0].id.slice(0,8).toUpperCase());
  }
  return getByAckToken(token);
}

module.exports = {
  assertReceiptScope, assertDocumentScope,
  executeHandover, getHandover, listHandovers, getByAckToken, confirmAck, getAckLink,
};
