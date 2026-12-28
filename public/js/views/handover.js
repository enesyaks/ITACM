/* =============================== HANDOVERS =============================== */
Views.handover = async function (el, params = {}) {
  const generation=el.dataset.navGen;
  let employeeSeq=0,stockSeq=0,lineSeq=0;
  const canDo = Auth.canIam('handover', 'create');
  const canCreateEmp = Auth.canIam('employee', 'create');
  // The company list gates the letterhead line, the cross-company badges and the
  // per-company document option, so it has to be here before the first paint.
  const [initialEmpsRes, past] = await Promise.all([
    api('/employees?status=Active&limit=50'),
    api('/handovers?limit=8'),
    Companies.load().catch(() => []),
  ]).then(([emps, hist]) => [emps, hist]);
  if(generation!==el.dataset.navGen)return;
  let empList = employeeList(initialEmpsRes).items; // current employee search results (fetched server-side)
  let stock = [];
  let stockTotal = 0;
  let freeLines = [];
  const basket = new Map(); // assetId -> { asset, note }
  const lineBasket = new Map(); // lineId -> { line, note }
  // empObj holds the SELECTED employee object so it survives a new search that
  // no longer contains them.
  const state = { emp: null, empObj: null, hwFilter: '', lineFilter: '', docType: 'single' };
  const HW_SORT_KEYS = new Set(['brand', 'tag', 'category']);
  const LINE_SORT_KEYS = new Set(['phone', 'operator', 'plan']);
  let hwSort = tableSortLoad('itacm_ho_hw_sort', HW_SORT_KEYS, { sort: 'brand', order: 'asc' });
  let lineSort = tableSortLoad('itacm_ho_line_sort', LINE_SORT_KEYS, { sort: 'phone', order: 'asc' });
  const HW_GETTERS = {
    brand: (x) => `${x.brand || ''} ${x.model || ''}`.trim(),
    tag: (x) => `${x.assetTag || ''} ${x.serialNumber || ''}`.trim(),
    category: (x) => x.category || '',
    _tie: (x) => x.assetTag,
  };
  const LINE_GETTERS = {
    phone: (l) => l.phoneNumber,
    operator: (l) => l.operator || '',
    plan: (l) => l.plan || '',
    _tie: (l) => l.phoneNumber,
  };

  /* ---- static shell: rendered ONCE so search inputs never lose focus ---- */
  el.innerHTML = `
    ${pageHead(t('page.handover.title'), t('page.handover.sub'),
      `<span class="draft-chip">${esc(t('handover.draftMode'))}</span>`)}
    <div data-verify-admin></div>
    <div class="ho-grid">
      <div>
        <div class="card card-pad" style="margin-bottom:20px">
          <div class="section-title" style="justify-content:space-between;margin-bottom:14px">
            <span style="display:flex;align-items:center;gap:10px"><span class="ms">person_search</span> ${esc(t('handover.selectEmployee'))}</span>
            <span id="ho-emp-add-wrap"></span>
          </div>
          <div class="search-box" style="margin-bottom:14px"><span class="ms">search</span>
            <input type="search" id="ho-emp-search" placeholder="${esc(t('handover.searchEmployee'))}"></div>
          <div id="ho-emp-list" style="max-height:320px;overflow-y:auto"></div>
        </div>

        <div class="card">
          <div class="card-pad" style="padding-bottom:10px">
            <div class="section-title" style="justify-content:space-between">
              <span style="display:flex;align-items:center;gap:10px"><span class="ms">devices</span>
                <span id="ho-stock-count">${esc(t('handover.availableHardware'))}</span></span>
              <span class="stock-chip">${esc(t('handover.inStockOnly'))}</span>
            </div>
          </div>
          <div style="padding:0 20px 12px">
            <div class="search-box"><span class="ms">search</span>
              <input type="search" id="ho-hw-search" placeholder="${esc(t('handover.searchHardware'))}"></div>
          </div>
          <div class="table-wrap" style="max-height:280px;overflow-y:auto"><table class="data">
            <thead id="ho-stock-head"></thead>
            <tbody id="ho-stock-body"></tbody>
          </table></div>
        </div>

        <div class="card" style="margin-top:20px">
          <div class="card-pad" style="padding-bottom:10px">
            <div class="section-title" style="justify-content:space-between">
              <span style="display:flex;align-items:center;gap:10px"><span class="ms">sim_card</span>
                <span id="ho-line-count">${esc(t('handover.availableLines'))}</span></span>
              <span class="stock-chip">${esc(t('handover.unassignedOnly'))}</span>
            </div>
          </div>
          <div style="padding:0 20px 12px">
            <div class="search-box"><span class="ms">search</span>
              <input type="search" id="ho-line-search" placeholder="${esc(t('handover.searchLines'))}"></div>
          </div>
          <div class="table-wrap" style="max-height:220px;overflow-y:auto"><table class="data">
            <thead id="ho-line-head"></thead>
            <tbody id="ho-line-body"></tbody>
          </table></div>
        </div>

        <div class="card ho-recent" style="margin-top:20px">
          <div class="card-head"><h3>${esc(t('handover.recentReceipts'))}</h3></div>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>${esc(t('handover.colEmployee'))}</th><th>${esc(t('handover.colItems'))}</th><th>${esc(t('handover.colDate'))}</th><th>${esc(t('handover.colType'))}</th><th style="text-align:right"></th></tr></thead>
            <tbody>
              ${past.length === 0 ? `<tr><td colspan="5" class="table-empty">${esc(t('handover.noReceipts'))}</td></tr>` :
                past.map((h) => `
                <tr><td class="cell-title">${esc(h.employeeName)}</td><td>${(h.items || []).length}</td>
                  <td>${fmtDateTime(h.transactionDate)}</td><td class="cell-sub">${esc(h.documentType)}
                    <div>${h.parts?.length?h.parts.map(p=>`<div class="cell-sub">${esc(p.tag)} · ${esc(t(p.disputedAt?'vf.dispute':p.ackAt?'vf.accepted':p.reclaimedAt?'vf.returned':'vf.pending'))}</div>`).join(''):h.disputedAt ? esc(Verification.label('dispute')) : h.acknowledged ? esc(t('po.received')) : h.ackPending ? esc(Verification.label('pending')) : ''}</div></td>
                  <td class="actions"><button class="btn btn-outline btn-sm" data-print="${esc(h.id)}"><span class="ms">print</span> ${esc(t('common.print'))}</button></td></tr>`).join('')}
            </tbody>
          </table></div>
        </div>
      </div>

      <div>
        <div id="ho-sel-emp" style="margin-bottom:16px"></div>
        <div class="card basket-card">
        <div class="basket-head">
          <span class="ms ms-lg">shopping_basket</span>
          <div class="grow">
            <h3>${esc(t('handover.basket'))}</h3>
            <p id="ho-basket-sub">${esc(t('handover.itemsSelected').replace('{n}', '0'))}</p>
          </div>
          <span class="basket-count" id="ho-basket-count">0</span>
        </div>
        <div class="qs-delivery" data-scan-basket>
          ${canDo && Auth.canIam('asset','read') ? `<button type="button" class="btn btn-outline" id="ho-scan"><span class="ms">qr_code_scanner</span> ${esc(t('qs.scanAsset'))}</button>`:''}
          <button type="button" hidden class="btn btn-outline" id="ho-hire"><span class="ms">person_add</span> ${esc(t('vf.hire'))}</button>
        </div>
        <div class="basket-body" id="ho-basket-items"></div>
        <div class="life-loan">
        <label><input type="checkbox" id="loan-on"> <span class="ms">event_repeat</span> ${t('lc.temporary')}</label>
        <div hidden id="loan-options"><label>${t('lc.due')}<input class="input" type="date" min="${todayISO()}" id="loan-date"></label>
        <select class="input" id="loan-repair" hidden><option value="">${t('lc.repair')}</option></select></div>
        </div>
        <div class="vf-mode">
          <label><input type="radio" name="deliveryMode" value="form" checked><span class="ms">print</span>${esc(t('vf.paper'))}</label>
          <label><input type="radio" name="deliveryMode" value="digital"><span class="ms">verified_user</span>${esc(t('vf.digital'))}</label>
        </div>
        <div id="ho-digital" hidden><label>${esc(t('vf.auto'))}<input type="number" min="0" max="90" value="3" required id="ho-days"></label></div>
        <div class="doc-gen">
          <h4>${esc(t('handover.docGeneration'))}</h4>
          ${typeof handoverTplSelectHtml === 'function' ? handoverTplSelectHtml(
            (AppConfig.handoverTemplates && AppConfig.handoverTemplates[0] && AppConfig.handoverTemplates[0].id) || 'default'
          ) : ''}
          <label class="doc-option">
            <input type="radio" name="doctype" value="single" checked>
            <span><strong>${esc(t('handover.docSingle'))}</strong>
              <span class="cell-sub">${esc(t('handover.docSingleDesc'))}</span></span>
          </label>
          <label class="doc-option">
            <input type="radio" name="doctype" value="separate">
            <span><strong>${esc(t('handover.docSeparate'))}</strong>
              <span class="cell-sub">${esc(t('handover.docSeparateDesc'))}</span></span>
          </label>
          ${Companies.isMulti() ? `
          <label class="doc-option">
            <input type="radio" name="doctype" value="per_company">
            <span><strong>${esc(t('handover.docPerCompany'))}</strong>
              <span class="cell-sub">${esc(t('handover.docPerCompanyDesc'))}</span></span>
          </label>` : ''}
        </div>
        <div class="basket-foot">
          <button class="btn btn-primary btn-lg btn-block" id="ho-submit" disabled>
            <span class="ms">print</span> ${esc(t('handover.confirmPrint'))}
          </button>
          <p class="basket-caption">${esc(t('handover.confirmCaption'))}</p>
        </div>
        </div>
      </div>
    </div>`;

  Verification.admin(el);
  const scanBox=$('[data-scan-basket]',el);
  scanBox.hasAsset=id=>basket.has(id);
  scanBox.refreshStock=()=>loadStock().catch(err=>toast(err.message,'error'));
  const shared=canDo && Auth.canIam('asset','read');
  const pending=new Set();
  let revision=0;
  async function selectDevice(id,selected){
    if(!shared)return true;
    if(pending.has(id))return false;
    pending.add(id);
    revision++;
    try{
      await api('/handovers/basket/'+encodeURIComponent(id),{method:'PUT',body:{selected}});
      return scanBox.isConnected;
    }catch(error){
      toast(error.message,'error');
      if(scanBox.isConnected)renderStock();
      return false;
    }finally{
      pending.delete(id);
      revision++;
    }
  }
  let failed=false;
  async function syncDevices(){
    if(!shared || pending.size || !scanBox.isConnected || document.hidden)return;
    const seq=++revision;
    try{
      const devices=await api('/handovers/basket');
      failed=false;
      if(seq!==revision || !scanBox.isConnected || $('#ho-basket-items',el).contains(document.activeElement))return;
      if(devices.length===basket.size && devices.every(a=>basket.has(a.id)))return;
      const notes=new Map([...basket].map(([id,v])=>[id,v.note]));
      basket.clear();
      for(const asset of devices)basket.set(asset.id,{asset,note:notes.get(asset.id)||''});
      renderStock();
      renderBasket();
    }catch(error){
      if(!failed && scanBox.isConnected)toast(error.message,'error');
      failed=true;
    }
  }
  scanBox.addAsset=async asset=>{
    if(!canDo || basket.has(asset.id)) return;
    if(!await selectDevice(asset.id,true))return;
    basket.set(asset.id,{asset,note:''});
    renderBasket();
    renderStock();
    if(!scanBox.getClientRects().length) $('[data-v=basket]',el)?.click();
    scanBox.scrollIntoView({block:'center'});
    toast(asset.assetTag+' · '+t('handover.basket'),'success');
  };
  $('#ho-scan',el)?.addEventListener('click',()=>startQuickScan().catch(err=>toast(err.message,'error')));
  $('#ho-hire',el).onclick=()=>{
    const devices=[...basket.values()].map(({asset,note})=>({assetId:asset.id,conditionNote:note,label:asset.assetTag+' · '+asset.model}));
    const lines=[...lineBasket.values()].map(({line,note})=>({lineId:line.id,conditionNote:note,label:line.phoneNumber}));
    reserveScans(devices,lines,()=>{
      if(generation!==el.dataset.navGen)return;
      basket.clear();lineBasket.clear();renderBasket();
      Promise.all([loadStock(),loadLines()]).catch(err=>toast(err.message,'error'));
    },state.emp).catch(err=>toast(err.message,'error'));
  };

  /* ---- partial renderers ---- */
  function basketTotal() { return basket.size + lineBasket.size; }

  function renderEmps() {
    const list = $('#ho-emp-list', el);
    list.innerHTML = (empList.length === 0 ? `<div class="table-empty">${esc(t('handover.noMatchingEmployees'))}</div>` :
      empList.map((p) => `
      <div class="emp-option ${state.emp === p.id ? 'selected' : ''}" data-emp="${esc(p.id)}">
        <span class="avatar">${esc(initials(p.fullName))}</span>
        <div class="grow">
          <strong>${esc(p.fullName)}</strong>
          <span class="cell-sub">${esc(p.title || '—')} • ${esc(p.department || '—')}</span>
        </div>
        <span class="emp-radio"></span>
      </div>`).join('')) +
      (empList.length >= 50 ? `<div class="cell-sub" style="padding:8px 2px">${esc(t('handover.showingEmps'))}</div>` : '');
    list.querySelectorAll('[data-emp]').forEach((r) => r.addEventListener('click', () => {
      state.emp = r.dataset.emp;
      state.empObj = empList.find((p) => p.id === r.dataset.emp) || state.empObj;
      renderEmps();
      renderSelEmp();
      renderBasket();
    }));

    // Top-right "Add employee" when the current list is empty (no employees / no search hits).
    const addWrap = $('#ho-emp-add-wrap', el);
    if (addWrap) {
      if (canCreateEmp && empList.length === 0) {
        addWrap.innerHTML = `<button type="button" class="btn btn-outline btn-sm" id="ho-emp-add"><span class="ms">person_add</span> ${esc(t('common.addNewEmployee'))}</button>`;
        $('#ho-emp-add', addWrap).addEventListener('click', () => {
          if (typeof employeeForm !== 'function') return;
          employeeForm(null, async (created) => {
            const searchEl = $('#ho-emp-search', el);
            if (searchEl) searchEl.value = '';
            await searchEmps('');
            if (created?.id && (created.status || 'Active') === 'Active') {
              state.emp = created.id;
              state.empObj = empList.find((p) => p.id === created.id) || {
                ...created,
                activeAssetCount: created.activeAssetCount ?? 0,
              };
            }
            renderEmps();
            renderSelEmp();
            renderBasket();
          });
        });
      } else {
        addWrap.innerHTML = '';
      }
    }
  }

  /* Server-side employee search (debounced) so all employees are reachable,
     not just a client-filtered slice of the first page. */
  let empSearchTimer = null;
  async function searchEmps(term) {
    const q = new URLSearchParams({ status: 'Active', limit: '50' });
    if (term) q.set('search', term);
    const seq=++employeeSeq;
    const data=await api('/employees?'+q.toString()).catch(e=>{toast(e.message,'error');return null;});
    if(!data||seq!==employeeSeq||generation!==el.dataset.navGen)return;
    empList=employeeList(data).items;
    renderEmps();
  }

  async function loadStock() {
    const q = new URLSearchParams({ status: 'In Stock', limit: '500' });
    if (state.hwFilter) q.set('search', state.hwFilter);
    const seq=++stockSeq;
    const res = await api('/assets?' + q.toString());
    if(seq!==stockSeq||generation!==el.dataset.navGen)return;
    stock = (res.items || []).filter((x) => x.category !== 'Network' && x.category !== 'Server');
    stockTotal = stock.length;
    renderStock();
  }

  async function loadLines() {
    const q = new URLSearchParams({ status: 'Active' });
    if (state.lineFilter) q.set('search', state.lineFilter);
    const seq=++lineSeq;
    const all=Auth.canIamOp('line','read') ? await fetchInventoryPages('/lines?'+q.toString()).catch(e=>{toast(e.message,'error');return null;}) : [];
    if(!all||seq!==lineSeq||generation!==el.dataset.navGen)return;
    freeLines = all.filter((l) => !l.currentEmployeeId && !l.reservedForEmployeeId);
    renderLines();
  }

  function renderStock() {
    $('#ho-stock-count', el).textContent = `${t('handover.availableHardware')} (${stockTotal})`;
    const head = $('#ho-stock-head', el);
    if (head) {
      const th = (k, lab, extra) => tableSortTh(k, lab, { sort: hwSort.sort, order: hwSort.order, extraClass: extra || '', scope: 'ho-hw' });
      head.innerHTML = `<tr><th style="width:34px"></th>${th('brand', t('handover.colAssetName') || 'Asset Name')}${th('tag', t('handover.colTagSn') || 'Tag / SN')}${th('category', t('emp.colCategory') || 'Category')}</tr>`;
    }
    const sorted = tableSortBy(stock, hwSort.sort, hwSort.order, HW_GETTERS);
    const rows = sorted.slice(0, 200);
    const tbody = $('#ho-stock-body', el);
    tbody.innerHTML = (rows.length === 0
      ? `<tr><td colspan="4" class="table-empty">${esc(t('handover.noStockMatch'))}</td></tr>`
      : rows.map((x) => `
        <tr class="hw-row" data-hw="${esc(x.id)}">
          <td><input type="checkbox" aria-label="${esc(x.assetTag)}" ${basket.has(x.id) ? 'checked' : ''} ${!canDo ? 'disabled' : ''}></td>
          <td><div style="display:flex;align-items:center;gap:10px"><span class="ms" style="color:var(--on-surface-variant)">${catIcon(x.category)}</span>
            <span class="cell-title">${esc(x.brand)} ${esc(x.model)}</span></div></td>
          <td class="mono">${esc(x.assetTag)} · ${esc(x.serialNumber)}</td>
          <td style="text-align:right" class="cell-sub">${esc(x.category)}</td>
        </tr>`).join('')) +
      (stock.length > 200 ? `<tr><td colspan="4" class="cell-sub" style="padding:10px 16px">${esc(t('handover.showingStock').replace('{n}', stock.length))}</td></tr>` : '');
    tbody.querySelectorAll('[data-hw]').forEach((r) => r.addEventListener('click', async () => {
      if (!canDo) return;
      const id = r.dataset.hw;
      if(!await selectDevice(id,!basket.has(id)))return;
      if (basket.has(id)) basket.delete(id);
      else {
        const asset = stock.find((x) => x.id === id);
        basket.set(id, { asset, note: '' });
        const assetNote = String((asset && asset.notes) || '').trim();
        if (assetNote) {
          toast(`${asset.assetTag} · ${t('hr.notes')}: ${assetNote}`);
        }
      }
      r.querySelector('input').checked = basket.has(id);
      renderBasket();
    }));
  }

  function renderLines() {
    $('#ho-line-count', el).textContent = `${t('handover.availableLines')} (${freeLines.length})`;
    const head = $('#ho-line-head', el);
    if (head) {
      const th = (k, lab) => tableSortTh(k, lab, { sort: lineSort.sort, order: lineSort.order, scope: 'ho-line' });
      head.innerHTML = `<tr><th style="width:34px"></th>${th('phone', t('lines.phone'))}${th('operator', t('lines.operator'))}${th('plan', t('lines.plan'))}</tr>`;
    }
    const sortedLines = tableSortBy(freeLines, lineSort.sort, lineSort.order, LINE_GETTERS);
    const tbody = $('#ho-line-body', el);
    tbody.innerHTML = sortedLines.length === 0
      ? `<tr><td colspan="4" class="table-empty">${esc(t('handover.noFreeLines'))}</td></tr>`
      : sortedLines.map((l) => `
        <tr class="hw-row" data-line="${esc(l.id)}">
          <td><input type="checkbox" aria-label="${esc(l.phoneNumber)}" ${lineBasket.has(l.id) ? 'checked' : ''} ${!canDo ? 'disabled' : ''}></td>
          <td class="mono cell-title">${esc(l.phoneNumber)}</td>
          <td>${esc(l.operator || '—')}</td>
          <td class="cell-sub">${esc(l.plan || '—')}</td>
        </tr>`).join('');
    tbody.querySelectorAll('[data-line]').forEach((r) => r.addEventListener('click', () => {
      if (!canDo) return;
      const id = r.dataset.line;
      if (lineBasket.has(id)) lineBasket.delete(id);
      else lineBasket.set(id, { line: freeLines.find((x) => x.id === id), note: '' });
      r.querySelector('input').checked = lineBasket.has(id);
      renderBasket();
    }));
  }

  function renderSelEmp() {
    const box = $('#ho-sel-emp', el);
    const p = state.empObj;
    const picker = $('#ho-tpl-select', el);
    if (picker) {
      const preset = resolveHandoverTpl(Companies.byId(p?.companyId)?.handoverTemplateId);
      const automatic = new Option(t('studio.auto') + ' · ' + StudioPreview.name(preset), '');
      if (picker.options[0]?.value === '') picker.options[0].remove();
      picker.add(automatic,0);
      picker.value = '';
    }
    if (!p) {
      box.innerHTML = `
        <div class="card card-pad" style="border-style:dashed;text-align:center;color:var(--outline);padding:22px">
          <span class="ms" style="font-size:30px">person_search</span>
          <div style="margin-top:6px;font-size:13px">${esc(t('handover.pickEmployeeHint'))}</div>
        </div>`;
      return;
    }
    box.innerHTML = `
      <div class="card card-pad" style="border-color:var(--primary-container);box-shadow:0 0 0 1px var(--primary-container)">
        <div style="display:flex;align-items:center;gap:12px">
          <span class="avatar" style="width:46px;height:46px;font-size:15px">${esc(initials(p.fullName))}</span>
          <div style="flex:1;min-width:0">
            <div class="cell-title" style="font-size:15px">${esc(p.fullName)}</div>
            <div class="cell-sub">${esc(p.title || '—')} • ${esc(p.department || '—')}</div>
            <div class="cell-sub">${esc(p.email)}</div>
          </div>
          <button class="icon-btn" id="ho-clear-emp" title="${esc(t('handover.clearSelection'))}"><span class="ms">close</span></button>
        </div>
        <div style="display:flex;align-items:center;gap:14px;margin-top:12px;padding-top:12px;border-top:1px solid var(--surface-container)">
          <span class="cell-sub">${esc(t('handover.currentlyHolds')).replace('{n}', `<strong>${p.activeAssetCount}</strong>`)}</span>
          <span style="margin-left:auto">${badge(p.status)}</span>
        </div>
        ${Companies.isMulti() ? `
        <div class="cell-sub" style="margin-top:8px;display:flex;align-items:center;gap:6px">
          <span class="ms ms-sm">domain</span>
          ${esc(t('handover.formCompany').replace('{name}', p.companyName || Companies.nameOf(p.companyId) || AppConfig.companyName || '—'))}
        </div>` : ''}
      </div>`;
    $('#ho-clear-emp', box).addEventListener('click', () => {
      state.emp = null;
      state.empObj = null;
      renderEmps();
      renderSelEmp();
      renderBasket();
    });
  }

  /**
   * Flags a basket line whose owner is a different group company than the person
   * receiving it. Nothing is blocked — handing a sister company's laptop to
   * someone is legitimate — but it must be visible before the form is printed,
   * because that is what puts the Owner Company column on the document.
   */
  function crossCompanyLabel(item) {
    if (!Companies.isMulti()) return '';
    const holderCompany = state.empObj && state.empObj.companyId;
    if (!item.companyId || !holderCompany || item.companyId === holderCompany) return '';
    const name = item.companyName || Companies.nameOf(item.companyId);
    if (!name) return '';
    return `<span class="pill pill-amber" style="margin-top:4px;display:inline-block">${
      esc(t('handover.crossItem').replace('{name}', name))}</span>`;
  }

  function renderBasket() {
    const selEmp = state.empObj;
    const total = basketTotal();
    const subBase = selEmp
      ? t('handover.itemsSelectedFor').replace('{n}', total).replace('{name}', selEmp.fullName)
      : t('handover.itemsSelected').replace('{n}', total);
    $('#ho-basket-sub', el).textContent = subBase
      + (lineBasket.size ? ` · ${lineBasket.size} ${t('handover.lines').toLowerCase()}` : '');
    $('#ho-basket-count', el).textContent = total;
    $('#ho-hire',el).hidden=!total || !canReserveScan();

    const body = $('#ho-basket-items', el);
    if (total === 0) {
      body.innerHTML = `<div class="table-empty">${esc(t('handover.basketEmpty'))}</div>`;
    } else {
      const assetBlocks = [...basket.values()].map(({ asset, note }) => `
        <div class="basket-item">
          <div class="basket-item-top">
            <span class="icon-chip"><span class="ms">${catIcon(asset.category)}</span></span>
            <div class="grow">
              <strong>${esc(asset.brand)} ${esc(asset.model)}</strong>
              <span class="cell-sub mono">${esc(asset.assetTag)}</span>
              ${crossCompanyLabel(asset)}
            </div>
            <button class="icon-btn" data-remove="${esc(asset.id)}" title="${esc(t('handover.remove'))}"><span class="ms">close</span></button>
          </div>
          ${String(asset.notes || '').trim() ? `<div class="basket-asset-note"><span class="ms ms-sm" aria-hidden="true">sticky_note_2</span><span><strong>${esc(t('hr.notes'))}:</strong> ${esc(String(asset.notes).trim())}</span></div>` : ''}
          <div class="basket-note-label">${esc(t('handover.deliveryNote'))}</div>
          <input data-note="${esc(asset.id)}" placeholder="${esc(t('handover.deliveryNotePh'))}" value="${esc(note)}">
        </div>`);
      const lineBlocks = [...lineBasket.values()].map(({ line, note }) => `
        <div class="basket-item">
          <div class="basket-item-top">
            <span class="icon-chip"><span class="ms">sim_card</span></span>
            <div class="grow">
              <strong class="mono">${esc(line.phoneNumber)}</strong>
              <span class="cell-sub">${esc(line.operator || '—')}${line.plan ? ' · ' + esc(line.plan) : ''}</span>
              ${crossCompanyLabel(line)}
            </div>
            <button class="icon-btn" data-remove-line="${esc(line.id)}" title="${esc(t('handover.remove'))}"><span class="ms">close</span></button>
          </div>
          <div class="basket-note-label">${esc(t('handover.lineNote'))}</div>
          <input data-line-note="${esc(line.id)}" placeholder="${esc(t('handover.lineNotePh'))}" value="${esc(note)}">
        </div>`);
      body.innerHTML = assetBlocks.join('') + lineBlocks.join('');
    }

    body.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
      if(!await selectDevice(b.dataset.remove,false))return;
      basket.delete(b.dataset.remove);
      renderStock();
      renderBasket();
    }));
    body.querySelectorAll('[data-remove-line]').forEach((b) => b.addEventListener('click', () => {
      lineBasket.delete(b.dataset.removeLine);
      renderLines();
      renderBasket();
    }));
    body.querySelectorAll('[data-note]').forEach((i) => i.addEventListener('change', () => {
      basket.get(i.dataset.note).note = i.value;
    }));
    body.querySelectorAll('[data-line-note]').forEach((i) => i.addEventListener('change', () => {
      lineBasket.get(i.dataset.lineNote).note = i.value;
    }));

    $('#ho-submit', el).disabled = !canDo || total === 0 || !state.emp;
  }

  /* ---- static bindings (attached once — inputs keep focus while typing) ---- */
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button.th-sort[data-sort-scope]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const scope = b.dataset.sortScope;
    if (scope === 'ho-hw') {
      hwSort = tableSortToggle(hwSort, b.dataset.sort);
      tableSortSave('itacm_ho_hw_sort', hwSort.sort, hwSort.order);
      renderStock();
    } else if (scope === 'ho-line') {
      lineSort = tableSortToggle(lineSort, b.dataset.sort);
      tableSortSave('itacm_ho_line_sort', lineSort.sort, lineSort.order);
      renderLines();
    }
  });
  $('#ho-emp-search', el).addEventListener('input', (e) => {
    const term = e.target.value.trim();
    employeeSeq++;clearTimeout(empSearchTimer);
    empSearchTimer = setTimeout(() => searchEmps(term), 220);
  });
  let hwTimer;
  $('#ho-hw-search', el).addEventListener('input', (e) => {
    state.hwFilter = e.target.value.trim();
    stockSeq++;clearTimeout(hwTimer);
    hwTimer = setTimeout(() => loadStock().catch((err) => toast(err.message, 'error')), 300);
  });
  let lineTimer;
  $('#ho-line-search', el).addEventListener('input', (e) => {
    state.lineFilter = e.target.value.trim();
    lineSeq++;clearTimeout(lineTimer);
    lineTimer = setTimeout(() => loadLines().catch((err) => toast(err.message, 'error')), 300);
  });
  el.querySelectorAll('input[name="doctype"]').forEach((r) => r.addEventListener('change', () => {
    state.docType = r.value;
  }));
  el.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', async () => {
    printHandover(await api('/handovers/' + b.dataset.print));
  }));
  const loan=$('#loan-on',el),due=$('#loan-date',el),repair=$('#loan-repair',el);
  loan.onchange=async()=>{
    $('#loan-options',el).hidden=!loan.checked;
    if(loan.checked && repair.hidden && Auth.canIamOp('maintenance','read')){
      try{for(const m of await api('/maintenance'))if(!m.returnDate)repair.add(new Option(m.assetTag+' · '+m.serviceCompany,m.id));
      repair.hidden=repair.length<2}catch(err){toast(err.message,'error')}
    }
  };
  const submit=$('#ho-submit',el);
  const printLabel=submit.innerHTML;
  let digital=false;
  el.querySelectorAll('[name=deliveryMode]').forEach(input=>input.onchange=()=>{
    digital=input.value==='digital';
    $('#ho-digital',el).hidden=!digital;
    $('.doc-gen',el).style.display=digital?'none':'';
    $('.basket-caption',el).style.display=digital?'none':'';
    submit.innerHTML=digital?`<span class="ms">send</span> ${esc(t('vf.request'))}`:printLabel;
  });
  submit.addEventListener('click', async () => {
    const days=$('#ho-days',el);
    if(digital&&!days.reportValidity()) return;
    submit.disabled=true;
    const items = [...basket.values()].map(({ asset, note }) => ({ assetId: asset.id, conditionNote: note }));
    const lines = [...lineBasket.values()].map(({ line, note }) => ({ lineId: line.id, conditionNote: note }));
    const tplSel = $('#ho-tpl-select', el);
    const templateId = tplSel?.value || null;
    try {
      if(loan.checked&&(!due.value||!due.checkValidity()||lines.length)){submit.disabled=false;return toast(t('lc.invalid'),'error');}
      const receipt = await api('/handovers', {
        method: 'POST',
        body: { loanDue:loan.checked?due.value:null,repairId:loan.checked?repair.value:null,employeeId: state.emp, documentType: digital?'single':state.docType, items, lines,
          deliveryMode:digital?'digital':'form',reminderDays:Number(days.value),templateId:digital?null:templateId },
      });
      const bits = [];
      if (receipt.assetCount) bits.push(t('handover.nAssets').replace('{n}', receipt.assetCount));
      if (receipt.lineCount) bits.push(t('handover.nLines').replace('{n}', receipt.lineCount));
      const itemsStr = bits.join(' + ') || t('handover.nItems').replace('{n}', receipt.itemCount);
      toast(t('handover.recorded').replace('{items}', itemsStr).replace('{name}', receipt.employee.fullName), 'success');
      if (!receipt.ackToken) {
        const full = await api('/handovers/' + receipt.handoverId);
        printHandover(full);
      }
      Views.handover(el); // reload lists
    } catch (err) {
      renderBasket();
      const detail = Array.isArray(err.details) ? ' — ' + err.details.map((d) => `${d.assetTag || d.phoneNumber || d.assetId || d.lineId}: ${d.reason}`).join('; ') : '';
      toast(lifecycleMessage(err.message) + detail, 'error');
    }
  });

  renderEmps();
  renderSelEmp();
  renderBasket();
  const incoming=takeScannedTransfer();
  await Promise.all([loadStock(), loadLines(),syncDevices()]);
  if(!scanBox.isConnected)return;
  if(incoming) await scanBox.addAsset(incoming);
  // Opened from another screen for one person; the device is already in the basket.
  if(params.employee){
    const person=await api('/employees/'+encodeURIComponent(params.employee)).catch(err=>{toast(err.message,'error');return null;});
    if(generation!==el.dataset.navGen)return;
    if(person&&!state.emp){
      state.emp=person.id;
      state.empObj=empList.find(p=>p.id===person.id)||{...person,activeAssetCount:person.activeAssetCount??0};
      renderEmps();renderSelEmp();renderBasket();
    }
  }
  if(shared){
    const timer=setInterval(()=>{
      if(!scanBox.isConnected){
        clearInterval(timer);
        document.removeEventListener('visibilitychange',syncDevices);
      }else syncDevices();
    },5000);
    document.addEventListener('visibilitychange',syncDevices);
  }
};

