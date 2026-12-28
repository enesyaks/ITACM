/* =============================== EMPLOYEES =============================== */
Views.employees = async function (el, params = {}) {
  if (isStaleView(el)) return;
  const canCreate = Auth.canIam('employee', 'create');
  const canUpdate = Auth.canIam('employee', 'update') || Auth.canIam('employee', 'manage');
  const canOnboard = Auth.canIam('onboarding', 'create');
  const PAGE = 50;
  const page = Math.max(1, Number(params.page) || 1);
  const EMP_SORT_KEYS = new Set(['name', 'department', 'assets', 'status']);
  const { sort: sortKey, order: sortOrder } = tableSortResolve(params, {
    allowed: EMP_SORT_KEYS,
    storageKey: 'itacm_emp_sort',
    defaultSort: 'name',
    defaultOrder: 'asc',
  });
  const EMP_STATUSES = ['Active', 'Inactive'];
  const selectedStatus = csvList(params.status).filter((s) => EMP_STATUSES.includes(s));
  const deptCatalog = AppConfig.departments || [];
  const selectedDepts = csvList(params.department).filter((d) => deptCatalog.includes(d));
  // Needed before the columns are composed — it decides whether the Company
  // column and filter exist at all.
  await Companies.load().catch(() => {});
  const selectedCompanies = csvList(params.companyId)
    .filter((c) => Companies.list().some((x) => x.id === c));

  // View state is mutable so a search can repaint results IN PLACE, without a
  // hash-driven full re-render. A full re-render rebuilds the search <input>,
  // and on mobile a freshly created input cannot reopen the soft keyboard from
  // script — so every debounced search dropped the keyboard mid-typing.
  const state = {
    search: params.search || '',
    status: selectedStatus.join(','),
    department: selectedDepts.join(','),
    companyId: selectedCompanies.join(','),
    sort: sortKey,
    order: sortOrder,
    page,
  };

  function buildQuery() {
    const q = new URLSearchParams();
    if (state.search) q.set('search', state.search);
    if (state.status) q.set('status', state.status);
    if (state.department) q.set('department', state.department);
    if (state.companyId) q.set('companyId', state.companyId);
    q.set('sort', state.sort);
    q.set('order', state.order);
    q.set('limit', String(PAGE));
    q.set('offset', String((state.page - 1) * PAGE));
    return q;
  }

  let items = [];
  let total = 0;
  let summary = null;
  let pages = 1;
  async function loadData() {
    const res = employeeList(await api('/employees?' + buildQuery().toString()));
    items = res.items;
    total = res.total;
    summary = res.summary;
    pages = Math.max(1, Math.ceil(total / PAGE));
  }
  await loadData();
  if (isStaleView(el)) return;

  const setHash = (next) => {
    const p = new URLSearchParams();
    Object.entries(next).forEach(([k, v]) => { if (v) p.set(k, v); });
    const qs = p.toString();
    location.hash = '#/employees' + (qs ? '?' + qs : '');
  };
  const cur = () => ({
    search: state.search,
    status: state.status,
    department: state.department,
    companyId: state.companyId,
    sort: state.sort,
    order: state.order,
    page: String(state.page),
  });
  const empTh = (key, label) => tableSortTh(key, label, { sort: sortKey, order: sortOrder });

  const empCols = columnPicker({
    storageKey: 'itacm_cols_employees',
    onChange: () => renderPage(),
    columns: [
      { key: 'name', label: t('emp.colEmployee') || 'Employee', mandatory: true, sortKey: 'name',
        render: (x) => `<div style="display:flex;align-items:center;gap:12px"><span class="avatar">${esc(initials(x.fullName))}</span><div><div class="cell-title">${esc(x.fullName)}</div><div class="cell-sub">${esc(x.email)}</div></div></div>`,
        csv: (x) => x.fullName },
      { key: 'id', label: t('emp.colId'), tdClass: 'mono', render: (x) => esc(String(x.id).slice(0, 8).toUpperCase()), csv: (x) => x.id },
      { key: 'department', label: t('emp.colDepartment') || 'Department', sortKey: 'department',
        render: (x) => `${esc(x.department || '—')}<div class="cell-sub">${esc(x.title || '')}</div>`, csv: (x) => x.department || '' },
      { key: 'assets', label: t('emp.assignedAssets') || 'Assigned Assets', sortKey: 'assets',
        render: (x) => `<span class="badge-count ${x.activeAssetCount === 0 ? 'zero' : ''}">${x.activeAssetCount}</span>`, csv: (x) => String(x.activeAssetCount) },
      { key: 'status', label: t('common.status'), mandatory: true, sortKey: 'status',
        render: (x) => `${badge(x.status)}${x.vip ? ` <span class="pill pill-amber">${esc(t('emp.vip'))}</span>` : ''}`,
        csv: (x) => x.status },
      // The employing entity — on a holding install this is what tells you which
      // letterhead this person's zimmet form will carry.
      ...(Companies.isMulti()
        ? [{ key: 'company', label: t('co.field'),
          render: (x) => esc(x.companyName || '—'), csv: (x) => x.companyName || '' }]
        : []),
      { key: 'email', label: t('cols.email'), default: false, render: (x) => esc(x.email || '—'), csv: (x) => x.email || '' },
      { key: 'title', label: t('cols.title'), default: false, render: (x) => esc(x.title || '—'), csv: (x) => x.title || '' },
      { key: 'startDate', label: t('cols.startDate'), default: false, render: (x) => esc(x.startDate ? fmtDate(x.startDate) : '—'), csv: (x) => (x.startDate ? fmtDate(x.startDate) : '') },
    ],
  });

  el.innerHTML = `
    ${pageHead(t('emp.directory'), t('emp.directorySub'), `
      ${canOnboard ? `<button class="btn btn-outline" id="emp-onboard"><span class="ms">person_add</span> ${esc(t('emp.onboard'))}</button>` : ''}
      ${canCreate ? `<button class="btn btn-primary" id="emp-new"><span class="ms">person_add</span> ${esc(t('common.addNewEmployee'))}</button>` : ''}
    `)}

    <div id="emp-metrics"></div>

    <div class="toolbar" id="emp-filters">
      <div class="search-box"><span class="ms">search</span>
        <input type="search" id="emp-search" placeholder="${esc(t('emp.searchPh'))}" value="${esc(params.search || '')}"></div>
      ${multiSelectHtml({
        id: 'status',
        allLabel: t('network.allStatuses'),
        selected: selectedStatus,
        options: EMP_STATUSES.map((s) => ({ value: s, label: s })),
      })}
      ${multiSelectHtml({
        id: 'department',
        allLabel: t('emp.allDepartments') || 'All departments',
        selected: selectedDepts,
        options: deptCatalog.map((d) => ({ value: d, label: d })),
      })}
      ${Companies.isMulti() ? multiSelectHtml({
        id: 'companyId',
        allLabel: t('co.allCompanies'),
        selected: selectedCompanies,
        options: Companies.active().map((c) => ({ value: c.id, label: c.name })),
      }) : ''}
      <div style="margin-left:auto">${empCols.gearHtml()}</div>
    </div>
    <div id="emp-chips"></div>

    <div class="card">
      <div class="m-emp-list" id="emp-mlist"></div>
      <div class="table-wrap"><table class="data">
        <thead><tr id="emp-thead-row"></tr></thead>
        <tbody id="emp-tbody"></tbody>
      </table></div>
      <div class="table-foot" id="emp-foot"></div>
    </div>`;

  /* Server-side pagination (50 rows per page). `pages` is kept current by loadData. */
  function renderPage() {
    const slice = items;
    const theadRow = $('#emp-thead-row', el);
    if (theadRow) theadRow.innerHTML = empCols.headerCells({ sort: sortKey, order: sortOrder }) + `<th style="text-align:right">${esc(t('common.actions'))}</th>`;
    const colCount = empCols.visibleColumns().length + 1;
    const empty = total === 0
      ? `<tr><td colspan="${colCount}" class="table-empty">${esc(t('emp.noneFound'))}</td></tr>`
      : slice.map((x) => `
        <tr tabindex="0" data-enter-open class="emp-row" data-open="${esc(x.id)}" style="cursor:pointer" title="${esc(t('emp.viewAssignedTitle'))}">
          ${empCols.bodyCells(x)}
          <td class="actions">
            <button class="btn btn-outline btn-sm" data-assets="${esc(x.id)}"><span class="ms">devices</span> ${esc(t('common.assets'))}</button>
            ${canUpdate ? `<button class="btn btn-outline btn-sm" data-edit="${esc(x.id)}">${esc(t('common.edit'))}</button>` : ''}
          </td>
        </tr>`).join('');
    $('#emp-tbody', el).innerHTML = empty;

    const mlist = $('#emp-mlist', el);
    if (mlist) {
      mlist.innerHTML = total === 0
        ? `<div class="table-empty" style="padding:24px">${esc(t('emp.noneFound'))}</div>`
        : slice.map((x) => `
          <div tabindex="0" data-enter-open class="m-emp-card" data-open="${esc(x.id)}">
            <div class="m-emp-top">
              <span class="avatar">${esc(initials(x.fullName))}</span>
              <div style="flex:1;min-width:0">
                <div class="cell-title">${esc(x.fullName)}</div>
                <div class="cell-sub">${esc(x.email)}</div>
                <div class="m-emp-meta">${esc(x.department || '—')}${x.title ? ' · ' + esc(x.title) : ''}</div>
              </div>
              ${badge(x.status)}
            </div>
            <div class="cell-sub">${esc(t('common.assets'))}: <strong>${x.activeAssetCount}</strong></div>
            <div class="m-emp-actions">
              <button class="btn btn-outline btn-sm" data-assets="${esc(x.id)}"><span class="ms">devices</span> ${esc(t('common.assets'))}</button>
              ${canUpdate ? `<button class="btn btn-outline btn-sm" data-edit="${esc(x.id)}">${esc(t('common.edit'))}</button>` : ''}
            </div>
          </div>`).join('');
    }
    const from = total ? (state.page - 1) * PAGE + 1 : 0;
    const to = Math.min(state.page * PAGE, total);
    const btns = [];
    for (let p = Math.max(1, state.page - 2); p <= Math.min(pages, Math.max(1, state.page - 2) + 4); p++) btns.push(p);
    const showing = t('common.showingOf')
      .replace('{from}', String(from))
      .replace('{to}', String(to))
      .replace('{total}', total.toLocaleString());
    $('#emp-foot', el).innerHTML = `${esc(showing)}
      <span class="spacer"></span>
      <div class="pager">
        <button data-pg="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>${esc(t('common.prev'))}</button>
        ${btns.map((p) => `<button data-pg="${p}" class="${p === state.page ? 'on' : ''}">${p}</button>`).join('')}
        <button data-pg="${state.page + 1}" ${state.page >= pages ? 'disabled' : ''}>${esc(t('common.next'))}</button>
      </div>`;
    $('#emp-foot', el).querySelectorAll('[data-pg]').forEach((b) =>
      b.addEventListener('click', () => {
        if (isStaleView(el)) return;
        setHash({ ...cur(), page: b.dataset.pg });
      }));
  }
  // Repaint the metric cards from the current (possibly re-fetched) data.
  function paintMetrics() {
    const host = $('#emp-metrics', el);
    if (!host) return;
    const withAssets = summary ? summary.withAssets : items.filter((x) => x.activeAssetCount > 0).length;
    const coverage = total ? Math.round((withAssets / total) * 1000) / 10 : 0;
    const inactive = summary ? summary.inactive : items.filter((x) => x.status === 'Inactive').length;
    const toRecover = summary ? summary.inactiveWithAssets : items.filter((x) => x.status === 'Inactive' && x.activeAssetCount > 0).length;
    const activeCount = summary ? summary.active : (total - inactive);
    host.innerHTML = `
      <div class="grid grid-4" style="margin-bottom:20px">
        <div class="card card-pad metric">
          <div class="metric-top"><h3 class="card-title">${esc(t('common.totalEmployees'))}</h3>${iconChip('group', 'indigo')}</div>
          <div class="metric-value">${total.toLocaleString()}</div>
        </div>
        <div class="card card-pad metric">
          <div class="metric-top"><h3 class="card-title">${esc(t('common.withActiveAssets'))}</h3>${iconChip('devices', 'blue')}</div>
          <div class="metric-value">${withAssets.toLocaleString()}</div>
          <div class="metric-trend trend-flat">${coverage}% ${esc(t('common.coverage'))}</div>
        </div>
        <div class="card card-pad metric">
          <div class="metric-top"><h3 class="card-title">${esc(t('common.active'))}</h3>${iconChip('how_to_reg', 'emerald')}</div>
          <div class="metric-value">${activeCount.toLocaleString()}</div>
        </div>
        <div class="card card-pad metric">
          <div class="metric-top"><h3 class="card-title">${esc(t('common.inactive'))}</h3>${iconChip('person_off', 'rose')}</div>
          <div class="metric-value">${inactive.toLocaleString()}</div>
          <div class="metric-trend ${toRecover ? 'trend-down' : 'trend-flat'}">${toRecover ? esc(t('common.assetsToRecover')) : '—'}</div>
        </div>
      </div>`;
  }

  // Repaint the active-filter chips (its clear buttons are re-bound here because
  // an in-place search rebuilds this region).
  function paintChips() {
    const host = $('#emp-chips', el);
    if (!host) return;
    const chips = [];
    csvList(state.status).forEach((s) => chips.push({ key: 'status', value: s, label: `${t('common.status')}: ${s}` }));
    csvList(state.department).forEach((d) => chips.push({ key: 'department', value: d, label: `${t('emp.colDepartment')}: ${d}` }));
    csvList(state.companyId).forEach((c) => chips.push({ key: 'companyId', value: c, label: `${t('co.field')}: ${Companies.nameOf(c)}` }));
    if (state.search) chips.push({ key: 'search', label: `${t('common.search')}: ${state.search}` });
    host.innerHTML = chips.length ? `<div class="filter-chips"><strong>${esc(t('emp.activeFilters'))}</strong>
      ${chips.map((c) => `<span class="chip">${esc(c.label)}
        <button type="button" data-clear="${esc(c.key)}" ${c.value != null ? `data-clear-val="${esc(c.value)}"` : ''}><span class="ms">close</span></button></span>`).join('')}
      <a href="#/employees">${esc(t('emp.clearAll'))}</a></div>` : '';
    host.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', () => {
      const next = cur();
      const key = b.dataset.clear;
      const val = b.dataset.clearVal;
      if (val != null && ['status', 'department', 'companyId'].includes(key)) {
        next[key] = csvList(next[key]).filter((x) => x !== val).join(',');
      } else {
        next[key] = '';
      }
      next.page = 1;
      setHash(next);
    }));
  }

  paintMetrics();
  paintChips();
  renderPage();

  // Search updates results IN PLACE — the <input> is never re-created, so the
  // mobile keyboard stays up. The URL is synced with replaceState (no routing).
  async function applySearchInPlace(term) {
    if (term === state.search) return;
    state.search = term;
    state.page = 1;
    try {
      await loadData();
    } catch {
      return; // leave the previous results on a failed fetch
    }
    if (isStaleView(el)) return;
    const p = new URLSearchParams();
    Object.entries(cur()).forEach(([k, v]) => {
      if (v && !(k === 'page' && v === '1')) p.set(k, v);
    });
    history.replaceState(null, '', '#/employees' + (p.toString() ? '?' + p.toString() : ''));
    paintMetrics();
    paintChips();
    renderPage();
  }
  const searchInput = $('#emp-search', el);
  if (searchInput) {
    let searchTimer;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => applySearchInPlace(searchInput.value.trim()), 400);
    });
  }

  mountMultiSelects($('#emp-filters', el), {
    status: (vals) => setHash({ ...cur(), status: vals.join(','), page: 1 }),
    department: (vals) => setHash({ ...cur(), department: vals.join(','), page: 1 }),
    companyId: (vals) => setHash({ ...cur(), companyId: vals.join(','), page: 1 }),
  });
  empCols.mountGear($('#emp-filters', el));
  if (canCreate) {
    $('#emp-new', el)?.addEventListener('click', () => employeeForm(null, () => setHash(cur())));
  }
  if (canOnboard) {
    $('#emp-onboard', el)?.addEventListener('click', () => openOnboardWizard(null));
  }
  bindView(el, (e) => {
    if (e.target.closest('.msel')) return;
    const btn = e.target.closest('button');
    if (btn && btn.dataset.sort) {
      const next = tableSortToggle({ sort: sortKey, order: sortOrder }, btn.dataset.sort);
      tableSortSave('itacm_emp_sort', next.sort, next.order);
      setHash({ ...cur(), sort: next.sort, order: next.order, page: 1 });
      return;
    }
    if (btn && btn.dataset.edit) {
      if (!canUpdate) return;
      employeeForm(items.find((x) => x.id === btn.dataset.edit), () => setHash(cur()));
      return;
    }
    if (btn && btn.dataset.assets) {
      showEmployeeDetail(items.find((x) => x.id === btn.dataset.assets));
      return;
    }
    const row = e.target.closest('tr.emp-row, .m-emp-card');
    if (row) showEmployeeDetail(items.find((x) => x.id === row.dataset.open));
  });

  // #/employees?offboard=<id> — deep link used after an HR offboard ticket is
  // approved on the dashboard, so IT lands on the checklist instead of having
  // to find the person again. Consumed once: the param is stripped afterwards.
  if (params.profile && /^[0-9a-f-]{36}$/i.test(params.profile)) {
    const employee=await api('/employees/'+params.profile);
    if(!isStaleView(el))await showEmployeeDetail(employee);
  }
  if (params.offboard && canUpdate) {
    const targetId = params.offboard;
    history.replaceState(null, '', '#/employees');
    try {
      const emp = await api(`/employees/${encodeURIComponent(targetId)}`);
      await openOffboardWizard(emp);
    } catch (err) {
      toast(err.message, 'error');
    }
  }
};

