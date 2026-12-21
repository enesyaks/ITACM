// Keep the parent dialog and its unsaved fields intact on Back, Escape and backdrop dismissal.
function confirmLifecycle(title, detail, {policy, rows = [], receipt = false, icon = 'fact_check', danger = false, label = t('common.confirm')} = {}) {
  return new Promise(resolve => {
    let accepted = false;
    const state = enabled => t(enabled ? 'int.st.on' : 'int.st.off');
    openModal({
      stack: true, title, icon: policy === undefined ? icon : 'policy',
      body: `<section class="lc-confirm">
        ${policy === undefined ? '' : `<div class="lc-change">
          <span>${state(!policy)}</span><span class="ms" aria-hidden="true">arrow_forward</span>
          <strong><span class="ms">${policy ? 'verified_user' : 'shield'}</span>${state(policy)}</strong>
        </div>`}
        <div class="lc-review-head"><span class="ms" aria-hidden="true">${danger?'warning':icon}</span><strong>${esc(detail)}</strong></div>
        ${rows.length ? `<dl>${rows.filter(([,v])=>v).map(([key,value])=>`<div><dt>${esc(t(key))}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : ''}
        ${receipt ? `<p>${t('lc.returnEffect')}</p><label><input type="checkbox" data-receipt>${t('lc.confirm')}</label>` : ''}
      </section>`,
      foot: `<button type="button" class="btn btn-outline" data-close>${t('common.back')}</button>
        <button type="button" class="btn ${danger?'btn-danger':'btn-primary'}" data-lc-confirm>${esc(label)}</button>`,
      onMount(overlay) {
        const submit = overlay.querySelector('[data-lc-confirm]');
        if (receipt) {
          submit.disabled = true;
          overlay.querySelector('[data-receipt]').onchange = e => { submit.disabled = !e.target.checked; };
        }
        submit.onclick = () => {
          accepted = true;
          closeModal();
        };
      },
      onClose: () => resolve(accepted),
    });
  });
}

function lifecycleMessage(message) {
  const key = {
    'Check dates or use a different reviewer': 'lc.review',
    'Invalid reviewer': 'lc.review',
    'Invalid state or independent reviewer required': 'lc.review',
    'Renewal unavailable': 'lc.duplicate',
    'Invalid date': 'lc.conflict',
    'Return date is in the past': 'lc.conflict',
    'Repair is closed': 'lc.conflict',
    'Date conflict or asset unavailable': 'lc.conflict',
    'Only available stock can be selected': 'lc.conflict',
    'Reserved equipment': 'lc.blocked',
    'Rezervasyon veya imha süreci var / Equipment reserved or pending disposal': 'lc.blocked',
    'Temporary loans require hardware only': 'lc.invalid',
    'Invalid lifecycle operation': 'lc.check',
  };
  return Object.hasOwn(key, message) ? t(key[message]) : message;
}
function loanHistory(x) {
  const events = x.review_log
    .slice()
    .reverse()
    .map(
      (
        e,
      ) => `<li><strong>${t({ extend: 'lc.extension', accept: 'ch.status.approved', deny: 'ch.status.rejected' }[e.action])} · ${esc(e.date)}</strong>
 <small>${esc(new Date(e.at).toLocaleString())}${e.name?' · '+esc(e.name):''}</small>${e.reason ? `<p>${esc(e.reason)}</p>` : ''}</li>`,
    );
  return events.length
    ? `<ol class="loan-log">${events[0]}</ol>${events.length > 1 ? `<details><summary>${t('common.history')} · ${events.length - 1}</summary><ol class="loan-log">${events.slice(1).join('')}</ol></details>` : ''}`
    : '';
}
function lifeButton() {
  const p = Auth.profile;
  return p?.role === 'Owner' ||
    (p?.role === 'Admin' &&
      (!p.permissionGroupId || p.permissionGroupId === '00000000-0000-0000-0000-000000000002') &&
      !Object.keys(p.customConstraints || {}).length)
    ? `<button data-life-open class="btn btn-outline"><span class="ms">cycle</span>${t('lc.lifecycle')}</button>`
    : '';
}
async function setupPlan(host, year, reload) {
  const path = '/assets/renewals/access';
  try {
    const { managers, departments, grants } = await api(path);
    const dept = departments.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
    const picker = `<label>${t('hr.department')}<select class="input" required name="department"><option value="">—</option>${dept}</select></label>`;
    host.innerHTML = `<details class="card card-pad"><summary><span class="ms">savings</span> ${t('po.budget')} · ${year}</summary>
    <form data-plan>${picker}
    <label>${t('po.currency')}<select class="input" name="currency">${Intl.supportedValuesOf('currency')
      .map((c) => `<option ${c === appCurrency() ? 'selected' : ''}>${c}</option>`)
      .join('')}</select></label>
    <label>${t('po.limit')}<input class="input" name="amount" type="number" required min="0.01" step="0.01"></label>
    <button class="btn btn-primary">${t('common.save')}</button></form></details>
    <details class="card card-pad"><summary><span class="ms">group_add</span> ${t('lc.share')}</summary>
    <p>${t('lc.scope')}</p>
    <form data-share><label>${t('hr.manager')}<select required class="input" name="user"><option value="">—</option>
    ${managers.map((m) => `<option value="${m.id}">${esc(m.full_name)} · ${esc(m.email)}</option>`).join('')}</select></label>
    ${picker}<button class="btn btn-primary" ${managers.length ? '' : 'disabled'}>${t('lc.share')}</button></form>
    ${!managers.length ? t('lc.empty') : ''}
    ${grants.map((g, i) => `<div><span><strong>${esc(g.full_name)} · ${esc(g.name)}</strong><br>${esc(g.email)}</span><button class="btn btn-outline" data-remove="${i}">${t('common.remove')}</button></div>`).join('')}</details>`;
    async function save(button, body, plan = false) {
      const target = plan
        ? [body.department, year, fmtMoney(+body.amount, body.currency)]
        : [departments.find(x => x.id === body.department)?.name,
           (body.enabled ? managers.find(m => m.id === body.user) : grants[button.dataset.remove])?.email];
      if (!await confirmLifecycle(button.textContent, target.join(' · '), {danger: !plan && !body.enabled})) return;
      button.disabled = true;
      try {
        await api(plan ? '/assets/renewals/budget' : path, { method: 'POST', body });
        toast(t('common.saved'), 'success');
        if (plan) return reload();
        await setupPlan(host, year, reload);
        host.querySelector('details:last-child').open = true;
      } catch (err) {
        toast(err.message === 'Invalid grant' ? t('lc.check') : err.message, 'error');
      } finally {
        button.disabled = false;
      }
    }
    host.querySelector('[data-plan]').onsubmit = (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      body.department = departments.find((x) => x.id === body.department).name;
      save(e.target.querySelector('button'), { ...body, year }, true);
    };
    host.querySelector('[data-share]').onsubmit = (e) => {
      e.preventDefault();
      save(e.target.querySelector('button'), {
        ...Object.fromEntries(new FormData(e.target)),
        enabled: true,
      });
    };
    host.querySelectorAll('[data-remove]').forEach(
      (button) =>
        (button.onclick = () => {
          const g = grants[button.dataset.remove];
          save(button, { user: g.user_id, department: g.department_id, enabled: false });
        }),
    );
  } catch (err) {
    host.textContent = err.message;
  }
}
Views.renewals = async (el) => openLife(() => {}, 'budget', '', el);
async function openLife(refresh, tab = 'loan', term = '', page = null, focusWipe = null) {
  const path = page ? '/assets/renewals' : '/assets/lifecycle',
    title = t('lc.device');
  let d,
    dirty = false,
    months = 12,
    department = '',
    weights = [25, 15, 25, 20, 15];
  try {
    d = page && !Auth.can('manageRenewals') ? null : await api(path);
  } catch (e) {
    if (page) page.textContent = e.message;
    return toast(e.message, 'error');
  }
  const canBuy = page && Auth.canIam('procurement', 'manage') && Auth.canIam('dashboard', 'read');
  const btn = (a, title, id = '', primary = false) =>
    `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-outline'}" data-act="${a}" data-id="${id}">${title}</button>`;
  const field = (name, label, type = 'text', extra = '') =>
    `<label>${label}<input class="input" type="${type}" name="${name}" required ${extra}></label>`;
  const names = {
    book: t('lc.bookings'),
    loan: t('lc.loans'),
    wipe: t('lc.bulkWipe'),
    budget: t('nav.renewals'),
  };
  const labels = {
    pending: t('ch.status.pending_approval'),
    approved: t('lc.pendingProof'),
    evidence: t('lc.verification'),
    verified: t('vf.complete'),
    closed: t('stock.stClosed'),
    cancelled: t('lines.stCancelled'),
    Sold: t('lc.sale'),
    Scrap: t('lc.scrap'),
  };
  const money = (v) =>
    new Intl.NumberFormat(i18nLang(), {
      style: 'currency',
      currency: d.currency,
      maximumFractionDigits: 0,
    }).format(v);
  const match = (...parts) => parts.join(' ').toLocaleLowerCase().includes(term.toLocaleLowerCase());
  const tabs = () =>
    Object.keys(names)
      .filter((k) => k !== 'budget')
      .map((k) => btn(k, names[k], '', tab === k))
      .join('');
  const tag = (x, warn = false) =>
    `<strong class="pill ${warn ? 'pill-amber' : 'pill-indigo'}">${esc(String(x))}</strong>`;
  let picker;
  function deviceOptions() {
    return `<option value="">${t('lc.stock')}</option>` + d.assets
      .filter(a => a.status === 'In Stock' && match(a.asset_tag, a.model, a.serial_number, a.brand) &&
        !d.wipes.some(x => x.asset_id === a.id && !['closed','cancelled'].includes(x.state)))
      .map(a => `<option value="${a.id}">${esc([a.asset_tag,a.model].filter(Boolean).join(' · '))}</option>`).join('');
  }
  function reservations() {
    return d.slots.filter(x => match(x.asset_tag,x.purpose)).map(x =>
      `<article><header><b>${esc(x.asset_tag)} · ${esc(x.purpose)}</b>${btn('release',t('lc.release'),x.id)}</header>
      <p>${x.starts} → ${x.ends}</p></article>`).join('');
  }
  function bookings() {
    return `<article><header><b>${t('lc.shared')}</b></header>
      <p>${t('lc.releaseHint')}</p>
      <section class="lc-book">
        <label>${t('lc.stock')}<select required name="device" class="input">${deviceOptions()}</select></label>
        <fieldset><label><input type="radio" name="kind" value="employee" checked>${t('ws.employee')}</label>
          <label><input type="radio" name="kind" value="meeting">${t('lc.meeting')}</label></fieldset>
        <section data-employee></section>
        <section data-meeting hidden>${field('purpose',t('lc.meeting'),'text','maxlength="150"')}</section>
        <section class="lc-period">${field('starts',t('ch.start'),'date','min="'+d.today+'"')}${field('ends',t('ch.end'),'date','min="'+d.today+'"')}</section>
        ${btn('bookNow',t('lc.reserve'),'',true)}
      </section></article><section data-slots>${reservations()}</section>`;
  }
  function loans() {
    return d.loans
      .filter((x) => match(x.asset_tag, x.full_name))
      .map(
        (
          x,
        ) => `<article><header><b>${esc(x.asset_tag)} · ${esc(x.full_name)}</b>${tag(x.days < 0 ? t('providers.overdue') : x.days + ' ' + t('ops.days'), x.days <= 2)}</header>
 <p>${x.started} → ${x.due} ${x.repair ? ' · ' + esc(x.repair) : ''}</p>
 ${loanHistory(x)}
 ${x.requested ? `<section class="loan-wait">
   <strong>${labels.pending} · ${esc(x.requested)}</strong>
   <span>${t('hr.reviewer')} · ${esc([...(x.requester===d.uid?[]:[Auth.profile.username]), ...d.reviewers.filter(r=>r.id!==x.requester).map(r=>r.username)].filter(Boolean).join(', ') || t('lc.noReviewer'))}</span>
   <a class="btn btn-outline" href="#/approvals?open=loan-${x.id}-${x.review_log.length}" data-loan-review>${t('nav.approvals')} <span class="ms">arrow_forward</span></a>
 </section>` : ''}
 <div>${x.requested ? (x.requester !== d.uid ? btn('accept', t('ch.approve'), x.id, true) + field('reason', t('v120.rejection.reason'), 'text', 'maxlength="500"') + btn('deny', t('ch.reject'), x.id) : '') : field('due', t('lc.newDate'), 'date') + btn('extend', t('lc.requestExtension'), x.id)}
 ${btn('return', t('lc.receive'), x.id, true)}${btn('print', t('vf.record'), x.handover_id)}</div></article>`,
      )
      .join('');
  }
  const selected = new Set();
  let purpose = 'Scrap';
  const inStock = (a) => a.status === 'In Stock' &&
    !d.slots.some((x) => x.asset_id === a.id) &&
    !d.wipes.some((w) => w.asset_id === a.id && !['closed', 'cancelled'].includes(w.state));

  function reviewWipe(devices, target, approving) {
    return new Promise((resolve) => {
      let confirmed = null;
      const action = approving ? t('ch.approve') : t('lc.approval');
      openModal({
        stack: true,
        title: (devices.length > 1 ? names.wipe : t('lc.disposal')) + ' · ' + labels[target],
        icon: 'shield',
        body: `<section class="wipe-review">
          <div class="wipe-intro">
            <span class="ms" aria-hidden="true">${target === 'Sold' ? 'sell' : 'recycling'}</span>
            <div><h4>${action}</h4><p>${t(approving ? 'lc.approveScope' : 'lc.requestScope')}</p></div>
          </div>
          <ol>${[t('ch.approve'), t('lc.upload'), t('login.mfaVerify'), labels[target]]
            .map((step,i)=>`<li><b>${i+1}</b>${step}</li>`).join('')}</ol>
          ${approving ? '' : `<p class="lc-proof-note"><span class="ms">upload_file</span>${t('lc.proofWhen')}</p>`}
          ${approving ? '' : `<label class="wipe-reviewer">${t('tk.approvalPerson')} *
            <select required class="input" data-wipe-reviewer>
              <option value="">${esc(t('asset.f.selectPh').replace('{x}',t('hr.reviewer')))}</option>
              ${d.reviewers.map(r=>`<option value="${r.id}">${esc(r.username+' · '+r.email)}</option>`).join('')}
            </select>
            ${d.reviewers.length ? '' : `<small>${t('lc.noReviewer')}</small>`}
          </label>`}
          <h4>${t('cols.devices')} · ${devices.length}</h4>
          <ul tabindex="0">${devices.map(a=>`<li>
            <span class="ms" aria-hidden="true">devices</span>
            <div><strong>${esc(a.asset_tag)}</strong> ${esc([a.brand,a.model].filter(Boolean).join(' '))}
            <small>${t('asset.f.serial')} · ${esc(a.serial_number || '—')}</small></div>
          </li>`).join('')}</ul>
        </section>`,
        foot: `<button class="btn btn-outline" data-close>${t('common.back')}</button>
          <button class="btn btn-primary" data-confirm-wipe><span class="ms">${approving?'check':'send'}</span>${action}</button>`,
        onMount(dialog) {
          const confirmButton = dialog.querySelector('[data-confirm-wipe]');
          const picker = dialog.querySelector('[data-wipe-reviewer]');
          if (picker) {
            confirmButton.disabled = true;
            picker.onchange = () => { confirmButton.disabled = !picker.value; };
          }
          confirmButton.onclick = () => {
            if (picker && !picker.value) return;
            confirmed = picker ? picker.value : true;
            closeModal();
          };
        },
        onClose: () => resolve(confirmed),
      });
    });
  }

  function wipes() {
    const stock = d.assets.filter(inStock);
    const available = stock.filter(a => match(a.asset_tag, a.serial_number, a.model, a.brand));
    const valid = new Set(stock.map(a => a.id));
    for (const id of selected) if (!valid.has(id)) selected.delete(id);
    return (
      `<article><header><b>${t('lc.stock')} · ${available.length}</b>${d.owner ? btn('policy', t('lc.requireProof') + ' · ' + t(d.require_wipe ? 'int.st.on' : 'int.st.off')) : ''}</header>
 <p class="lc-proof-note"><span class="ms">layers</span>${t('lc.bulkHint')}</p>
 <section class="lc-pick">${available.map((a) => `<label><input type="checkbox" value="${a.id}" ${selected.has(a.id)?'checked':''}> <span><b>${esc(a.asset_tag)}</b> ${esc(a.model || '')}<small>${esc(a.serial_number || '—')}</small></span></label>`).join('') || t('lc.empty')}</section>
 <div class="wipe-controls">
   <span data-count aria-live="polite"></span>
   <button type="button" class="btn btn-outline" data-reset-wipe>${t('common.clear')}</button>
   <select class="input" name="purpose" aria-label="${names.wipe}">${['Scrap','Sold'].map(k=>`<option value="${k}" ${purpose===k?'selected':''}>${labels[k]}</option>`).join('')}</select>
   ${btn('start', t('lc.approval'), '', true)}
 </div></article>` +
      d.wipes
        .filter((x) => match(x.asset_tag, x.serial, x.details?.disk))
        .map(
          (
            x,
          ) => `<article data-wipe-id="${x.id}" tabindex="-1"><header><b>${esc(x.asset_tag)} · ${labels[x.purpose]}</b>${tag(labels[x.state], x.state === 'pending')}</header>
 <p>${esc([x.serial, x.details?.disk, x.details?.method, x.details?.vendor].filter(Boolean).join(' · '))}</p>
 ${x.reviewer_id ? `<p>${t('hr.reviewer')} · <b>${esc(x.reviewer || x.history.find(h=>h.reviewer)?.reviewer || '—')}</b></p>` : ''}
 ${x.state === 'pending' ? `<p class="lc-proof-note"><span class="ms">schedule</span>${t('lc.proofWhen')}</p>` : ''}
 ${x.state === 'approved' ? `<section class="lc-evidence">
   <strong><span class="ms">upload_file</span>${t('lc.upload')}</strong>
   <p>${t('lc.proofWhen')}</p>
   ${field('disk', t('lc.serial'), 'text', 'maxlength="180"')}
   ${field('method', t('lc.method'), 'text', 'maxlength="180"')}
   ${field('vendor', t('lc.team'), 'text', 'maxlength="180"')}
   <label class="lc-file">PDF / PNG / JPG · 8 MB
     <input type="file" name="file" required accept=".pdf,.jpg,.jpeg,.png">
     <span><span class="ms">attach_file</span><span data-filename>${t('co.pickLogo')}</span></span>
   </label>
   ${btn('upload', t('lc.upload'), x.id, true)}
 </section>` : ''}
 <div>${x.state === 'pending' && !x.reviewer_id && x.owner_id === d.uid ? btn('routeWipe', t('lc.approval'), x.id, true) : ''}
 ${x.state === 'pending' && x.owner_id !== d.uid && (!x.reviewer_id || x.reviewer_id === d.uid) ? btn('approve', t('ch.approve'), x.id, true) : ''}

 ${x.mime ? btn('download', t('lc.download'), x.id) : ''}
 ${x.state === 'evidence' && x.operator_id !== d.uid ? btn('verify', t('login.mfaVerify'), x.id, true) + btn('reject', t('ch.reject'), x.id) : ''}
 ${['pending', 'approved'].includes(x.state) ? btn('cancel', t('common.cancel'), x.id) : ''}
 ${x.state === 'verified' ? btn('device', t('lc.finish'), x.asset_id) : ''}</div>
 ${['verified', 'closed'].includes(x.state) ? btn('certificate', 'PDF', x.id) : ''}
 <details><summary>${t('common.history')}</summary>${x.history.map((h) => `<p>${esc(({ routeWipe: t('hr.reviewer'), start: t('lc.approval'), approve: t('ch.approve'), upload: t('lc.upload'), verify: t('login.mfaVerify'), reject: t('ch.reject'), cancel: t('common.cancel'), Sold: labels.Sold, Scrap: labels.Scrap }[h.action] || h.action) + ' · ' + (h.name || '') + ' · ' + new Date(h.at).toLocaleString())}</p>`).join('')}</details></article>`,
        )
        .join('')
    );
  }
  function budget() {
    const rows = d.assets.filter(
      (a) =>
        a.life > 0 &&
        a.age != null &&
        a.life - a.age <= months &&
        (!department || a.department === department) &&
        match(a.asset_tag, a.model, a.department),
    );
    for (const a of rows) {
      const factors = [
        Math.min(1, Math.max(0, a.age / 60)),
        a.expired == null ? null : Number(a.expired),
        a.cost ? Math.min(1, a.expense / a.cost) : null,
        Math.min(1, a.repairs / 4),
        Math.min(1, Math.max(0, a.age / a.life)),
      ];
      const total = factors.reduce((n, f, i) => n + (f == null ? 0 : weights[i]), 0);
      a.score = total
        ? Math.round(100 - (100 * factors.reduce((n, f, i) => n + (f || 0) * weights[i], 0)) / total)
        : null;
    }
    const deps = [...new Set(d.assets.map((a) => a.department).filter(Boolean))].sort();
    return (
      `<article><div>${[12, 24, 36].map((n) => btn('range', n + ' ' + t('cat.mo'), n, months === n)).join('')}<select class="input" name="department"><option value="">${t('hr.department')} · ${t('stock.filterAll')}</option>${deps.map((v) => `<option ${v === department ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
 <h2>${money(rows.reduce((n, a) => n + (a.price || a.cost), 0))} · ${rows.length} ${t('ai.unitDevice')}</h2>
 <p>${t('lc.fallback')} · ${rows.filter((a) => !a.price && !a.cost).length}</p>
 <details><summary>${t('lc.weights')}</summary><div>${[t('lc.age'), t('myz.colWarranty'), t('hw.d.cost'), t('rep.kpiRepairs'), t('lc.life')].map((v, i) => field('weight', v, 'number', 'min="0" max="100" value="' + weights[i] + '"')).join('')}${btn('weights', t('common.save'))}</div></details></article>` +
      rows
        .sort((a, b) => a.score - b.score)
        .map(
          (
            a,
          ) => `<article><header><b>${esc(a.asset_tag + ' · ' + a.model)}</b>${tag((a.score ?? '—') + ' / 100', a.score < 50)}</header>
 <p>${esc(a.department || '—')} · ${a.age}/${a.life} ${t('cat.mo')} · ${t('ob.mock.repair')} ${money(a.expense)} · ${t('lic.colPurchase')} ${money(a.cost)} ${!a.cost || a.expired == null ? ' · ' + t('common.missing') : ''}</p>
 <div>${canBuy ? btn('purchase', t('lc.draft'), a.id) : ''}${field('price', t('lc.estimate'), 'number', 'min=".01" step=".01" value="' + (a.price || '') + '"')}${btn('price', t('common.save'), a.id)}</div></article>`,
        )
        .join('')
    );
  }
  if (page) {
    page.innerHTML = `<div class="renew-tabs"><button class="btn" aria-pressed="true">${t('lc.refresh')}</button><button class="btn" aria-pressed="false"><span class="ms">monitoring</span>${t('lc.balance')}</button></div>
    <div class="lc123 lc-budget"></div><section class="renew-report" hidden></section>`;
    const panel = page.querySelector('.renew-report'),
      forecast = page.querySelector('.lc-budget');
    let year = new Date().getFullYear();
    const tabs = page.querySelectorAll('.renew-tabs button');
    tabs.forEach(
      (button, i) =>
        (button.onclick = () => {
          tabs.forEach((x) => x.setAttribute('aria-pressed', String(x === button)));
          forecast.style.display = i ? 'none' : '';
          panel.hidden = !i;
          if (i) loadReport();
        }),
    );
    if (!d) {
      page.querySelector('.renew-tabs').remove();
      forecast.remove();
      panel.hidden = false;
      return loadReport();
    }
    function reportPath() {
      return (d ? path : '/me/renewals') + '/report?year=' + year;
    }
    async function loadReport() {
      panel.innerHTML = `<header><h2>${t('lc.balance')}</h2>
      <form><label>${t('po.year')} <input class="input" type="number" min="2000" max="2200" required value="${year}"></label>
      <button class="btn btn-outline" aria-label="${esc(t('common.refresh'))}"><span class="ms">refresh</span></button></form>
      <button class="btn btn-primary" data-xlsx disabled><span class="ms">download</span>Excel</button></header>
      <div class="renew-tools"></div><p>${t('lc.basis')}</p><div class="renew-grid" aria-live="polite">…</div>`;
      const grid = panel.querySelector('.renew-grid'),
        form = panel.querySelector('form'),
        download = panel.querySelector('[data-xlsx]');
      if (!d) download.remove();
      else setupPlan(panel.querySelector('.renew-tools'), year, loadReport);
      form.onchange = () => {
        if (form.checkValidity()) form.requestSubmit();
      };
      form.onsubmit = (e) => {
        e.preventDefault();
        year = form.querySelector('input').valueAsNumber;
        loadReport();
      };
      download.onclick = async () => {
        download.disabled = true;
        const filename = 'ITACM-' + year + '.xlsx';
        try {
          const file = await api(reportPath() + '&xlsx=1&lang=' + encodeURIComponent(i18nLang()));
          const a = document.createElement('a');
          a.href =
            'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + file.body;
          a.download = filename;
          a.click();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          download.disabled = false;
        }
      };
      try {
        const report = await api(reportPath());
        const line = (p) =>
          `<li><strong>${esc(p.po)} · ${esc(p.asset || p.item)}</strong><br>${esc(p.item)}${p.quantity ? `<br>${t('po.received')} ${p.received}/${p.quantity} · ${t('po.total')} ${p.total.toLocaleString()} · ${p.ordered ? esc(p.ordered.slice(0, 10)) : t('lc.approvedOpen')}` : ''}</li>`;
        grid.innerHTML =
          report.rows
            .map((x) => {
              const format = (n) =>
                n == null
                  ? '—'
                  : n.toLocaleString(i18nLang(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              const ceiling = Math.max(x.planned, x.ordered + x.approved, 1);
              return `<article class="card card-pad">
          <header><strong>${esc(x.department)} · ${esc(x.currency)}</strong>
          ${x.available < 0 || x.planned == null ? `<b class="loan-alert">${t(x.planned == null ? 'lc.unplanned' : 'lc.exceeded')}</b>` : ''}</header>
          <small>${t('lc.available')}</small><h2>${format(x.available)}</h2>
          ${[
            ['po.limit', x.planned],
            ['lc.approvedOpen', x.approved],
            ['po.ordered', x.ordered],
            ['lc.actual', x.actual],
          ]
            .map(
              ([k, n], i) =>
                `<label>${t(k)}<b>${format(n)}</b><progress class="renew-bar-${i}" value="${n || 0}" max="${ceiling}"></progress></label>`,
            )
            .join('')}
          ${x.items.length ? `<details><summary>${t('po.title')} · ${x.items.length}</summary><ul>${x.items.map(line).join('')}</ul></details>` : ''}</article>`;
            })
            .join('') +
            (report.drafts.length
              ? `<article class="card card-pad"><strong>${t('lc.refresh')} · ${t('po.plain')}</strong><ul>${report.drafts.map(line).join('')}</ul></article>`
              : '') || t('lc.empty');
        download.disabled = false;
      } catch (err) {
        grid.textContent = err.message;
      }
    }
    mount(page);
    return;
  }
  openModal({
    title,
    xwide: true,
    icon: 'cycle',
    body: '<div class="lc123"></div>',
    onClose: () => {
      if (dirty) refresh();
    },
    onMount: mount,
  });
  function mount(overlay) {
    const root = overlay.querySelector('.lc123');
    function render() {
      const stats = tab === 'book' ? tag(d.slots.length + ' · ' + names.book)
        : tab === 'wipe' ? tag(d.wipes.filter(w=>w.state==='pending').length + ' · ' + labels.pending)
        : tag(d.loans.filter(x=>x.days<0).length + ' · ' + t('providers.overdue'), true);
      root.innerHTML = `<header><div><small>${page ? 'ITACM' : title}</small><h2>${names[tab]}</h2></div><div>${page ? (canBuy ? btn('purchases', t('lc.orders')) : '') : stats}</div></header>
 ${page ? '' : '<nav>' + tabs() + '</nav>'}${tab === 'loan' ? btn('scan', t('qs.scanAsset')) : ''}<input type="search" class="input" placeholder="${esc(t('common.search'))}" value="${esc(term)}"><main></main>`;
      root.querySelector('input').oninput = (e) => {
        term = e.target.value;
        if (tab === 'book') {
          const select = root.querySelector('[name=device]');
          const value = select.value;
          select.innerHTML = deviceOptions();
          select.value = value;
          root.querySelector('[data-slots]').innerHTML = reservations();
          return;
        }
        fill();
      };
      fill();
    }
    function fill() {
      root.querySelector('main').innerHTML =
        { book: bookings, loan: loans, wipe: wipes, budget }[tab]() ||
        '<article>' + t('lc.empty') + '</article>';
      if (tab === 'book') picker = mountEmployeeSearchField(root.querySelector('[data-employee]'), {required:true});
      if (tab === 'wipe') syncSelection();
    }
    function syncSelection() {
      const bar = root.querySelector('.wipe-controls');
      bar.querySelector('[data-count]').textContent = t('tk.selected').replace('{n}', selected.size) + ' / 100';
      bar.querySelector('[data-act="start"]').disabled = !selected.size;
      bar.querySelector('[data-reset-wipe]').disabled = !selected.size;
      root.querySelectorAll('.lc-pick input').forEach(box => {
        box.disabled = !box.checked && selected.size >= 100;
      });
    }
    root.onchange = (e) => {
      if (e.target.name === 'kind') {
        root.querySelector('[data-employee]').hidden = e.target.value !== 'employee';
        root.querySelector('[data-meeting]').hidden = e.target.value !== 'meeting';
      }
      if (e.target.name === 'starts') root.querySelector('[name=ends]').min = e.target.value || d.today;
      if (e.target.matches('.lc-file input')) {
        e.target.parentElement.querySelector('[data-filename]').textContent =
          e.target.files[0]?.name || t('co.pickLogo');
      }
      if (e.target.name === 'purpose' && tab === 'wipe') purpose = e.target.value;
      if (e.target.matches('.lc-pick input')) {
        if (e.target.checked) selected.add(e.target.value);
        else selected.delete(e.target.value);
        syncSelection();
      }
      if (e.target.name === 'department') {
        department = e.target.value;
        fill();
      }
    };
    root.onclick = async (e) => {
      if (e.target.closest('[data-loan-review]')) {
        dirty = false;
        closeModal();
        return;
      }
      if (e.target.closest('[data-reset-wipe]')) {
        selected.clear();
        fill();
        return;
      }
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const { act: action, id } = b.dataset;
      if (!page && action !== 'budget' && Object.hasOwn(names, action)) {
        term = '';
        tab = action;
        render();
        return;
      }
      const card = b.closest('article'),
        get = (n) => card.querySelector('[name="' + n + '"]'),
        body = { id, action };
      try {
        if (action === 'scan') {
          let code;
          await scanWithCamera(
            async (v) => {
              code = v;
            },
            { once: true, title: t('qs.scanAsset') },
          );
          if (!code) return;
          const device = await lookupAssetByScan(code);
          const row = d.loans.find((x) => x.asset_id === device?.id);
          if (!row) return toast(t('common.missing'), 'error');
          if (!root.isConnected) return openLife(refresh, 'loan', row.asset_tag);
          term = row.asset_tag;
          render();
          return;
        }
        if (action === 'bookNow') {
          const kind = card.querySelector('[name=kind]:checked').value;
          if (!get('device').reportValidity()) return;
          if (kind === 'employee' && !picker.validate()) return;
          if (kind === 'meeting' && !get('purpose').value.trim()) {
            get('purpose').focus();
            return toast(t('lc.check'),'error');
          }
          if (!get('starts').reportValidity() || !get('ends').reportValidity()) return;
          if (d.slots.some(x=>x.asset_id===get('device').value && x.starts<=get('ends').value && x.ends>=get('starts').value))
            return toast(t('lc.conflict'),'error');
          Object.assign(body, {
            kind,
            action: 'book',
            id: get('device').value,
            starts: get('starts').value,
            ends: get('ends').value,
            ...(kind === 'employee' ? {employeeId:picker.getId()} : {purpose:get('purpose').value.trim()}),
          });
        }
        if (action === 'purchases') { location.hash='#/assets?purchases=1'; return; }
        if (action === 'purchase') {
          const x = d.assets.find((a) => a.id === id);
          if (!await confirmLifecycle(b.textContent, x.asset_tag + ' · ' + x.model)) return;
          b.disabled = true;
          const draft = await api('/dashboard/purchases', {
            method: 'POST',
            body: {
              action: 'create',
              renewalAssetId: x.id,
              quantity: 1,
              item: (x.asset_tag + ' · ' + x.brand + ' ' + x.model + ' · ' + t('lc.refresh')).slice(0, 160),
            },
          });
          location.hash='#/assets?purchases=1&open='+encodeURIComponent(draft.id);
          return;
        }
        if (action === 'certificate') {
          const r = await api(path + '/' + id + '/pdf');
          const a = document.createElement('a');
          a.href = 'data:application/pdf;base64,' + r.body;
          a.download = 'ITACM-' + id + '.pdf';
          a.click();
          return;
        }
        if (action === 'device') return await showAssetDetail(id, refresh);
        if (action === 'range') {
          months = +id;
          render();
          return;
        }
        if (action === 'weights') {
          const v = [...card.querySelectorAll('[name=weight]')].map((x) => x.valueAsNumber);
          if (v.every((n) => n >= 0 && n <= 100) && v.some(Boolean)) {
            weights = v;
            render();
          } else toast(t('common.error'), 'error');
          return;
        }
        if (action === 'print') return printHandover(await api('/handovers/' + id));
        if (action === 'download') {
          const f = await api(path + '/' + id);
          const a = document.createElement('a');
          a.href = 'data:' + f.mime + ';base64,' + f.body;
          a.download = id + '.' + f.mime.split('/')[1];
          a.click();
          return;
        }
        if (action === 'policy') body.enabled = !d.require_wipe;
        if (action === 'price') body.price = get('price').valueAsNumber;
        if (['accept', 'deny'].includes(action))
          body.version = d.loans.find((x) => x.id === id).review_log.length;
        if (action === 'deny') {
          body.reason = get('reason').value.trim();
          if (!body.reason) {
            get('reason').focus();
            return toast(t('v120.rejection.reason'), 'error');
          }
        }
        if (action === 'extend') {
          body.due = get('due').value;
          if (!body.due || body.due <= d.today || body.due <= d.loans.find(l=>l.id===id).due)
            return toast(t('lc.conflict'),'error');
        }
        if (action === 'start') {
          const devices = d.assets.filter(a => selected.has(a.id));
          if (!devices.length) return;
          body.reviewer = await reviewWipe(devices, purpose, false);
          if (!body.reviewer) return;
          body.id = devices[0].id;
          body.more = devices.slice(1).map(a => a.id);
          body.purpose = purpose;
        }
        if (action === 'approve' || action === 'routeWipe') {
          const wipe = d.wipes.find(w => w.id === id);
          const device = d.assets.find(a => a.id === wipe.asset_id);
          const snapshot = {...device, asset_tag: wipe.asset_tag, serial_number: wipe.serial};
          const choice = await reviewWipe([snapshot], wipe.purpose, action === 'approve');
          if (!choice) return;
          if (action === 'routeWipe') body.reviewer = choice;
        }
        if (action === 'upload') {
          const file = get('file').files[0];
          if (!file || file.size > 8388608) return toast('PDF / JPG / PNG · 8 MB', 'error');
          for (const key of ['disk', 'method', 'vendor']) {
            body[key] = get(key).value.trim();
            if (!body[key]) {
              get(key).focus();
              return toast(t('lc.check'), 'error');
            }
          }
          b.disabled = true;
          body.base64 = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result);
            r.onerror = reject;
            r.readAsDataURL(file);
          });
        }
        if (action === 'policy') {
          if (!await confirmLifecycle(t('lc.requireProof'), t(body.enabled ? 'lc.policyOn' : 'lc.policyOff'), {
            policy: body.enabled, danger: !body.enabled, label: t(body.enabled ? 'lc.enableProof' : 'lc.disableProof'),
          })) return;
        } else if (!['price', 'start', 'approve', 'routeWipe'].includes(action)) {
          const loan = d.loans.find(x=>x.id===id);
          const slot = d.slots.find(x=>x.id===id);
          const wipe = d.wipes.find(x=>x.id===id);
          const booking = action === 'bookNow';
          const target = booking ? get('device').selectedOptions[0].textContent :
            [loan?.asset_tag || slot?.asset_tag || wipe?.asset_tag, wipe && labels[wipe.purpose]].filter(Boolean).join(' · ');
          const rows = loan ? [['ws.employee',loan.full_name],['lc.returnDue',loan.due],
            [loan.requested && action !== 'accept' ? 'ch.status.pending_approval' : 'lc.newDate',body.due || loan.requested],['v120.rejection.reason',body.reason]] :
            wipe ? [['asset.f.serial',wipe.serial],['hr.reviewer',wipe.reviewer],
              ['lc.serial',body.disk || wipe.details?.disk],['lc.method',body.method || wipe.details?.method],
              ['lc.team',body.vendor || wipe.details?.vendor],['lc.upload',action==='upload' && get('file').files[0].name],
              ['lc.disposal',labels[wipe.state]+' → '+labels[({verify:'verified',upload:'evidence'})[action] || 'cancelled']]] :
            [[booking ? (body.employeeId?'ws.employee':'lc.meeting') : (slot?.employee_id?'ws.employee':'lc.shared'),
              booking ? (body.purpose || picker.getSelected().fullName) : slot?.purpose],
              ['ch.start',body.starts || slot?.starts],['ch.end',body.ends || slot?.ends]];
          const title = (wipe ? t('lc.disposal') : loan && action !== 'return' ? t('lc.extension') : names[tab]) + ' · ' + b.textContent;
          if (!await confirmLifecycle(title, target || b.textContent, {
            rows, receipt:action==='return', icon:loan?'assignment_return':wipe?'shield':'event',
            danger:['cancel','reject','deny','release'].includes(action),
            label:action==='cancel'?t('common.confirm'):b.textContent,
          })) return;
        }
        b.disabled = true;
        await api(path, { method: 'POST', body });
        dirty = true;
        if (action === 'start') {
          selected.clear();
          term = '';
        }
        d = await api(path);
        render();
        if (['approve','upload','verify'].includes(action)) {
          const updated = root.querySelector(`[data-wipe-id="${id}"]`);
          updated?.focus({preventScroll:true});
          updated?.scrollIntoView({block:'nearest'});
        }
        toast(t('common.saved'), 'success');
      } catch (err) {
        toast(lifecycleMessage(err.message), 'error');
      } finally {
        if (action !== 'start' || !b.isConnected) b.disabled = false;
        else syncSelection();
      }
    };
    render();
    if (focusWipe) {
      const record = [...root.querySelectorAll('[data-wipe-id]')].find(node=>node.dataset.wipeId === focusWipe);
      record?.focus({preventScroll:true});
      record?.scrollIntoView({block:'center'});
    }
  }
}