/* Printable receipt — matches the print_preview_handover_form mockup */
// Scale each receipt so it fits exactly one A4 page. #print-root is display:none
// off-print, so it's laid out off-screen at A4 width to measure real height, then
// shrunk. Chrome uses `zoom` (affects layout). Safari ignores zoom in print, so we
// use transform:scale + margin collapse instead.
function isSafariBrowser() {
  const ua = navigator.userAgent || '';
  return /safari/i.test(ua) && !/chrome|crios|chromium|android|edg/i.test(ua);
}

function fitReceiptsToOnePage() {
  // A4 @96dpi ≈ 794×1123. Leave headroom for browser print chrome / @page margins
  // so footer + return sigs are not clipped — but do NOT shrink forms that already
  // fit (that left empty page space and looked "yayvan"). Never scale above 1.
  // Measurement uses screen CSS (print media is denser), so PRINT_H sits slightly
  // below the printable area; print CSS densification covers the rest.
  const PRINT_W = 794;
  const safari = isSafariBrowser();
  const PRINT_H = safari ? 980 : 1035;
  const pr = $('#print-root');
  const restore = pr.getAttribute('style') || '';
  pr.classList.add('print-measure');
  pr.setAttribute('style', 'display:block;position:fixed;left:-10000px;top:0;width:' + PRINT_W + 'px');
  pr.querySelectorAll('.receipt:not(.studio-receipt)').forEach((r) => {
    r.style.zoom = '';
    r.style.transform = '';
    r.style.transformOrigin = '';
    r.style.width = '';
    r.style.height = 'auto';
    r.style.minHeight = '0';
    r.style.maxHeight = 'none';
    r.style.marginBottom = '';
    r.style.marginRight = '';
    const h = r.scrollHeight;
    // Shrink only when content overflows the printable headroom. Cap at 1.0 —
    // never upscale short forms to fill the page.
    const isSheet = r.classList.contains('handover-sheet');
    const limit = isSheet ? PRINT_H - 32 : PRINT_H;
    if (h > limit) {
      const z = isSheet ? limit / h : Math.max(0.52, limit / h);
      if (safari) {
        // Safari print: zoom is a no-op; scale visually and collapse leftover layout box.
        r.style.transformOrigin = 'top left';
        r.style.transform = 'scale(' + z.toFixed(4) + ')';
        r.style.width = PRINT_W + 'px';
        r.style.height = h + 'px';
        r.style.marginBottom = (-(h * (1 - z))).toFixed(1) + 'px';
        r.style.marginRight = (-(PRINT_W * (1 - z))).toFixed(1) + 'px';
      } else {
        r.style.zoom = z.toFixed(4);
      }
    }
    if (!safari) {
      r.style.height = '';
      r.style.minHeight = '';
      r.style.maxHeight = '';
    }
  });
  pr.classList.remove('print-measure');
  pr.setAttribute('style', restore);
}

