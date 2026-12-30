
Views.reports = async function (el, initialTab = 'ready') {
  if (!Auth.canIam('report', 'read') && !Auth.canIam('report', 'export')) {
    el.innerHTML = `<div class="card card-pad"><p class="cell-sub">${tx('common.needPerm', { code: '<strong>report:read</strong>' })}</p></div>`;
    return;
  }
  const generation=el.dataset.navGen;
  const canExport = Auth.canIam('report', 'export');
  const canMaintList = iamCanList('maintenance');
  const canAssetList = iamCanList('asset');
  // The company list decides whether the scope selector, the Company column and
  // the two company reports appear at all — so it has to be loaded before the
  // page is composed, not after.
  if (typeof Companies !== 'undefined') await Companies.load().catch(() => {});
  // Warm the scoped company's logo so a printed report can head the page with it
  // without the print handler having to await anything.
  if (typeof Companies !== 'undefined' && getReportCompany()) {
    Companies.loadLogo(getReportCompany()).catch(() => {});
  }
  const companyScope = repMultiCompany();
  const presetReports = visibleReportDefs();
  const customSourceKeys = visibleCustomSourceKeys();
  const sources = { ...CUSTOM_SOURCES };
  if (customSourceKeys.includes('assets') && Auth.canIam('asset','read') && Auth.canIam('integration','read')) {
    const defs = await api('/integrations/custom-fields/asset').catch(() => []);
    if (el.dataset.navGen !== generation) return;
    sources.assets = {
      ...sources.assets,
      fetch: () => fetchInventoryPages(repQ('/assets?includeFields=1')),
      columns: sources.assets.columns.concat(defs.map(({fieldKey,label}) =>
        ['cf_' + fieldKey, label, row => row.customFields?.[fieldKey] ?? '']))
    };
  }
  const favKey='itacm:reports:'+Auth.profile.uid;
  let favorites=new Set();
  try{ favorites=new Set(JSON.parse(localStorage.getItem(favKey)||'[]')); }catch{}
  const FEATURED = new Set(['inventory', 'eol', 'in-stock', 'assignments', 'open-repairs', 'expiring-licenses', 'low-stock']);

  const [assetsRes, maintenance] = await Promise.all([
    canAssetList ? reportAssets() : Promise.resolve({ items: [] }),
    canMaintList ? reportMaintenance() : Promise.resolve([]),
  ]);
  if(generation!==el.dataset.navGen)return;
  const assets = assetsRes.items || [];
  const sourceIcons = {assets:'devices',employees:'group',maintenance:'build',licenses:'key',software:'apps',consumables:'inventory_2',handovers:'assignment'};
  const state = { range: 30, tab: 'ready', group: 'all', q: '' };
  const toDate = (v) => new Date(v && v._seconds ? v._seconds * 1000 : v);
  const MONTH_MS = 30.44 * 86400000;

  function computeKpis() {
    const now = Date.now();
    const rangeMs = state.range ? state.range * 86400000 : Infinity;
    const inRange = d => {
      const age=d ? now-toDate(d).getTime() : NaN;
      return age>=0 && age<=rangeMs;
    };
    const active = assets.filter((x) => x.status !== 'Scrap' && x.status !== 'Sold');
    const purchased = assets.filter((x) => x.purchaseDate && inRange(x.purchaseDate));
    const tracked = active.map(lifecycleInfo).filter((life) => !life.excluded);
    const withPd = active.filter((x) => x.purchaseDate && toDate(x.purchaseDate).getTime()<=now);
    const avgAge = withPd.length
      ? Math.round(withPd.reduce((s, x) => s + (now - toDate(x.purchaseDate).getTime()), 0) / withPd.length / MONTH_MS) : 0;
    const avgLifecycle = tracked.length
      ? Math.round(tracked.reduce((sum, life) => sum + life.months, 0) / tracked.length) : 0;
    const maintInRange = (maintenance || []).filter((m) => inRange(m.sentDate));
    const spend = maintInRange.reduce((s, m) => s + Number(m.cost || 0), 0);
    const openRepairs = (maintenance || []).filter((m) => !m.returnDate).length;
    const eolSoon = tracked.filter((life) => life.eol && life.pct >= 90).length;
    return {
      totalActive: active.length,
      purchased: purchased.length,
      avgLifecycle,
      avgAge,
      spend,
      openRepairs,
      eolSoon,
      inStock: active.filter((x) => x.status === 'In Stock').length,
      assigned: active.filter((x) => x.status === 'Assigned').length,
    };
  }

  const groups = [...new Set(presetReports.map((r) => r.group))];

  el.innerHTML = `
    ${pageHead('Reports', 'rep.sub', `
      ${companyScope ? `
      <select id="rep-company" class="rep-range" title="${esc(t('rep.companyScope'))}">
        <option value="">${esc(t('rep.allCompanies'))}</option>
        ${Companies.active().map((c) => `
          <option value="${esc(c.id)}"${getReportCompany() === c.id ? ' selected' : ''}>${esc(c.name)}</option>
        `).join('')}
      </select>` : ''}
      <select id="rep-range" class="rep-range" title="${esc(t('rep.window'))}" aria-label="${esc(t('rep.window'))}">
        <option value="30">${esc(t('rep.last30'))}</option>
        <option value="90">${esc(t('rep.last90'))}</option>
        <option value="365">${esc(t('rep.last12mo'))}</option>
        <option value="0">${esc(t('rep.allTime'))}</option>
      </select>
    `)}

    <div id="rep-kpis" class="rep-kpi-row"></div>

    <div class="rep-tabs" role="tablist">
      <button type="button" class="rep-tab on" data-rep-tab="ready" role="tab" aria-selected="true" aria-controls="rep-panel-ready">
        <span class="ms">folder_open</span> ${esc(t('rep.readyReports'))}
        <em>${presetReports.length}</em>
      </button>
      <button type="button" class="rep-tab" data-rep-tab="custom" role="tab" aria-selected="false" aria-controls="rep-panel-custom">
        <span class="ms">tune</span> ${esc(t('rep.buildYourOwn'))}
      </button>
    </div>

    <div id="rep-panel-ready" class="rep-panel">
      <div class="rep-ready-toolbar">
        <div class="search-box rep-ready-search">
          <span class="ms">search</span>
          <input type="search" id="rep-q" placeholder="${esc(t('rep.searchPh'))}" autocomplete="off">
        </div>
        <div class="rep-group-pills" id="rep-groups">
          <button type="button" class="rep-pill on" data-group="all">${esc(t('rep.filterAll'))}</button>
          <button type="button" class="rep-pill" data-group="favorites">★ ${esc(t('v18.favorites'))}</button>
          <button type="button" class="rep-pill" data-group="featured">${esc(t('rep.filterRecommended'))}</button>
          ${groups.map((g) => `<button type="button" class="rep-pill" data-group="${esc(g)}">${esc(t('rep.group.' + g.replace(/[^A-Za-z]/g, '')))}</button>`).join('')}
        </div>
      </div>
      <div id="rep-preset-grid" class="rep-preset-grid"></div>
      ${presetReports.length === 0
        ? `<div class="card card-pad"><p class="cell-sub">${esc(t('rep.noneAllowed'))}</p></div>`
        : ''}
    </div>

    <div id="rep-panel-custom" class="rep-panel hidden">
      ${customSourceKeys.length === 0
        ? `<div class="card card-pad"><p class="cell-sub">${esc(t('crb.noSources'))}</p></div>`
        : `<div class="rep-builder">
          <div class="rep-builder-step">
            <div class="rep-builder-step-label"><span>1</span> ${esc(t('crb.chooseSource'))}</div>
            <div class="rep-source-grid" id="crb-sources">
              ${customSourceKeys.map((k, i) => `
                <button type="button" class="rep-source-card${i === 0 ? ' on' : ''}" data-source="${esc(k)}">
                  <i class="ms" aria-hidden="true">${sourceIcons[k] || 'table_view'}</i>
                  <strong>${esc(t('crb.src.' + k) || sources[k].label)}</strong>
                  <span>${esc((t('crb.nColumns') || '{n} columns').replace('{n}', sources[k].columns.length))}</span>
                </button>`).join('')}
            </div>
            <select id="crb-source" aria-label="${esc(t('crb.chooseSource'))}">
              ${customSourceKeys.map(k => `<option value="${esc(k)}">${esc(t('crb.src.'+k))} (${sources[k].columns.length})</option>`).join('')}
            </select>
          </div>
          <div class="rep-builder-step">
            <div class="rep-builder-step-label"><span>2</span> ${esc(t('crb.filters'))} <em>${esc(t('crb.optional'))}</em></div>
            <div id="crb-filters" class="rep-builder-filters"></div>
          </div>
          <div class="rep-builder-step">
            <div class="rep-builder-step-label"><span>3</span> ${esc(t('crb.columns'))} <output id="crb-count"></output>
              <button type="button" class="btn btn-outline btn-sm" id="crb-all">${esc(t('rep.filterAll'))}</button>
              <button type="button" class="btn btn-outline btn-sm" id="crb-none">${esc(t('crb.none'))}</button>
            </div>
            <div id="crb-cols" class="rep-builder-cols"></div>
          </div>
          <div class="rep-builder-actions">
            <button id="crb-generate" class="btn btn-primary">
              <span class="ms">table_view</span> ${esc(t('crb.generate'))}
            </button>
            <span class="cell-sub">${esc(t('crb.previewNote'))}</span>
          </div>
        </div>`}
    </div>

    <div id="report-result" class="rep-result"></div>`;

  function renderKpis() {
    const a = computeKpis();
    const rangeLabel = state.range === 0 ? t('rep.allTime').toLowerCase() : (t('rep.kpiLast30d') || 'last {n}d').replace('30', state.range).replace('{n}', state.range);
    $('#rep-kpis', el).innerHTML = `
      <div class="card rep-kpi">
        <div class="rep-kpi-head"><span class="rep-kpi-label">${esc(t('rep.kpiActiveInv'))}</span>${iconChip('devices', 'indigo')}</div>
        <div class="rep-kpi-value">${a.totalActive.toLocaleString()}
          <span class="trend-chip flat">${a.assigned} ${esc(t('dash.assigned'))} · ${a.inStock} ${esc(t('dash.inStockText').toLowerCase())}</span></div>
      </div>
      <div class="card rep-kpi">
        <div class="rep-kpi-head"><span class="rep-kpi-label">${esc(t('rep.kpiNewAssets'))}</span>${iconChip('shopping_cart', 'emerald')}</div>
        <div class="rep-kpi-value">${a.purchased}
          <span class="trend-chip flat">${esc(rangeLabel)}</span></div>
      </div>
      <div class="card rep-kpi">
        <div class="rep-kpi-head"><span class="rep-kpi-label">${esc(t('rep.kpiLifecycle'))}</span>${iconChip('timelapse', 'amber')}</div>
        <div class="rep-kpi-value">${a.avgAge}<small>${esc(t('rep.kpiMoAvgAge'))}</small>
          <span class="trend-chip ${a.eolSoon ? 'down' : 'flat'}">${a.eolSoon} ${esc(t('rep.kpiNearEol'))}</span></div>
      </div>
      <div class="card rep-kpi">
        <div class="rep-kpi-head"><span class="rep-kpi-label">${esc(t('rep.kpiRepairs'))}</span>${iconChip('build', 'rose')}</div>
        <div class="rep-kpi-value">${canMaintList ? a.openRepairs : '—'}
          <span class="trend-chip flat">${canMaintList ? `${fmtMoney(a.spend)} · ${esc(rangeLabel)}` : esc(t('common.forbidden'))}</span></div>
      </div>`;
  }

  function filteredPresets() {
    const q = state.q.trim().toLowerCase();
    return presetReports.filter((r) => {
      if (state.group==='favorites'&&!favorites.has(r.id))return false;
      if (state.group === 'featured' && !FEATURED.has(r.id)) return false;
      if (state.group !== 'all' && state.group !== 'featured' && state.group!=='favorites' && r.group !== state.group) return false;
      if (!q) return true;
      return normalizeReportText(`${r.title} ${r.desc} ${r.group} ${t('rep.'+r.id+'.t')} ${t('rep.'+r.id+'.d')}`).includes(normalizeReportText(q));
    });
  }

  function renderPresets() {
    const grid = $('#rep-preset-grid', el);
    if (!grid) return;
    const list = filteredPresets();
    if (!list.length) {
      grid.innerHTML = `<div class="rep-empty cell-sub">${esc(t('common.noResults'))}</div>`;
      return;
    }
    // Featured first when showing all
    const ordered = state.group === 'all'
      ? [...list].sort((a, b) => Number(favorites.has(b.id))-Number(favorites.has(a.id)) || Number(FEATURED.has(b.id)) - Number(FEATURED.has(a.id)) || a.group.localeCompare(b.group) || a.title.localeCompare(b.title))
      : list;
    grid.innerHTML = ordered.map((r) => `
      <div class="v18-report"><button type="button" class="rep-preset-card${FEATURED.has(r.id) ? ' is-featured' : ''}" data-report="${esc(r.id)}">
        <div class="rep-preset-top">
          ${iconChip(r.icon, r.tone)}
          ${FEATURED.has(r.id) ? `<span class="rep-badge">${esc(t('rep.filterRecommended'))}</span>` : `<span class="rep-badge muted">${esc(t('rep.group.' + r.group.replace(/[^A-Za-z]/g, '')))}</span>`}
        </div>
        <div class="rep-preset-title">${esc(t('rep.' + r.id + '.t') || r.title)}</div>
        <div class="rep-preset-desc">${esc(t('rep.' + r.id + '.d') || r.desc)}</div>
        <div class="rep-preset-go"><span>${esc(t('rep.open'))}</span><span class="ms">arrow_forward</span></div>
      </button><button type="button" data-fav="${esc(r.id)}" aria-label="${esc(t('v18.favorites')+' · '+r.title)}" aria-pressed="${favorites.has(r.id)}" class="icon-btn"><span class="ms">${favorites.has(r.id)?'star':'star_outline'}</span></button></div>`).join('');
    grid.onclick=e=>{
      const btn=e.target.closest('[data-fav]');
      if(!btn)return;
      const id=btn.dataset.fav;
      if(favorites.has(id))favorites.delete(id);else favorites.add(id);
      try{localStorage.setItem(favKey,JSON.stringify([...favorites]));}catch{toast(t('ws.storage'),'error');}
      renderPresets();
      [...grid.querySelectorAll('[data-fav]')].find(b=>b.dataset.fav===id)?.focus();
    };
  }

  function normalizeReportText(text) {
    return String(text).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ı/g,'i');
  }
  let revision = 0;
  const result = $('#report-result',el);
  function invalidateReport() {
    revision++;
    result.replaceChildren();
    const count = el.querySelectorAll('#crb-cols input:checked').length;
    const total = el.querySelectorAll('#crb-cols input').length;
    if (total) {
      $('#crb-count',el).textContent = count + ' / ' + total;
      $('#crb-generate',el).disabled = !count;
    }
  }
  function setTab(tab) {
    if (tab === state.tab) return;
    invalidateReport();
    $('#rep-kpis',el).hidden = tab==='custom';
    $('#rep-range',el).hidden = tab==='custom';
    el.querySelectorAll('[data-rep-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.repTab===tab)));
    state.tab = tab;
    if(location.hash.split('?')[0]==='#/reports'){
      const query=new URLSearchParams(location.hash.split('?')[1]);
      if(tab==='custom')query.set('tab',tab);else query.delete('tab');
      history.replaceState(history.state,'','#/reports'+(query.size?'?'+query:''));
    }
    el.querySelectorAll('.rep-tab').forEach((b) => b.classList.toggle('on', b.dataset.repTab === tab));
    $('#rep-panel-ready', el).classList.toggle('hidden', tab !== 'ready');
    $('#rep-panel-custom', el).classList.toggle('hidden', tab !== 'custom');
  }

  function localized(key,fallback) {
    const value = t(key);
    return value && value !== key ? value : fallback;
  }
  const colLabel = (key,label) => key.startsWith('cf_') ? label : localized('crb.col.'+key,repCol(label));
  function filtLabel(f) {
    const aliases = {cpu:'CPU',ram:'RAM',storage:t('crb.col.storage'), assignment:t('crb.assignment'),
      department:t('hr.department'),holders:t('rep.col.assetsHeld'),state:t('common.status'),
      expiring:t('ops.license'),low:t('con.colStock'), from:t('tk.reportFrom'),to:t('tk.reportTo')};
    return aliases[f.key] || localized('crb.filt.'+f.key,f.label);
  }

  function peoplePicker(host) {
    if(!host)return;
    const people = new Map();
    for(const asset of assets) {
      const emp=asset.currentEmployee;
      if(!emp?.id)continue;
      const id=String(emp.id);
      if(!people.has(id))people.set(id,{id,name:emp.fullName || id,tags:[]});
      people.get(id).tags.push(asset.assetTag);
    }
    const options=[...people.values()].sort((a,b)=>a.name.localeCompare(b.name,i18nLang()));
    const selection = new Set();
    const input = host.querySelector('input[type=search]');
    const list = host.querySelector('.person-options');
    const chips = host.querySelector('.person-selection');
    const assignment = el.querySelector('[data-filter=assignment]');
    const clear = host.querySelector('[data-person-clear]');
    const count = host.querySelector('output');
    let limit=30, autoAssigned=false;
    function draw() {
      const q=normalizeReportText(input.value.trim());
      const matches=options.filter(p=>!q||normalizeReportText([p.name,...p.tags].join(' ')).includes(q));
      count.textContent=t('crb.nSelected').replace('{n}',selection.size);
      clear.hidden=!selection.size;
      chips.innerHTML=[...selection].map(id=>`<button type="button" data-remove="${esc(id)}">
        ${esc(people.get(id).name)}<span class="ms" aria-hidden="true">close</span></button>`).join('');
      list.innerHTML=matches.slice(0,limit).map(p=>`<label class="person-option">
        <input type="checkbox" value="${esc(p.id)}" ${selection.has(p.id)?'checked':''}>
        <span><strong>${esc(p.name)}</strong><small>${esc(p.tags.slice(0,2).join(' · '))}${p.tags.length>2?' +'+(p.tags.length-2):''}</small></span>
      </label>`).join('') || `<p class="cell-sub">${esc(t(options.length?'common.noResults':'crb.noAssignedEmp'))}</p>`;
      if(matches.length>limit)list.insertAdjacentHTML('beforeend',`<button type="button" class="btn btn-outline btn-sm" data-more>${esc(t('common.next'))} · ${limit}/${matches.length}</button>`);
    }
    function sync() {
      if (selection.size && assignment && !assignment.value) {
        autoAssigned = true;
        assignment.value = 'assigned';
      } else if (!selection.size && autoAssigned) {
        assignment.value = '';
        autoAssigned = false;
      }
      host.selectedIds=[...selection];
      invalidateReport();
      draw();
    }
    list.onchange=e=>{
      const box=e.target;
      box.checked ? selection.add(box.value) : selection.delete(box.value);
      sync();
      [...list.querySelectorAll('input')].find(c=>c.value===box.value)?.focus({preventScroll:true});
    };
    list.onclick=e=>{ if(e.target.closest('[data-more]')){limit+=30;draw();list.querySelectorAll('input')[limit-30]?.focus();} };
    input.oninput=()=>{limit=30;list.scrollTop=0;draw();};
    chips.onclick=e=>{const button=e.target.closest('[data-remove]');if(button){selection.delete(button.dataset.remove);sync();input.focus();}};
    clear.onclick=()=>{selection.clear();sync();input.focus();};
    assignment?.addEventListener('change',()=>{
      autoAssigned = false;
      if(assignment.value!=='assigned'){selection.clear();sync();}
      host.hidden=assignment.value==='unassigned';
    });
    draw();
  }

  function renderBuilder() {
    const srcSel = $('#crb-source', el);
    if (!srcSel) return;
    const def = sources[srcSel.value];
    if (!def) return;
    el.querySelectorAll('.rep-source-card').forEach((b) =>
      b.classList.toggle('on', b.dataset.source === srcSel.value));


    // Localize a select-option label: '' → All, known specials → keys, else raw value.
    const optLabel = (o) => {
      if (typeof o === 'object') {
        const map = { 'All': 'rep.filterAll', 'Assigned': 'crb.assigned', 'Unassigned': 'crb.unassigned',
          'Holds assets':'crb.hasAssets', 'Holds none':'crb.noAssets', 'Low stock only':'crb.lowOnly',
          'Healthy only':'crb.healthyOnly', 'Lifecycle: all': 'crb.opt.lifecycleAll', 'Past EOL (replace)': 'crb.opt.pastEol', 'Within lifecycle': 'crb.opt.withinLifecycle' };
        return map[o.label] ? t(map[o.label]) : o.label;
      }
      return o === '' ? t('rep.filterAll') : statusLabel(o);
    };
    el.querySelectorAll('.rep-source-card').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.source===srcSel.value)));
    $('#crb-cols', el).innerHTML = def.columns.map(([k, label]) => `
      <label class="rep-col-chip">
        <input type="checkbox" value="${esc(k)}" checked>
        <span>${esc(colLabel(k, label))}</span>
      </label>`).join('');
    $('#crb-filters', el).innerHTML = def.filters.length
      ? def.filters.map((f) => {
        if (f.type === 'employeeMulti') {
          return `<section class="people-picker" data-filter-group="${esc(f.key)}">
            <div class="person-heading"><strong>${esc(t('crb.assignedTo'))}</strong><output aria-live="polite"></output>
              <button class="btn btn-outline btn-sm" type="button" data-person-clear>${esc(t('common.clear'))}</button></div>
            <label class="catalog-query"><span class="ms">search</span><input type="search" autocomplete="off"
              placeholder="${esc(t('crb.searchPeople'))}" aria-label="${esc(t('crb.searchPeople'))}"></label>
            <div class="person-selection"></div><div class="person-options"></div>
          </section>`;
        }
        if (f.type === 'select') {
          let options = f.options;
          if (srcSel.value === 'assets' && ['cpu','ram','storage','category','location'].includes(f.key)) {
            const actual = assets.map(a => a.specs?.[f.key] ?? a[f.key]).filter(v => typeof v === 'string' && v);
            options = [...new Set([...options, ...actual])];
          }
          return `<div class="form-field"><label>${esc(filtLabel(f))}</label>
            <select aria-label="${esc(filtLabel(f))}" data-filter="${esc(f.key)}">
              ${options.map((o) => {
                const v = typeof o === 'object' ? o.value : o;
                return `<option value="${esc(v)}">${esc(optLabel(o))}</option>`;
              }).join('')}
            </select></div>`;
        }
        return `<div class="form-field"><label>${esc(filtLabel(f))}</label>
          <input type="${esc(f.type)}" data-filter="${esc(f.key)}" placeholder="${esc(filtLabel(f))}"></div>`;
      }).join('')
      : `<div class="cell-sub">${esc(t('crb.noFilters'))}</div>`;
    peoplePicker(el.querySelector('.people-picker'));
    invalidateReport();
  }

  $('#rep-range', el).addEventListener('change', (e) => {
    state.range = Number(e.target.value);
    renderKpis();
  });
  // Changing the scope re-runs the page so the KPI tiles and any open report
  // both reflect the selected company rather than only the next report run.
  $('#rep-company', el)?.addEventListener('change', (e) => {
    setReportCompany(e.target.value);
    Views.reports(el, state.tab);
  });
  el.querySelectorAll('[data-rep-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.repTab)));
  schedules18(el);
  $('#rep-q', el)?.addEventListener('input', (e) => { state.q = e.target.value; renderPresets(); });
  el.querySelectorAll('[data-group]').forEach((b) => b.addEventListener('click', () => {
    state.group = b.dataset.group;
    el.querySelectorAll('[data-group]').forEach((x) => x.classList.toggle('on', x === b));
    renderPresets();
  }));

  el.querySelectorAll('.rep-source-card').forEach((b) => b.addEventListener('click', () => {
    if ($('#crb-source', el).value === b.dataset.source) return;
    $('#crb-source', el).value = b.dataset.source;
    renderBuilder();
  }));
  $('#rep-panel-custom',el).addEventListener('input',e=>{
    if(!e.target.closest('.people-picker')) invalidateReport();
  });
  $('#crb-source', el)?.addEventListener('change', renderBuilder);
  $('#crb-all', el)?.addEventListener('click', () => {
    el.querySelectorAll('#crb-cols input').forEach((c) => { c.checked = true; });
    invalidateReport();
  });
  $('#crb-none', el)?.addEventListener('click', () => {
    el.querySelectorAll('#crb-cols input').forEach((c) => { c.checked = false; });
    invalidateReport();
  });

  $('#crb-generate', el)?.addEventListener('click', async () => {
    const srcSel = $('#crb-source', el);
    const def = sources[srcSel.value];
    const slot = $('#report-result', el);
    const srcLabel = t('crb.src.' + srcSel.value) || def.label;

    const version = ++revision;
    slot.innerHTML = `<div class="table-empty">${esc(t('crb.generating'))}</div>`;
    try {
      const from=el.querySelector('[data-filter=from]'), to=el.querySelector('[data-filter=to]');
      if(from?.value && to?.value && from.value > to.value)throw new Error(t('crb.dateOrder'));
      let rows = await def.fetch();
      if(version!==revision || !slot.isConnected)return;
      const activeFilters = [];
      // Single-value filters (select / date).
      el.querySelectorAll('#crb-filters [data-filter]').forEach((inp) => {
        const v = inp.value;
        if (v === '' || v == null) return;
        const f = def.filters.find((x) => x.key === inp.dataset.filter);
        rows = rows.filter((r) => f.apply(r, v));
        activeFilters.push(`${filtLabel(f)}: ${inp.selectedOptions?.[0]?.textContent || v}`);
      });
      // Multi-select filters (employee etc.): apply an array of checked values.
      el.querySelectorAll('#crb-filters [data-filter-group]').forEach((group) => {
        const ids = group.selectedIds || [];
        if (!ids.length) return;
        const f = def.filters.find((x) => x.key === group.dataset.filterGroup);
        rows = rows.filter((r) => f.apply(r, ids));
        activeFilters.push(`${t('crb.assignedTo')}: ${(t('crb.nSelected') || '{n} selected').replace('{n}', ids.length)}`);
      });
      const selCols = def.columns.filter(([k]) =>
        el.querySelector(`#crb-cols input[value="${k}"]`)?.checked);
      if (selCols.length === 0) throw new Error(t('crb.selectCol'));
      showReportResult(slot, `${t('crb.custom')} — ${srcLabel}`, {
        sortable: true,
        cols: selCols.map(([k, label]) => colLabel(k,label)),
        rows: rows.map((r) => selCols.map(([, , get]) => get(r))),
        summary: `${rows.length} ${t('common.result') || 'rows'} • ${srcLabel}`
          + (activeFilters.length ? ` • ${activeFilters.join('; ')}` : ''),
      });
    } catch (err) {
      if (version !== revision || !slot.isConnected) return;
      slot.innerHTML = `<div class="card card-pad"><div class="form-error">${esc(err.message)}</div></div>`;
    }
  });

  bindView(el, async (e) => {
    const card = e.target.closest('[data-report]'); if (!card) return;
    const def = REPORT_DEFS.find((r) => r.id === card.dataset.report);
    if (!def) return;
    const slot = $('#report-result', el);
    const version = ++revision;
    slot.innerHTML = `<div class="table-empty">${esc(t('crb.generating'))}</div>`;
    try {
      const data=await buildReport(def.id);
      if(version===revision && slot.isConnected)showReportResult(slot,localized('rep.'+def.id+'.t',def.title),data);
    } catch (err) {
      if (version !== revision || !slot.isConnected) return;
      slot.innerHTML = `<div class="card card-pad"><div class="form-error">${esc(err.message)}</div></div>`;
    }
  });

  renderKpis();
  renderPresets();
  renderBuilder();
  if (initialTab === 'custom' || initialTab?.tab==='custom') setTab('custom');
};

