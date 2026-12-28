Views.purchases = async function (el, params = {}) {
    const focusId=params.open;
    const generation=el.dataset.navGen;
    const url = '/dashboard/purchases';
    let data;
    try {
      data = await api(url);
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    if (!el.isConnected || el.dataset.navGen!==generation || isStaleView(el)) return;
    const steps = ['po.plain','po.quotes','tk.approval','po.orderStage','v120.delivery'];
    const progress = stage => `<ol class="po-path">${steps.map((key,i)=>`<li ${i===stage?'aria-current="step"':''} class="${i<stage?'done':''}"><b>${i<stage?'✓':i+1}</b>${esc(t(key))}</li>`).join('')}</ol>`;
    const errorText = message => {
      const key = ({
        'The manager or a required approver is unavailable':'v18.noManager',
        'Enable approvals and assign an active manager first':'po.enable',
        'Invalid purchase details':'lc.check',
        'Asset already received':'po.usedTag',
        'Unknown asset tag':'qs.notFound',
        'Receipt already recorded':'common.saved',
        'Asset required':'po.link',
        'Asset unavailable':'po.unavailable',
        'Duplicate serial':'po.duplicate',
        'This serial number is already registered':'po.duplicate',
        'Invalid receipt quantity':'po.countError',
      })[message];
      return key === 'po.enable' ? approvalsOffText() : key ? t(key) : message;
    };
    const rates = () => ({
      name: 'currency',
      type: 'select',
      label: t('po.currency'),
      options: Intl.supportedValuesOf('currency'),
      value: appCurrency(),
      required: true,
    });
    const field = (name, type = 'text', required = true) => ({ name, label: t('po.' + name), type, required });
    const button = (action, key) =>
      `<button class="btn btn-outline btn-sm" type="button" data-action="${action}">${esc(t('po.' + key))}</button>`;
    const stateOf = p => p.receivedAt
        ? 'po.received'
        : p.orderedAt
          ? 'po.ordered'
          : { pending: 'mtk.apPending', approved: 'mtk.apApproved', rejected: 'mtk.apRejected' }[
              p.approvalStatus
            ] || 'po.plain';
    function receiptFields(canRegister,p){
      const categories=['Laptop','Desktop','Monitor','Television','Phone','Tablet','Printer','Keyboard','Mouse','Headset','Docking Station','Webcam','Peripheral','Accessory','Other'];
      const label=k=>esc(t(k));
      return `<section class="po-intake">
        ${canRegister?`<div class="po-modes">
          <label><input type="radio" name="intake" value="new" checked>${label('po.register')}</label>
          <label><input type="radio" name="intake" value="link">${label('po.link')}</label>
        </div>
        <fieldset data-new>
          <label>${label('asset.f.category')}<select name="category" required><option value="">—</option>${categories.map(c=>`<option>${esc(c)}</option>`).join('')}</select></label>
          <label>${label('asset.f.brand')}<input required maxlength="160" name="brand"></label>
          <label>${label('asset.f.model')}<input required maxlength="160" name="model" value="${esc(p.item)}"></label>
          <label>${label('asset.f.location')}<input maxlength="160" name="location"></label>
          ${Companies.isMulti()?`<label>${label('co.field')}<select name="companyId" required>${Companies.active().map(c=>`<option value="${esc(c.id)}" ${c.isDefault?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>`:''}
          <label class="po-lines">${label('asset.f.serial')}<textarea name="serialList" rows="4" spellcheck="false" required placeholder="SN-001&#10;SN-002"></textarea></label>
          <small class="po-lines">${label('po.lines')}</small>
        </fieldset>`:''}
        <fieldset data-link><label class="po-lines">${label('po.link')}<input name="existingTag" required maxlength="64"></label></fieldset>
        <div class="po-scan"><button type="button" class="btn btn-outline" data-scan><span class="ms">barcode_scanner</span>${label('stock.scanCameraTitle')}</button>
        <output aria-live="polite"></output></div>
      </section>`;
    }
    function mountReceipt(f,p){
      const host=f.querySelector('.po-intake'), fresh=host.querySelector('[data-new]'), link=host.querySelector('[data-link]');
      const serial=f.elements.serialList, tag=f.elements.existingTag, output=host.querySelector('output');
      const limit=Math.min(100,p.quantity-p.receivedQuantity);
      const codes=()=>serial.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
      const creating=()=>!!fresh && f.elements.intake.value==='new';
      function update(){
        const add=creating();
        link.disabled=link.hidden=add;
        if(fresh)fresh.disabled=fresh.hidden=!add;
        const list=add?codes():[];
        const duplicate=new Set(list.map(x=>x.toLowerCase())).size!==list.length;
        const message=duplicate?t('po.duplicate'):list.length>limit?t('po.countError'):
          list.some(x=>x.length>128||/^ITACPRO\|ASSET\|/i.test(x))?t('lc.check'):'';
        if(serial)serial.setCustomValidity(message);
        output.textContent=add?`${list.length} / ${limit}  ${message}`:t('dash.inStockText');
        output.classList.toggle('invalid',!!message);
      }
      host.addEventListener('input',update);
      update();
      host.querySelector('[data-scan]').onclick=async()=>{
        const add=creating();
        await scanWithCamera(async value=>{
          const code=String(value).trim();
          if(!host.isConnected||!code)return;
          if(add){
            const list=codes();
            if(list.length>=limit||list.some(x=>x.toLowerCase()===code.toLowerCase())||
              code.length>128||/^ITACPRO\|ASSET\|/i.test(code)){
              const message=t(list.length>=limit?'po.countError':/^ITACPRO\|ASSET\|/i.test(code)?'po.link':'po.duplicate');
              toast(message,'error');
              throw new Error(message);
            }
            serial.value=list.concat(code).join('\n');
            serial.scrollTop=serial.scrollHeight;
          }else tag.value=code.replace(/^ITACPRO\|ASSET\|/i,'');
          update();
        },{stack:true,once:!add,title:t(add?'asset.f.serial':'po.link')});
      };
      return ()=>{
        if(!creating())return {assetTag:tag.value.trim(),units:1};
        const serials=codes();
        if(!serials.length||serials.length>limit)throw new Error(t('po.countError'));
        const fields=Object.fromEntries(['category','brand','model','location','companyId'].map(k=>[k,f.elements.namedItem(k)?.value.trim()]));
        return {...fields,serials,units:serials.length};
      };
    }
    function item(p) {
      const editable = !p.approvalId || ['cancelled', 'rejected'].includes(p.approvalStatus);
      const state=stateOf(p);
      const sorted = p.quotes
        .map((q, i) => ({ ...q, i }))
        .sort((a, b) => a.currency.localeCompare(b.currency) || a.total - b.total);
      return `<details class="dv-sec" data-po="${esc(p.id)}" ${focusId===p.id?'open':''}><summary>${esc(p.item)} × ${p.quantity} · ${esc(t(state))}</summary>
        ${progress(p.receivedAt?5:p.orderedAt?4:p.approvalStatus==='approved'?3:editable?1:2)}
        ${p.approvalStatus==='pending' ? `<p class="po-hint">${esc(t('ch.status.pending_approval'))} · ${esc(p.approverName || '—')}</p>` : ''}
        ${p.approvalStatus==='rejected' && p.decisionNote ? `<p class="po-hint">${esc(p.decisionNote)}</p>` : ''}
        <p class="cell-sub">PO-${esc(p.id.slice(0, 8))} · ${esc(p.requester || '')} ${esc(p.department || '')} ${esc(p.invoiceRef || '')} ${p.warrantyEnd ? esc(fmtDate(p.warrantyEnd)) : ''} ${p.expectedDelivery?esc(t('v120.delivery')+' · '+fmtDate(p.expectedDelivery)):''}</p>
        ${p.orderedAt?`<div class="flow18"><strong>${esc(t('po.received'))} · ${p.receivedQuantity} / ${p.quantity}</strong>
        <progress max="${p.quantity}" value="${p.receivedQuantity}"></progress>
        ${(p.receipts||[]).map(r=>`<small>${esc(fmtDateTime(r.at))} · ${esc(r.invoice)} × ${r.units}${r.tag?' · '+esc(r.tag):''}</small>`).join('')}</div>`:''}
        ${sorted
          .map(
            (
              q
            ) => `<div class="ops-line" data-idx="${q.i}"><span>${q.i === p.selected ? '✓ ' : ''}${esc(q.vendor)} · ${esc(fmtMoney(q.total, q.currency))}</span>
          ${editable ? button('submit', 'submit') : ''}</div>`
          )
          .join('')}
        <div class="ws-task">
         ${editable ? button('quote', 'add') + button('cancel', 'cancel') : ''}
         ${p.approvalStatus === 'approved' && !p.orderedAt ? button('order', 'order')+`<button class="btn btn-outline btn-sm" data-action="revise">${t('v120.revise.and.request.approval.again')}</button>` : ''}
         ${p.orderedAt && !p.receivedAt ? button('receive', 'receive') : ''}
        </div></details>`;
    }

    el.innerHTML=`<section class="po-desk">
      <a href="#/assets" class="po-back"><span class="ms">arrow_back</span>${esc(t('nav.hardware'))}</a>
      <header class="po-head"><div><h1>${esc(t('po.title'))}</h1><p>${esc(t('po.info'))}</p></div>
        ${button('create','draft')}</header>
      ${data.items.length ? `<div class="po-tools">
        <input type="search" class="input" placeholder="${esc(t('common.search'))}" aria-label="${esc(t('common.search'))}">
        <select class="input" aria-label="${esc(t('common.status'))}"><option value="">${esc(t('common.status'))}</option>
        ${[...new Set(data.items.map(stateOf))].map(k=>`<option value="${k}">${esc(t(k))}</option>`).join('')}</select>
      </div>` : `<section class="po-empty">${progress(0)}<p>${esc(t('po.guide'))}</p></section>`}
      <div class="po-orders">${data.items.map(item).join('')}</div>
      <p hidden data-empty>${esc(t('common.noResults'))}</p>
    </section>`;
    const o=el.querySelector('.po-desk');
    const search=o.querySelector('input'), status=o.querySelector('select');
    function filter(){
      const query=search.value.trim().toLocaleLowerCase(i18nLang());
      let count=0;
      o.querySelectorAll('[data-po]').forEach((row,i)=>{
        const p=data.items[i];
        const text=[p.item,'PO-'+p.id,p.requester,p.department,p.invoiceRef,...p.quotes.map(q=>q.vendor)].join(' ');
        row.hidden=!!((status.value && stateOf(p)!==status.value)||!text.toLocaleLowerCase(i18nLang()).includes(query));
        if(!row.hidden) count++;
      });
      o.querySelector('[data-empty]').hidden=count>0;
    }
    search?.addEventListener('input',filter);
    status?.addEventListener('change',filter);
    o.querySelector('[data-po][open]')?.scrollIntoView({block:'nearest'});
    o.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const action = b.dataset.action,
        id = b.closest('[data-po]')?.dataset.po;
      const current = data.items.find((x) => x.id === id);
      const index = b.closest('[data-idx]')?.dataset.idx;
      let previewBox, previewVersion=0, ready=false;
      async function preview(person) {
        const version=++previewVersion;
        ready=false;
        const submit=previewBox.closest('.modal').querySelector('[form=modal-form]');
        submit.disabled=true;
        previewBox.textContent=person?t('common.loading'):'';
        if(!person)return;
        try {
          const result=await api(url,{method:'POST',body:{action:'preview',id,index,requester:person.id}});
          if(version!==previewVersion)return;
          previewBox.textContent=t('hr.reviewer')+' · '+result.steps.map(step=>step.join(', ')).join(' → ');
          ready=true;
          submit.disabled=false;
        } catch(err) {
          if(version===previewVersion)previewBox.textContent=errorText(err.message);
        }
      }
      const hardware=action==='receive' && !current.consumableId;
      const canRegister=hardware && Auth.canIam('asset','create');
      if(canRegister){
        try { await Companies.load(); } catch(err) { toast(err.message,'error'); return; }
      }
      if(!o.isConnected) return;
      let readReceipt;
      const forms = {
        create: [{ ...field('item'), placeholder:t('cat.findPh') }, { ...field('quantity', 'number'), value: 1 }],
        revise: [{type:'html',full:true,html:esc(t('v120.cancel.approval.and.reopen.the.purchase'))}],
        quote: [field('vendor'), field('total', 'number'), rates()],
        submit: [
          { name: 'requester', type: 'employeeSearch', full: true, label: t('tk.requester'), required: true, onChange:preview },
          {type:'html',full:true,html:'<div data-po-preview role="status"></div>'},
        ],
        receive: action!=='receive'?[]:[
          field('invoice'),
          ...(hardware ? [
            {type:'html',full:true,html:receiptFields(canRegister,current)},
            field('warranty','date',false)
          ] : [
            {name:'units',type:'number',required:true,label:t('po.quantity'),value:current.quantity-current.receivedQuantity},
            {type:'html',full:true,html:esc(t('po.stock'))}
          ]),
        ],
        order: [{type:'html',full:true,html:
          `<p class="cell-sub">${esc(t('po.info'))}</p>`},{name:'expected',type:'date',label:t('v120.expected.delivery')}],
        cancel: [],
      };
      const requestId=action==='receive'?Array.from(crypto.getRandomValues(new Uint8Array(16)),(b,i)=>
        (i===6?(b&15)|64:i===8?(b&63)|128:b).toString(16).padStart(2,'0')).join('').replace(/(.{8})(.{4})(.{4})(.{4})(.*)/,'$1-$2-$3-$4-$5'):undefined;
      const fields = forms[action];
      if (!fields) return;
      if (current)
        fields.unshift({
          type: 'html',
          full: true,
          html: `<div class="po-summary"><strong>${esc(current.item)} × ${current.quantity}</strong>
            ${current.quotes[index ?? current.selected] ? `<span>${esc(current.quotes[index ?? current.selected].vendor)} · ${esc(fmtMoney(current.quotes[index ?? current.selected].total,current.quotes[index ?? current.selected].currency))}</span>` : ''}
            ${hardware ? `<small>${esc(t('po.received'))} · ${current.receivedQuantity} / ${current.quantity}</small>` : ''}</div>`,
        });
      if(action==='create')fields.unshift({type:'html',full:true,html:progress(0)+`<p class="po-hint">${esc(t('po.guide'))}</p>`});
      let saved;
      formModal({
        title:b.textContent, wide:true, fields,
        submitLabel:action==='create'?'po.create':action==='submit'?'lc.approval':action==='revise'?'common.confirm':b.textContent,
        onClose(){
          if(saved && o.isConnected && !isStaleView(el)) {
            toast(t('common.saved'),'success');
            Views.purchases(el,{open:saved.id});
          }
        },
        onMount(overlay,f){
          overlay.classList.add('po-form');
          if(action==='submit'){
            previewBox=f.querySelector('[data-po-preview]');
            preview(null);
          }
          if(action==='create'){
            const input=f.elements.namedItem('item');
            input.maxLength=160;
            input.autocomplete='off';
            Object.assign(f.elements.quantity,{min:'1',max:'1000000',step:'1'});
            if(Auth.canIam('catalog','read'))api('/catalog').then(rows=>{
              if(!f.isConnected||!Array.isArray(rows))return;
              const list=document.createElement('datalist');
              list.id='po-catalog';
              for(const row of rows)list.append(new Option(row.category,[row.brand,row.model].join(' ')));
              f.append(list);
              input.setAttribute('list',list.id);
            }).catch(()=>{});
            input.focus();
          }
          if(hardware) readReceipt=mountReceipt(f,current);
          if(f.elements.units){
            f.elements.units.min=1;
            f.elements.units.max=current.quantity-current.receivedQuantity;
          }
          if(action==='quote')Object.assign(f.elements.total,{step:'0.01',min:'0.01'});
        },
        onSubmit:async d=>{
          if(action==='submit'&&!ready)throw new Error(t('v18.noManager'));
          try {
            saved=await api(url,{method:'POST',body:{...d,id,index,action,requestId,
              approvalId:current?.approvalId,...(hardware?readReceipt():{})}});
          }catch(err){throw new Error(errorText(err.message));}
        },
      });
    });

};
