/*
 * Providers & Contracts — company vendors / ISPs / MSPs with contact details
 * and commercial agreements (renewal dates, cost, internal owner).
 */
'use strict';

const CONTRACT_STATUSES = ['Draft', 'Active', 'Expired', 'Cancelled', 'Renewed'];
const BILLING = ['Monthly', 'Quarterly', 'Annual', 'One-time', 'Other'];

function catalogProviderCategories() {
  const list = (AppConfig && AppConfig.providerCategories) || [];
  return list.length ? list : ['ISP', 'Telco', 'Cloud', 'Hardware', 'Software', 'MSP', 'Support', 'Security', 'Other'];
}

function catalogContractCategories() {
  const list = (AppConfig && AppConfig.contractCategories) || [];
  return list.length ? list : ['Connectivity', 'Support', 'License', 'Hardware', 'SaaS', 'MSP', 'Security', 'Other'];
}

function contractDaysLeft(endDate) {
  if (!endDate) return null;
  const today = new Date();
  const end = Date.parse(String(endDate).slice(0,10));
  return Number.isFinite(end) ? (end - Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())) / 86400000 : null;
}

function pcState(c) {
  return c.status === 'Active' && contractDaysLeft(c.endDate) < 0 ? 'Expired' : c.status;
}

function pcExpiring(c) {
  return !!c.endDate && pcState(c) === 'Active' && contractDaysLeft(c.endDate) <= 60;
}

function pcLabel(s) {
  return [...CONTRACT_STATUSES,'Inactive','Expiring'].includes(s) ? t('ops.'+s) : s;
}

