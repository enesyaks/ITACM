
Views.stockcount = async function (el, params = {}) {
  const canDo = Auth.canIamOp('stock_count', 'create') || Auth.canIamOp('stock_count', 'update');
  const counts = await api('/counts');
  const openId = params.open || (counts.find((c) => c.status === 'open') || {}).id;

  el.innerHTML = `
    ${pageHead('Stock Count', 'Physical inventory: scan devices and reconcile against the system.', canDo
      ? `<button class="btn btn-primary" id="sc-new"><span class="ms">add</span> ${esc(t('stock.startNew'))}</button>` : '')}
    <div id="sc-active"></div>
    <div class="gs-section" style="margin:20px 0 8px">${esc(t('stock.sessions'))}</div>
    <div class="card"><div class="table-wrap"><table class="data">
      <thead><tr><th>${esc(t('stock.colSession'))}</th><th>${esc(t('network.colLocation'))}</th><th>${esc(t('common.status'))}</th><th>${esc(t('stock.colScans'))}</th><th>${esc(t('stock.colStarted'))}</th><th style="text-align:right"></th></tr></thead>
      <tbody>
        ${counts.length === 0 ? `<tr><td colspan="6" class="table-empty">${esc(t('stock.noCounts'))}</td></tr>` :
          counts.map((c) => `
          <tr>
            <td class="cell-title">${esc(c.name)}</td>
            <td>${esc(c.location || t('stock.allLocations'))}</td>
            <td>${c.status === 'open' ? `<span class="pill pill-emerald">${esc(t('stock.stOpen'))}</span>` : `<span class="pill pill-indigo">${esc(t('stock.stClosed'))}</span>`}</td>
            <td>${c.scanCount ?? ''}</td>
            <td class="cell-sub">${fmtDateTime(c.createdAt)}${c.createdByName ? ' • ' + esc(c.createdByName) : ''}</td>
            <td class="actions">
              ${c.status === 'open'
                ? `<button class="btn btn-primary btn-sm" data-sc-open="${esc(c.id)}"><span class="ms">qr_code_scanner</span> ${esc(t('stock.continue'))}</button>`
                : `<button class="btn btn-outline btn-sm" data-sc-result="${esc(c.id)}"><span class="ms">summarize</span> ${esc(t('stock.result'))}</button>`}
            </td>
          </tr>`).join('')}
      </tbody>
    </table></div></div>`;

  const active = $('#sc-active', el);
  let currentOpen = openId; // the session shown in the live panel (poll target)

  async function renderActive(id) {
    if (!id) { active.innerHTML = ''; return; }
    currentOpen = id;
    let c;
    try { c = await api('/counts/' + id); } catch { active.innerHTML = ''; return; }
    if (c.status !== 'open') { active.innerHTML = ''; return; }
    const pct = c.expectedTotal ? Math.round((c.matchedTotal / c.expectedTotal) * 100) : 0;
    active.innerHTML = `
      <div class="card card-pad sc-panel" style="border-color:var(--primary-container);box-shadow:0 0 0 1px var(--primary-container)">
        <div class="sc-panel-head">
          <div class="sc-panel-meta">
            <div class="cell-title" style="font-size:16px">${esc(c.name)} <span class="pill pill-emerald">Open</span></div>
            <div class="cell-sub">${esc(c.location || t('stock.allLocations'))} • counted <strong>${c.matchedTotal}</strong> of
              <strong>${c.expectedTotal}</strong> expected devices (${pct}%)
              ${c.scans.length - c.matchedTotal > 0 ? ` • <span style="color:var(--rose-700)">${c.scans.length - c.matchedTotal} unknown scan(s)</span>` : ''}</div>
            <div class="seat-bar" style="margin-top:8px;max-width:340px"><i style="width:${pct}%"></i></div>
          </div>
          ${canDo ? `
          <div class="sc-panel-actions">
            <button class="btn btn-outline" id="sc-camera"><span class="ms">photo_camera</span> ${esc(t('stock.cameraBtn'))}</button>
            <button class="btn btn-danger" id="sc-close"><span class="ms">task_alt</span> ${esc(t('stock.closeCompare'))}</button>
          </div>` : ''}
        </div>
        ${canDo ? `
        <div class="sc-scan-wrap">
          <div class="search-box sc-scan-box"><span class="ms">qr_code_scanner</span>
            <input id="sc-input" placeholder="${esc(t('stock.scanPlaceholder'))}" autocomplete="off"
              inputmode="text" enterkeyhint="done" role="combobox" aria-expanded="false"
              aria-autocomplete="list" aria-controls="sc-suggest">
          </div>
          <div id="sc-suggest" class="sc-suggest hidden" role="listbox"></div>
        </div>
        <div class="cell-sub" style="margin-top:6px">${esc(t('stock.tipPhone'))}</div>` : ''}
        <div id="sc-recent" style="margin-top:10px">
          ${c.scans.slice(0, 8).map((s) => `
          <div class="history-item">
            <span class="when">${fmtDateTime(s.scannedAt)}</span>
            <span class="pill ${s.matched ? 'pill-emerald' : 'pill-rose'}">${s.matched ? 'OK' : 'Unknown'}</span>
            <span class="mono">${esc(s.assetTag || s.raw)}</span>
            <span class="cell-sub">by ${esc(s.scannedByName || '—')}</span>
          </div>`).join('')}
        </div>
      </div>`;

    if (!canDo) return;
    const submitScan = async (raw) => {
      if (!raw || !raw.trim()) return;
      try {
        const r = await api(`/counts/${id}/scan`, { method: 'POST', body: { raw: raw.trim() } });
        if (r.duplicate) toast(`${r.assetTag || r.raw} ${t('stock.alreadyScanned')}`, 'error');
        else if (r.matched) toast(`✓ ${r.asset.brand} ${r.asset.model} (${r.assetTag}) ${t('stock.counted')}`, 'success');
        else toast(`"${r.raw}" ${t('stock.notInInventory')}`, 'error');
        // While the camera/photo modal is open, only toast — don't rebuild the page
        // (keeps the live scanner running for rapid consecutive scans).
        const scanning = document.getElementById('scan-video') || document.getElementById('sc-photo');
        if (!scanning) renderActive(id);
      } catch (err) {
        toast(err.message, 'error');
        throw err;
      }
    };
    const inp = $('#sc-input', active);
    // Don't auto-focus on phones — it opens the keyboard and collapses the scan UI.
    if (inp && window.matchMedia('(pointer: fine)').matches) inp.focus();

    // Partial tag / serial → live list of the devices it could be. A handheld
    // scanner still just types + Enter; this only helps manual entry, where the
    // operator can read half a worn label and pick the rest from the list.
    const sugBox = $('#sc-suggest', active);
    let sugItems = [];
    let sugIdx = -1;
    let sugTimer = null;
    let sugSeq = 0;

    const hideSug = () => {
      sugSeq += 1; // invalidate any in-flight lookup
      clearTimeout(sugTimer);
      sugItems = []; sugIdx = -1;
      sugBox.innerHTML = '';
      sugBox.classList.add('hidden');
      inp.setAttribute('aria-expanded', 'false');
    };
    /** Escape, then wrap the matched slice in <mark> (indices are pre-escape). */
    const highlight = (text, term) => {
      const s = String(text || '');
      if (!s) return '—';
      const i = s.toLowerCase().indexOf(term.toLowerCase());
      if (i < 0 || !term) return esc(s);
      return `${esc(s.slice(0, i))}<mark>${esc(s.slice(i, i + term.length))}</mark>${esc(s.slice(i + term.length))}`;
    };
    const renderSug = (term) => {
      sugBox.classList.remove('hidden');
      inp.setAttribute('aria-expanded', 'true');
      if (!sugItems.length) {
        sugBox.innerHTML = `<div class="sc-sug-empty cell-sub">${esc(t('stock.suggestNone'))}</div>`;
        return;
      }
      sugBox.innerHTML = sugItems.map((a, i) => `
        <button type="button" class="sc-sug${i === sugIdx ? ' on' : ''}" role="option"
          aria-selected="${i === sugIdx}" data-sug="${i}">
          <span class="mono sc-sug-tag">${highlight(a.assetTag, term)}</span>
          <span class="sc-sug-main">
            <strong>${esc([a.brand, a.model].filter(Boolean).join(' ') || a.category || '—')}</strong>
            <span class="cell-sub">${highlight(a.serialNumber || '—', term)}${a.location ? ' • ' + esc(a.location) : ''}${a.currentEmployeeName ? ' • ' + esc(a.currentEmployeeName) : ''}</span>
          </span>
          ${a.scanned ? `<span class="pill pill-emerald">${esc(t('stock.counted'))}</span>` : ''}
        </button>`).join('')
        + `<div class="sc-sug-hint cell-sub">${esc(t('stock.suggestHint'))}</div>`;
    };
    const moveSug = (delta) => {
      if (!sugItems.length) return;
      sugIdx = (sugIdx + delta + sugItems.length + 1) % (sugItems.length + 1) - 1;
      sugBox.querySelectorAll('[data-sug]').forEach((b, i) => {
        b.classList.toggle('on', i === sugIdx);
        b.setAttribute('aria-selected', String(i === sugIdx));
      });
      if (sugIdx >= 0) sugBox.querySelector(`[data-sug="${sugIdx}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    const loadSug = async (term) => {
      const seq = ++sugSeq;
      try {
        const items = await api(`/counts/${id}/suggest?q=${encodeURIComponent(term)}`);
        if (seq !== sugSeq || !inp.isConnected) return; // stale response
        sugItems = Array.isArray(items) ? items : [];
        sugIdx = -1;
        renderSug(term);
      } catch { hideSug(); }
    };

    inp.addEventListener('input', () => {
      clearTimeout(sugTimer);
      const term = inp.value.trim();
      if (term.length < 2) { hideSug(); return; }
      sugTimer = setTimeout(() => loadSug(term), 220);
    });
    // mousedown fires before blur, so the click still lands on the option.
    sugBox.addEventListener('mousedown', (e) => {
      const b = e.target.closest('[data-sug]'); if (!b) return;
      e.preventDefault();
      const a = sugItems[Number(b.dataset.sug)];
      if (!a) return;
      hideSug();
      inp.value = '';
      submitScan(a.assetTag);
    });
    inp.addEventListener('blur', () => setTimeout(hideSug, 120));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveSug(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveSug(-1); return; }
      if (e.key === 'Escape') { hideSug(); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        const picked = sugIdx >= 0 ? sugItems[sugIdx] : null;
        const value = picked ? picked.assetTag : inp.value;
        hideSug();
        inp.value = '';
        submitScan(value);
      }
    });
    $('#sc-camera', active).addEventListener('click', () => {
      scanWithCamera(submitScan).finally(() => {
        // Refresh the session panel once the user closes the scanner.
        if (currentOpen === id) renderActive(id);
      });
    });
    $('#sc-close', active).addEventListener('click', () => confirmModal(
      'Close this count and compare against the inventory? No more scans can be added afterwards.',
      async () => {
        const closed = await api(`/counts/${id}/close`, { method: 'POST' });
        toast(t('stock.countClosed'), 'success');
        Views.stockcount(el, {});
        showCountResult(closed);
      }));
  }

  function showCountResult(c) {
    const s = c.summary || {};
    const foundList = Array.isArray(s.foundDevices) ? s.foundDevices : [];
    const missingList = Array.isArray(s.missing) ? s.missing : [];
    const unexpectedList = Array.isArray(s.unexpected) ? s.unexpected : [];

    const rows = [
      ...foundList.map((m) => ({ ...m, outcome: 'found' })),
      ...missingList.map((m) => ({ ...m, outcome: 'missing' })),
      ...unexpectedList.map((u) => ({
        assetTag: u, brand: '', model: '', category: '', status: '', location: '',
        holder: '', serialNumber: '', outcome: 'unknown',
      })),
    ];

    const isAssigned = (r) => r.outcome !== 'unknown'
      && (r.status === 'Assigned' || !!(r.holder && String(r.holder).trim()));

    openModal({
      title: `${t('stock.resultTitle')} — ${c.name}`,
      wide: true,
      body: `
        <div class="grid grid-4" style="margin-bottom:16px">
          <div class="card card-pad metric"><h3 class="card-title">Expected</h3><div class="metric-value">${s.expected ?? 0}</div></div>
          <div class="card card-pad metric"><h3 class="card-title">${esc(t('stock.filterFound'))}</h3><div class="metric-value" style="color:var(--emerald-600)">${s.found ?? foundList.length}</div></div>
          <div class="card card-pad metric"><h3 class="card-title">${esc(t('stock.filterMissing'))}</h3><div class="metric-value" style="color:var(--rose-700)">${s.missingCount ?? missingList.length}</div></div>
          <div class="card card-pad metric"><h3 class="card-title">${esc(t('stock.filterUnknown'))}</h3><div class="metric-value">${s.unexpectedCount ?? unexpectedList.length}</div></div>
        </div>
        <div class="toolbar" style="margin-bottom:10px">
          <label class="cell-sub" style="display:flex;align-items:center;gap:6px">
            ${esc(t('stock.filterResult'))}
            <select id="sc-f-outcome" style="width:auto">
              <option value="all">${esc(t('stock.filterAll'))}</option>
              <option value="found">${esc(t('stock.filterFound'))}</option>
              <option value="missing">${esc(t('stock.filterMissing'))}</option>
              <option value="unknown">${esc(t('stock.filterUnknown'))}</option>
            </select>
          </label>
          <label class="cell-sub" style="display:flex;align-items:center;gap:6px">
            ${esc(t('stock.filterAssignment'))}
            <select id="sc-f-assign" style="width:auto">
              <option value="all">${esc(t('stock.filterAll'))}</option>
              <option value="assigned">${esc(t('stock.filterAssigned'))}</option>
              <option value="unassigned">${esc(t('stock.filterUnassigned'))}</option>
            </select>
          </label>
          <div class="search-box" style="flex:1;min-width:160px">
            <span class="ms">search</span>
            <input type="search" id="sc-f-q" placeholder="${esc(t('stock.searchDevices'))}" autocomplete="off">
          </div>
          <span class="spacer"></span>
          <span id="sc-f-count" class="cell-sub"></span>
        </div>
        <div class="table-wrap" style="max-height:380px;overflow-y:auto">
          <table class="data">
            <thead><tr>
              <th>${esc(t('stock.colOutcome'))}</th>
              <th>Tag</th><th>Device</th><th>Status</th><th>Location</th><th>Holder</th>
            </tr></thead>
            <tbody id="sc-f-tbody"></tbody>
          </table>
        </div>
        <div id="sc-f-empty" class="cell-sub" style="display:none;margin-top:10px">${esc(t('stock.noFilterMatch'))}</div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close') || 'Close')}</button>
        <button class="btn btn-primary" id="sc-export"><span class="ms">download</span> ${esc(t('stock.exportFiltered'))}</button>`,
      onMount(overlay) {
        const tbody = $('#sc-f-tbody', overlay);
        const empty = $('#sc-f-empty', overlay);
        const countEl = $('#sc-f-count', overlay);
        const outcomeSel = $('#sc-f-outcome', overlay);
        const assignSel = $('#sc-f-assign', overlay);
        const qInp = $('#sc-f-q', overlay);
        let filtered = rows.slice();

        const outcomeLabel = (o) => {
          if (o === 'found') return `<span class="pill pill-emerald">${esc(t('stock.filterFound'))}</span>`;
          if (o === 'missing') return `<span class="pill pill-rose">${esc(t('stock.filterMissing'))}</span>`;
          return `<span class="pill pill-amber">${esc(t('stock.filterUnknown'))}</span>`;
        };

        const apply = () => {
          const outcome = outcomeSel.value;
          const assign = assignSel.value;
          const q = (qInp.value || '').trim().toLowerCase();
          filtered = rows.filter((r) => {
            if (outcome !== 'all' && r.outcome !== outcome) return false;
            if (assign === 'assigned') {
              if (r.outcome === 'unknown' || !isAssigned(r)) return false;
            } else if (assign === 'unassigned') {
              if (r.outcome === 'unknown' || isAssigned(r)) return false;
            }
            if (q) {
              const hay = [r.assetTag, r.brand, r.model, r.category, r.status, r.location, r.holder, r.serialNumber]
                .map((x) => String(x || '').toLowerCase()).join(' ');
              if (!hay.includes(q)) return false;
            }
            return true;
          });
          countEl.textContent = `${filtered.length} / ${rows.length}`;
          empty.style.display = filtered.length ? 'none' : '';
          tbody.innerHTML = filtered.map((r) => `
            <tr>
              <td>${outcomeLabel(r.outcome)}</td>
              <td class="mono">${esc(r.assetTag || '—')}</td>
              <td>${r.outcome === 'unknown' ? '—' : `${esc(r.brand || '')} ${esc(r.model || '')}`.trim() || '—'}</td>
              <td>${r.status ? badge(r.status) : '—'}</td>
              <td class="cell-sub">${esc(r.location || '—')}</td>
              <td class="cell-sub">${esc(r.holder || '—')}</td>
            </tr>`).join('');
        };

        outcomeSel.addEventListener('change', apply);
        assignSel.addEventListener('change', apply);
        qInp.addEventListener('input', apply);
        apply();

        $('#sc-export', overlay).addEventListener('click', () => {
          const date = new Date().toISOString().slice(0, 10);
          const parts = ['stock-count', outcomeSel.value, assignSel.value, date]
            .filter((p) => p && p !== 'all');
          csvDownload(
            `${parts.join('-')}.csv`,
            ['Outcome', 'Asset Tag', 'Serial', 'Brand', 'Model', 'Category', 'Status', 'Location', 'Holder'],
            filtered.map((r) => [
              r.outcome, r.assetTag, r.serialNumber || '', r.brand, r.model,
              r.category, r.status, r.location || '', r.holder || '',
            ])
          );
        });
      },
    });
  }

  if (canDo) {
    $('#sc-new', el).addEventListener('click', () => formModal({
      title: 'Start a new stock count',
      fields: [
        { name: 'name', label: 'Count name', placeholder: `e.g. ${new Date().getFullYear()} Q${Math.ceil((new Date().getMonth() + 1) / 3)} sayım`, full: true },
        { name: 'location', label: 'Limit to location (optional)', type: 'select', value: '',
          options: [{ value: '', label: 'All locations' }, ...(AppConfig.locations || [])] },
      ],
      submitLabel: 'Start count',
      async onSubmit(d) {
        const c = await api('/counts', { method: 'POST', body: { name: d.name, location: d.location || null } });
        toast(`Count "${c.name}" started — begin scanning`, 'success');
        Views.stockcount(el, { open: c.id });
      },
    }));
  }

  bindView(el, async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.scOpen) { renderActive(b.dataset.scOpen); window.scrollTo(0, 0); }
    if (b.dataset.scResult) {
      const c = await api('/counts/' + b.dataset.scResult);
      showCountResult(c);
    }
  });

  // Live-sync scans from other devices while a session is open on screen.
  const poll = setInterval(() => {
    if (!el.isConnected) return clearInterval(poll);
    const cur = active.querySelector('#sc-input');
    // Only refresh when the operator isn't mid-typing.
    if (currentOpen && (!cur || !cur.value)) renderActive(currentOpen);
  }, 7000);

  renderActive(openId);
};

/* ============================== MOBILE LINES ============================== */
/** Search-based employee picker (works with thousands of employees). */
function pickEmployee(title, onPick) {
  openModal({
    title,
    body: `
      <div class="search-box"><span class="ms">search</span>
        <input id="pe-search" placeholder="Search by name, email or department…" autocomplete="off"></div>
      <div id="pe-list" style="max-height:300px;overflow-y:auto;margin-top:10px">
        <div class="cell-sub">Type at least 2 characters to search…</div>
      </div>`,
    foot: '<button class="btn btn-outline" data-close>Cancel</button>',
    onMount(overlay) {
      const inp = $('#pe-search', overlay);
      const list = $('#pe-list', overlay);
      let timer = null;
      const render = (emps) => {
        list.innerHTML = emps.length === 0 ? '<div class="cell-sub">No matching employees.</div>' :
          emps.map((p) => `
          <div class="emp-option" data-pe="${esc(p.id)}" data-pename="${esc(p.fullName)}">
            <span class="avatar">${esc(initials(p.fullName))}</span>
            <div class="grow"><strong>${esc(p.fullName)}</strong>
              <span class="cell-sub">${esc(p.department || '—')} • ${esc(p.email)}</span></div>
          </div>`).join('');
        list.querySelectorAll('[data-pe]').forEach((r) => r.addEventListener('click', () => {
          closeModal();
          onPick({ id: r.dataset.pe, fullName: r.dataset.pename });
        }));
      };
      inp.focus();
      inp.addEventListener('input', () => {
        clearTimeout(timer);
        const term = inp.value.trim();
        if (term.length < 2) { list.innerHTML = '<div class="cell-sub">Type at least 2 characters to search…</div>'; return; }
        timer = setTimeout(async () => {
          try { render(employeeList(await api(`/employees?status=Active&limit=30&search=${encodeURIComponent(term)}`)).items); }
          catch { render([]); }
        }, 220);
      });
    },
  });
}

/**
 * Group a stored phone number for reading.
 *
 * A number people say out loud in pairs should be set the same way. Whatever a
 * site already types in is respected — the moment the string carries a space,
 * somebody has chosen a grouping and we do not know better. Only an unbroken
 * run of digits is regrouped, and only into shapes we can actually recognise;
 * anything else comes back untouched rather than mangled.
 */
function fmtPhone(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s || /\s/.test(s)) return s;
  const plus = s.startsWith('+');
  const d = s.replace(/\D/g, '');
  if (plus && d.length === 12) return `+${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8, 10)} ${d.slice(10)}`;
  if (!plus && d.length === 11 && d[0] === '0') return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7, 9)} ${d.slice(9)}`;
  if (!plus && d.length === 10) return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8)}`;
  return s;
}

/**
 * Mobile lines.
 *
 * A line is not an object on a shelf; it is a bill that renews every month
 * whether or not anybody is using it. So the page opens with what the estate
 * costs and how much of that is going nowhere, and it orders itself by that:
 * lines nobody holds come first, because those are the ones quietly charging.
 *
 * The number is the identity of the record, so it is the one thing set large.
 * Everything else stays quiet, and colour appears only on money being wasted
 * and on a status that is not "Active".
 */
Views.lines = async function (el, params = {}) {
  const generation=el.dataset.navGen;
  const canCreate = Auth.canIamOp('line','create');
  const canEdit = Auth.canIamOp('line','update');
  const canAssign = Auth.canIam('line', 'assign') || Auth.canIam('line', 'manage');
  const canUnassign = Auth.canIam('line', 'unassign') || Auth.canIam('line', 'manage');
  const canViewCosts = Auth.canIam('line', 'view_confidential') || Auth.can('canViewLineCosts');

  const q = new URLSearchParams();
  if (params.search) q.set('search', params.search);
  if (params.status) q.set('status', params.status);
  const filtered = !!(params.search || params.status);
  // The opening sentence is a standing fact about the whole account, so it must
  // not change shape while somebody types in the search box. The list below it
  // is the filtered view; only when a filter is on is a second read needed.
  const [items, whole] = await Promise.all([
    fetchInventoryPages('/lines' + (filtered?'?'+q.toString():'')),
    filtered ? fetchInventoryPages('/lines') : Promise.resolve(null),
  ]);
  if(generation!==el.dataset.navGen)return;
  const estate = whole || items;

  // A line set aside for an onboarding is not waste — it is about to be used —
  // so it never counts towards the idle total, and the row says who it waits for.
  const isIdle = (l) => l.status === 'Active' && !l.currentEmployeeId && !l.reservedForEmployeeId;
  const sumCost = (rows) => rows.reduce((s2, l) => s2 + Number(l.monthlyCost || 0), 0);
  const activeAll = estate.filter((l) => l.status === 'Active');
  const idleAll = estate.filter(isIdle);

  const fill = (key, vals) => {
    let out = t(key) || '';
    Object.entries(vals).forEach(([k, v]) => { out = out.split('{' + k + '}').join(v); });
    return out;
  };
  const nLines = (n) => (t('lines.nLines') || '{n}').replace('{n}', n);
  /* A total is read as a size, not as an invoice, so it drops the minor unit.
     A single line keeps its exact price, because that one IS an invoice line. */
  const money0 = (n) => {
    try {
      return new Intl.NumberFormat(moneyLocale(), {
        style: 'currency', currency: appCurrency(), maximumFractionDigits: 0,
      }).format(Math.round(Number(n) || 0));
    } catch { return fmtMoney(n); }
  };

  /* The lede. Money when the account may see it, counts when it may not —
     never a row of metric tiles, which says the total without ever saying
     where it leaks. */
  const ledeHtml = (() => {
    const head = canViewCosts
      ? fill('lines.ledeSpend', { amount: `<b>${esc(money0(sumCost(activeAll)))}</b>`, n: activeAll.length })
      : fill('lines.ledeCount', { n: estate.length });
    if (!idleAll.length) return `<p class="ln-lede">${head} ${esc(t('lines.ledeAllHeld'))}</p>`;
    const tail = canViewCosts
      ? fill('lines.ledeIdle', { amount: `<b>${esc(money0(sumCost(idleAll)))}</b>`, n: idleAll.length })
      : fill('lines.ledeIdleCount', { n: idleAll.length });
    return `<p class="ln-lede">${head} <span class="ln-leak">${tail}</span></p>`;
  })();

  /* Icon buttons, like the hardware list. Two reasons beyond consistency: a
     word next to a row of figures competes with them, and a button whose width
     changes with the translation would knock the money column out of line —
     each row is its own grid, so only a constant width keeps the column true. */
  const iconBtn = (attr, id, icon, label, extra = '') =>
    `<button type="button" class="hw-icon-btn" data-${attr}="${esc(id)}"${extra} title="${esc(label)}" aria-label="${esc(label)}"><span class="ms">${icon}</span></button>`;
  const rowActions = (l) => `${l.currentEmployeeId
    ? (canUnassign ? iconBtn('line-unassign', l.id, 'undo', t('lines.takeBack')) : '')
    : (canAssign && l.status === 'Active' ? iconBtn('line-assign', l.id, 'person_add', t('lines.assignBtn'), ` data-num="${esc(l.phoneNumber)}"`) : '')}
    ${canEdit ? iconBtn('line-edit', l.id, 'edit', t('common.edit')) : ''}`;

  /* Operator and plan sit on one line without a separator character: the
     operator carries the weight, the plan does not. A middle dot between them
     would be one more piece of chrome saying nothing. */
  /* An account that may not see line costs gets the money track removed
     outright rather than left standing empty. */
  const rowHtml = (l) => `<div class="ln-row${canViewCosts ? '' : ' ln-nocost'}">
      <div class="ln-num">${esc(fmtPhone(l.phoneNumber))}</div>
      <div class="ln-plan">
        ${l.operator ? `<span class="ln-op">${esc(l.operator)}</span>` : ''}
        ${l.plan ? `<span>${esc(l.plan)}</span>` : ''}
      </div>
      <div class="ln-who">${esc(l.currentEmployeeName || '')}</div>
      ${canViewCosts && l.monthlyCost != null
    ? `<div class="ln-cost">${esc(fmtMoney(l.monthlyCost))}<span class="ln-per">${esc(t('lines.perMonth'))}</span></div>` : ''}
      <div class="ln-act">${rowActions(l)}</div>
    </div>`;

  /* Sort on the subscriber number, not the string as typed. One estate holds
     "+90 530 100 21 09" beside a bare "5301002107" — the same kind of number
     written two ways — and comparing raw strings files them under their
     punctuation and country code instead of their value. The last ten digits
     are the part that identifies the subscriber; anything shorter is compared
     whole, and the raw string breaks a tie so the order never wobbles. */
  const sortKeyOf = (l) => {
    const d = String(l.phoneNumber || '').replace(/\D/g, '');
    return d.length > 10 ? d.slice(-10) : d.padStart(10, ' ');
  };
  const byNumber = (a, b) => sortKeyOf(a).localeCompare(sortKeyOf(b))
    || String(a.phoneNumber || '').localeCompare(String(b.phoneNumber || ''));
  const group = (name, rows, { leak = false, billing = true } = {}) => {
    if (!rows.length) return '';
    // Suspended and cancelled lines carry a stored price but are not charging
    // it, so no total is printed over them — the row keeps the plan's price.
    const cost = canViewCosts && billing && rows.length > 1 ? sumCost(rows) : null;
    return `<section class="ln-group">
      <header class="ln-group-head">
        <h3 class="ln-group-name${leak ? ' is-leak' : ''}">${esc(name)}</h3>
        <span class="ln-group-n">${esc(nLines(rows.length))}</span>
        ${cost ? `<span class="ln-group-cost">${esc(fmtMoney(cost))}</span>` : ''}
      </header>
      <div class="ln-list">${rows.slice().sort(byNumber).map(rowHtml).join('')}</div>
    </section>`;
  };

  const shown = {
    idle: items.filter(isIdle),
    reserved: items.filter((l) => l.status === 'Active' && !l.currentEmployeeId && l.reservedForEmployeeId),
    held: items.filter((l) => l.status === 'Active' && l.currentEmployeeId),
    susp: items.filter((l) => l.status === 'Suspended'),
    canc: items.filter((l) => l.status === 'Cancelled'),
  };

  const emptyHtml = `<div class="table-empty" style="padding:36px 16px">${esc(filtered ? t('lines.noMatch') : t('lines.noLinesYet'))}</div>`;

  el.innerHTML = `
    ${pageHead(t('nav.lines') || 'Mobile Lines', '', canCreate
    ? `<button class="btn btn-primary" id="line-new"><span class="ms">sim_card</span> ${esc(t('lines.newLine'))}</button>` : '')}
    ${ledeHtml}
    <div class="ln-tools">
      <div class="search-box" style="flex:1;min-width:0;max-width:340px"><span class="ms">search</span>
        <input type="search" id="line-search" placeholder="${esc(t('lines.searchPh'))}" value="${esc(params.search || '')}"></div>
      <select id="line-status" style="width:auto">
        <option value="">${esc(t('lines.allStatuses'))}</option>
        ${[['Active', t('lines.stActive')], ['Suspended', t('lines.stSuspended')], ['Cancelled', t('lines.stCancelled')]].map(([st, lbl]) => `<option value="${st}" ${params.status === st ? 'selected' : ''}>${esc(lbl)}</option>`).join('')}
      </select>
    </div>
    ${items.length ? `${group(t('lines.grpIdle'), shown.idle, { leak: true })}
      ${group(t('lines.reservedFor'), shown.reserved)}
      ${group(t('lines.grpHeld'), shown.held)}
      ${group(t('lines.stSuspended'), shown.susp, { billing: false })}
      ${group(t('lines.stCancelled'), shown.canc, { billing: false })}` : emptyHtml}`;

  const rerender = (p) => Views.lines(el, { ...params, ...p });
  $('#line-search', el).addEventListener('change', (e) => rerender({ search: e.target.value }));
  $('#line-status', el).addEventListener('change', (e) => rerender({ status: e.target.value }));

  await Companies.load().catch(() => {});
  const lineForm = (line) => formModal({
    title: line ? (t('lines.editTitle') || 'Edit {num}').replace('{num}', line.phoneNumber) : t('lines.newTitle'),
    fields: [
      { name: 'phoneNumber', label: `${t('lines.fPhone')} *`, required: true, value: line?.phoneNumber, placeholder: t('lines.phonePh') },
      { name: 'operator', label: t('lines.operator'), value: line?.operator, placeholder: 'Turkcell / Vodafone / Türk Telekom' },
      { name: 'plan', label: t('lines.fPlan'), value: line?.plan, placeholder: t('lines.planPh') },
      { name: 'simSerial', label: t('lines.fSim'), value: line?.simSerial },
      ...(canViewCosts
        ? [{ name: 'monthlyCost', label: (t('lines.fMonthlyCost') || 'Monthly cost ({cur})').replace('{cur}', appCurrency()), type: 'number', step: '0.01', value: line?.monthlyCost }]
        : []),
      { name: 'status', label: t('common.status'), type: 'select', value: line?.status || 'Active', options: [{ value: 'Active', label: t('lines.stActive') }, { value: 'Suspended', label: t('lines.stSuspended') }, { value: 'Cancelled', label: t('lines.stCancelled') }] },
      // Which entity holds the subscription. Like a laptop, a line can still be
      // handed to an employee of another group company.
      ...(Companies.isMulti() ? [{
        name: 'companyId', label: t('co.field'), type: 'select',
        value: line?.companyId || Companies.defaultId() || '',
        options: [{ value: '', label: t('co.noCompany') },
          ...Companies.active().map((c) => ({ value: c.id, label: c.name }))],
      }] : []),
      { name: 'notes', label: t('lines.fNotes'), type: 'textarea', full: true, value: line?.notes },
    ],
    async onSubmit(d) {
      if (line) await api(`/lines/${line.id}`, { method: 'PUT', body: d });
      else await api('/lines', { method: 'POST', body: d });
      toast(line ? t('lines.updated') : t('lines.registered'), 'success');
      rerender({});
    },
  });

  if (canCreate) $('#line-new', el).addEventListener('click', () => lineForm(null));

  bindView(el, async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.lineEdit && canEdit) return lineForm(items.find((l) => l.id === b.dataset.lineEdit));
    if (b.dataset.lineAssign && canAssign) {
      return pickEmployee((t('lines.assignToTitle') || 'Assign {num} to…').replace('{num}', b.dataset.num), async (emp) => {
        try {
          const r = await api(`/lines/${b.dataset.lineAssign}/assign`, { method: 'POST', body: { employeeId: emp.id } });
          toast((t('lines.assignedToast') || '{num} assigned to {emp}').replace('{num}', r.phoneNumber).replace('{emp}', r.currentEmployeeName), 'success');
          rerender({});
        } catch (err) { toast(err.message, 'error'); }
      });
    }
    if (b.dataset.lineUnassign && canUnassign) {
      try {
        const r = await api(`/lines/${b.dataset.lineUnassign}/unassign`, { method: 'POST' });
        toast((t('lines.takenBack') || '{num} taken back').replace('{num}', r.phoneNumber), 'success');
        rerender({});
      } catch (err) { toast(err.message, 'error'); }
    }
  });
};

/* ========================== EXCEL/CSV MIGRATION ========================== */
const IMPORT_COLUMNS = ['employeeName', 'employeeEmail', 'department', 'title', 'assetTag',
  'category', 'brand', 'model', 'serialNumber', 'mac', 'imei', 'imei2',
  'cpu', 'ram', 'storage', 'os', 'location', 'purchaseDate'];

/** Turkish + informal aliases → canonical template keys (after space/case strip). */
const IMPORT_ALIASES = {
  employeeName: ['employeename', 'calisanadi', 'çalışanadı', 'adisoyadi', 'adsoyad', 'personeladi', 'personel'],
  employeeEmail: ['employeeemail', 'calisanemail', 'çalışanemail', 'eposta', 'email', 'mail', 'e-posta'],
  department: ['department', 'departman', 'birim', 'bolum', 'bölüm'],
  title: ['title', 'unvan', 'ünvan', 'gorev', 'görev', 'jobtitle'],
  assetTag: ['assettag', 'demirbasno', 'demirbaşno', 'etiket', 'tag', 'envanterno'],
  category: ['category', 'kategori', 'tur', 'tür'],
  brand: ['brand', 'marka'],
  model: ['model'],
  serialNumber: ['serialnumber', 'serino', 'serinumarasi', 'serinumara', 'sn'],
  mac: ['mac', 'macaddress', 'macethernet'],
  imei: ['imei', 'imei1'],
  imei2: ['imei2', 'ikinciimei', 'imeiiki'],
  cpu: ['cpu', 'islemci', 'işlemci'],
  ram: ['ram', 'bellek'],
  storage: ['storage', 'disk', 'depolama', 'hdd', 'ssd'],
  os: ['os', 'isletimsistemi', 'işletimsistemi'],
  location: ['location', 'lokasyon', 'konum', 'yer'],
  purchaseDate: ['purchasedate', 'satinalmatarihi', 'satınalmatarihi', 'alimtarihi'],
};

function downloadImportTemplate() {
  const sample1 = ['Ahmet Yılmaz', 'ahmet.yilmaz@firma.com', 'Bilgi Teknolojileri', 'Sistem Uzmanı', '',
    'Laptop', 'Dell', 'Latitude 5540', 'SN-ORNEK-1', 'AA:BB:CC:DD:EE:FF', '', '',
    'Intel i5-1235U', '16GB', '512GB SSD', 'Windows 11 Pro', 'Main Office', '2024-03-15'];
  const sample2 = ['', '', '', '', '', 'Monitor', 'LG', '27UP850', 'SN-ORNEK-2', '', '', '',
    '', '', '', '', 'Warehouse', '2023-11-02'];
  // Phone row shows the IMEI columns in use (dual-SIM: imei + imei2).
  const sample3 = ['Ayşe Demir', 'ayse.demir@firma.com', 'Satış', 'Satış Uzmanı', '',
    'Phone', 'Apple', 'iPhone 15', 'SN-ORNEK-3', '', '359123456789012', '359123456789013',
    '', '', '256GB', 'iOS 18', 'Main Office', '2024-05-10'];
  csvDownload('itacm-import-template.csv', IMPORT_COLUMNS, [sample1, sample2, sample3]);
  toast(t('imp.templateToast') || 'Template downloaded — fill in Excel, save as CSV, then upload', 'success');
}

function importHeaderKey(raw) {
  const stripped = String(raw || '').replace(/\s+/g, '').toLowerCase()
    .replace(/ı/g, 'i').replace(/İ/g, 'i')
    .replace(/ş/g, 's').replace(/Ş/g, 's')
    .replace(/ğ/g, 'g').replace(/Ğ/g, 'g')
    .replace(/ü/g, 'u').replace(/Ü/g, 'u')
    .replace(/ö/g, 'o').replace(/Ö/g, 'o')
    .replace(/ç/g, 'c').replace(/Ç/g, 'c')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const [canon, aliases] of Object.entries(IMPORT_ALIASES)) {
    const list = aliases.map((a) => a.toLowerCase()
      .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g')
      .replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    if (list.includes(stripped) || stripped === canon.toLowerCase()) return canon;
  }
  return null;
}

/** Map arbitrary header spellings onto template keys; report ignored headers. */
function normalizeImportRows(rows, headersFromFile = null) {
  const ignored = [];
  const headerSource = headersFromFile
    || (rows[0] ? Object.keys(rows[0]) : []);
  const map = {};
  for (const h of headerSource) {
    const key = importHeaderKey(h);
    if (key) map[h] = key;
    else if (String(h || '').trim()) ignored.push(String(h).trim());
  }
  const out = rows.map((r) => {
    const row = {};
    for (const [k, v] of Object.entries(r)) {
      const key = map[k] || importHeaderKey(k);
      if (key) row[key] = v;
    }
    return row;
  });
  return { rows: out, ignoredHeaders: [...new Set(ignored)] };
}

async function readInventoryFile(file) {
  if(!/\.xlsx$/i.test(file.name))return parseCsv(await file.text());
  if(!window.ExcelJS)await new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/js/vendor/exceljs.min.js';
    script.onload=resolve;
    script.onerror=()=>reject(new Error(t('common.error')));
    document.head.appendChild(script);
  });
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet=workbook.worksheets[0];
  if(!sheet)return [];
  const headers=[];
  const list=[];
  sheet.getRow(1).eachCell((cell,i)=>{if(cell.text.trim())headers.push([i,cell.text.trim()]);});
  sheet.eachRow((row,n)=>{
    if(n===1)return;
    const values=headers.map(([i,label])=>{
      const cell=row.getCell(i);
      return [label,cell.value instanceof Date ? cell.value.toISOString().slice(0,10) : cell.text.trim()];
    });
    if(values.some(([,v])=>v))list.push(Object.fromEntries(values));
  });
  return list;
}

function showImportModal(onDone) {
  if (!Auth.canIam('asset', 'import')) {
    toast('Import requires asset:import permission', 'error');
    return;
  }
  if (!(Auth.profile && (Auth.profile.role === 'Owner' || Auth.profile.role === 'Admin'))) {
    toast(t('imp.ownerAdminOnly') || 'Inventory import is limited to Owner and Admin.', 'error');
    return;
  }

  let state = {
    step: 1,
    fileName: '',
    rows: null,
    ignoredHeaders: [],
    plan: null,
    result: null,
    awaitingConfirm: false,
  };

  const canImport = () => state.plan && state.plan.assets > 0;

  const renderSteps = () => `
    <div class="imp-steps" aria-hidden="true">
      ${[1, 2, 3, 4].map((n) => {
        const labels = [
          t('imp.stepTemplate') || 'Template',
          t('imp.stepUpload') || 'Upload',
          t('imp.stepAnalyse') || 'Analyse',
          t('imp.stepResult') || 'Result',
        ];
        const cls = n < state.step ? 'done' : (n === state.step ? 'active' : '');
        return `<div class="imp-step ${cls}"><span>${n}</span><b>${esc(labels[n - 1])}</b></div>`;
      }).join('<i></i>')}
    </div>`;

  const renderBody = () => {
    if (state.step === 4 && state.result) {
      const r = state.result;
      return `
        ${renderSteps()}
        <div class="imp-hero success">
          <span class="ms">check_circle</span>
          <div>
            <div class="cell-title">${esc(t('imp.resultTitle') || 'Import complete')}</div>
            <div class="cell-sub">${esc(t('imp.resultHint') || 'Devices, employees and zimmet handovers were created in one transaction.')}</div>
          </div>
        </div>
        <div class="imp-metrics">
          <div class="imp-metric"><span>${r.imported || r.assets || 0}</span><small>${esc(t('imp.devices') || 'Devices')}</small></div>
          <div class="imp-metric"><span>${r.assigned || 0}</span><small>${esc(t('imp.assigned') || 'Assigned')}</small></div>
          <div class="imp-metric"><span>${r.inStock || 0}</span><small>${esc(t('imp.inStock') || 'In stock')}</small></div>
          <div class="imp-metric"><span>${r.handovers || 0}</span><small>${esc(t('imp.handovers') || 'Handovers')}</small></div>
          <div class="imp-metric"><span>${r.employeesNew || 0}</span><small>${esc(t('imp.newEmployees') || 'New employees')}</small></div>
          <div class="imp-metric"><span>${r.errorCount || 0}</span><small>${esc(t('imp.skipped') || 'Skipped')}</small></div>
        </div>
        <div class="imp-actions-row">
          <a class="btn btn-outline btn-sm" href="#/employees"><span class="ms">badge</span> ${esc(t('nav.employees') || 'Employees')}</a>
          <a class="btn btn-outline btn-sm" href="#/handover"><span class="ms">assignment_turned_in</span> ${esc(t('nav.handover') || 'Handover')}</a>
          <a class="btn btn-outline btn-sm" href="#/assets"><span class="ms">devices</span> ${esc(t('nav.hardware') || 'Hardware')}</a>
          ${(r.errors && r.errors.length) ? `<button type="button" class="btn btn-outline btn-sm" id="imp-dl-errors"><span class="ms">download</span> ${esc(t('imp.downloadErrors') || 'Download errors CSV')}</button>` : ''}
        </div>
        ${(r.errors && r.errors.length) ? `
          <div class="gs-section">${esc(t('imp.skippedRows') || 'Skipped rows')}</div>
          <div class="table-wrap imp-table"><table class="data">
            <thead><tr><th style="width:70px">${esc(t('imp.colRow') || 'Row')}</th><th>${esc(t('imp.colProblem') || 'Problem')}</th></tr></thead>
            <tbody>${r.errors.slice(0, 80).map((er) => `<tr><td class="mono">${er.row}</td><td class="cell-sub">${esc(er.error)}</td></tr>`).join('')}</tbody>
          </table></div>` : ''}`;
    }

    if (state.step >= 3 && state.plan) {
      const p = state.plan;
      const preview = p.preview || [];
      const cats = Object.entries(p.categoryCounts || {}).sort((a, b) => b[1] - a[1]);
      const confirmCard = state.awaitingConfirm ? `
        <div class="imp-confirm" role="alertdialog" aria-labelledby="imp-confirm-title">
          <div class="imp-confirm-icon"><span class="ms">rocket_launch</span></div>
          <div class="imp-confirm-body">
            <div class="cell-title" id="imp-confirm-title">${esc(t('imp.confirmTitle') || 'Ready to import?')}</div>
            <p class="cell-sub" style="margin:6px 0 0">
              ${(t('imp.confirmMsg') || 'Import {devices} device(s), create {emp} employee(s), {ho} handover(s). Skip {err} error row(s)?')
                .replace('{devices}', `<strong>${p.assets}</strong>`)
                .replace('{emp}', `<strong>${p.employeesNew}</strong>`)
                .replace('{ho}', `<strong>${p.handovers}</strong>`)
                .replace('{err}', `<strong>${p.errorCount}</strong>`)}
            </p>
            <div class="imp-confirm-actions">
              <button type="button" class="btn btn-outline" id="imp-confirm-cancel">${esc(t('common.cancel') || 'Cancel')}</button>
              <button type="button" class="btn btn-primary" id="imp-confirm-yes">
                <span class="ms">check</span> ${esc(t('imp.confirmYes') || 'Yes, import now')}
              </button>
            </div>
          </div>
        </div>` : '';
      return `
        ${renderSteps()}
        ${confirmCard}
        <div class="imp-file-chip"><span class="ms">draft</span> ${esc(state.fileName || 'file.csv')}
          <span class="cell-sub">· ${p.totalRows} ${esc(t('imp.rows') || 'rows')}</span></div>
        <div class="imp-metrics">
          <div class="imp-metric"><span>${p.assets}</span><small>${esc(t('imp.devices') || 'Devices')}</small></div>
          <div class="imp-metric accent"><span>${p.assigned || 0}</span><small>${esc(t('imp.willAssign') || 'Will assign')}</small></div>
          <div class="imp-metric"><span>${p.inStock || 0}</span><small>${esc(t('imp.willStock') || 'Will stay in stock')}</small></div>
          <div class="imp-metric"><span>${p.handovers}</span><small>${esc(t('imp.handovers') || 'Handovers')}</small></div>
          <div class="imp-metric"><span>${p.employeesNew}</span><small>${esc(t('imp.newEmployees') || 'New employees')}</small></div>
          <div class="imp-metric"><span>${p.employeesExisting || 0}</span><small>${esc(t('imp.existingEmployees') || 'Existing employees')}</small></div>
          <div class="imp-metric"><span>${p.catalogEntries || 0}</span><small>${esc(t('imp.catalogModels') || 'Catalog models')}</small></div>
          <div class="imp-metric"><span>${p.autoTagged || 0}</span><small>${esc(t('imp.autoTags') || 'Auto asset tags')}</small></div>
          <div class="imp-metric ${p.errorCount ? 'warn' : 'ok'}"><span>${p.errorCount}</span><small>${esc(t('imp.errors') || 'Errors')}</small></div>
        </div>
        ${cats.length ? `
          <div class="imp-cat-bar" title="${esc(t('imp.byCategory') || 'By category')}">
            ${cats.slice(0, 8).map(([name, n]) => {
              const pct = Math.max(8, Math.round((n / Math.max(1, p.assets)) * 100));
              return `<div class="imp-cat-chip" style="flex:${n}"><b>${esc(name)}</b><span>${n}</span></div>`;
            }).join('')}
          </div>` : ''}
        ${state.ignoredHeaders.length ? `
          <div class="imp-warn">
            <span class="ms">info</span>
            <div>${esc(t('imp.ignoredHeaders') || 'These columns were ignored (not in the template)')}: 
              <strong>${state.ignoredHeaders.map(esc).join(', ')}</strong></div>
          </div>` : ''}
        ${(p.knownLocations && p.knownLocations.length) ? `
          <div class="imp-tip">
            <span class="ms">location_on</span>
            <div><strong>${esc(t('imp.allowedLocations') || 'Allowed locations')}</strong>
              (Product Catalog): ${p.knownLocations.map(esc).join(' · ')}</div>
          </div>` : ''}
        ${p.errorCount ? `
          <div class="imp-warn">
            <span class="ms">warning</span>
            <div>${esc(t('imp.errorsSkippedHint') || 'Rows with errors will be skipped. Valid rows still import.')}
              <button type="button" class="btn btn-outline btn-sm" id="imp-dl-errors" style="margin-left:8px">${esc(t('imp.downloadErrors') || 'Download errors CSV')}</button>
            </div>
          </div>` : `
          <div class="imp-ok"><span class="ms">check_circle</span> ${esc(t('imp.allValid') || 'Every row is valid.')}</div>`}
        <div class="imp-tabs" role="tablist">
          <button type="button" class="imp-tab active" data-imp-tab="preview">${esc(t('imp.tabPreview') || 'Preview')} (${Math.min(preview.length, 60)})</button>
          <button type="button" class="imp-tab" data-imp-tab="errors">${esc(t('imp.tabErrors') || 'Errors')} (${p.errorCount})</button>
        </div>
        <div id="imp-tab-preview" class="imp-tab-panel">
          <div class="table-wrap imp-table"><table class="data">
            <thead><tr>
              <th>${esc(t('imp.colRow') || 'Row')}</th>
              <th>${esc(t('imp.colDevice') || 'Device')}</th>
              <th>${esc(t('imp.colSerial') || 'Serial')}</th>
              <th>${esc(t('imp.colEmployee') || 'Employee')}</th>
              <th>${esc(t('imp.colDestination') || 'Destination')}</th>
            </tr></thead>
            <tbody>
              ${preview.length === 0 ? `<tr><td colspan="5" class="table-empty">${esc(t('imp.noValidRows') || 'No valid rows')}</td></tr>` :
                preview.map((row) => `
                <tr>
                  <td class="mono">${row.row}</td>
                  <td>
                    <div class="cell-title">${esc(row.brand)} ${esc(row.model)}</div>
                    <div class="cell-sub">${esc(row.category)}${row.assetTag ? ` · <span class="mono">${esc(row.assetTag)}</span>` : ` · ${esc(t('imp.autoTag') || 'auto tag')}`}</div>
                  </td>
                  <td class="mono cell-sub">${esc(row.serialNumber)}</td>
                  <td>
                    ${row.employeeEmail
                      ? `<div>${esc(row.employeeName || '—')}</div>
                         <div class="cell-sub">${esc(row.employeeEmail)}
                           ${row.employeeExisting
                             ? ` · ${esc(t('imp.existing') || 'existing')}`
                             : ` · ${esc(t('imp.willCreate') || 'will create')}`}</div>`
                      : `<span class="cell-sub">—</span>`}
                  </td>
                  <td>${row.destination === 'Assigned'
                    ? `<span class="pill pill-blue">${esc(t('imp.assigned') || 'Assigned')}</span>`
                    : `<span class="pill pill-emerald">${esc(t('imp.inStock') || 'In Stock')}</span>`}</td>
                </tr>`).join('')}
            </tbody>
          </table></div>
          ${(p.assets || 0) > preview.length ? `<div class="cell-sub" style="margin-top:6px">${esc(t('imp.previewCapped') || 'Showing first rows only — all valid rows will still import.')}</div>` : ''}
        </div>
        <div id="imp-tab-errors" class="imp-tab-panel hidden">
          <div class="table-wrap imp-table"><table class="data">
            <thead><tr><th style="width:70px">${esc(t('imp.colRow') || 'Row')}</th><th>${esc(t('imp.colProblem') || 'Problem')}</th></tr></thead>
            <tbody>
              ${(p.errors || []).length === 0
                ? `<tr><td colspan="2" class="table-empty">${esc(t('imp.noErrors') || 'No errors')}</td></tr>`
                : (p.errors || []).slice(0, 100).map((er) => `<tr><td class="mono">${er.row}</td><td class="cell-sub">${esc(er.error)}</td></tr>`).join('')}
            </tbody>
          </table></div>
        </div>`;
    }

    // Steps 1–2: template + upload
    return `
      ${renderSteps()}
      <div class="imp-split">
        <div class="imp-card">
          <div class="imp-card-icon">${iconChip('description', 'indigo')}</div>
          <div class="cell-title">${esc(t('imp.step1Title') || '1 — Template')}</div>
          <p class="cell-sub">${esc(t('imp.step1Body') || 'One row per device. Fill employee columns to create zimmet automatically; leave blank for stock.')}</p>
          <ul class="imp-bullets">
            <li>${esc(t('imp.bulletEmployees') || 'Creates employees (deduped by email)')}</li>
            <li>${esc(t('imp.bulletHandover') || 'One handover document per employee')}</li>
            <li>${esc(t('imp.bulletTags') || 'Auto asset tags when the column is empty')}</li>
          </ul>
          <button type="button" class="btn btn-outline" id="imp-template"><span class="ms">download</span> ${esc(t('imp.downloadTemplate') || 'Download CSV template')}</button>
        </div>
        <div class="imp-card" id="imp-drop">
          <div class="imp-card-icon">${iconChip('upload_file', 'emerald')}</div>
          <div class="cell-title">${esc(t('imp.step2Title') || '2 — Upload CSV')}</div>
          <p class="cell-sub">${esc(t('imp.step2Body') || 'Save from Excel as CSV (; or ,). Turkish headers like Marka / Seri No are accepted. Locations must match Product Catalog.')}</p>
          <label class="imp-dropzone" for="imp-file">
            <span class="ms">cloud_upload</span>
            <strong>${esc(t('imp.dropHint') || 'Drop CSV here or click to browse')}</strong>
            <span class="cell-sub">.xlsx / .csv · 5.000</span>
          </label>
          <input type="file" id="imp-file" accept=".xlsx,.csv,text/csv" hidden>
          <div id="imp-upload-status" class="cell-sub" style="margin-top:8px"></div>
        </div>
      </div>`;
  };

  const footForStep = () => {
    if (state.step === 4) {
      return `<button class="btn btn-primary" data-close><span class="ms">done</span> ${esc(t('common.close') || 'Close')}</button>`;
    }
    if (state.step >= 3) {
      return `
        <button class="btn btn-outline" id="imp-back">${esc(t('common.back') || 'Back')}</button>
        <button class="btn btn-outline" data-close>${esc(t('common.cancel') || 'Cancel')}</button>
        <button class="btn btn-primary" id="imp-commit" ${canImport() && !state.awaitingConfirm ? '' : 'disabled'}>
          <span class="ms">rocket_launch</span>
          ${esc(t('imp.confirmImport') || 'Confirm import')}
          ${canImport() ? ` (${state.plan.assets})` : ''}
        </button>`;
    }
    return `<button class="btn btn-outline" data-close>${esc(t('common.cancel') || 'Cancel')}</button>`;
  };

  openModal({
    title: t('imp.title') || 'Import inventory & zimmet',
    wide: true,
    body: `<div id="imp-root">${renderBody()}</div>`,
    foot: `<div id="imp-foot">${footForStep()}</div>`,
    onMount(overlay) {
      const root = () => $('#imp-root', overlay);
      const foot = () => $('#imp-foot', overlay);

      const redraw = () => {
        root().innerHTML = renderBody();
        foot().innerHTML = footForStep();
        bind();
      };

      const downloadErrors = () => {
        const errors = (state.result && state.result.errors) || (state.plan && state.plan.errors) || [];
        if (!errors.length) return;
        csvDownload('itacm-import-errors.csv', ['row', 'error'], errors.map((e) => [e.row, e.error]));
        toast(t('imp.errorsDownloaded') || 'Error report downloaded', 'success');
      };

      const waitForJob = async (job) => {
        while(job?.state==='queued' && overlay.isConnected){
          const msg=$('#imp-confirm-yes',overlay) || $('#imp-upload-status',overlay);
          if(msg)msg.textContent=t('imp.background');
          await new Promise(resolve=>setTimeout(resolve,1500));
          job=await api('/import/inventory/jobs?id='+encodeURIComponent(job.id));
        }
        if(!overlay.isConnected)return null;
        if(job?.state!=='done')throw new Error(job?.result?.error||t('common.error'));
        return job.result;
      };
      const runAnalyse = async (file) => {
        const status = $('#imp-upload-status', overlay);
        if (status) status.textContent = t('imp.analysing') || 'Analysing…';
        try {
          const parsed = await readInventoryFile(file);
          if (!parsed.length) throw new Error(t('imp.noDataRows') || 'No data rows found — is the header row intact?');
          const headers = Object.keys(parsed[0] || {});
          const norm = normalizeImportRows(parsed, headers);
          state.rows = norm.rows;
          state.ignoredHeaders = norm.ignoredHeaders;
          state.fileName = file.name;
          const plan = await api('/import/inventory', { method: 'POST', body: { rows: state.rows, dryRun: true } });
          state.plan = plan;
          state.step = 3;
          redraw();
        } catch (err) {
          if (status) status.innerHTML = `<span class="form-error">${esc(err.message)}</span>`;
          else toast(err.message, 'error');
          state.rows = null;
          state.plan = null;
        }
      };

      const bindDrop = () => {
        const drop = $('#imp-drop', overlay);
        const input = $('#imp-file', overlay);
        if (!drop || !input) return;
        const onFiles = (files) => {
          const file = files && files[0];
          if (!file) return;
          if (!/\.(csv|xlsx)$/i.test(file.name) && file.type && !file.type.includes('csv') && !file.type.includes('text')) {
            toast(t('imp.csvOnly') || 'Please upload a CSV file (Excel → Save as CSV).', 'error');
            return;
          }
          runAnalyse(file);
        };
        input.addEventListener('change', (e) => onFiles(e.target.files));
        ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.add('drag');
        }));
        ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.remove('drag');
        }));
        drop.addEventListener('drop', (e) => onFiles(e.dataTransfer.files));
      };

      const bind = () => {
        $('#imp-template', overlay)?.addEventListener('click', downloadImportTemplate);
        bindDrop();
        overlay.querySelectorAll('[data-imp-tab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            overlay.querySelectorAll('.imp-tab').forEach((b) => b.classList.toggle('active', b === btn));
            const tab = btn.dataset.impTab;
            $('#imp-tab-preview', overlay)?.classList.toggle('hidden', tab !== 'preview');
            $('#imp-tab-errors', overlay)?.classList.toggle('hidden', tab !== 'errors');
          });
        });
        $('#imp-dl-errors', overlay)?.addEventListener('click', downloadErrors);
        $('#imp-back', overlay)?.addEventListener('click', () => {
          state.step = 1;
          state.plan = null;
          state.rows = null;
          state.result = null;
          state.awaitingConfirm = false;
          redraw();
        });
        $('#imp-confirm-cancel', overlay)?.addEventListener('click', () => {
          state.awaitingConfirm = false;
          redraw();
        });
        const runImport = async () => {
          if (!state.rows || !canImport()) return;
          state.awaitingConfirm = false;
          const btn = $('#imp-commit', overlay);
          const yesBtn = $('#imp-confirm-yes', overlay);
          if (btn) {
            btn.disabled = true;
            btn.innerHTML = `<span class="ms">hourglass_top</span> ${esc(t('imp.importing') || 'Importing…')}`;
          }
          if (yesBtn) {
            yesBtn.disabled = true;
            yesBtn.innerHTML = `<span class="ms">hourglass_top</span> ${esc(t('imp.importing') || 'Importing…')}`;
          }
          try {
            const background=state.rows.length>=500;
            const r = await api('/import/inventory', { method: 'POST', body: { rows: state.rows, dryRun: false, background } });
            state.result = background ? await waitForJob(r) : r;
            if(!state.result)return;
            state.step = 4;
            redraw();
            if (onDone) onDone();
          } catch (err) {
            toast(err.message, 'error');
            state.awaitingConfirm = false;
            redraw();
          }
        };
        $('#imp-confirm-yes', overlay)?.addEventListener('click', () => { runImport(); });
        $('#imp-commit', overlay)?.addEventListener('click', () => {
          if (!state.rows || !canImport()) return;
          state.awaitingConfirm = true;
          redraw();
          $('#imp-confirm-yes', overlay)?.focus();
        });
      };

      api('/import/inventory/jobs').then(job=>{
        const status=$('#imp-upload-status',overlay);
        if(!job||!status||state.rows?.length)return;
        const btn=document.createElement('button');
        btn.className='btn btn-outline btn-sm';
        btn.textContent=t('imp.latest')+' · '+fmtDateTime(job.createdAt);
        btn.onclick=async()=>{
          btn.disabled=true;
          try{
            const result=await waitForJob(job);
            if(result){state.result=result;state.plan=result;state.step=4;redraw();if(onDone)onDone();}
          }catch(err){toast(err.message,'error');btn.disabled=false;}
        };
        status.append(btn);
      }).catch(()=>{});
      bind();
    },
  });
}

