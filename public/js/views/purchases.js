/** Purchasing: Orders for those who buy, Budget for them and for whoever budgets are shared with. */
Views.purchases = async function (el, params = {}) {
  const canBuy = Purchasing.buys();
  const tab = canBuy && params.tab !== 'budget' ? 'orders' : 'budget';
  el.innerHTML = `${pageHead('nav.purchases', 'po.sub', tab === 'orders'
    ? `<button class="btn btn-primary" type="button" data-po-new><span class="ms">add</span> ${esc(t('po.draft'))}</button>` : '')}
    ${canBuy ? `<nav class="po-tabs" aria-label="${esc(t('nav.purchases'))}">${[['orders', '#/purchases'], ['budgets', '#/purchases?tab=budget']]
      .map(([key, href]) => `<a class="btn" href="${href}"${(key === 'orders') === (tab === 'orders') ? ' aria-current="page"' : ''}>${esc(t('po.' + key))}</a>`).join('')}</nav>` : ''}
    <div data-po-body><div class="view-loading"><div class="spinner"></div><span>${esc(t('common.loading'))}</span></div></div>`;
  const body = el.querySelector('[data-po-body]');
  if (tab === 'budget') return purchaseBudgets(body);
  return purchaseOrders(el, body, params);
};

async function purchaseOrders(el, host, params) {
    const focusIds=csvList(params.open);
    const generation=el.dataset.navGen;
    const url = '/dashboard/purchases';
    const show = (ids) => Views.purchases(el, { open: ids.join(',') });
    const reload = () => show([...host.querySelectorAll('[data-po][open]')].map((x) => x.dataset.po));
    let data;
    try {
      data = await api(url);
    } catch (err) {
      toast(err.message, 'error');
      host.innerHTML = `<p class="po-hint" role="alert">${esc(err.message)}</p>`;
      return;
    }
    if (!host.isConnected || el.dataset.navGen!==generation || isStaleView(el)) return;
    const oldOnes = (p) => data.replacements.filter((r) => r.draftId === p.id);
    // An order whose old devices still wait is not finished: keep it among the open ones.
    const finished = (p) => !!p.receivedAt && !oldOnes(p).length;
    data.items.sort((a, b) => finished(a) - finished(b));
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
        'Select an active requester':'po.pickActive',
        'This purchase is no longer open':'po.moved',
        'Manager approval is required':'po.moved',
        'Purchase changed. Revise and request approval again.':'po.reapprove',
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
          (add?serial:tag).dispatchEvent(new Event('input',{bubbles:true}));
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
    /* A delivery smaller than the order: the receiver says which old devices it replaces. */
    const pickOld = (p) => `<fieldset class="po-pick" hidden><legend>${esc(t('old.pick'))}</legend>
      <output aria-live="polite"></output>${oldDeviceChoices(p.renewals)}</fieldset>`;
    function mountOld(f, waiting) {
      const box = f.querySelector('.po-pick'), boxes = [...box.querySelectorAll('input')];
      const units = () => (f.elements.serialList && !f.elements.serialList.closest('fieldset').disabled
        ? f.elements.serialList.value.split(/\r?\n/).filter((x) => x.trim()).length : 1);
      const chosen = () => boxes.filter((x) => x.checked);
      function update() {
        const need = units();
        // Everything that still waits has arrived: there is nothing to choose.
        box.hidden = !need || need >= waiting.length;
        const full = chosen().length >= need;
        boxes.forEach((x) => { x.disabled = !x.checked && full; });
        box.querySelector('output').textContent = t('old.pickCount').replace('{n}', need).replace('{m}', chosen().length);
        boxes[0].setCustomValidity(box.hidden || chosen().length === need ? '' : box.querySelector('output').textContent);
      }
      f.addEventListener('input', update);
      f.querySelector('.po-intake').addEventListener('click', () => setTimeout(update));
      update();
      return () => {
        update();
        if (box.hidden) return {};
        if (chosen().length !== units()) throw new Error(box.querySelector('output').textContent);
        return { replaces: chosen().map((x) => x.value) };
      };
    }
    function item(p) {
      const rejected = p.approvalStatus === 'rejected';
      const editable = !p.approvalId || p.approvalStatus === 'cancelled' || rejected;
      const state=stateOf(p);
      const sorted = p.quotes
        .map((q, i) => ({ ...q, i }))
        .sort((a, b) => a.currency.localeCompare(b.currency) || a.total - b.total);
      const chosen = sorted.length === 1 ? 0 : editable ? null : p.selected;
      const old = p.renewals.length;
      const closing = oldOnes(p);
      const unit = p.receivedAt && !p.consumableId && p.selected != null && p.receipts.some((x) => x.tag);
      return `<details class="dv-sec" data-po="${esc(p.id)}" ${focusIds.includes(p.id)?'open':''}><summary>${esc(p.item)} × ${p.quantity} · ${esc(t(state))}${
        closing.length ? ` <span class="pill pill-amber">${esc(t('old.title'))} · ${closing.length}</span>` : ''}</summary>
        ${rejected ? `<section class="po-rejection">
          <strong><span class="ms" aria-hidden="true">cancel</span>${esc(t('mtk.apRejected'))}</strong>
          <span>${esc([p.decidedBy,p.decidedAt && fmtDateTime(p.decidedAt)].filter(Boolean).join(' · '))}</span>
          ${p.decisionNote ? `<div><b>${esc(t('v120.rejection.reason'))}</b><div>${esc(p.decisionNote)}</div></div>` : ''}
        </section>` : progress(p.receivedAt?5:p.orderedAt?4:p.approvalStatus==='approved'?3:editable?1:2)}
        ${purchaseDescription(p.requestDescription)}
        ${p.approvalStatus==='pending' ? `<p class="po-hint">${esc(t('ch.status.pending_approval'))} · ${esc(p.approverName || '—')}</p>` : ''}
        ${!rejected && editable && sorted.length > 1 ? `<p class="po-hint">${esc(t('po.managerChoice'))}</p>` : ''}
        ${p.missingLogin ? `<p class="notice notice-amber">${esc(t('po.noLogin'))}</p>` : ''}
        <p class="cell-sub">${esc([p.department, old && t('po.forOld').replace('{n}', old)].filter(Boolean).join(' · '))}</p>
        <p class="cell-sub">${esc(['PO-' + p.id.slice(0, 8), p.requester, p.invoiceRef, p.warrantyEnd && fmtDate(p.warrantyEnd),
          p.expectedDelivery && `${t('v120.delivery')} · ${fmtDate(p.expectedDelivery)}`].filter(Boolean).join(' · '))}</p>
        ${p.orderedAt?`<div class="flow18"><strong>${esc(t('po.received'))} · ${p.receivedQuantity} / ${p.quantity}</strong>
        <progress max="${p.quantity}" value="${p.receivedQuantity}"></progress>
        ${(p.receipts||[]).map(r=>`<small>${esc(fmtDateTime(r.at))} · ${esc(r.invoice)} × ${r.units}${r.tag?' · '+esc(r.tag):''}</small>`).join('')}</div>`:''}
        ${unit ? `<p class="po-hint">${esc(t('po.unitPrice').replace('{amount}', () => fmtMoney(p.quotes[p.selected].total / p.quantity, p.quotes[p.selected].currency)))}</p>` : ''}
        ${sorted.map((q) => {
          const text = `${esc(q.vendor)} · ${esc(fmtMoney(q.total, q.currency))}`;
          const title = `<span>${!editable && q.i === p.selected ? '✓ ' : ''}${text}${offerDescription(q)}</span>`;
          return `<div class="ops-line po-offer-row">${editable
            ? `<button type="button" class="po-edit-offer" data-action="editQuote" data-index="${q.i}">
                ${title}<span class="ms" aria-hidden="true">edit</span><span>${esc(t('common.edit'))}</span></button>`
            : title}${offerFile(q)}</div>`;
        }).join('')}
        ${rejected || p.receivedAt ? '' : `<div data-balance aria-live="polite">${purchaseBalance(p.balances[chosen])}</div>`}
        <div class="ws-task">
         ${p.missingNotice && !p.missingLogin ? button('notify','notify') : ''}
         ${editable && sorted.length ? `<button class="btn btn-primary" type="button" data-action="submit">${esc(t(rejected?'vf.resend':'lc.approval'))}</button>` : ''}
         ${editable ? button('quote', 'add') + button('cancel', 'cancel') : ''}
         ${p.approvalStatus === 'approved' && !p.orderedAt ? button('order', 'order')+`<button class="btn btn-outline btn-sm" data-action="revise">${t('v120.revise.and.request.approval.again')}</button>` : ''}
         ${p.orderedAt && !p.receivedAt ? button('receive', 'receive') : ''}
        </div>${closing.length ? oldDevices(closing) : ''}</details>`;
    }
    /** Old devices whose replacement arrived, each with the one step that comes next. */
    function oldDevices(list) {
      const act = (r, action, key) => `<button type="button" class="btn btn-outline btn-sm" data-old="${action}" data-asset="${esc(r.assetId)}">${esc(t(key))}</button>`;
      const line = (r) => {
        const steps = {
          assign: Auth.canIam('handover', 'create') && Auth.canIam('asset', 'read') ? act(r, 'assign', 'old.assign') : '',
          return: Auth.canIamOp('asset', 'unassign') ? act(r, 'return', 'old.return') : '',
          dispose: (lifeButton() ? act(r, 'wipe', 'old.wipe') : '') + (Auth.canIam('asset', 'sell') ? act(r, 'sell', 'lc.sale') : ''),
          disposing: lifeButton() ? act(r, 'wipe', 'old.wipe') : '',
        }[r.nextStep] || '';
        const [tone, text] = r.nextStep === 'disposing' ? ['amber', t('old.disposing')]
          : r.status === 'Assigned' ? ['blue', t('old.held')]
            : [r.status === 'In Stock' ? 'emerald' : 'slate', statusLabel(r.status)];
        const keep = r.nextStep === 'disposing' ? '' : act(r, 'keep', 'cf.keep.ok');
        return `<div class="ops-line po-old"><span><b class="mono">${esc(r.assetTag)}</b> · ${esc(r.holderName || [r.brand, r.model].filter(Boolean).join(' '))}
          ${r.newAssetTag ? `<small><span class="po-arrow" aria-hidden="true">→</span> <span class="mono">${esc(r.newAssetTag)}</span></small>` : ''}
          <span class="pill pill-${tone}">${esc(text)}</span></span><span class="po-steps">${steps}${keep}</span></div>`;
      };
      const rest = list.slice(4);
      return `<section class="card card-pad po-closing"><strong>${esc(t('old.title'))}</strong>
        <p class="cell-sub">${esc(t('old.sub').replace('{n}', list.length))}</p>
        ${list.slice(0, 4).map(line).join('')}
        ${rest.length ? `<details><summary>${esc(t('old.more').replace('{n}', rest.length))}</summary>${rest.map(line).join('')}</details>` : ''}</section>`;
    }
    async function closeOld(action, r, button) {
      button.disabled = true;
      try {
        if (action === 'assign') {
          await api('/handovers/basket/' + encodeURIComponent(r.newAssetId), { method: 'PUT', body: { selected: true } });
          location.hash = '#/handover?employee=' + encodeURIComponent(r.holderId);
        } else if (action === 'keep') {
          const kept = await confirmAction('keep', { name: r.assetTag, sub: [[r.brand, r.model].filter(Boolean).join(' '), r.holderName],
            refresh: reload, run: () => api(url, { method: 'POST', body: { action: 'keep', assetId: r.assetId } }) });
          if (kept) { toast(t('common.saved'), 'success'); reload(); }
        } else if (action === 'return') returnAssetForm({ id: r.assetId, assetTag: r.assetTag }, reload);
        else if (action === 'wipe') await openLife(reload, 'wipe', r.assetTag);
        else if (action === 'sell') openSaleForm({ ...r, id: r.assetId, currentEmployeeName: r.holderName }, await api('/assets/' + r.assetId + '/sale-options'), reload);
      } catch (err) {
        toast(err.message, 'error');
        if ([404, 409].includes(err.status)) reload();
      } finally {
        button.disabled = false;
      }
    }


    host.innerHTML=`<section class="po-desk">
      ${data.items.length ? `<div class="po-tools">
        <input type="search" class="input" placeholder="${esc(t('common.search'))}" aria-label="${esc(t('common.search'))}">
        <select class="input" aria-label="${esc(t('common.status'))}"><option value="">${esc(t('common.status'))}</option>
        ${[...new Set(data.items.map(stateOf))].map(k=>`<option value="${k}">${esc(t(k))}</option>`).join('')}</select>
      </div>` : `<section class="po-empty">${progress(0)}<p>${esc(t('po.guide'))}</p></section>`}
      <div class="po-orders">${data.items.map(item).join('')}</div>
      <p hidden data-empty>${esc(t('common.noResults'))}</p>
    </section>`;
    const o=host.querySelector('.po-desk');
    const search=o.querySelector('.po-tools input'), status=o.querySelector('.po-tools select');
    function filter(){
      const query=search.value.trim().toLocaleLowerCase(i18nLang());
      let count=0;
      o.querySelectorAll('[data-po]').forEach((row,i)=>{
        const p=data.items[i];
        const text=[p.item,'PO-'+p.id,p.requester,p.department,p.invoiceRef,...p.renewals.map(x=>x.tag),...p.quotes.map(q=>q.vendor)].join(' ');
        row.hidden=!!((status.value && stateOf(p)!==status.value)||!text.toLocaleLowerCase(i18nLang()).includes(query));
        if(!row.hidden) count++;
      });
      o.querySelector('[data-empty]').hidden=count>0;
    }
    search?.addEventListener('input',filter);
    status?.addEventListener('change',filter);
    o.querySelector('[data-po][open]')?.scrollIntoView({block:'nearest'});
    o.querySelectorAll('[data-offer-file]').forEach(btn => btn.onclick = () =>
      viewAuthed('/api/dashboard/purchases/'+encodeURIComponent(btn.closest('[data-po]').dataset.po)+'/documents/'+encodeURIComponent(btn.dataset.offerFile)+'/download'));
    el.querySelector('[data-po-new]').onclick = (e) => act(e.currentTarget);
    o.addEventListener('click', (e) => {
      const step = e.target.closest('[data-old]');
      if (step) return closeOld(step.dataset.old, data.replacements.find((r) => r.assetId === step.dataset.asset), step);
      const b = e.target.closest('[data-action]');
      if (b) act(b);
    });
    async function act(b) {
      const action = b.dataset.action || 'create',
        id = b.closest('[data-po]')?.dataset.po;
      const current = data.items.find((x) => x.id === id);
      const quoteCount = action === 'submit' ? current.quotes.length : undefined;
      const quoteVersions = action === 'submit' ? current.quotes.map(q => q.version ?? 0) : undefined;
      const quoteIndex = action === 'editQuote' ? Number(b.dataset.index) : undefined;
      const editing = current?.quotes[quoteIndex];
      let fileInput;
      let policy, previewBox, previewVersion=0, ready=false, person=null, moved=false;
      async function preview(chosen) {
        person=chosen;
        const version=++previewVersion;
        ready=false;
        const submit=previewBox.closest('.modal').querySelector('[form=modal-form]');
        submit.disabled=true;
        previewBox.textContent=person?t('common.loading'):
          current.deviceDepartment?t('hr.department')+' · '+current.department:'';
        if(!person)return;
        try {
          const result=await api(url,{method:'POST',body:{action:'preview',id,quoteCount,quoteVersions,requester:person.id}});
          if(version!==previewVersion)return;
          policy=result.policy;
          previewBox.innerHTML=`<span>${esc(t('hr.reviewer')+' · '+result.steps.map(step=>step.join(', ')).join(' → '))}</span>
            ${result.budgetDepartment ? `<span>${esc(t('po.limit'))} · ${esc(result.budgetDepartment)}</span>` : ''}
            ${result.missingLogin ? `<p class="notice notice-amber">${esc(t('po.noLogin'))}</p>` : ''}
            ${purchaseBalance(result.balance)}`;
          ready=!result.missingLogin;
          submit.disabled=!ready;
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
      let readReceipt, readOld = () => ({});
      const waiting = hardware ? current.renewals.filter((x) => !x.replacedAt) : [];
      const offerFields = [
        { name:'description', label:'tk.description', type:'textarea', full:true, value:editing?.description || '' },
        { type:'html',full:true,html:`<label>${esc(t('tk.attach'))}<input data-offer-upload type="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label><small>${esc(t('tk.attachHint'))}</small>` }
      ];
      const description = { name:'requestDescription', type:'textarea', full:true, label:'po.description', value:current?.requestDescription || '' };
      const forms = {
        create: [{ ...field('item'), placeholder:t('cat.findPh') }, { ...field('quantity', 'number'), value: 1 }, description],
        revise: [{type:'html',full:true,html:esc(t('v120.cancel.approval.and.reopen.the.purchase'))}],
        quote: [field('vendor'), field('total', 'number'), rates(), ...offerFields],
        editQuote: offerFields,
        submit: [
          { name: 'requester', type: 'employeeSearch', full: true, label: t('tk.requester'), required: true, onChange:preview,
            ...(action === 'submit' ? requesterSource(current) : {}) },
          description,
          {type:'html',full:true,html:'<div data-po-preview role="status"></div>'},
        ],
        receive: action!=='receive'?[]:[
          field('invoice'),
          ...(hardware ? [
            {type:'html',full:true,html:receiptFields(canRegister,current)},
            ...(waiting.length > 1 ? [{type:'html',full:true,html:pickOld(current)}] : []),
            field('warranty','date',false)
          ] : [
            {name:'units',type:'number',required:true,label:t('po.quantity'),value:current.quantity-current.receivedQuantity},
            {type:'html',full:true,html:esc(t('po.stock'))}
          ]),
        ],
        order: [{type:'html',full:true,html:
          `<p class="cell-sub">${esc(t('po.info'))}</p><div data-order-balance>${purchaseBalance(current?.balance)}</div>`},{name:'expected',type:'date',label:t('v120.expected.delivery')}],
        notify: [{type:'html',full:true,html:`<p>${esc(t('hr.reviewer'))} · ${esc(current?.approverName)}</p>`}],
        cancel: [],
      };
      const requestId=action==='receive'?Array.from(crypto.getRandomValues(new Uint8Array(16)),(b,i)=>
        (i===6?(b&15)|64:i===8?(b&63)|128:b).toString(16).padStart(2,'0')).join('').replace(/(.{8})(.{4})(.{4})(.{4})(.*)/,'$1-$2-$3-$4-$5'):undefined;
      const fields = forms[action];
      if (current)
        fields.unshift({
          type: 'html',
          full: true,
          html: `<div class="po-summary"><strong>${esc(current.item)} × ${current.quantity}</strong>
            ${(action === 'submit' ? current.quotes : [editing || current.quotes[current.selected]]).filter(Boolean).map(q =>
              `<span>${esc(q.vendor)} · ${esc(fmtMoney(q.total,q.currency))}${editing ? '' : offerDescription(q)}</span>`).join('')}
            ${editing ? offerFile(editing) : ''}
            ${quoteCount > 1 ? `<small>${esc(t('po.managerChoice'))}</small>` : ''}
            ${hardware ? `<small>${esc(t('po.received'))} · ${current.receivedQuantity} / ${current.quantity}</small>` : ''}</div>`,
        });
      if(action==='create')fields.unshift({type:'html',full:true,html:progress(0)+`<p class="po-hint">${esc(t('po.guide'))}</p>`});
      let saved;
      formModal({
        title:editing ? t('common.edit')+' · '+editing.vendor : b.textContent.replace(/^add\s*/,''), wide:true, fields,
        submitLabel:editing?'common.save':action==='create'?'po.create':action==='submit'?(current.approvalStatus==='rejected'?'vf.resend':'lc.approval'):action==='revise'?'common.confirm':b.textContent,
        onClose(){
          if(saved && o.isConnected && el.dataset.navGen===generation) {
            toast(t('common.saved'),'success');
            show([saved.id]);
          } else if(moved && o.isConnected) Promise.resolve().then(reload);
        },
        onMount(overlay,f){
          overlay.classList.add('po-form');
          if(action==='submit'){
            previewBox=f.querySelector('[data-po-preview]');
            preview(null);
          }
          if(action==='create'){
            const input=f.elements.namedItem('item');
            Object.assign(f.elements.quantity,{min:'1',max:'1000000',step:'1'});
            suggestProducts(input);
            input.focus();
          }
          if(hardware) readReceipt=mountReceipt(f,current);
          if(waiting.length>1) readOld=mountOld(f,waiting);
          // Other orders may have been placed since this page was opened.
          if(action==='order')api(url).then(now=>{
            const box=f.querySelector('[data-order-balance]'),fresh=now.items.find(x=>x.id===id);
            if(box&&fresh)box.innerHTML=purchaseBalance(fresh.balance);
          }).catch(()=>{});
          if(f.elements.units){
            f.elements.units.min=1;
            f.elements.units.max=current.quantity-current.receivedQuantity;
          }
          fileInput = f.querySelector('[data-offer-upload]');
          if (f.elements.requestDescription) f.elements.requestDescription.maxLength = 2000;
          if (fileInput) f.elements.description.maxLength = 2000;
          if (editing) f.querySelectorAll('[data-offer-file]').forEach(btn => btn.onclick = () =>
            viewAuthed('/api/dashboard/purchases/'+encodeURIComponent(id)+'/documents/'+encodeURIComponent(btn.dataset.offerFile)+'/download'));
          if(action==='quote')Object.assign(f.elements.total,{step:'0.01',min:'0.01'});
        },
        onSubmit:async d=>{
          if(action==='submit'&&!ready)throw new Error(t('v18.noManager'));
          const file = fileInput?.files[0];
          let attachment;
          if (file) {
            if (file.size > 8 * 1024 * 1024) throw new Error(t('doc.tooLarge'));
            const base64 = await new Promise((resolve,reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result);
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(file);
            });
            attachment = {filename:file.name,base64};
          }
          try {
            saved=await api(url,{method:'POST',body:{...d,id,quoteCount,quoteVersions,attachment,action,requestId,
              ...(action === 'submit' ? {policy,requestDescription:d.requestDescription ?? ''} : {}),
              ...(editing ? {quoteIndex,version:editing.version ?? 0,description:d.description ?? ''} : {}),
              approvalId:current?.approvalId,...(hardware?readReceipt():{}),...readOld()}});
          }catch(err){
            // Approvers and budget are read again, so what is sent next is what is shown.
            if(err.details?.code==='purchase_route_changed')await preview(person);
            // These choices come from the page itself: a refusal means somebody else was faster.
            const old=['submit','revise','cancel'].includes(action)&&err.message==='Invalid purchase details';
            const text=old?t('po.moved'):errorText(err.message);
            moved=moved||err.status===409||text===t('po.moved')||text===t('po.reapprove');
            throw new Error(text);
          }
        },
      });
    }
}

/** Budget and sharing forms. Sharing is for the Owner and an unrestricted Admin, as before. */
async function setupPlan(host, year, reload, used, policy) {
  const path = '/assets/renewals/access';
  try {
    const shares = Auth.can('manageRenewals');
    const { managers, departments, grants } = shares ? await api(path)
      : { managers: [], grants: [], departments: (await departmentNames(used)).map((name) => ({ id: name, name })) };
    const dept = departments.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    const picker = `<label>${t('hr.department')}<select class="input" required name="department"><option value="">—</option>${dept}</select></label>`;
    host.innerHTML = `<details class="card card-pad"><summary><span class="ms">savings</span> ${t('po.budget')} · ${year}</summary>
    <form data-plan>${picker}
    <label>${t('po.currency')}<select class="input" name="currency">${Intl.supportedValuesOf('currency')
      .map((c) => `<option ${c === appCurrency() ? 'selected' : ''}>${c}</option>`)
      .join('')}</select></label>
    <label>${t('po.limit')}<input class="input" name="amount" type="number" required min="0.01" step="0.01"></label>
    <button class="btn btn-primary">${t('common.save')}</button></form></details>
    ${shares ? `<details class="card card-pad"><summary><span class="ms">group_add</span> ${t('lc.share')}</summary>
    <p>${t('lc.scope')}</p>
    <form data-share><label>${t('hr.manager')}<select required class="input" name="user"><option value="">—</option>
    ${managers.map((m) => `<option value="${m.id}">${esc(m.full_name)} · ${esc(m.email)}</option>`).join('')}</select></label>
    ${picker}<button class="btn btn-primary" ${managers.length ? '' : 'disabled'}>${t('lc.share')}</button></form>
    ${!managers.length ? t('lc.empty') : ''}
    ${grants.map((g, i) => `<div><span><strong>${esc(g.full_name)} · ${esc(g.name)}</strong><br>${esc(g.email)}</span><button class="btn btn-outline" data-remove="${i}">${t('common.remove')}</button></div>`).join('')}</details>` : ''}`;
    if (policy && shares) {
      const modes = {off:'ops.action.off',department:'po.byDepartment',central:'po.central'};
      host.insertAdjacentHTML('afterbegin', `<section class="card card-pad po-policy">
        <strong>${esc(t('po.tracking'))}</strong>
        <p class="cell-sub">${esc(t('po.policyHint'))}</p>
        <form><label>${esc(t('po.tracking'))}<select class="input" name="mode">
          ${Object.entries(modes).map(([key,label])=>`<option value="${key}" ${policy.mode===key?'selected':''}>${esc(t(label))}</option>`).join('')}
        </select></label>${picker}<button class="btn btn-primary">${esc(t('common.save'))}</button></form>
      </section>`);
      const form = host.querySelector('.po-policy form');
      const {mode,department} = form.elements;
      const submit = form.querySelector('button');
      department.value = departments.find(d => d.name === policy.department)?.id || '';
      function sync() {
        department.disabled = mode.value !== 'central';
        department.closest('label').hidden = department.disabled;
        submit.disabled = mode.value === policy.mode && (department.disabled || departments.find(d => d.id === department.value)?.name === policy.department);
      }
      sync();
      form.onchange = sync;
      form.onsubmit = async e => {
        e.preventDefault();
        submit.disabled=true;
        try {
          await api('/dashboard/budgets/policy',{method:'PUT',body:{mode:mode.value,
            department:mode.value==='central' ? departments.find(d=>d.id===department.value)?.name : null}});
          toast(t('common.saved'),'success');
          reload();
        } catch(err) { toast(err.message,'error'); sync(); }
      };
    }
    const reread = async () => {
      await setupPlan(host, year, reload, used, policy);
      host.querySelector('details:last-child').open = true;
    };
    async function save(button, body, plan = false) {
      const who = plan ? null : body.enabled ? managers.find(m => m.id === body.user) : grants[button.dataset.remove];
      const about = plan
        ? { name: body.department, sub: [year, fmtMoney(+body.amount, body.currency)] }
        : { name: who?.full_name, sub: [who?.email, departments.find(x => x.id === body.department)?.name || who?.name] };
      button.disabled = true;
      try {
        if (!await confirmAction(plan ? 'budget' : body.enabled ? 'shareOn' : 'shareOff', {
          ...about, errorText: err => err.message === 'Invalid grant' ? t('lc.check') : err.message,
          refresh: plan ? reload : reread,
          run: () => api(plan ? '/dashboard/budgets' : path, { method: 'POST', body }),
        })) return;
        toast(t('common.saved'), 'success');
        if (plan) return reload();
        await reread();
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        button.disabled = false;
      }
    }
    host.querySelector('[data-plan]').onsubmit = (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      body.department = departments.find((x) => x.id === body.department).name;
      save(e.target.querySelector('button'), { ...body, year }, true);
    };
    if (shares) host.querySelector('[data-share]').onsubmit = (e) => {
      e.preventDefault();
      save(e.target.querySelector('button'), {
        ...Object.fromEntries(new FormData(e.target)),
        enabled: true,
      });
    };
    host.querySelectorAll('[data-remove]').forEach(
      (button) =>
        (button.onclick = () => {
          const g = grants[button.dataset.remove];
          save(button, { user: g.user_id, department: g.department_id, enabled: false });
        }),
    );
  } catch (err) {
    host.textContent = err.message;
  }
}

/** Budgets of one year: every department for those who set them, the shared ones for a manager. */
async function purchaseBudgets(host, year = new Date().getFullYear()) {
  const selfService = isPortalUser() || isHrConfined();
  const path = (selfService ? '/me/renewals/report' : '/dashboard/budgets') + '?year=' + year;
  const reload = () => { if (host.isConnected) purchaseBudgets(host, year); };
  host.innerHTML = `<section class="renew-report"><header>
    <form><label>${esc(t('po.year'))} <input class="input" type="number" min="2000" max="2200" required value="${year}"></label>
    <button class="btn btn-outline" aria-label="${esc(t('common.refresh'))}"><span class="ms">refresh</span></button></form>
    ${Auth.can('manageRenewals') ? '<button class="btn btn-outline" data-xlsx disabled><span class="ms">download</span>Excel</button>' : ''}</header>
    <div class="renew-tools"></div><p class="cell-sub">${esc(t('lc.basis'))}</p><div class="renew-grid" aria-live="polite">…</div></section>`;
  const grid = host.querySelector('.renew-grid'), form = host.querySelector('header form'), download = host.querySelector('[data-xlsx]');
  form.onchange = () => { if (form.checkValidity()) form.requestSubmit(); };
  form.onsubmit = (e) => { e.preventDefault(); purchaseBudgets(host, form.querySelector('input').valueAsNumber); };
  if (download) download.onclick = async () => {
    download.disabled = true;
    try {
      const file = await api(`/assets/renewals/report?year=${year}&xlsx=1&lang=${encodeURIComponent(i18nLang())}`);
      const a = document.createElement('a');
      a.href = 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + file.body;
      a.download = `ITACM-${year}.xlsx`;
      a.click();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      download.disabled = false;
    }
  };
  let report;
  try {
    report = await api(path);
  } catch (err) {
    if (grid.isConnected) grid.textContent = err.message;
    return;
  }
  if (!grid.isConnected) return;
  if (report.canEdit) setupPlan(host.querySelector('.renew-tools'), year, reload, report.rows.map((x) => x.department), report.policy);
  const line = (p, currency) => `<li><strong>${esc(p.po)}${p.asset ? ' · ' + esc(p.asset) : ''}</strong><br>${esc(p.item)} × ${p.quantity}${
    currency ? `<br>${esc(t('po.received'))} ${p.received}/${p.quantity} · ${esc(fmtMoney(p.total, currency))} · ${esc(p.ordered ? fmtDate(p.ordered) : t('lc.approvedOpen'))}` : ''}</li>`;
  const card = (x) => {
    const money = (n) => fmtMoney(n, x.currency);
    const ceiling = Math.max(x.planned || 0, x.ordered + x.approved, x.pending, 1);
    const bars = [['po.limit', x.planned], ['po.waiting', x.pending], ['lc.approvedOpen', x.approved], ['po.ordered', x.ordered], ['lc.actual', x.actual]];
    return `<article class="card card-pad"><header><strong>${esc(x.department)} · ${esc(x.currency)}</strong>
      ${x.planned === null ? `<b class="loan-alert">${esc(t('po.noMatch'))}</b>` : x.available < 0 ? `<b class="loan-alert">${esc(t('lc.exceeded'))}</b>` : ''}</header>
      ${x.planned === null ? '' : `<small>${esc(t('po.remaining'))}</small><h2${x.available < 0 ? ' class="po-short"' : ''}>${esc(money(x.available))}</h2>`}
      ${bars.filter(([key]) => key !== 'po.limit' || x.planned !== null).map(([key, n]) =>
        `<label>${esc(t(key))}<b>${esc(money(n))}</b><progress data-bar="${key.split('.')[1]}" value="${n}" max="${ceiling}"></progress></label>`).join('')}
      ${x.items.length ? `<details><summary>${esc(t('po.orders'))} · ${x.items.length}</summary><ul>${x.items.map((p) => line(p, x.currency)).join('')}</ul></details>` : ''}</article>`;
  };
  grid.innerHTML = report.rows.map(card).join('')
    + (report.drafts.length ? `<article class="card card-pad"><strong>${esc(t('lc.refresh'))} · ${esc(t('po.plain'))}</strong><ul>${report.drafts.map((p) => line(p)).join('')}</ul></article>` : '')
    || `<p class="po-hint">${esc(t('po.noMatch'))}</p>`;
  if (download) download.disabled = false;
}
