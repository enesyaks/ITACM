/** App settings (postgres): company branding, handover terms, onboarding flag. */
const crypto = require('crypto');
const { query, withTransaction } = require('./pool');
const { HttpError } = require('../../utils/httpError');
const config = require('../../config');
const {
  DEFAULT_HANDOVER_TERMS, DEFAULT_LIFECYCLES, DEFAULT_LOCATIONS, DEFAULT_SPEC_OPTIONS,
  DEFAULT_HANDOVER_TEMPLATE, DEFAULT_HANDOVER_TEMPLATES, MAX_HANDOVER_TEMPLATES,
  DEFAULT_LABEL_CONFIG, DEFAULT_PROVIDER_CATEGORIES,
  DEFAULT_CONTRACT_CATEGORIES, DEFAULT_CURRENCY, DEFAULT_ASSET_TAG_PREFIX, HANDOVER_DESIGN_IDS,
} = require('../../utils/defaults');

function normalizeCurrency(raw) {
  if (raw == null || raw === '') return null;
  const c = String(raw).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) {
    throw HttpError.badRequest('currency must be a 3-letter ISO code (e.g. TRY, USD, EUR)');
  }
  return c;
}

/**
 * Asset tag leading text only (letters/digits). Stored uppercase; tags become PREFIX-####.
 * Pass null/'' to mean "use default" when reading; save path treats undefined as no-op.
 */
function normalizeAssetTagPrefix(raw, { allowEmpty = false } = {}) {
  if (raw == null || raw === '') {
    if (allowEmpty) return null;
    return DEFAULT_ASSET_TAG_PREFIX;
  }
  const p = String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (p.length < 1 || p.length > 12) {
    throw HttpError.badRequest('assetTagPrefix must be 1–12 letters or digits (e.g. IT, ACME)');
  }
  return p;
}

const LABEL_NUM_KEYS = { widthMm: [20, 150], heightMm: [10, 150], barcodeMm: [5, 40], copies: [1, 50] };
const LABEL_BOOL_KEYS = ['showLogo', 'showCompany', 'showModel', 'showCategory', 'showSerial'];

/** Sanitize the barcode-label config: clamp numeric sizes, coerce booleans. */
function sanitizeLabelConfig(cfg) {
  if (cfg == null) return null;
  if (typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw HttpError.badRequest('labelConfig must be an object');
  }
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(LABEL_NUM_KEYS)) {
    if (k in cfg) {
      const n = Math.round(Number(cfg[k]));
      if (!Number.isFinite(n)) throw HttpError.badRequest(`labelConfig.${k} must be a number`);
      out[k] = Math.min(hi, Math.max(lo, n));
    }
  }
  for (const k of LABEL_BOOL_KEYS) if (k in cfg) out[k] = !!cfg[k];
  return out;
}

const BOOL_KEYS = ['showLogo', 'showEmployeeId', 'showDepartment', 'showTitle',
  'colCategory', 'colSerial', 'colMac', 'colCondition', 'colOwnerCompany',
  'showTerms', 'showReturnSection'];
const TEXT_KEYS = {
  titleEn: 60, titleTr: 60, subtitle: 100,
  deliveredByLabel: 80, receivedByLabel: 80, footerNote: 200,
  name: 60, id: 64,
};

