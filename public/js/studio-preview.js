/* HTML adapter for the same drawing operations used by the PDF renderer. */
const StudioPreview = (() => {
  const qrCache = new Map();
  const fonts = {bold:'700',mono:'500',serif:'600',regular:'400'};
  const family = type => type==='mono'?'monospace':type==='serif'?'Georgia, serif':'Inter, sans-serif';
  const measure = document.createElement('canvas').getContext('2d');
  function qrImage(ref) {
    if (qrCache.has(ref)) return qrCache.get(ref);
    const z=window.ZXing;
    if(!z)return '';
    let matrix;
    try { matrix=new z.QRCodeWriter().encode(ref,z.BarcodeFormat.QR_CODE,128,128,new Map()); }
    catch { return ''; }
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=128;
    const g=canvas.getContext('2d');
    g.fillStyle='#fff';g.fillRect(0,0,128,128);g.fillStyle='#000';
    for(let i=0;i<128;i++)for(let j=0;j<128;j++)if(matrix.get(i,j))g.fillRect(i,j,1,1);
    const url=canvas.toDataURL();
    if(qrCache.size>=100)qrCache.clear();
    qrCache.set(ref,url);
    return url;
  }
  function receipt(ctx,tpl) {
    const out=[];
    const pos=(x,y,w,h)=>`position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;`;
    function box(x,y,w,h,fill,r=0,border){
      out.push(`<div style="${pos(x,y,w,h)}background:${fill||'transparent'};border-radius:${r}px;${border?'border:1px solid '+border:''}"></div>`);
    }
    function text(x,y,w,value,size,color,type='regular',align='left'){
      if(!value)return;
      const str=String(value).replace(/\s+/g,' ').trim();
      measure.font=`${fonts[type]} ${size}px ${family(type)}`;
      const actual=Math.min(size,Math.max(8,size*w/(measure.measureText(str).width||1)));
      out.push(`<div dir="auto" style="${pos(x,y,w,size*1.35)}font:${fonts[type]} ${actual}px/${size*1.3}px ${family(type)};color:${color};text-align:${align};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(str)}</div>`);
    }
    const pen={
      box,text,
      paragraph(x,y,w,h,value,color){
        let size=12;
        for(;size>8;size-=0.25){
          measure.font=`${size}px Inter, sans-serif`;
          if(measure.measureText(value).width/w*size*1.34<h-12)break;
        }
        out.push(`<div dir="auto" style="${pos(x,y,w,h)}color:${color};font:${size}px/1.25 Inter,sans-serif;overflow-wrap:anywhere;overflow:hidden">${esc(value)}</div>`);
      },
      logo(x,y,size,logo,name,color){
        if(/^data:image\/(png|jpe?g);base64,/.test(logo)){
          out.push(`<img alt="" style="${pos(x,y,size,size)}object-fit:contain" src="${esc(logo)}">`);
        }else{
          box(x,y,size,size,color,6,'#fff');
          text(x,y+5,size,(name||'I')[0],18,'#fff','bold','center');
        }
      },
      qr(x,y,size,ref){
        const src=qrImage(ref);
        out.push(`<img alt="" data-studio-qr="${esc(ref)}" ${src?'src="'+src+'"':''} style="${pos(x,y,size,size)}">`);
        if(!src && typeof loadZXing==='function')loadZXing().then(()=>{
          document.querySelectorAll('[data-studio-qr]:not([src])').forEach(img=>{img.src=qrImage(img.dataset.studioQr);});
        }).catch(()=>{}); // The human-readable reference remains available offline.
      },
      device(x,y,color,mobile,category){
        const phone=mobile||/phone|tablet/i.test(category);
        box(x+(phone?5:1),y+1,phone?14:22,phone?22:16,null,3,color);
        if(!phone)box(x+4,y+20,16,2,color);
      }
    };
    const alias={no:'colNo',serial:'colSerial',model:'colModel',condition:'colCondition',ownerCompany:'colOwnerCompany'};
    const labels=new Proxy({assetTag:t('asset.f.assetTag')},{get:(o,k)=>o[k]||t('handover.'+(alias[k]||k))});
    const terms=document.createElement('template');
    terms.innerHTML=ctx.termsHtml||'';
    HandoverStudio.draw({
      ...ctx,terms:Array.from(terms.content.childNodes,n=>n.textContent).join(' ').trim(),
      issued:tpl.deliveredByLabel||labels.issuedBy,received:tpl.receivedByLabel||labels.receivedBy,
    },tpl,labels,pen);
    return `<div class="receipt studio-receipt" dir="ltr">${out.join('')}</div>`;
  }
  function name(tpl){
    const design=HandoverStudio.find(tpl.design);
    if(!design||tpl.id!==design.id||tpl.name!==design.name)return tpl.name||tpl.id;
    return String(design.num).padStart(2,'0')+' · '+(i18nLang()==='tr'?design.tr:design.name);
  }
  return {receipt,name};
})();