/* Employee detail: assigned assets + handover receipts + form regeneration. */
/** Onboard is only offered within 7 days of the employee record being created. */
function empOnboardWindowOpen(emp) {
  const raw = emp && emp.createdAt;
  if (!raw) return false;
  const created = new Date(raw);
  if (Number.isNaN(created.getTime())) return false;
  return (Date.now() - created.getTime()) <= 7 * 24 * 60 * 60 * 1000;
}

/** Toast / alert after POST grant-access — never claim email sent unless emailStatus === 'sent'. */
function reportPortalGrantResult(r) {
  if (!r) return;
  // A directory-backed account has no password to hand over: the person signs in
  // with the one they already use for the domain. Saying so is the whole point —
  // otherwise the admin waits for a temp password that is never coming.
  if (r.directory) {
    if (r.emailStatus === 'sent') toast(t('emp.grantSentDirectory'), 'success');
    else {
      openModal({
        title: t('emp.portalCreated'),
        stack: true,
        body: `<div class="notice notice-emerald" style="margin-bottom:14px"><span class="ms">domain</span> ${esc(t('emp.grantDirectory'))}</div>
          <p class="cell-sub" style="margin:0">${esc((r.user && r.user.email) || '')}</p>`,
        foot: `<button class="btn btn-primary" data-close>${esc(t('common.ok'))}</button>`,
      });
    }
    return true;
  }
  if (r.emailStatus === 'sent') {
    toast(t('emp.grantSent'), 'success');
    return;
  }
  const email = (r.user && r.user.email) || '';
  if (r.tempPassword) {
    const why = r.emailError
      || (r.emailStatus === 'failed'
        ? (t('emp.grantEmailFailed') || 'Email could not be sent.')
        : (t('emp.grantSmtpOff') || 'SMTP is not configured.'));
    showPortalCredentials({ why, email, password: r.tempPassword });
    toast(t('emp.portalNoEmail'), 'warning');
    return true;
  }
  toast(r.emailError || t('emp.portalNoEmail'), 'warning');
}

/**
 * One-time credentials shown in a styled modal (replaces window.alert).
 * `title` lets a different caller relabel it — the IT-user flow reuses this
 * dialog but is not creating a Portal login. Omitted, the portal wording stands.
 */
function showPortalCredentials({ why, email, password, title }) {
  openModal({
    title: title || t('emp.portalCreated'),
    stack: true,
    body: `
      ${why ? `<div class="notice notice-amber" style="margin-bottom:14px"><span class="ms">warning</span> ${esc(why)}</div>` : ''}
      <p class="cell-sub" style="margin:0 0 10px">${esc(t('emp.credShareOnce'))}</p>
      <div class="table-wrap" style="border:1px solid var(--outline-variant);border-radius:var(--radius-lg)">
        <table class="data"><tbody>
          <tr><td class="cell-sub" style="width:120px">${esc(t('emp.emailLabel'))}</td>
              <td class="mono" style="user-select:all">${esc(email)}</td></tr>
          <tr><td class="cell-sub">${esc(t('emp.tempPassword'))}</td>
              <td class="mono" style="user-select:all">${esc(password)}</td></tr>
        </tbody></table>
      </div>`,
    foot: `
      <button class="btn btn-outline" id="pc-copy"><span class="ms">content_copy</span> ${esc(t('emp.copyPassword'))}</button>
      <button class="btn btn-primary" data-close>${esc(t('common.ok'))}</button>`,
    onMount(overlay) {
      const btn = $('#pc-copy', overlay);
      if (btn) btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(password);
          toast(t('emp.passwordCopied'), 'success');
        } catch { /* clipboard blocked — user can select the value manually */ }
      });
    },
  });
}

