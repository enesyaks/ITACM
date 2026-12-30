/*
 * "Zimmetlerim" — self-service view of the signed-in user's own zimmet
 * (assets, licenses, mobile lines). Backed by GET /api/me/zimmet.
 *
 * XSS: innerHTML only ever gets static markup + esc()-encoded API values.
 */
'use strict';

(function () {
  const H = (title, sub) => pageHead(title, sub);

  function metricTile(tint, icon, value, label) {
    return `<button type="button" data-jump="${esc(label)}" class="card metric2 tint-${tint}">
      <span class="ms">${icon}</span>
      <div><div class="m2-value">${esc(String(value))}</div>
      <div class="m2-label">${esc(t(label))}</div></div>
    </button>`;
  }

  function assetsCard(assets,states) {
    const rows = assets.length
      ? assets.map((a) => `<tr>
          <td class="mono">${esc(a.assetTag || '—')}${Verification.receiptBadge(states,a.id)}</td>
          <td><span class="ms" style="vertical-align:-4px;font-size:18px">${catIcon(a.category)}</span> ${esc(a.category || '—')}</td>
          <td>${esc([a.brand, a.model].filter(Boolean).join(' ') || '—')}</td>
          <td class="mono">${esc(a.serialNumber || '—')}</td>
          <td>${esc(statusLabel(a.status) || '—')}</td>
          <td>${a.warrantyEndDate ? esc(fmtDate(a.warrantyEndDate)) : '—'}</td>
        </tr>`).join('')
      : `<tr><td colspan="6" class="table-empty">${esc(t('myz.none'))}</td></tr>`;
    return `<div tabindex="-1" id="myz.assets" class="card" style="margin-bottom:20px">
      <div class="card-head"><h3>${esc(t('myz.assets'))}</h3></div>
      <div class="table-wrap"><table class="data">
        <thead><tr>
          <th>${esc(t('myz.colTag'))}</th><th>${esc(t('myz.colCategory'))}</th>
          <th>${esc(t('myz.colModel'))}</th><th>${esc(t('myz.colSerial'))}</th>
          <th>${esc(t('common.status'))}</th><th>${esc(t('myz.colWarranty'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>`;
  }

  function licensesCard(licenses) {
    const rows = licenses.length
      ? licenses.map((l) => `<tr>
          <td>${esc(l.softwareName || '—')}</td>
          <td>${l.assignedAt ? esc(fmtDate(l.assignedAt)) : '—'}</td>
        </tr>`).join('')
      : `<tr><td colspan="2" class="table-empty">${esc(t('myz.none'))}</td></tr>`;
    return `<div tabindex="-1" id="myz.licenses" class="card" style="margin-bottom:20px">
      <div class="card-head"><h3>${esc(t('myz.licenses'))}</h3></div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>${esc(t('myz.colSoftware'))}</th><th>${esc(t('myz.colAssignedDate'))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>`;
  }

  function linesCard(lines,states) {
    const rows = lines.length
      ? lines.map((m) => `<tr>
          <td class="mono">${esc(m.phoneNumber || '—')}${Verification.receiptBadge(states,m.id)}</td>
          <td>${esc(m.operator || '—')}</td>
          <td>${esc(m.plan || '—')}</td>
          <td>${esc(statusLabel(m.status) || '—')}</td>
        </tr>`).join('')
      : `<tr><td colspan="4" class="table-empty">${esc(t('myz.none'))}</td></tr>`;
    return `<div tabindex="-1" id="myz.lines" class="card">
      <div class="card-head"><h3>${esc(t('myz.lines'))}</h3></div>
      <div class="table-wrap"><table class="data">
        <thead><tr>
          <th>${esc(t('myz.colNumber'))}</th><th>${esc(t('myz.colOperator'))}</th>
          <th>${esc(t('myz.colPlan'))}</th><th>${esc(t('common.status'))}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>`;
  }

  Views.myZimmet = async (el, params = {}) => {
    const generation=el.dataset.navGen;
    const d = await api('/me/zimmet');
    if(generation!==el.dataset.navGen)return;

    if (!d.linked) {
      el.innerHTML = H('nav.myZimmet', 'myz.sub')
        + `<div class="card card-pad"><div class="table-empty">${esc(t('myz.unlinked'))}</div></div>`;
      return;
    }

    const emp = d.employee || {};
    const who = [emp.fullName, emp.department].filter(Boolean).join(' · ');
    el.innerHTML = H('nav.myZimmet', 'myz.sub')
      + (who ? `<div class="card card-pad" style="margin-bottom:16px"><strong>${esc(emp.fullName || '')}</strong>${emp.department ? ` — ${esc(emp.department)}` : ''}${emp.title ? `<div class="sub">${esc(emp.title)}</div>` : ''}</div>` : '')
      + `<div class="grid-metrics" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:20px">
          ${metricTile('indigo', 'devices', d.counts.assets, 'myz.assets')}
          ${metricTile('blue', 'workspace_premium', d.counts.licenses, 'myz.licenses')}
          ${metricTile('amber', 'sim_card', d.counts.lines, 'myz.lines')}
        </div>`
      + (d.loans?.length ? `<section class="loan-panel card card-pad">
        <h3><span class="ms">event_repeat</span> ${t('lc.loans')} · ${d.loans.length}</h3>
        ${d.loans.map(x=>`<article>
        <header><strong>${esc(x.asset_tag)} · ${esc(x.model)}</strong>
        <b class="${x.days<=2?'loan-alert':''}">${x.days<0?t('lc.late'):x.days+' '+t('ops.days')}</b></header>
        <p>${t('lc.returnDue')} · ${x.due}</p>
        ${loanHistory(x)}
        ${x.requested?`<section class="loan-wait"><strong>${t('ch.status.pending_approval')} · ${x.requested}</strong><span>${t('hr.reviewer')} · ${esc(x.waiting || t('lc.noReviewer'))}</span></section>`:
        `<details><summary>${t('lc.requestExtension')}</summary>
        <form data-extension="${x.id}">
          <label>${t('lc.newDate')}<input class="input" type="date" name="due" min="${x.earliest}" required></label>
          <label>${t('live.reason')}<textarea class="input" name="reason" rows="2" maxlength="500" required></textarea></label>
          <button class="btn btn-primary">${t('lc.requestExtension')}</button>
        </form></details>`}</article>`).join('')}</section>`:'')
      + '<div data-verify-mine></div>'
      + assetsCard(d.assets || [],d.receiptStatus)
      + licensesCard(d.licenses || [])
      + linesCard(d.lines || [],d.receiptStatus);
    if (params.section === 'licenses') {
      const card = document.getElementById('myz.licenses');
      card?.focus();
      card?.scrollIntoView({block:'center'});
    }
    el.querySelectorAll('[data-extension]').forEach(form=>form.onsubmit=async event=>{
      event.preventDefault();
      const reason=form.elements.reason.value.trim();
      if(!reason)return toast(t('lc.check'),'error');
      const button=form.querySelector('button');
      button.disabled=true;
      try{
        await api('/me/loans/'+form.dataset.extension+'/extend',{method:'POST',body:{due:form.elements.due.value,reason}});
        toast(t('lc.extensionSubmitted'),'success');
        if(generation===el.dataset.navGen)await Views.myZimmet(el);
      }catch(err){toast(lifecycleMessage(err.message),'error');}
      finally{button.disabled=false;}
    });
    Verification.mine(el.querySelector('[data-verify-mine]'));
    el.querySelectorAll('[data-jump]').forEach(btn=>btn.onclick=()=>{
      const section=document.getElementById(btn.dataset.jump);
      section?.focus({preventScroll:true});
      section?.scrollIntoView({block:'start'});
    });
  };
})();
