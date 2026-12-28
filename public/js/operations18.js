'use strict';
const ui18=k=>esc(t('v18.'+k));
function openSaleForm(x,info,done){
  const required=info.mandatory;
  const available=info.chain.length>0;
  const date=new Date();
  const today=new Date(date-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
  openModal({title:t('hw.sellTitle'),wide:true,stack:true,body:`
    <form id="sale18" class="flow18">
      <div class="head18"><span class="ms">sell</span><div><b>${esc(x.assetTag)} · ${esc([x.brand,x.model].filter(Boolean).join(' '))}</b>
      <small>${esc(x.currentEmployeeName||info.status)}</small></div></div>
      ${info.status==='Assigned'?`<p class="cell-sub">${esc(t('hw.sellHintAssigned'))}</p>`:''}
      <div class="pair18">
      <label class="choice18"><input type="radio" name="saleMode" value="approval" ${available?'checked':'disabled'}>
      <span>${ui18('route')}<small>${available?esc(info.chain.join(' → ')):ui18('noManager')}</small></span></label>
      <label class="choice18"><input type="radio" name="saleMode" value="direct" ${required?'disabled':available?'':'checked'}>
      <span>${ui18('direct')}<small>${ui18(required?'mandatory':'instant')}</small></span></label>
      </div>
      <div class="pair18">
        <label>${esc(t('hw.saleBuyer'))} *<input required maxlength="120" name="buyer"></label>
        <label>${esc(t('hw.saleDate'))} *<input type="date" required name="date" value="${today}" max="${today}"></label>
        <label>${esc(t('hw.salePrice'))} *<input name="price" type="number" required min="0" max="999999999999" step="0.01" inputmode="decimal"></label>
        <label>${esc(t('hw.saleCurrency'))}<select name="currency">${currencyOptionsForSelect(appCurrency()).map(c=>`<option value="${esc(c.value||c)}" ${(c.value||c)===appCurrency()?'selected':''}>${esc(c.label||c)}</option>`).join('')}</select></label>
      </div>
      <label>${esc(t('hw.saleNote'))}<textarea name="note" rows="2" maxlength="500"></textarea></label>
    </form>`,
    foot:`<button data-close class="btn btn-outline">${esc(t('common.cancel'))}</button><button form="sale18" class="btn btn-primary" data-sell></button>`,
    onMount(o){
      const f=o.querySelector('form'),btn=o.querySelector('[data-sell]');
      function paint(){
        btn.disabled=!f.elements.saleMode.value;
        btn.textContent=t(f.elements.saleMode.value==='direct'?'v18.direct':'v18.route');
      }
      paint();f.onchange=paint;
      f.onsubmit=async e=>{
        e.preventDefault();
        if(f.inert||btn.disabled)return;
        const {saleMode,price,currency,...sale}=Object.fromEntries(new FormData(f));
        if(!sale.buyer.trim())return toast(t('hw.saleBuyer'),'error');
        const send=()=>api('/assets/'+x.id,{method:'PUT',body:{status:'Sold',saleMode,saleSnapshot:{status:info.status,holder:info.holder},sale:{...sale,price:`${Number(price).toFixed(2)} ${currency}`}}});
        btn.disabled=f.inert=true;
        try{
          const r=saleMode==='direct'?await confirmAction('sell',{
            name:[x.assetTag,[x.brand,x.model].filter(Boolean).join(' ')].filter(Boolean).join(' · '),sub:x.currentEmployeeName,
            rows:[[t('hw.saleBuyer'),sale.buyer],[t('hw.salePrice'),fmtMoney(price,currency)],[t('hw.saleDate'),fmtDate(sale.date)]],
            show:info.status==='Assigned'?[1,2]:[1],refresh:()=>{closeModal();done();},run:send,
          }):await send();
          if(!r)return;
          closeModal();toast(t(r.pendingApproval?'hw.soldPending':'hw.soldOk'),'success');done();
        }catch(err){toast(err.message,'error');}
        finally{btn.disabled=f.inert=false;}
      };
    }});
}

/** "Chrome · macOS" out of a user agent; empty when it says neither. */
function browserName(agent){
  const known=list=>list.find(([mark])=>String(agent||'').includes(mark))?.[1];
  return [known([['Edg/','Edge'],['OPR/','Opera'],['Firefox/','Firefox'],['Chrome/','Chrome'],['Safari/','Safari']]),
    known([['iPhone','iPhone'],['iPad','iPad'],['Android','Android'],['Mac OS','macOS'],['Windows','Windows'],['Linux','Linux']])].filter(Boolean).join(' · ');
}

async function account18(host){
  const path='/auth/devices';
  try{
    const {sessions,publicKey}=await api(path);
    host.innerHTML=`<div class="head18"><span class="ms">shield</span><b>${ui18('sessions')} · ${sessions.length}</b></div>
      <div data-push></div>${sessions.map(r=>`<div class="line18"><div><b>${esc(r.ip||'—')}</b> · ${esc(fmtDateTime(r.timestamp))}
        <small>${esc(r.agent||'—')}</small></div>${r.current?`<span class="pill pill-emerald">${ui18('current')}</span>`:`<button class="btn btn-outline" data-end="${esc(r.id)}">${ui18('end')}</button>`}</div>`).join('')}`;
    host.querySelectorAll('[data-end]').forEach(b=>b.onclick=async()=>{
      const r=sessions.find(x=>x.id===b.dataset.end);
      if(await confirmAction('endMine',{name:browserName(r.agent)||t('v18.sessions'),sub:[r.ip,fmtDateTime(r.timestamp)],refresh:()=>account18(host),
        run:()=>api(path,{method:'POST',body:{action:'revoke',id:r.id}})}))await account18(host);
    });
    if(!window.isSecureContext||!('PushManager' in window)||!('serviceWorker' in navigator))return;
    const reg=await navigator.serviceWorker.ready;
    const sub=sessions.some(s=>s.current && s.subscribed) && await reg.pushManager.getSubscription();
    const btn=document.createElement('button');
    btn.className='btn btn-outline';btn.type='button';
    btn.textContent=t(sub?'v18.pushOff':'v18.pushOn');
    host.querySelector('[data-push]').append(btn);
    btn.onclick=async()=>{
      btn.disabled=true;
      let fresh;
      try{
        if(sub){
          await sub.unsubscribe();
          await api(path,{method:'POST',body:{action:'unsubscribe'}});
        }else{
          if(await Notification.requestPermission()!=='granted')throw Error(t('common.forbidden'));
          fresh=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
          await api(path,{method:'POST',body:{subscription:fresh.toJSON()}});
        }
        await account18(host);
      }catch(e){if(fresh)await fresh.unsubscribe();toast(e.message,'error');btn.disabled=false;}
    };
  }catch(e){host.textContent=e.message;}
}

function schedules18(el){
  if(!Auth.canIam('report_schedule','manage')||!Auth.canIam('report','read')||!Auth.canIam('report','export'))return;
  const section=document.createElement('details');
  section.className='card card-pad flow18';
  el.querySelector('#rep-panel-ready').prepend(section);
  const names={assets:'rep.inventory.t',tickets:'nav.tickets',stock:'rep.low-stock.t',warranty:'ops.warranty',licenses:'page.licenses.title',repairs:'nav.maintenance',handover:'nav.handover',backup:'storage.title'};
  const path='/dashboard/schedules';
  section.innerHTML=`<summary>${ui18('schedules')}</summary><p class="cell-sub">${esc(Auth.profile.email)} · UTC</p>
    <form class="pair18"><select aria-label="${esc(t('nav.reports'))}" name="report">${Object.entries(names).map(([k,v])=>`<option value="${k}">${esc(t(v))}</option>`).join('')}</select>
    <select name="format" aria-label="${esc(t('common.format'))}"><option value="pdf">PDF</option><option value="xlsx">Excel</option></select>
    <select name="frequency" aria-label="${ui18('schedules')}"><option value="daily">${esc(t('int.ldap.sched.daily'))}</option><option value="weekly">${ui18('weekly')}</option></select>
    <select name="hour" aria-label="UTC">${Array.from({length:24},(_,i)=>`<option value="${i}" ${i===9?'selected':''}>${String(i).padStart(2,'0')}:00 UTC</option>`).join('')}</select>
    <button class="btn btn-primary">${esc(t('common.add'))}</button></form><div data-list18></div>`;
  let rows=[];
  async function load(){
    rows=await api(path);
    section.querySelector('[data-list18]').innerHTML=rows.map(r=>`<div class="line18"><div><b>${esc(t(names[r.report]))} · ${esc(r.format.toUpperCase())}</b>
      <small>${esc(t(r.frequency==='weekly'?'v18.weekly':'int.ldap.sched.daily'))} · ${esc(fmtDateTime(r.next_at))} · ${esc(t(({failed:'live.failed',running:'backup.running',done:'common.done'})[r.last_state]||'live.queued'))}</small></div>
      <button class="btn btn-outline" data-del="${esc(r.id)}">${esc(t('common.delete'))}</button></div>`).join('');
  }
  section.ontoggle=()=>{if(section.open)load().catch(e=>toast(e.message,'error'));};
  section.querySelector('form').onsubmit=async e=>{
    e.preventDefault();const body=Object.fromEntries(new FormData(e.target));body.hour=Number(body.hour);
    try{await api(path,{method:'POST',body});await load();}catch(err){toast(err.message,'error');}
  };
  section.onclick=async e=>{
    const id=e.target.dataset.del;
    const r=id&&rows.find(x=>String(x.id)===id);
    if(!r)return;
    const reload=()=>load().catch(err=>toast(err.message,'error'));
    if(await confirmAction('report',{name:t(names[r.report]),sub:[t(r.frequency==='weekly'?'v18.weekly':'int.ldap.sched.daily'),r.format.toUpperCase()],refresh:reload,
      run:()=>api(path+'/'+id,{method:'DELETE'})}))await reload();
  };
}
function workload18(el){
  const section=el.querySelector('#team18');
  if(!section)return;
  section.ontoggle=async()=>{
    if(!section.open)return;
    const slot=section.querySelector('div');
    slot.textContent=t('common.loading');
    try{
      const rows=await api('/tickets/workload');
      const max=Math.max(1,...rows.map(r=>r.total));
      slot.innerHTML=rows.map(r=>`<div class="line18"><b>${esc(r.name||t('tk.unassigned'))}</b><progress max="${max}" value="${r.total}"></progress>
      <span>${r.total} · ${ui18('late')} ${r.overdue}</span></div>`).join('')||esc(t('common.noResults'));
    }catch(e){slot.textContent=e.message;}
  };
}
if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('/sw.js').catch(()=>{});
