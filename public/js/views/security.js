'use strict';
Views.security=async function(el){
  const names={sessions:t('v18.sessions'),failures:t('v120.failed.sign.ins'),
    signals:t('v120.review.signals'),mfa:t('v120.mfa.coverage')};
  const icons={sessions:'devices',failures:'key_off',signals:'policy',mfa:'verified_user'};
  const reasons={
    burst:t('v120.5.failures.for.one.account.in'),
    spread:t('v120.3.accounts.failing.from.one.ip'),
    locked:t('audit.title.auth_login_locked'),
    parallel:t('v120.active.sessions.from.3.ips'),
    bad_mfa:t('v120.invalid.mfa.code'),
    bad_password:t('v120.incorrect.password'),unknown_email:t('v120.unknown.account')
  };
  const date=v=>v?esc(fmtDateTime(v)):'—';
  const icon=k=>'<span class="ms" aria-hidden="true">'+k+'</span>';
  let tab='sessions',page=1,seq=0,timer,items=[];
  el.innerHTML=`<section class="sec19">
    <header><div>${icon('shield')}<div><h2>${esc(t('nav.security'))}</h2><small data-time></small></div></div>
      <button class="btn btn-outline" data-refresh>${icon('refresh')}${t('common.refresh')}</button></header>
    <div data-summary20></div><nav aria-label="${esc(t('nav.security'))}">${Object.keys(names).map(k=>`<button data-tab="${k}">${icon(icons[k])}<b>${names[k]}</b><strong>—</strong><small></small></button>`).join('')}</nav>
    <article><div class="sec-tools"><h3></h3>
      <input class="input" type="search" maxlength="120" placeholder="${t('v120.search.accounts.or.ips')}" aria-label="${t('common.search')}">
      <select class="input" data-days aria-label="${names.failures}" hidden><option value="1">${t('v120.last.24.hours')}</option><option value="7">${t('v120.last.7.days')}</option><option value="30">${t('rep.last30')}</option></select>
      <label hidden><input type="checkbox"> ${t('v120.mfa.off.only')}</label>
    </div><p data-hint></p><div data-list aria-live="polite"></div>
    <footer><small></small><button class="btn btn-outline" data-prev aria-label="${t('v120.previous')}">${icon('chevron_left')}</button><button class="btn btn-outline" data-next aria-label="${t('vf.next')}">${icon('chevron_right')}</button></footer></article></section>`;
  const root=el.querySelector('.sec19'),get=s=>root.querySelector(s);
  const search=get('[type=search]'),days=get('select'),missing=get('[type=checkbox]'),list=get('[data-list]');
  function row(r){
    const text=x=>esc(String(x||'—'));
    const cell=(a,b)=>`<div><b>${a}</b><small>${b}</small></div>`;
    const badge=(x,warn)=>`<span class="sec-tag ${warn?'warn':''}">${text(x)}</span>`;
    const identity=cell(text(r.username||r.email||r.ip),text(r.username?r.email:r.email?r.ip:'IP'));
    let content;
    if(tab==='sessions')content=identity+cell(text(r.ip),text(roleLabel(r.role)))+cell(date(r.at),t('lic.colExpires')+' · '+date(r.expires));
    if(tab==='failures')content=identity+cell(text(reasons[r.reason]||r.reason),text(r.method))+cell(date(r.at),'');
    if(tab==='signals')content=identity+cell(text(reasons[r.kind]),date(r.at))+badge(r.hits+' '+(r.kind==='parallel'?'IP':r.kind==='spread'?t('v120.accounts'):t('live.attempts')),true);
    if(tab==='mfa')content=identity+cell(text(roleLabel(r.role)),text(r.locked?reasons.locked:r.status))+badge(r.enabled?t('v120.mfa.on'):t('v120.mfa.off'),!r.enabled);
    return `<div class="sec-row">${content}${manage20(r,tab)}${r.agent?`<details><summary>${t('v120.browser.details')}</summary>${text(r.agent)}</details>`:''}</div>`;
  }
  async function load(){
    const id=++seq;
    root.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
    get('h3').textContent=names[tab];
    days.hidden=tab!=='failures';
    get('label').hidden=tab!=='mfa';
    get('[data-hint]').textContent={
      sessions:t('v120.valid.sessions.may.include.idle.devices'),
      failures:t('v120.includes.attempts.for.unknown.accounts'),
      signals:t('v120.review.these.patterns.in.context.shared'),
      mfa:t('v120.local.mfa.for.all.accounts.external')
    }[tab];
    list.textContent='…';
    get('footer').hidden=true;
    try{
      const d=await api('/dashboard/security?'+new URLSearchParams({tab,page,days:days.value,q:search.value,missing:missing.checked?'1':'0'}));
      if(id!==seq||!root.isConnected)return;
      if(page>1&&(page-1)*25>=d.total){page=1;return load();}
      security20(root,d);
      get('[data-time]').textContent=t('audit.verb.put')+' · '+fmtDateTime(d.updated);
      const notes={sessions:t('v120.users')+' · '+d.people,failures:days.selectedOptions[0].textContent,signals:t('v120.current.patterns'),mfa:d.accounts?Math.round(100*d.mfa/d.accounts)+'% · '+(d.accounts-d.mfa)+' '+t('v120.off'):'—'};
      for(const k of Object.keys(names)){
        const btn=get('[data-tab="'+k+'"]');
        btn.querySelector('strong').textContent=k==='mfa'?d.mfa+' / '+d.accounts:d[k];
        btn.querySelector('small').textContent=notes[k];
      }
      items=d.items;
      list.innerHTML=d.items.map(row).join('')||`<p class="sec-empty">${icon('fact_check')}${t('ops.noMatch')}</p>`;
      get('footer').hidden=!d.total;
      get('footer small').textContent=((page-1)*25+1)+'–'+Math.min(page*25,d.total)+' / '+d.total;
      get('[data-prev]').disabled=page===1;
      get('[data-next]').disabled=page*25>=d.total;
    }catch(e){if(id===seq)list.textContent=e.message;}
  }
  root.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;page=1;search.value='';load();});
  search.oninput=()=>{clearTimeout(timer);seq++;page=1;timer=setTimeout(()=>{if(root.isConnected)load();},300);};
  days.onchange=missing.onchange=()=>{page=1;load();};
  get('[data-prev]').onclick=()=>{page--;load();};
  get('[data-next]').onclick=()=>{page++;load();};
  list.onclick=async e=>{
    const b=e.target.closest('[data-command]');
    if(!b)return;
    const {command,id}=b.dataset,body={action:command,id};
    // Unlocking only gives access back, so it does not ask.
    if(command==='unlock'){
      b.disabled=true;
      if(await post20(body,'/dashboard/security'))await load();
      b.disabled=false;
      return;
    }
    const r=items.find(x=>String(x.id)===id);
    if(await confirmAction({end:'end',all:'endAll',lock:'lock'}[command],{name:r.username||r.email,
      sub:[r.username&&r.email,...(command==='end'?[r.ip,r.at&&fmtDateTime(r.at)]:[])],refresh:load,
      run:()=>api('/dashboard/security',{method:'POST',body})})){
      toast(t('common.save')+' ✓','success');
      await load();
    }
  };
  get('[data-refresh]').onclick=load;
  await load();
};