function beginSafariPrintMode() {
  if (!isSafariBrowser()) return false;
  document.documentElement.classList.add('safari-print');
  return true;
}

function endSafariPrintMode() {
  document.documentElement.classList.remove('safari-print');
}

/* One Zimmet Belgesi receipt as HTML — Stitch "Terminal Protocol" layout.
   Labels follow the active UI language (i18n). Shared by print + template preview. */
function handoverReceiptHTML(ctx, tpl) {
  const lang = (typeof i18nLang === 'function' && i18nLang()) || 'en';
  const customTitle = lang === 'tr' ? tpl.titleTr : tpl.titleEn;
  const title = customTitle && !['Asset Handover', 'Zimmet Belgesi'].includes(customTitle)
    ? customTitle : t('handover.title');
  const subtitle = tpl.subtitle && tpl.subtitle !== 'Corporate Resource Management'
    ? tpl.subtitle : t('handover.subtitle');

  if (HandoverStudio.find(tpl.design)) {
    return StudioPreview.receipt({ ...ctx, heading:title, subtitle },tpl);
  }
  const infoField = (label, value, accent) => `
    <div class="f">
      <small>${esc(label)}</small>
      <div${accent ? ' class="accent"' : ''}>${esc(value || '—')}</div>
    </div>`;
  const empFields = [];
  if (tpl.showDepartment) empFields.push(infoField(t('handover.department'), ctx.department));
  if (tpl.showTitle) empFields.push(infoField(t('handover.position'), ctx.title));

  // Column widths always sum to 100% so the table fills the card (no empty right void).
  // Keep MODEL from stealing space when MAC/CONDITION are on (avoids a hollow gap before SERIAL).
  const cols = [{ h: t('handover.colNo'), weight: 0.06, cell: (i, idx) => (ctx.assetOffset || 0) + idx + 1 }];
  if (ctx.tagColumn) cols.push({ h: t('asset.f.assetTag'), weight: 0.16, cell: i => esc(i.assetTag || '—') });
  if (tpl.colCategory) cols.push({ h: t('handover.colCategory'), weight: 0.14, cell: (i) => esc(i.category || '—') });
  cols.push({
    h: t('handover.colModel'),
    weight: (tpl.colMac && tpl.colCondition) ? 0.22 : (tpl.colMac || tpl.colCondition) ? 0.28 : 0.36,
    cell: (i) => `<strong>${esc(i.brand)} ${esc(i.model)}</strong>${!ctx.tagColumn && i.assetTag
      ? `<small class="r-tag">${esc(i.assetTag)}</small>` : ''}`,
  });
  if (tpl.colSerial) cols.push({ h: t('handover.colSerial'), weight: 0.20, cls: 'mono', cell: (i) => esc(i.serialNumber) });
  if (tpl.colMac) cols.push({ h: t('handover.colMac'), weight: 0.18, cls: 'mono', cell: (i) => esc(i.macAddress || 'N/A') });
  if (tpl.colCondition) {
    cols.push({
      h: t('handover.colCondition'),
      weight: 0.20,
      cell: (i) => esc(i.conditionNote || 'New'),
    });
  }
  // Only when the basket actually crosses companies — a single-company form
  // keeps exactly the columns it had before this feature existed.
  if (ctx.showOwnerCol) {
    cols.push({
      h: t('handover.colOwnerCompany'),
      weight: 0.20,
      cell: (i) => esc((ctx.ownerNameOf ? ctx.ownerNameOf(i) : i.ownerCompanyName) || '—'),
    });
  }
  const wSum = cols.reduce((s, c) => s + c.weight, 0);
  cols.forEach((c) => { c.pct = (c.weight / wSum) * 100; });
  // Fix float drift on the last column
  const pctUsed = cols.slice(0, -1).reduce((s, c) => s + c.pct, 0);
  cols[cols.length - 1].pct = 100 - pctUsed;

  const allItems = ctx.items || [];
  const lineItems = allItems.filter((i) => i.kind === 'line');
  const assetItems = allItems.filter((i) => i.kind !== 'line');
  // Legacy receipts (no kind) → all treated as assets
  const assets = (assetItems.length || lineItems.length) ? assetItems : allItems;

  const colgroup = `<colgroup>${cols.map((c) => `<col style="width:${c.pct.toFixed(2)}%">`).join('')}</colgroup>`;
  const thead = `<tr>${cols.map((c) => `<th>${esc(c.h)}</th>`).join('')}</tr>`;
  const bodyRows = assets.map((i, idx) =>
    `<tr>${cols.map((c) => `<td${c.cls ? ` class="${c.cls}"` : ''}>${c.cell(i, idx)}</td>`).join('')}</tr>`).join('');

  function range(size, offset, total) {
    return total && total !== size ? `${offset + 1}–${offset + size} / ${total}` : size;
  }
  const lineTable = lineItems.length ? `
        <section class="r-card">
          <div class="r-card-h"><span class="ms">sim_card</span> ${esc(t('handover.lines'))}<span class="r-count">${range(lineItems.length, ctx.lineOffset, ctx.lineTotal)}</span></div>
          <table class="r-items">
            <colgroup>
              ${ctx.showOwnerCol
                ? '<col style="width:6%"><col style="width:23%"><col style="width:15%">'
                  + '<col style="width:18%"><col style="width:20%"><col style="width:18%">'
                : '<col style="width:8%"><col style="width:28%"><col style="width:18%">'
                  + '<col style="width:22%"><col style="width:24%">'}
            </colgroup>
            <thead><tr>
              <th>${esc(t('handover.colNo'))}</th>
              <th>${esc(t('handover.colPhone'))}</th>
              <th>${esc(t('handover.colOperator'))}</th>
              <th>${esc(t('handover.colPlan'))}</th>
              <th>${esc(t('handover.colSim'))}</th>
              ${ctx.showOwnerCol ? `<th>${esc(t('handover.colOwnerCompany'))}</th>` : ''}
            </tr></thead>
            <tbody>
              ${lineItems.map((i, idx) => `<tr>
                <td>${(ctx.lineOffset || 0) + idx + 1}</td>
                <td class="mono">${esc(i.phoneNumber || i.model || '—')}</td>
                <td>${esc(i.operator || i.brand || '—')}</td>
                <td>${esc(i.plan || '—')}</td>
                <td class="mono">${esc(i.simSerial || i.serialNumber || '—')}</td>
                ${ctx.showOwnerCol
                  ? `<td>${esc((ctx.ownerNameOf ? ctx.ownerNameOf(i) : i.ownerCompanyName) || '—')}</td>`
                  : ''}
              </tr>`).join('')}
            </tbody>
          </table>
        </section>` : '';

  const assetsSection = assets.length ? `
        <section class="r-card">
          <div class="r-card-h"><span class="ms">devices_other</span> ${esc(t('handover.assets'))}<span class="r-count">${range(assets.length, ctx.assetOffset, ctx.assetTotal)}</span></div>
          <table class="r-items">
            ${colgroup}
            <thead>${thead}</thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </section>` : '';

  const issuedLabel = tpl.deliveredByLabel || t('handover.issuedBy');
  const receivedLabel = tpl.receivedByLabel || t('handover.receivedBy');
  const address = (ctx.companyAddress || '').trim();
  const design = ['terminal', 'classic', 'corporate', 'slate'].includes(tpl.design)
    ? tpl.design : 'terminal';

  return `
    <div class="receipt receipt-v2 design-${design} handover-sheet${ctx.tagColumn ? ' sheet-list' : ''}" lang="${esc(lang)}">
      <header class="r-top">
        <div class="r-top-left">
          ${tpl.showLogo ? `<div class="r-logo">${ctx.companyLogo
            ? `<img src="${esc(ctx.companyLogo)}" alt="logo">`
            : esc((ctx.companyName || 'A')[0].toUpperCase())}</div>` : ''}
          <div>
            <h1>${esc(ctx.companyName || 'IT ASSET CONTROL PRO')}</h1>
            <small>${esc(subtitle)}</small>
          </div>
        </div>
        ${address ? `<div class="r-address">${esc(address)}</div>` : ''}
      </header>
      <div class="sheet-title">
        <h2>${esc(title)}</h2>
        <div><small>${esc(t('handover.refId'))}</small><strong class="accent">${esc(ctx.formNo)}${esc(ctx.formSuffix || '')}</strong></div>
        <div><small>${esc(t('handover.date'))}</small><strong>${esc(ctx.dateStr)}</strong></div>
      </div>

      <div class="r-body">
        <section class="sheet-person">
          <div class="sheet-name">
            <small>${esc(t('handover.assignee'))}</small>
            <strong>${esc(ctx.employeeName)}</strong>
            ${tpl.showEmployeeId ? `<span>${esc(t('handover.employeeId'))} &nbsp; / &nbsp; ${esc(ctx.employeeId || '—')}</span>` : ''}
          </div>
          ${empFields.length ? `<div class="sheet-details">${empFields.join('')}</div>` : ''}
        </section>

        ${assetsSection}
        ${lineTable}

        ${tpl.showTerms ? `<section class="r-card r-terms-card">
          <div class="r-card-h"><span class="ms">gavel</span> ${esc(t('handover.terms'))}</div>
          <div class="r-terms">${ctx.termsHtml || ''}</div>
        </section>` : ''}

        <section class="r-sigs">
          <div class="sig">
            <p class="sig-label">${esc(issuedLabel)} <span>${esc(t('handover.issuedByRole'))}</span></p>
            <div class="sig-line"></div>
            <div class="sig-foot">
              <div>
                <strong>${esc(ctx.deliveredByName || 'IT Department')}</strong>
                <small>${esc(t('handover.signature'))}</small>
              </div>
              <div class="sig-date"><small>${esc(t('handover.date'))}:</small> <span class="sig-date-val">${esc(ctx.dateStr || '')}</span></div>
            </div>
          </div>
          <div class="sig">
            <p class="sig-label">${esc(receivedLabel)} <span>${esc(t('handover.receivedByRole'))}</span></p>
            <div class="sig-line"></div>
            <div class="sig-foot">
              <div>
                <strong>${esc(ctx.employeeName)}</strong>
                <small>${esc(t('handover.signature'))}</small>
              </div>
              <div class="sig-date"><small>${esc(t('handover.date'))}:</small> <span class="sig-date-val">${esc(ctx.dateStr || '')}</span></div>
            </div>
          </div>
        </section>

        ${tpl.showReturnSection ? `<section class="r-card r-return">
          <div class="r-card-h">${esc(t('handover.returnSection'))}</div>
          <p class="r-terms">${esc(t('handover.returnBody'))}</p>
          <div class="r-return-fields">
            <div class="f"><small>${esc(t('handover.returnDate'))}</small><div class="r-write-line">&nbsp;</div></div>
            <div class="f"><small>${esc(t('handover.returnCondition'))}</small><div class="r-write-line">&nbsp;</div></div>
            <div class="f"><small>${esc(t('handover.missingItems'))}</small><div class="r-write-line">&nbsp;</div></div>
          </div>
          <div class="r-sigs r-return-sigs">
            <div class="sig">
              <p class="sig-label">${esc(t('handover.returnedBy'))}</p>
              <div class="sig-line"></div>
              <div class="sig-foot">
                <div>
                  <strong>${esc(ctx.employeeName)}</strong>
                  <small>${esc(t('handover.signature'))}</small>
                </div>
              </div>
            </div>
            <div class="sig">
              <p class="sig-label">${esc(t('handover.receivedBackBy'))}</p>
              <div class="sig-line"></div>
              <div class="sig-foot">
                <div>
                  <strong>&nbsp;</strong>
                  <small>${esc(t('handover.nameAndSignature'))}</small>
                </div>
              </div>
            </div>
          </div>
        </section>` : ''}

        <footer class="r-footer">
          <p><span class="ms">verified_user</span> ${esc(tpl.footerNote || t('handover.generatedBy'))}</p>
          <strong>${esc(ctx.formNo)}${esc(ctx.formSuffix || '')} · ${esc(String(ctx.pageNum || 1))} / ${esc(String(ctx.pageTotal || 1))}</strong>
        </footer>
      </div>
    </div>`;
}

