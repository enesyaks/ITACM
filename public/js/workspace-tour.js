'use strict';

function workspaceTourSteps(slides, entries, full) {
  const routes = new Set(entries.map(([route]) => route));
  const allowed = slides.filter(s => s.route && routes.has(s.route));
  if (full) return allowed;
  const first = ['dashboard','employees','hardware','handover','reports']
    .map(id => allowed.find(s => s.id === id)).filter(Boolean);
  return first.length ? first : allowed.slice(0,5);
}

function startUiTour(full = false) {
  if (document.querySelector('.wt-dialog')) return;
  const steps = workspaceTourSteps(OB_TOUR, permittedNavEntries(), full).map(obItem);
  if (!steps.length) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'wt-dialog';
  const heading = full ? t('ob.tourNav') : t('hlp.guidedTour');
  dialog.setAttribute('aria-label', heading);
  const icon = name => '<span class="ms" aria-hidden="true">'+esc(name)+'</span>';
  const button = (id, glyph, text) => '<button type="button" class="wt-round" data-'+id+' aria-label="'+esc(text)+'" title="'+esc(text)+'">'+icon(glyph)+'</button>';
  dialog.innerHTML = `
    <div class="wt-shell">
      <header><strong>${icon('explore')}${esc(heading)}</strong>
        <span data-count></span>${button('close','close',t('ob.tourSkip'))}</header>
      <div class="wt-meter"><i></i></div>
      <div class="wt-scroll">
        <nav aria-label="${esc(heading)}">${steps.map((s,index)=>`
          <button type="button" data-step="${index}">${icon(s.icon)}<span>${esc(s.title)}</span></button>`).join('')}</nav>
        <div class="wt-page"></div>
      </div>
      <footer>
        <button class="btn btn-outline" data-prev aria-label="${esc(t('ob.back'))}">${icon('arrow_back')}<span>${esc(t('ob.back'))}</span></button>
        <button class="btn btn-outline" data-open>${esc(t('common.open'))} ${icon('open_in_new')}</button>
        <button class="btn btn-primary" data-next></button>
      </footer>
    </div>`;
  const get = sel => dialog.querySelector(sel);
  const nav = [...dialog.querySelectorAll('[data-step]')];
  let index = 0;
  const page = get('.wt-page');
  function paint(next) {
    if (next < 0 || next >= steps.length) return;
    dialog.classList.remove('wt-enlarged');
    index = next;
    const slide = steps[index];
    // Follow the order of the fields on screen without changing the shared screenshot anchors.
    const order = slide.id === 'handover' && ['en','tr'].includes(i18nLang()) ? [2,3,1] : slide.bullets.map((_,i)=>i+1);
    const s = {...slide, bullets:order.map(n=>slide.bullets[n-1])};
    const spots = tourSpots(s.id).map(h=>({...h,b:order.indexOf(h.b)+1}));
    const last = index === steps.length-1;
    nav.forEach((n,i)=>n.setAttribute('aria-current', i===index?'step':'false'));
    get('[data-count]').textContent = (index+1)+' / '+steps.length;
    get('.wt-meter i').style.width = ((index+1)/steps.length*100)+'%';
    get('[data-prev]').disabled = index===0;
    get('[data-open]').setAttribute('aria-label', t('common.open')+' · '+s.title);
    get('[data-next]').innerHTML = esc(t(last?'ob.tourDone':'ob.next'))+icon(last?'check':'arrow_forward');
    page.innerHTML = `
      <section>
        <h2 tabindex="-1">${esc(s.title)}</h2><p>${esc(s.desc)}</p>
        <div class="wt-points">${s.bullets.map((text,i)=>{
          const positioned = spots.some(h=>h.b===i+1);
          const tag = positioned ? 'button' : 'div';
          return '<'+tag+(positioned?' type="button" data-point="'+(i+1)+'" aria-pressed="false"':'')+'><b>'+(i+1)+'</b><span>'+esc(text)+'</span></'+tag+'>';
        }).join('')}</div>
      </section>
      <div class="wt-art">
        <button class="wt-zoom" type="button" aria-label="${esc(t('common.view'))}" aria-expanded="false">${icon('zoom_in')}</button>
        <div class="wt-shot" dir="ltr">
          <img src="${tourShotUrl(s.preview)}" alt="${esc(s.title)}" width="1320" height="758">
          ${spots.map(h=>`<button type="button" data-pin="${h.b}" aria-label="${esc(s.bullets[h.b-1])}" aria-pressed="false" style="left:${h.x}%;top:${h.y}%">${h.b}</button>`).join('')}
        </div>
        ${s.tip?`<p>${icon('lightbulb')}${esc(s.tip)}</p>`:''}
      </div>`;
    const shot = get('img');
    const zoom = get('.wt-zoom');
    zoom.onclick=()=>{
      const enlarged=dialog.classList.toggle('wt-enlarged');
      zoom.setAttribute('aria-expanded',String(enlarged));
      zoom.setAttribute('aria-label',t(enlarged?'common.close':'common.view'));
      zoom.innerHTML=icon(enlarged?'zoom_out':'zoom_in');
      get('.wt-scroll').scrollTop=0;
      get('.wt-scroll').scrollLeft=0;
    };
    shot.onerror = () => {
      if (!shot.isConnected) return;
      if (shot.getAttribute('src') !== tourShotUrl(s.preview,'en')) {
        shot.src=tourShotUrl(s.preview,'en');
        return;
      }
      zoom.hidden=true;
      get('.wt-shot').hidden = true;
      page.querySelectorAll('[data-point]').forEach(b=>{b.disabled=true;});
    };
    get('.wt-scroll').scrollTop=0;
    nav[index].scrollIntoView({block:'nearest',inline:'nearest'});
    get('h2').focus({preventScroll:true});
  }
  function move(delta) {
    if (index+delta === steps.length) dialog.close();
    else paint(index+delta);
  }
  dialog.onclick=e=>{
    const b=e.target.closest('button');
    if(!b)return;
    const d=b.dataset;
    if ('close' in d) dialog.close();
    else if ('prev' in d) move(-1);
    else if ('next' in d) move(1);
    else if ('step' in d) paint(Number(d.step));
    else if ('open' in d) {
      const route=steps[index].route;
      dialog.close();
      if(permittedNavEntries().some(([r])=>r===route)) location.hash=route;
    } else if(d.pin || d.point){
      const selected=b.getAttribute('aria-pressed')==='true'?null:(d.pin||d.point);
      page.querySelectorAll('[aria-pressed]').forEach(el=>{
        el.setAttribute('aria-pressed',String((el.dataset.pin||el.dataset.point)===selected));
      });
      if(selected)get(d.pin?'[data-point="'+selected+'"]':'.wt-shot').scrollIntoView({block:'nearest'});
    }
  };
  dialog.onkeydown=e=>{
    e.stopPropagation();
    if(dialog.classList.contains('wt-enlarged')){
      if(e.key==='Escape'){e.preventDefault();get('.wt-zoom').click();}
      return;
    }
    if(e.altKey||e.metaKey||e.ctrlKey)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();
      const forward = (e.key==='ArrowRight') === (getComputedStyle(dialog).direction!=='rtl');
      paint(index+(forward?1:-1));
    }
  };
  dialog.oncancel=e=>{
    if(dialog.classList.contains('wt-enlarged')){e.preventDefault();get('.wt-zoom').click();}
  };
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  paint(0);
  return dialog;
}
