'use strict';

// Shared by HR proposals, the IT review and the offboarding checklist.
function mountOrgHandover(host, scope, initial = {}, mode = 'it') {
  const {rows,from}=scope;
  if (!rows.length) return null;
  const hr=mode==='hr', readOnly=mode==='review';
  const q=selector=>host.querySelector(selector);
  const names={...initial.names};
  const overrides={};
  for (const row of rows) if (initial.overrides?.[row.key]) overrides[row.key]=initial.overrides[row.key];
  let successorId=initial.successorId || null;
  const text=key=>esc(t(key));
  const tr=window.i18nLang?.()==='tr';
  const label=(en,turkish)=>esc(tr?turkish:en);
  const local=value=>{
    if (!value) return '';
    const d=new Date(value);
    return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  };
  const type=row=>row.key.split(':')[0];
  const icon={person:'person',department:'domain',team:'groups'};
  const title={person:text('hr.employee'),department:text('hr.department'),team:label('Team','Ekip')};
  const unitCount=rows.filter(r=>type(r)!=='person').length;
  const target=row=>overrides[row.key] || overrides[row.inherited] || successorId;
  const moment=value=>esc(new Date(value).toLocaleString());
  const nowLabel=label('At IT completion','BT işlemi tamamladığında');
  const changed=initial.rows && (initial.rows.length!==rows.length || initial.rows.some(old=>!rows.some(r=>r.key===old.key && r.inherited===old.inherited)));
  host.innerHTML=`<div class="org-move">
    <div class="om-heading"><span class="ms">account_tree</span><div><strong>${label('Reporting line handover','Organizasyon devri')}</strong>
    <small>${rows.length-unitCount} ${text('hr.employee')} · ${unitCount} ${label('units','birim')}</small></div>
    ${initial.from || hr ? `<span class="pill pill-indigo">${label('HR proposal','İK önerisi')}</span>`:''}</div>
    ${changed?`<p class="form-error">${label('Reporting lines have changed. Review the new list.','Bağlı kişiler değişti. Güncel listeyi kontrol edin.')}</p>`:''}
    ${readOnly?`<p>${initial.transferAt?moment(initial.transferAt):nowLabel} ${initial.reviewAt?' · '+label('Acting manager review','Vekâlet kontrolü')+' '+moment(initial.reviewAt):''}</p>`:`
      <div class="om-settings">
        <div class="form-field"><label>${label('Default successor','Varsayılan yönetici')} ${hr?' · '+text('common.optional'):''}</label><div data-default></div></div>
        <div class="form-field"><label>${label('Effective date','Devir tarihi')}<input data-effective type="datetime-local" value="${local(initial.transferAt)}"></label>
          <small>${label('Blank means immediate transfer at IT completion. A later date requires a cutoff.','Boşsa BT işlemi tamamladığında devredilir. İleri tarih için erişim kapanış saati seçin.')}</small></div>
      </div>
      <label class="om-check"><input type="checkbox" data-acting ${initial.reviewAt?'checked':''}> ${label('Temporary assignment','Geçici vekâlet')}</label>
      <div class="form-field" data-reminder ${initial.reviewAt?'':'hidden'}><label>${label('Review date','Kontrol tarihi')}<input type="datetime-local" data-review-at value="${local(initial.reviewAt)}"></label>
        <small>${label('HR and IT will be reminded. The assignment stays active until replaced.','İK ve BT’ye hatırlatma gider. Yeni atama yapılana kadar vekâlet sürer.')}</small></div>`}
    <div class="om-tree"><div class="om-node"><small>${label('Before','Önce')}</small><strong>${esc(from.name)}</strong></div>
      <span class="ms">arrow_forward</span><div class="om-node om-after"><small>${label('After','Sonra')}</small><div data-branches></div></div></div>
    <div class="om-list">${rows.map((row,i)=>`<div class="om-line">
      <span class="ms">${icon[type(row)]}</span><div><strong>${esc(row.name)}</strong><small>${title[type(row)]}${row.detail?' · '+esc(row.detail):''}</small></div>
      <div class="om-target" data-to="${i}"></div>
      ${readOnly?'':`<button type="button" class="btn btn-outline btn-sm" data-edit="${i}" aria-label="${text('mtk.change')} · ${esc(row.name)}"><span class="ms">edit</span></button>`}
      <div class="om-pick" hidden></div></div>`).join('')}</div></div>`;
  function draw() {
    const groups=new Map();
    const cells=host.querySelectorAll('[data-to]');
    rows.forEach((row,i)=>{
      const id=target(row);
      cells[i].textContent=names[id] || '—';
      cells[i].classList.toggle('om-custom',!!overrides[row.key]);
      groups.set(id,(groups.get(id)||0)+1);
    });
    q('[data-branches]').innerHTML=[...groups].map(([id,count])=>`<strong>${esc(names[id]||'—')} <b>${count}</b></strong>`).join('');
  }
  draw();
  if (readOnly) return null;
  const base={excludeIds:[from.id,...rows.filter(r=>type(r)==='person').map(r=>r.key.slice(7))],
    placeholder:t('hr.searchEmp'),searchUrl:hr?'/hr/employees/search':null};
  const selected=id=>id?{id,fullName:names[id]}:null;
  mountEmployeeSearchField(q('[data-default]'),{...base,name:'orgSuccessor',selected:selected(successorId),onChange:p=>{
    successorId=p?.id || null;
    if(p) names[p.id]=p.fullName;
    draw();
  }});
  host.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>{
    const row=rows[Number(button.dataset.edit)];
    const slot=button.nextElementSibling;
    const opening=slot.hidden;
    host.querySelectorAll('.om-pick').forEach(e=>e.hidden=true);
    if (!opening) return;
    slot.hidden=false;
    mountEmployeeSearchField(slot,{...base,name:'org'+button.dataset.edit,selected:selected(overrides[row.key]),onChange:p=>{
      if (p) { overrides[row.key]=p.id; names[p.id]=p.fullName; slot.hidden=true; }
      else delete overrides[row.key];
      draw();
    }});
    if(!overrides[row.key]) slot.querySelector('[data-q]').focus();
  });
  const acting=q('[data-acting]');
  acting.onchange=()=>q('[data-reminder]').hidden=!acting.checked;
  return ()=>{
    const stamp=selector=>q(selector).value?new Date(q(selector).value).toISOString():null;
    const transferAt=stamp('[data-effective]');
    const reviewAt=acting.checked?stamp('[data-review-at]'):null;
    if (acting.checked && (!reviewAt || new Date(reviewAt)<=new Date(transferAt || Date.now())))
      throw Error(label('Select a review date after the transfer.','Devirden sonraki bir kontrol tarihi seçin.'));
    if (!hr && rows.some(row=>!target(row))) throw Error(label('Choose a successor for every row.','Tüm satırlara yönetici atayın.'));
    return {rows:rows.map(({key,inherited})=>({key,inherited})),successorId,overrides,transferAt,reviewAt};
  };
}
