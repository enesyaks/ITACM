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
async function openLife(refresh, tab = 'loan', term = '', focusWipe = null) {
  const path = '/assets/lifecycle',
    title = t('lc.device');
  let d,
    dirty = false;
  try {
    d = await api(path);
  } catch (e) {
    return toast(e.message, 'error');
  }
  const btn = (a, title, id = '', primary = false) =>
    `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-outline'}" data-act="${a}" data-id="${id}">${title}</button>`;
  const field = (name, label, type = 'text', extra = '') =>
    `<label>${label}<input class="input" type="${type}" name="${name}" required ${extra}></label>`;
  const names = {
    book: t('lc.bookings'),
    loan: t('lc.loans'),
    wipe: t('lc.bulkWipe'),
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
  const match = (...parts) => parts.join(' ').toLocaleLowerCase().includes(term.toLocaleLowerCase());
  const tabs = () =>
    Object.keys(names)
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
      root.innerHTML = `<header><div><small>${title}</small><h2>${names[tab]}</h2></div><div>${stats}</div></header>
 <nav>${tabs()}</nav>${tab === 'loan' ? btn('scan', t('qs.scanAsset')) : ''}<input type="search" class="input" placeholder="${esc(t('common.search'))}" value="${esc(term)}"><main></main>`;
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
        { book: bookings, loan: loans, wipe: wipes }[tab]() ||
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
      if (Object.hasOwn(names, action)) {
        term = '';
        tab = action;
        render();
        return;
      }
      // What each step asks before it runs; the steps not listed have a window of their own or need none.
      const question = {
        return: 'takeBack', extend: 'extend', accept: 'loan', deny: 'denyLoan', bookNow: 'book', release: 'release',
        cancel: 'wipeCancel', reject: 'wipeReject', verify: 'wipeVerify', upload: 'wipeUpload',
      }[action];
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
        if (action === 'certificate') {
          const r = await api(path + '/' + id + '/pdf');
          const a = document.createElement('a');
          a.href = 'data:application/pdf;base64,' + r.body;
          a.download = 'ITACM-' + id + '.pdf';
          a.click();
          return;
        }
        if (action === 'device') return await showAssetDetail(id, refresh);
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
        const save = {
          errorText: err => lifecycleMessage(err.message),
          refresh: () => api(path).then(fresh => { d = fresh; render(); }).catch(err => toast(err.message, 'error')),
          run: () => api(path, { method: 'POST', body }),
        };
        if (action === 'policy') {
          const state = on => t(on ? 'int.st.on' : 'int.st.off');
          if (!await confirmAction(body.enabled ? 'proofOn' : 'proofOff', {
            name: t('lc.requireProof'), sub: `${state(!body.enabled)} → ${state(body.enabled)}`, ...save,
          })) return;
        } else if (question) {
          const loan = d.loans.find(x=>x.id===id);
          const slot = d.slots.find(x=>x.id===id);
          const wipe = d.wipes.find(x=>x.id===id);
          const booking = action === 'bookNow';
          const person = booking ? body.employeeId : slot?.employee_id;
          const rows = loan ? [['lc.returnDue',fmtDate(loan.due)],
            [loan.requested && !['accept','deny'].includes(action) ? 'ch.status.pending_approval' : 'lc.newDate',
              (body.due || loan.requested) && fmtDate(body.due || loan.requested)],['v120.rejection.reason',body.reason]] :
            wipe ? [['asset.f.serial',wipe.serial],['hr.reviewer',wipe.reviewer],
              ['lc.serial',body.disk || wipe.details?.disk],['lc.method',body.method || wipe.details?.method],
              ['lc.team',body.vendor || wipe.details?.vendor],['lc.upload',action==='upload' && get('file').files[0].name],
              ['lc.disposal',labels[wipe.state]+' → '+labels[({verify:'verified',upload:'evidence'})[action] || 'cancelled']]] :
            [[person?'ws.employee':booking?'lc.meeting':'lc.shared',
              booking ? (body.purpose || picker.getSelected().fullName) : slot?.purpose],
              ['ch.start',fmtDate(body.starts || slot?.starts)],['ch.end',fmtDate(body.ends || slot?.ends)]];
          b.disabled = true;
          if (!await confirmAction(question, {
            name: booking ? get('device').selectedOptions[0].textContent : loan?.asset_tag || slot?.asset_tag || wipe?.asset_tag,
            sub: loan?.full_name || (wipe && labels[wipe.purpose]),
            rows: rows.filter(([,value]) => value).map(([key,value]) => [t(key),value]),
            vars: wipe ? { purpose: labels[wipe.purpose] } : {}, receipt: action === 'return', ...save,
          })) return;
        } else {
          b.disabled = true;
          await save.run();
        }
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
