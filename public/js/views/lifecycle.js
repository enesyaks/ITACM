function lifecycleMessage(message) {
  const key = {
    'Check dates or use a different reviewer': 'lc.review',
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
      ) => `<li><strong>${t({ extend: 'lc.requestExtension', accept: 'ch.status.approved', deny: 'ch.status.rejected' }[e.action])} · ${esc(e.date)}</strong>
 <small>${esc(new Date(e.at).toLocaleString())}</small>${e.reason ? `<p>${esc(e.reason)}</p>` : ''}</li>`,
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
      if (!confirm(button.textContent + '?\n' + target.join(' · '))) return;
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
async function openLife(refresh, tab = 'loan', term = '', page = null) {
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
    wipe: t('lc.disposal'),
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
  function bookings() {
    return (
      `<article><header><b>${t('lc.shared')}</b></header>
 <p>${t('lc.releaseHint')}</p>
 <div><select name="device" class="input">${d.assets
   .filter(
     (a) =>
       a.status === 'In Stock' &&
       match(a.asset_tag, a.model) &&
       !d.wipes.some((x) => x.asset_id === a.id && !['closed', 'cancelled'].includes(x.state)),
   )
   .map((a) => `<option value="${a.id}">${esc(a.asset_tag + ' · ' + a.model)}</option>`)
   .join('')}</select>
 ${field('purpose', t('lc.meeting'))}${field('starts', t('ch.start'), 'date')}${field('ends', t('ch.end'), 'date')}${btn('bookNow', t('lc.reserve'), '', true)}</div></article>` +
      d.slots
        .filter((x) => match(x.asset_tag, x.purpose))
        .map(
          (x) =>
            `<article><header><b>${esc(x.asset_tag + ' · ' + x.purpose)}</b>${btn('release', t('lc.release'), x.id)}</header><p>${x.starts} → ${x.ends}</p></article>`,
        )
        .join('')
    );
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
 <div>${x.requested ? tag(x.requested) + (x.requester !== d.uid ? btn('accept', t('ch.approve'), x.id, true) + field('reason', t('v120.rejection.reason'), 'text', 'maxlength="500"') + btn('deny', t('ch.reject'), x.id) : labels.pending) : field('due', t('lc.newDate'), 'date') + btn('extend', t('lc.requestExtension'), x.id)}
 ${btn('return', t('lc.receive'), x.id, true)}${btn('print', t('vf.record'), x.handover_id)}</div></article>`,
      )
      .join('');
  }
  function wipes() {
    const available = d.assets.filter(
      (a) =>
        a.status === 'In Stock' &&
        !d.slots.some((x) => x.asset_id === a.id) &&
        !d.wipes.some((w) => w.asset_id === a.id && !['closed', 'cancelled'].includes(w.state)) &&
        match(a.asset_tag, a.serial_number, a.model),
    );
    return (
      `<article><header><b>${t('lc.stock')} · ${available.length}</b>${d.owner ? btn('policy', t('lc.requireProof') + ' · ' + t(d.require_wipe ? 'int.st.on' : 'int.st.off')) : ''}</header>
 <section class="lc-pick">${available.map((a) => `<label><input type="checkbox" value="${a.id}"> ${esc(a.asset_tag + ' · ' + a.model + ' · ' + (a.serial_number || '—'))}</label>`).join('')}</section>
 <div><select class="input" name="purpose"><option value="Scrap">${labels.Scrap}</option><option value="Sold">${labels.Sold}</option></select>${btn('start', t('lc.approval'), '', true)}</div></article>` +
      d.wipes
        .filter((x) => match(x.asset_tag, x.serial, x.details?.disk))
        .map(
          (
            x,
          ) => `<article><header><b>${esc(x.asset_tag)} · ${labels[x.purpose]}</b>${tag(labels[x.state], x.state === 'pending')}</header>
 <p>${esc([x.serial, x.details?.disk, x.details?.method, x.details?.vendor].filter(Boolean).join(' · '))}</p>
 <div>${x.state === 'pending' && x.owner_id !== d.uid ? btn('approve', t('ch.approve'), x.id, true) : ''}
 ${x.state === 'approved' ? field('disk', t('lc.serial')) + field('method', t('lc.method')) + field('vendor', t('lc.team')) + field('file', 'PDF / PNG / JPG · 8 MB', 'file') + btn('upload', t('lc.upload'), x.id, true) : ''}
 ${x.mime ? btn('download', t('lc.download'), x.id) : ''}
 ${x.state === 'evidence' && x.operator_id !== d.uid ? btn('verify', t('login.mfaVerify'), x.id, true) + btn('reject', t('ch.reject'), x.id) : ''}
 ${['pending', 'approved'].includes(x.state) ? btn('cancel', t('common.cancel'), x.id) : ''}
 ${x.state === 'verified' ? btn('device', t('lc.finish'), x.asset_id) : ''}</div>
 ${['verified', 'closed'].includes(x.state) ? btn('certificate', 'PDF', x.id) : ''}
 <details><summary>${t('common.history')}</summary>${x.history.map((h) => `<p>${esc(({ start: t('lc.approval'), approve: t('ch.approve'), upload: t('lc.upload'), verify: t('login.mfaVerify'), reject: t('ch.reject'), cancel: t('common.cancel'), Sold: labels.Sold, Scrap: labels.Scrap }[h.action] || h.action) + ' · ' + (h.name || '') + ' · ' + new Date(h.at).toLocaleString())}</p>`).join('')}</details></article>`,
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
      root.innerHTML = `<header><div><small>ITACM / ${d.assets.length}</small><h2>${names[tab]}</h2></div><div>${page ? (canBuy ? btn('purchases', t('lc.orders')) : '') : tag(d.loans.length + ' · ' + names.loan) + tag(d.loans.filter((x) => x.days < 0).length + ' · ' + t('providers.overdue'), true)}</div></header>
 ${page ? '' : '<nav>' + tabs() + '</nav>'}${tab === 'loan' ? btn('scan', t('qs.scanAsset')) : ''}<input type="search" class="input" placeholder="${esc(t('common.search'))}" value="${esc(term)}"><main></main>`;
      root.querySelector('input').oninput = (e) => {
        term = e.target.value;
        fill();
      };
      fill();
    }
    function fill() {
      root.querySelector('main').innerHTML =
        { book: bookings, loan: loans, wipe: wipes, budget }[tab]() ||
        '<article>' + t('lc.empty') + '</article>';
    }
    root.onchange = (e) => {
      if (e.target.name === 'department') {
        department = e.target.value;
        fill();
      }
    };
    root.onclick = async (e) => {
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
        if (action === 'bookNow')
          Object.assign(body, {
            action: 'book',
            id: get('device').value,
            starts: get('starts').value,
            ends: get('ends').value,
            purpose: get('purpose').value,
          });
        if (action === 'purchases') return Workspace.purchases();
        if (action === 'purchase') {
          const x = d.assets.find((a) => a.id === id);
          if (!confirm(x.asset_tag + ' · ' + b.textContent + '?')) return;
          b.disabled = true;
          await api('/dashboard/purchases', {
            method: 'POST',
            body: {
              action: 'create',
              renewalAssetId: x.id,
              quantity: 1,
              item: (x.asset_tag + ' · ' + x.brand + ' ' + x.model + ' · ' + t('lc.refresh')).slice(0, 160),
            },
          });
          closeModal();
          return Workspace.purchases();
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
        if (action === 'extend') body.due = get('due').value;
        if (action === 'start') {
          const ids = [...card.querySelectorAll(':checked[type=checkbox]')].map((x) => x.value);
          if (!ids.length) return toast(t('common.missing'), 'error');
          body.id = ids.shift();
          body.more = ids;
          body.purpose = get('purpose').value;
        }
        if (action === 'upload') {
          const file = get('file').files[0];
          if (!file || file.size > 8388608) return toast('PDF / JPG / PNG · 8 MB', 'error');
          for (const key of ['disk', 'method', 'vendor']) body[key] = get(key).value;
          body.base64 = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result);
            r.onerror = reject;
            r.readAsDataURL(file);
          });
        }
        if (action !== 'price' && !confirm((action === 'return' ? t('lc.confirm') : b.textContent) + '?'))
          return;
        b.disabled = true;
        await api(path, { method: 'POST', body });
        dirty = true;
        d = await api(path);
        render();
        toast(t('common.saved'), 'success');
      } catch (err) {
        toast(lifecycleMessage(err.message), 'error');
      } finally {
        b.disabled = false;
      }
    };
    render();
  }
}
