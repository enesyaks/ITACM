'use strict';
const Verification = (() => {
  const label = k => t('vf.'+k);
  const date = d => new Date(d).toLocaleDateString(i18nLang(),{day:'numeric',month:'short',year:'numeric'});
  const icon = i => `<span class="ms" aria-hidden="true">${i}</span>`;
  const button = (k,i,primary=false) => `<button type="button" data-v="${k}" class="btn ${primary?'btn-primary':'btn-outline'}">${icon(i)}${label(k)}</button>`;
  const seatResults=['using','unused','notMine'];
  const teamResults=['held','missing','damaged','notMine'];
  // A manager's answer reads differently for a license seat and for a device or line.
  const wording={seat:{using:'teamUse',unused:'teamUnused',notMine:'teamWrong'},team:{held:'teamUse',missing:'lost',notMine:'notTeam'}};
  const viewOf=kind=>kind==='license_manager'?'seat':String(kind).endsWith('_manager')?'team':'';
  const resultLabel=(k,view='')=>label(wording[view]?.[k]||k);
  const kindIcon=kind=>icon(kind.startsWith('license')?'verified':kind.startsWith('assets')?'devices':'sim_card');
  const kindNames=kinds=>(kinds||[]).map(k=>t(k==='assets'?'common.assets':'nav.lines')).join(' + ');
  function seatCard(r) {
    const team=r.kind==='license_manager';
    const name=[r.holder,r.label].filter(Boolean).join(' · ');
    return `<article class="vf-part seat-check">
      <div class="seat-meta"><span>${icon(team?'groups':'badge')} ${t(team?'hr.manager':'ws.employee')}</span><small>${label('due')} · ${date(r.due)}</small></div>
      <strong>${esc(name)}</strong>
      <div class="vf-actions" data-id="${r.id}" data-name="${esc(name)}">
        ${seatResults.map((k,i)=>`<button type="button" data-v="${k}" class="btn ${i?'btn-outline':'btn-primary'}">${icon(['check_circle','remove_circle_outline','person_off'][i])} ${resultLabel(k,team?'seat':'')}</button>`).join('')}
      </div></article>`;
  }
  function teamCards(checks) {
    const people=new Map();
    checks.forEach(r=>people.set(r.holder,[...(people.get(r.holder)||[]),r]));
    return [...people].sort(([a],[b])=>a.localeCompare(b,i18nLang())).map(([holder,rows])=>`<div class="seat-caption">${icon('person')} <strong>${esc(holder)}</strong> · ${rows.length}</div>
      ${rows.map(r=>`<article class="vf-part seat-check"><strong>${kindIcon(r.kind)} <bdi dir="ltr">${esc(r.label)}</bdi></strong><small>${label('due')} · ${date(r.due)}</small>
        <div class="vf-actions vf-team" data-id="${r.id}" data-name="${esc(holder+' · '+r.label)}">
          ${teamResults.map((k,i)=>`<button type="button" data-v="${k}" class="btn ${i?'btn-outline':'btn-primary'}">${icon(['check_circle','help_outline','build','person_off'][i])} ${resultLabel(k,'team')}</button>`).join('')}
        </div></article>`).join('')}`).join('');
  }
  const ref = id => 'HF-'+id.slice(0,8).toUpperCase();
  const row = (a,b) => `<div class="vf-row"><div>${a}</div><div>${b}</div></div>`;
  function failure(el,err,retry) {
    el.innerHTML=`<div class="vf">${esc(err.message)} ${button('retry','refresh')}</div>`;
    el.querySelector('button').onclick=retry;
  }
  async function mine(el) {
    try {
      const {receipts,checks:all,history}=await api('/me/verification');
      const seats=all.filter(r=>r.kind.startsWith('license'));
      const team=all.filter(r=>viewOf(r.kind)==='team');
      const checks=all.filter(r=>!r.kind.startsWith('license')&&!team.includes(r));
      if (!receipts.length && !all.length && !history.length) {el.innerHTML='';return;}
      el.innerHTML=`<section class="vf">
        ${seats.length?`<header>${icon('verified')}<strong>${label('licenses')}</strong><b>${seats.length}</b></header>
        ${['license_manager','license'].map(k=>{const group=seats.filter(r=>r.kind===k);
          return group.length?`<div class="seat-caption">${label(k==='license_manager'?'teamInfo':'myInfo')}</div>${group.map(seatCard).join('')}`:'';}).join('')}`:''}
        ${team.length?`<header>${icon('groups')}<strong>${label('teamCheck')}</strong><b>${team.length}</b></header>
        <div class="vf-part">${label('teamCheckInfo')}</div>${teamCards(team)}`:''}
        ${receipts.length+checks.length?`<header>${icon('fact_check')}<strong>${label('check')}</strong><b>${checks.length+receipts.length}</b></header>`:''}
        ${receipts.map((r,n)=>`<details class="vf-part" ${n===0?'open':''}><summary>${label('receipt')} · ${ref(r.receiptId||r.id)} · ${esc(r.labels[0]?.split(' · ')[0])} <small>${date(r.date)}</small></summary>
          <ul>${r.labels.map(s=>`<li>${esc(s)}</li>`).join('')}</ul>
          <div class="vf-actions" data-id="${r.id}" data-name="${ref(r.receiptId||r.id)} · ${esc(r.labels.join(' · '))}">${button('accept','done',true)}${button('dispute','report_problem')}</div></details>`).join('')}
        ${checks.map(r=>`<div class="vf-part"><strong>${kindIcon(r.kind)} <bdi dir="ltr">${esc(r.label)}</bdi></strong>
          <small>${label('due')} · ${date(r.due)}</small>
          <div class="vf-actions" data-id="${r.id}" data-name="${esc(r.label)}">${button('held','check_circle',true)}${button('missing','help_outline')}${button('damaged','build')}</div></div>`).join('')}
        ${history.length?`<details class="vf-part"><summary>${label('history')} · ${history.length}</summary>${history.map(h=>row(esc(['accept','dispute'].includes(h.result)?[ref(h.id),h.label].filter(Boolean).join(' · '):h.label),resultLabel(h.result,viewOf(h.kind))+' · '+date(h.at))).join('')}</details>`:''}
      </section>`;
      el.querySelectorAll('[data-v]').forEach(btn=>btn.onclick=()=>{
        const result=btn.dataset.v;
        const {id,name}=btn.parentElement.dataset;
        const view=viewOf(all.find(r=>r.id===id)?.kind);
        const seat=view!=='team'&&seatResults.includes(result);
        const issue=!seat&&!['accept','held','notMine'].includes(result);
        const info=seat?'licenseInfo':result==='accept'?'selectedReceipt':result==='notMine'?'notTeamInfo':view==='team'?'teamUse':'held';
        openModal({title:resultLabel(result,view),body:`<div class="vf-confirm"><strong>${esc(name)}</strong>
          ${issue?`<p>${AppConfig.ticketingEnabled?label('ticketHint'):''}</p><label>${label('reason')}<textarea required maxlength="600" rows="4"></textarea></label>`:`<p>${label(info)}</p>`}</div>`,
          foot:`<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>${button('confirm','done',true)}`,
          onMount(ov){
            const save=ov.querySelector('[data-v]');
            save.onclick=async()=>{
              const note=ov.querySelector('textarea')?.value.trim();
              if(issue&&!note){ov.querySelector('textarea').focus();return;}
              save.disabled=true;
              try{
                const data=await api('/me/verification/'+id,{method:'POST',body:{result,note,language:i18nLang()}});
                if(ov.isConnected) closeModal();
                toast(label(data.ticketFailed?'failed':result==='unused'?'unusedSent':'saved'),data.ticketFailed?'error':'success');
                if(el.isConnected && el.closest('#view') && ['accept','dispute'].includes(result)){
                  await Views.myZimmet(el.closest('#view'));
                }else await mine(el);
              }catch(err){
                if(err.status!==409){toast(err.message,'error');save.disabled=false;return;}
                // The item moved on while the list was open: say so and show what is left.
                if(ov.isConnected) closeModal();
                toast(label('gone'),'error');
                await mine(el);
              }
            };
          }});
      });
    }catch(err){failure(el,err,()=>mine(el));}
  }

  const stamp=d=>new Date(d).toLocaleString(i18nLang(),{dateStyle:'medium',timeStyle:'short'});
  function localTime(d){
    return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }
  function report(round,rows){
    const seats=['manager','employee'].includes(round.audience_type);
    const team=round.audience_type==='equipment_manager';
    const view=seats?'seat':team?'team':'';
    const headers=team?[t('hr.fullName'),t('hr.department'),t('common.assets')+' / '+t('nav.lines'),label('responder'),t('common.status'),label('answerDate'),t('hr.notes'),label('ticket'),t('common.status')]:seats?[t('hr.fullName'),t('hr.department'),t('lic.pageTitle'),t('hr.reviewer'),t('common.status'),label('answerDate')]:[t('hr.fullName'),t('hr.department'),t('common.assets'),t('common.status'),label('answerDate'),t('hr.notes'),label('ticket'),t('common.status')];
    const data=rows.map(r=>team?[r.name,r.department,r.label,r.reviewer,resultLabel(r.result||'pending',view),r.answered?stamp(r.answered):'',r.note,r.number,r.status&&tkStatusLabel(r.status)]:seats?[r.name,r.department,r.label,r.reviewer,resultLabel(r.result||'pending',view),r.answered?stamp(r.answered):'']:[r.name,r.department,r.label,label(r.result||'pending'),r.answered?stamp(r.answered):'',r.note,r.number,r.status&&tkStatusLabel(r.status)]);
    const title=(team?label('teamCheck')+' · '+kindNames(round.kinds)+' · ':seats?label('licenses')+' · '+t(round.audience_type==='manager'?'hr.manager':'ws.employee')+' · ':'')+(round.department||label('all'))+' · '+audienceSummary(round);
    const period=stamp(round.started)+' — '+stamp(round.due);
    const counts=(seats?[...seatResults,'unrouted','returned','expired','pending']:team?[...teamResults,'unrouted','returned','expired','pending']:['held','missing','damaged','returned','expired','pending']).map(k=>[resultLabel(k,view),rows.filter(r=>(r.result||'pending')===k).length]);
    const summary=counts.map(([l,n])=>l+' · '+n).join('  /  ');
    const html=`<div class="vf-report"><h2>${esc(title)}</h2><p>${esc(period)}</p><p>${esc(summary)}</p>
      <div class="table-wrap"><table class="data"><thead><tr>${headers.map(v=>`<th>${esc(v)}</th>`).join('')}</tr></thead>
      <tbody>${data.map(line=>`<tr>${line.map(v=>`<td>${esc(v||'—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
    openModal({title:label('report'),xwide:true,body:html,
      foot:`<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
        <button class="btn btn-outline" data-csv>${icon('download')} CSV</button>
        <button class="btn btn-primary" data-print-report>${icon('print')} ${esc(t('common.print'))} / PDF</button>`,
      onMount(ov){
        ov.querySelector('[data-csv]').onclick=()=>{
          const csv=[[title,period,round.id],...counts,[],headers,...data].map(line=>line.map(v=>'"'+csvCell(v).replace(/"/g,'""')+'"').join(';')).join('\r\n');
          const a=document.createElement('a');
          a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
          a.download='verification-'+round.id+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
        };
        ov.querySelector('[data-print-report]').onclick=()=>{
          const frame=document.createElement('iframe');
          frame.style.cssText='position:fixed;width:1px;height:1px;bottom:0;border:0';
          frame.onload=()=>{frame.contentWindow.print();setTimeout(()=>frame.remove(),60000);};
          frame.srcdoc=`<!doctype html><html dir="${document.documentElement.dir||'ltr'}"><title>${esc(label('report'))}</title>
            <style>@page{size:A4 landscape;margin:12mm}body{font:12px/1.45 Arial;color:#142340}h2{border-top:4px solid #4944bd;padding-top:14px}
            table{width:100%;border-collapse:collapse;table-layout:fixed}tr{break-inside:avoid}th,td{padding:7px;text-align:start;vertical-align:top;overflow-wrap:anywhere;border-bottom:1px solid #bbc6d5}th{color:#39369e}</style>
            <body>${esc(label('report'))} · ${esc(round.id)}${html}</body></html>`;
          document.body.append(frame);
        };
      }});
  }

  function audienceFields(scope){
    const departments=[...new Set(scope||AppConfig.departments||[])];
    return {type:'html',full:true,html:`<div class="vf-audience">
      <details><summary>${esc(t('hr.department'))} · <span data-count></span></summary>
        <div class="vf-depts">
          <label><input data-all type="checkbox" checked>${esc(label(scope?'everyone':'all'))}</label>
          ${departments.map(d=>`<label><input type="checkbox" data-dept-choice value="${esc(d)}">${esc(d)}</label>`).join('')}
        </div>
      </details>
      <label>${esc(label('audience'))}
        <select data-mode>${['everyone','except','only'].map(k=>`<option value="${k}">${esc(label(k))}</option>`).join('')}</select>
      </label>
      <div data-people hidden><div data-chips></div><div data-picker></div></div>
    </div>`};
  }

  function mountAudience(form,scope,onChange){
    const host=form.querySelector('.vf-audience');
    const selected=new Map();
    const mode=host.querySelector('[data-mode]');
    const all=host.querySelector('[data-all]');
    const boxes=[...host.querySelectorAll('[data-dept-choice]')];
    const departments=()=>all.checked?(scope||[]):boxes.filter(b=>b.checked).map(b=>b.value);
    const chips=host.querySelector('[data-chips]');
    function render(){
      onChange?.();
      const deps=departments();
      host.querySelector('[data-count]').textContent=all.checked?label(scope?'everyone':'all'):deps.join(' · ');
      host.querySelector('[data-people]').hidden=mode.value==='everyone';
      chips.innerHTML=[...selected.values()].map(e=>`<button type="button" data-remove="${esc(e.id)}" title="${esc(e.email)}">${esc(e.fullName)} · ${esc(e.department||'—')} ${icon('close')}</button>`).join('');
      chips.querySelectorAll('button').forEach(b=>b.onclick=()=>{selected.delete(b.dataset.remove);render();});
    }
    function resetSearch(){
      const input=host.querySelector('[data-q]');
      input.value='';
      input.dispatchEvent(new Event('input'));
      render();
    }
    all.onchange=()=>{all.checked=true;boxes.forEach(b=>b.checked=false);resetSearch();};
    boxes.forEach(b=>b.onchange=()=>{all.checked=!boxes.some(x=>x.checked);resetSearch();});
    mode.onchange=()=>{selected.clear();resetSearch();};
    const picker=mountEmployeeSearchField(host.querySelector('[data-picker]'),{
      name:'campaignPerson',
      searchUrl:()=>'/employees?status=Active&department='+encodeURIComponent(departments().join(',')),
      filterEmployee:e=>!selected.has(e.id) && (!departments().length || departments().includes(e.department)),
      onChange(employee){
        if(!employee)return;
        const deps=departments();
        if(deps.length && !deps.includes(employee.department))toast(label('outOfScope'),'error');
        else selected.set(employee.id,employee);
        picker.clear();render();
      }
    });
    render();
    return ()=>{
      const deps=departments();
      const ids=[...selected.keys()];
      if(mode.value!=='everyone'&&!ids.length)throw new Error(label('pickPerson'));
      if(deps.length&&[...selected.values()].some(e=>!deps.includes(e.department)))throw new Error(label('outOfScope'));
      return {departments:deps,onlySelected:mode.value==='only',includeIds:mode.value==='only'?ids:[],excludeIds:mode.value==='except'?ids:[]};
    };
  }
  function audienceSummary(r){
    return r.included?label('only')+' · '+r.included:r.excluded?label('except')+' · '+r.excluded:label('everyone');
  }

  /** What IT closes by hand: nobody could be asked, or the person asked did not recognise the item. */
  function reviewList({total,items},manage){
    if(!items.length)return '';
    const line=i=>row(`<strong>${kindIcon(i.kind)} <bdi dir="ltr">${esc(i.label)}</bdi></strong>
      <small>${esc([i.name||'—',i.department].filter(Boolean).join(' · '))}</small>
      <small><b>${resultLabel(i.result,viewOf(i.kind))}</b> · ${date(i.at)}${i.reviewer?` · ${label('responder')} · ${esc(i.reviewer)}`:''}</small>`,
      manage?`<button type="button" class="btn btn-outline" data-looked="${esc(i.id)}">${icon('done')}${label('looked')}</button>`:'');
    const rest=items.slice(5);
    return `<section class="vf vf-review" tabindex="-1"><header>${icon('fact_check')}<strong>${label('toReview')}</strong><b>${total}</b>
      ${manage&&items.length>1?`<button type="button" class="btn btn-outline" data-looked="all">${icon('done_all')}${esc(label('lookedAll').replace('{n}',items.length))}</button>`:''}</header>
      <div class="vf-part">${label('toReviewInfo')}${total>items.length?`<small>${esc(label('newest').replace('{n}',items.length).replace('{total}',total))}</small>`:''}</div>
      ${items.slice(0,5).map(line).join('')}
      ${rest.length?`<details><summary>${esc(label('more').replace('{n}',rest.length))}</summary>${rest.map(line).join('')}</details>`:''}</section>`;
  }

  function seatIssue(i,canReclaim){
    const manager=i.kind==='license_manager';
    return `<article class="vf-part" data-issue="${i.id}">
      <strong>${esc(i.name)} · <bdi dir="ltr">${esc(i.note)}</bdi></strong>
      <small>${esc([i.department,stamp(i.at)].filter(Boolean).join(' · '))}</small>
      <small>${manager?esc(t('hr.manager'))+' · '+esc(i.reviewer||'—'):esc(t('ws.employee'))} · ${resultLabel(i.result,viewOf(i.kind))}</small>
      ${i.actionable?`<div class="vf-actions" data-id="${i.id}"><span class="pill pill-amber">${label('pending')}</span>
        ${canReclaim?`<button type="button" data-v="reclaimSeat" class="btn btn-outline">${icon('assignment_return')}${esc(t('cf.reclaimSeat.ok'))}</button>`:''}</div>`
        :i.revoked?`<small><span class="pill pill-emerald">${label('reclaimedSeat')}</span> · ${stamp(i.revoked)}</small>`
        :`<small>${label('history')}</small>`}
    </article>`;
  }

  function admin(el,seats=false){
    const endpoint=seats?'/licenses/verification':'/handovers/verification';
    const reviewer=r=>t(r.audience_type==='manager'?'hr.manager':'ws.employee');
    const scopeTitle=r=>esc((seats?reviewer(r)+' · ':'')+(r.department||label('all')));
    const routing=r=>seats?'':`<small>${icon(r.audience_type==='equipment_manager'?'groups':'person')} ${label('responder')} · ${t(r.audience_type==='equipment_manager'?'hr.manager':'ws.employee')} · ${esc(kindNames(r.kinds))}</small>`;
    const host=el.querySelector('[data-verify-admin]');
    if (!Auth.canIam(seats?'license':'handover','read') || !Auth.canIam('employee','read')) return;
    const grid=el.querySelector('.ho-grid');
    const manage=seats?(Auth.canIam('license','assign')||Auth.canIam('license','manage')):Auth.canIam('handover','update');
    const canReclaim=seats&&(manage||Auth.canIam('license','unassign'));
    host.innerHTML=seats?'<div data-dashboard></div>':`<div class="vf-tabs">${button('basket','assignment',true)}${button('desk','fact_check')}</div><div data-dashboard></div>`;
    const panel=host.querySelector('[data-dashboard]');
    host.querySelectorAll('.vf-tabs button').forEach(btn=>btn.onclick=()=>{
      const active=btn.dataset.v==='desk';
      grid.style.display=active?'none':'';
      const sub=el.querySelector('.draft-chip')?.closest('header, .page-head')?.querySelector('p');
      if (sub) sub.hidden=active;
      const draft=el.querySelector('.draft-chip');
      if (draft) draft.style.display=active?'none':'';
      panel.hidden=!active;
      host.querySelectorAll('.vf-tabs button').forEach(b=>{
        b.classList.toggle('btn-primary',b===btn);b.classList.toggle('btn-outline',b!==btn);
        b.setAttribute('aria-pressed',String(b===btn));
      });
      if(active) load();
    });
    if(seats)return load();
    if (location.hash.includes('verification=1')) host.querySelector('[data-v=desk]').click();
    async function load(){
      try{
        const {rounds,issues,scope,mailReady,pending=[],scheduled=[],review={total:0,items:[]}}=await api(endpoint);
        const total=rounds.reduce((n,r)=>n+r.total-r.returned-(r.unrouted||0),0);
        const done=rounds.reduce((n,r)=>n+r.done-r.returned-(r.unrouted||0),0);
        const plans=new Set();
        const channels = (selected='app') => ({type:'html',full:true,html:`<fieldset class="vf-channel">
          <legend>${label('channel')}</legend>
          ${['app','email','both'].map((v,i)=>`<label><input type="radio" name="vfChannel" value="${v}" ${v===selected?'checked':''} ${i&&!mailReady?'disabled':''}>
            ${icon(['notifications','mail','mark_email_read'][i])} ${label(v)}</label>`).join('')}
          ${mailReady?'':`<small>${label('setup')}</small>`}</fieldset>`});
        const readKinds = f => {
          if(seats)return {};
          const kinds=[...f.querySelectorAll('[data-kind]:checked')].map(box=>box.value);
          if(!kinds.length)throw new Error(label('pickKind'));
          return {kinds};
        };
        const channelForm = (config,submit) => {
          let form,readAudience,asked;
          formModal({...config,onMount(ov,f){
            form=f;
            let preview;
            if(f.elements.reviewBy){
              const output=f.querySelector('.seat-preview');
              const missing=f.querySelector('[data-unrouted]');
              const say=text=>{output.textContent=text;if(missing)missing.innerHTML='';};
              let token=0,timer;
              preview=()=>{
                const id=++token;
                asked=undefined;
                clearTimeout(timer);
                say(t('common.loading'));
                timer=setTimeout(async()=>{
                  if(!f.isConnected)return;
                  try{
                    const data=await api(endpoint+'/preview',{method:'POST',body:{...readAudience(),reviewBy:f.elements.reviewBy.value,...readKinds(f)}});
                    if(id!==token||!f.isConnected)return;
                    asked=data.assigned;
                    output.innerHTML=`<span>${label('audience')} <b>${data.recipients}</b></span>
                      <span>${seats?t('lic.pageTitle'):label('assigned')} <b>${data.assigned}</b></span>
                      <span>${label('unrouted')} <b>${data.unrouted}</b></span>`;
                    if(missing&&data.unrouted)missing.innerHTML=`<details class="vf-unrouted"><summary>${label('unrouted')} · ${data.unroutedItems.length<data.unrouted?data.unroutedItems.length+' / ':''}${data.unrouted}</summary>
                      <ul>${data.unroutedItems.map(i=>`<li>${kindIcon(i.kind)} <span><strong>${esc(i.name)}</strong> · ${esc(i.department||'—')}<small><bdi dir="ltr">${esc(i.label)}</bdi></small></span></li>`).join('')}</ul></details>`;
                  }catch(err){if(id===token)say(err.message);}
                },180);
              };
              const hint=f.querySelector('.seat-choice small');
              f.querySelector('.seat-choice').onchange=()=>{
                const manager=f.elements.reviewBy.value==='manager';
                hint.textContent=label(manager?'routeInfo':seats?'myInfo':'selfInfo');
                if(!seats)f.querySelector('[data-info]').textContent=label(manager?'managerInfo':'info');
                preview();
              };
              f.querySelectorAll('[data-kind]').forEach(box=>box.onchange=()=>preview());
            }
            if(f.querySelector('.vf-audience')) readAudience=mountAudience(f,scope,preview);
            const start=f.elements.startAt,end=f.elements.endAt;
            if(start){
              const sync=()=>{const first=start.value?new Date(start.value):new Date();
                if(!Number.isFinite(+first))return;
                end.min=localTime(new Date(+first+60000));
                if(!end.value||end.value<=start.value) end.value=localTime(new Date(+first+14*86400000));
              };
              start.min=localTime(new Date());start.onchange=sync;sync();
            }
          },async onSubmit(d){
            const channel=form.elements.vfChannel.value;
            if (!mailReady && channel!=='app') throw new Error(label('setup'));
            if(form.elements.reviewBy)Object.assign(d,{reviewBy:form.elements.reviewBy.value},readKinds(form));
            // Starting now with nobody to ask would only repeat the list of unrouted items.
            if(!seats&&asked===0&&!d.startAt&&!Number(d.months))throw new Error(label('noItems'));
            await submit(d,channel,readAudience?.());
            await load();
          }});
        };
        panel.innerHTML=`<section class="vf">${seats?`<header class="seat-hero">${icon('verified')}<div><strong>${label('licenses')}</strong><p>${label('licenseInfo')}</p></div>${manage?button('start','add',true):''}</header>`:
            `<header>${icon('fact_check')}<strong>${label('desk')}</strong>${manage?button('start','add',true):''}</header><div class="vf-part">${label('info')}</div>`}
          <div class="vf-stats">${[[rounds.length,'rounds'],[rounds.filter(r=>!r.finished).reduce((n,r)=>n+r.total-r.done,0),'pending'],[done+'/'+total,'progress']].map(([n,k])=>`<div><strong>${n}</strong>${label(k)}</div>`).join('')}</div>
          </section>
          ${pending.length?`<section class="vf"><header>${icon('pending_actions')}<strong>${label('digital')} · ${pending.length}</strong></header>
          ${pending.map(h=>row(`<strong>${esc(h.employee_name)}</strong><small>${ref(h.id)} · ${stamp(h.transaction_date)}</small>
            ${h.reminded_at?`<small>${label('receiptReminder')} · ${stamp(h.reminded_at)}</small>`:''}`,
            manage&&(!h.reminded_at||Date.now()-Date.parse(h.reminded_at)>=3600000)?`<div data-id="${h.id}">${button('send','notifications_active')}</div>`:label('pending'))).join('')}</section>`:''}
          ${scheduled.length?`<section class="vf"><header>${icon('calendar_month')}<strong>${esc(t('dash.scheduled'))}</strong></header>
            ${scheduled.map(r=>row(`<strong>${scopeTitle(r)}</strong>${routing(r)}<small>${esc(audienceSummary(r))}</small><small>${stamp(r.next_run)} — ${stamp(r.due)} · ${label(r.channel)}</small>`,
            manage?`<div class="vf-actions" data-plan="${r.plan}">${button('channel','tune')}${button('stop','event_busy')}</div>`:'')).join('')}</section>`:''}
          ${reviewList(review,manage)}
          <div class="vf-columns"><section class="vf"><header>${icon('event_repeat')}<strong>${label('rounds')}</strong></header>
          ${rounds.map(r=>{
            const first=!plans.has(r.plan);plans.add(r.plan);
            const n=r.total-r.returned-(r.unrouted||0),answered=r.done-r.returned-(r.unrouted||0);
            return `<article class="vf-part"><strong>${scopeTitle(r)}</strong>${routing(r)}<small>${esc(audienceSummary(r))}</small><small>${stamp(r.started)} — ${stamp(r.due)}</small>
              ${first?`<small>${label('channel')} · ${label(r.channel||'app')}</small>`:''}
              ${r.finished?`<small>${esc(t('dash.completed'))} · ${label('expired')} ${r.expired||0}</small>`:''}
              <progress value="${answered}" max="${n||1}"></progress>
              <small>${n ? Math.round(answered*100/n)+'% · ' : ''}${answered} / ${n} ${label('progress')} · ${r.issues-(r.unrouted||0)} ${label('issues')}${r.returned?' · '+r.returned+' '+label('returned'):''}${r.unrouted?' · '+r.unrouted+' '+label('unrouted'):''}</small>
              ${first&&r.next_run?`<small>${label('next')} · ${date(r.next_run)} (${r.months} ${label('month')})</small>`:''}
              <div class="vf-actions" data-id="${r.id}" data-plan="${r.plan}">${button(r.finished?'report':'open','list')}${manage&&first&&(!seats||!r.finished||r.next_run)?button('channel','tune'):''}${manage&&first&&r.next_run?button('stop','event_busy'):''}</div></article>`;
          }).join('')||`<div class="vf-part">${label('empty')}</div>`}</section>
          <section class="vf"><header>${icon('flag')}<strong>${label('issues')}</strong></header>
          ${issues.map(i=>seats?seatIssue(i,canReclaim):`<article class="vf-part" data-issue="${i.id}"><strong>${esc(i.name||'—')}</strong>
            <small>${resultLabel(i.result,viewOf(i.kind))} · ${date(i.at)} ${i.result==='dispute'?ref(i.receipt_id||i.id):''}</small>
            ${i.reviewer?`<small>${label('responder')} · ${esc(i.reviewer)}</small>`:''}
            ${i.labels?`<div class="cell-sub" style="overflow-wrap:anywhere">${esc(i.labels.join(' · '))}</div>`:''}
            <p style="overflow-wrap:anywhere">${esc(i.note)}</p>${i.review_ticket?`<a href="#/tickets?open=${i.review_ticket}">${label('ticket')} ↗</a>`:label('noTicket')}
            ${manage && i.result==='dispute' && (!i.review_ticket||Auth.canIam('ticket','update'))?
              `<div class="vf-actions" data-id="${i.id}">${button('resend','forward_to_inbox',true)}${i.labels.length===1?button('reclaim','assignment_return'):''}</div>`:''}</article>`).join('')||`<div class="vf-part">${label('none')}</div>`}</section></div>`;
        const focus=new URLSearchParams(location.hash.split('?')[1]).get('dispute');
        if(focus && /^[a-f0-9-]{36}$/i.test(focus)){
          const target=panel.querySelector(`[data-issue="${focus}"]`);
          if(target){target.style.boxShadow='inset 4px 0 var(--primary)';target.scrollIntoView({block:'center'});}
        }
        const close=ids=>api(endpoint+'/review',{method:'POST',body:{ids}});
        const reread=async()=>{
          const open=panel.querySelector('.vf-review details')?.open;
          await load();
          const rest=panel.querySelector('.vf-review details');
          if(rest&&open)rest.open=true;
          panel.querySelector('.vf-review')?.focus({preventScroll:true});
        };
        panel.querySelectorAll('[data-looked]').forEach(btn=>btn.onclick=async()=>{
          if(btn.dataset.looked==='all'){
            if(await confirmAction('looked',{rows:[[label('toReview'),String(review.items.length)]],refresh:reread,
              run:()=>close(review.items.map(i=>i.id))}))await reread();
            return;
          }
          btn.disabled=true;
          try{
            await close([btn.dataset.looked]);
            toast(t('common.saved'),'success');
          }catch(err){
            if(err.status!==404){btn.disabled=false;return toast(err.message,'error');}
            toast(label('reviewGone'),'warning');
          }
          await reread();
        });
        const stopPlan=async plan=>{
          const r=[...scheduled,...rounds].find(x=>x.plan===plan);
          const name=(seats?reviewer(r)+' · ':'')+(r.department||label('all'));
          if(await confirmAction('verifStop',{name,sub:[audienceSummary(r),r.next_run&&stamp(r.next_run)],refresh:load,
            run:()=>api(endpoint+'/'+plan,{method:'DELETE'})}))await load();
        };
        panel.querySelectorAll('[data-v]').forEach(btn=>btn.onclick=async()=>{
          const {plan,id}=btn.parentElement.dataset;
          const action=btn.dataset.v;
          if(action==='reclaimSeat'&&canReclaim){
            const issue=issues.find(i=>i.id===id&&i.actionable);
            if(!issue)return;
            const result=await confirmAction(action,{
              name:issue.note,sub:[issue.name,issue.department],
              rows:[[label('responder'),issue.reviewer],[label('answerDate'),stamp(issue.at)]],
              refresh:load,errorText:err=>[404,409].includes(err.status)?label('reviewGone'):err.message,
              run:()=>api(endpoint+'/'+id+'/reclaim',{method:'POST'})
            });
            if(result){
              toast(t('lic.revokedToast').replace('{name}',()=>result.softwareName).replace('{emp}',()=>issue.name),'success');
              await load();
            }
            return;
          }
          if(['resend','reclaim'].includes(action)){
            const issue=issues.find(i=>i.id===id);
            const reclaim=action==='reclaim';
            return formModal({title:label(action),submitLabel:label(action),fields:[
              {type:'html',full:true,html:`<div class="vf-confirm"><strong>${esc(issue.name)} · ${ref(issue.receipt_id||id)}</strong>
                <p>${esc(issue.labels.join(' · '))}</p><p>${esc(issue.note)}</p></div>`},
              {name:'note',type:'textarea',full:true,required:true,label:label('publicNote')},
              ...(reclaim?[{name:'confirmed',type:'checkbox',full:true,label:label('receivedAll')}]:[])
            ],async onSubmit(d){
              if(reclaim&&!d.confirmed)throw new Error(label('receivedAll'));
              const data=await api(endpoint+'/'+id+'/decision',{method:'POST',
                body:{action,note:d.note,confirmed:!!d.confirmed,version:issue.version}});
              toast(label(data.manual?'manualStatus':'saved'),data.manual?'warning':'success');
              if(reclaim){
                await Views.handover(el);
                el.querySelector('[data-v=desk]')?.click();
              }else await load();
            }});
          }
          if(btn.dataset.v==='channel') return channelForm({title:label('channel'),fields:[channels([...scheduled,...rounds].find(r=>r.plan===plan).channel)]},
            (d,channel)=>api(endpoint+'/'+plan,{method:'PUT',body:{channel}}));
          if(btn.dataset.v==='send') return channelForm({title:label('send'),fields:[channels(mailReady?'both':'app')],submitLabel:label('send')},
            (d,channel)=>api(endpoint+'/'+id+'/remind',{method:'POST',body:{channel}}));
          if(btn.dataset.v==='start') return channelForm({title:label(seats?'licenses':'start'),wide:true,fields:[
            {type:'html',full:true,html:`<fieldset class="seat-choice"><legend>${label('reviewBy')}</legend>
              ${['employee','manager'].map(k=>`<label><input type="radio" name="reviewBy" value="${k}" ${k==='employee'?'checked':''}>
              ${icon(k==='employee'?'person':'groups')} ${t(k==='employee'?'ws.employee':'hr.manager')}</label>`).join('')}
              <small>${label(seats?'myInfo':'selfInfo')}</small></fieldset>`},
            ...(seats?[]:[{type:'html',full:true,html:`<fieldset class="seat-choice"><legend>${label('askWhat')}</legend>
              ${['assets','mobile_lines'].map(k=>`<label><input type="checkbox" data-kind value="${k}" checked> ${kindIcon(k)} ${kindNames([k])}</label>`).join('')}</fieldset>`}]),
            audienceFields(scope),
            {type:'html',full:true,html:'<output class="seat-preview" aria-live="polite"></output>'+(seats?'':'<div data-unrouted></div>')},
            {name:'startAt',type:'datetime-local',full:true,label:t('dash.startDate')+' · '+label('immediate')},
            {name:'endAt',type:'datetime-local',full:true,label:label('due'),required:true},
            {name:'months',type:'select',label:label('every'),full:true,options:[0,1,3,6,12].map(n=>({value:n,label:n?n+' '+label('month'):label('once')}))},
            channels(),{type:'html',full:true,html:`<p class="cell-sub" data-info>${label(seats?'licenseInfo':'info')}</p>`}
          ],submitLabel:label('start')},(d,channel,audience)=>{
            const startAt=d.startAt?new Date(d.startAt):null,endAt=new Date(d.endAt),months=Number(d.months);
            const duration=endAt-(startAt||Date.now());
            if(duration<60000||duration>366*86400000) throw new Error(label('invalid'));
            return api(endpoint,{method:'POST',body:{...audience,months,channel,startAt,endAt,reviewBy:d.reviewBy,kinds:d.kinds}})
              .catch(err=>{if(err.message.includes('No eligible items'))throw new Error(label(seats?'noSeats':'noItems'));if(err.message.includes('overlapping schedule'))throw new Error(label('overlap'));if(err.message.includes('Invalid campaign interval')) throw new Error(label('invalid'));throw err;});
          });
          if(btn.dataset.v==='stop') return stopPlan(plan);
          try{
            const rows=await api(endpoint+'/'+id);
            report(rounds.find(r=>r.id===id),rows);
          }catch(err){toast(err.message,'error');}
        });
      }catch(err){failure(panel,err,load);}
    }
  }
  function receiptBadge(states,id){
    const s=states?.find(item=>item.id===id);
    if(!s)return '';
    const tone=s.disputedAt?'rose':s.ackAt?'emerald':'amber';
    const text=s.disputedAt?label('dispute'):s.ackAt?label('accepted'):t('ch.status.pending_approval');
    const when=s.disputedAt||s.ackAt;
    return `<div style="margin-top:5px;white-space:normal;font-family:var(--font,sans-serif)">
      <span class="pill pill-${tone}">${esc(text)}</span>
      ${when?`<div class="cell-sub">${esc(fmtDateTime(when))}</div>`:''}
      ${s.number?`<strong class="cell-sub">${esc(s.number)}</strong>`:''}</div>`;
  }
  return {mine,admin,label,receiptBadge};
})();