async function printHandover(h) {
  let emp = null;
  try {
    emp = await api('/employees/' + encodeURIComponent(h.employeeId)).catch(() => null);
  } catch { /* print with what we have */ }

  const items = h.items || [];

  // Letterhead: the snapshot frozen onto the receipt when it was issued, so a
  // reprint matches the signed original. Older receipts have none — those fall
  // back to the workspace branding, exactly as they printed before.
  let snap = h.companySnapshot || null;
  if (!snap && h.id === h.employeeId && emp?.companyId) {
    try {
      snap = await api('/employees/' + encodeURIComponent(emp.id) + '/letterhead');
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
  }
  if (typeof loadZXing === 'function') await loadZXing().catch(()=>null);

  const brandName = (snap && snap.companyName) || AppConfig.companyName;
  const brandLogo = (snap && snap.companyLogo) || AppConfig.companyLogo;
  const brandAddress = (snap && snap.companyAddress) || AppConfig.companyAddress;
  const brandTerms = (snap && snap.handoverTerms) || AppConfig.handoverTerms;
  const brandCompanyId = (snap && snap.companyId) || null;

  // Every row names its own owner: a blank cell under a column headed "Sahip
  // Firma" reads as missing data, not as "same as the header".
  const ownerNameOf = (i) => (i && i.ownerCompanyName) || '';

  // Belongs to a company other than the one heading the form — this drives the
  // extra terms clause, not whether the column is drawn.
  const isForeignOwner = (i) => {
    const name = ownerNameOf(i);
    if (!name) return false;
    if (brandCompanyId) return i.ownerCompanyId !== brandCompanyId;
    return !!brandName && name !== brandName;
  };
  const hasForeign = items.some(isForeignOwner);

  // More than one company on this form? That is the precondition for the column;
  // the template toggle (Settings → zimmet form design) decides the rest, and is
  // re-read on every render because the preview lets the template be switched.
  const companiesOnForm = new Set(items.map(ownerNameOf).filter(Boolean));
  if (brandName) companiesOnForm.add(brandName);
  const multiCompanyForm = companiesOnForm.size > 1;

  let groups;
  if (h.documentType === 'separate') {
    groups = items.map((i) => [i]);
  } else if (h.documentType === 'per_company') {
    const byOwner = new Map();
    items.forEach((i) => {
      const key = i.ownerCompanyId || '';
      if (!byOwner.has(key)) byOwner.set(key, []);
      byOwner.get(key).push(i);
    });
    groups = [...byOwner.values()];
  } else {
    groups = [items];
  }
  const formNo = 'HF-' + String(h.id || '').slice(0, 8).toUpperCase();
  const dateStr = fmtDate(h.transactionDate);

  // Prefer localized default terms; only use Settings override when it differs
  // from the stock bilingual default (so language switching actually works).
  const stockDefault = `I acknowledge receipt of the equipment listed above`;
  const stored = String(brandTerms || '').trim();
  const useCustom = stored && !stored.startsWith(stockDefault);
  const crossNote = hasForeign
    ? `<p>${esc(t('handover.crossCompanyNote'))}</p>`
    : '';
  // Cross-company clause first, matching the PDF — there the terms box is
  // height-capped, so anything appended after the boilerplate can be cut off.
  const termsHtml = (useCustom
    ? stored.split(/\n\s*\n/).filter((p) => p.trim())
      .map((p) => `<p>${esc(p.trim())}</p>`).join('')
    : `<p>${esc(t('handover.termsBody'))}</p>`);

  const ctxBase = {
    companyName: brandName, companyLogo: brandLogo,
    companyAddress: brandAddress,
    ownerNameOf,
    formNo, dateStr,
    employeeName: h.employeeName,
    employeeId: emp ? String(emp.id).slice(0, 8).toUpperCase() : '',
    department: emp && emp.department, title: emp && emp.title,
    deliveredByName: (h.itUserName && h.itUserActive !== false)
      ? h.itUserName
      : ((Auth.profile && Auth.profile.username) || h.itUserName || 'IT Department'),
    termsHtml,
  };

  const frozen = snap?.receiptTemplate;
  let selectedTplId = h.templateId || snap?.handoverTemplateId
    || (AppConfig.handoverTemplates && AppConfig.handoverTemplates[0] && AppConfig.handoverTemplates[0].id)
    || 'default';

  let pages;
  function buildPrintRoot(tplId) {
    const tpl = frozen && frozen.id === tplId ? frozen : resolveHandoverTpl(tplId);
    selectedTplId = tpl.id || tplId;
    // Templates saved before the toggle existed have no key — treat that as on.
    const showOwnerCol = multiCompanyForm && tpl.colOwnerCompany !== false;
    pages = handoverPages(groups, tpl, showOwnerCol);
    $('#print-root').innerHTML = pages.map((page, index) => handoverReceiptHTML({
      ...ctxBase,
      ...page,
      showOwnerCol,
      formSuffix: groups.length > 1 ? '-' + (page.groupIndex + 1) : '',
      pageNum: index + 1,
      pageTotal: pages.length,
      termsHtml: (page.items.some(isForeignOwner) ? crossNote : '') + termsHtml,
    }, { ...tpl, showReturnSection: page.last && tpl.showReturnSection })).join('');
  }

  buildPrintRoot(selectedTplId);

  openModal({
    title: t('handover.printPreview'),
    xwide: true,
    body: `
      ${handoverTplSelectHtml(selectedTplId, frozen)}
      <div class="edit-hint"><span class="ms ms-sm">edit</span>
        ${esc(t('handover.editHint'))}</div>
      <div class="preview-scroll" id="ho-preview-scroll">
      ${pages.map((_, gi) => `<div class="preview-paper" contenteditable="true" spellcheck="false">${
        $('#print-root').children[gi].outerHTML
      }</div>`).join('')}
    </div>`,
    foot: `
      <button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
      ${h.transactionDate && h.employeeId && h.id && h.id !== h.employeeId
        ? `<button class="btn btn-outline" id="do-download"><span class="ms">download</span> ${esc(t('common.download'))} PDF</button>` : ''}
      <button class="btn btn-primary" id="do-print"><span class="ms">print</span> ${esc(t('common.print'))}</button>`,
    onMount(overlay) {
      // The sheet is a fixed A4 width: shrink it when the window is narrower, so
      // the last column is not cut off. Screen only, the printed copy is unscaled.
      const stage = $('#ho-preview-scroll', overlay);
      const fit = () => {
        const { paddingLeft, paddingRight } = getComputedStyle(stage);
        const room = stage.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
        const sheets = [...stage.querySelectorAll('.preview-paper')];
        sheets.forEach((sheet) => { sheet.style.zoom = ''; });
        const width = Math.max(0, ...sheets.map((sheet) => sheet.offsetWidth));
        if (room > 0 && width > room) sheets.forEach((sheet) => { sheet.style.zoom = room / width; });
      };
      new ResizeObserver(fit).observe(stage);
      fit();
      const refreshPreview = () => {
        const sel = $('#ho-tpl-select', overlay);
        buildPrintRoot(sel ? sel.value : selectedTplId);
        const scroll = $('#ho-preview-scroll', overlay);
        if (scroll) {
          scroll.innerHTML = pages.map((_, gi) => `<div class="preview-paper" contenteditable="true" spellcheck="false">${
            $('#print-root').children[gi].outerHTML
          }</div>`).join('');
          fit();
        }
      };
      const sel = $('#ho-tpl-select', overlay);
      if (sel) sel.addEventListener('change', refreshPreview);

      $('#do-print', overlay).addEventListener('click', () => {
        const edited = [...overlay.querySelectorAll('.preview-paper')]
          .map((p) => sanitizePrintHtml(p.innerHTML)).join('');
        $('#print-root').innerHTML = edited;
        fitReceiptsToOnePage();
        const safariPrint = beginSafariPrintMode();
        if (safariPrint) {
          window.addEventListener('afterprint', endSafariPrintMode, { once: true });
          setTimeout(endSafariPrintMode, 120000);
        }
        window.print();
      });
      const dl = $('#do-download', overlay);
      if (dl) dl.addEventListener('click', async () => {
        dl.disabled = true;
        try {
          const lang = (typeof i18nLang === 'function' && i18nLang()) || 'en';
          const tplQ = selectedTplId ? `&templateId=${encodeURIComponent(selectedTplId)}` : '';
          const resp = await fetch(`/api/handovers/${h.id}/pdf?lang=${encodeURIComponent(lang)}${tplQ}`, {
            headers: { Authorization: 'Bearer ' + Auth.token },
          });
          if (!resp.ok) throw new Error(await refusalText(resp));
          const blob = await resp.blob();
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `zimmet-HF-${String(h.id).slice(0, 8).toUpperCase()}.pdf`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          toast(t('common.download') + ' PDF', 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          dl.disabled = false;
        }
      });
    },
  });
}

/* ============================== MAINTENANCE ============================== */