// Keep both settings dialogs on the same catalog even while full configuration loads.
function studioTemplates() {
  const saved=AppConfig.handoverTemplates;
  const list=buildTemplatesForSetup('terminal');
  if(saved?.length){
    const missing=list.filter(row=>HandoverStudio.find(row.id)&&!saved.some(tpl=>tpl.id===row.id));
    return [...saved,...missing].slice(0,32);
  }
  const legacy=AppConfig.handoverTemplate;
  if(!legacy)return list;
  const first={...defaultTemplateFields(),id:'default',name:'Standard',...legacy};
  return [first,...list.filter(row=>row.id!==first.id)];
}

function studioViewer(host, getSample, getTemplate, editor=false) {
  let page=0,count=4;
  const samples=[
    ['Lenovo','ThinkPad T14','Laptop'],['Dell','UltraSharp U2723QE','Monitor'],
    ['Apple','iPhone 15','Phone'],['Lenovo','ThinkPad USB-C Dock','Dock'],
  ];
  const items=Array.from({length:25},(_,i)=>{
    const [brand,model,category]=samples[i%samples.length];
    return {brand,model,category,assetTag:'IT-'+(1024+i*7),serialNumber:'SN-DEMO-'+(1024+i),conditionNote:'✓',macAddress:'00:11:22:33:44:55'};
  });
  items[0].ownerCompanyName='ITACM Labs';
  host.innerHTML=`<div class="studio-bar">
    <div class="studio-count" role="group" aria-label="${esc(t('nav.hardware'))}">
      <button type="button" data-count="4">4</button><button type="button" data-count="25">25</button>
    </div><span>${esc(t('nav.hardware'))}</span>
    <button type="button" data-move="-1" aria-label="${esc(t('common.prev'))}">‹</button>
    <output></output><button type="button" data-move="1" aria-label="${esc(t('common.next'))}">›</button>
    <button type="button" data-expand id="${editor?'tc-expand':'studio-expand'}" aria-label="${esc(t('handover.printPreview'))}"><span class="ms">open_in_full</span></button>
  </div><div class="studio-stage"><div class="studio-page" ${editor?'id="tc-preview"':''}></div></div>`;
  const get=s=>host.querySelector(s), paper=get('.studio-page'), stage=get('.studio-stage');
  function fit(){
    const sheet=paper.firstElementChild;
    if(!sheet)return;
    const scale=Math.min(stage.clientWidth/794,stage.clientHeight/Math.max(1122,sheet.scrollHeight));
    if(!scale)return;
    paper.style.setProperty('--sheet-scale',scale);
    paper.style.width=794*scale+'px';
    paper.style.height=Math.max(1122,sheet.scrollHeight)*scale+'px';
  }
  function render(target){
    const tpl=getTemplate(), sample=getSample();
    const rows=items.slice(0,count);
    const pages=handoverPages([rows],tpl,tpl.colOwnerCompany);
    if(target==='first')page=0;
    if(target==='last')page=pages.length-1;
    page=Math.max(0,Math.min(page,pages.length-1));
    const part=pages[page];
    get('output').textContent=(page+1)+' / '+pages.length;
    host.querySelectorAll('[data-count]').forEach(el=>el.setAttribute('aria-pressed',String(+el.dataset.count===count)));
    get('[data-move="-1"]').disabled=!page;
    get('[data-move="1"]').disabled=page===pages.length-1;
    // Clear the previous sheet first. A rendering error must never leave a stale form visible.
    paper.replaceChildren();
    paper.dataset.design=tpl.design;
    try{
      paper.innerHTML=handoverReceiptHTML({...sample,...part,showOwnerCol:tpl.colOwnerCompany,
        pageNum:page+1,pageTotal:pages.length},{...tpl,showReturnSection:part.last&&tpl.showReturnSection});
      fit();
    }catch(error){
      paper.textContent=t('common.error');
      console.error(error);
    }
  }
  host.addEventListener('click',e=>{
    const btn=e.target.closest('button');
    if(!btn)return;
    if(btn.dataset.count){count=+btn.dataset.count;render('first');}
    if(btn.dataset.move){page+=+btn.dataset.move;render();}
    if(btn.hasAttribute('data-expand'))openModal({
      title:StudioPreview.name(getTemplate())+' · '+get('output').textContent,wide:true,stack:true,
      body:`<div class="studio-expanded">${paper.innerHTML}</div>`,
      foot:`<button type="button" class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`
    });
  });
  const observer=new ResizeObserver(()=>{if(!stage.isConnected)observer.disconnect();else fit();});
  observer.observe(stage);
  return {render,items};
}


