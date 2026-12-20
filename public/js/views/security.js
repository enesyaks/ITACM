'use strict';
Views.security=async function(el){
  const L=(en,tr)=>i18nLang().startsWith('tr')?tr:en;
  const names={sessions:L('Active sessions','Aktif oturumlar'),failures:L('Failed sign-ins','Başarısız girişler'),
    signals:L('Review signals','Şüpheli hareketler'),mfa:L('MFA coverage','MFA durumu')};
  const icons={sessions:'devices',failures:'key_off',signals:'policy',mfa:'verified_user'};
  const reasons={
    burst:L('5+ failures for one account in 15 min','15 dk içinde aynı hesapta en az 5 başarısız giriş'),
    spread:L('3+ accounts failing from one IP in 15 min','15 dk içinde aynı IP’den en az 3 farklı hesapta başarısız giriş'),
    locked:L('Account locked','Hesap kilitli'),
    parallel:L('Active sessions from 3+ IPs','En az 3 farklı IP’den aktif oturum'),
    bad_mfa:L('Invalid MFA code','Geçersiz MFA kodu'),
    bad_password:L('Incorrect password','Hatalı parola'),unknown_email:L('Unknown account','Bilinmeyen hesap')
  };
  const date=v=>v?esc(fmtDateTime(v)):'—';
  const icon=k=>'<span class="ms" aria-hidden="true">'+k+'</span>';
  let tab='sessions',page=1,seq=0,timer;
  el.innerHTML=`<section class="sec19">
    <header><div>${icon('shield')}<div><h2>${esc(t('nav.security'))}</h2><small data-time></small></div></div>
      <button class="btn btn-outline" data-refresh>${icon('refresh')}${L('Refresh','Yenile')}</button></header>
    <nav aria-label="${esc(t('nav.security'))}">${Object.keys(names).map(k=>`<button data-tab="${k}">${icon(icons[k])}<b>${names[k]}</b><strong>—</strong><small></small></button>`).join('')}</nav>
    <article><div class="sec-tools"><h3></h3>
      <input class="input" type="search" maxlength="120" placeholder="${L('Search accounts or IPs','Hesap veya IP ara')}" aria-label="${L('Search','Ara')}">
      <select class="input" data-days aria-label="${names.failures}" hidden><option value="1">${L('Last 24 hours','Son 24 saat')}</option><option value="7">${L('Last 7 days','Son 7 gün')}</option><option value="30">${L('Last 30 days','Son 30 gün')}</option></select>
      <label hidden><input type="checkbox"> ${L('MFA off only','Yalnızca MFA kapalı')}</label>
    </div><p data-hint></p><div data-list aria-live="polite"></div>
    <footer><small></small><button class="btn btn-outline" data-prev aria-label="${L('Previous','Önceki')}">${icon('chevron_left')}</button><button class="btn btn-outline" data-next aria-label="${L('Next','Sonraki')}">${icon('chevron_right')}</button></footer></article></section>`;
  const root=el.querySelector('.sec19'),get=s=>root.querySelector(s);
  const search=get('[type=search]'),days=get('select'),missing=get('[type=checkbox]'),list=get('[data-list]');
  function row(r){
    const text=x=>esc(String(x||'—'));
    const cell=(a,b)=>`<div><b>${a}</b><small>${b}</small></div>`;
    const badge=(x,warn)=>`<span class="sec-tag ${warn?'warn':''}">${text(x)}</span>`;
    const identity=cell(text(r.username||r.email||r.ip),text(r.username?r.email:r.email?r.ip:'IP'));
    let content;
    if(tab==='sessions')content=identity+cell(text(r.ip),text(r.role))+cell(date(r.at),L('Expires','Bitiş')+' · '+date(r.expires));
    if(tab==='failures')content=identity+cell(text(reasons[r.reason]||r.reason),text(r.method))+cell(date(r.at),'');
    if(tab==='signals')content=identity+cell(text(reasons[r.kind]),date(r.at))+badge(r.hits+' '+(r.kind==='parallel'?'IP':r.kind==='spread'?L('accounts','hesap'):L('attempts','deneme')),true);
    if(tab==='mfa')content=identity+cell(text(r.role),text(r.locked?reasons.locked:r.status))+badge(r.enabled?L('MFA on','MFA açık'):L('MFA off','MFA kapalı'),!r.enabled);
    return `<div class="sec-row">${content}${r.agent?`<details><summary>${L('Browser details','Tarayıcı ayrıntıları')}</summary>${text(r.agent)}</details>`:''}</div>`;
  }
  async function load(){
    const id=++seq;
    root.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));
    get('h3').textContent=names[tab];
    days.hidden=tab!=='failures';
    get('label').hidden=tab!=='mfa';
    get('[data-hint]').textContent={
      sessions:L('Valid sessions may include idle devices.','Geçerli oturumlar, o anda kullanılmayan cihazları da içerebilir.'),
      failures:L('Includes attempts for unknown accounts.','Kayıtlı olmayan hesaplarla yapılan denemeler de dahildir.'),
      signals:L('Review these patterns in context. Shared networks and VPNs can trigger alerts.','Bu işaretleri inceleyin. Ortak ağlar ve VPN kullanımı da uyarı oluşturabilir.'),
      mfa:L('Local MFA for all accounts. External provider policies are not included.','Tüm hesapların yerel MFA durumu. Harici kimlik sağlayıcının politikaları dahil değildir.')
    }[tab];
    list.textContent='…';
    get('footer').hidden=true;
    try{
      const d=await api('/dashboard/security?'+new URLSearchParams({tab,page,days:days.value,q:search.value,missing:missing.checked?'1':'0'}));
      if(id!==seq||!root.isConnected)return;
      if(page>1&&(page-1)*25>=d.total){page=1;return load();}
      get('[data-time]').textContent=L('Updated','Güncellendi')+' · '+fmtDateTime(d.updated);
      const notes={sessions:d.people+L(' users',' kullanıcı'),failures:days.selectedOptions[0].textContent,signals:L('Current patterns','Güncel işaretler'),mfa:d.accounts?Math.round(100*d.mfa/d.accounts)+'% · '+(d.accounts-d.mfa)+L(' off',' kapalı'):'—'};
      for(const k of Object.keys(names)){
        const btn=get('[data-tab="'+k+'"]');
        btn.querySelector('strong').textContent=k==='mfa'?d.mfa+' / '+d.accounts:d[k];
        btn.querySelector('small').textContent=notes[k];
      }
      list.innerHTML=d.items.map(row).join('')||`<p class="sec-empty">${icon('fact_check')}${L('No matching records','Eşleşen kayıt yok')}</p>`;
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
  get('[data-refresh]').onclick=load;
  await load();
};
