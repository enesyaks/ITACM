function mountRecovery(host,owner,size,date){
  const label=k=>esc(t('recovery.'+k));
  const failure=e=>esc(e.message?.startsWith('backup.')||e.message?.startsWith('recovery.')?t(e.message):t('common.error'));
  host.innerHTML=`<section><div class="sh-line"><h3><span class="ms">monitor_heart</span> ${label('health')}</h3>
    <button class="btn btn-outline" data-check><span class="ms">play_arrow</span>${label('check')}</button></div>
    <div class="rc-tests" aria-live="polite"></div>
    <small>${label('alert')}</small></section>
    ${owner?`<section class="rc-wizard"><h3><span class="ms">restore</span> ${esc(t('ob.choiceMigrate'))}</h3>
      <p>${label('safe')}</p>
      <button class="btn btn-outline" data-list>${label('points')}</button> <button class="btn btn-outline" data-remote><span class="ms">cloud_download</span>S3 / MinIO</button><div data-flow aria-live="polite"></div></section>`:''}`;
  const get=s=>host.querySelector(s);
  const check=get('[data-check]'),tests=get('.rc-tests');
  check.onclick=async()=>{
    check.disabled=true;
    tests.textContent=t('common.loading');
    try{
      const rows=await api('/storage/diagnostics');
      tests.innerHTML=rows.map(r=>{
        const icon={ok:'check_circle',warning:'warning',failed:'error'}[r.state];
        const title=['recent','write','SMTP'].includes(r.id)?label(r.id):esc(r.id);
        return `<div class="rc-test ${r.state}"><span class="ms">${icon}</span><div><b>${title}</b>
          <small>${r.state==='ok'?esc(t('common.ok')):r.state==='failed'?esc(t('common.error')):label('review')} · ${r.ms} ms</small></div></div>`;
      }).join('');
    }catch(e){tests.innerHTML=failure(e);}
    finally{check.disabled=false;}
  };
  if(!owner)return;
  const open=get('[data-list]'),flow=get('[data-flow]');
  const cloud=get('[data-remote]');
  cloud.onclick=()=>{flow.replaceChildren();show(true);};
  open.onclick=()=>show(false);
  async function show(remote){
    if(flow.dataset.source!==String(remote))flow.replaceChildren();
    flow.dataset.source=String(remote);
    if(remote)open.textContent=t('recovery.points');
    if(!flow.hidden&&flow.childElementCount){
      flow.hidden=true;flow.replaceChildren();delete host.dataset.dirty;
      open.textContent=t('recovery.points');return;
    }
    cloud.disabled=open.disabled=true;flow.hidden=false;host.dataset.dirty='true';
    flow.textContent=t('common.loading');
    try{
      const points=await api(remote?'/storage/backup/remote':'/storage/recovery');
      if(!points.length){flow.textContent=t('storage.incomplete');delete host.dataset.dirty;return;}
      if(!remote)open.textContent=t('common.close');
      flow.innerHTML=`<label>1 · ${remote?'S3 / MinIO':label('points')}
        <select>${points.map((p,i)=>`<option value="${i}">${date(p.at)} · ${size(p.dbBytes+p.documentsBytes)}</option>`).join('')}</select></label>
        <small data-stats></small><button class="btn btn-primary" data-verify>2 · ${label('verify')}</button><div data-result></div>`;
      const select=get('select'),verify=get('[data-verify]'),result=get('[data-result]');
      select.onchange=()=>{
        const p=points[select.selectedIndex];
        get('[data-stats]').textContent='SQL '+size(p.dbBytes)+' · '+t('storage.archive')+' '+size(p.documentsBytes);
        verify.disabled=!!p.large;
        get('[data-stats]').textContent+=' · '+(p.large?t('recovery.large'):t('recovery.limit')+' 2 GiB');
        result.replaceChildren();
      };
      select.onchange();
      const lock=v=>{cloud.disabled=open.disabled=select.disabled=v;verify.disabled=v||!!points[select.selectedIndex].large;};
      verify.onclick=async()=>{
        const {name,revision}=points[select.selectedIndex];
        lock(true);result.textContent=t('common.loading');
        try{
          const {digest,files}=await api('/storage/backup/verify',{method:'POST',body:{name,revision}});
          result.innerHTML=`<div class="sh-note"><span class="ms">verified</span>${label('verified')} · ${files} ${esc(t('storage.files'))}</div>
            <p>${esc(t('ob.migrateJwtHint'))}</p>
            <button class="btn btn-primary" data-package>3 · ${esc(t('common.download'))} (.tar.gz)</button><div data-final></div>`;
          const download=get('[data-package]'),end=get('[data-final]');
          download.onclick=async()=>{
            lock(true);download.disabled=true;end.textContent=t('common.loading');
            try{
              const response=await fetch('/api/storage/backup/package',{method:'POST',headers:{
                Authorization:'Bearer '+Auth.token,'Content-Type':'application/json'},body:JSON.stringify({name,digest,revision})});
              if(!response.ok)throw new Error((await response.json().catch(()=>({}))).error);
              const url=URL.createObjectURL(await response.blob());
              const a=document.createElement('a');a.href=url;a.download=name.replace('.sql.gz','.tar.gz');
              document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
              end.innerHTML=`<p>4 · ${label('import')}</p><small>${esc(t('ob.migrateDone'))}</small>`;
            }catch(e){end.innerHTML=failure(e);}
            finally{lock(false);download.disabled=false;}
          };
        }catch(e){result.innerHTML=failure(e);}
        finally{lock(false);}
      };
    }catch(e){flow.innerHTML=failure(e);delete host.dataset.dirty;}
    finally{cloud.disabled=open.disabled=false;}
  };
}