async function showEmployeeDetail(emp, stacked = false) {
  if (!emp) return;
  // Refresh so hasPortalAccess (and other detail-only fields) are current.
  try {
    emp = await api(`/employees/${encodeURIComponent(emp.id)}`);
  } catch (err) {
    if (stacked) return toast(err.message, 'error');
    // A directory row can still be shown when its refreshed details are unavailable.
  }
  const canEdit = Auth.canIam('employee', 'update') || Auth.canIam('employee', 'manage');
  // Explicit detail toggles — manage does NOT imply these (same as export).
  const canViewInventory = Auth.canIam('employee', 'view_inventory');
  const canViewHistory = Auth.canIam('employee', 'view_history');
  const canViewHandover = Auth.canIam('employee', 'view_handover');
  // Print a fresh form for currently assigned assets/lines (not a past receipt reprint)
  const canGenerateForm = Auth.canIam('handover', 'create');
  const canReprintForm = Auth.canIam('handover', 'read') || canViewHandover;
  // Assign actions come from the TARGET resource matrix (not employee.*):
  //   license:assign → Assign / Revoke software
  //   line:assign    → Assign / Unassign mobile line
  //   asset:unassign → Return device
  const canAssignSoftware = Auth.canIamOp('license', 'assign');
  const canAssignLine = Auth.canIamOp('line', 'assign');
  const canUnassignLine = Auth.canIam('line', 'unassign') || Auth.canIam('line', 'manage');
  const canReturnAsset = Auth.canIamOp('asset', 'unassign');
  const canReadContracts = Auth.canIamOp('contract', 'read');
  // Zimmet / handover archive — separate from general document:* (licenses, contracts, …)
  const canReadDocs = Auth.canIam('handover_document', 'read');
  const canDownloadDocs = Auth.canIam('handover_document', 'download');
  const canUploadDocs = Auth.canIam('handover_document', 'upload') && canViewHandover;
  const canDelDoc = Auth.canIam('handover_document', 'delete');
  const canSeeDocsTab = canViewHandover && (canReadDocs || canDownloadDocs || canUploadDocs);
  const unavailable = new Set();
  const missing = key => () => { unavailable.add(key); return []; };
  const canOnboard = Auth.canIamOp('onboarding','read');
  const canOpenDevice = !stacked && Auth.canIamOp('asset','read');
  const tagLink = asset => canOpenDevice
    ? `<button type="button" class="p360-link" data-device="${esc(asset.id)}">${esc(asset.assetTag)} ↗</button>`
    : esc(asset.assetTag);
  // Soft-fail every nested call — missing perms must not block opening the profile card.
  let inventoryIncomplete = false;
  const missingInventory = (key, fallback) => () => {
    inventoryIncomplete = true;
    unavailable.add(key);
    return fallback;
  };
  const [assetsRes, infraRes, receipts, allSoftware, history, documents, lines, ownedContracts, scheduled, receiptStates] = await Promise.all([
    canViewInventory
      ? api(`/assets?employeeId=${encodeURIComponent(emp.id)}&status=Assigned&limit=500`).catch(missingInventory('emp.assignedAssets', {items:[]}))
      : Promise.resolve({ items: [] }),
    canViewInventory
      ? api(`/assets?responsibleEmployeeId=${encodeURIComponent(emp.id)}&categories=Network,Server&limit=500`).catch(missingInventory('emp.infraResponsible', {items:[]}))
      : Promise.resolve({ items: [] }),
    canViewHandover
      ? api(`/handovers?employeeId=${encodeURIComponent(emp.id)}&limit=20`).catch(missing('emp.handoverReceipts'))
      : Promise.resolve([]),
    canViewInventory
      ? api(`/licenses/assignments?employeeId=${encodeURIComponent(emp.id)}&includeRevoked=true`).catch(missingInventory('emp.offboardSoftware', []))
      : Promise.resolve([]),
    canViewHistory
      ? api(`/employees/${encodeURIComponent(emp.id)}/history?limit=50`).catch(missing('common.history'))
      : Promise.resolve([]),
    (canSeeDocsTab && canReadDocs)
      ? api(`/employees/${encodeURIComponent(emp.id)}/documents`).catch(missing('common.documents'))
      : Promise.resolve([]),
    canViewInventory
      ? api(`/lines?employeeId=${encodeURIComponent(emp.id)}`).catch(missingInventory('emp.mobileLines', []))
      : Promise.resolve([]),
    canReadContracts
      ? api(`/contracts?ownerEmployeeId=${encodeURIComponent(emp.id)}`).catch(missing('emp.ownedContracts'))
      : Promise.resolve([]),
    canOnboard
      ? api(`/onboardings?employeeId=${encodeURIComponent(emp.id)}&status=scheduled`).catch(missing('emp.onboardScheduled'))
      : [],
    canViewHandover && canViewInventory
      ? api(`/employees/${encodeURIComponent(emp.id)}/receipt-status`).catch(missing('emp.handoverReceipts')) : [],
  ]);
  inventoryIncomplete ||= assetsRes.total > assetsRes.items.length || infraRes.total > infraRes.items.length;
  const assets = (assetsRes && assetsRes.items) || [];
  const infra = (infraRes && infraRes.items) || [];
  const software = (allSoftware || []).filter((s) => !s.revokedAt);
  const contracts = ownedContracts || [];

  // Merge device + software + mobile-line events into one activity timeline.
  const swEvents = [];
  allSoftware.forEach((s) => {
    swEvents.push({ ts: s.assignedAt, type: 'software_assigned', label: s.softwareName, by: s.assignedByName, kind: 'software' });
    if (s.revokedAt) swEvents.push({ ts: s.revokedAt, type: 'software_revoked', label: s.softwareName, by: s.revokedByName || '', kind: 'software' });
  });
  const timeline = [
    ...history.map((h) => ({
      ts: h.timestamp,
      ref: h.kind === 'receipt' ? 'HF-'+h.id.slice(0,8).toUpperCase() : null,
      type: h.actionType,
      label: h.label || h.assetTag,
      by: h.changedByName,
      notes: h.notes,
      kind: h.kind || 'device',
    })),
    ...swEvents,
  ].sort((a, b) => new Date(b.ts) - new Date(a.ts));
  const fmtKB = (n) => (n >= 1024 * 1024 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  const ASSET_GETTERS = {
    assetTag: (a) => a.assetTag,
    brand: (a) => `${a.brand || ''} ${a.model || ''}`.trim(),
    serialNumber: (a) => a.serialNumber,
    category: (a) => a.category,
    location: (a) => a.location || '',
    _tie: (a) => a.assetTag,
  };
  const LINE_GETTERS = {
    phone: (l) => l.phoneNumber,
    operator: (l) => l.operator || '',
    plan: (l) => l.plan || '',
    sim: (l) => l.simSerial || '',
    _tie: (l) => l.phoneNumber,
  };
  let detailSort = {
    assets: tableSortLoad('itacm_emp_detail_assets', new Set(['assetTag', 'brand', 'serialNumber', 'category']), { sort: 'assetTag', order: 'asc' }),
    infra: tableSortLoad('itacm_emp_detail_infra', new Set(['assetTag', 'brand', 'location', 'category']), { sort: 'assetTag', order: 'asc' }),
    lines: tableSortLoad('itacm_emp_detail_lines', new Set(['phone', 'operator', 'plan', 'sim']), { sort: 'phone', order: 'asc' }),
  };

  let assetSearch = '';
  function renderAssignedAssetsHtml() {
    const st = detailSort.assets;
    const th = (k, lab) => tableSortTh(k, lab, { sort: st.sort, order: st.order, scope: 'assets' });
    if (!assets.length) return `<div class="cell-sub" style="margin-bottom:16px">${esc(t(unavailable.has('emp.assignedAssets') ? 'common.error' : 'emp.noAssets'))}</div>`;
    const matching = assetSearch ? assets.filter(a => [a.assetTag,a.brand,a.model,a.serialNumber,a.category]
      .join(' ').toLowerCase().includes(assetSearch)) : assets;
    if (!matching.length) return `<p role="status">${esc(t('common.noResults'))}</p>`;
    const rows = tableSortBy(matching, st.sort, st.order, ASSET_GETTERS);
    return `<div class="table-wrap" style="margin-bottom:18px;border:1px solid var(--outline-variant);border-radius:var(--radius-lg)">
        <table class="data">
          <thead><tr>${th('assetTag', t('hw.colAssetId') || 'Asset Tag')}${th('brand', t('hw.colBrandModel') || 'Brand & Model')}${th('serialNumber', t('hw.colSerial') || 'Serial No')}${th('category', t('emp.colCategory') || 'Category')}${canReturnAsset ? '<th style="text-align:right"></th>' : ''}</tr></thead>
          <tbody>
            ${rows.map((a) => `
            <tr>
              <td class="mono">${tagLink(a)}${Verification.receiptBadge(receiptStates,a.id)}</td>
              <td><div style="display:flex;align-items:center;gap:8px">
                <span class="ms" style="color:var(--on-surface-variant)">${catIcon(a.category)}</span>
                <span class="cell-title">${esc(a.brand)} ${esc(a.model)}</span></div></td>
              <td class="mono">${esc(a.serialNumber)}</td>
              <td class="cell-sub">${esc(a.category)}</td>
              ${canReturnAsset ? `<td class="actions">
                <button class="btn btn-outline btn-sm" data-return-asset="${esc(a.id)}">
                  <span class="ms">undo</span> ${esc(t('common.return'))}</button></td>` : ''}
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function renderInfraHtml() {
    const st = detailSort.infra;
    const th = (k, lab) => tableSortTh(k, lab, { sort: st.sort, order: st.order, scope: 'infra' });
    if (!infra.length) return `<div class="cell-sub" style="margin-bottom:16px">${esc(t(unavailable.has('emp.infraResponsible') ? 'common.error' : 'emp.noInfra'))}</div>`;
    const rows = tableSortBy(infra, st.sort, st.order, ASSET_GETTERS);
    return `<div class="table-wrap" style="margin-bottom:18px;border:1px solid var(--outline-variant);border-radius:var(--radius-lg)">
        <table class="data">
          <thead><tr>${th('assetTag', t('hw.colAssetId') || 'Asset Tag')}${th('brand', t('emp.colDevice') || 'Device')}${th('location', t('network.colLocation') || 'Location')}${th('category', t('emp.colCategory') || 'Category')}</tr></thead>
          <tbody>
            ${rows.map((a) => `
            <tr>
              <td class="mono">${tagLink(a)}</td>
              <td><div style="display:flex;align-items:center;gap:8px">
                <span class="ms" style="color:var(--on-surface-variant)">${catIcon(a.category)}</span>
                <span class="cell-title">${esc(a.brand)} ${esc(a.model)}</span></div></td>
              <td>${esc(a.location || '—')}</td>
              <td class="cell-sub">${esc(a.category)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function renderLinesHtml() {
    const st = detailSort.lines;
    const th = (k, lab) => tableSortTh(k, lab, { sort: st.sort, order: st.order, scope: 'lines' });
    if (!lines.length) return `<div class="cell-sub" style="margin-bottom:16px">${esc(t(unavailable.has('emp.mobileLines') ? 'common.error' : 'emp.noLines'))}</div>`;
    const rows = tableSortBy(lines, st.sort, st.order, LINE_GETTERS);
    return `<div class="table-wrap" style="margin-bottom:18px;border:1px solid var(--outline-variant);border-radius:var(--radius-lg)">
        <table class="data">
          <thead><tr>${th('phone', t('lines.phone'))}${th('operator', t('lines.operator'))}${th('plan', t('lines.plan'))}${th('sim', t('lines.sim'))}${(canAssignLine || canUnassignLine) ? '<th style="text-align:right"></th>' : ''}</tr></thead>
          <tbody>
            ${rows.map((l) => `
            <tr>
              <td class="mono cell-title">${esc(l.phoneNumber)}${Verification.receiptBadge(receiptStates,l.id)}</td>
              <td>${esc(l.operator || '—')}</td>
              <td class="cell-sub">${esc(l.plan || '—')}</td>
              <td class="mono cell-sub">${esc(l.simSerial || '—')}</td>
              ${canUnassignLine ? `<td class="actions">
                <button class="btn btn-outline btn-sm" data-return-line="${esc(l.id)}">
                  <span class="ms">undo</span> ${esc(t('emp.unassign'))}</button></td>` : (canAssignLine ? '<td></td>' : '')}
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  const canTickets = AppConfig.ticketingEnabled && Auth.canIam('ticket','read');
  const canCost = canViewInventory && (Auth.canIam('asset','view_confidential') || Auth.can('canViewAssetCosts'));
  const cost = assets.reduce((n,x)=>n+(Number(x.cost)||0),0);
  const info = (label,value) => `<div><span class="cell-sub">${esc(label)}</span><strong>${esc(value || '—')}</strong></div>`;
  function exportInventory(){
    const identity = [emp.fullName, emp.email, emp.department, emp.teamName, emp.effectiveManager?.fullName];
    const header = ['emp.colEmployee','hr.email','hr.department','ws.teams','hr.manager',
      'hr.type','asset.f.assetTag','emp.offboardColItem','asset.f.serial','ws.details'].map(k => t(k));
    if (canCost) header.push(t('ws.value') + ' (' + appCurrency() + ')');
    const row = (kind, tag, item, serial, details, cost = '') =>
      [...identity, t(kind), tag, item, serial, details, ...(canCost ? [cost] : [])];
    const rows = [
      header,
      ...assets.map(x=>row('emp.offboardAssets',x.assetTag,[x.brand,x.model].filter(Boolean).join(' '),x.serialNumber,x.location,x.cost)),
      ...infra.map(x=>row('emp.offboardInfra',x.assetTag,[x.brand,x.model].filter(Boolean).join(' '),x.serialNumber,x.location,x.cost)),
      ...lines.map(x=>row('emp.offboardLines','',x.phoneNumber,'',[x.operator,x.plan].filter(Boolean).join(' · '))),
      ...software.map(x=>row('emp.offboardSoftware','',x.softwareName,'',fmtDate(x.assignedAt)))
    ];
    if (rows.length === 1) rows.push(row('common.noResults','','','',''));
    const text=rows.map(row=>row.map(v=>'"'+csvCell(v).replace(/"/g,'""')+'"').join(';')).join('\r\n');
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/csv;charset=utf-8'}));
    a.download='inventory-'+emp.id+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  const pending = receipts.filter(h=>h.ackPending).length;
  const profileCards = canViewInventory ? Profile360.cards([
    {symbol:'devices',label:t('emp.assignedAssets'),value:unavailable.has('emp.assignedAssets') ? null : (assetsRes.total ?? assets.length),action:'emp-assigned-assets'},
    {symbol:'dns',label:t('emp.infraResponsible'),value:unavailable.has('emp.infraResponsible') ? null : (infraRes.total ?? infra.length),action:'emp-infra-assets'},
    {symbol:'vpn_key',label:t('emp.offboardSoftware'),value:unavailable.has('emp.offboardSoftware') ? null : (software.length),action:'emp-software'},
    {symbol:'sim_card',label:t('emp.mobileLines'),value:unavailable.has('emp.mobileLines') ? null : (lines.length),action:'emp-lines-table'},
  ]) : '';
  const tabs = Profile360.tabs('employee', [
    ['overview','dashboard',t('common.overview')],
    canTickets && ['tickets','support_agent',t('tk.filterOpen')],
    canViewHistory && ['history','history',t('common.history')],
    canViewHandover && ['documents','folder_open',t('common.documents'),pending||null]
  ]);
  openModal({
    title: `${t('emp.colEmployee')} 360° · ${emp.fullName}`,
    wide: true, drawer: true, stack: stacked,
    body: `<div class="p360 p360-person">
      ${Profile360.hero({photo:emp.entraPhoto,initials:initials(emp.fullName),title:emp.fullName,type:t('emp.colEmployee'),
        tag:String(emp.id).slice(0,8).toUpperCase(),status:emp.status,vip:emp.vip,
        meta:[emp.title,emp.email,emp.entraOffice,(Companies.isMulti() && (emp.companyName || Companies.nameOf(emp.companyId))) || emp.entraCompany]})}
      ${profileCards}
      ${emp.entraProducts ? '<div class="ws-profile">'+info('Microsoft Entra ID',t('int.st.on'))+info('Microsoft 365',emp.entraProducts.join(' · ')||'—')+'</div>':''}
      <div class="ws-profile">
        ${info(t('hr.department'),[emp.department,emp.teamName].filter(Boolean).join(' · '))}
        ${info(t('hr.manager'),emp.effectiveManager?.fullName)}
        ${canCost && !inventoryIncomplete && assets.length && assets.every(x=>x.cost!=null) && !(assetsRes.total>assets.length)?info(t('ws.value'),fmtMoney(cost)):''}
        ${canViewInventory && Auth.canIamOp('employee','export') && !inventoryIncomplete ? `<button class="btn btn-outline" id="ws-export"><span class="ms">download</span> CSV</button>`:''}
        ${canViewInventory && inventoryIncomplete ? `<div class="cell-sub" role="status">${esc(t('emp.partialList'))}</div>` : ''}
      </div>
      ${unavailable.size ? `<div role="status" class="p360-warning">${esc(t('common.error'))} · ${esc([...unavailable].map(k=>t(k)).join(' · '))}</div>` : ''}
      ${scheduled.map(o=>`<button type="button" data-planned="${esc(o.id)}" class="p360-plan">
        <span class="ms">event_available</span>${esc(t('emp.onboardScheduled'))} · ${esc(fmtDate(o.startDate))}
        <span>${esc(t('emp.itemsDot').replace('{n}',o.itemCount))} ↗</span></button>`).join('')}
      ${tabs}
      ${canTickets?'<div id="tab-tickets"><div id="ws-tickets"></div></div>':''}
      <div id="tab-overview">
      ${!canViewInventory ? `
        <div class="cell-sub" style="margin-bottom:12px">${esc(t("emp.inventoryHidden"))}</div>
      ` : `
      <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--on-surface-variant);margin:0 0 8px">
        ${esc(t('emp.assignedAssets'))} (${unavailable.has('emp.assignedAssets') ? '—' : assets.length})</h3>
      ${assets.length > 5 ? `<label class="p360-search"><span class="ms" aria-hidden="true">search</span>
        <input type="search" aria-label="${esc(t('common.search'))}" placeholder="${esc(t('hw.colAssetId'))} · ${esc(t('hw.colBrandModel'))} · ${esc(t('hw.colSerial'))}"></label>` : ''}
      <div id="emp-assigned-assets">${renderAssignedAssetsHtml()}</div>
      `}

      ${canViewInventory ? `
      <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--on-surface-variant);margin:0 0 8px">
        ${esc(t('emp.infraResponsible'))} (${unavailable.has('emp.infraResponsible') ? '—' : infra.length})</h3>
      <div id="emp-infra-assets">${renderInfraHtml()}</div>

      <div id="emp-software" style="display:flex;align-items:center;justify-content:space-between;margin:0 0 8px">
        <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--on-surface-variant);margin:0">
          ${esc(t('emp.assignedSoftware'))} (${unavailable.has('emp.offboardSoftware') ? '—' : software.length})</h3>
        ${canAssignSoftware ? `<button class="btn btn-outline btn-sm" id="emp-assign-sw"><span class="ms">add</span> ${esc(t('emp.assignSoftware'))}</button>` : ''}
      </div>
      ${software.length === 0 ? `<div class="cell-sub" style="margin-bottom:16px">${esc(t(unavailable.has('emp.offboardSoftware') ? 'common.error' : 'emp.noSoftware'))}</div>` : `
      <div style="margin-bottom:18px">
        ${software.map((s) => `
        <div class="history-item" style="justify-content:space-between">
          <span><span class="ms" style="color:var(--on-surface-variant);margin-right:8px">vpn_key</span>
            <strong>${esc(s.softwareName)}</strong></span>
          <span class="cell-sub">${fmtDate(s.assignedAt)} • ${t('common.by')} ${esc(s.assignedByName || '—')}</span>
          ${canAssignSoftware ? `<button class="btn btn-outline btn-sm" data-revoke-sw="${esc(s.id)}">${esc(t('common.revoke'))}</button>` : ''}
        </div>`).join('')}
      </div>`}

      <div style="display:flex;align-items:center;justify-content:space-between;margin:0 0 8px">
        <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--on-surface-variant);margin:0">
          ${esc(t('emp.mobileLines'))} (${unavailable.has('emp.mobileLines') ? '—' : lines.length})</h3>
        ${canAssignLine ? `<button class="btn btn-outline btn-sm" id="emp-assign-line"><span class="ms">add</span> ${esc(t('emp.assignLine'))}</button>` : ''}
      </div>
      <div id="emp-lines-table">${renderLinesHtml()}</div>
      ` : ''}

      ${canReadContracts && contracts.length ? `
      <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--on-surface-variant);margin:0 0 8px">
        ${esc(t('emp.ownedContracts'))} (${contracts.length})</h3>
      <div class="table-wrap" style="margin-bottom:18px;border:1px solid var(--outline-variant);border-radius:var(--radius-lg)">
        <table class="data">
          <thead><tr><th>${esc(t('providers.tabContracts') || 'Contract')}</th><th>${esc(t('providers.tabProviders') || 'Provider')}</th><th>${esc(t('common.status') || 'Status')}</th><th style="text-align:right"></th></tr></thead>
          <tbody>
            ${contracts.map((c) => `
            <tr>
              <td><div class="cell-title">${esc(c.title)}</div>${c.contractNumber ? `<div class="cell-sub mono">${esc(c.contractNumber)}</div>` : ''}</td>
              <td>${esc(c.providerName || '—')}</td>
              <td>${badge(c.status)}</td>
              <td class="actions">
                <a class="btn btn-outline btn-sm" href="#/providers?tab=contracts&contractId=${esc(c.id)}">
                  <span class="ms">description</span> ${esc(t('emp.viewContract'))}</a>
              </td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>` : ''}


      </div>
      ${canViewHistory ? `
      <div id="tab-history">
        <div class="cell-sub" style="margin-bottom:10px">${esc(t('emp.historyHint'))}</div>
        ${timeline.length === 0 ? `<div class="table-empty">${esc(t('emp.noHistory'))}</div>` :
          `<div style="max-height:340px;overflow-y:auto">` +
          timeline.map((ev) => `
          <div class="history-item ${ev.ref?'history-receipt':''}" style="flex-wrap:wrap">
            <span class="when">${fmtDateTime(ev.ts)}</span>
            <span>${ev.ref
              ? ev.type==='disputed' ? `<span class="pill pill-rose">${esc(Verification.label('dispute'))}</span>`
              : `<span class="pill pill-emerald"><span class="ms ms-sm">verified</span> ${esc(t('vf.accepted'))}</span>`
              : ev.kind === 'software'
              ? `<span class="pill ${ev.type === 'software_revoked' ? 'pill-rose' : 'pill-indigo'}"><span class="ms ms-sm">vpn_key</span> ${esc(ev.type === 'software_revoked' ? t('emp.swRevoked') : t('emp.swAssigned'))}</span>`
              : ev.kind === 'line'
                ? `<span class="pill ${ev.type === 'line_unassigned' ? 'pill-rose' : 'pill-blue'}"><span class="ms ms-sm">sim_card</span> ${esc(ev.type === 'line_unassigned' ? t('emp.lineReturned') : t('emp.lineAssigned'))}</span>`
                : Profile360.event(ev.type)}</span>
            <span class="mono">${esc(ev.label)}</span>
            ${ev.ref ? `<small class="cell-sub">${esc(ev.ref)}</small>` : ''}
            <span class="cell-sub">${t('common.by')} ${esc(ev.by || '—')}</span>
            ${ev.notes ? `<span class="cell-sub" style="flex-basis:100%;padding-left:2px">↳ ${esc(ev.notes)}</span>` : ''}
          </div>`).join('') + '</div>'}
      </div>` : ''}

      ${canViewHandover ? `<div id="tab-documents">
      ${pending ? `<span class="pill pill-amber">${esc(t('ch.status.pending_approval'))} · ${pending}</span>` : ''}
      ${!unavailable.has('emp.handoverReceipts') ? `
      <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--on-surface-variant);margin:0 0 8px">
        ${esc(t('emp.handoverReceipts'))} (${receipts.length})</h3>
      ${receipts.length === 0 ? `<div class="cell-sub">${esc(t('emp.noReceipts'))}</div>` :
        receipts.map((h) => `
        <div class="history-item" style="justify-content:space-between">
          <span class="when">${fmtDateTime(h.transactionDate)}</span>
          <span>${(t('emp.itemsDot')||'{n} item(s)').replace('{n}', (h.items || []).length)} • <span class="cell-sub">HF-${esc(String(h.id).slice(0,8).toUpperCase())}</span></span>
          ${h.parts?.length?h.parts.map(p=>`<div><strong>${esc(p.tag)}</strong> · ${p.disputedAt?`<a href="#/handover?verification=1&dispute=${p.id}" class="pill pill-rose">${esc(t('vf.dispute'))} ↗</a> ${esc(p.reason)}`:esc(t(p.reclaimedAt?'vf.returned':p.ackAt?'vf.accepted':'vf.pending'))}</div>`).join(''):
            h.reclaimedAt ? `<span class="pill pill-blue">${esc(t('vf.returned'))} · ${fmtDateTime(h.reclaimedAt)}</span>` :
            h.acknowledged ? `<span class="pill pill-emerald">${esc(t('vf.accepted'))}</span><span class="cell-sub">${fmtDateTime(h.ackAt)}</span>`
            : h.disputedAt ? `<span class="pill pill-rose">${esc(Verification.label('dispute'))}</span>
              <span class="cell-sub" style="overflow-wrap:anywhere">${fmtDateTime(h.disputedAt)} · ${esc(h.disputeReason)}</span>
              ${Auth.canIam('handover','update')?`<a class="btn btn-outline btn-sm" href="#/handover?verification=1&dispute=${h.id}">${esc(t('vf.desk'))} ↗</a>`:''}`
            : h.ackPending ? `<span class="pill pill-amber">${esc(t('ch.status.pending_approval'))}</span>` : ''}
          ${Auth.canIam('handover','read')&&(h.acknowledged||h.parts?.some(p=>p.ackAt))?`<button class="btn btn-outline btn-sm" data-evidence="${h.id}"><span class="ms">verified</span> ${esc(t('vf.accepted'))} · PDF</button>`:''}
          ${canReprintForm ? `<button class="btn btn-outline btn-sm" data-reprint="${esc(h.id)}"><span class="ms">print</span> ${esc(t('emp.reprintForm'))}</button>` : ''}
        </div>`).join('')}
      ` : ''}

      ${canSeeDocsTab && !unavailable.has('common.documents') ? `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
          <div class="cell-sub">${esc(t("emp.docsHint"))}</div>
          ${canUploadDocs ? `<button class="btn btn-primary btn-sm" id="doc-upload-btn"><span class="ms">upload_file</span> ${esc(t('emp.uploadScan'))}</button>` : ''}
        </div>
        <input type="file" id="doc-file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp" class="hidden">
        ${!canReadDocs
          ? `<div class="table-empty">${esc(t('emp.docsNoPerm'))}</div>`
          : documents.length === 0
            ? `<div class="table-empty">${esc(t('emp.noDocs'))}</div>`
            : `
        <div class="table-wrap" style="border:1px solid var(--outline-variant);border-radius:var(--radius-lg)"><table class="data">
          <thead><tr><th>${esc(t('emp.docColName'))}</th><th>${esc(t('emp.docColType'))}</th><th>${esc(t('emp.docColSize'))}</th><th>${esc(t('emp.docColAdded'))}</th><th style="text-align:right"></th></tr></thead>
          <tbody>
            ${documents.map((d) => `
            <tr>
              <td>${docFileLabel(d, { canDownload: canDownloadDocs, viewAttr: 'data-doc-view' })}</td>
              <td>${d.kind === 'legacy_zimmet' ? `<span class="pill pill-slate">${esc(t('emp.importedForm'))}</span>` : d.kind === 'scan' ? `<span class="pill pill-emerald">${esc(t('emp.signedScan'))}</span>` : `<span class="pill pill-indigo">${esc(t('emp.generated'))}</span>`}</td>
              <td class="cell-sub">${fmtKB(d.byteSize || 0)}</td>
              <td class="cell-sub">${fmtDateTime(d.createdAt)}${d.uploadedByName ? ' • ' + esc(d.uploadedByName) : ''}</td>
              <td class="actions">
                ${docRowActions(d, { canDownload: canDownloadDocs, canDel: canDelDoc, viewAttr: 'data-doc-view', dlAttr: 'data-doc-dl', delAttr: 'data-doc-del' })}
              </td>
            </tr>`).join('')}
          </tbody>
        </table></div>`}
      ` : ''}
      </div>` : ''}
      </div>
`,
    foot: `
      <button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
      ${canEdit && emp.status === 'Active' ? `
        ${Auth.canIam('onboarding','create') && !scheduled.length && empOnboardWindowOpen(emp) ? `<button class="btn btn-outline" id="emp-onboard-one"><span class="ms">event_available</span> ${esc(t('emp.onboard'))}</button>` : ''}
        <button class="btn btn-outline" id="emp-offboard"><span class="ms">person_off</span> ${esc(t('emp.offboard'))}</button>` : ''}
      ${emp.inviteOnboardingId && !emp.portalUserId && emp.status === 'Active'
          && Auth.canIamOp('onboarding','update') && Auth.canIam('user_management','create')
        ? `<button class="btn btn-outline" id="emp-invite"><span class="ms">outgoing_mail</span> ${esc(t('hr.invite'))}</button>` : ''}
      ${emp.portalUserId ? (Auth.canIam('user_management','update')
        ? (emp.hasPortalAccess || emp.status === 'Active' ? `<button class="btn btn-outline" id="emp-access-status"><span class="ms">${emp.hasPortalAccess?'pause_circle':'play_circle'}</span> ${esc(t(emp.hasPortalAccess?'ops.stop':'ops.start'))}</button>` : '')
        : `<small class="cell-sub">${esc(t('ops.locked'))}</small>`)
        : emp.hasPortalAccess === false && emp.email && emp.status === 'Active' && Auth.canIam('user_management','create')
          ? `<button class="btn btn-outline" id="emp-grant-access"><span class="ms">key</span> ${esc(t('emp.grantAccess'))}</button>` : ''}
      ${canGenerateForm && canViewInventory ? `<button class="btn btn-primary" id="emp-print-current" ${inventoryIncomplete || (!assets.length && !lines.length) ? 'disabled' : ''}>
        <span class="ms">print</span> ${esc(t('ws.currentForm'))}</button>` : ''}`,
    onMount(overlay) {
      $('#ws-export',overlay)?.addEventListener('click',exportInventory);
      Profile360.mount(overlay);
      Profile360.tickets($('#ws-tickets',overlay),'open=1&requesterEmployeeId='+encodeURIComponent(emp.id),'common.noResults');
      overlay.addEventListener('click', e=>{
        const device = e.target.closest('[data-device]');
        if (device && canOpenDevice) showAssetDetail(device.dataset.device,()=>showEmployeeDetail(emp),true);
        const plan = e.target.closest('[data-planned]');
        if (plan && canOnboard) openOnboardingDueModal({force:true,focusId:plan.dataset.planned,onDone:()=>showEmployeeDetail(emp)});
      });
      const refreshDetailSort = (scope) => {
        if (scope === 'assets') {
          const host = $('#emp-assigned-assets', overlay);
          if (host) host.innerHTML = renderAssignedAssetsHtml();
        } else if (scope === 'infra') {
          const host = $('#emp-infra-assets', overlay);
          if (host) host.innerHTML = renderInfraHtml();
        } else if (scope === 'lines') {
          const host = $('#emp-lines-table', overlay);
          if (host) host.innerHTML = renderLinesHtml();
        }
      };
      $('.p360-search input',overlay)?.addEventListener('input', e => {
        assetSearch = e.target.value.trim().toLowerCase();
        refreshDetailSort('assets');
      });
      overlay.addEventListener('click', (e) => {
        const b = e.target.closest('button.th-sort[data-sort-scope]');
        if (!b) return;
        e.preventDefault();
        e.stopPropagation();
        const scope = b.dataset.sortScope;
        const key = b.dataset.sort;
        if (!detailSort[scope]) return;
        detailSort[scope] = tableSortToggle(detailSort[scope], key);
        tableSortSave(`itacm_emp_detail_${scope}`, detailSort[scope].sort, detailSort[scope].order);
        refreshDetailSort(scope);
      });

      const obnBtn = $('#emp-onboard-one', overlay);
      if (obnBtn) obnBtn.addEventListener('click', () => {
        closeModal();
        openOnboardWizard(emp);
      });

      const obBtn = $('#emp-offboard', overlay);
      if (obBtn) obBtn.addEventListener('click', () => {
        closeModal();
        openOffboardWizard(emp);
      });

      // Provision (or re-provision) a self-service Portal login for this employee.
      $('#emp-invite', overlay)?.addEventListener('click', event => sendFirstLoginInvite(emp.inviteOnboardingId, event.currentTarget));
      const gaBtn = $('#emp-grant-access', overlay);
      if (gaBtn) gaBtn.addEventListener('click', () => {
        confirmModal(t('emp.grantConfirm'), async () => {
          gaBtn.disabled = true;
          try {
            const r = await api(`/employees/${encodeURIComponent(emp.id)}/grant-access`, { method: 'POST' });
            // Defer to a macrotask so confirmModal's own closeModal() (which runs
            // right after this callback) doesn't dismiss the credentials popup.
            setTimeout(() => {
              if (!reportPortalGrantResult(r)) showEmployeeDetail(emp);
            }, 0);
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            gaBtn.disabled = false;
          }
        });
      });

      // Revoke Portal login (delete Portal user + invalidate sessions).
      const revBtn = $('#emp-access-status', overlay);
      if (revBtn) revBtn.addEventListener('click', () => {
        confirmModal(t(emp.hasPortalAccess?'ops.stopAsk':'ops.startAsk'), async () => {
          revBtn.disabled = true;
          try {
            await api(`/auth/users/${encodeURIComponent(emp.portalUserId)}/status`, { method: 'PUT', body: {status: emp.hasPortalAccess?'Disabled':'Active'} });
            toast(t('ops.accessSaved'), 'success');
            setTimeout(() => showEmployeeDetail(emp), 0);
          } catch (err) {
            toast(err.message, 'error');
            revBtn.disabled = false;
          }
        });
      });

      // Filename or eye icon → stacked document lightbox (keeps employee modal open).
      overlay.querySelectorAll('[data-doc-view]').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault();
        viewAuthed(`/api/documents/${a.dataset.docView}/download`);
      }));

      // Authenticated document download (Bearer token can't ride on a plain <a>).
      overlay.querySelectorAll('[data-doc-dl]').forEach((a) => a.addEventListener('click', async (e) => {
        e.preventDefault();
        downloadAuthed(`/api/documents/${a.dataset.docDl}/download`);
      }));

      // Upload a signed/scanned copy.
      const upBtn = $('#doc-upload-btn', overlay);
      const upFile = $('#doc-file', overlay);
      if (upBtn && upFile) {
        upBtn.addEventListener('click', () => upFile.click());
        upFile.addEventListener('change', async () => {
          const file = upFile.files[0];
          if (!file) return;
          if (file.size > 8 * 1024 * 1024) { toast('File too large — max 8MB (PDF, PNG, JPEG, WebP)', 'error'); return; }
          upBtn.disabled = true;
          try {
            const base64 = await new Promise((res, rej) => {
              const r = new FileReader();
              r.onload = () => res(r.result);
              r.onerror = rej;
              r.readAsDataURL(file);
            });
            const saved=await api(`/employees/${emp.id}/documents`, {
              method: 'POST',
              body: { filename: file.name, mime: file.type || 'application/pdf', base64, employeeName: emp.fullName },
            });
            if(saved?.duplicate)toast(t('storage.duplicate'),'info');
            else toast(`"${file.name}" uploaded to ${emp.fullName}'s archive`, 'success');
            showEmployeeDetail(emp);
          } catch (err) { toast(err.message, 'error'); upBtn.disabled = false; }
        });
      }

      // Delete an archived document.
      overlay.querySelectorAll('[data-doc-del]').forEach((b) => b.addEventListener('click', () => {
        confirmModal('Delete this archived document permanently?', async () => {
          await api('/documents/' + b.dataset.docDel, { method: 'DELETE' });
          toast('Document deleted', 'success');
          showEmployeeDetail(emp);
        });
      }));

      // Software zimmet: assign a license seat to this employee.
      const swBtn = $('#emp-assign-sw', overlay);
      if (swBtn) swBtn.addEventListener('click', async () => {
        const licenses = (await api('/licenses')).filter((l) =>
          l.lifecycle !== 'cancelled' && l.usedSeats < l.totalSeats);
        formModal({
          title: `Assign software to ${emp.fullName}`,
          fields: [{
            name: 'licenseId', label: 'Software / License *', type: 'select', required: true,
            options: [{ value: '', label: licenses.length ? 'Select software…' : 'No licenses with free seats' },
              ...licenses.map((l) => ({ value: l.id, label: `${l.softwareName} (${l.usedSeats}/${l.totalSeats} seats)` }))],
            full: true,
          }],
          submitLabel: 'Assign software',
          async onSubmit(d) {
            if (!d.licenseId) throw new Error('Select a license');
            const r = await api(`/licenses/${d.licenseId}/assign`, { method: 'POST', body: { employeeId: emp.id } });
            if (r && r.pendingApproval) {
              toast((window.i18nLang && window.i18nLang() === 'tr')
                ? 'Onaya gönderildi — yönetici onayından sonra atanacak'
                : 'Sent for approval — will be assigned after manager approval', 'info');
            } else {
              toast(`${r.softwareName} assigned to ${r.employeeName}`, 'success');
            }
            showEmployeeDetail(emp);
          },
        });
      });

      // Software zimmet düşürme: revoke a license from this employee.
      overlay.querySelectorAll('[data-revoke-sw]').forEach((rb) => rb.addEventListener('click', async () => {
        try {
          const r = await api(`/licenses/assignments/${rb.dataset.revokeSw}/revoke`, { method: 'POST' });
          toast(`${r.softwareName} revoked from ${r.employeeName}`, 'success');
          showEmployeeDetail(emp);
        } catch (err) { toast(err.message, 'error'); }
      }));

      // Mobile line zimmet: assign a free Active line to this employee.
      const lineBtn = $('#emp-assign-line', overlay);
      if (lineBtn) lineBtn.addEventListener('click', async () => {
        const lines=await fetchInventoryPages('/lines?status=Active').catch(err=>{toast(err.message,'error');return null;});
        if(!lines||!overlay.isConnected)return;
        const free = lines.filter(l=>!l.currentEmployeeId && (!l.reservedForEmployeeId || l.reservedForEmployeeId===emp.id));
        formModal({
          title: `Assign mobile line to ${emp.fullName}`,
          fields: [{
            name: 'lineId', label: 'Mobile line *', type: 'select', required: true, full: true,
            options: [{ value: '', label: free.length ? 'Select a line…' : 'No unassigned Active lines' },
              ...free.map((l) => ({
                value: l.id,
                label: `${l.phoneNumber}${l.operator ? ' · ' + l.operator : ''}${l.plan ? ' · ' + l.plan : ''}`,
              }))],
          }],
          submitLabel: 'Assign line',
          async onSubmit(d) {
            if (!d.lineId) throw new Error('Select a line');
            const r = await api(`/lines/${d.lineId}/assign`, { method: 'POST', body: { employeeId: emp.id } });
            toast(`${r.phoneNumber} assigned to ${r.currentEmployeeName}`, 'success');
            showEmployeeDetail(emp);
          },
        });
      });

      // Delegated so sort re-renders keep Return / Unassign working.
      overlay.addEventListener('click', (e) => {
        const lineBtn = e.target.closest('[data-return-line]');
        if (lineBtn) {
          const line = lines.find((x) => x.id === lineBtn.dataset.returnLine);
          confirmModal(`Unassign ${line ? line.phoneNumber : 'this line'} from ${emp.fullName}?`, async () => {
            await api(`/lines/${lineBtn.dataset.returnLine}/unassign`, { method: 'POST' });
            toast('Mobile line returned', 'success');
            showEmployeeDetail(emp);
          });
          return;
        }
        const assetBtn = e.target.closest('[data-return-asset]');
        if (!assetBtn) return;
        const a = assets.find((x) => x.id === assetBtn.dataset.returnAsset);
        if (!a) return;
        formModal({
          title: `Return ${a.assetTag} — ${a.brand} ${a.model}`,
          fields: [{
            name: 'conditionNote', label: 'Return condition note', type: 'textarea', full: true,
            placeholder: 'e.g. Returned in working condition / Çalışır durumda iade edildi',
          }],
          submitLabel: 'Return to stock',
          async onSubmit(d) {
            await api(`/assets/${a.id}/return`, { method: 'POST', body: d });
            toast(`${a.assetTag} returned to stock — removed from ${emp.fullName}`, 'success');
            if (location.hash === '#/employees') Views.employees($('#view'));
            const fresh = await api(`/employees/${emp.id}`).catch(() => emp);
            showEmployeeDetail(fresh);
          },
        });
      });
      overlay.querySelectorAll('[data-evidence]').forEach(b=>b.onclick=async()=>{
        b.disabled=true;
        try{
          const r=await fetch('/api/handovers/'+b.dataset.evidence+'/evidence?lang='+encodeURIComponent(i18nLang()),{headers:{Authorization:'Bearer '+Auth.token}});
          if(!r.ok)throw new Error(r.statusText);
          const a=document.createElement('a');
          a.href=URL.createObjectURL(await r.blob());a.download='HF-'+b.dataset.evidence+'-evidence.pdf';a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        }catch(e){toast(e.message,'error');}finally{b.disabled=false;}
      });
      // Reprint a past receipt exactly as it was recorded.
      overlay.querySelectorAll('[data-reprint]').forEach((b) => b.addEventListener('click', async () => {
        printHandover(await api('/handovers/' + b.dataset.reprint));
      }));
      // Regenerate a fresh Zimmet Tutanağı covering everything currently assigned
      // (devices + mobile lines).
      const cur = $('#emp-print-current', overlay);
      if (cur) cur.addEventListener('click', () => {
        const assetItems = assets.map((a) => ({
          kind: 'asset',
          assetTag: a.assetTag,
          brand: a.brand,
          model: a.model,
          category: a.category,
          serialNumber: a.serialNumber,
          macAddress: a.macEthernet || a.macWifi || null,
          conditionNote: t('co.colUsage'),
        }));
        const lineItems = (lines || []).map((l) => ({
          kind: 'line',
          lineId: l.id,
          phoneNumber: l.phoneNumber,
          operator: l.operator,
          plan: l.plan,
          simSerial: l.simSerial,
          conditionNote: t('co.colUsage'),
        }));
        printHandover({
          id: emp.id,
          employeeId: emp.id,
          employeeName: emp.fullName,
          transactionDate: new Date().toISOString(),
          documentType: 'single',
          items: [...assetItems, ...lineItems],
        });
      });
    },
  });
}