/* ============================== STOCK COUNT ============================== */
/*
 * Physical inventory flow: open a session, scan asset barcodes/QRs (handheld
 * scanner types into the box; the camera button uses ZXing + BarcodeDetector),
 * then close to compare scans against the inventory. Sessions live on the
 * server, so a count started on the PC can be continued from a phone.
 */
function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (loadZXing._p) return loadZXing._p;
  loadZXing._p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/js/vendor/zxing.min.js';
    s.async = true;
    s.onload = () => (window.ZXing ? resolve(window.ZXing) : reject(new Error('ZXing failed to load')));
    s.onerror = () => reject(new Error('Could not load barcode scanner library'));
    document.head.appendChild(s);
  });
  return loadZXing._p.catch(err=>{delete loadZXing._p;throw err;});
}

/** Hints tuned for ITACM labels (Code 128) + asset QR codes. */
function zxingHints(ZX) {
  const hints = new Map();
  hints.set(ZX.DecodeHintType.TRY_HARDER, true);
  hints.set(ZX.DecodeHintType.POSSIBLE_FORMATS, [
    ZX.BarcodeFormat.CODE_128,
    ZX.BarcodeFormat.QR_CODE,
    ZX.BarcodeFormat.CODE_39,
    ZX.BarcodeFormat.CODE_93,
    ZX.BarcodeFormat.EAN_13,
    ZX.BarcodeFormat.EAN_8,
    ZX.BarcodeFormat.ITF,
    ZX.BarcodeFormat.DATA_MATRIX,
  ]);
  return hints;
}

