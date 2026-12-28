function storageTitle(){
  return t('storage.title');
}
Views.storage=async function(el,params={},polls=0){
  const owner=Auth.profile?.role==='Owner';
  const size=n=>{
    const unit=Math.max(0,Math.min(4,Math.floor(Math.log(n||1)/Math.log(1024))));
    return (n/1024**unit).toLocaleString(i18nLang(),{maximumFractionDigits:1})+' '+['B','KiB','MiB','GiB','TiB'][unit];
  };
  const d=await api('/storage');
  if(location.hash.split('?')[0]!=='#/storage')return;
  const {volume:v,scan:s,backups:b,policy,history}=d;
  const usage=v.percent>=90?'critical':v.percent>=80?'warning':'normal';
  const date=n=>esc(new Date(n).toLocaleString(i18nLang(),{dateStyle:'medium',timeStyle:'short'}));
  const names={handover:t('imp.handovers'),ticket:t('storage.tickets'),maintenance:t('rep.kpiRepairs'),kb:t('storage.kb'),contract:t('providers.tabContracts'),license:t('crb.src.licenses'),provider:t('providers.tabProviders'),other:t('mtk.other')};
  const months=new Map(history.map(h=>[h.day.slice(0,7),h.bytes]));
  const first=history.at(-31)||history[0],last=history.at(-1);
  const days=last?(Date.parse(last.day)-Date.parse(first.day))/86400000:0;
  const growth=days>=7?(last.bytes-first.bytes)/days:0;
  const root=document.createElement('div');
  root.className='sh-center';
  const card=(icon,title,value,hint)=>`<article><span class="ms">${icon}</span><h3>${title}</h3><strong>${value}</strong><small>${hint}</small></article>`;
  root.innerHTML=`<header class="sh-cover ${usage}">
    <div><h2>${storageTitle()}</h2><p>${t('storage.volume')}</p>
    <strong>${size(v.free)} ${t('storage.free')}</strong>
    <progress aria-label="${esc(t('storage.disk'))}" max="100" value="${v.percent}"></progress>
    <div class="sh-line"><span><bdi>${size(v.total-v.free)}</bdi> / <bdi>${size(v.total)}</bdi></span><b>${v.percent}%</b></div></div>
    <aside><span class="ms">${v.percent>=80?'warning':'monitor_heart'}</span>
    <b>${v.percent>=90?t('storage.critical'):v.percent>=80?t('storage.low'):t('storage.normal')}</b>
    <small>${t('storage.alerts')}</small></aside></header>
    <div class="sh-health">
      <span><i class="ms">check_circle</i> PostgreSQL · ${d.runtime.dbMs} ms</span>
      <span>${t('storage.pending')} · ${d.runtime.queue}</span>
      <span>API RAM · ${size(d.runtime.rss)}</span>
      <span>${t('storage.uptime')} · ${Math.floor(d.runtime.minutes/60)} ${t('tk.hoursShort')} ${d.runtime.minutes%60} ${t('storage.minute')}</span>
    </div>
    <div class="rc-center" data-recovery></div>
    <div class="sh-stats">
    ${card('database',t('storage.db'),size(d.db.bytes),t('storage.includes'))}
    ${card('history',t('storage.audit'),size(d.db.audit),t('storage.keep'))}
    ${card('folder_open',t('audit.srcDocuments'),s?size(s.bytes):'—',s?s.count+' '+ t('storage.files'):t('storage.scanning'))}
    ${card('backup',t('storage.backups'),size(b.size),b.enabled?t('storage.scheduled')+' '+b.keep:t('storage.off'))}
    </div><div class="sh-grid"><section>
    <div class="sh-line"><h3>${t('storage.archive')}</h3>
    ${owner?`<button class="btn btn-primary" data-scan><span class="ms">radar</span>${t('storage.scan')}</button>`:''}</div>
    <p>${s?date(s.at):t('storage.scanHint')}</p>
    ${s?Object.entries(s.groups).sort((a,b)=>b[1]-a[1]).map(([k,n])=>`<div class="sh-line"><span>${esc(names[k])}</span><b>${size(n)}</b></div><progress aria-label="${esc(names[k])}" value="${n}" max="${s.bytes||1}"></progress>`).join(''):''}
    ${s?`<details><summary>${t('storage.orphans')} · ${s.orphanCount} · ${size(s.orphanBytes)}</summary>
    <p>${t('storage.orphanHint')}</p>${s.orphans.map(f=>`<small>${esc(f)}</small>`).join('')}</details>`:''}
    <hr><h3>${t('storage.latest')}</h3>
    <p>${b.latest?date(b.latest):t('storage.incomplete')}</p>
    </section><section><h3>${t('storage.monthly')}</h3>
    <p>${growth>0?t('storage.remaining')+' · '+Math.ceil(v.free/growth):t('storage.forecast')}</p>
    ${[...months].slice(-12).map(([m,n])=>`<div class="sh-line"><span>${esc(m)}</span><b>${size(n)}</b></div><progress aria-label="${esc(m)}" max="${Math.max(...months.values(),v.total,1)}" value="${n}"></progress>`).join('')}
    ${months.size<2?`<aside class="sh-note"><span class="ms">calendar_month</span>${t('storage.snapshots')}</aside>`:''}
    </section></div>
    ${owner?'<div data-backup></div>':''}
    <form data-cleanup><h3>${t('storage.retention')}</h3>
    <p>${t('storage.policy')}</p>
    <div class="sh-fields">${[['read_days',t('storage.read')],['unread_days',t('storage.unread')],['mail_days',t('storage.mail')]].map(([k,title])=>`<label>${title}<input name="${k}" type="number" min="7" max="${k==='unread_days'?730:365}" required value="${policy[k]}" ${owner?'':'disabled'}></label>`).join('')}
    ${owner?`<button class="btn btn-primary">${esc(t('common.save'))}</button>`:''}</div></form>`;
  el.replaceChildren(root);
  mountRecovery(root.querySelector('[data-recovery]'),owner,size,date);
  if(owner)mountBackupSettings(root.querySelector('[data-backup]'));
  if(!s&&d.scanning&&polls<3)setTimeout(()=>{
    if(root.isConnected&&!root.querySelector('[data-dirty]')&&!root.contains(document.activeElement))Views.storage(el,params,polls+1).catch(e=>toast(e.message,'error'));
  },3000);
  async function submit(btn,url,method,body){
    const original=btn.innerHTML;
    btn.textContent=url==='scan'?t('storage.scanning'):t('storage.saving');
    btn.disabled=true;btn.setAttribute('aria-busy','true');
    try{
      await api('/storage/'+url,{method,body});
      if(root.isConnected){toast(t('common.done'),'success');await Views.storage(el);}
    }catch(e){toast(e.message,'error');}
    finally{btn.innerHTML=original;btn.disabled=false;btn.removeAttribute('aria-busy');}
  }
  root.querySelector('[data-scan]')?.addEventListener('click',e=>submit(e.currentTarget,'scan','POST',{}));
  root.querySelector('[data-cleanup]').onsubmit=e=>{
    e.preventDefault();
    const data=Object.fromEntries([...new FormData(e.target)].map(([k,v])=>[k,Number(v)]));
    if(data.unread_days<data.read_days)return toast(t('storage.invalid'),'error');
    submit(e.target.querySelector('button'),'policy','PUT',data);
  };
};
