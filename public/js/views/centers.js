'use strict';
const icon20=name=>`<span class="ms" aria-hidden="true">${name}</span>`;
function head20(icon,title,sub,buttons=''){
  return `<header class="pagehead20"><div>${icon20(icon)}<div><h2>${esc(title)}</h2><small>${esc(sub)}</small></div></div>${buttons}</header>`;
}
function save20(file,blob){
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=file;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
function calendarFile20(events,labels,days){
  const stamp=d=>d.toISOString().replace(/[-:]/g,'').replace(/\.\d+Z/,'Z');
  const clean=s=>String(s).replace(/[\\;,]/g,c=>'\\'+c).replace(/[\r\n]+/g,'\\n');
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//ITACM//IT Calendar//EN'];
  for(const e of events){
    lines.push('BEGIN:VEVENT','UID:'+e.kind+'-'+e.id+'@itacm','DTSTAMP:'+stamp(new Date()),
      'DTSTART;VALUE=DATE:'+e.day.replaceAll('-',''),'SUMMARY:'+clean(labels[e.kind]+' · '+e.title));
    if(days)lines.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:ITACM','TRIGGER:-P'+days+'D','END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  const encoder=new TextEncoder();
  return lines.map(line=>{
    let out='',size=0;
    for(const char of line){
      const length=encoder.encode(char).length;
      if(size+length>74){out+='\r\n ';size=1;}
      size+=length;out+=char;
    }
    return out;
  }).join('\r\n')+'\r\n';
}
Views.calendar=async function(el){
  const lang=i18nLang(),labels={onboard:t('ops.onboard'),offboard:t('ops.offboard'),warranty:t('po.warranty'),contract:t('lic.contract'),license:t('lic.f.secLicense'),maintenance:t('tk.work.maintenance'),campaign:t('v120.verification.deadline'),delivery:t('v120.delivery')};
  const date=d=>new Date(d+'T12:00:00'),plus=(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n,12);
  const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const today=iso(new Date()),monday=d=>plus(d,-((d.getDay()+6)%7));
  let focus=date(today),mode='month',events=[],seq=0;
  const options=(values,any)=>[any,...values].map((x,i)=>`<option value="${i?esc(x):''}">${esc(x)}</option>`).join('');
  const kinds=Object.keys(labels),prefKey='itacm:calendar:hidden:'+Auth.profile.uid;
  const hidden=new Set();
  try{
    const saved=JSON.parse(localStorage.getItem(prefKey));
    if(Array.isArray(saved))for(const k of saved)if(kinds.includes(k))hidden.add(k);
  }catch{/* Storage may be unavailable in private browsing. */}
  const canPlan=hasAllIam([['asset','read'],['maintenance','read'],['maintenance','create']]);
  el.innerHTML=`<section class="center20">${head20('calendar_month',t('nav.calendar'),t('v120.people.equipment.and.deadlines'),canPlan?`<button class="btn" data-plan>＋ ${labels.maintenance}</button>`:'')}
    <div class="tools20"><button type="button" class="btn btn-outline" data-toggle-kinds aria-expanded="false" aria-controls="calendar-kinds">${icon20('tune')} <span data-kind-summary></span> ${icon20('expand_more')}</button>
    <select data-company class="input" aria-label="${t('co.colName')}"></select><select data-department class="input" aria-label="${t('ws.unit')}"></select>
    <button data-export class="btn btn-outline">${icon20('download')} ICS</button></div>
    <section class="panel20 calendar-kinds" id="calendar-kinds" hidden>
      <div class="tools20"><h3>${t('calendar.visible')}</h3>
        <button type="button" data-all-kinds class="btn btn-outline">${t('v120.all.events')}</button></div>
      <div class="kind-options">${kinds.map(k=>`<label class="event20 ${k}"><input type="checkbox" data-kind="${k}" ${hidden.has(k)?'':'checked'}>${esc(labels[k])}</label>`).join('')}</div>
    </section>
    <article class="panel20"><div class="tools20"><button data-move="-1" aria-label="${t('v120.previous')}" class="btn btn-outline">‹</button>
    <button data-move="0" class="btn btn-outline">${t('desk.today')}</button><button data-move="1" aria-label="${t('vf.next')}" class="btn btn-outline">›</button><h3></h3>
    <div>${[['day',t('v120.day')],['week',t('v120.week')],['month',t('v120.month')]].map(([k,v])=>`<button class="btn btn-outline" data-mode="${k}">${v}</button>`).join('')}</div></div>
    <div data-grid></div><div data-agenda></div></article></section>`;
  const root=el.querySelector('.center20'),get=s=>root.querySelector(s),grid=get('[data-grid]'),agenda=get('[data-agenda]');
  const filters=['company','department'];
  const valuesFor=(event,key)=>key==='department' && event.departments?.length ? event.departments : [event[key]];
  const filtered=()=>events.filter(event=>!hidden.has(event.kind)&&filters.every(key=>{
    const selected=get('[data-'+key+']').value;
    return !selected || valuesFor(event,key).includes(selected);
  }));
  function draw(){
    const rows=filtered(),first=mode==='month'?new Date(focus.getFullYear(),focus.getMonth(),1,12):mode==='week'?monday(focus):focus;
    const count=mode==='month'?new Date(first.getFullYear(),first.getMonth()+1,0).getDate():mode==='week'?7:1;
    get('[data-kind-summary]').textContent=hidden.size
      ? t('calendar.visible')+' · '+(kinds.length-hidden.size)+'/'+kinds.length : t('v120.all.events');
    get('[data-all-kinds]').disabled=!hidden.size;
    get('[data-export]').disabled=!rows.length;
    get('article h3').textContent=mode==='month'?first.toLocaleDateString(lang,{month:'long',year:'numeric'}):first.toLocaleDateString(lang)+(count>1?' – '+plus(first,6).toLocaleDateString(lang):'');
    grid.className='grid20';
    grid.innerHTML=mode==='day'?'':Array.from({length:7},(_,i)=>`<small>${plus(monday(first),i).toLocaleDateString(lang,{weekday:'short'})}</small>`).join('')+
      Array.from({length:count},(_,i)=>{
        const d=iso(plus(first,i)),items=rows.filter(e=>e.day===d);
        return `<button data-day="${d}" aria-label="${d} · ${items.length}" class="${d===today?'today':''}" style="${i?'':'grid-column-start:'+((first.getDay()+6)%7+1)}">${plus(first,i).getDate()}<div>${items.slice(0,2).map(e=>`<span class="event20 ${e.kind}">${esc(e.title)}</span>`).join('')}${items.length>2?'<small>+'+(items.length-2)+'</small>':''}</div></button>`;
      }).join('');
    const url=e=>({warranty:'#/assets?search='+encodeURIComponent(e.ref),maintenance:'#/assets?search='+encodeURIComponent(e.ref),contract:'#/providers?tab=contracts&contractId='+e.id,license:'#/licenses?open='+e.id,delivery:'#/purchases?open='+e.id,campaign:'#/handover?verification=1',onboard:'#/dashboard?hrRequest='+e.id,offboard:'#/dashboard?hrRequest='+e.id})[e.kind];
    agenda.innerHTML=`<h3>${t('v120.agenda')} · ${rows.length}</h3>`+rows.map(e=>`<a class="item20" href="${esc(url(e))}"><b>${date(e.day).toLocaleDateString(lang,{day:'numeric',month:'short'})}</b><span class="event20 ${e.kind}">${labels[e.kind]}</span><div><b>${esc(e.title)}</b><small>${esc([e.company,e.department].filter(Boolean).join(' · '))}</small></div>${icon20('arrow_outward')}</a>`).join('')+(rows.length?'':t('v120.no.events.in.this.range'));
  }
  async function load(){
    const id=++seq,first=mode==='month'?new Date(focus.getFullYear(),focus.getMonth(),1,12):mode==='week'?monday(focus):focus;
    const last=mode==='month'?new Date(first.getFullYear(),first.getMonth()+1,0,12):mode==='week'?plus(first,6):first;
    root.querySelectorAll('[data-mode]').forEach(b=>{b.classList.toggle('btn-primary',b.dataset.mode===mode);b.classList.toggle('btn-outline',b.dataset.mode!==mode);});
    events=[];draw();
    try{
      const data=await api('/dashboard/calendar?start='+iso(first)+'&end='+iso(last));
      if(id!==seq)return;
      events=data;
      for(const key of filters){
        const f=get('[data-'+key+']'),value=f.value;
        f.innerHTML=options([...new Set([value,...data.flatMap(e=>valuesFor(e,key))].filter(Boolean))].sort(),key==='company'?t('co.allCompanies'):t('vf.all'));
        f.value=value;
      }
      draw();
    }catch(e){if(id===seq)agenda.textContent=e.message;}
  }
  const toggle=get('[data-toggle-kinds]'),picker=get('#calendar-kinds');
  toggle.onclick=()=>{
    picker.hidden=!picker.hidden;
    toggle.setAttribute('aria-expanded',String(!picker.hidden));
  };
  picker.onkeydown=e=>{if(e.key==='Escape'){toggle.click();toggle.focus();}};
  function saveKinds(){
    try{localStorage.setItem(prefKey,JSON.stringify([...hidden]));}catch{/* Session only. */}
    draw();
  }
  get('[data-all-kinds]').onclick=()=>{
    hidden.clear();
    picker.querySelectorAll('[data-kind]').forEach(box=>box.checked=true);
    saveKinds();
  };
  root.onchange=e=>{
    const k=e.target.dataset.kind;
    if(!k)return draw();
    if(e.target.checked)hidden.delete(k);else hidden.add(k);
    saveKinds();
  };
  root.onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    const {mode:m,day,move}=b.dataset;
    if(day){focus=date(day);mode='day';}
    else if(m)mode=m;
    else if(move!==undefined)focus=+move===0?date(today):mode==='month'?new Date(focus.getFullYear(),focus.getMonth()+Number(move),1,12):plus(focus,Number(move)*(mode==='week'?7:1));
    else return;
    load();
  };
  get('[data-plan]')?.addEventListener('click',()=>formModal({title:labels.maintenance,fields:[
    {name:'tag',label:t('asset.f.assetTag'),required:true},{name:'title',label:t('v120.work'),required:true},{name:'day',type:'date',label:t('hr.eventDate'),required:true,value:iso(focus)}],
    onSubmit:async body=>{await api('/dashboard/calendar',{method:'POST',body});toast(t('calendar.planSaved'),'success');focus=date(body.day);await load();}}));
  get('[data-export]').onclick=()=>formModal({title:'Outlook · Google Calendar',fields:[{name:'days',label:t('v120.reminder.in.days.before.event.0'),type:'number',value:1}],onSubmit:async d=>{
    if(!Number.isInteger(+d.days)||+d.days<0||+d.days>90)throw Error('0–90');
    save20('itacm.ics',new Blob([calendarFile20(filtered(),labels,+d.days)],{type:'text/calendar'}));
  }});
  await load();
};
const policy20=()=>api('/dashboard/policy');
const post20=async(body,url='/dashboard/policy')=>{
  try{await api(url,{method:'POST',body});toast(t('common.save')+' ✓','success');return true;}
  catch(e){toast(e.message,'error');return false;}
};
function enhanceApprovals20(el,pending,mine){
  const own=Auth.profile.role==='Owner',late=pending.filter(r=>Date.now()-Date.parse(r.createdAt)>7*86400000);
  const cards=[...el.children].filter(x=>x.querySelector('.table-wrap'));
  cards.forEach(c=>c.classList.add('approval20'));
  const box=document.createElement('section');box.className='center20';
  box.innerHTML=`<div class="metrics20">${[[t('v120.waiting'),pending.length],[t('v120.over.7.days'),late.length],[t('v120.my.requests'),mine.length]].map(([name,n],i)=>`<button data-view="${i}">${name}<strong>${n}</strong></button>`).join('')}</div>
    <div class="tools20"><input class="input" type="search" placeholder="${t('v120.find.a.request')}" aria-label="${t('common.search')}">
    <button class="btn btn-outline" data-view="3">${t('tk.assetShowAll')}</button>
    ${own?`<button class="btn btn-outline" data-rules>${icon20('account_tree')}${t('v120.purchase.rules')}</button>`:''}</div>`;
  box.classList.add('approval-tools20');
  el.insertBefore(box,cards[0]||null);
  let mode='3';
  const apply=()=>{
    const q=box.querySelector('input').value.toLocaleLowerCase(i18nLang());
    cards.forEach((c,i)=>{
      c.hidden=mode!=='3'&&(i===0?mode==='2':mode!=='2');
      c.querySelectorAll('tr[data-open]').forEach(r=>r.hidden=!r.textContent.toLocaleLowerCase(i18nLang()).includes(q)||(mode==='1'&&!late.some(a=>a.id===r.dataset.open)));
    });
    box.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.view)));
  };
  box.querySelector('input').oninput=apply;
  apply();
  box.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{mode=b.dataset.view;apply();});
  if(own)box.querySelector('[data-rules]').onclick=async()=>{
    const p=await policy20();
    formModal({title:t('v120.after.manager.approval'),fields:[
      {type:'html',full:true,html:p.rules.map(r=>`<div class="tools20">${esc(r.department||'*')} · ≥ ${esc(r.amount)} ${esc(r.currency)} → ${esc(r.name)}<button type="button" class="btn btn-outline" data-remove="${esc(r.id)}">${icon20('delete')}</button></div>`).join('')},
      {name:'employee',type:'employeeSearch',label:t('v120.additional.approver'),required:true,full:true},
      {name:'department',type:'select',options:['',...(AppConfig.departments||[])],label:t('v120.department.blank.all')},
      {name:'amount',type:'number',value:0,required:true,label:t('v120.minimum.amount')},
      {name:'currency',type:'select',options:Intl.supportedValuesOf('currency'),value:appCurrency(),required:true,label:t('v120.currency.code')}],
      onMount:o=>{o.querySelector('[name=amount]').step='0.01';o.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{
        const r=p.rules.find(x=>String(x.id)===b.dataset.remove),gone=()=>b.parentElement.remove();
        if(await confirmAction('rule',{name:r.name,sub:[r.department||t('v120.department.blank.all'),'≥ '+fmtMoney(r.amount,r.currency)],refresh:gone,
          run:()=>api('/dashboard/policy',{method:'POST',body:{action:'remove',id:r.id}})})){toast(t('common.save')+' ✓','success');gone();}
      });},
      onSubmit:d=>api('/dashboard/policy',{method:'POST',body:{...d,action:'rule'}})});
  };
}
Views.executive=async function(el){
  const own=Auth.profile.role==='Owner';
  const [d,p]=await Promise.all([api('/dashboard/executive'),own?policy20():null]);
  const a=d.totals,money=(x,c=a.currency)=>Number(x).toLocaleString(i18nLang(),{maximumFractionDigits:2})+' '+esc(c);
  const max=Math.max(1,...d.months.map(r=>Number(r.assets)+Number(r.repairs)));
  const sum=k=>d.desk.reduce((s,r)=>s+Number(r[k]),0);
  const section=(title,items)=>`<article class="panel20"><h3>${title}</h3>${items.join('')||'—'}</article>`;
  const row=(key,value)=>`<div class="line20"><b>${esc(key)}</b><span>${value}</span></div>`;
  // "a / b" keeps its order in Arabic: each amount is set apart from its neighbour.
  const pair=(a,b)=>`<bdi>${a}</bdi> / <bdi>${b}</bdi>`;
  el.innerHTML=`<section class="center20">
    ${head20('monitoring',t('nav.executive'),t('v120.cost.service.and.exposure'),own?`<label><input type="checkbox" data-monthly ${p.monthly_pdf?'checked':''}> ${t('v120.monthly.pdf.to.owners')}</label>`:'')}
    <div class="metrics20">${[[t('v120.hardware.acquisition.cost'),money(a.hardware)],[t('v120.per.active.employee'),+a.people?money(a.hardware/a.people):'—'],[t('v120.resolution.sla.30.days'),sum('measured')?Math.round(100-100*sum('late')/sum('measured'))+'%':'—']].map(([k,v])=>`<div>${k}<strong>${v}</strong></div>`).join('')}</div>
    <div class="columns20">
    ${section(t('v120.hardware.repairs'),d.months.map(r=>row(r.label,pair(money(r.assets),money(r.repairs)))+`<div class="bar20"><i style="width:${Math.max(0,r.assets/max*100)}%"></i><i style="width:${Math.max(0,r.repairs/max*100)}%"></i></div>`))}
    ${section(t('v120.department.hardware'),d.departments.map(r=>row(r.label,money(r.amount))))}
    ${section(t('v120.licenses.unused.seats.due.in.90'),d.licenses.map(r=>row(r.label,pair(money(r.idle,r.label),money(r.renewal,r.label)))))}
    ${section(t('v120.service.desk.resolved.total.30.days'),d.desk.map(r=>row(r.label,pair(r.resolved,r.volume))))}
    ${section(t('v120.review.next'),[row(t('v120.local.mfa.off'),a.unprotected),row(t('v120.approvals.over.7.days'),a.waiting),row(t('v120.warranty.ends.in.30.days'),a.expiring)])}
    </div><p>${t('v120.license.estimates.use.purchase.prices.and')}</p></section>`;
  if(own)el.querySelector('[data-monthly]').onchange=async e=>{
    if(!await post20({action:'monthly',enabled:e.target.checked}))e.target.checked=!e.target.checked;
  };
};
function manage20(r,tab){
  if(!Auth.canIam('security','manage')||r.role==='Owner'||(r.role==='Admin'&&Auth.profile.role!=='Owner')||r.email===Auth.profile.email)return '';
  const acts=tab==='sessions'?[['end',t('v18.end')]]:tab==='mfa'?[['all',t('v120.end.all.sessions')],r.locked?['unlock',t('v120.unlock')]:['lock',t('v120.lock.for.30.min')]]:[];
  return acts.length?`<div class="commands20">${acts.map(([key,text])=>`<button class="btn btn-outline btn-sm" data-command="${key}" data-id="${esc(r.id)}" data-email="${esc(r.email)}">${text}</button>`).join('')}</div>`:'';
}
function security20(root,d){
  const owner=Auth.profile.role==='Owner';
  const panel=root.querySelector('[data-summary20]');
  const coverage=d.accounts?d.mfa/d.accounts:0;
  const score=d.accounts?Math.round(70*coverage+30*Math.max(0,1-d.signals/d.accounts)):'—';
  panel.innerHTML=`<article class="panel20 tools20"><strong>${t('v120.security.score')} · ${score}/100</strong>
    <small>${t('v120.70.local.mfa.coverage.30.remaining')}</small>
    <button class="btn btn-outline" data-history>${t('v120.event.history')}</button>
    ${owner?`<button class="btn btn-outline" data-policy>${t('v120.groups.and.networks')}</button>`:''}</article>`;
  panel.querySelector('[data-history]').onclick=async()=>{
    const rows=await api('/dashboard/timeline');
    const kinds={end:t('v120.session.ended'),all:t('v120.all.sessions.ended'),lock:t('audit.title.auth_login_locked'),unlock:t('v120.account.unlocked'),group:t('v120.group.mfa'),trusted:t('v120.trusted.networks'),device:t('v120.new.browser'),burst:t('v120.sign.in.warning'),monthly:t('v120.monthly.report'),pdf_failed:t('v120.report.delivery.failed'),rule:t('v120.approval.rule'),remove:t('v120.rule.removed')};
    openModal({title:t('v120.last.100.events'),body:rows.map(r=>`<div class="line20"><b>${esc(kinds[r.kind]||r.kind)}</b><div>${esc([r.actor,r.subject,r.detail].filter(Boolean).join(' · '))}<small>${esc(fmtDateTime(r.at))}</small></div></div>`).join('')||'—'});
  };
  if(owner)panel.querySelector('[data-policy]').onclick=async()=>{
    const p=await policy20();
    formModal({title:t('v120.groups.and.networks'),fields:[
      {type:'html',full:true,html:`<b>${t('v120.require.mfa.on.password.sign.in')}</b>${p.groups.map(g=>`<label class="line20">${esc(g.name)}<input type="checkbox" data-group="${esc(g.id)}" ${g.require_mfa?'checked':''}></label>`).join('')}`},
      {name:'networks',type:'textarea',full:true,value:p.trusted.join('\n'),label:t('v120.trusted.networks.one.ip.or.cidr')}],
      onMount:o=>o.querySelectorAll('[data-group]').forEach(b=>b.onchange=async()=>{
        b.disabled=true;
        const enabled=b.checked,g=p.groups.find(x=>String(x.id)===b.dataset.group);
        if(await confirmAction(enabled?'mfaOn':'mfaOff',{name:g.name,refresh:()=>{closeModal();panel.querySelector('[data-policy]').click();},run:()=>api('/dashboard/policy',{method:'POST',body:{action:'group',id:g.id,enabled}})}))toast(t('common.save')+' ✓','success');
        else b.checked=!enabled;
        b.disabled=false;
      }),onSubmit:v=>api('/dashboard/policy',{method:'POST',body:{action:'trusted',networks:v.networks.split(/\s+/).filter(Boolean)}})});
  };
}