function pcContractDetail(c, providers, refresh, edit) {
  const fields = [
    [t('providers.colProvider'), c.providerName],
    [t('providers.colOwner'), c.ownerEmployee?.fullName],
    [t('providers.colContract'), c.contractNumber],
    [t('ctr.f.renewalDate'), c.renewalDate?fmtDate(c.renewalDate):''],
    [t('ctr.f.billingCycle'), BILLING.includes(c.billingCycle)?t('ops.'+c.billingCycle):c.billingCycle],
    [t('co.field'),c.companyName],
    [t('ctr.f.noticePeriod'), c.noticeDays == null ? '' : c.noticeDays+' '+t('ops.days')],
  ];
  if(c.endDate && c.noticeDays != null) {
    const deadline = new Date(String(c.endDate).slice(0,10));
    deadline.setUTCDate(deadline.getUTCDate()-c.noticeDays);
    if (Number.isFinite(+deadline)) fields.push([t('ops.notice'), fmtDate(deadline.toISOString().slice(0,10))]);
  }
  if(Auth.canIam('contract','view_confidential') || Auth.can('canViewContractCosts')) {
    if(c.costAmount != null) fields.push([t('providers.colCost'), fmtMoney(c.costAmount,c.costCurrency)]);
  }
  openModal({
    title: c.title,
    body: `<div class="ops-period">${statusPill(pcState(c))}<strong>${fmtDate(c.startDate)||'—'} → ${fmtDate(c.endDate)||'—'}</strong>
      ${c.autoRenew ? esc(t('providers.autoRenew')) : ''}</div>
      <dl class="ops-fields">${fields.map(([k,v])=>`<div><dt class="cell-sub">${esc(k)}</dt><dd>${esc(v||'—')}</dd></div>`).join('')}</dl>
      <div style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(c.notes||'')}</div>`,
    foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
      ${edit?`<button class="btn btn-primary" id="pc-edit-detail">${esc(t('common.edit'))}</button>`:''}`,
    onMount(root) {
      root.querySelector('#pc-edit-detail')?.addEventListener('click',()=>{closeModal();openContractForm(c,providers,refresh);});
    }
  });
}

function statusPill(status) {
  const map = {
    Active: 'pill-emerald',
    Draft: 'pill-slate',
    Expired: 'pill-rose',
    Cancelled: 'pill-slate',
    Renewed: 'pill-blue',
    Inactive: 'pill-slate',
  };
  return `<span class="pill ${map[status] || 'pill-slate'}">${esc(pcLabel(status))}</span>`;
}

Views.providers = async function (el, params = {}) {
  const navGen=el.dataset.navGen;
  if(navGen!==el.dataset.navGen || isStaleView(el))return;
  const canReadProvider = Auth.canIamOp('provider', 'read');
  const canReadContract = Auth.canIamOp('contract', 'read');
  if (!canReadProvider && !canReadContract) {
    el.innerHTML = `<div class="card card-pad"><p class="cell-sub">${esc(t('common.forbidden') || 'Access denied')}: needs <strong>provider:read</strong> or <strong>contract:read</strong>.</p></div>`;
    return;
  }

  const canEditProvider = Auth.canIam('provider', 'update') || Auth.canIam('provider', 'manage');
  const canEditContract = Auth.canIam('contract', 'update') || Auth.canIam('contract', 'manage');
  const canDeleteProvider = Auth.canIam('provider', 'delete') || Auth.canIam('provider', 'manage');
  const canDeleteContract = Auth.canIam('contract', 'delete') || Auth.canIam('contract', 'manage');
  const canCreateProvider = Auth.canIam('provider', 'create');
  const canCreateContract = Auth.canIam('contract', 'create');
  let tab = params.tab === 'contracts' ? 'contracts' : 'providers';
  if (tab === 'contracts' && !canReadContract) tab = 'providers';
  if (tab === 'providers' && !canReadProvider && canReadContract) tab = 'contracts';

  const providerFilterId = params.providerId || '';
  const statusFilter = params.status || '';
  const searchQ = (params.q || '').trim();

  const [providers, contracts] = await Promise.all([
    canReadProvider ? api('/providers') : Promise.resolve([]),
    canReadContract ? api('/contracts') : Promise.resolve([]),
  ]);
  if(navGen!==el.dataset.navGen || isStaleView(el))return;

  const summary = {
    providers:{total:providers.length,active:providers.filter(p=>p.status==='Active').length},
    contracts:{total:contracts.length,active:contracts.filter(c=>pcState(c)==='Active').length,
      expired:contracts.filter(c=>pcState(c)==='Expired').length},
    expiringWithin60Days:contracts.filter(pcExpiring).length,
  };
  const setTab = (next, extra = {}) => {
    if (next === 'contracts' && !canReadContract) return;
    if (next === 'providers' && !canReadProvider) return;
    const q = new URLSearchParams();
    if (next === 'contracts') {
      q.set('tab', 'contracts');
      const providerId = extra.providerId !== undefined ? extra.providerId : '';
      const status = extra.status !== undefined ? extra.status : '';
      const text = extra.q !== undefined ? extra.q : '';
      if (providerId) q.set('providerId', providerId);
      if (status) q.set('status', status);
      if (text) q.set('q', text);
    }
    const qs = q.toString();
    location.hash = '#/providers' + (qs ? '?' + qs : '');
  };

  const setContractFilters = (patch) => {
    setTab('contracts', {
      providerId: patch.providerId !== undefined ? patch.providerId : providerFilterId,
      status: patch.status !== undefined ? patch.status : statusFilter,
      q: patch.q !== undefined ? patch.q : ($('#pc-c-q',el)?.value ?? searchQ),
    });
  };

  const refresh = () => navGen===el.dataset.navGen && Views.providers(el, {...params,contractId:'',q:$('#pc-c-q',el)?.value ?? searchQ});
  const filterProvider = providerFilterId
    ? providers.find((p) => p.id === providerFilterId) || null
    : null;

  let visibleContracts = contracts;
  if (providerFilterId) {
    visibleContracts = visibleContracts.filter((c) => c.providerId === providerFilterId);
  }
  if (statusFilter) {
    visibleContracts = visibleContracts.filter((c) => statusFilter === 'Expiring' ? pcExpiring(c) : pcState(c) === statusFilter);
  }
  // NOTE: the text search is NOT applied here. All provider/status rows are
  // rendered and the search hides/shows them client-side (see wireContractFilters),
  // so typing never re-renders the page — on mobile that dropped the keyboard.

  const filtersActive = !!(providerFilterId || statusFilter || searchQ);
  const headActions = [
    canCreateProvider ? `<button class="btn btn-outline" id="pc-new-provider"><span class="ms">apartment</span> ${esc(t('providers.addProvider') || 'Add provider')}</button>` : '',
    canCreateContract && canReadContract && canReadProvider ? `<button class="btn btn-primary" id="pc-new-contract"><span class="ms">description</span> ${esc(t('providers.addContract') || 'Add contract')}</button>` : '',
  ].filter(Boolean).join('');

  el.innerHTML = `
    ${pageHead(
      t('nav.providers') || 'Providers & Contracts',
      t('providers.sub') || 'Keep vendor contacts and commercial agreements in one place — renewals, support lines, account numbers.',
      headActions
    )}

    <div class="grid ${canReadContract && canReadProvider ? 'grid-4' : 'grid-2'}" style="margin-bottom:20px">
      ${canReadProvider ? `
      <div class="card card-pad metric" data-pc-filter="Providers" tabindex="0" role="button">
        <div class="metric-top"><h3 class="card-title">${esc(t('providers.metricProviders') || 'Active providers')}</h3>${iconChip('apartment', 'indigo')}</div>
        <div class="metric-value">${summary.providers?.active ?? 0}</div>
        <div class="cell-sub">${summary.providers?.total ?? 0} · ${esc(t('ops.total'))}</div>
      </div>` : ''}
      ${canReadContract ? `
      <div class="card card-pad metric" data-pc-filter="Active" tabindex="0" role="button">
        <div class="metric-top"><h3 class="card-title">${esc(t('providers.metricContracts') || 'Active contracts')}</h3>${iconChip('description', 'blue')}</div>
        <div class="metric-value">${summary.contracts?.active ?? 0}</div>
        <div class="cell-sub">${summary.contracts?.total ?? 0} · ${esc(t('ops.total'))}</div>
      </div>
      <div class="card card-pad metric" data-pc-filter="Expiring" tabindex="0" role="button">
        <div class="metric-top"><h3 class="card-title">${esc(t('providers.metricExpiring') || 'Expiring ≤60 days')}</h3>${iconChip('event_upcoming', summary.expiringWithin60Days ? 'amber' : 'emerald')}</div>
        <div class="metric-value">${summary.expiringWithin60Days ?? 0}</div>
      </div>
      <div class="card card-pad metric" data-pc-filter="Expired" tabindex="0" role="button">
        <div class="metric-top"><h3 class="card-title">${esc(t('providers.metricExpired') || 'Expired')}</h3>${iconChip('event_busy', summary.contracts?.expired ? 'rose' : 'slate')}</div>
        <div class="metric-value">${summary.contracts?.expired ?? 0}</div>
      </div>` : ''}
    </div>

    ${(canReadProvider && canReadContract) ? `
    <div class="tabs" id="pc-tabs" role="tablist">
      <button type="button" class="tab ${tab === 'providers' ? 'active' : ''}" data-tab="providers" role="tab">
        <span class="ms">apartment</span> ${esc(t('providers.tabProviders') || 'Providers')}
        <span class="cell-sub" style="margin-left:6px">${providers.length}</span>
      </button>
      <button type="button" class="tab ${tab === 'contracts' ? 'active' : ''}" data-tab="contracts" role="tab">
        <span class="ms">description</span> ${esc(t('providers.tabContracts') || 'Contracts')}
        <span class="cell-sub" style="margin-left:6px">${filtersActive ? `${visibleContracts.length}/${contracts.length}` : contracts.length}</span>
      </button>
    </div>` : ''}

    <div id="pc-body"></div>`;

  const body = $('#pc-body', el);

  if (tab === 'providers') {
    renderProvidersTab(body, providers, {
      canEditProvider,
      canDeleteProvider,
      canEditContract: canEditContract && canReadContract,
      canReadContract,
      canCreateContract: canCreateContract && canReadContract,
      refresh,
      setTab,
    });
  } else {
    renderContractsTab(body, visibleContracts, providers, {
      canEditContract,
      canDeleteContract,
      refresh,
      filterProvider,
      providerFilterId,
      statusFilter,
      searchQ,
      filtersActive,
      allCount: contracts.length,
      setContractFilters,
      clearFilter: () => setTab('contracts'),
      canReadProvider,
    });
  }

  el.querySelectorAll('#pc-tabs [data-tab]').forEach((b) => {
    b.addEventListener('click', () => setTab(b.dataset.tab));
  });

  $('#pc-new-provider', el)?.addEventListener('click', () => openProviderForm(null, refresh));
  $('#pc-new-contract', el)?.addEventListener('click', () => openContractForm(
    filterProvider ? { providerId: filterProvider.id } : null,
    providers,
    refresh
  ));
  el.querySelectorAll('[data-pc-filter]').forEach(card=>{
    const state=card.dataset.pcFilter;
    card.onclick=()=>{
      if(state!=='Providers') return setTab('contracts',{status:state});
      if(tab!=='providers') location.hash='#/providers?active=1';
      else { const field=el.querySelector('#pc-state'); if(field){field.value='Active';field.dispatchEvent(new Event('change'));} }
    };
    card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();card.click();}};
  });
  const openContractId = params.contractId || '';
  if (openContractId && canReadContract) {
    const c = contracts.find((x) => x.id === openContractId);
    if (c) {
      pcContractDetail(c, providers, refresh, canEditContract);
    } else {
      api(`/contracts/${openContractId}`).then((row) => {
        if(navGen===el.dataset.navGen && !isStaleView(el)) pcContractDetail(row, providers, refresh, canEditContract);
      }).catch(() => {});
    }
  }
};

function renderProvidersTab(el, providers, opts = {}) {
  const {
    canEditProvider = false,
    canDeleteProvider = false,
    canEditContract = false,
    canReadContract = false,
    canCreateContract = false,
    refresh,
    setTab,
  } = opts;
  const canReadDocs = Auth.canIam('document', 'read') || Auth.can('canReadDocuments');
  const canUploadDocs = Auth.canIam('document', 'upload') || Auth.canIam('document', 'create') || Auth.can('canUploadDocuments');
  if (!providers.length) {
    el.innerHTML = `
      <div class="card card-pad" style="text-align:center;padding:40px 24px">
        <div class="ms" style="font-size:36px;color:var(--slate-400);margin-bottom:8px">apartment</div>
        <div class="cell-title">${esc(t('providers.emptyProviders') || 'No providers yet')}</div>
        <p class="cell-sub" style="max-width:420px;margin:8px auto 0">
          ${esc(t('providers.emptyProvidersHint') || 'Add ISPs, MSPs, hardware vendors and support partners — then attach contracts.')}
        </p>
      </div>`;
    return;
  }

  const providerContacts = (p) => (Array.isArray(p.contacts) && p.contacts.length)
    ? p.contacts
    : (p.contactName ? [{
      name: p.contactName,
      role: p.contactRole,
      email: p.contactEmail,
      phone: p.contactPhone,
      isPrimary: true,
    }] : []);

  el.innerHTML = `
    <div class="ops-toolbar card">
      <span class="ms">search</span>
      <input type="search" id="pc-find" placeholder="${esc(t('ops.search'))}" aria-label="${esc(t('ops.search'))}">
      <select id="pc-state" aria-label="${esc(t('providers.colStatus'))}">
      <option value="">${esc(t('providers.filterAllStatuses'))}</option>
      ${[...new Set(providers.map(p=>p.status).concat('Active'))].map(st=>`<option value="${esc(st)}">${esc(pcLabel(st))}</option>`).join('')}</select>
      <output></output>
    </div>
    <div class="pc-mini-grid">
      ${providers.map((p) => {
        const contacts = providerContacts(p);
        const primary = contacts.find((c) => c.isPrimary) || contacts[0];
        const initials = String(p.name).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
        const counts = [
          canReadContract ? `<span class="pc-mini-count" title="${esc(t('providers.tabContracts') || 'Contracts')}"><span class="ms">description</span>${p.contractCount || 0}</span>` : '',
          canReadDocs ? `<span class="pc-mini-count" title="${esc(t('common.documents') || 'Documents')}"><span class="ms">attach_file</span>${p.documentCount || 0}</span>` : '',
          contacts.length ? `<span class="pc-mini-count" title="${esc(t('providers.contacts') || 'Contacts')}"><span class="ms">group</span>${contacts.length}</span>` : '',
        ].filter(Boolean).join('');
        return `
        <button type="button" class="card pc-mini-card ${p.status !== 'Active' ? 'is-inactive' : ''}" data-open-provider="${esc(p.id)}">
          <div class="pc-mini-top">
            <span class="pc-mini-avatar">${esc(initials)}</span>
            <div class="pc-mini-id">
              <span class="pc-mini-name" title="${esc(p.name)}">${esc(p.name)}</span>
              <span class="pc-mini-cat">${esc(p.category)}${p.status !== 'Active' ? ` · ${esc(pcLabel(p.status))}` : ''}</span>
            </div>
            <span class="pc-mini-dot ${p.status === 'Active' ? 'is-active' : ''}" title="${esc(pcLabel(p.status))}"></span>
          </div>
          ${primary ? `<div class="pc-mini-contact" title="${esc(primary.name)}${primary.role ? ' — ' + esc(primary.role) : ''}">
            <span class="ms">person</span>${esc(primary.name)}${primary.role ? ` <span class="pc-mini-role">· ${esc(primary.role)}</span>` : ''}
          </div>` : ''}
          <div class="pc-mini-foot">${counts}<span class="pc-mini-open"><span class="ms">arrow_forward</span></span></div>
        </button>`;
      }).join('')}
    </div>`;

  const find=el.querySelector('#pc-find'), state=el.querySelector('#pc-state');
  const index=providers.map(p=>[p.name,p.category,p.email,...providerContacts(p).flatMap(c=>[c.name,c.email,c.phone])].join(' ').toLowerCase());
  const filter=()=>{
    let n=0;
    const q=find.value.trim().toLowerCase();
    el.querySelectorAll('[data-open-provider]').forEach((card,i)=>{
      const show=(!state.value||providers[i].status===state.value)&&index[i].includes(q);
      card.classList.toggle('hidden',!show);
      if(show) n++;
    });
    el.querySelector('.ops-toolbar output').textContent=n+' / '+providers.length;
  };
  if(location.hash.includes('?active=1')) state.value='Active';
  find.oninput=state.onchange=filter;
  filter();

  const openDetail = (p) => openProviderDetail(p, {
    contacts: providerContacts(p),
    canEditProvider,
    canDeleteProvider,
    canReadContract,
    canCreateContract,
    canReadDocs,
    canUploadDocs,
    refresh,
    setTab,
  });

  el.querySelectorAll('[data-open-provider]').forEach((card) => {
    card.addEventListener('click', () => {
      const p = providers.find((x) => x.id === card.dataset.openProvider);
      if (p) openDetail(p);
    });
  });
}

/** Full provider details in a modal — contacts, support, notes, docs/contracts shortcuts. */
function openProviderDetail(p, opts = {}) {
  const {
    contacts = [],
    canEditProvider = false,
    canDeleteProvider = false,
    canReadContract = false,
    canCreateContract = false,
    canReadDocs = false,
    canUploadDocs = false,
    refresh,
    setTab,
  } = opts;

  const joinMeta = (parts) => parts.filter(Boolean).join('<span class="pc-sep" aria-hidden="true">·</span>');
  const siteHref = p.website ? safeHref(p.website) : null;
  const siteLabel = p.website ? esc(String(p.website).replace(/^https?:\/\//, '')) : '';
  const companyMeta = joinMeta([
    p.email && `<a href="mailto:${esc(p.email)}">${esc(p.email)}</a>`,
    p.phone && `<span class="mono">${esc(p.phone)}</span>`,
    p.website && (siteHref
      ? `<a href="${esc(siteHref)}" target="_blank" rel="noopener noreferrer">${siteLabel}</a>`
      : `<span>${siteLabel}</span>`),
    p.accountNumber && `<span class="mono">${esc(p.accountNumber)}</span>`,
    p.taxId && `<span class="mono">${esc(p.taxId)}</span>`,
  ]);
  const supportMeta = joinMeta([
    p.supportEmail && `<a href="mailto:${esc(p.supportEmail)}">${esc(p.supportEmail)}</a>`,
    p.supportPhone && `<span class="mono">${esc(p.supportPhone)}</span>`,
    p.supportPortal && (() => {
      const href = safeHref(p.supportPortal);
      return href
        ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(t('providers.portal') || 'Support portal')}</a>`
        : `<span>${esc(p.supportPortal)}</span>`;
    })(),
  ]);

  openModal({
    title: p.name,
    wide: true,
    body: `
      <div class="pc-detail">
        <div class="pc-provider-title-row" style="margin-bottom:4px">
          <span class="pc-provider-pills">
            <span class="pill pill-blue">${esc(p.category)}</span>
            ${statusPill(p.status)}
          </span>
        </div>
        ${companyMeta ? `<div class="pc-meta-line">${companyMeta}</div>` : ''}
        ${p.notes ? `<p class="pc-provider-notes" style="-webkit-line-clamp:unset">${esc(p.notes)}</p>` : ''}

        ${contacts.length ? `
        <h4 class="pc-detail-label">${esc(t('providers.contacts') || 'Contacts')}</h4>
        <ul class="pc-contact-list">
          ${contacts.map((c) => {
            const detail = joinMeta([
              c.email && `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`,
              c.phone && `<span class="mono">${esc(c.phone)}</span>`,
            ]);
            return `
            <li class="pc-contact-item ${c.isPrimary ? 'is-primary' : ''}">
              <div class="pc-contact-who">
                <span class="pc-contact-name">${esc(c.name)}</span>
                ${c.isPrimary ? `<span class="pc-primary-dot" title="${esc(t('providers.primaryBadge') || 'Primary')}"></span>` : ''}
                ${c.role ? `<span class="pc-contact-role">${esc(c.role)}</span>` : ''}
              </div>
              ${detail ? `<div class="pc-contact-detail">${detail}</div>` : ''}
            </li>`;
          }).join('')}
        </ul>` : ''}

        ${supportMeta ? `
        <div class="pc-support-line">
          <span class="pc-support-label">${esc(t('providers.support') || 'Support')}</span>
          <span class="pc-meta-line">${supportMeta}</span>
        </div>` : ''}
      </div>`,
    foot: `
      ${canDeleteProvider ? `<button class="btn btn-outline" id="pcd-del" style="margin-right:auto;color:var(--rose-700)"><span class="ms">delete</span> ${esc(t('common.delete') || 'Delete')}</button>` : ''}
      ${canReadDocs || canUploadDocs ? `<button class="btn btn-outline" id="pcd-docs"><span class="ms">attach_file</span> ${esc(t('common.documents') || 'Documents')}${canReadDocs ? ` (${p.documentCount || 0})` : ''}</button>` : ''}
      ${canReadContract ? `<button class="btn btn-outline" id="pcd-contracts"><span class="ms">description</span> ${esc(t('providers.viewContracts') || 'Contracts')} (${p.contractCount || 0})</button>` : ''}
      ${canCreateContract ? `<button class="btn btn-outline" id="pcd-add-contract"><span class="ms">add</span> ${esc(t('providers.addContract') || 'Add contract')}</button>` : ''}
      ${canEditProvider ? `<button class="btn btn-primary" id="pcd-edit"><span class="ms">edit</span> ${esc(t('common.edit') || 'Edit')}</button>` : ''}
      <button class="btn btn-outline" data-close>${esc(t('common.close') || 'Close')}</button>`,
    onMount(overlay) {
      $('#pcd-edit', overlay)?.addEventListener('click', () => {
        closeModal();
        openProviderForm(p, refresh);
      });
      $('#pcd-del', overlay)?.addEventListener('click', async () => {
        const gone = () => { closeModal(false, overlay); refresh(); };
        if (await confirmAction('supplier', { name: p.name, sub: p.category, refresh: refresh,
          run: () => api(`/providers/${p.id}`, { method: 'DELETE' }) })) {
          toast(t('prov.deleted'), 'success');
          gone();
        }
      });
      $('#pcd-docs', overlay)?.addEventListener('click', () => {
        closeModal();
        openEntityDocs({ kind: 'provider', id: p.id, title: p.name, onDone: refresh });
      });
      $('#pcd-contracts', overlay)?.addEventListener('click', () => {
        closeModal();
        setTab('contracts', { providerId: p.id });
      });
      $('#pcd-add-contract', overlay)?.addEventListener('click', async () => {
        closeModal();
        const providers = await api('/providers').catch(() => [p]);
        openContractForm({ providerId: p.id }, providers, refresh);
      });
    },
  });
}