function newTemplateId() {
  return `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Sanitize one template object (fields + optional id/name/design). */
function sanitizeTemplate(tpl, { requireName = false } = {}) {
  if (tpl == null) return null;
  if (typeof tpl !== 'object' || Array.isArray(tpl)) {
    throw HttpError.badRequest('handoverTemplate must be an object');
  }
  const out = {};
  for (const k of BOOL_KEYS) if (k in tpl) out[k] = !!tpl[k];
  for (const [k, max] of Object.entries(TEXT_KEYS)) {
    if (k in tpl) {
      const v = tpl[k] == null ? '' : String(tpl[k]).trim();
      if (v.length > max) throw HttpError.badRequest(`${k} too long (max ${max} chars)`);
      out[k] = v;
    }
  }
  if ('design' in tpl) {
    const d = String(tpl.design || '').trim();
    if (!HANDOVER_DESIGN_IDS.includes(d)) {
      throw HttpError.badRequest(`design must be one of: ${HANDOVER_DESIGN_IDS.join(', ')}`);
    }
    out.design = d;
  }
  if (requireName && !out.name) throw HttpError.badRequest('Template name is required');
  return out;
}

/**
 * Normalize stored templates into a stable array.
 * Migrates legacy single `handover_template` when the array column is empty.
 */
function normalizeTemplates(templatesRaw, legacySingle) {
  let list = [];
  if (Array.isArray(templatesRaw) && templatesRaw.length) {
    list = templatesRaw.map((t, i) => {
      const merged = { ...DEFAULT_HANDOVER_TEMPLATE, ...(t || {}) };
      return {
        ...merged,
        id: String(merged.id || `legacy_${i}`).slice(0, 64),
        name: String(merged.name || `Template ${i + 1}`).slice(0, 60),
      };
    });
  } else if (legacySingle && typeof legacySingle === 'object' && !Array.isArray(legacySingle)) {
    list = [{
      ...DEFAULT_HANDOVER_TEMPLATE,
      ...legacySingle,
      id: legacySingle.id || 'default',
      name: legacySingle.name || 'Standard',
    }];
  } else {
    list = DEFAULT_HANDOVER_TEMPLATES.map((t) => ({ ...t }));
  }
  // Deduplicate ids
  const seen = new Set();
  list = list.map((t) => {
    let id = t.id;
    if (!id || seen.has(id)) id = newTemplateId();
    seen.add(id);
    return { ...t, id };
  });
  // Make the studio available to older installations without rewriting stored templates.
  for (const preset of DEFAULT_HANDOVER_TEMPLATES) {
    if (preset.id.startsWith('a4-') && !seen.has(preset.id)) list.push({ ...preset });
  }
  return list.slice(0, MAX_HANDOVER_TEMPLATES);
}

function resolveTemplate(templates, templateId) {
  const list = normalizeTemplates(templates, null);
  if (templateId) {
    const found = list.find((t) => t.id === templateId);
    if (found) return found;
  }
  return list[0];
}

function sanitizeTemplatesArray(arr) {
  if (arr == null) return null;
  if (!Array.isArray(arr)) throw HttpError.badRequest('handoverTemplates must be an array');
  if (arr.length === 0) throw HttpError.badRequest('At least one handover template is required');
  if (arr.length > MAX_HANDOVER_TEMPLATES) {
    throw HttpError.badRequest(`Maximum ${MAX_HANDOVER_TEMPLATES} templates allowed`);
  }
  const seen = new Set();
  const out = arr.map((raw, i) => {
    const cleaned = sanitizeTemplate(raw, { requireName: true });
    let id = cleaned.id || newTemplateId();
    if (seen.has(id)) id = newTemplateId();
    seen.add(id);
    const merged = {
      ...DEFAULT_HANDOVER_TEMPLATE,
      ...cleaned,
      id,
      name: cleaned.name || `Template ${i + 1}`,
    };
    return merged;
  });
  return out;
}

let setupTokenLogged = false;

function logSetupKey(token, source) {
  if (setupTokenLogged || !token) return;
  setupTokenLogged = true;
  console.log('='.repeat(64));
  console.log('[itacm] Setup key (one-time, required to finish onboarding):');
  console.log(`[itacm]   ${token}`);
  if (source === 'env') {
    console.log('[itacm] Source: SETUP_TOKEN environment variable');
  } else if (source === 'existing') {
    console.log('[itacm] (reprinted — key was created earlier; paste into remote browsers)');
  }
  console.log('[itacm] Open the app from this host, or paste the key into the setup form.');
  console.log('[itacm] Or set SETUP_TOKEN in the environment before first boot.');
  console.log('='.repeat(64));
}

async function ensureSetupToken() {
  const { rows } = await query('SELECT setup_token, onboarded FROM app_settings WHERE id = 1');
  if (!rows[0] || rows[0].onboarded) return null;

  const envTok = String(process.env.SETUP_TOKEN || '').trim();
  if (envTok && /^[A-Za-z0-9_-]{16,128}$/.test(envTok)) {
    if (rows[0].setup_token !== envTok) {
      await query('UPDATE app_settings SET setup_token = $1 WHERE id = 1 AND onboarded = FALSE', [envTok]);
    }
    logSetupKey(envTok, 'env');
    return envTok;
  }

  if (rows[0].setup_token) {
    logSetupKey(rows[0].setup_token, 'existing');
    return rows[0].setup_token;
  }
  const token = crypto.randomBytes(24).toString('hex');
  await query('UPDATE app_settings SET setup_token = $1 WHERE id = 1', [token]);
  logSetupKey(token, 'new');
  return token;
}

/**
 * Atomic first-run setup: verify one-time token, flip onboarded under row lock.
 * `adminFn(client)` must upsert the Owner account inside the same transaction.
 */
async function completeSetup(setupToken, fields, adminFn) {
  if (!setupToken || typeof setupToken !== 'string') {
    throw HttpError.badRequest('setupToken is required');
  }
  const {
    companyName, companyLogo, companyAddress, language, handoverTemplates, defaultTemplateId,
    assetTagPrefix,
  } = fields || {};
  if (!companyName) throw HttpError.badRequest('companyName is required');
  if (companyAddress !== undefined && companyAddress !== null && String(companyAddress).length > 200) {
    throw HttpError.badRequest('companyAddress too long (max 200 chars)');
  }
  const addressClean = String(companyAddress ?? '').trim().slice(0, 200);
  const tagPrefixClean = normalizeAssetTagPrefix(
    assetTagPrefix === undefined || assetTagPrefix === null || assetTagPrefix === ''
      ? DEFAULT_ASSET_TAG_PREFIX
      : assetTagPrefix
  );

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT onboarded, setup_token FROM app_settings WHERE id = 1 FOR UPDATE'
    );
    const row = rows[0];
    if (!row) throw new HttpError(500, 'App settings row missing');
    if (row.onboarded) {
      throw HttpError.forbidden('This instance is already set up. Sign in as Admin to change settings.');
    }
    if (!row.setup_token || row.setup_token !== setupToken) {
      throw HttpError.forbidden('Invalid or expired setup token — refresh the page and try again.');
    }

    const admin = await adminFn(client);

    validateLogo(companyLogo);
    let templatesToSave = null;
    if (handoverTemplates !== undefined) {
      templatesToSave = sanitizeTemplatesArray(handoverTemplates);
    }
    if (templatesToSave && defaultTemplateId) {
      const idx = templatesToSave.findIndex((t) => t.id === String(defaultTemplateId));
      if (idx > 0) {
        const [tpl] = templatesToSave.splice(idx, 1);
        templatesToSave.unshift(tpl);
      } else if (idx < 0 && handoverTemplates !== undefined) {
        throw HttpError.badRequest('defaultTemplateId does not match any template in handoverTemplates');
      }
    }
    const defaultMirror = templatesToSave ? templatesToSave[0] : null;

    await client.query(
      `UPDATE app_settings SET
         company_name = $1,
         company_logo = COALESCE($2, company_logo),
         onboarded = TRUE,
         setup_token = NULL,
         language = COALESCE($3, language),
         handover_templates = COALESCE($4::jsonb, handover_templates),
         handover_template = COALESCE($5::jsonb, handover_template),
         company_address = $6,
         asset_tag_prefix = $7,
         ticketing_enabled = COALESCE($8,ticketing_enabled)
       WHERE id = 1`,
      [
        companyName,
        companyLogo ?? null,
        language ?? null,
        templatesToSave ? JSON.stringify(templatesToSave) : null,
        defaultMirror ? JSON.stringify(defaultMirror) : null,
        addressClean,
        tagPrefixClean,
        typeof fields.ticketingEnabled === "boolean" ? fields.ticketingEnabled : null,
      ]
    );

    // The default company was seeded from the placeholder branding at migration
    // time; onboarding is where the workspace gets its real name, so carry it
    // over — otherwise the first zimmet form prints "IT Asset Control Pro".
    await client.query(
      `UPDATE companies SET name = $1, updated_at = now()
        WHERE is_default
          AND NOT EXISTS (SELECT 1 FROM companies WHERE lower(name) = lower($1) AND NOT is_default)`,
      [companyName]
    ).catch(() => { /* a name clash just leaves the seeded name in place */ });

    const settings = await getSettings();
    return { settings, admin };
  });
}

async function getSettings() {
  const { rows } = await query(
    `SELECT company_name, company_logo, company_address, onboarded, handover_terms, lifecycles,
            locations, default_location, spec_options, document_storage, handover_template,
            handover_templates, language, currency, label_config,
            provider_categories, contract_categories, asset_tag_prefix, approvals, update_check,
            zimmet_ocr, ticketing_enabled
     FROM app_settings WHERE id = 1`
  );
  const s = rows[0] || {};
  // Migration 036 imported legacy names once. An empty directory stays empty.
  const departmentNames = await require('./orgService').listDepartmentNames();
  const handoverTemplates = normalizeTemplates(s.handover_templates, s.handover_template);
  const handoverTemplate = { ...DEFAULT_HANDOVER_TEMPLATE, ...handoverTemplates[0] };
  let currency = DEFAULT_CURRENCY;
  try {
    currency = normalizeCurrency(s.currency) || DEFAULT_CURRENCY;
  } catch {
    currency = DEFAULT_CURRENCY;
  }
  let assetTagPrefix = DEFAULT_ASSET_TAG_PREFIX;
  try {
    assetTagPrefix = normalizeAssetTagPrefix(s.asset_tag_prefix);
  } catch {
    assetTagPrefix = DEFAULT_ASSET_TAG_PREFIX;
  }
  return {
    companyName: s.company_name || 'IT Asset Control Pro',
    companyLogo: s.company_logo || null,
    companyAddress: s.company_address || '',
    onboarded: !!s.onboarded,
    handoverTerms: s.handover_terms || DEFAULT_HANDOVER_TERMS,
    lifecycles: sanitizeLifecycles(s.lifecycles),
    locations: (s.locations && s.locations.length) ? s.locations : [...DEFAULT_LOCATIONS],
    defaultLocation: s.default_location || null,
    departments: departmentNames,
    approvals: (s.approvals && typeof s.approvals === 'object') ? s.approvals : { enabled: false },
    // NULL in the column means "inherit the UPDATE_CHECK env default"; an
    // explicit Owner toggle stores TRUE/FALSE. Exposed as an effective boolean.
    updateCheck: s.update_check == null ? !!config.updateCheck : !!s.update_check,
    // Same three-state rule: NULL inherits the ZIMMET_OCR env default, an
    // explicit Owner toggle overrides it. Exposed as an effective boolean.
    zimmetOcr: s.zimmet_ocr == null ? !!config.ocr.enabled : !!s.zimmet_ocr,
    // Optional ITIL service-desk module — off unless the Owner turns it on.
    ticketingEnabled: !!s.ticketing_enabled,
    providerCategories: (s.provider_categories && s.provider_categories.length)
      ? s.provider_categories : [...DEFAULT_PROVIDER_CATEGORIES],
    contractCategories: (s.contract_categories && s.contract_categories.length)
      ? s.contract_categories : [...DEFAULT_CONTRACT_CATEGORIES],
    specOptions: { ...DEFAULT_SPEC_OPTIONS, ...(s.spec_options || {}) },
    documentStorage: s.document_storage || { provider: 'local' },
    language: s.language || 'en',
    currency,
    assetTagPrefix,
    labelConfig: { ...DEFAULT_LABEL_CONFIG, ...(s.label_config || {}) },
    handoverTemplates,
    // First template = default (used by older callers that only read handoverTemplate).
    handoverTemplate,
  };
}

function validateLogo(logo) {
  if (logo == null) return;
  if (typeof logo !== 'string' || !logo.startsWith('data:image/')) {
    throw HttpError.badRequest('companyLogo must be a data:image/... URL');
  }
  if (logo.length > 400_000) throw HttpError.badRequest('Logo too large — keep it under ~300KB');
}

function validateLifecycles(lc) {
  if (lc == null) return;
  if (typeof lc !== 'object') throw HttpError.badRequest('lifecycles must be an object of category -> months');
  for (const [cat, months] of Object.entries(lc)) {
    if (!(cat in DEFAULT_LIFECYCLES)) {
      throw HttpError.badRequest(`Unknown lifecycle category "${cat}"`);
    }
    const m = Number(months);
    if (!Number.isInteger(m) || m < 0 || m > 240) {
      throw HttpError.badRequest(`Lifecycle for ${cat} must be 0-240 months (0 = EOL tracking off)`);
    }
  }
}

/** Keep only known category keys — strips accidental catalog model UUIDs etc. */
function sanitizeLifecycles(lc) {
  const src = (lc && typeof lc === 'object' && !Array.isArray(lc)) ? lc : {};
  const out = { ...DEFAULT_LIFECYCLES };
  for (const cat of Object.keys(DEFAULT_LIFECYCLES)) {
    if (src[cat] == null || src[cat] === '') continue;
    const m = Number(src[cat]);
    if (Number.isInteger(m) && m >= 0 && m <= 240) out[cat] = m;
  }
  return out;
}

function validateSpecOptions(so) {
  if (so == null) return;
  if (typeof so !== 'object') throw HttpError.badRequest('specOptions must be an object');
  for (const key of Object.keys(so)) {
    if (!['cpu', 'ram', 'storage'].includes(key)) throw HttpError.badRequest(`Unknown spec list "${key}"`);
    if (!Array.isArray(so[key]) || so[key].some((v) => typeof v !== 'string' || !v.trim() || v.length > 60)) {
      throw HttpError.badRequest(`Spec list "${key}" must be an array of short strings`);
    }
  }
}

async function saveSettings({
  companyName, companyLogo, companyAddress, onboarded, handoverTerms, lifecycles,
  locations, defaultLocation, specOptions, documentStorage, handoverTemplate,
  handoverTemplates, defaultTemplateId, language, currency, labelConfig,
  providerCategories, contractCategories, assetTagPrefix, approvals, updateCheck, zimmetOcr,
  ticketingEnabled, companyTemplates = [],
}) {
  if (language !== undefined && language !== null && !/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(String(language))) {
    throw HttpError.badRequest('language must be a short code like "en" or "tr"');
  }
  const currencyClean = currency !== undefined ? normalizeCurrency(currency) : undefined;
  const assetTagPrefixClean = assetTagPrefix !== undefined
    ? normalizeAssetTagPrefix(assetTagPrefix)
    : undefined;
  if (companyName !== undefined && (!companyName || companyName.length > 80)) {
    throw HttpError.badRequest('companyName is required (max 80 chars)');
  }
  if (companyAddress !== undefined && companyAddress !== null && String(companyAddress).length > 200) {
    throw HttpError.badRequest('companyAddress too long (max 200 chars)');
  }
  if (handoverTerms !== undefined && handoverTerms !== null && handoverTerms.length > 8000) {
    throw HttpError.badRequest('handoverTerms too long (max 8000 chars)');
  }
  validateLogo(companyLogo);
  validateLifecycles(lifecycles);
  const lifecyclesClean = lifecycles !== undefined ? sanitizeLifecycles(lifecycles) : undefined;
  validateSpecOptions(specOptions);
  const labelConfigClean = sanitizeLabelConfig(labelConfig);

  let templatesToSave = null;
  let defaultMirror = null;

  if (handoverTemplates !== undefined) {
    templatesToSave = sanitizeTemplatesArray(handoverTemplates);
  } else if (handoverTemplate !== undefined) {
    // Legacy single-template save: merge into the existing list's first entry (or create one).
    const current = await getSettings();
    const list = current.handoverTemplates.map((t) => ({ ...t }));
    const cleaned = sanitizeTemplate(handoverTemplate);
    const first = { ...list[0], ...cleaned, id: list[0].id, name: list[0].name || 'Standard' };
    list[0] = first;
    templatesToSave = list;
  } else if (defaultTemplateId) {
    // Promote an existing template to default without rewriting the whole list.
    const current = await getSettings();
    const list = current.handoverTemplates.map((t) => ({ ...t }));
    const idx = list.findIndex((t) => t.id === String(defaultTemplateId));
    if (idx < 0) throw HttpError.badRequest('defaultTemplateId does not match any template');
    if (idx > 0) {
      const [row] = list.splice(idx, 1);
      list.unshift(row);
    }
    templatesToSave = list;
  }

  if (templatesToSave && defaultTemplateId) {
    const idx = templatesToSave.findIndex((t) => t.id === String(defaultTemplateId));
    if (idx > 0) {
      const [row] = templatesToSave.splice(idx, 1);
      templatesToSave.unshift(row);
    } else if (idx < 0 && handoverTemplates !== undefined) {
      throw HttpError.badRequest('defaultTemplateId does not match any template in handoverTemplates');
    }
  }

  if (templatesToSave) defaultMirror = templatesToSave[0];

  if (!Array.isArray(companyTemplates)) throw HttpError.badRequest('Expected company template assignments');
  const ids = new Set((templatesToSave || []).map(t => t.id));
  const { isUuid } = require('./rowMapper');
  for (const entry of companyTemplates) {
    if (!entry || !isUuid(entry.companyId) || (entry.templateId !== null && !ids.has(entry.templateId))) {
      throw HttpError.badRequest('Invalid company or template');
    }
  }
  await withTransaction(async client => {
    await client.query(
      `UPDATE app_settings SET
         company_name   = COALESCE($1, company_name),
         company_logo   = CASE WHEN $2::text IS NOT NULL THEN $2 ELSE company_logo END,
         onboarded      = COALESCE($3, onboarded),
         handover_terms = CASE WHEN $4::text IS NOT NULL THEN $4 ELSE handover_terms END,
         lifecycles     = CASE WHEN $5::jsonb IS NOT NULL THEN $5 ELSE lifecycles END,
         locations      = CASE WHEN $6::jsonb IS NOT NULL THEN $6 ELSE locations END,
         default_location = CASE WHEN $7::text IS NOT NULL THEN NULLIF($7, '__none__') ELSE default_location END,
         spec_options   = CASE WHEN $8::jsonb IS NOT NULL THEN $8 ELSE spec_options END,
         document_storage = CASE WHEN $9::jsonb IS NOT NULL THEN $9 ELSE document_storage END,
         handover_template = CASE WHEN $10::jsonb IS NOT NULL THEN $10 ELSE handover_template END,
         language       = CASE WHEN $11::text IS NOT NULL THEN $11 ELSE language END,
         company_address = CASE WHEN $12::text IS NOT NULL THEN $12 ELSE company_address END,
         handover_templates = CASE WHEN $13::jsonb IS NOT NULL THEN $13 ELSE handover_templates END,
         label_config   = CASE WHEN $14::jsonb IS NOT NULL THEN $14 ELSE label_config END,
         provider_categories = CASE WHEN $15::jsonb IS NOT NULL THEN $15 ELSE provider_categories END,
         contract_categories = CASE WHEN $16::jsonb IS NOT NULL THEN $16 ELSE contract_categories END,
         currency = CASE WHEN $17::text IS NOT NULL THEN $17 ELSE currency END,
         asset_tag_prefix = CASE WHEN $18::text IS NOT NULL THEN $18 ELSE asset_tag_prefix END,
         approvals = CASE WHEN $19::jsonb IS NOT NULL THEN $19 ELSE approvals END,
         update_check = CASE WHEN $20::boolean IS NOT NULL THEN $20 ELSE update_check END,
         zimmet_ocr = CASE WHEN $21::boolean IS NOT NULL THEN $21 ELSE zimmet_ocr END,
         ticketing_enabled = CASE WHEN $22::boolean IS NOT NULL THEN $22 ELSE ticketing_enabled END
       WHERE id = 1`,
      [companyName ?? null, companyLogo ?? null, onboarded ?? null, handoverTerms ?? null,
       lifecyclesClean ? JSON.stringify(lifecyclesClean) : null,
       locations ? JSON.stringify(locations.map((l) => String(l).trim()).filter(Boolean)) : null,
       defaultLocation === null ? '__none__' : (defaultLocation ?? null),
       specOptions ? JSON.stringify(specOptions) : null,
       documentStorage ? JSON.stringify(documentStorage) : null,
       defaultMirror ? JSON.stringify(defaultMirror) : null,
       language ?? null,
       companyAddress !== undefined ? String(companyAddress || '') : null,
       templatesToSave ? JSON.stringify(templatesToSave) : null,
       labelConfigClean ? JSON.stringify(labelConfigClean) : null,
       providerCategories
         ? JSON.stringify(providerCategories.map((d) => String(d).trim()).filter(Boolean))
         : null,
       contractCategories
         ? JSON.stringify(contractCategories.map((d) => String(d).trim()).filter(Boolean))
         : null,
       currencyClean ?? null,
       assetTagPrefixClean ?? null,
       approvals !== undefined ? JSON.stringify(approvals) : null,
       updateCheck === undefined ? null : !!updateCheck,
       zimmetOcr === undefined ? null : !!zimmetOcr,
       ticketingEnabled === undefined ? null : !!ticketingEnabled]
    );
    for (const { companyId, templateId } of companyTemplates) {
      const result = await client.query(
        'UPDATE companies SET handover_template_id = $1 WHERE id = $2', [templateId, companyId]
      );
      if (!result.rowCount) throw HttpError.notFound('Company no longer exists');
    }
  });

  // Legacy behaviour, preserved: on a single-company install the Settings screen
  // was the only place anyone ever renamed the company, and the zimmet header
  // followed. Keep the default company's name in step so it still does. Only
  // the default row, only the name — subsidiaries are renamed in Companies.
  if (companyName !== undefined && companyName !== null) {
    await require('./companyService').syncDefaultCompanyName(companyName).catch(() => {});
  }
  return getSettings();
}

module.exports = {
  getSettings,
  saveSettings,
  resolveTemplate,
  normalizeTemplates,
  newTemplateId,
  ensureSetupToken,
  completeSetup,
  normalizeAssetTagPrefix,
};