function zxingReader(ZX) {
  return new ZX.BrowserMultiFormatReader(zxingHints(ZX), 250);
}

const BD_FORMATS = ['qr_code', 'code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'itf', 'data_matrix'];

async function detectWithBarcodeDetector(source) {
  if (!('BarcodeDetector' in window)) return '';
  try {
    const detector = new BarcodeDetector({ formats: BD_FORMATS });
    const codes = await detector.detect(source);
    if (codes[0] && codes[0].rawValue) return String(codes[0].rawValue).trim();
  } catch { /* unsupported format / frame */ }
  return '';
}

/** Load a File into an HTMLImageElement (honours EXIF orientation via createImageBitmap when available). */
async function imageFromFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      canvas.getContext('2d').drawImage(bmp, 0, 0);
      bmp.close();
      const url = canvas.toDataURL('image/jpeg', 0.92);
      return loadHtmlImage(url);
    } catch { /* fall through */ }
  }
  return loadHtmlImage(URL.createObjectURL(file), true);
}

function loadHtmlImage(src, revoke) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (revoke) URL.revokeObjectURL(src);
      resolve(img);
    };
    img.onerror = () => {
      if (revoke) URL.revokeObjectURL(src);
      reject(new Error('Could not load image'));
    };
    img.src = src;
  });
}