function mountStudio(overlay,getLogo) {
  const root = overlay.querySelector('#set-design-cards');
  const companies = new Map(), changes = new Map();
  let draft=studioTemplates();
  const list=()=>draft;
  let defaultId=list()[0].id;
  const template=id=>list().find(row=>row.id===id)||list()[0];
  root.innerHTML=`<div class="studio-top"><label>${esc(t('co.title'))}
      <select id="studio-company"><option value="">${esc(t('studio.default'))}</option></select></label>
      <label>${esc(t('handover.template'))}<select id="studio-template"></select></label></div>
    <div class="studio-grid"><div class="studio-choices"></div>
      <div class="studio-preview"></div>
    </div>`;
  const get=s=>root.querySelector(s), scope=get('#studio-company'), picker=get('#studio-template');
  const choices=get('.studio-choices');
  const viewer=studioViewer(get('.studio-preview'),brand,()=>template(effective()||defaultId));
  const preview=()=>viewer.render();
  function effective() {
    if (!scope.value) return defaultId;
    const id=changes.has(scope.value)?changes.get(scope.value):companies.get(scope.value)?.handoverTemplateId;
    return list().some(tpl=>tpl.id===id)?id:'';
  }
  function select(value) {
    if(scope.value)changes.set(scope.value,value||null);
    else defaultId=value;
    redraw();
  }
  function brand(){
    const co=companies.get(scope.value);
    const terms=co?.handoverTerms||overlay.querySelector('#set-terms').value;
    const stock=!terms?.trim()||terms.startsWith('I acknowledge receipt of the equipment listed above');
    return {
      companyName:co?.name||overlay.querySelector('#set-company').value,
      companyLogo:co?.logo||getLogo()||AppConfig.companyLogo,
      companyAddress:co?.address||overlay.querySelector('#set-address').value,
      employeeName:'Ahmet Kaya',employeeId:'90323F06',title:'UI/UX Designer',department:'Design',
      formNo:'HF-385737C7',dateStr:fmtDate(new Date().toISOString()),deliveredByName:Auth.profile?.username||'IT',
      termsHtml:'<p>'+esc(stock?t('handover.termsBody'):terms)+'</p>',
    };
  }
  function redraw() {
    const selected=effective();
    picker.replaceChildren();
    if(scope.value)picker.add(new Option(t('studio.default')+' · '+StudioPreview.name(template(defaultId)),''));
    list().forEach(tpl=>picker.add(new Option(StudioPreview.name(tpl),tpl.id)));
    picker.value=selected;
    choices.querySelectorAll('button').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.tpl===(selected||defaultId))));
    const chosen=choices.querySelector('[aria-pressed=true]');
    if(chosen){
      const view=choices.getBoundingClientRect(),card=chosen.getBoundingClientRect();
      if(card.top<view.top||card.bottom>view.bottom)choices.scrollTop+=card.top-view.top-(view.height-card.height)/2;
      if(card.left<view.left||card.right>view.right)choices.scrollLeft+=card.left-view.left-(view.width-card.width)/2;
    }
    viewer.render('first');
  }
  function rebuild(){
    if(!list().some(tpl=>tpl.id===defaultId))defaultId=list()[0].id;
    const presets=HandoverStudio.designs.map(d=>list().find(x=>x.id===d.id)).filter(Boolean);
    const copies=list().filter(row=>!HandoverStudio.find(row.id)&&HandoverStudio.find(row.design));
    choices.innerHTML=[...presets,...copies].map(tpl=>{
      const html=handoverReceiptHTML({...brand(),companyLogo:null,items:viewer.items.slice(0,4),showOwnerCol:tpl.colOwnerCompany,pageNum:1,pageTotal:1},tpl);
      return `<button type="button" data-tpl="${esc(tpl.id)}"><span class="studio-thumb" aria-hidden="true">${html}</span>
        <strong>${esc(StudioPreview.name(tpl))}</strong><span class="ms">check_circle</span></button>`;
    }).join('');
    redraw();
  }
  scope.onchange=rebuild;
  picker.onchange=()=>select(picker.value);
  choices.addEventListener('click',e=>{
    const btn=e.target.closest('button[data-tpl]');
    if(btn)select(btn.dataset.tpl);
  });
  for(const key of ['company','terms','address'])overlay.querySelector('#set-'+key).addEventListener('input',preview);
  rebuild();
  api('/companies').then(rows=>{
    for(const co of rows){companies.set(co.id,co);scope.add(new Option(co.name,co.id));}
  }).catch(err=>toast(err.message,'error'));
  return {
    preview,
    brand, current:()=>effective()||defaultId,
    apply(rows,selected){
      const removed=new Set(draft.filter(old=>!rows.some(row=>row.id===old.id)).map(row=>row.id));
      const previous=defaultId;
      draft=rows;
      defaultId=rows[0].id;
      for(const [id,co] of companies){
        if(removed.has(changes.has(id)?changes.get(id):co.handoverTemplateId))changes.set(id,null);
      }
      if(selected){
        if(scope.value)changes.set(scope.value,selected);
        else if(defaultId===previous)defaultId=selected;
      }
      rebuild();
    },
    assignments:()=>Array.from(changes,([companyId,templateId])=>({companyId,templateId})),
    ordered:()=>list().slice().sort((a,b)=>Number(b.id===defaultId)-Number(a.id===defaultId)),
  };
}