async function openOffboardWizard(emp) {
  let checklist;
  try {
    checklist = await api(`/employees/${encodeURIComponent(emp.id)}/offboarding`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }

  const c = checklist.counts || {};
  const plan = checklist.exitPlan || {};
  const handover = plan.approvals;
  const excludeIds = [emp.id];

  const hwActions = `
    <option value="return">${esc(t('emp.offboardReturn'))}</option>
    <option value="reassign">${esc(t('emp.offboardReassign'))}</option>
    <option value="scrap">${esc(t('emp.offboardScrap'))}</option>
    <option value="sell">${esc(t('emp.offboardSell'))}</option>`;
  // At the service: the holder can change, the device cannot be disposed of.
  const repairActions = `
    <option value="return">${esc(t('emp.offboardReturn'))}</option>
    <option value="reassign">${esc(t('emp.offboardReassign'))}</option>`;
  const hwInRepair = (a) => a.status === 'In Repair';
  const canDispose = (checklist.assets || []).some((a) => !hwInRepair(a));
  const lineActions = `
    <option value="unassign">${esc(t('emp.offboardUnassign'))}</option>
    <option value="reassign">${esc(t('emp.offboardReassign'))}</option>`;
  const licActions = `
    <option value="revoke">${esc(t('emp.offboardRevoke'))}</option>
    <option value="reassign">${esc(t('emp.offboardReassign'))}</option>`;
  const infraActions = `
    <option value="clear">${esc(t('emp.offboardClear'))}</option>
    <option value="reassign">${esc(t('emp.offboardReassign'))}</option>`;
  const contractActions = `
    <option value="clear">${esc(t('emp.offboardClearOwner'))}</option>
    <option value="reassign">${esc(t('emp.offboardTransfer'))}</option>`;

  function rowHtml(kind, id, label, sub, actionsHtml, noteHtml = '') {
    return `
      <tr data-ob-row="${esc(kind)}" data-id="${esc(id)}">
        <td>
          <div class="cell-title">${esc(label)}</div>
          ${sub ? `<div class="cell-sub">${esc(sub)}</div>` : ''}
          ${noteHtml}
        </td>
        <td>
          <select class="ob-action" style="min-width:150px">${actionsHtml}</select>
        </td>
        <td style="min-width:260px;vertical-align:top">
          <div class="ob-to-host emp-search-host hidden"></div>
          ${kind === 'asset' ? `
          <div class="ob-sale-host hidden">
            <div class="ob-sale-grid">
              <label class="ob-sale-field">
                <span>${esc(t('emp.offboardSalePrice'))}</span>
                <input type="text" class="ob-sale-price" placeholder="${esc(moneyExample(1500))}" maxlength="40">
              </label>
              <label class="ob-sale-field">
                <span>${esc(t('emp.offboardSaleApprovedBy'))} *</span>
                <input type="text" class="ob-sale-approved" placeholder="${esc(t('emp.offboardSaleApprovedByPh'))}" maxlength="120" required>
              </label>
              <label class="ob-sale-field">
                <span>${esc(t('emp.offboardSaleBuyer'))}</span>
                <input type="text" class="ob-sale-buyer" placeholder="${esc(t('emp.offboardSaleBuyerPh'))}" maxlength="120">
              </label>
              <label class="ob-sale-field">
                <span>${esc(t('emp.offboardSaleDate'))}</span>
                <input type="date" class="ob-sale-date">
              </label>
              <label class="ob-sale-field ob-sale-full">
                <span>${esc(t('emp.offboardSaleNote'))}</span>
                <input type="text" class="ob-sale-note" placeholder="${esc(t('emp.offboardSaleNotePh'))}" maxlength="500">
              </label>
            </div>
          </div>` : ''}
        </td>
      </tr>`;
  }

  const assetRows = (checklist.assets || []).map((a) =>
    rowHtml('asset', a.id, `${a.brand} ${a.model}`, `${a.assetTag} · ${a.category}`,
      hwInRepair(a) ? repairActions : hwActions,
      hwInRepair(a) ? `<div class="ob-repair">${badge(a.status)}<div class="cell-sub">${esc(t('emp.offboardInRepair'))}</div></div>` : '')
  ).join('');
  const licRows = (checklist.licenses || []).map((l) =>
    rowHtml('license', l.id, l.softwareName, fmtDate(l.assignedAt), licActions)
  ).join('');
  const lineRows = (checklist.lines || []).map((l) =>
    rowHtml('line', l.id, l.phoneNumber, [l.operator, l.plan].filter(Boolean).join(' · '), lineActions)
  ).join('');
  const infraRows = (checklist.infra || []).map((a) =>
    rowHtml('infra', a.id, `${a.brand} ${a.model}`,
      `${a.assetTag} · ${a.location || t('network.noLocation')} · ${a.infraRole || a.category}`,
      infraActions)
  ).join('');
  const contractRows = (checklist.contracts || []).map((c) =>
    rowHtml('contract', c.id, c.title,
      [c.providerName, c.contractNumber, c.status].filter(Boolean).join(' · '),
      contractActions)
  ).join('');

  function section(title, count, presetBtns, rows) {
    if (!count) return '';
    return `
      <div class="ob-board-section">
        <div class="ob-board-head">
          <h3>${esc(title)} (${count})</h3>
          <div class="ob-board-presets">${presetBtns}</div>
        </div>
        <div class="table-wrap" style="border:1px solid var(--outline-variant);border-radius:var(--radius-lg);margin-bottom:14px">
          <table class="data">
            <thead><tr><th>${esc(t('emp.offboardColItem'))}</th><th>${esc(t('emp.offboardColAction'))}</th><th>${esc(t('emp.offboardColDetails'))}</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  openModal({
    title: `${t('emp.offboardTitle')} — ${emp.fullName}`,
    wide: true,
    body: `
      <p class="cell-sub" style="margin:0 0 12px">${esc(t('emp.offboardHint'))}</p>
      <div class="grid grid-4" style="margin-bottom:16px">
        <div class="card card-pad metric"><div class="metric-top"><h3 class="card-title">${esc(t('emp.offboardAssets'))}</h3></div>
          <div class="metric-value" style="font-size:22px">${c.assets || 0}</div></div>
        <div class="card card-pad metric"><div class="metric-top"><h3 class="card-title">${esc(t('emp.offboardSoftware'))}</h3></div>
          <div class="metric-value" style="font-size:22px">${c.licenses || 0}</div></div>
        <div class="card card-pad metric"><div class="metric-top"><h3 class="card-title">${esc(t('emp.offboardLines'))}</h3></div>
          <div class="metric-value" style="font-size:22px">${c.lines || 0}</div></div>
        <div class="card card-pad metric"><div class="metric-top"><h3 class="card-title">${esc(t('emp.offboardInfra'))}</h3></div>
          <div class="metric-value" style="font-size:22px">${c.infra || 0}</div></div>
      </div>
      ${(c.total || 0) === 0
        ? `<div class="notice notice-amber" style="margin-bottom:12px">${esc(t('emp.offboardEmpty'))}</div>`
        : ''}
      ${section(t('emp.offboardAssets'), c.assets, `
        <button type="button" class="btn btn-outline btn-sm" data-preset="asset:return">${esc(t('emp.offboardPresetReturn'))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-preset="asset:reassign">${esc(t('emp.offboardPresetReassign'))}</button>
        ${canDispose ? `<button type="button" class="btn btn-outline btn-sm" data-preset="asset:scrap">${esc(t('emp.offboardPresetScrap'))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-preset="asset:sell">${esc(t('emp.offboardPresetSell'))}</button>` : ''}
      `, assetRows)}
      ${section(t('emp.offboardSoftware'), c.licenses, `
        <button type="button" class="btn btn-outline btn-sm" data-preset="license:revoke">${esc(t('emp.offboardPresetRevoke'))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-preset="license:reassign">${esc(t('emp.offboardPresetReassign'))}</button>
      `, licRows)}
      ${section(t('emp.offboardLines'), c.lines, `
        <button type="button" class="btn btn-outline btn-sm" data-preset="line:unassign">${esc(t('emp.offboardPresetUnassign'))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-preset="line:reassign">${esc(t('emp.offboardPresetReassign'))}</button>
      `, lineRows)}
      ${section(t('emp.offboardInfra'), c.infra, `
        <button type="button" class="btn btn-outline btn-sm" data-preset="infra:clear">${esc(t('emp.offboardPresetClear'))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-preset="infra:reassign">${esc(t('emp.offboardPresetReassign'))}</button>
      `, infraRows)}
      ${section(t('emp.offboardContracts'), c.contracts, `
        <button type="button" class="btn btn-outline btn-sm" data-preset="contract:clear">${esc(t('emp.offboardPresetClearOwner'))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-preset="contract:reassign">${esc(t('emp.offboardPresetTransfer'))}</button>
      `, contractRows)}
      ${plan.closeAt ? `<div class="hr-verdict">${esc(t('hr.cutoff'))} · ${esc(new Date(plan.closeAt).toLocaleString())}</div><p class="cell-sub">${esc(t('hr.timing'))}</p>` : ''}
      ${plan.exitError ? `<div class="form-error">${esc(plan.exitError)}</div>` : ''}
      <div id="exit-org"></div>
      ${handover ? `<div class="form-field"><label>${esc(t('nav.approvals'))} (${plan.approvals}) · ${esc(t('usr.ot.to'))}</label><div id="exit-successor"></div></div>` : ''}
      ${plan.tickets ? `<div class="form-field"><label>${esc(t('usr.ot.to'))} · Helpdesk (${plan.tickets})</label><div id="exit-agent"></div></div>` : ''}
      <label class="ob-check" style="display:flex;align-items:center;gap:8px;margin-top:8px">
        <input type="checkbox" id="ob-deactivate" checked>
        <span>${esc(t('emp.offboardDeactivate'))}</span>
      </label>
      <div id="ob-bulk-target" class="hidden" style="margin-top:12px;max-width:480px">
        <label class="cell-sub">${esc(t('emp.offboardPickPerson'))}</label>
        <div id="ob-bulk-host" class="emp-search-host" style="margin-top:6px"></div>
      </div>
      <div id="ob-sale-bulk" class="ob-sale-bulk hidden">
        <div class="ob-sale-bulk-head">
          <span class="ms ms-sm">sell</span>
          <strong>${esc(t('emp.offboardSaleBulkTitle'))}</strong>
          <span class="cell-sub">${esc(t('emp.offboardSaleBulkHint'))}</span>
        </div>
        <div class="ob-sale-grid">
          <label class="ob-sale-field">
            <span>${esc(t('emp.offboardSalePrice'))}</span>
            <input type="text" id="ob-sale-bulk-price" placeholder="${esc(moneyExample(1500))}" maxlength="40">
          </label>
          <label class="ob-sale-field">
            <span>${esc(t('emp.offboardSaleApprovedBy'))} *</span>
            <input type="text" id="ob-sale-bulk-approved" placeholder="${esc(t('emp.offboardSaleApprovedByPh'))}" maxlength="120">
          </label>
          <label class="ob-sale-field">
            <span>${esc(t('emp.offboardSaleBuyer'))}</span>
            <input type="text" id="ob-sale-bulk-buyer" placeholder="${esc(t('emp.offboardSaleBuyerPh'))}" maxlength="120">
          </label>
          <label class="ob-sale-field">
            <span>${esc(t('emp.offboardSaleDate'))}</span>
            <input type="date" id="ob-sale-bulk-date">
          </label>
          <label class="ob-sale-field ob-sale-full">
            <span>${esc(t('emp.offboardSaleNote'))}</span>
            <input type="text" id="ob-sale-bulk-note" placeholder="${esc(t('emp.offboardSaleNotePh'))}" maxlength="500">
          </label>
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="ob-sale-bulk-apply">${esc(t('emp.offboardSaleBulkApply'))}</button>
      </div>
      <div id="ob-error" class="form-error hidden" style="margin-top:10px"></div>`,
    foot: `
      <button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn btn-outline" id="ob-checklist" type="button"><span class="ms">print</span> ${esc(t('emp.returnList'))}</button>
      <button class="btn btn-primary" id="ob-submit"><span class="ms">person_off</span> ${esc(t('emp.offboardSubmit'))}</button>`,
    onMount(overlay) {
      const pickers = new Map();

      const pick = name => mountEmployeeSearchField($('#exit-' + name, overlay), {name, excludeIds:[emp.id], placeholder:t('hr.searchEmp')});
      const orgHost=$('#exit-org',overlay);
      const readPlan=checklist.orgScope?.rows.length && !plan.transferredAt
        ? mountOrgHandover(orgHost,checklist.orgScope,plan.orgPlan || plan.proposal || {}) : null;
      if(plan.transferredAt && plan.orgPlan?.rows?.length) {
        mountOrgHandover(orgHost,plan.orgPlan,plan.orgPlan,'review');
      }
      const successor = handover ? pick('successor') : null;
      const agent = plan.tickets ? pick('agent') : null;
      $('#ob-checklist', overlay).onclick = () => {
        const groups = [...overlay.querySelectorAll('.ob-board-section')].map(group => {
          const rows = [...group.querySelectorAll('tr[data-ob-row]')].map(tr => {
            const select = tr.querySelector('.ob-action');
            const person = select.value === 'reassign' ? pickers.get(tr)?.getSelected()?.fullName : '';
            return `<tr><td>□</td><td>${esc(tr.querySelector('.cell-title').textContent)}
              <br><small>${esc(tr.querySelector('.cell-sub')?.textContent)}${
                tr.querySelector('.ob-repair') ? ' · ' + esc(statusLabel('In Repair')) : ''}</small></td>
              <td>${esc(select.selectedOptions[0].textContent)}${person ? '<br>' + esc(person) : ''}</td></tr>`;
          });
          return `<table><thead><tr><th>✓</th><th>${esc(group.querySelector('h3').textContent)}</th>
            <th>${esc(t('emp.planned'))}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
        });
        setLabelPrintPage(null);
        const root = $('#print-root');
        root.classList.remove('labels');
        root.innerHTML = `<article class="return-sheet">
          <header><strong>${esc(emp.companyName || AppConfig.companyName)}</strong> · ${esc(fmtDateTime(new Date()))}</header>
          <h1>${esc(t('emp.returnList'))}</h1>
          <p><strong>${esc(emp.fullName)}</strong> · ${esc([emp.department, emp.email].filter(Boolean).join(' · '))}</p>
          ${groups.join('') || esc(t('common.noResults'))}
          <footer><div>${esc(t('emp.colEmployee'))} · ${esc(t('handover.signature'))}</div>
          <div>IT · ${esc(t('handover.nameAndSignature'))}</div></footer></article>`;
        const sheet = root.firstElementChild;
        window.addEventListener('afterprint', () => sheet.remove(), {once:true});
        window.print();
      };

      function mountRowPicker(tr) {
        const host = tr.querySelector('.ob-to-host');
        if (!host || pickers.has(tr)) return;
        const picker = mountEmployeeSearchField(host, {
          name: `ob-to-${tr.dataset.obRow}-${tr.dataset.id}`,
          excludeIds,
          placeholder: t('common.searchEmployee') || t('emp.offboardPickPerson'),
        });
        pickers.set(tr, picker);
      }

      function syncToSelect(tr) {
        const act = tr.querySelector('.ob-action')?.value;
        const host = tr.querySelector('.ob-to-host');
        const saleHost = tr.querySelector('.ob-sale-host');
        if (host) {
          const showReassign = act === 'reassign';
          host.classList.toggle('hidden', !showReassign);
          if (showReassign) mountRowPicker(tr);
          else pickers.get(tr)?.clear();
        }
        if (saleHost) {
          saleHost.classList.toggle('hidden', act !== 'sell');
        }
        syncSaleBulk();
      }

      function syncSaleBulk() {
        const box = $('#ob-sale-bulk', overlay);
        if (!box) return;
        const anySell = [...overlay.querySelectorAll('tr[data-ob-row="asset"]')].some(
          (tr) => tr.querySelector('.ob-action')?.value === 'sell'
        );
        box.classList.toggle('hidden', !anySell);
      }

      function readSaleFrom(el) {
        if (!el) return null;
        const approvedBy = (el.querySelector('.ob-sale-approved')?.value || '').trim();
        const price = (el.querySelector('.ob-sale-price')?.value || '').trim();
        const buyer = (el.querySelector('.ob-sale-buyer')?.value || '').trim();
        const date = (el.querySelector('.ob-sale-date')?.value || '').trim();
        const note = (el.querySelector('.ob-sale-note')?.value || '').trim();
        if (!approvedBy && !price && !buyer && !date && !note) return null;
        return { approvedBy, price, buyer, date, note };
      }

      function writeSaleTo(host, sale) {
        if (!host || !sale) return;
        const set = (sel, v) => { const i = host.querySelector(sel); if (i && v != null) i.value = v; };
        set('.ob-sale-price', sale.price || '');
        set('.ob-sale-approved', sale.approvedBy || '');
        set('.ob-sale-buyer', sale.buyer || '');
        set('.ob-sale-date', sale.date || '');
        set('.ob-sale-note', sale.note || '');
      }

      overlay.querySelectorAll('[data-ob-row]').forEach((tr) => {
        syncToSelect(tr);
        tr.querySelector('.ob-action')?.addEventListener('change', () => syncToSelect(tr));
      });

      $('#ob-sale-bulk-apply', overlay)?.addEventListener('click', () => {
        const sale = {
          price: ($('#ob-sale-bulk-price', overlay)?.value || '').trim(),
          approvedBy: ($('#ob-sale-bulk-approved', overlay)?.value || '').trim(),
          buyer: ($('#ob-sale-bulk-buyer', overlay)?.value || '').trim(),
          date: ($('#ob-sale-bulk-date', overlay)?.value || '').trim(),
          note: ($('#ob-sale-bulk-note', overlay)?.value || '').trim(),
        };
        overlay.querySelectorAll('tr[data-ob-row="asset"]').forEach((tr) => {
          if (tr.querySelector('.ob-action')?.value !== 'sell') return;
          writeSaleTo(tr.querySelector('.ob-sale-host'), sale);
        });
      });

      let pendingPreset = null;
      const bulkBox = $('#ob-bulk-target', overlay);
      const bulkHost = $('#ob-bulk-host', overlay);
      let bulkPicker = null;

      function ensureBulkPicker() {
        if (bulkPicker || !bulkHost) return;
        bulkPicker = mountEmployeeSearchField(bulkHost, {
          name: 'ob-bulk-person',
          excludeIds,
          placeholder: t('common.searchEmployee') || t('emp.offboardPickPerson'),
          onChange(selected) {
            if (!pendingPreset || !selected?.id) return;
            const { kind, action } = pendingPreset;
            overlay.querySelectorAll(`tr[data-ob-row="${kind}"]`).forEach((tr) => {
              const sel = tr.querySelector('.ob-action');
              if (sel) sel.value = action;
              syncToSelect(tr);
              pickers.get(tr)?.setSelected(selected);
            });
            pendingPreset = null;
            bulkBox.classList.add('hidden');
            bulkPicker?.clear();
          },
        });
      }

      overlay.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [kind, action] = btn.dataset.preset.split(':');
          if (action === 'reassign') {
            pendingPreset = { kind, action };
            ensureBulkPicker();
            bulkBox.classList.remove('hidden');
            bulkPicker?.clear();
            return;
          }
          pendingPreset = null;
          bulkBox.classList.add('hidden');
          overlay.querySelectorAll(`tr[data-ob-row="${kind}"]`).forEach((tr) => {
            const sel = tr.querySelector('.ob-action');
            // A device in repair has no scrap/sell option; its own choice stays.
            if (sel && [...sel.options].some((o) => o.value === action)) { sel.value = action; syncToSelect(tr); }
          });
        });
      });

      function rowTargetId(tr) {
        return pickers.get(tr)?.getId() || undefined;
      }

      $('#ob-submit', overlay).addEventListener('click', async () => {
        const errEl = $('#ob-error', overlay);
        errEl.classList.add('hidden');
        const payload = {
          assets: [],
          licenses: [],
          lines: [],
          infra: [],
          contracts: [],
          successorId: successor?.getId() || null,
          ticketAgentId: agent?.getId() || null,
          deactivate: !!$('#ob-deactivate', overlay)?.checked,
        };
        try {
          if (payload.deactivate && readPlan) payload.orgPlan=readPlan();
          overlay.querySelectorAll('tr[data-ob-row="asset"]').forEach((tr) => {
            const action = tr.querySelector('.ob-action').value;
            const toEmployeeId = rowTargetId(tr);
            if (action === 'reassign' && !toEmployeeId) throw new Error(t('emp.offboardNeedTarget'));
            const item = { assetId: tr.dataset.id, action, toEmployeeId };
            if (action === 'sell') {
              const sale = readSaleFrom(tr.querySelector('.ob-sale-host'));
              if (!sale?.approvedBy) throw new Error(t('emp.offboardNeedSale'));
              item.sale = sale;
            }
            payload.assets.push(item);
          });
          overlay.querySelectorAll('tr[data-ob-row="license"]').forEach((tr) => {
            const action = tr.querySelector('.ob-action').value;
            const toEmployeeId = rowTargetId(tr);
            if (action === 'reassign' && !toEmployeeId) throw new Error(t('emp.offboardNeedTarget'));
            payload.licenses.push({ assignmentId: tr.dataset.id, action, toEmployeeId });
          });
          overlay.querySelectorAll('tr[data-ob-row="line"]').forEach((tr) => {
            const action = tr.querySelector('.ob-action').value;
            const toEmployeeId = rowTargetId(tr);
            if (action === 'reassign' && !toEmployeeId) throw new Error(t('emp.offboardNeedTarget'));
            payload.lines.push({ lineId: tr.dataset.id, action, toEmployeeId });
          });
          overlay.querySelectorAll('tr[data-ob-row="infra"]').forEach((tr) => {
            const action = tr.querySelector('.ob-action').value;
            const toEmployeeId = rowTargetId(tr);
            if (action === 'reassign' && !toEmployeeId) throw new Error(t('emp.offboardNeedTarget'));
            payload.infra.push({ assetId: tr.dataset.id, action, toEmployeeId });
          });
          overlay.querySelectorAll('tr[data-ob-row="contract"]').forEach((tr) => {
            const action = tr.querySelector('.ob-action').value;
            const toEmployeeId = rowTargetId(tr);
            if (action === 'reassign' && !toEmployeeId) throw new Error(t('emp.offboardNeedTarget'));
            payload.contracts.push({ contractId: tr.dataset.id, action, toEmployeeId });
          });

          $('#ob-submit', overlay).disabled = true;
          const result = await api(`/employees/${encodeURIComponent(emp.id)}/offboard`, { method: 'POST', body: payload });
          toast(result?.scheduledFor ? t('dash.scheduled') + ' · ' + new Date(result.scheduledFor).toLocaleString() : t('emp.offboardDone'), 'success');
          closeModal();
          if (location.hash.startsWith('#/employees')) {
            const params = Object.fromEntries(new URLSearchParams((location.hash.split('?')[1] || '')));
            const viewEl = document.getElementById('view');
            if (viewEl) Views.employees(viewEl, params);
          }
        } catch (err) {
          $('#ob-submit', overlay).disabled = false;
          errEl.textContent = err.message || String(err);
          errEl.classList.remove('hidden');
        }
      });
    },
  });
}