/** Draw image (optionally center-cropped) scaled so the long edge ≤ maxEdge. */
function canvasFromImage(img, maxEdge, crop = 1) {
  const sw = img.naturalWidth || img.width;
  const sh = img.naturalHeight || img.height;
  const cw = Math.max(1, Math.floor(sw * crop));
  const ch = Math.max(1, Math.floor(sh * crop));
  const sx = Math.floor((sw - cw) / 2);
  const sy = Math.floor((sh - ch) / 2);
  const scale = Math.min(1, maxEdge / Math.max(cw, ch));
  const w = Math.max(1, Math.round(cw * scale));
  const h = Math.max(1, Math.round(ch * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, cw, ch, 0, 0, w, h);
  return canvas;
}

async function decodeCanvasWithZXing(ZX, canvas) {
  const reader = zxingReader(ZX);
  // Prefer decode from a data-URL image — most reliable across ZXing builds.
  const img = await loadHtmlImage(canvas.toDataURL('image/jpeg', 0.9));
  try {
    const result = await reader.decodeFromImageElement(img);
    return result && result.getText ? result.getText().trim() : '';
  } catch {
    return '';
  }
}

/** Fast, synchronous single-frame decode straight off a canvas (no data-URL
 *  round-trip) using ZXing's low-level bitmap API. Used by the live camera loop
 *  where we decode many frames per second. Returns '' when no code is found. */
function decodeFrameWithZXing(ZX, reader, canvas) {
  try {
    const source = new ZX.HTMLCanvasElementLuminanceSource(canvas);
    const bitmap = new ZX.BinaryBitmap(new ZX.HybridBinarizer(source));
    const result = reader.decodeBitmap(bitmap);
    return result && result.getText ? result.getText().trim() : '';
  } catch {
    return ''; // NotFoundException on most frames — expected.
  }
}

/**
 * Decode a barcode/QR from a camera photo. Tries BarcodeDetector + ZXing across
 * several scales and a center crop — phone cameras often shoot 12MP+ images that
 * raw ZXing decodeFromImageUrl fails on.
 */
async function decodeBarcodeFromFile(file) {
  const img = await imageFromFile(file);
  // BarcodeDetector on the full (orientation-corrected) image first — fast on Chromium.
  const fromBd = await detectWithBarcodeDetector(img);
  if (fromBd) return fromBd;
  const ZX=await loadZXing().catch(()=>null);

  const attempts = [
    { max: 1280, crop: 1 },
    { max: 960, crop: 1 },
    { max: 1600, crop: 1 },
    { max: 1280, crop: 0.72 },
    { max: 800, crop: 0.55 },
    { max: 640, crop: 1 },
  ];
  for (const a of attempts) {
    const canvas = canvasFromImage(img, a.max, a.crop);
    const bd = await detectWithBarcodeDetector(canvas);
    if (bd) return bd;
    const zx = ZX && await decodeCanvasWithZXing(ZX, canvas);
    if (zx) return zx;
  }
  return '';
}

/** Photo / capture fallback — works on http://LAN-IP where live getUserMedia is blocked.
 *  Stays open after each successful read so rapid counting is possible.
 *  Resolves when the user closes the modal. */
function scanWithPhoto(onCode, opts = {}) {
  const once = !!(opts && opts.once);
  const title = (opts && opts.title) || t('stock.scanCameraTitle');
  return new Promise((resolve) => {
    openModal({
      stack: !!opts.stack,
      title,
      body: `
      <p class="cell-sub" style="margin:0 0 14px">${esc(t('stock.photoHint'))}</p>
      <input type="file" id="sc-photo" accept="image/*" capture="environment" class="hidden">
      <button type="button" class="btn btn-primary btn-block btn-lg" id="sc-photo-btn">
        <span class="ms">photo_camera</span> ${esc(t('stock.takePhoto'))}</button>
      <div id="sc-photo-status" class="cell-sub" style="margin-top:12px;text-align:center"></div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
      onClose: () => resolve(),
      onMount(overlay) {
        const input = $('#sc-photo', overlay);
        const status = $('#sc-photo-status', overlay);
        $('#sc-photo-btn', overlay).addEventListener('click', () => input.click());
        input.addEventListener('change', async () => {
          const file = input.files && input.files[0];
          input.value = '';
          if (!file) return;
          status.textContent = t('stock.decoding');
          try {
            const code = await decodeBarcodeFromFile(file);
            if (!code) {
              status.textContent = t('stock.noCodeInPhoto');
              return;
            }
            status.textContent = code;
            await onCode(code);
            if (once) closeModal();
            else status.textContent = t('stock.keepScanning');
          } catch {
            status.textContent = t('stock.noCodeInPhoto');
          }
        });
      },
    });
  });
}

/** Live continuous camera scan (HTTPS / localhost). Camera stays open until the
 *  user taps Stop — each hit only fires via onCode. Pass `{ once: true }` to
 *  close after the first successful read (quick-scan asset lookup). */
async function scanWithCamera(onCode, opts = {}) {
  const once = !!(opts && opts.once);
  const title = (opts && opts.title) || t('stock.scanCameraTitle');
  const canLive = window.isSecureContext
    && navigator.mediaDevices
    && typeof navigator.mediaDevices.getUserMedia === 'function';

  if (!canLive) return scanWithPhoto(onCode, opts);

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        // Help autofocus lock onto nearby labels when the browser supports it.
        advanced: [{ focusMode: 'continuous' }],
      },
    });
  } catch (err) {
    // Retry without advanced constraints (some browsers reject the whole call).
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
    } catch (err2) {
      const name = (err2 && err2.name) || (err && err.name) || '';
      if (name === 'NotAllowedError' || name === 'NotFoundError' || name === 'NotReadableError' || name === 'SecurityError') {
        return scanWithPhoto(onCode, opts);
      }
      toast(t('scan.camFailed'), 'error');
      return;
    }
  }

  return new Promise((resolve) => {
    let last = ''; let lastAt = 0; let timer = null; let busy = false;
    let switchingToPhoto = false;
    const cleanup = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
    };
    const setFeedback = (text, ok) => {
      const hint = document.getElementById('scan-last');
      if (!hint) return;
      hint.textContent = text;
      hint.style.color = ok === true ? 'var(--emerald-600)' : ok === false ? 'var(--rose-700)' : '';
    };
    const accept = async (v) => {
      if (!v || busy) return;
      const code = String(v).trim();
      if (!code) return;
      if (code === last && Date.now() - lastAt < 1800) return;
      last = code; lastAt = Date.now();
      busy = true;
      setFeedback(code, null);
      try {
        await onCode(code);
        if (once) {
          closeModal();
          return;
        }
        setFeedback(`${code} · ${t('stock.keepScanning')}`, true);
      } catch {
        setFeedback(code, false);
      } finally {
        busy = false;
      }
    };

    openModal({
      stack: !!opts.stack,
      title,
      body: `
      <video id="scan-video" class="sc-scan-video" autoplay muted playsinline webkit-playsinline></video>
      <div class="cell-sub" style="margin-top:8px;text-align:center">${esc(t('stock.tipPhone'))}</div>
      <div id="scan-last" style="text-align:center;margin-top:8px;font-weight:700;min-height:1.4em"></div>`,
      foot: `<button class="btn btn-outline" id="sc-photo-fallback">${esc(t('stock.takePhoto'))}</button>
        <button class="btn btn-primary" id="scan-stop">${esc(once ? t('common.close') : t('stock.stopScanning'))}</button>`,
      onClose() {
        cleanup();
        if (!switchingToPhoto) resolve();
      },
      async onMount(overlay) {
        const video = $('#scan-video', overlay);
        video.setAttribute('playsinline', 'true');
        video.muted = true;
        video.srcObject = stream;
        try { await video.play(); } catch { /* autoplay policies */ }
        $('#scan-stop', overlay).addEventListener('click', () => closeModal());
        // If live decode struggles (blurry label), jump to the photo decoder.
        $('#sc-photo-fallback', overlay).addEventListener('click', () => {
          switchingToPhoto = true;
          cleanup();
          closeModal();
          resolve(scanWithPhoto(onCode, opts));
        });

        // Decoders. We drive the decode ourselves off live video frames rather than
        // relying on ZXing's continuous video decoder, which silently fails to emit
        // results on some browsers (notably iOS Safari). Every frame is tried with
        // BarcodeDetector (Chromium) and/or ZXing's fast bitmap API (everywhere).
        let ZX = null;
        try { ZX = await loadZXing(); } catch { /* offline / blocked */ }
        const reader = ZX ? zxingReader(ZX) : null;

        let detector = null;
        if ('BarcodeDetector' in window) {
          try { detector = new BarcodeDetector({ formats: BD_FORMATS }); } catch { detector = null; }
        }

        // No decoder at all → fall back to the photo picker.
        if (!detector && !reader) {
          switchingToPhoto = true;
          cleanup();
          closeModal();
          resolve(scanWithPhoto(onCode, opts));
          return;
        }

        const scratch = document.createElement('canvas');
        const sctx = scratch.getContext('2d', { willReadFrequently: true });
        // Draw the current video frame (optionally center-cropped) into `scratch`.
        const grab = (maxEdge, crop) => {
          const vw = video.videoWidth, vh = video.videoHeight;
          if (!vw || !vh) return null;
          const cw = Math.max(1, Math.floor(vw * crop));
          const ch = Math.max(1, Math.floor(vh * crop));
          const sx = Math.floor((vw - cw) / 2);
          const sy = Math.floor((vh - ch) / 2);
          const scale = Math.min(1, maxEdge / Math.max(cw, ch));
          scratch.width = Math.max(1, Math.round(cw * scale));
          scratch.height = Math.max(1, Math.round(ch * scale));
          sctx.drawImage(video, sx, sy, cw, ch, 0, 0, scratch.width, scratch.height);
          return scratch;
        };
        // Full frame catches far/large codes; a center crop zooms into small labels.
        const passes = [[1280, 1], [1024, 0.6]];

        let scanning = false; // guard against overlapping async ticks
        timer = setInterval(async () => {
          if (busy || scanning || video.readyState < 2 || !video.videoWidth) return;
          scanning = true;
          try {
            for (const [maxEdge, crop] of passes) {
              const frame = grab(maxEdge, crop);
              if (!frame) break;
              if (detector) {
                const codes = await detector.detect(frame);
                if (codes[0] && codes[0].rawValue) { accept(codes[0].rawValue); return; }
              }
              if (reader) {
                const code = decodeFrameWithZXing(ZX, reader, frame);
                if (code) { accept(code); return; }
              }
            }
          } catch { /* frame not ready / no code */ } finally { scanning = false; }
        }, 250);
      },
    });
  });
}
