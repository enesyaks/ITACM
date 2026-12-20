/* Common drawer components. Callers supply only sections available to this viewer. */
const Profile360 = (() => {
  const icon = name => `<span class="ms" aria-hidden="true">${esc(name)}</span>`;
  function hero({ symbol, photo, initials, title, status, type, meta, tag, vip }) {
    return `<header class="p360-hero">
      <div class="p360-avatar">${photo && /^[A-Za-z0-9+/]+=*$/.test(photo) ? '<img src="data:image/jpeg;base64,'+photo+'" alt="" style="width:100%;height:100%;border-radius:inherit;object-fit:cover">' : symbol ? icon(symbol) : esc(initials)}</div>
      <div class="p360-identity">
        <div class="p360-kicker">${esc(type)} 360°${tag ? ' · ' + esc(tag) : ''}</div>
        <h2>${esc(title)}</h2>
        <div class="p360-meta">${meta.filter(Boolean).map(x => '<span>'+esc(x)+'</span>').join('')}</div>
      </div>
      <div class="p360-status">${vip ? '<span class="pill pill-amber">VIP</span>' : ''}${badge(status)}</div>
    </header>`;
  }
  function cards(items) {
    const available = items.filter(Boolean);
    if (!available.length) return '';
    return '<div class="p360-cards">' + available.map(({symbol, label, value, hint, action, tone}) => {
      const el = action ? 'button' : 'div';
      const attrs = action ? `type="button" data-target="${esc(action)}"` : '';
      return `<${el} class="p360-card ${tone || ''}" ${attrs}>
        <span class="p360-label">${icon(symbol)}${esc(label)}${action ? icon('arrow_outward') : ''}</span>
        <strong>${esc(String(value ?? '—'))}</strong>${hint ? '<small>'+esc(hint)+'</small>' : ''}
      </${el}>`;
    }).join('') + '</div>';
  }
  function tabs(scope, entries) {
    return `<div class="p360-tabs" role="tablist" aria-label="${esc(scope)} 360°">` +
      entries.filter(Boolean).map(([key, symbol, label, count], i) =>
        `<button type="button" role="tab" data-tab="${key}" id="${scope}-tab-${key}" aria-selected="${i===0}" tabindex="${i===0?0:-1}">
          ${icon(symbol)}${esc(label)}${count == null ? '' : '<small>'+esc(String(count))+'</small>'}
        </button>`).join('') + '</div>';
  }
  function mount(overlay) {
    const root = overlay.querySelector('.p360');
    const buttons = [...root.querySelectorAll('[role=tab]')];
    const panels = buttons.map(button => root.querySelector((root.classList.contains('p360-device') ? '#ad-tab-' : '#tab-') + button.dataset.tab));
    function select(button, focus = false) {
      buttons.forEach((tab, i) => {
        const active = tab === button;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
        panels[i].hidden = !active;
      });
      if (focus) button.focus({ preventScroll:true });
      if (button.parentElement.scrollWidth > button.parentElement.clientWidth) {
        button.scrollIntoView({block:'nearest', inline:'nearest'});
      }
    }
    buttons.forEach((button,i) => {
      const panel = panels[i];
      panel.setAttribute('role','tabpanel');
      panel.setAttribute('aria-labelledby',button.id);
      panel.tabIndex = 0;
      button.setAttribute('aria-controls', panel.id);
      button.addEventListener('click',()=>select(button));
      button.addEventListener('keydown',e=>{
        const delta = document.documentElement.dir === 'rtl' ? -1 : 1;
        const index = {Home:0,End:buttons.length-1,ArrowRight:i+delta,ArrowLeft:i-delta}[e.key];
        if (index === undefined) return;
        e.preventDefault();
        select(buttons[(index+buttons.length)%buttons.length],true);
      });
    });
    select(buttons[0]);
    root.addEventListener('click', e => {
      const key=e.target.closest('[data-target]')?.dataset.target;
      if (!key) return;
      const target=root.querySelector('#'+key);
      if (!target) return;
      const panel=target.closest('[role=tabpanel]');
      if (panel) select(buttons[panels.indexOf(panel)]);
      target.tabIndex=-1;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest'});
    });
  }
  function tickets(node, query, emptyLabel) {
    if (!node) return;
    async function load() {
      node.textContent = t('common.loading');
      try {
        const list = await api('/tickets?' + query);
        if (!node.isConnected) return;
        node.innerHTML = list.length ? list.map(ticket =>
          `<a class="p360-ticket" href="#/tickets?open=${encodeURIComponent(ticket.id)}">
            <span class="mono">${esc(ticket.number)}</span><strong>${esc(ticket.subject)}</strong>
            <span class="pill ${TK_STATUS_PILL[ticket.status] || 'pill-slate'}">${esc(tkStatusLabel(ticket.status))}</span>
          </a>`).join('') : `<div class="ad-empty-block">${esc(t(emptyLabel))}</div>`;
      } catch {
        node.innerHTML=`<button type="button" class="btn btn-outline">${esc(t('ops.retry'))}</button>`;
        node.querySelector('button').onclick=load;
      }
    }
    node.addEventListener('click',e=>{ if(e.target.closest('a')) closeModal(true); });
    load();
  }
  function event(type, plain = false) {
    const map = {
      placed: { pill: 'pill-indigo', icon: 'location_on', label: t('emp.histPlaced') },
      responsible_changed: { pill: 'pill-indigo', icon: 'person_search', label: t('emp.histResponsible') },
      created: { pill: 'pill-blue', icon: 'add_circle', label: t('emp.histCreated') },
      updated: { pill: 'pill-slate', icon: 'edit', label: t('emp.histUpdated') },
      status_changed: { pill: 'pill-amber', icon: 'sync', label: t('emp.histStatus') },
      sold: { pill: 'pill-blue', icon: 'sell', label: t('emp.offboardSell') },
      assigned: { pill: 'pill-indigo', icon: 'assignment_turned_in', label: t('status.assigned') },
      returned: { pill: 'pill-emerald', icon: 'undo', label: t('rep.col.returned') },
      sent_to_repair: { pill: 'pill-amber', icon: 'build', label: t('status.inRepair') },
      repair_update: { pill: 'pill-amber', icon: 'build', label: t('hw.d.secRepair') },
    };
    const m = map[type];
    if (plain) return m?.label || statusLabel(type);
    if (!m) return badge(type);
    return `<span class="pill ${m.pill}"><span class="ms ms-sm">${m.icon}</span> ${esc(m.label)}</span>`;
  }

  return { event, hero, cards, tabs, mount, tickets };
})();