function renderContractsTab(el, contracts, providers, opts = {}) {
  const canViewCosts = Auth.canIam('contract', 'view_confidential') || Auth.can('canViewContractCosts');
  const canReadDocs = Auth.canIam('document', 'read') || Auth.can('canReadDocuments');
  const canUploadDocs = Auth.canIam('document', 'upload') || Auth.canIam('document', 'create') || Auth.can('canUploadDocuments');
  const {
    canEditContract = false,
    canDeleteContract = false,
    refresh,
    filterProvider = null,
    providerFilterId = '',
    statusFilter = '',
    searchQ = '',
    filtersActive = false,
    clearFilter = null,
    setContractFilters = null,
    allCount = contracts.length,
  } = opts;

  const statuses = [...CONTRACT_STATUSES,'Expiring'];
  const resultLabel = (t('providers.filterResult') || '{n} of {total}')
    .replace('{n}', String(contracts.length))
    .replace('{total}', String(allCount));

  const contractRowActions = (c) => `${canReadDocs || canUploadDocs ? `
    <button class="btn btn-outline btn-sm" data-contract-docs="${esc(c.id)}" title="${esc(t('common.documents') || 'Documents')}">
      <span class="ms">attach_file</span>${canReadDocs && (c.documentCount || 0) ? ` ${c.documentCount}` : ''}
    </button>` : ''}${canEditContract ? `
    <button class="btn btn-outline btn-sm" data-edit-contract="${esc(c.id)}"><span class="ms">edit</span></button>` : ''}${canDeleteContract ? `
    <button class="btn btn-outline btn-sm" data-del-contract="${esc(c.id)}"><span class="ms">delete</span></button>` : ''}`;

  const contractCols = columnPicker({
    storageKey: 'itacm_cols_contracts',
    onChange: () => { const s = $('#pc-c-table', el); if (s) { s.innerHTML = contractsTableHtml(); wireContractRows(); $('#pc-c-q',el)?.dispatchEvent(new Event('input')); } },
    columns: [
      { key: 'contract',
        label: t('providers.colContract') || 'Contract',
        mandatory: true,
        render: (c) => `<button class="ops-link" data-view-contract="${esc(c.id)}">${esc(c.title)}</button><div class="cell-sub">${esc(c.category)}${c.contractNumber ? ` · <span class="mono">${esc(c.contractNumber)}</span>` : ''}${c.autoRenew ? ` · ${esc(t('providers.autoRenew') || 'Auto-renew')}` : ''}${canReadDocs && (c.documentCount || 0) > 0 ? ` · ${c.documentCount} doc` : ''}</div>`,
        csv: (c) => `${c.title || ''} ${c.contractNumber || ''}`.trim() },
      { key: 'provider',
        label: t('providers.colProvider') || 'Provider',
        render: (c) => `<div>${esc(c.providerName || '—')}</div><div class="cell-sub">${esc(c.providerCategory || '')}</div>`,
        csv: (c) => c.providerName || '' },
      { key: 'term',
        label: t('providers.colTerm') || 'Term',
        render: (c) => {
          const days = contractDaysLeft(c.endDate);
          let endExtra = '';
          if (days != null && (c.status === 'Active' || c.status === 'Draft')) {
            if (days < 0) endExtra = `<span class="pill pill-rose">${esc(t('providers.overdue') || 'Overdue')}</span>`;
            else if (days <= 30) endExtra = `<span class="pill pill-rose">${days} ${esc(t("ops.days"))}</span>`;
            else if (days <= 60) endExtra = `<span class="pill pill-amber">${days} ${esc(t("ops.days"))}</span>`;
          }
          return `<div class="cell-sub">${fmtDate(c.startDate) || '—'} → ${fmtDate(c.endDate) || '—'}</div>${c.renewalDate ? `<div class="cell-sub">${esc(t('ctr.f.renewalDate'))} ${fmtDate(c.renewalDate)}</div>` : ''}${endExtra ? `<div style="margin-top:4px">${endExtra}</div>` : ''}`;
        },
        csv: (c) => `${fmtDate(c.startDate) || ''} - ${fmtDate(c.endDate) || ''}` },
      ...(canViewCosts ? [{ key: 'cost',
        label: t('providers.colCost') || 'Cost',
        render: (c) => `<div>${c.costAmount != null ? fmtMoney(c.costAmount, c.costCurrency) : '—'}</div><div class="cell-sub">${esc(BILLING.includes(c.billingCycle)?t('ops.'+c.billingCycle):c.billingCycle||'')}</div>`,
        csv: (c) => (c.costAmount != null ? c.costAmount : '') }] : []),
      { key: 'owner',
        label: t('providers.colOwner') || 'Owner',
        render: (c) => esc((c.ownerEmployee && c.ownerEmployee.fullName) || '—'),
        csv: (c) => (c.ownerEmployee && c.ownerEmployee.fullName) || '' },
      { key: 'status',
        label: t('providers.colStatus') || 'Status',
        mandatory: true,
        render: (c) => `${statusPill(pcState(c))}${c.visibility === 'Confidential' ? `<div style="margin-top:4px"><span class="pill pill-indigo">${esc(t('providers.visibilityConfidential') || 'Confidential')}</span></div>` : ''}`,
        csv: (c) => pcLabel(pcState(c)) },
    ],
  });

  function contractsTableHtml() {
    return `<table class="data">
      <thead><tr>${contractCols.headerCells({})}<th style="text-align:right"></th></tr></thead>
      <tbody>
        ${contracts.map((c) => {
    const cSearch = [c.title, c.contractNumber, c.providerName, c.category, c.notes].filter(Boolean).join(' ').toLowerCase();
    return `<tr data-c-search="${esc(cSearch)}">${contractCols.bodyCells(c)}<td class="actions">${contractRowActions(c)}</td></tr>`;
  }).join('')}
      </tbody>
    </table>`;
  }

  function wireContractRows() {
    el.querySelectorAll('[data-view-contract]').forEach(b=>b.onclick=()=>{
      const c=contracts.find(row=>row.id===b.dataset.viewContract);
      if(c) pcContractDetail(c,providers,refresh,canEditContract);
    });
    el.querySelectorAll('[data-edit-contract]').forEach((b) => {
      b.addEventListener('click', () => {
        const c = contracts.find((x) => x.id === b.dataset.editContract);
        if (c) openContractForm(c, providers, refresh);
      });
    });
    el.querySelectorAll('[data-contract-docs]').forEach((b) => {
      b.addEventListener('click', () => {
        const c = contracts.find((x) => x.id === b.dataset.contractDocs);
        if (c) openEntityDocs({ kind: 'contract', id: c.id, title: c.title, onDone: refresh });
      });
    });
    el.querySelectorAll('[data-del-contract]').forEach((b) => {
      b.addEventListener('click', async () => {
        const c = contracts.find((x) => x.id === b.dataset.delContract);
        if (!c) return;
        if (!await confirmAction('contract', { name: c.title, sub: [c.providerName, c.endDate && fmtDate(c.endDate)], refresh,
          run: () => api(`/contracts/${c.id}`, { method: 'DELETE' }) })) return;
        toast(t('prov.contractDeleted'), 'success');
        refresh();
      });
    });
  }

  const filterBar = `
    <div class="card card-pad" style="margin-bottom:12px">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end">
        <div class="form-field" style="flex:1;min-width:180px;margin:0">
          <label>${esc(t('common.search') || 'Search')}</label>
          <input type="search" id="pc-c-q" value="${esc(searchQ)}"
            placeholder="${esc(t('providers.filterSearch') || 'Search contracts…')}">
        </div>
        <div class="form-field" style="min-width:200px;margin:0">
          <label>${esc(t('providers.colProvider') || 'Provider')}</label>
          <select id="pc-c-provider">
            <option value="">${esc(t('providers.filterAllProviders') || 'All providers')}</option>
            ${providers.map((p) =>
              `<option value="${esc(p.id)}" ${p.id === providerFilterId ? 'selected' : ''}>${esc(p.name)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="form-field" style="min-width:150px;margin:0">
          <label>${esc(t('providers.colStatus') || 'Status')}</label>
          <select id="pc-c-status">
            <option value="">${esc(t('providers.filterAllStatuses') || 'All statuses')}</option>
            ${statuses.map((s) =>
              `<option value="${esc(s)}" ${s === statusFilter ? 'selected' : ''}>${esc(pcLabel(s))}</option>`
            ).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-outline btn-sm ${filtersActive?'':'hidden'}" id="pc-clear-provider-filter"  style="margin-bottom:2px">
          <span class="ms">filter_alt_off</span> ${esc(t('providers.filterClear') || 'Clear filters')}
        </button>
        <div style="margin-left:auto;margin-bottom:2px">${contractCols.gearHtml()}</div>
      </div>
      <div class="cell-sub" style="margin-top:10px">
        <span id="pc-c-count">${esc(resultLabel)}</span>
        ${filterProvider ? ` · ${esc(filterProvider.name)} — ${esc(t('providers.linkedContracts') || 'linked contract(s)')}` : ''}
      </div>
    </div>`;

  if (!contracts.length) {
    el.innerHTML = `
      ${filterBar}
      <div class="card card-pad" style="text-align:center;padding:40px 24px">
        <div class="ms" style="font-size:36px;color:var(--slate-400);margin-bottom:8px">description</div>
        <div class="cell-title">${esc(filtersActive
          ? (t('providers.emptyProviderContracts') || 'No contracts for this provider')
          : (t('providers.emptyContracts') || 'No contracts yet'))}</div>
        <p class="cell-sub" style="max-width:420px;margin:8px auto 0">
          ${esc(filtersActive
            ? (t('providers.emptyProviderContractsHint') || 'Add a contract for this provider, or clear the filter to see all contracts.')
            : (t('providers.emptyContractsHint') || 'Record support SLAs, circuit agreements, SaaS renewals and MSP retainers.'))}
        </p>
      </div>`;
    wireContractFilters(el, { setContractFilters, clearFilter, searchQ, allCount });
    return;
  }

  el.innerHTML = `
    ${filterBar}
    <div class="card"><div class="table-wrap" id="pc-c-table">${contractsTableHtml()}</div>
    <div id="pc-c-nomatch" class="table-empty hidden" style="padding:24px;text-align:center">
      ${esc(t('providers.searchNoMatch') || 'No contracts match your search.')}
    </div></div>`;

  contractCols.mountGear(el);
  wireContractFilters(el, { setContractFilters, clearFilter, searchQ, allCount });
  wireContractRows();
}

function wireContractFilters(el, { setContractFilters, clearFilter, searchQ, allCount }) {
  if (!setContractFilters) return;
  const providerSel = $('#pc-c-provider', el);
  const statusSel = $('#pc-c-status', el);
  const qInput = $('#pc-c-q', el);

  providerSel?.addEventListener('change', () => {
    setContractFilters({ providerId: providerSel.value || '' });
  });
  statusSel?.addEventListener('change', () => {
    setContractFilters({ status: statusSel.value || '' });
  });

  // The text search filters the already-rendered rows client-side (show/hide),
  // so typing never re-renders the tab — on mobile a re-render rebuilt this input
  // and dropped the soft keyboard. The URL is kept in step with replaceState.
  const rows = () => Array.from(el.querySelectorAll('tr[data-c-search]'));
  const countEl = $('#pc-c-count', el);
  const noMatchEl = $('#pc-c-nomatch', el);
  const applySearch = (raw) => {
    const term = String(raw || '').trim().toLowerCase();
    let shown = 0;
    const all = rows();
    all.forEach((tr) => {
      const match = !term || (tr.dataset.cSearch || '').includes(term);
      tr.classList.toggle('hidden', !match);
      if (match) shown += 1;
    });
    if (noMatchEl) noMatchEl.classList.toggle('hidden', shown !== 0 || all.length === 0);
    $('#pc-clear-provider-filter',el)?.classList.toggle('hidden',!term&&!providerSel?.value&&!statusSel?.value);
    if (countEl) {
      countEl.textContent = (t('providers.filterResult') || '{n} of {total}')
        .replace('{n}', String(shown)).replace('{total}', String(allCount));
    }
    try {
      const sp = new URLSearchParams(location.hash.split('?')[1] || '');
      sp.set('tab', 'contracts');
      if (term) sp.set('q', qInput.value.trim()); else sp.delete('q');
      const qs = sp.toString();
      history.replaceState(null, '', '#/providers' + (qs ? '?' + qs : ''));
    } catch { /* ignore */ }
  };
  qInput?.addEventListener('input', () => {
    applySearch(qInput.value);
  });
  qInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); applySearch(qInput.value); }
  });
  // Apply any search coming from the URL (shared link / back button) on mount.
  if (qInput && (searchQ || qInput.value)) applySearch(qInput.value || searchQ);

  $('#pc-clear-provider-filter', el)?.addEventListener('click', () => {
    if (clearFilter) clearFilter();
    else setContractFilters({ providerId: '', status: '', q: '' });
  });
}


function openProviderForm(provider, done, opts = {}) {
  const isEdit = !!(provider && provider.id);
  const cats = catalogProviderCategories();
  let contacts = Array.isArray(provider?.contacts) && provider.contacts.length
    ? provider.contacts.map((c, i) => ({
      key: c.id || `n${i}`,
      name: c.name || '',
      role: c.role || '',
      email: c.email || '',
      phone: c.phone || '',
      isPrimary: !!c.isPrimary,
    }))
    : (provider?.contactName
      ? [{
        key: 'legacy',
        name: provider.contactName || '',
        role: provider.contactRole || '',
        email: provider.contactEmail || '',
        phone: provider.contactPhone || '',
        isPrimary: true,
      }]
      : []);

  const syncContactsFromDom = (host) => {
    host.querySelectorAll('[data-pc-idx]').forEach((card) => {
      const i = Number(card.dataset.pcIdx);
      if (!contacts[i]) return;
      contacts[i].name = card.querySelector('[data-pc-field="name"]')?.value?.trim() || '';
      contacts[i].role = card.querySelector('[data-pc-field="role"]')?.value?.trim() || '';
      contacts[i].email = card.querySelector('[data-pc-field="email"]')?.value?.trim() || '';
      contacts[i].phone = card.querySelector('[data-pc-field="phone"]')?.value?.trim() || '';
      contacts[i].isPrimary = !!card.querySelector('[data-pc-field="primary"]')?.checked;
    });
  };

  const renderContactsHtml = () => {
    if (!contacts.length) {
      return `<div class="pc-contacts-empty cell-sub">${esc(t('providers.contactsEmpty') || 'No contacts yet. Add account managers, sales, or technical contacts.')}</div>
        <button type="button" class="btn btn-outline btn-sm" data-pc-add><span class="ms">person_add</span> ${esc(t('providers.addContact') || 'Add contact')}</button>`;
    }
    const rolePh = t('providers.contactRolePh') || 'Account manager';
    return `
      <div class="pc-contact-cards">
        ${contacts.map((c, idx) => `
          <div class="pc-contact-card ${c.isPrimary ? 'is-primary' : ''}" data-pc-idx="${idx}">
            <div class="pc-contact-card-top">
              <span class="ms">person</span>
              <label class="pc-primary-toggle">
                <input type="radio" name="pc-primary" data-pc-field="primary" ${c.isPrimary ? 'checked' : ''}>
                <span>${esc(t('providers.primaryBadge') || 'Primary')}</span>
              </label>
              <div class="pc-contact-card-actions">
                <button type="button" class="btn btn-outline btn-sm" data-pc-del="${idx}" title="${esc(t('common.delete') || 'Delete')}"><span class="ms">delete</span></button>
              </div>
            </div>
            <div class="pc-contact-fields">
              <input type="text" data-pc-field="name" value="${esc(c.name)}" placeholder="${esc(t('providers.contactName') || 'Name *')}" autocomplete="off">
              <input type="text" data-pc-field="role" value="${esc(c.role)}" placeholder="${esc(rolePh)}" autocomplete="off">
              <input type="email" data-pc-field="email" value="${esc(c.email)}" placeholder="${esc(t('providers.contactEmail') || 'Email')}" autocomplete="off">
              <input type="text" data-pc-field="phone" value="${esc(c.phone)}" placeholder="${esc(t('providers.contactPhone') || 'Phone')}" autocomplete="off">
            </div>
          </div>`).join('')}
      </div>
      <button type="button" class="btn btn-outline btn-sm" data-pc-add style="margin-top:10px"><span class="ms">person_add</span> ${esc(t('providers.addContact') || 'Add contact')}</button>`;
  };

  const refreshContacts = (host) => {
    host.innerHTML = renderContactsHtml();
    bindContactHost(host);
  };

  const bindContactHost = (host) => {
    host.querySelector('[data-pc-add]')?.addEventListener('click', (e) => {
      e.preventDefault();
      syncContactsFromDom(host);
      const makePrimary = !contacts.length;
      contacts.push({
        key: `n${Date.now()}`,
        name: '', role: '', email: '', phone: '',
        isPrimary: makePrimary,
      });
      refreshContacts(host);
      host.querySelector('[data-pc-idx]:last-child [data-pc-field="name"]')?.focus();
    });
    host.querySelectorAll('[data-pc-del]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.preventDefault();
        syncContactsFromDom(host);
        const i = Number(b.dataset.pcDel);
        const wasPrimary = contacts[i]?.isPrimary;
        contacts.splice(i, 1);
        if (wasPrimary && contacts[0]) contacts[0].isPrimary = true;
        refreshContacts(host);
      });
    });
    host.querySelectorAll('[data-pc-field="primary"]').forEach((r) => {
      r.addEventListener('change', () => {
        syncContactsFromDom(host);
        contacts.forEach((c, j) => {
          c.isPrimary = host.querySelector(`[data-pc-idx="${j}"] [data-pc-field="primary"]`)?.checked || false;
        });
        host.querySelectorAll('.pc-contact-card').forEach((card) => {
          card.classList.toggle('is-primary', !!card.querySelector('[data-pc-field="primary"]')?.checked);
        });
      });
    });
  };

  formModal({
    title: isEdit ? (t('providers.editProvider') || 'Edit provider') : (t('providers.addProvider') || 'Add provider'),
    wide: true,
    stack: !!opts.stack,
    onClose: opts.onClose,
    fields: [
      { name: 'name', label: `${t('prov.f.name')} *`, required: true, value: provider?.name || '' },
      {
        name: 'category', label: t('asset.f.category'), type: 'selectOther', required: true,
        value: provider?.category || cats[0] || '',
        options: cats.map((c) => ({ value: c, label: c })),
        otherPlaceholder: t('prov.f.catOtherPh'),
        otherRequiredMsg: t('prov.typeCategory'),
      },
      {
        name: 'status', label: t('common.status'), type: 'select',
        value: provider?.status || 'Active',
        options: [{ value: 'Active', label: t('common.active') }, { value: 'Inactive', label: t('common.inactive') }],
      },
      { name: 'website', label: t('prov.f.website'), value: provider?.website || '', placeholder: 'https://…' },
      { name: 'email', label: t('prov.f.companyEmail'), value: provider?.email || '' },
      { name: 'phone', label: t('prov.f.companyPhone'), value: provider?.phone || '' },
      { name: 'accountNumber', label: t('prov.f.account'), value: provider?.accountNumber || '' },
      { name: 'taxId', label: t('prov.f.tax'), value: provider?.taxId || '' },
      {
        type: 'html', full: true, id: 'pc-contacts-host',
        label: 'providers.contacts',
        html: `<div id="pc-contacts-list">${renderContactsHtml()}</div>`,
      },
      { name: 'supportEmail', label: t('prov.f.supportEmail'), value: provider?.supportEmail || '' },
      { name: 'supportPhone', label: t('prov.f.supportPhone'), value: provider?.supportPhone || '' },
      { name: 'supportPortal', label: t('prov.f.supportPortal'), value: provider?.supportPortal || '', full: true },
      { name: 'notes', label: t('lines.fNotes'), type: 'textarea', value: provider?.notes || '', full: true },
    ],
    onMount(overlay) {
      const list = overlay.querySelector('#pc-contacts-list');
      if (list) bindContactHost(list);
    },
    async onSubmit(d) {
      const list = document.getElementById('pc-contacts-list');
      if (list) syncContactsFromDom(list);
      const cleaned = contacts
        .map((c, i) => ({
          name: String(c.name || '').trim(),
          role: String(c.role || '').trim(),
          email: String(c.email || '').trim(),
          phone: String(c.phone || '').trim(),
          isPrimary: !!c.isPrimary,
          sortOrder: i,
        }))
        .filter((c) => c.name);
      if (contacts.some((c) => String(c.name || '').trim() === '' && (c.role || c.email || c.phone))) {
        throw new Error(t('providers.contactNameRequired') || 'Contact name is required');
      }
      if (cleaned.length && !cleaned.some((c) => c.isPrimary)) cleaned[0].isPrimary = true;
      const body = { ...d, contacts: cleaned };
      let saved;
      if (isEdit) {
        saved = await api(`/providers/${provider.id}`, { method: 'PATCH', body });
        toast(t('prov.saved'), 'success');
      } else {
        saved = await api('/providers', { method: 'POST', body });
        toast(t('prov.saved'), 'success');
      }
      if (typeof done === 'function') done(saved);
    },
  });
}

async function openContractForm(contract, providers, done) {
  const isEdit = !!(contract && contract.id);
  if (!providers.length && !isEdit) {
    toast(t('providers.needProviderFirst') || 'Add a provider first, then attach a contract.', 'error');
    return;
  }
  if (isEdit && contract.providerId && !providers.some(p=>p.id===contract.providerId)) {
    providers=[...providers,{id:contract.providerId,name:contract.providerName||'—',category:contract.providerCategory||'—'}];
  }
  const cats = catalogContractCategories();
  const { defs: cfDefs, values: cfValues } = await fetchCustomFields('contract', contract?.id);
  await Companies.load().catch(() => {});
  formModal({
    title: isEdit ? (t('providers.editContract') || 'Edit contract') : (t('providers.addContract') || 'Add contract'),
    wide: true,
    onMount: (_, form) => form.classList.add('contract-editor'),
    fields: [
      { name: 'title', label: `${t('ctr.f.title')} *`, required: true, value: contract?.title || '', full: true },
      {
        name: 'providerId', label: `${t('ctr.f.provider')} *`, type: 'select', required: true,
        value: contract?.providerId || '',
        options: [
          { value: '', label: t('ctr.f.selectProvider') },
          ...providers.map((p) => ({ value: p.id, label: `${p.name} (${p.category})` })),
        ],
        full: true,
      },
      { name: 'contractNumber', label: t('ctr.f.contractNo'), value: contract?.contractNumber || '' },
      // Which group entity is the counterparty on this contract.
      ...(Companies.isMulti() ? [{
        name: 'companyId', label: t('co.field'), type: 'select',
        value: isEdit ? (contract.companyId || '') : (Companies.defaultId() || ''),
        options: [{ value: '', label: t('co.noCompany') },
          ...(contract?.companyId && !Companies.active().some(c=>c.id===contract.companyId) ?
            [{value:contract.companyId,label:contract.companyName || '—'}] : []),
          ...Companies.active().map((c) => ({ value: c.id, label: c.name }))],
      }] : []),
      {
        name: 'category', label: t('asset.f.category'), type: 'selectOther', required: true,
        value: contract?.category || cats[0] || '',
        options: cats.map((c) => ({ value: c, label: c })),
        otherPlaceholder: t('prov.f.catOtherPh'),
        otherRequiredMsg: t('prov.typeCategory'),
      },
      {
        name: 'status', label: t('common.status'), type: 'select',
        value: contract?.status || 'Active',
        options: CONTRACT_STATUSES.map((s) => ({ value: s, label: pcLabel(s) })),
      },
      ...(Auth.can('canViewConfidentialContracts')
        ? [{
          name: 'visibility',
          label: t('providers.visibility') || 'Visibility',
          type: 'select',
          value: contract?.visibility || 'Public',
          options: [
            { value: 'Public', label: t('providers.visibilityPublic') || 'Public — all IT users' },
            { value: 'Confidential', label: t('providers.visibilityConfidentialOpt') || 'Confidential — Owner / Admin only' },
          ],
          full: true,
        }]
        : []),
      {
        name: 'billingCycle', label: t('ctr.f.billingCycle'), type: 'select',
        value: contract?.billingCycle || 'Annual',
        options: BILLING.map((b) => ({ value: b, label: t('ops.'+b) })),
      },
      {
        name: 'startDate', label: t('ctr.f.startDate'), type: 'date',
        value: contract?.startDate ? String(contract.startDate).slice(0, 10) : '',
      },
      {
        name: 'endDate', label: t('ctr.f.endDate'), type: 'date',
        value: contract?.endDate ? String(contract.endDate).slice(0, 10) : '',
      },
      {
        name: 'renewalDate', label: t('ctr.f.renewalDate'), type: 'date',
        value: contract?.renewalDate ? String(contract.renewalDate).slice(0, 10) : '',
      },
      {
        name: 'noticeDays', label: t('ctr.f.noticePeriod'), type: 'number',
        value: contract?.noticeDays != null ? contract.noticeDays : '',
      },
      {
        name: 'autoRenew', label: t('ctr.f.autoRenew'), type: 'select',
        value: contract?.autoRenew ? 'true' : 'false',
        options: [
          { value: 'false', label: t('common.no') },
          { value: 'true', label: t('common.yes') },
        ],
      },
      ...((Auth.canIam('contract', 'view_confidential') || Auth.can('canViewContractCosts')) ? [
        {
          name: 'costAmount', label: t('ctr.f.costAmount'), type: 'number', step: '0.01',
          value: contract?.costAmount != null ? contract.costAmount : '',
        },
        {
          name: 'costCurrency', label: t('common.currency'), type: 'selectOther',
          value: contract?.costCurrency || appCurrency(),
          options: currencyOptionsForSelect(contract?.costCurrency || appCurrency()),
          otherLabel: t('money.other'),
          otherPlaceholder: 'USD',
          otherRequiredMsg: t('money.code'),
        },
      ] : []),
      {
        name: 'ownerEmployeeId', label: t('ctr.f.internalOwner'), type: 'employeeSearch',
        value: contract?.ownerEmployee?.id || '',
        selected: contract?.ownerEmployee || null,
        selectedLabel: contract?.ownerEmployee?.fullName || '',
        full: true,
      },
      { name: 'notes', label: t('lines.fNotes'), type: 'textarea', value: contract?.notes || '', full: true },
      ...customFieldsAsFormFields(cfDefs, cfValues),
    ],
    async onSubmit(d) {
      const { body, values } = peelCustomFieldPayload(d, cfDefs);
      if (!body.providerId) throw new Error(t('prov.select'));
      if ((body.startDate && body.endDate && body.endDate < body.startDate) ||
          (body.noticeDays && (!Number.isInteger(Number(body.noticeDays)) || Number(body.noticeDays)<0))) throw new Error(t('ops.invalid'));
      body.autoRenew = body.autoRenew === 'true' || body.autoRenew === true;
      let id = contract?.id;
      if (isEdit) {
        await api(`/contracts/${contract.id}`, { method: 'PATCH', body });
        toast(t('prov.contractSaved'), 'success');
      } else {
        const created = await api('/contracts', { method: 'POST', body });
        id = created?.id;
        toast(t('prov.contractSaved'), 'success');
      }
      if (cfDefs.length && id) await saveCustomFieldValues('contract', id, values);
      done();
    },
  });
}

/** Documents archive modal for a provider or contract (PDF / PNG / JPEG / WebP). */
async function openEntityDocs({ kind, id, title, onDone }) {
  const canRead = Auth.canIam('document', 'read') || Auth.can('canReadDocuments');
  const canDownload = Auth.canIam('document', 'download') || Auth.can('canDownloadDocuments');
  const canUpload = Auth.canIam('document', 'upload') || Auth.canIam('document', 'create') || Auth.can('canUploadDocuments');
  const canDel = Auth.canIam('document', 'delete') || Auth.can('canDeleteDocuments');
  if (!canRead && !canUpload) {
    toast(t('common.forbidden') || 'You do not have permission to view documents', 'error');
    return;
  }
  const base = kind === 'provider' ? `/providers/${id}` : `/contracts/${id}`;
  const dlBase = kind === 'provider'
    ? '/api/providers/documents'
    : '/api/contracts/documents';
  const delBase = kind === 'provider' ? '/providers/documents' : '/contracts/documents';

  const fmtKB = (n) => (n >= 1024 * 1024
    ? `${(n / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`);

  try {
    const documents = canRead ? await api(`${base}/documents`).catch(() => []) : [];
    openModal({
      title: `${title} — ${t('common.documents') || 'Documents'} (${documents.length})`,
      wide: true,
      body: `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;flex-wrap:wrap">
          <div class="cell-sub">${esc(t('providers.docsHint') || 'Upload signed contracts, SLAs, invoices or account forms (PDF, PNG, JPEG, WebP — max 8MB).')}</div>
          ${canUpload ? `<button class="btn btn-primary btn-sm" id="pc-doc-upload"><span class="ms">upload_file</span> ${esc(t('common.upload') || 'Upload')}</button>` : ''}
        </div>
        <input type="file" id="pc-doc-file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp" class="hidden">
        ${!canRead
          ? `<div class="table-empty">${esc(t('providers.docsNoRead') || 'Upload allowed — listing requires document:read.')}</div>`
          : (documents.length === 0
          ? `<div class="table-empty">${esc(t('providers.docsEmpty') || 'No documents yet.')}</div>`
          : `<div class="table-wrap" style="border:1px solid var(--outline-variant);border-radius:var(--radius-lg)"><table class="data">
              <thead><tr><th>${esc(t('emp.docColName'))}</th><th>${esc(t('emp.docColSize'))}</th><th>${esc(t('emp.docColAdded'))}</th><th style="text-align:right"></th></tr></thead>
              <tbody>
                ${documents.map((d) => `
                <tr>
                  <td>${docFileLabel(d, { canDownload, viewAttr: 'data-pc-view' })}</td>
                  <td class="cell-sub">${fmtKB(d.byteSize || 0)}</td>
                  <td class="cell-sub">${fmtDateTime(d.createdAt)}${d.uploadedByName ? ' · ' + esc(d.uploadedByName) : ''}</td>
                  <td class="actions">
                    ${docRowActions(d, { canDownload, canDel, viewAttr: 'data-pc-view', dlAttr: 'data-pc-dl', delAttr: 'data-pc-del' })}
                  </td>
                </tr>`).join('')}
              </tbody>
            </table></div>`)}`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close') || 'Close')}</button>`,
      onMount(overlay) {
        overlay.querySelectorAll('[data-pc-view]').forEach((a) => a.addEventListener('click', (e) => {
          e.preventDefault();
          viewAuthed(`${dlBase}/${a.dataset.pcView}/download`);
        }));
        overlay.querySelectorAll('[data-pc-dl]').forEach((a) => a.addEventListener('click', (e) => {
          e.preventDefault();
          downloadAuthed(`${dlBase}/${a.dataset.pcDl}/download`);
        }));

        const upBtn = $('#pc-doc-upload', overlay);
        const upFile = $('#pc-doc-file', overlay);
        if (upBtn && upFile) {
          upBtn.addEventListener('click', () => upFile.click());
          upFile.addEventListener('change', async () => {
            const file = upFile.files[0];
            if (!file) return;
            if (file.size > 8 * 1024 * 1024) {
              toast(tx('common.fileBig', { n: 8 }), 'error');
              return;
            }
            upBtn.disabled = true;
            try {
              const base64 = await new Promise((res, rej) => {
                const r = new FileReader();
                r.onload = () => res(r.result);
                r.onerror = rej;
                r.readAsDataURL(file);
              });
              await api(`${base}/documents`, {
                method: 'POST',
                body: { filename: file.name, base64 },
              });
              toast(t('doc.uploaded'), 'success');
              closeModal();
              if (onDone) onDone();
              openEntityDocs({ kind, id, title, onDone });
            } catch (err) {
              toast(err.message, 'error');
              upBtn.disabled = false;
            }
          });
        }

        overlay.querySelectorAll('[data-pc-del]').forEach((b) => {
          b.addEventListener('click', async () => {
            const d = documents.find((x) => x.id === b.dataset.pcDel);
            const reload = () => { if (onDone) onDone(); openEntityDocs({ kind, id, title, onDone }); };
            if (!await confirmAction('doc', { name: d.filename, sub: [title, fmtDate(d.createdAt)], refresh: reload,
              run: () => api(`${delBase}/${d.id}`, { method: 'DELETE' }) })) return;
            toast(t('doc.deleted'), 'success');
            reload();
          });
        });
      },
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}
