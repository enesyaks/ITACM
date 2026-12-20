Views.dashboard = async function (el, params = {}) {
  const generation = el.dataset.navGen;
  const d = await api('/dashboard/stats');
  const updated = new Date();
  const hrOn = d.alerts.hrOnboardPending || 0;
  const hrOff = d.alerts.hrOffboardPending || 0;
  // Mirrors the server gate on POST /hr/requests/:id/acknowledge.
  const canAckHr = typeof Auth.canIamOp === 'function' && Auth.canIamOp('hr_request', 'update');
  const showQueue = canAckHr && (hrOn || hrOff);
  const a = d.assets;
  const lowest = d.alerts.lowStockConsumables[0];
  const eolOverdue = d.alerts.eolOverdueCount || 0;
  const eolSoon = d.alerts.eolSoonCount || 0;
  const onboardSched = d.alerts.onboardingScheduled || [];
  const scheduledCount = d.alerts.onboardingScheduledCount ?? onboardSched.length;
  const onboardDueCount = d.alerts.onboardingDueCount || 0;
  const todayStr = (() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  })();
  const attnItems = (d.alerts.expiredLicenseCount ? 1 : 0) + (d.alerts.expiringLicenseCount ? 1 : 0)
    + (lowest ? 1 : 0) + (eolOverdue ? 1 : 0) + (onboardDueCount ? 1 : 0)
    + (hrOn || hrOff ? 1 : 0);

  if (el.dataset.navGen !== generation) return;
  const locations = d.locationDistribution || [];
  const active = locations.reduce((sum, item) => sum + item.count, 0);
  const top = locations.slice(0, 4);
  if (locations.length > 4) {
    top.push({ location: t('dash.otherLocations'), count: locations.slice(4).reduce((sum, item) => sum + item.count, 0) });
  }
  const colors = ['#5855dc', '#169c90', '#5497ed', '#e49b3c', '#9da9c3'];
  let offset = 0;
  const segments = active ? top.map((item, i) => {
    const share = item.count * 100 / active;
    const segment = { item, share, offset, color: colors[i] };
    offset += share;
    return segment;
  }) : [];
  const canExpand = active > 0 && iamCanList('asset');
  const time = updated.toLocaleTimeString(i18nLang(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  el.innerHTML = `
    ${pageHead(t('dash.title'), t('dash.sub'), `
      ${Auth.canIam('procurement','manage')?`<button class="btn btn-outline" id="ws-purchases"><span class="ms">shopping_cart</span>${esc(t('po.title'))}</button>`:''}${Auth.canIam('automation','manage')?`<button class="btn btn-outline" id="ws-ops"><span class="ms">monitoring</span>${esc(t('ops.title'))}</button>`:''}
      <button type="button" id="ws-layout"  class="btn btn-outline" title="${esc(t('ws.layout'))}" aria-label="${esc(t('ws.layout'))}"><span class="ms">dashboard_customize</span></button>
      <button type="button" class="btn btn-outline dash-refresh"  data-refresh title="${esc(t('common.refresh'))}" aria-label="${esc(t('common.refresh'))}">
        <span class="ms" aria-hidden="true">refresh</span>
        <time datetime="${updated.toISOString()}">${esc(t('dash.lastUpdated').replace('{time}', time))}</time>
      </button>
      ${Auth.canIam('report', 'read') || Auth.canIam('report', 'export')
        ? `<button class="btn btn-outline" data-go="#/reports"><span class="ms">assessment</span> ${esc(t('nav.reports'))}</button>`
        : ''}`)}

    <div class="grid-metrics overview-metrics">
          <div class="card metric2 tint-indigo">
            <div class="metric2-head">${iconChip('monitor', 'indigo')}
              <span class="trend-chip up"><span class="ms">check</span> ${esc((t('dash.inStock') || '{n} in stock').replace('{n}', a.inStock))}</span></div>
            <div class="metric2-label">${esc(t('dash.totalAssets'))}</div>
            <div class="metric2-value">${a.total.toLocaleString(i18nLang())}</div>
          </div>
          <div class="card metric2 tint-blue">
            <div class="metric2-head">${iconChip('handshake', 'blue')}
              <span class="trend-chip up"><span class="ms">check</span> ${esc(t('dash.assigned'))}</span></div>
            <div class="metric2-label">${esc(t('dash.activeHandovers'))}</div>
            <div class="metric2-value">${a.assigned.toLocaleString(i18nLang())}</div>
          </div>
          <div class="card metric2 tint-amber">
            <div class="metric2-head">${iconChip('build', 'amber')}
              <span class="trend-chip flat"><span class="ms">remove</span> ${a.inRepair ? esc(t('dash.inService')) : esc(t('dash.noneOpen'))}</span></div>
            <div class="metric2-label">${esc(t('dash.itemsInRepair'))}</div>
            <div class="metric2-value">${a.inRepair.toLocaleString(i18nLang())}</div>
          </div>
          <div class="card metric2 tint-rose">
            <div class="metric2-head">${iconChip('inventory_2', 'rose')}
              <span class="trend-chip ${d.alerts.lowStockCount ? 'down' : 'flat'}">
                <span class="ms">${d.alerts.lowStockCount ? 'priority_high' : 'check'}</span>
                ${d.alerts.lowStockCount ? esc(t('dash.needsAttention')) : esc(t('dash.allHealthy'))}</span></div>
            <div class="metric2-label">${esc(t('dash.lowStockItems'))}</div>
            <div class="metric2-value">${d.alerts.lowStockCount}</div>
          </div>
        </div>

    <div class="dash-grid">
      <div>
        <!-- Asset distribution by location (click for detail popup) -->
        <section class="card dash-dist" id="dist-card">
          <div class="dash-dist-head">
            <div><h3>${esc(t('dash.assetDist'))}</h3>
              <div class="cell-sub">${esc(t('dash.assetDistSub'))}</div></div>
          ${canExpand ? `<button type="button" class="btn btn-outline btn-sm" data-dist>
            ${esc(t('dash.viewAll'))} (${locations.length}) <span aria-hidden="true" class="ms">open_in_full</span>
          </button>` : ''}
          </div>
          ${active ? `<div class="location-summary">
            <div class="location-ring">
              <svg viewBox="0 0 120 120" aria-hidden="true">
                ${segments.map(({ share, offset, color }) => `<circle cx="60" cy="60" r="51"
                  fill="none" stroke="${color}" stroke-width="14" pathLength="100"
                  stroke-dasharray="${share - Math.min(0.65, share / 10)} 100"
                  stroke-dashoffset="${-offset}" transform="rotate(-90 60 60)" />`).join('')}
              </svg>
              <strong>${active.toLocaleString(i18nLang())}</strong>
            </div>
            <div class="location-list">
              ${segments.map(({item, share, color}) => `<div class="dash-loc" style="--series:${color}">
                <span>${esc(item.location === 'Unassigned' ? t('dash.unassigned') : item.location)}</span>
                <span class="cell-sub">${(share / 100).toLocaleString(i18nLang(), { style: 'percent', maximumFractionDigits: 1 })}</span>
                <strong>${item.count.toLocaleString(i18nLang())}</strong>
              </div>`).join('')}
            </div>
          </div>` : `<div class="table-empty">${esc(t('common.noResults'))}</div>`}
        </section>

        ${onboardSched.length ? `
        <div class="card" style="margin-bottom:20px" id="dash-onboard-card">
          <div class="card-head" style="align-items:flex-start">
            <div>
              <h3 style="font-size:16px;text-transform:none;letter-spacing:0;color:var(--on-surface)">${esc(t('dash.schedOnboard'))}</h3>
              <div class="cell-sub" style="margin-top:2px">${onboardDueCount
                ? esc((t('dash.dueForZimmet') || '{n} due · {total}').replace('{n}', onboardDueCount).replace('{total}', scheduledCount))
                : esc((t('dash.upcomingReminder') || '{n} upcoming').replace('{n}', scheduledCount))}</div>
            </div>
            ${onboardDueCount
              ? `<button class="btn btn-primary btn-sm" data-open-onboard-due>${esc(t('dash.openDue'))}</button>`
              : `<span class="pill pill-indigo">${esc(t('dash.scheduled'))}</span>`}
          </div>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>${esc(t('hr.employee'))}</th><th>${esc(t('dash.startDate'))}</th><th>${esc(t('dash.reserved'))}</th><th>${esc(t('common.status'))}</th><th></th></tr></thead>
            <tbody>
              ${onboardSched.map((o) => {
                const sd = String(o.startDate || '').slice(0, 10);
                const due = sd && sd <= todayStr;
                return `<tr>
                  <td><div class="cell-title">${esc(o.employeeName)}</div>
                    <div class="cell-sub">${esc(o.department || o.email || '')}</div></td>
                  <td>${fmtDate(o.startDate)}</td>
                  <td>${esc((t('dash.nItems') || '{n} item(s)').replace('{n}', o.itemCount || 0))}</td>
                  <td>${due
                    ? `<span class="pill pill-rose">${esc(t('dash.due'))}</span>`
                    : `<span class="pill pill-indigo">${esc(t('dash.upcoming'))}</span>`}</td>
                  <td style="text-align:right">
                    <button class="btn btn-outline btn-sm" data-open-onboard="${esc(o.id)}">${esc(t('common.open'))}</button>
                  </td>
                </tr>`;
              }).join('')}
            </tbody>
          </table></div>
        </div>` : ''}


        ${showQueue ? `
        <div class="card" style="margin-bottom:20px" id="dash-hr-card">
          <div class="card-head" style="align-items:flex-start">
            <div>
              <h3 style="font-size:16px;text-transform:none;letter-spacing:0;color:var(--on-surface)">${esc(t('nav.hr'))}</h3>
              <div class="cell-sub" style="margin-top:2px">${esc((t('dash.hrPendingSub') || '{on} onboard · {off} offboard pending').replace('{on}', hrOn).replace('{off}', hrOff))}</div>
            </div>
          </div>
          <div id="hr-queue" aria-live="polite"></div>
        </div>` : ''}

        <!-- Recent handover activity -->
        <div class="card" style="margin-bottom:20px">
          <div class="card-head" style="align-items:flex-start">
            <div>
              <h3 style="font-size:16px;text-transform:none;letter-spacing:0;color:var(--on-surface)">${esc(t('dash.recentHandover'))}</h3>
              <div class="cell-sub" style="margin-top:2px">${esc(t('dash.recentHandoverSub'))}</div>
            </div>
            <button class="btn btn-outline btn-sm" data-go="#/handover">${esc(t('dash.viewAll'))}</button>
          </div>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>${esc(t('dash.colAsset'))}</th><th>${esc(t('hr.employee'))}</th><th>${esc(t('dash.colDate'))}</th><th>${esc(t('common.status'))}</th></tr></thead>
            <tbody>
              ${d.recentHandovers.length === 0 ? `<tr><td colspan="4" class="table-empty">${esc(t('dash.noHandovers'))}</td></tr>` :
                d.recentHandovers.map((h) => `
                <tr>
                  <td><div style="display:flex;align-items:center;gap:12px">
                    <span class="icon-chip" style="background:var(--surface-container);color:var(--on-surface-variant)"><span class="ms">laptop_mac</span></span>
                    <div><div class="cell-title">${esc(h.asset)}</div><div class="cell-sub mono">${esc(h.assetTag)}</div></div>
                  </div></td>
                  <td><div style="display:flex;align-items:center;gap:8px">
                    <span class="avatar" style="width:28px;height:28px;font-size:10px">${esc(initials(h.employee))}</span>
                    ${esc(h.employee)}</div></td>
                  <td>${fmtDate(h.date)}</td>
                  <td>${badge(t('dash.completed'))}</td>
                </tr>`).join('')}
            </tbody>
          </table></div>
        </div>

        <!-- Lifecycle EOL devices -->
        <div class="card">
          <div class="card-head" style="align-items:flex-start">
            <div>
              <h3 style="font-size:16px;text-transform:none;letter-spacing:0;color:var(--on-surface)">${esc(t('dash.eolTitle'))}</h3>
              <div class="cell-sub" style="margin-top:2px">${esc((t('dash.eolSub') || '{overdue} overdue • {soon} approaching').replace('{overdue}', eolOverdue).replace('{soon}', eolSoon))}</div>
            </div>
            <button class="btn btn-outline btn-sm" data-go="#/assets?lifecycle=overdue">${esc(t('dash.review'))}</button>
          </div>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>${esc(t('dash.colAsset'))}</th><th>${esc(t('asset.f.location'))}</th><th>${esc(t('dash.holder'))}</th><th>${esc(t('dash.purchased'))}</th><th>${esc(t('dash.eolDate'))}</th></tr></thead>
            <tbody>
              ${(d.alerts.eolOverdue || []).length === 0 ? `<tr><td colspan="5" class="table-empty">${esc(t('dash.noEol'))}</td></tr>` :
                d.alerts.eolOverdue.map((x) => `
                <tr class="asset-row" data-open-asset="${esc(x.id)}" style="cursor:pointer">
                  <td><button type="button" class="cell-title attn-link" data-open-asset="${esc(x.id)}">${esc(x.brand)} ${esc(x.model)}</button><div class="cell-sub mono">${esc(x.assetTag)}</div></td>
                  <td class="cell-sub">${esc(x.location || '—')}</td>
                  <td>${x.currentEmployee ? esc(x.currentEmployee.fullName) : `<span class="cell-sub">${esc(t('dash.inStockText'))}</span>`}</td>
                  <td>${fmtDate(x.purchaseDate)}</td>
                  <td><span class="pill pill-rose">${fmtDate(x.eolDate)}</span></td>
                </tr>`).join('')}
            </tbody>
          </table></div>
        </div>
      </div>

      <div>
        <!-- Attention Required -->
        <div class="card attn-card${attnItems ? ' has-alerts' : ''}" style="margin-bottom:20px">
          <div class="attn-head">
            <div><h3>${esc(t('dash.attention'))}</h3>
              <div class="cell-sub">${esc((t('dash.needReview') || '{n} item(s) need your review.').replace('{n}', attnItems))}</div></div>
            <span class="attn-count">${attnItems}</span>
          </div>
          ${attnItems === 0 ? `<div class="table-empty">${esc(t('dash.allClear'))}</div>` : ''}
          ${(hrOn || hrOff) ? `
          <div class="attn-item indigo">
            ${iconChip('group_add', 'indigo')}
            <div style="flex:1"><strong>${esc(t('dash.hrPendingTitle'))}</strong>
              <span class="cell-sub">${esc((t('dash.hrPendingDesc') || '{on} onboard · {off} offboard awaiting IT.').replace('{on}', hrOn).replace('{off}', hrOff))}</span>
              ${showQueue ? `<div style="text-align:right"><button class="attn-link" data-scroll-to="dash-hr-card">${esc(t('dash.review'))} <span class="ms ms-sm">arrow_forward</span></button></div>` : ''}
            </div>
          </div>` : ''}
          ${onboardDueCount ? `
          <div class="attn-item indigo">
            ${iconChip('event_available', 'indigo')}
            <div style="flex:1"><strong>${esc(t('dash.onboardingDue'))}</strong>
              <span class="cell-sub">${esc((t('dash.onboardingDueDesc') || '{n} new hire(s) need zimmet today.').replace('{n}', onboardDueCount))}</span>
              <div style="text-align:right"><button class="attn-link" data-open-onboard-due>${esc(t('common.open'))} <span class="ms ms-sm">arrow_forward</span></button></div>
            </div>
          </div>` : ''}
          ${d.alerts.expiredLicenseCount ? `
          <div class="attn-item rose">
            ${iconChip('vpn_key_off', 'rose')}
            <div style="flex:1"><strong>${esc(t('dash.expiredLic'))}</strong>
              <span class="cell-sub">${esc((t('dash.expiredLicDesc') || '{n} license(s) past expiration.').replace('{n}', d.alerts.expiredLicenseCount))}</span>
              <div style="text-align:right"><button class="attn-link" data-go="#/licenses">${esc(t('dash.review'))} <span class="ms ms-sm">arrow_forward</span></button></div>
            </div>
          </div>` : ''}
          ${d.alerts.expiringLicenseCount ? `
          <div class="attn-item amber">
            ${iconChip('vpn_key', 'amber')}
            <div style="flex:1"><strong>${esc(t('dash.licExpirations'))}</strong>
              <span class="cell-sub">${esc((t('dash.licExpirationsDesc') || '{n} license(s) expiring in 30 days.').replace('{n}', d.alerts.expiringLicenseCount))}</span>
              <div style="text-align:right"><button class="attn-link" data-go="#/licenses">${esc(t('dash.review'))} <span class="ms ms-sm">arrow_forward</span></button></div>
            </div>
          </div>` : ''}
          ${lowest ? `
          <div class="attn-item rose">
            ${iconChip('inventory_2', 'rose')}
            <div style="flex:1"><strong>${esc(t('dash.lowStockItems'))}</strong>
              <span class="cell-sub">${esc((t('dash.lowHwStockDesc') || '{name} stock is critically low ({n} remaining).').replace('{name}', lowest.itemName).replace('{n}', lowest.totalStock))}</span>
              <div style="text-align:right"><button class="attn-link" data-go="#/consumables">${esc(t('dash.reorder'))} <span class="ms ms-sm">arrow_forward</span></button></div>
            </div>
          </div>` : ''}
          ${eolOverdue ? `
          <div class="attn-item rose">
            ${iconChip('history_toggle_off', 'rose')}
            <div style="flex:1"><strong>${esc(t('dash.eolShort'))}</strong>
              <span class="cell-sub">${esc((t('dash.eolShortDesc') || '{n} device(s) past their lifecycle — replacement due.').replace('{n}', eolOverdue))}</span>
              <div style="text-align:right"><button class="attn-link" data-go="#/assets?lifecycle=overdue">${esc(t('dash.review'))} <span class="ms ms-sm">arrow_forward</span></button></div>
            </div>
          </div>` : ''}
        </div>

        <!-- Expiring / expired licenses -->
        <div class="card">
          <div class="card-head"><h3>${esc(t('dash.licExpiry'))}</h3></div>
          ${!(d.alerts.expiredLicenses || []).length && !d.alerts.expiringLicenses.length
            ? `<div class="table-empty">${esc(t('dash.noExpLic'))}</div>`
            : ''}
          ${(d.alerts.expiredLicenses || []).slice(0, 4).map((l) => `
            <div class="exp-item">
              ${iconChip('vpn_key_off', 'rose')}
              <div>
                <strong>${esc(l.softwareName)}</strong>
                <span class="cell-sub">${esc((t('dash.nSeats') || '{n} Seats').replace('{n}', l.totalSeats))}${l.vendor ? ' • ' + esc(l.vendor) : ''}</span>
                <div class="exp-days urgent">${esc((t('dash.expiredAgo') || 'Expired {n} day(s) ago').replace('{n}', Math.abs(l.daysLeft)))}</div>
              </div>
            </div>`).join('')}
          ${d.alerts.expiringLicenses.slice(0, 4).map((l) => `
            <div class="exp-item">
              ${iconChip('vpn_key', l.daysLeft <= 14 ? 'amber' : 'indigo')}
              <div>
                <strong>${esc(l.softwareName)}</strong>
                <span class="cell-sub">${esc((t('dash.nSeats') || '{n} Seats').replace('{n}', l.totalSeats))}${l.vendor ? ' • ' + esc(l.vendor) : ''}</span>
                <div class="exp-days ${l.daysLeft <= 7 ? 'urgent' : ''}">${esc((t('dash.expInDays') || 'Exp. in {n} Days').replace('{n}', l.daysLeft))}</div>
              </div>
            </div>`).join('')}
        </div>
      </div>
    </div>`;

  // Keep destinations on the cards when their owner reorders them.
  const routes = ['#/assets', '#/assets?status=Assigned', '#/assets?status=In%20Repair', '#/consumables'];
  el.querySelectorAll('.overview-metrics .metric2').forEach((card, index) => {
    const route = routes[index];
    if (!document.querySelector(`#nav a[data-route="${route.split('?')[0]}"]`)) return;
    const link = document.createElement('a');
    link.className = 'metric-open';
    link.href = route;
    link.setAttribute('aria-label', card.querySelector('.metric2-label').textContent);
    link.innerHTML = '<span class="ms" aria-hidden="true">arrow_outward</span>';
    card.append(link);
  });
  const allowed=new Map(permittedNavEntries());
  const shortcuts={Owner:['security','automation','storage','reports','approvals'],Admin:['security','tickets','stockcount','storage','approvals'],Helpdesk:['tickets','handover','stockcount','approvals'],HR:['hr','approvals']};
  const links=[...new Set(['security',...(shortcuts[Auth.profile.role]||['reports','approvals'])])].map(k=>'#/'+k).filter(h=>allowed.has(h));
  el.querySelector('.grid-metrics').insertAdjacentHTML('beforebegin',`<nav class="quick18">${links.map(h=>`<a href="${h}"><span class="ms">${esc(allowed.get(h).icon)}</span>${esc(navLabel(allowed.get(h)))}</a>`).join('')}<button type="button" data-account-security><span class="ms" aria-hidden="true">shield</span>${esc(t('account.security'))}</button></nav>`);
  el.querySelector('[data-account-security]').addEventListener('click', showAccountSecurity);
  Workspace.dashboard(el);
  const ops = el.querySelector('#ws-ops');
  el.querySelector('#ws-purchases')?.addEventListener('click',()=>Workspace.purchases());
  if (ops) {
    ops.onclick = () => Workspace.operations();
    if (new URLSearchParams(location.hash.split('?')[1]).get('operations')==='1') ops.click();
  }
  const queue = el.querySelector('#hr-queue');
  if (queue) renderHrQueue(queue, hrOn + hrOff);

  bindView(el, (e) => {
    const row = e.target.closest('tr[data-open-asset]');
    if (row) { showAssetDetail(row.dataset.openAsset); return; }
    if (e.target.closest('[data-refresh]')) { navigate(); return; }
    const expand = e.target.closest('[data-dist]');
    if (expand) {
      expand.disabled = true;
      showLocationBreakdown(expand).catch((err) => toast(err.message, 'error'))
        .finally(() => { expand.disabled = false; });
      return;
    }
    if (e.target.closest('[data-open-onboard-due]')) {
      if (typeof openOnboardingDueModal === 'function') {
        openOnboardingDueModal({ force: true, onDone: () => Views.dashboard(el) }).catch((err) => toast(err.message, 'error'));
      }
      return;
    }
    const ob = e.target.closest('[data-open-onboard]');
    if (ob && typeof openOnboardingDueModal === 'function') {
      openOnboardingDueModal({ force: true, focusId: ob.dataset.openOnboard, onDone: () => Views.dashboard(el) }).catch((err) => toast(err.message, 'error'));
      return;
    }
    const page = e.target.closest('[data-hr-offset]');
    if (page && queue) {
      renderHrQueue(queue, hrOn + hrOff, Number(page.dataset.hrOffset), true);
      return;
    }
    const hrRow = e.target.closest('[data-hr-detail]');
    if (hrRow) {
      openHrRequestModal(hrRow.dataset.hrDetail, el).catch((err) => toast(err.message, 'error'));
      return;
    }
    const scrollTo = e.target.closest('[data-scroll-to]');
    if (scrollTo) {
      const target = document.getElementById(scrollTo.dataset.scrollTo);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const b = e.target.closest('[data-go]');
    if (b) location.hash = b.dataset.go;
  });
  if (params.hrRequest && generation===el.dataset.navGen && Auth.canIamOp('hr_request','read')) {
    openHrRequestModal(params.hrRequest,el).catch(err=>toast(err.message,'error'));
  }
};

// The ninth row indicates that another page exists even if the count changed.
async function renderHrQueue(host, total, offset = 0, moveFocus = false) {
  const size = 8;
  host.setAttribute('aria-busy', 'true');
  host.innerHTML = `<div class="table-empty">${esc(t('common.loading'))}</div>`;
  try {
    const rows = await api(`/hr/requests?status=pending&sort=eventDate&limit=${size + 1}&offset=${offset}`);
    if (!host.isConnected) return;
    if (!rows.length && offset) return await renderHrQueue(host, total, 0, moveFocus);
    const shown = rows.slice(0, size);
    const end = offset + shown.length;
    const count = rows.length > size ? Math.max(total, end + 1) : end;
    host.innerHTML = shown.length ? `
      <div class="table-wrap"><table class="data">
        <thead><tr><th>${esc(t('dash.colType'))}</th><th>${esc(t('hr.employee'))}</th><th>${esc(t('dash.colDate'))}</th><th>${esc(t('dash.colItems'))}</th><th></th></tr></thead>
        <tbody>${shown.map((r) => `
          <tr class="row-click" data-hr-detail="${esc(r.id)}" style="cursor:pointer">
            <td><span class="pill ${r.type === 'offboard' ? 'pill-rose' : 'pill-indigo'}">${esc(t(r.type === 'offboard' ? 'hr.typeOffboard' : 'hr.typeOnboard'))}</span></td>
            <td><div class="cell-title">${esc(r.fullName || '')}</div>
              <div class="cell-sub">${esc(r.email || '')}</div>${hrReviewSummary(r)}</td>
            <td>${r.closeAt ? esc(new Date(r.closeAt).toLocaleString()) : esc(String(r.eventDate || '').slice(0, 10))}</td>
            <td class="cell-sub">${esc((r.items || []).map((i) => i.category + '×' + i.qty).join(', ') || '—')}</td>
            <td style="text-align:right">
              <button class="btn btn-outline btn-sm" data-hr-detail="${esc(r.id)}">${esc(t('hr.review'))}</button>
            </td>
          </tr>`).join('')}</tbody>
      </table></div>
      ${count > size ? `<div class="hr-pager">
        <span class="cell-sub">${shown.length === 1 ? end : (offset + 1) + '–' + end} / ${count}</span>
        <button class="btn btn-outline btn-sm" data-hr-offset="${offset - size}" ${offset ? '' : 'disabled'}>${esc(t('common.prev'))}</button>
        <button class="btn btn-outline btn-sm" data-hr-offset="${end}" ${rows.length > size ? '' : 'disabled'}>${esc(t('common.next'))}</button>
      </div>` : ''}` : `<div class="table-empty">${esc(t('common.noResults'))}</div>`;
  } catch {
    host.innerHTML = `<div class="table-empty">${esc(t('dash.hrLoadFail'))}
      <button class="btn btn-outline btn-sm" data-hr-offset="${offset}">${esc(t('error.retry'))}</button></div>`;
  } finally {
    host.removeAttribute('aria-busy');
    if (moveFocus && host.isConnected) host.querySelector('button:not(:disabled)')?.focus();
  }
}

/**
 * HR request review dialog — the approval surface for IT.
 *
 * HR files a ticket on its own page; IT never opens that page. Everything
 * needed to decide is shown here (who, when, what kit, who asked), and the
 * decision is taken from this dialog: Approve provisions the employee +
 * scheduled onboarding, Reject withdraws the ticket with a reason.
 */
function hrReviewSummary(r) {
  const labels = {approved:'hr.statusAcknowledged', pending:'hr.statusPending', cancelled:'hr.statusCancelled', rejected:'ch.status.rejected'};
  return (r.reviewers || []).map(a => `<div class="hr-verdict"><span class="ms" aria-hidden="true">${a.status==='approved'?'check_circle':a.status==='pending'?'schedule':'cancel'}</span>${esc(a.name)} · ${esc(t(labels[a.status]))}</div>`).join('')
    + (r.orgPlan?.rows?.length && (r.transferAt || r.transferredAt) ? `<div class="hr-verdict"><span class="ms">account_tree</span>${esc(t('nav.org'))} · ${esc(new Date(r.transferredAt || r.transferAt).toLocaleString())} ${r.transferredAt?'✓':''}</div>` : '')
    + (r.actingReviewAt ? `<div class="cell-sub">${esc(window.i18nLang?.()==='tr'?'Vekâlet kontrolü':'Acting review')} · ${esc(new Date(r.actingReviewAt).toLocaleString())}</div>` : '')
    + (r.exitError ? `<div class="form-error">${esc(r.exitError)}</div>` : r.preparedBy && !r.fulfilledAt ? `<div class="cell-sub">${esc(t('dash.scheduled'))}</div>` : '');
}

async function openHrRequestModal(requestId, el) {
  const generation=el.dataset.navGen;
  const r = await api('/hr/requests/' + encodeURIComponent(requestId));
  if(generation!==el.dataset.navGen)return;
  const canAct = typeof Auth.canIamOp === 'function' && Auth.canIamOp('hr_request', 'update');
  const isOffboard = r.type === 'offboard';
  const row = (label, value) => value ? `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : '';
  const itemsHtml = r.items?.length ? `<section><h4>${esc(t('hr.equipment'))}</h4>
    <div class="hr-kit">${r.items.map(item=>`<span>${esc(item.category)} <b>× ${Number(item.qty)||1}</b></span>`).join('')}</div></section>` : '';

  // HR can file an onboard ticket without an email; IT supplies it here before
  // approving so the employee record can be created.
  const canRefer = canAct && isOffboard && r.status === 'pending'
    && ['Owner','Admin','Helpdesk'].includes(Auth.profile?.role)
    && r.createdBy !== (Auth.profile?.uid || Auth.profile?.id)
    && (!r.email || r.email.toLowerCase() !== Auth.profile?.email?.toLowerCase());
  const waiting = (r.reviewers || []).filter(a => a.status === 'pending');
  const mine = waiting.find(a => a.reviewerId === (Auth.profile?.uid || Auth.profile?.id));
  const needsEmail = !waiting.length && !isOffboard && !r.email && canAct && r.status === 'pending';
  const emailInputHtml = needsEmail
    ? `<div class="form-field" style="margin-top:14px" id="hr-email-field">
         <label for="hr-ack-email">${esc(t('hr.workEmail'))} *</label>
         <input id="hr-ack-email" type="email" autocomplete="email" placeholder="ad.soyad@sirket.com">
         <span class="cell-sub" style="display:block;margin-top:4px">${esc(t('hr.itEmailHint'))}</span>
         <div id="hr-ack-email-err" class="form-error hidden" style="margin-top:6px"></div>
       </div>`
    : '';

  openModal({
    wide: true,
    title: t(isOffboard ? 'hr.reviewOffboard' : 'hr.reviewOnboard'),
    body: `<div class="hr-review">
      <header><span class="icon-chip ${isOffboard?'hr-chip-rose':'hr-chip-indigo'}"><span class="ms">${isOffboard?'person_remove':'person_add'}</span></span>
      <div><strong>${esc(r.fullName || '')}</strong><div class="cell-sub">${esc([r.title,r.department].filter(Boolean).join(' · '))}</div></div>
      <span class="pill ${r.status==='pending'?'pill-amber':'pill-slate'}">${esc(t(r.status==='pending'?'hr.statusPending':r.status==='cancelled'?'hr.statusCancelled':'hr.statusAcknowledged'))}</span></header>
      <dl>
        ${row(t(isOffboard?'hr.endDate':'hr.startDate'),String(r.eventDate||'').slice(0,10))}
        ${row(t('hr.requestedBy'),r.createdByName)}
        ${row(t('co.field'),r.companyName)}
        ${row(t('hr.manager'),r.managerName)}
        ${row(t('hr.workEmail'),r.email)}
      </dl>
      ${r.closeAt ? `<section><h4>${esc(t('hr.cutoff'))}</h4>${esc(new Date(r.closeAt).toLocaleString())}</section>` : ''}
      ${r.reviewers?.length ? `<section><h4>${esc(t('nav.approvals'))}</h4>${hrReviewSummary(r)}
        ${mine ? `<button class="btn btn-primary btn-sm" id="hr-sign">${esc(t('hr.reviewer'))} · ${esc(t('hr.approve'))}</button>` : ''}</section>` : ''}
      ${canRefer ? `<section class="hr-refer">
        <h4>${esc(t('hr.reviewer'))} · ${esc(t('common.optional'))}</h4>
        ${r.suggestedReviewer ? `<button type="button" id="hr-manager" class="btn btn-sm btn-outline" style="margin-bottom:10px;white-space:normal"><span class="ms">account_tree</span>${esc(t('hr.manager'))} · ${esc(r.suggestedReviewer.fullName)}</button>` : ''}
        <div class="hr-refer-controls">
          <div id="hr-review-picker"></div>
          <button type="button" class="btn btn-outline" id="hr-refer" disabled><span class="ms">send</span>${esc(t('tk.sendToApproval'))}</button>
        </div>
      </section>` : ''}
      ${isOffboard && r.orgProposal?.rows?.length ? '<div id="hr-org-proposal"></div>' : ''}
      ${itemsHtml}
      ${r.notes?`<section><h4>${esc(t('hr.notes'))}</h4><p>${esc(r.notes)}</p></section>`:''}
      ${emailInputHtml}
      ${canAct && r.status==='pending'?`<div class="hr-note"><span class="ms">info</span>${esc(t(isOffboard?'hr.offboardInfo':'hr.onboardHint'))}</div>`:''}
    </div>`,
    foot: `
      <button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
      ${canAct && r.status === 'pending' ? `
        <button class="btn btn-outline" id="hr-reject">${esc(t('hr.reject'))}</button>
        <button class="btn btn-primary" id="hr-approve" ${waiting.length ? 'disabled' : ''}>${esc(t('hr.approve'))}</button>` : ''}`,
    onMount(overlay) {
      const proposal=overlay.querySelector('#hr-org-proposal');
      if(proposal) mountOrgHandover(proposal,r.orgProposal,r.orgProposal,'review');
      const refer = overlay.querySelector('#hr-refer');
      if (refer) {
        const selectionChanged = person => {
          refer.disabled = !person;
          const approveButton=overlay.querySelector('#hr-approve');
          if (approveButton) approveButton.disabled = !!person || waiting.length>0;
        };
        const choose = selected => mountEmployeeSearchField(overlay.querySelector('#hr-review-picker'), {
          selected,
          name:'approverEmployeeId', searchUrl:'/hr/approvers/search', excludeIds:[r.employeeId],
          placeholder:t('hr.searchEmp'), onChange: selectionChanged,
        });
        let picker=choose(null);
        const managerButton=overlay.querySelector('#hr-manager');
        if (managerButton) managerButton.onclick=()=>{
          picker=choose(r.suggestedReviewer);
          selectionChanged(r.suggestedReviewer);
        };
        refer.onclick = async () => {
          const approverEmployeeId = picker.getId();
          if (!approverEmployeeId) return;
          refer.disabled = true;
          try {
            await api('/hr/requests/' + encodeURIComponent(requestId) + '/approvers', {
              method:'POST', body:{approverEmployeeId},
            });
            if (!overlay.isConnected) return;
            closeModal();
            await Views.dashboard(el);
            await openHrRequestModal(requestId,el);
          } catch (err) { refer.disabled = !picker.getId(); toast(err.message,'error'); }
        };
      }
      const sign = overlay.querySelector('#hr-sign');
      if (sign) sign.onclick = async () => {
        sign.disabled = true;
        try {
          await api('/approvals/' + encodeURIComponent(mine.id) + '/decide', {method:'POST', body:{decision:'approved'}});
          closeModal();
          Views.dashboard(el);
        } catch (err) { sign.disabled = false; toast(err.message, 'error'); }
      };
      const approve = overlay.querySelector('#hr-approve');
      const reject = overlay.querySelector('#hr-reject');
      if (approve) {
        approve.addEventListener('click', async () => {
          const body = {};
          if (needsEmail) {
            const emailEl = overlay.querySelector('#hr-ack-email');
            const errEl = overlay.querySelector('#hr-ack-email-err');
            const val = String((emailEl && emailEl.value) || '').trim();
            const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
            if (!ok) {
              if (errEl) { errEl.textContent = t('hr.itEmailRequired'); errEl.classList.remove('hidden'); }
              if (emailEl) emailEl.focus();
              return;
            }
            body.email = val;
          }
          approve.disabled = true;
          if (reject) reject.disabled = true;
          try {
            const res = await api('/hr/requests/' + encodeURIComponent(r.id) + '/acknowledge', { method: 'POST', body });
            if (!overlay.isConnected || generation !== el.dataset.navGen) return;
            closeModal();
            toast(res && res.onboardingId
              ? (t('hr.ackOnboardOk'))
              : (t('hr.ackOk')), 'success');
            // An approved offboard ticket is only half the job — hand IT straight
            // to that employee's offboarding checklist instead of making them
            // hunt for the person in the directory.
            if (res && res.type === 'offboard' && res.employeeId) {
              location.hash = '#/employees?offboard=' + encodeURIComponent(res.employeeId);
              return;
            }
            Views.dashboard(el);
          } catch (err) {
            approve.disabled = false;
            if (reject) reject.disabled = false;
            toast(err.message, 'error');
          }
        });
      }
      if (reject) {
        reject.addEventListener('click', () => {
          promptModal({
            title: t('hr.reject'),
            label: t('hr.cancelReason'),
            multiline: true,
            okText: t('hr.reject'),
            okDanger: true,
          }, async (reason) => {
            await api('/hr/requests/' + encodeURIComponent(r.id) + '/cancel', {
              method: 'POST',
              body: { reason: reason },
            });
            closeModal(true);
            toast(t('hr.cancelOk'), 'success');
            Views.dashboard(el);
          });
        });
      }
    },
  });
}

/* Detailed asset-distribution popup: per-location totals, status split,
   category mix and value share, with click-through to filtered inventory. */
async function showLocationBreakdown(trigger) {
  const items = (await fetchInventoryPages('/assets')).filter((x) => !['Scrap', 'Sold'].includes(x.status));
  if (!trigger.isConnected) return;
  if (!items.length) return toast(t('common.noResults'));
  const locs = new Map();
  for (const x of items) {
    const key = x.location || 'Unassigned';
    if (!locs.has(key)) locs.set(key, { total: 0, statuses: {}, categories: {} });
    const L = locs.get(key);
    L.total++;
    L.statuses[x.status] = (L.statuses[x.status] || 0) + 1;
    L.categories[x.category] = (L.categories[x.category] || 0) + 1;
  }
  const rows = [...locs.entries()].sort((a, b) => b[1].total - a[1].total);
  const grand = items.length;
  const SC = { 'Assigned': '#3525cd', 'In Stock': '#c3c0ff', 'In Repair': '#f59e0b', 'Reserved': '#0d9488' };

  openModal({
    title: (t('dash.distByLoc') || 'Asset Distribution by Location ({n} assets)').replace('{n}', items.length),
    wide: true,
    body: rows.map(([name, L]) => {
      const topCats = Object.entries(L.categories).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([c, n]) => `${c} ${n}`).join(' • ');
      return `
      <div style="border:1px solid var(--outline-variant);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;overflow-wrap:anywhere;margin-bottom:8px">
          <span class="ms" style="color:var(--on-surface-variant)">location_on</span>
          <strong style="font-size:14.5px">${name === 'Unassigned' ? esc(t('dash.unassigned')) : esc(name)}</strong>
          <span class="cell-sub">${esc((t('dash.pctOfFleet') || '{n}% of fleet').replace('{n}', Math.round((L.total / grand) * 100)))}</span>
          <span style="margin-left:auto;display:flex;align-items:center;gap:8px">
            <span class="badge-count">${L.total}</span>
            ${name !== 'Unassigned' && (AppConfig.locations || []).includes(name)
              ? `<button class="btn btn-outline btn-sm" data-loc-view="${esc(name)}">${esc(t('dash.viewAssets'))}</button>` : ''}
          </span>
        </div>
        <div style="display:flex;height:10px;border-radius:999px;overflow:hidden;background:var(--surface-container);margin-bottom:8px">
          ${Object.entries(SC).map(([st, color]) =>
            L.statuses[st] ? `<span style="width:${(L.statuses[st] / L.total) * 100}%;background:${color}" title="${st}: ${L.statuses[st]}"></span>` : '').join('')}
        </div>
        <div style="display:flex;gap:14px;flex-wrap:wrap" class="cell-sub">
          ${Object.entries(SC).map(([st, color]) =>
            L.statuses[st] ? `<span style="display:flex;align-items:center;gap:5px">
              <span style="width:8px;height:8px;border-radius:50%;background:${color}"></span>${esc(statusLabel(st))}: <strong>${L.statuses[st]}</strong></span>` : '').join('')}
          <span style="margin-left:auto">${esc(topCats)}</span>
        </div>
      </div>`;
    }).join(''),
    foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
    onMount(overlay) {
      overlay.querySelectorAll('[data-loc-view]').forEach((b) => b.addEventListener('click', () => {
        closeModal();
        const filters = new URLSearchParams({ location: b.dataset.locView, status: Object.keys(SC).join(',') });
        location.hash = '#/assets?' + filters;
      }));
    },
  });
}

/* ================================ ASSETS ================================= */