async function employeeForm(emp, done) {
  // Hydrate the manager (name) when editing from a list row that lacks it.
  if (emp && emp.id && emp.managerEmployeeId && !emp.manager) {
    emp = await api('/employees/' + encodeURIComponent(emp.id)).catch(() => emp);
  }
  const { defs: cfDefs, values: cfValues } = await fetchCustomFields('employee', emp?.id);
  await Companies.load().catch(() => {});
  // Offer a Portal login only on create (existing employees get the button in
  // their detail view) and only to users allowed to create accounts.
  const offerGrant = !emp && Auth.canIam('user_management','create');
  formModal({
    title: emp ? `${t('hr.employee')} · ${t('common.edit')}` : t('common.addNewEmployee'),
    wide: true,
    onMount(overlay, form) {
      overlay.querySelector('.modal').classList.add('employee-editor');
      const sync = () => {
        const fields = form.elements;
        const name = fields.fullName.value.trim() || t('common.addNewEmployee');
        const company = fields.companyId?.selectedOptions[0]?.textContent || emp?.companyName || AppConfig.companyName;
        form.querySelector('.ee-name').textContent = name;
        form.querySelector('.ee-avatar').textContent = initials(name);
        form.querySelector('.ee-org').textContent = [company, fields.department.value, fields.title.value.trim()].filter(Boolean).join(' · ');
        form.querySelector('.ee-vip').hidden = !fields.vip.checked;
      };
      form.addEventListener('input', sync);
      form.addEventListener('change', sync);
      sync();
    },
    fields: [
      { type: 'html', full: true, html: `<div class="ee-identity">
        <span class="ee-avatar"></span><div><strong class="ee-name"></strong><div class="ee-org"></div></div>
        <span class="ee-vip" hidden>VIP</span></div>` },
      { name: 'fullName', label: t('hr.fullName') + ' *', required: true, value: emp?.fullName },
      { name: 'email', label: t('hr.email') + ' *', type: 'email', required: true, value: emp?.email },
      // Which entity employs this person — it picks the letterhead on their
      // zimmet form. Offered only once a second company exists.
      ...(Companies.isMulti() ? [{
        name: 'companyId', label: t('co.field'), type: 'select',
        value: emp ? (emp.companyId || '') : Companies.defaultId() || '',
        options: [{ value: '', label: t('co.noCompany') },
          ...Companies.list().filter((c) => c.active !== false || c.id === emp?.companyId).map((c) => ({ value: c.id, label: c.name }))],
      }] : []),
      // Departments are managed centrally in Product Catalog; keep an unknown
      // legacy value selectable so editing an old employee doesn't lose it.
      { name: 'department', full: !Companies.isMulti(), label: t('hr.department'), type: 'select', value: emp?.department || '',
        options: [{ value: '', label: t('dept.none') },
          ...(emp?.department && !(AppConfig.departments || []).includes(emp.department) ? [emp.department] : []),
          ...(AppConfig.departments || [])] },
      ...(!AppConfig.departments?.length ? [{ type: 'html', full: true, html: `<div class="cell-sub">${esc(t('dept.empty'))}</div>` }] : []),
      { name: 'title', label: 'hr.title', value: emp?.title },
      { name: 'status', label: 'common.status', type: 'select', value: emp?.status || 'Active',
        options: ['Active', 'Inactive'].map((value) => ({ value, label: t('status.' + value.toLowerCase()) })) },
      { name: 'managerEmployeeId', label: t('emp.manager') || 'Manager (reports to)', type: 'employeeSearch', full: true,
        excludeIds: emp?.id ? [emp.id] : [], selected: emp?.manager || null, selectedLabel: emp?.manager?.fullName || '' },
      { type: 'html', full: true, html: `<div class="cell-sub">${esc(t('dept.managerHint'))}</div>` },
      // A standing fact about the person, not about one request: tickets opened
      // for them start a step more urgent.
      { name: 'vip', label: 'emp.vip', hint: 'emp.vipHint', type: 'checkbox', full: true, value: !!emp?.vip },
      ...customFieldsAsFormFields(cfDefs, cfValues),
      ...(offerGrant ? [{
        name: 'grantAccess', type: 'checkbox', full: true,
        label: 'emp.grantOnCreate', hint: 'emp.grantOnCreateHint',
      }] : []),
    ],
    async onSubmit(d) {
      const grant = offerGrant && !!d.grantAccess;
      delete d.grantAccess;
      const { body, values } = peelCustomFieldPayload(d, cfDefs);
      let id = emp?.id;
      let saved = emp || null;
      if (emp) {
        // A cleared picker must send null. Omitted fields mean "leave unchanged".
        body.department = d.department || null;
        if ((d.companyId || null) === (emp.companyId || null)) delete body.companyId;
        else if (Companies.isMulti()) body.companyId = d.companyId || null;
        if ((emp.manager?.id || null) === (d.managerEmployeeId || null)) delete body.managerEmployeeId;
        else body.managerEmployeeId = d.managerEmployeeId || null;
        saved = await api(`/employees/${emp.id}`, { method: 'PUT', body });
      } else {
        saved = await api('/employees', { method: 'POST', body });
        id = saved?.id;
      }
      if (cfDefs.length && id) await saveCustomFieldValues('employee', id, values);
      toast(emp ? 'Employee updated' : 'Employee created', 'success');
      if (grant && id) {
        // Employee exists at this point, so a grant failure must not fail the
        // whole submit — surface it and leave the detail-view button as retry.
        try {
          const r = await api(`/employees/${encodeURIComponent(id)}/grant-access`, { method: 'POST' });
          reportPortalGrantResult(r);
        } catch (err) {
          toast(err.message, 'error');
        }
      }
      if (typeof done === 'function') done(saved);
    },
  });
}

