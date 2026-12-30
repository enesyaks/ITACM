/**
 * HR requests — onboard checklist + offboard ticket + request list.
 *
 * HR-only screen (see ROUTES['#/hr'].hrOnly). Approving happens on the IT
 * dashboard, so the only action offered here is withdrawing a ticket you filed.
 * XSS: innerHTML only gets static markup + esc()-encoded values.
 */
'use strict';

Views.hr = async function (el) {
  const selectedTab = el.querySelector('.hr-tabs [aria-selected="true"]')?.id || "hr-tab-on";
  const generation=el.dataset.navGen;
  const today = (() => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  })();

  const [categories, requests, stats, reviews] = await Promise.all([
    api('/hr/categories'),
    api('/hr/requests?limit=101'),
    api('/dashboard/hr-stats'),
    api('/me/approvals/pending'),
    // The entity picker below. Harmless on a single-company install — the list
    // comes back with one row and no picker is drawn.
    Companies.load().catch(() => {}),
  ]);
  if(generation!==el.dataset.navGen)return;
  const cats = Array.isArray(categories) ? categories : [];
  const list = Array.isArray(requests) ? requests.slice(0,100) : [];
  // Permission-driven, not role-driven: a custom IAM group must be able to
  // grant these surfaces without being named 'HR'.
  const canCreate = Auth.canIam('hr_request', 'create');
  const myUid = (Auth.profile && (Auth.profile.uid || Auth.profile.id)) || null;

  // The counters are already scoped to this user's own tickets server-side, so
  // "pending onboard + pending offboard" would just restate "my pending".
  // Show what is still open vs. what IT has already picked up instead.
  const approvedCount = list.filter((r) => r.status === 'acknowledged').length;

  const typeLabel = (v) => t(v === 'offboard' ? 'hr.typeOffboard' : 'hr.typeOnboard');
  const statusLabel = (s) => t(s === 'acknowledged' ? 'hr.statusAcknowledged'
    : s === 'cancelled' ? 'hr.statusCancelled' : 'hr.statusPending');
  const statusPill = (s) => (s === 'pending' ? 'pill-amber' : s === 'cancelled' ? 'pill-slate' : 'pill-indigo');

  // Category names come from the server as free text; known ones get a
  // matching glyph, anything else falls back to a generic device icon.
  const CAT_ICONS = {
    laptop: 'laptop_mac', notebook: 'laptop_mac', desktop: 'desktop_windows', pc: 'desktop_windows',
    monitor: 'monitor', screen: 'monitor', phone: 'smartphone', mobile: 'smartphone',
    headset: 'headset_mic', dock: 'dock', keyboard: 'keyboard', mouse: 'mouse',
    tablet: 'tablet_mac', printer: 'print', sim: 'sim_card', webcam: 'videocam', camera: 'videocam',
  };
  const catIcon = (c) => CAT_ICONS[String(c || '').trim().toLowerCase()] || 'devices_other';

  // Each tile is a div, not one big <label>: clicking the − / + buttons must
  // not toggle the checkbox. The global `input { width: 100% }` rule is undone
  // in CSS (.hr-tile input).
  const checklist = cats.map((c) =>
    '<div class="hr-tile" data-tile="' + esc(c) + '">'
    + '<label class="hr-tile-main">'
    + '<input type="checkbox" data-cat="' + esc(c) + '">'
    + '<span class="hr-tile-ic"><span class="ms">' + catIcon(c) + '</span></span>'
    + '<span class="hr-tile-name">' + esc(c) + '</span>'
    + '</label>'
    + '<div class="hr-qty" aria-label="' + esc(t('hr.qty')) + '">'
    + '<button type="button" data-step="-1" aria-label="' + esc(t('hr.qtyDec')) + '" disabled><span class="ms">remove</span></button>'
    + '<input type="number" min="1" max="99" value="1" data-qty="' + esc(c) + '" aria-label="' + esc(t('hr.qty') + ' — ' + c) + '" disabled>'
    + '<button type="button" data-step="1" aria-label="' + esc(t('hr.qtyInc')) + '" disabled><span class="ms">add</span></button>'
    + '</div></div>'
  ).join('');

  const metric = (tint, tone, icon, label, value) => '<div class="card metric2 tint-' + tint + '">'
    + '<div class="metric2-head" style="margin-bottom:0"><div>'
    + '<div class="metric2-label">' + esc(label) + '</div>'
    + '<div class="metric2-value">' + Number(value || 0) + '</div></div>'
    + '<span class="icon-chip hr-chip-' + tone + '"><span class="ms">' + icon + '</span></span></div></div>';

  el.innerHTML = pageHead(t('nav.hr'), t('hr.sub'), '')
    + '<div class="grid-metrics" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:20px">'
    + metric('indigo', 'indigo', 'person_add', t('hr.pendingOnboard'), stats.hrOnboardPending)
    + metric('rose', 'rose', 'person_remove', t('hr.pendingOffboard'), stats.hrOffboardPending)
    + metric('blue', 'green', 'task_alt', t('hr.approved'), approvedCount)
    + '</div>';

  if (canCreate) {
    el.innerHTML += `<div class="hr-forms card">
      <div class="hr-tabs" role="tablist" aria-label="${esc(t('nav.hr'))}">
        ${['on','off'].map(id=>`<button type="button" role="tab" id="hr-tab-${id}" aria-controls="hr-panel-${id}">
          <span class="ms" aria-hidden="true">${id==='on'?'person_add':'person_remove'}</span>
          ${esc(t(id==='on'?'hr.onboardTitle':'hr.offboardTitle'))}</button>`).join('')}
      </div>
      <div id="hr-panel-on" role="tabpanel" aria-labelledby="hr-tab-on" class="hr-card">`
      + '<div class="hr-card-body">'
      + '<div id="hr-on-err" class="form-error hidden" style="margin:0 0 14px"></div>'
      + '<section><div class="hr-sec"><span class="ms">badge</span>' + esc(t('hr.secPerson')) + '</div>'
      + '<div class="grid grid-2 hr-fields">'
      + '<div class="form-field" style="grid-column:1/-1"><label for="hr-on-name">' + esc(t('hr.fullName')) + ' <span class="hr-req">*</span></label><input id="hr-on-name" required maxlength="200" autocomplete="name"></div>'
      + '<div class="form-field"><label for="hr-on-private">' + esc(t('hr.personalEmail')) + ' <span class="hr-req">*</span></label>'
      + '<input id="hr-on-private" type="email" placeholder="name@example.com" maxlength="200" required autocomplete="off" aria-describedby="hr-private-hint">'
      + '<span class="hr-hint" id="hr-private-hint">' + esc(t('hr.personalHint')) + '</span></div>'
      + '<div class="form-field"><label for="hr-on-email">' + esc(t('hr.workEmail')) + '</label><input id="hr-on-email" type="email" maxlength="200" autocomplete="off" aria-describedby="hr-on-email-hint">'
      + '<span class="hr-hint" id="hr-on-email-hint">' + esc(t('hr.emailOptionalHint')) + '</span></div>'
      + '<div class="form-field"><label for="hr-on-dept">' + esc(t('hr.department')) + '</label><select id="hr-on-dept"><option value="">' + esc(t('dept.none')) + '</option>'
      + (AppConfig.departments || []).map((d) => '<option value="' + esc(d) + '">' + esc(d) + '</option>').join('')
      + '</select>' + (AppConfig.departments?.length ? '' : '<div class="cell-sub">' + esc(t('dept.empty')) + '</div>') + '</div>'
      + '<div class="form-field"><label for="hr-on-title">' + esc(t('hr.title')) + '</label><input id="hr-on-title"></div>'
      + '<div class="form-field"><label for="hr-on-date">' + esc(t('hr.startDate')) + ' <span class="hr-req">*</span></label><input id="hr-on-date" type="date" required value="' + esc(today) + '"></div>'
      // Only when there is a choice to make. One entity needs no question asked,
      // and the request falls back to it on the server either way.
      + (Companies.isMulti()
        ? '<div class="form-field"><label for="hr-on-company">' + esc(t('co.field')) + '</label>'
          + '<select id="hr-on-company">'
          + Companies.active().map((c) => '<option value="' + esc(c.id) + '"'
            + (c.id === Companies.defaultId() ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('')
          + '</select></div>'
        : '')
      // Full width: the picker opens a result list, and half a row cramps it.
      // The new hire has no employee record yet, so the manager is parked on
      // the ticket and written to that record when IT approves.
      + '<div class="form-field" style="grid-column:1/-1"><label>' + esc(t('hr.manager')) + '</label>'
      + '<div data-emp-search="managerEmployeeId"></div>'
      + '<span class="hr-hint">' + esc(t('hr.managerHint')) + '</span></div>'
      + '</div>'
      + '<div class="hr-sec"><span class="ms">notes</span>' + esc(t('hr.notes')) + '</div>'
      + '<div class="form-field"><textarea id="hr-on-notes" rows="3" aria-label="' + esc(t('hr.notes')) + '" placeholder="' + esc(t('hr.notesPh')) + '"></textarea></div>'
      + '</section><section><div class="hr-sec hr-sec-split"><span><span class="ms">devices</span>' + esc(t('hr.equipment')) + '</span>'
      + '<span class="badge-count zero" id="hr-on-count" title="' + esc(t('hr.selectedItems')) + '">0</span></div>'
      + '<p class="hr-hint" style="margin:-4px 0 10px">' + esc(t('hr.equipmentHint')) + '</p>'
      + (cats.length
        ? '<div id="hr-on-cats" class="hr-equip">' + checklist + '</div>'
        : '<div class="hr-empty-cats">' + esc(t('hr.noCats')) + '</div>')
      + '</section></div>'
      + '<div class="hr-card-foot"><button class="btn btn-primary" id="hr-on-submit"><span class="ms">send</span>' + esc(t('hr.submitOnboard')) + '</button></div>'
      + '</div>'
      + '<div id="hr-panel-off" role="tabpanel" aria-labelledby="hr-tab-off" class="hr-card" hidden>'
      + '<div class="hr-card-body">'
      + '<div id="hr-off-err" class="form-error hidden" style="margin:0 0 14px"></div>'
      + '<section><div class="form-field"><label>' + esc(t('hr.employee')) + ' <span class="hr-req">*</span></label>'
      + '<div data-emp-search="offEmployeeId"></div></div>'
      + '<div class="form-field"><label for="hr-off-date">' + esc(t('hr.endDate')) + ' <span class="hr-req">*</span></label><input id="hr-off-date" type="date" value="' + esc(today) + '"></div>'
      + `<div class="form-field"><label for="hr-off-time">${esc(t('hr.cutoff'))} · ${esc(t('common.optional'))}</label><input id="hr-off-time" type="time"><small class="cell-sub">${esc(t('hr.timing'))}</small></div>`
      + '</section><section><div class="form-field"><label for="hr-off-notes">' + esc(t('hr.notes')) + '</label><textarea id="hr-off-notes" rows="3" placeholder="' + esc(t('hr.offNotesPh')) + '"></textarea></div>'
      + '<div class="hr-note"><span class="ms">info</span><span>' + esc(t('hr.offboardInfo')) + '</span></div></section>'
      + '</div>'
      + '<div id="hr-move" aria-live="polite"></div>'
      + '<div class="hr-card-foot"><button class="btn btn-primary hr-btn-rose" id="hr-off-submit"><span class="ms">send</span>' + esc(t('hr.submitOffboard')) + '</button></div>'
      + '</div></div>';
  }

  function cutoff() {
    const time = el.querySelector('#hr-off-time').value;
    if (!time) return null;
    const stamp = el.querySelector('#hr-off-date').value + 'T' + time;
    const date = new Date(stamp);
    const offset = -date.getTimezoneOffset();
    const pad = n => String(n).padStart(2, '0');
    if (pad(date.getHours()) + ':' + pad(date.getMinutes()) !== time) throw new Error(t('hr.cutoff'));
    return stamp + (offset < 0 ? '-' : '+') + pad(Math.floor(Math.abs(offset)/60)) + ':' + pad(Math.abs(offset)%60);
  }

  function actionsFor(r) {
    if (r.status !== 'pending') {
      // A cancelled ticket surfaces WHY it was rejected (full text on hover),
      // so the requester isn't left guessing.
      if (r.status === 'cancelled') {
        const reason = String(r.cancelReason || '').trim();
        if (!reason) return '<span class="cell-sub">' + esc(t('hr.cancelledNoReason')) + '</span>';
        const short = reason.length > 60 ? reason.slice(0, 60) + '…' : reason;
        return '<span class="cell-sub" title="' + esc(reason) + '">'
          + '<span class="ms" style="font-size:14px;vertical-align:-2px">info</span> ' + esc(short) + '</span>';
      }
      // Three distinct end states, not two: IT picked it up, IT scheduled the
      // onboarding, or the kit is actually in the person's hands.
      if (r.fulfilledAt) {
        return '<span class="pill pill-green">' + esc(t(r.type === 'offboard' ? 'dash.completed' : 'hr.fulfilled')) + '</span>';
      }
      return r.onboardingId
        ? '<span class="cell-sub">' + esc(t('hr.provisioned')) + '</span>'
        : '—';
    }
    // Approving happens on the IT dashboard. The one action left here is
    // withdrawing a ticket you filed yourself.
    if (myUid && String(r.createdBy) === String(myUid)) {
      return '<button class="btn btn-sm btn-outline" data-cancel="' + esc(r.id) + '">'
        + esc(t('hr.cancel')) + '</button>';
    }
    return '<span class="cell-sub">' + esc(t('hr.awaitingIt')) + '</span>';
  }

  const rowHtml = (r) => '<tr data-status="' + esc(r.status) + '">'
    + '<td><span class="pill ' + (r.type === 'offboard' ? 'pill-rose' : 'pill-indigo') + '">'
    + esc(typeLabel(r.type)) + '</span></td>'
    + '<td><div class="cell-title">' + esc(r.fullName || '') + '</div><div class="cell-sub">' + esc(r.email || r.department || '') + '</div>'
    + (r.managerName
      ? '<div class="cell-sub"><span class="ms" style="font-size:13px;vertical-align:-2px">supervisor_account</span> '
        + esc(r.managerName) + '</div>'
      : '')
    // Only worth a line when more than one entity exists to tell apart.
    + (Companies.isMulti() && r.companyName
      ? '<div class="cell-sub"><span class="ms" style="font-size:13px;vertical-align:-2px">apartment</span> '
        + esc(r.companyName) + '</div>'
      : '') + '</td>'
    + '<td>' + esc(r.closeAt ? new Date(r.closeAt).toLocaleString() : String(r.eventDate || '').slice(0, 10)) + hrReviewSummary(r) + '</td>'
    + '<td><span class="pill ' + statusPill(r.status) + '">' + esc(statusLabel(r.status)) + '</span></td>'
    + '<td class="cell-sub">' + ((r.items || []).map((i) => esc(i.category + '×' + i.qty)).join(', ') || '—') + '</td>'
    + '<td class="cell-sub">' + esc(r.createdByName || '') + '</td>'
    + '<td>' + actionsFor(r) + '</td></tr>';

  const rowsHtml = list.length
    ? list.map(rowHtml).join('')
    : '<tr><td colspan="7" class="table-empty">' + esc(t('hr.none')) + '</td></tr>';

  const countOf = (st) => list.filter((r) => r.status === st).length;
  const filterBtn = (val, label, n) => '<button type="button" class="seg-btn' + (val ? '' : ' active') + '"'
    + ' data-filter="' + val + '" aria-pressed="' + (val ? 'false' : 'true') + '">' + esc(label)
    + ' <span class="hr-seg-n">' + n + '</span></button>';

  el.innerHTML += '<div class="card"><div class="card-head hr-list-head">'
    + '<h3>' + esc(t('hr.requests')) + '</h3>'
    + `<input type="search" id="hr-query" aria-label="${esc(t('ops.filterRows'))}" placeholder="${esc(t('ops.filterRows'))}">`
    + '<div class="seg hr-seg" id="hr-filter" role="group" aria-label="' + esc(t('hr.status')) + '">'
    + filterBtn('', t('hr.filterAll'), list.length)
    + filterBtn('pending', t('hr.statusPending'), countOf('pending'))
    + filterBtn('acknowledged', t('hr.statusAcknowledged'), countOf('acknowledged'))
    + filterBtn('cancelled', t('hr.statusCancelled'), countOf('cancelled'))
    + '</div></div>'
    + '<div class="table-wrap"><table class="data"><thead><tr>'
    + '<th>' + esc(t('hr.type')) + '</th><th>' + esc(t('hr.employee')) + '</th>'
    + '<th>' + esc(t('hr.eventDate')) + '</th><th>' + esc(t('hr.status')) + '</th>'
    + '<th>' + esc(t('hr.items')) + '</th><th>' + esc(t('hr.requestedBy')) + '</th>'
    + '<th>' + esc(t('hr.actions')) + '</th>'
    + '</tr></thead><tbody id="hr-rows">' + rowsHtml + '</tbody>'
    + '<tbody id="hr-empty" class="hidden"><tr><td colspan="7" class="table-empty">'
    + esc(t('hr.noneFiltered')) + '</td></tr></tbody></table></div></div>';

  const assigned = reviews.filter(a => a.hrRequestId && a.payload?.reviewerId === myUid);
  if (assigned.length) {
    el.querySelector('.card')?.insertAdjacentHTML('beforebegin', `<section class="card card-pad">
      <h3>${esc(t('nav.approvals'))} · ${assigned.length}</h3>
      ${assigned.map(a => `<div class="hr-verdict">
        <strong>${esc(approvalSummary(a))}</strong> · ${esc(a.requesterName)}
        <button class="btn btn-outline btn-sm" data-review="rejected" data-id="${esc(a.id)}">${esc(t('hr.reject'))}</button>
        <button class="btn btn-primary btn-sm" data-review="approved" data-id="${esc(a.id)}">${esc(t('hr.approve'))}</button>
      </div>`).join('')}</section>`);
    el.querySelectorAll('[data-review]').forEach(btn => btn.onclick = async () => {
      const line = btn.closest('.hr-verdict');
      const url = '/me/approvals/' + encodeURIComponent(btn.dataset.id) + '/decide';
      if (btn.dataset.review === 'rejected') {
        const done = await confirmDecision(assigned.find(a => a.id === btn.dataset.id), 'rejected', {
          refresh: () => Views.hr(el),
          run: note => api(url, {method:'POST', body:{decision:'rejected',note}}),
        });
        if (done) line.textContent = t('ch.status.rejected');
        return;
      }
      line.querySelectorAll('button').forEach(b => b.disabled = true);
      try {
        await api(url, {method:'POST', body:{decision:'approved',note:''}});
        line.textContent = t('ch.status.approved');
      } catch (err) {
        line.querySelectorAll('button').forEach(b => b.disabled = false);
        toast(approvalErrorText(err), 'error');
        if (approvalMoved(err)) Views.hr(el);
      }
    });
  }

  // Reuse the shared employee picker so this form behaves like every other
  // employee field in the app (avatar, clear button, keyboard focus).
  if(requests.length>list.length) el.querySelector('#hr-rows').closest('.card').insertAdjacentHTML('beforeend',
    `<button id="hr-more" class="btn btn-outline" style="margin:16px">${esc(t('ops.more'))}</button>`);
  el.querySelector('#hr-more')?.addEventListener('click',async e=>{
    const btn=e.currentTarget;
    btn.disabled=true;
    try {
      const next=await api('/hr/requests?limit=101&offset='+list.length);
      if(generation!==el.dataset.navGen||!btn.isConnected)return;
      const page=next.slice(0,100).filter(item=>!list.some(r=>r.id===item.id));
      list.push(...page);
      el.querySelector('#hr-rows').insertAdjacentHTML('beforeend',page.map(rowHtml).join(''));
      el.querySelectorAll('#hr-filter [data-filter]').forEach(b=>{
        b.querySelector('.hr-seg-n').textContent=b.dataset.filter?countOf(b.dataset.filter):list.length;
      });
      if(next.length<=100||!page.length)btn.remove();
      el.querySelector('#hr-filter .active').click();
    }catch(err){toast(err.message,'error');}finally{btn.disabled=false;}
  });
  el.querySelector('#hr-query').oninput=()=>el.querySelector('#hr-filter .active').click();
  const offHost = el.querySelector('[data-emp-search="offEmployeeId"]');
  let offPicker = null;
  let readProposal = null;
  let scopeVersion = 0;
  async function loadScope(person) {
    const version=++scopeVersion;
    const host=el.querySelector('#hr-move');
    const submit=el.querySelector('#hr-off-submit');
    readProposal=null;
    host.replaceChildren();
    submit.disabled=!!person;
    if (!person) return;
    host.textContent=t('common.loading');
    try {
      const scope=await api('/hr/employees/'+encodeURIComponent(person.id)+'/handover');
      if(version!==scopeVersion) return;
      host.replaceChildren();
      readProposal=mountOrgHandover(host,scope,{},'hr');
      submit.disabled=false;
    } catch(err) {
      if(version!==scopeVersion) return;
      host.textContent=err.message+' ';
      const retry=document.createElement('button');
      retry.className='btn btn-outline btn-sm';
      retry.textContent=t('error.retry');
      retry.onclick=()=>loadScope(person);
      host.append(retry);
    }
  }
  if (offHost && typeof mountEmployeeSearchField === 'function') {
    offPicker = mountEmployeeSearchField(offHost, {
      name: 'offEmployeeId', onChange: loadScope,
      searchUrl: '/hr/employees/search',
      placeholder: t('hr.searchEmp'),
    });
  }

  const mgrHost = el.querySelector('[data-emp-search="managerEmployeeId"]');
  let mgrPicker = null;
  if (mgrHost && typeof mountEmployeeSearchField === 'function') {
    mgrPicker = mountEmployeeSearchField(mgrHost, {
      name: 'managerEmployeeId',
      searchUrl: '/hr/employees/search',
      placeholder: t('hr.searchManager'),
    });
  }

  el.querySelectorAll('#hr-filter [data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const want = btn.dataset.filter;
      el.querySelectorAll('#hr-filter [data-filter]').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      let shown = 0;
      el.querySelectorAll('#hr-rows tr[data-status]').forEach((tr) => {
        const match = (!want || tr.dataset.status === want) && tr.textContent.toLowerCase().includes(el.querySelector('#hr-query').value.trim().toLowerCase());
        tr.classList.toggle('hidden', !match);
        if (match) shown += 1;
      });
      const emptyBody = el.querySelector('#hr-empty');
      if (emptyBody) emptyBody.classList.toggle('hidden', shown > 0 || !list.length);
    });
  });

  el.querySelector('#hr-rows').addEventListener('click',e=>{
      const b=e.target.closest('[data-cancel]');
      if(!b)return;
      const id = b.dataset.cancel;
      // Styled in-app modal instead of the browser's native prompt().
      formModal({
        title: 'hr.cancelTitle',
        submitLabel: 'hr.cancel',
        fields: [
          { name: 'reason', label: 'hr.cancelReason', type: 'textarea', full: true, placeholder: t('hr.cancelReasonPh') },
        ],
        async onSubmit(d) {
          await api('/hr/requests/' + encodeURIComponent(id) + '/cancel', {
            method: 'POST',
            body: { reason: (d.reason || '').trim() },
          });
          toast(t('hr.cancelOk'), 'success');
          if(generation===el.dataset.navGen) Views.hr(el).catch(err=>toast(err.message,'error'));
        },
      });
    });

  const tabs = [...el.querySelectorAll('.hr-tabs [role=tab]')];
  function selectTab(active) {
    for (const tab of tabs) {
      const selected = tab === active;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      el.querySelector('#' + tab.getAttribute('aria-controls')).hidden = !selected;
    }
  }
  tabs.forEach((tab,i) => {
    tab.onclick = () => selectTab(tab);
    tab.onkeydown = event => {
      if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const next = tabs[event.key==='Home'?0:event.key==='End'?1:1-i];
      selectTab(next);
      next.focus();
    };
  });
  selectTab(tabs.find(tab => tab.id === selectedTab) || tabs[0]);

  const countEl = el.querySelector('#hr-on-count');
  function syncItemCount() {
    if (!countEl) return;
    const n = [...el.querySelectorAll('input[data-cat]:checked')].reduce((sum, cb) =>
      sum + (Number(cb.closest('.hr-tile').querySelector('[data-qty]').value) || 1), 0);
    countEl.textContent = String(n);
    countEl.classList.toggle('zero', n === 0);
  }
  // Scope lookups to the tile rather than building a selector from the
  // category name — server-supplied text may contain quotes.
  el.querySelectorAll('.hr-tile').forEach((tile) => {
    const cb = tile.querySelector('input[data-cat]');
    const qty = tile.querySelector('input[data-qty]');
    const steps = tile.querySelectorAll('[data-step]');
    const clamp = () => { qty.value = String(Math.min(99, Math.max(1, Math.round(Number(qty.value) || 1)))); };
    cb.addEventListener('change', () => {
      tile.classList.toggle('on', cb.checked);
      qty.disabled = !cb.checked;
      steps.forEach((s) => { s.disabled = !cb.checked; });
      syncItemCount();
    });
    qty.addEventListener('change', () => { clamp(); syncItemCount(); });
    steps.forEach((s) => s.addEventListener('click', () => {
      qty.value = String((Number(qty.value) || 1) + Number(s.dataset.step));
      clamp();
      syncItemCount();
    }));
  });

  const onSubmit = el.querySelector('#hr-on-submit');
  if (onSubmit) {
    onSubmit.addEventListener('click', async () => {
      const err = el.querySelector('#hr-on-err');
      err.classList.add('hidden');
      const personal = el.querySelector('#hr-on-private');
      const work = el.querySelector('#hr-on-email');
      personal.setCustomValidity(personal.value && personal.value.trim().toLowerCase() === work.value.trim().toLowerCase()
        ? t('hr.emailDistinct') : '');
      const name = el.querySelector('#hr-on-name');
      const start = el.querySelector('#hr-on-date');
      name.setCustomValidity(name.value && !name.value.trim() ? t('ob.err.required').replace('{field}', t('hr.fullName')) : '');
      // Mark every field that needs attention, and lead to the first one.
      const wrong = [name, personal, work, start].filter((field) => {
        const bad = !field.checkValidity();
        if (bad) field.setAttribute('aria-invalid', 'true'); else field.removeAttribute('aria-invalid');
        field.oninput = () => { field.setCustomValidity(''); field.removeAttribute('aria-invalid'); };
        return bad;
      });
      if (wrong.length) { wrong[0].reportValidity(); return; }
      const items = [];
      el.querySelectorAll('input[data-cat]:checked').forEach((cb) => {
        const qtyEl = cb.closest('.hr-tile').querySelector('input[data-qty]');
        items.push({ category: cb.dataset.cat, qty: Number(qtyEl && qtyEl.value) || 1 });
      });
      if (!items.length) {
        err.textContent = t('hr.chooseEquipment');
        err.classList.remove('hidden');
        err.scrollIntoView({ block: 'nearest' });
        return;
      }
      onSubmit.disabled = true;
      const onLabel = onSubmit.innerHTML;
      onSubmit.innerHTML = '<span class="btn-spin"></span>' + esc(t('common.sending'));
      try {
        const sent = await askPastStart(start.value, name.value.trim(), () => api('/hr/onboard-requests', {
          method: 'POST',
          body: {
            fullName: el.querySelector('#hr-on-name').value,
            email: work.value,
            personalEmail: personal.value,
            department: el.querySelector('#hr-on-dept').value,
            title: el.querySelector('#hr-on-title').value,
            eventDate: el.querySelector('#hr-on-date').value,
            managerEmployeeId: (mgrPicker && mgrPicker.getId()) || '',
            companyId: el.querySelector('#hr-on-company')?.value || '',
            notes: el.querySelector('#hr-on-notes').value,
            items,
          },
        }));
        if (sent === false) {
          onSubmit.disabled = false;
          onSubmit.innerHTML = onLabel;
          return;
        }
        toast(t('hr.onboardOk'), 'success');
        if(generation===el.dataset.navGen) Views.hr(el).catch(err=>toast(err.message,'error'));
      } catch (e) {
        onSubmit.disabled = false;
        onSubmit.innerHTML = onLabel;
        err.textContent = e.message;
        err.classList.remove('hidden');
      }
    });
  }

  const offSubmit = el.querySelector('#hr-off-submit');
  if (offSubmit) {
    offSubmit.addEventListener('click', async () => {
      const err = el.querySelector('#hr-off-err');
      err.classList.add('hidden');
      const employeeId = offPicker ? offPicker.getId() : '';
      if (!employeeId) {
        err.textContent = t('hr.pickEmployee');
        err.classList.remove('hidden');
        return;
      }
      offSubmit.disabled = true;
      const offLabel = offSubmit.innerHTML;
      offSubmit.innerHTML = '<span class="btn-spin"></span>' + esc(t('common.sending'));
      try {
        await api('/hr/offboard-requests', {
          method: 'POST',
          body: {
            employeeId: employeeId,
            eventDate: el.querySelector('#hr-off-date').value,
            closeAt: cutoff(),
            orgProposal: readProposal?.(),
            notes: el.querySelector('#hr-off-notes').value,
          },
        });
        toast(t('hr.offboardOk'), 'success');
        if(generation===el.dataset.navGen) Views.hr(el).catch(err=>toast(err.message,'error'));
      } catch (e) {
        offSubmit.disabled = false;
        offSubmit.innerHTML = offLabel;
        err.textContent = e.message;
        err.classList.remove('hidden');
      }
    });
  }
};
