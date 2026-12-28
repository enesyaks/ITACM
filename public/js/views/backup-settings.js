async function mountBackupSettings(host){
  const label=k=>t('backup.'+k);
  const message=e=>e.message.startsWith('backup.')?t(e.message):e.message;
  let cfg;
  try{cfg=await api('/storage/backup');}
  catch(e){host.textContent=message(e);return;}
  if(!host.isConnected)return;
  const ownerTarget=cfg.provider;
  const date=value=>new Date(value).toLocaleString(i18nLang(),{dateStyle:'medium',timeStyle:'short'});
  const history=cfg.last?.history||[];
  // Outcome, cause and the size limit of one run, in that order.
  const outcomeText=item=>{
    const ok=['localOk','remoteOk'].includes(item.outcome);
    const why=item.reason&&!ok?t(item.reason):'';
    const first=item.outcome==='failed'&&why?why:item.large&&ok?label('large'):label(item.outcome)+(why?' '+why:'');
    return first+(item.large&&item.outcome==='partial'?' '+label('large'):'');
  };
  const rows=history.map(item=>{
    const issue=item.large||['partial','failed'].includes(item.outcome);
    const source=item.scheduled===undefined?'':' · '+(item.scheduled?t('dash.scheduled'):label('manual'));
    const provider=({s3:'Amazon S3',minio:'MinIO',local:label('local')})[item.provider]||'—';
    const seconds=item.durationMs==null?'':new Intl.NumberFormat(i18nLang(),{style:'unit',unit:'second',maximumFractionDigits:1}).format(item.durationMs/1000);
    const size=item.bytes?' · '+(item.bytes/1048576).toLocaleString(i18nLang(),{maximumFractionDigits:2})+' MiB':'';
    return `<li><span class="ms ${issue?'bk-error':''}" aria-hidden="true">${issue?'warning':'check_circle'}</span>
      <div><strong>${esc(outcomeText(item))}</strong><small>${esc(provider+source)}</small></div>
      <div><time>${esc(date(item.at))}</time><small>${esc(seconds+size)}</small></div></li>`;
  }).join('');
  const field=(key,title,type='text',attrs='')=>`<label>${esc(title)}
    <input dir="ltr" type="${type}" name="${key}" value="${esc(cfg[key]??'')}" ${attrs}></label>`;
  host.innerHTML=`<form class="bk-form" autocomplete="off">
    <div class="sh-line"><h3><span class="ms">cloud_sync</span> ${esc(t('storage.backups'))}</h3>
      <label class="bk-toggle"><input type="checkbox" name="enabled" ${cfg.enabled?'checked':''}>${esc(label('daily'))}</label>
    </div>
    <div class="bk-grid">
      <label>${esc(t('int.ldap.scheduleHour'))} · ${esc(cfg.zone)}
        <select name="hour">${Array.from({length:24},(_,h)=>`<option value="${h}" ${h===cfg.hour?'selected':''}>${String(h).padStart(2,'0')}:00</option>`).join('')}</select>
      </label>
      ${field('keep',label('keep'),'number','min="1" max="365" required')}
    </div>
    <div class="bk-targets" role="group" aria-label="${esc(t('storage.remote'))}">
      ${['local','s3','minio'].map((k,i)=>`<label><input type="radio" name="provider" value="${k}" ${cfg.provider===k?'checked':''}>
        <span class="ms">${i?'cloud':'dns'}</span>${esc([label('local'),'Amazon S3','MinIO'][i])}</label>`).join('')}
    </div>
    <fieldset class="bk-grid">
      ${field('endpoint','MinIO · HTTPS','url','required placeholder="https://minio.example.com:9000"')}
      ${field('region',label('region'),'text','required maxlength="63"')}
      ${field('bucket','Bucket','text','required maxlength="63" placeholder="itacm-backups"')}
      ${field('prefix',label('prefix'),'text','maxlength="256"')}
      ${field('accessKey','Access Key ID','password','autocomplete="new-password" maxlength="128"')}
      ${field('secretKey','Secret Access Key','password','autocomplete="new-password" maxlength="512"')}
      <small>${esc(label('keys'))}</small>
      <small data-private>${esc(label('network'))} <code dir="ltr">MINIO_ALLOWED_ORIGINS</code></small>
    </fieldset>
    <p>${esc(label('retention'))}</p>
    <div class="bk-actions">
      <button type="button" class="btn btn-outline" data-probe><span class="ms">cable</span>${esc(t('int.sso.test'))}</button>
      <button type="submit" class="btn btn-primary"><span class="ms">save</span>${esc(t('common.save'))}</button>
    </div>
    <output aria-live="polite"></output>
    <div class="sh-line bk-status"><div><strong>${esc(t('common.status'))}</strong><small data-status></small></div>
      <button class="btn btn-outline" type="button" data-start><span class="ms">backup</span>${esc(label('run'))}</button>
    </div>
    ${ownerTarget==='local'?'':`<div class="sh-line"><strong>${esc(label('lastUpload'))}</strong><span>${cfg.last?.last_upload?esc(date(cfg.last.last_upload)):'—'}</span></div>`}
    ${rows?`<details class="bk-history"><summary>${esc(t('common.history'))} · ${history.length}</summary><ol>${rows}</ol></details>`:''}
  </form>`;
  const form=host.querySelector('form'),f=form.elements;
  const probe=form.querySelector('[data-probe]'),run=form.querySelector('[data-start]');
  const out=form.querySelector('output'),status=form.querySelector('[data-status]');
  const controls=form.querySelector('fieldset');
  let busy=false,dirty=false;
  function feedback(text,failed=false){
    out.textContent=text;out.classList.toggle('bk-error',failed);
  }
  function paint(){
    const remote=f.provider.value!=='local',minio=f.provider.value==='minio';
    controls.hidden=controls.disabled=probe.hidden=!remote;
    f.endpoint.disabled=f.endpoint.parentElement.hidden=!minio;
    controls.querySelector('[data-private]').hidden=!minio;
    const changed=ownerTarget!==f.provider.value||cfg.locked||
      ['bucket','region','prefix',...(minio?['endpoint']:[])].some(k=>f[k].value!==cfg[k]);
    f.accessKey.required=f.secretKey.required=changed||!!f.accessKey.value||!!f.secretKey.value;
    for(const b of form.querySelectorAll('button'))b.disabled=busy||cfg.running;
    run.disabled=busy||cfg.running||dirty||!!cfg.locked;
    const result=cfg.running?'running':cfg.last?.outcome;
    const latest=cfg.last?.history?.[0];
    const same=!cfg.running&&!!latest&&latest.outcome===result;
    status.textContent=(same?outcomeText(latest):result?label(result):'—')+(cfg.last&&!cfg.running?' · '+new Date(cfg.last.updated_at).toLocaleString(i18nLang()):'');
    status.classList.toggle('bk-error',['failed','partial'].includes(result)||same&&!!latest.large);
  }
  form.oninput=()=>{dirty=host.dataset.dirty=true;feedback('');paint();};
  for(const radio of form.querySelectorAll('[name=provider]'))radio.onchange=()=>{
    f.secretKey.value=f.accessKey.value='';
    paint();
  };
  async function poll(){
    if(!host.isConnected)return;
    try{
      const data=await api('/storage/backup');
      cfg.running=data.running;cfg.last=data.last;paint();
      if(cfg.running)setTimeout(poll,2500);
      else if(!dirty&&host.isConnected)await Views.storage(document.querySelector('#view'));
    }catch(e){feedback(message(e),true);}
  }
  async function action(kind){
    if(busy||cfg.running||!form.reportValidity())return;
    const body={provider:f.provider.value,enabled:f.enabled.checked,hour:Number(f.hour.value),keep:Number(f.keep.value),revision:cfg.revision};
    if(body.provider!=='local')for(const k of ['endpoint','region','bucket','prefix','accessKey','secretKey'])body[k]=f[k].value.trim();
    const send=()=>api('/storage/backup'+(kind==='save'?'':'/'+kind),{method:kind==='save'?'PUT':'POST',body:kind==='run'?{}:body});
    const place=target=>({s3:'Amazon S3',minio:'MinIO'})[target]||t('cf.backup.here');
    // What a save would cost: the remote copy, older local copies, or a target that can no longer be read.
    const losses=kind!=='save'?[]:[body.provider==='local'&&ownerTarget!=='local'&&1,body.keep<cfg.keep&&2,cfg.locked&&3].filter(Boolean);
    const ask=kind==='run'?['backup',{sub:t('cf.backup.s').replace('{place}',()=>place(ownerTarget)),vars:{n:cfg.keep}}]:
      losses.length?['backupSave',{sub:t('cf.backup.s').replace('{place}',()=>place(body.provider)),show:losses,vars:{target:place(ownerTarget),from:cfg.keep,to:body.keep}}]:null;
    busy=true;paint();
    if(!ask)feedback(kind==='save'?t('storage.saving'):label('running'));
    try{
      if(!ask)await send();
      else if(!await confirmAction(ask[0],{name:t('cf.backup.n'),errorText:message,refresh:()=>Views.storage(document.querySelector('#view')),run:send,...ask[1]}))return;
      if(!host.isConnected)return;
      if(kind==='test')feedback(label('tested'));
      if(kind==='run'){cfg.running=true;feedback('');setTimeout(poll,2000);}
      if(kind==='save'){
        f.secretKey.value=f.accessKey.value='';
        toast(t('common.saved'),'success');
        await Views.storage(document.querySelector('#view'));
      }
    }catch(e){feedback(message(e),true);}
    finally{busy=false;paint();}
  }
  probe.onclick=()=>action('test');
  run.onclick=()=>action('run');
  form.onsubmit=e=>{e.preventDefault();action('save');};
  paint();
  if(cfg.locked)feedback(label('locked'),true);
  if(cfg.running)setTimeout(poll,2500);
}
