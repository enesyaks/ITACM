Views.automation=async function(el){
  const url='/dashboard/operations';
  let data=await api(url);
  if(location.hash.split('?')[0]!=='#/automation')return;
  const tr=k=>esc(t('ops.'+k));
  const icons={warranty:'verified_user',license:'key',stock:'inventory_2',sla:'timer',renewal:'autorenew',ack:'assignment_turned_in'};
  function operationalSummary(d) {
    const groups = (rows) =>
      rows
        .map(
          (row) => `<div class="ops-line"><div><strong>${esc(row.ruleName || t('ops.' + row.kind))}</strong>
      <div class="cell-sub">${esc(row.examples.join(' · '))}</div></div><b>${row.total}</b></div>`
        )
        .join('') || `<p>${esc(t('common.noResults'))}</p>`;
    return `<h3>${esc(t('ops.health'))}</h3>
      <div class="ops-plan">
        <div>${esc(t('ops.latency'))}<strong>${d.health.latency} ms</strong></div>
        <div>${esc(t('ops.runtime'))}<strong>${d.health.rss} MiB</strong></div>
        <div>${esc(t('ops.backup'))}<strong>${esc(fmtDateTime(d.health.backup))}</strong></div>
      </div>
      <h3>${esc(t('ops.week'))}</h3>
      <div class="ops-plan">
        <div>${esc(t('nav.tickets'))}<strong>${d.week.tickets}</strong></div>
        <div>${esc(t('imp.handovers'))}<strong>${d.week.handovers}</strong></div>
        <div>${esc(t('tk.work.maintenance'))}<strong>${d.week.repairs}</strong></div>
      </div>
      <h3>${esc(t('ops.matches'))}</h3>${groups(d.alerts)}
      <h3>${esc(t('ops.issues'))}</h3>${groups(d.issues)}
      <h3>${esc(t('ops.forecast'))}</h3>
      <div class="ops-plan">${d.projection
        .map(
          (m) => `<div><span class="cell-sub">${esc(m.month)} · ${m.units}</span>
        <strong>${esc(fmtMoney(m.cost))}</strong></div>`
        )
        .join('')}</div>
      <h3>${esc(t('ops.repairs'))}</h3>
      ${d.repairs.map((m) => `<div class="ops-line"><span>${esc(m.name || t('ops.unknown'))} · ${esc(m.year)} ( ${m.units} )</span><strong>${esc(fmtMoney(m.cost))}</strong></div>`).join('') || '—'}`;
  }
  const cfg=data.config;
  el.innerHTML=`<form class="sh-center au-center">
    <header class="sh-cover"><div><h2>${esc(t('recovery.automation'))}</h2>
    <label><input type="checkbox" name="enabled" ${cfg.enabled?'checked':''}> ${tr('enable')}</label></div>
    <aside><span class="ms">bolt</span><b aria-live="polite" data-total></b></aside></header>
    <div class="au-rules">${Object.entries(icons).map(([k,icon])=>{
      const actions=['off','owner','email','ticket',...(k==='stock'?['draft']:k==='renewal'?[]:['notify'])];
      return `<section><label for="au-${k}"><span class="ms">${icon}</span>${tr(k)}</label>
        <div><input id="au-${k}" type="number" required min="1" max="${{sla:100,stock:100000,renewal:360}[k]||3650}" name="${k}" value="${cfg[k]}">
        <select aria-label="${tr(k)}" name="action-${k}">${actions.map(a=>`<option value="${a}" ${a===cfg.actions[k]?'selected':''}>${tr('action.'+a)}</option>`).join('')}</select></div>
        <small data-kind="${k}"></small></section>`;
    }).join('')}</div>
    <section><div class="sh-line"><h3>${tr('custom')} <small data-count></small></h3>
      <button type="button" class="btn btn-outline" data-add-rule><span class="ms">add</span>${esc(t('common.add'))}</button></div>
      <div data-rules></div></section>
    <div class="au-bar"><button type="button" class="btn btn-outline" data-preview>${tr('preview')}</button>
    <button class="btn btn-primary">${esc(t('common.save'))}</button>
    <button type="button" class="btn btn-outline" data-run><span class="ms">play_arrow</span>${tr('run')}</button></div>
    <section><h3>${tr('matches')}</h3><div data-au-list></div></section>
    <section data-job-section hidden><h3>${esc(t('common.actions'))}</h3><div data-jobs aria-live="polite"></div></section>
    <section><h3>${tr('history')}</h3><div data-history></div></section>
    <details class="ops-more"><summary>${tr('summary')}</summary>
      <div class="ops-summary"></div>
      ${Auth.canIam('report','export')?`<button type="button" class="btn btn-outline" id="ops-xlsx">${tr('xlsx')}</button>`:''}
    </details></form>`;
  const form=el.querySelector('.au-center'),get=s=>form.querySelector(s),run=get('[data-run]');
  get('#ops-xlsx')?.addEventListener('click',()=>downloadAuthed('/api'+url+'/inventory.xlsx'));
  let dirty=false, stale=false;
  const list=get('[data-rules]'),add=get('[data-add-rule]');
  function countRules(){
    get('[data-count]').textContent=list.children.length+' / 30';
    add.disabled=list.children.length>=30;
  }
  function append(rule){
    const row=document.createElement('div');
    row.className='au-rule';
    row.dataset.id=rule.id;
    row.innerHTML=`<label>${tr('name')}<input required pattern=".*\\S.*" maxlength="80" data-name value="${esc(rule.name)}"></label>
      <label>${tr('condition')}<select data-trigger>${Object.keys(icons).map(k=>`<option value="${k}" ${k===rule.kind?'selected':''}>${tr(k)}</option>`).join('')}</select></label>
      <label>${tr('value')}<input type="number" data-value required min="1" value="${rule.value}"></label>
      <label>${tr('filter')}<input maxlength="80" data-filter value="${esc(rule.filter)}"></label>
      <label>${esc(t('common.actions'))}<select data-action>${['owner','admins','email','ticket','off'].map(a=>`<option value="${a}" ${a===rule.action?'selected':''}>${tr('action.'+a)}</option>`).join('')}</select></label>
      <button class="btn btn-outline" type="button" aria-label="${esc(t('common.delete'))}"><span class="ms">delete</span></button>`;
    const trigger=row.querySelector('[data-trigger]');
    trigger.onchange=()=>{row.querySelector('[data-value]').max={sla:100,stock:100000,renewal:360}[trigger.value]||3650;};
    trigger.onchange();
    row.querySelector('button').onclick=()=>{row.remove();countRules();form.oninput();};
    list.append(row);
    return row;
  }
  (cfg.rules||[]).forEach(append);
  countRules();
  add.onclick=()=>{
    const id='custom-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    const row=append({id,name:'',kind:'warranty',value:15,filter:'',action:'owner'});
    countRules();form.oninput();row.querySelector('input').focus();
  };
  function paint(){
    const total=data.pending.reduce((n,r)=>n+r.total,0);
    get('.ops-summary').innerHTML=stale?'—':operationalSummary(data);
    get('[data-total]').textContent=t('ops.pending')+' · '+(stale?'—':total);
    run.disabled=dirty||!data.config.enabled||!total;
    for(const k of Object.keys(icons)){
      const count=rows=>rows.find(r=>r.kind===k)?.total||0;
      get(`[data-kind="${k}"]`).textContent=stale?'—':t('ops.pending')+' · '+count(data.pending)+' / '+count(data.alerts);
    }
    get('[data-au-list]').innerHTML=stale?'—':data.pending.map(r=>`<p><b>${r.ruleName?esc(r.ruleName):tr(r.kind)}</b> · ${esc(r.examples.join(' · '))}</p>`).join('')||esc(t('common.noResults'));
    get('[data-job-section]').hidden=!data.jobs?.length;
    get('[data-jobs]').innerHTML=(data.jobs||[]).map(j=>{
      const status={failed:'live.failed',done:'common.done',queued:'live.queued',running:'backup.running'}[j.state];
      return `<div class="sh-line"><p><b>${esc(j.title)}</b> · ${tr('action.'+j.action)} · ${esc(fmtDateTime(j.createdAt))}</p>
        <strong>${esc(t(status))}</strong>
        ${j.number?`<a href="#/tickets?open=${esc(j.id)}">${esc(j.number)}</a>`:''}
        ${j.state==='failed'?`<button type="button" class="btn btn-outline" data-retry="${esc(j.id)}">${tr('retry')}</button>`:''}</div>`;
    }).join('');
    get('[data-history]').innerHTML=data.history.map(r=>`<p><b>${esc(r.label)}</b> · ${r.ruleName?esc(r.ruleName):tr(r.kind)} · ${esc(fmtDateTime(r.createdAt))}</p>`).join('')||esc(t('common.noResults'));
  }
  const readJobs=async()=>{data.jobs=(await api(url)).jobs;paint();};
  get('[data-jobs]').onclick=async e=>{
    const btn=e.target.closest('[data-retry]');
    if(!btn||btn.disabled)return;
    const job=data.jobs.find(j=>String(j.id)===btn.dataset.retry);
    btn.disabled=true;
    try{
      const result=await confirmAction('retryJob',{name:job.title,sub:[t('ops.action.'+job.action),fmtDateTime(job.createdAt)],show:[job.action==='email'?1:2],
        errorText:err=>t(err.message),refresh:()=>readJobs().catch(err=>toast(t(err.message),'error')),run:()=>api(url+'/retry/'+job.id,{method:'POST',body:{}})});
      if(!result)return;
      if(result.state==='failed')toast(t('live.failed'),'error');
      await readJobs();
    }catch(err){toast(t(err.message),'error');}
    finally{btn.disabled=false;}
  };
  form.oninput=()=>{dirty=stale=true;paint();};
  async function execute(mode){
    if(!form.reportValidity()||form.inert)return;
    if(mode==='run'&&run.disabled)return;
    const fields=new FormData(form);
    const body={enabled:fields.has('enabled'),actions:{}};
    for(const k of Object.keys(icons)){
      body[k]=Number(fields.get(k));
      body.actions[k]=fields.get('action-'+k);
    }
    body.rules=Array.from(list.children,row=>{
      const read=key=>row.querySelector('[data-'+key+']').value;
      return {id:row.dataset.id,name:read('name'),kind:read('trigger'),value:Number(read('value')),filter:read('filter'),action:read('action')};
    });
    form.inert=true;
    try{
      if(mode==='save'){await api(url,{method:'PUT',body});toast(t('ops.saved'),'success');}
      if(mode==='run'){
        const r=await confirmAction('rules',{refresh:()=>execute('preview'),run:()=>api(url+'/run',{method:'POST',body}),
          rows:data.pending.map(p=>[p.ruleName||t('ops.'+p.kind),p.total+' · '+t('ops.action.'+(data.config.actions[p.kind]||data.config.rules.find(x=>x.id===p.kind)?.action))])});
        if(!r)return;
        toast(t('nav.notifications')+' · '+r.notifications,'success');
      }
      data=await api(url+'/preview',{method:'POST',body});
      if(mode==='save')dirty=false;
      stale=false;
      paint();
      if(mode==='preview'){
        const n=data.pending.reduce((sum,r)=>sum+r.total,0);
        toast(n?t('ops.previewDone').replace('{n}',n):t('ops.previewNone'),n?'success':'info');
        get('[data-au-list]').closest('section').scrollIntoView({behavior:'smooth',block:'center'});
      }
    }catch(e){toast(t(e.message),'error');}
    finally{form.inert=false;}
  }
  form.onsubmit=e=>{e.preventDefault();execute('save');};
  get('[data-preview]').onclick=()=>execute('preview');
  run.onclick=()=>execute('run');
  paint();
};
