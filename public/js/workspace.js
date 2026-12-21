/* Per-account workspace preferences. Keep only local route names, never record contents. */
const Workspace = (() => {
  const key = (name) => 'itacm:workspace:' + (Auth.profile?.uid || Auth.profile?.id || 'guest') + ':' + name;
  function read(name, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key(name))) ?? fallback;
    } catch {
      return fallback;
    }
  }
  function save(name, value) {
    try {
      localStorage.setItem(key(name), JSON.stringify(value));
    } catch {
      toast(t('ws.storage'), 'error');
    }
  }
  const media = matchMedia('(prefers-color-scheme: dark)');
  function theme() {
    const mode = read('theme', 'system');
    document.documentElement.dataset.theme =
      mode === 'dark' || (mode === 'system' && media.matches) ? 'dark' : 'light';
  }
  media.addEventListener('change', theme);
  theme();

  function visit(hash) {
    const recent = read('recent', []);
    if (recent[0] !== hash) save('recent', [hash, ...recent.filter((x) => x !== hash)].slice(0, 6));
    theme();
  }

  function preferences() {
    const modes = ['system', 'light', 'dark'];
    openModal({
      title: t('ws.display'),
      body: `<div class="ws-theme">${modes.map((m, i) => `<button class="btn btn-outline" data-mode="${m}" aria-pressed="${read('theme', 'system') === m}"><span class="ms">${['contrast', 'light_mode', 'dark_mode'][i]}</span>${esc(t('ws.' + m))}</button>`).join('')}</div>
        <label class="ws-lang">${esc(t('common.language'))}<select id="ws-lang"><option value="">${esc(t('ws.defaultLang'))}</option>
        ${Object.entries(I18N_LANGS)
          .map(([code, label]) => `<option value="${code}">${esc(label)}</option>`)
          .join('')}</select></label>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
      onMount(o) {
        const lang = o.querySelector('#ws-lang');
        try {
          lang.value = localStorage.getItem(I18N_LANG_KEY) || '';
        } catch {}
        lang.onchange = () => setLang(lang.value);
        o.querySelectorAll('[data-mode]').forEach(
          (b) =>
            (b.onclick = () => {
              save('theme', b.dataset.mode);
              theme();
              o.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
            })
        );
      },
    });
  }
  document.querySelector('#btn-display').addEventListener('click', preferences);

  function palette(prefill = '') {
    const entries = permittedNavEntries();
    const allowed = new Map(entries);
    const stars = new Set(read('stars', []));
    const recent = read('recent', []);
    const saved = read('queries', []).filter((q) => allowed.has(q.hash.split('?')[0]));
    const commands = [
      ['#/assets', 'asset-new', 'common.addNewAsset', 'asset'],
      ['#/employees', 'emp-new', 'common.addNewEmployee', 'employee'],
      ['#/tickets', 'tk-new', 'tk.new', 'ticket'],
      ['#/org', 'org-add-dept', 'ws.newDept', 'catalog'],
    ].filter(([route, , , resource]) => allowed.has(route) && Auth.canIamOp(resource, 'create'));
    const actions = commands.map(([route, id, label]) => ({
      label: t(label),
      icon: 'add_circle',
      run: async () => {
        if (location.hash.split('?')[0] !== route) {
          history.pushState(null, '', route);
          await navigate();
        }
        document.getElementById(id)?.click();
      },
    }));
    actions.push({ label: t('ws.display'), icon: 'contrast', run: preferences });
    const current = location.hash;
    if (['#/assets', '#/employees'].includes(current.split('?')[0]) && current.includes('?')) {
      actions.unshift({
        label: t('ws.saveFilter'),
        icon: 'bookmark_add',
        run: () =>
          formModal({
            title: t('ws.saveFilter'),
            fields: [{ name: 'name', label: t('ws.filterName'), required: true, full: true }],
            onSubmit: async (d) =>
              save(
                'queries',
                [{ hash: current, label: d.name.slice(0, 80) }, ...saved.filter((x) => x.hash !== current)].slice(
                  0,
                  24
                )
              ),
          }),
      });
    }
    openModal({
      title: t('ws.commands'),
      body: `<label class="gs-prompt-label"><span class="ms">search</span>
        <input type="search" id="ws-q" autocomplete="off" placeholder="${esc(t('topbar.search'))}" value="${esc(prefill)}"></label>
        <div class="ws-results"></div>`,
      onMount(o) {
        const input = o.querySelector('#ws-q'),
          list = o.querySelector('.ws-results');
        const norm = (v) =>
          String(v)
            .toLocaleLowerCase(i18nLang())
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
        let active = 0;
        function select(n) {
          const buttons = [...list.querySelectorAll('[data-command]')];
          active = (n + buttons.length) % buttons.length;
          buttons.forEach((b, i) => b.classList.toggle('current', i === active));
          buttons[active]?.scrollIntoView({ block: 'nearest' });
        }
        function draw() {
          const q = input.value.trim();
          const seen = new Set();
          const rows = [];
          const add = (item, section) => {
            if (!q || norm(item.label).includes(norm(q))) rows.push({ ...item, section });
          };
          const route = (hash, section) => {
            if (seen.has(hash) || !allowed.has(hash)) return;
            seen.add(hash);
            const r = allowed.get(hash);
            add({ hash, icon: r.icon, label: navLabel(r) }, section);
          };
          actions.forEach((a) => add(a, 'ws.actions'));
          saved.forEach((x) => add({ ...x, saved: true, icon: 'bookmark' }, 'ws.filters'));
          stars.forEach((hash) => route(hash, 'ws.favorites'));
          recent.forEach((hash) => route(hash, 'ws.recent'));
          entries.forEach(([hash]) => route(hash, 'ws.pages'));
          if (q)
            rows.unshift({
              label: t('common.search') + ' · ' + q,
              icon: 'search',
              section: 'common.search',
              run: () => globalSearch(q).catch((e) => toast(e.message, 'error')),
            });
          list.innerHTML = rows
            .map(
              (r, i) => `${rows[i - 1]?.section !== r.section ? `<h4>${esc(t(r.section))}</h4>` : ''}
            <div><button data-command="${i}"><span class="ms">${esc(r.icon)}</span>${esc(r.label)}</button>
            ${r.hash ? `<button data-star="${i}" aria-label="${esc(t(r.saved ? 'common.delete' : 'ws.favorites') + ' · ' + r.label)}" aria-pressed="${stars.has(r.hash)}"><span class="ms">${r.saved ? 'delete' : 'star'}</span></button>` : ''}</div>`
            )
            .join('');
          list.onclick = (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.star != null) {
              const r = rows[b.dataset.star];
              if (r.saved) {
                saved.splice(
                  saved.findIndex((x) => x.hash === r.hash),
                  1
                );
                save('queries', saved);
              } else {
                if (stars.has(r.hash)) stars.delete(r.hash);
                else stars.add(r.hash);
                save('stars', [...stars]);
              }
              draw();
              input.focus();
              return;
            }
            const r = rows[b.dataset.command];
            closeModal();
            if (r.run) r.run();
            else location.hash = r.hash;
          };
          select(0);
        }
        input.oninput = draw;
        input.onkeydown = (e) => {
          if (e.isComposing) return;
          if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) e.preventDefault();
          if (e.key === 'Enter') list.querySelector('.current')?.click();
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') select(active + (e.key === 'ArrowDown' ? 1 : -1));
        };
        draw();
        input.focus();
        input.select();
      },
    });
  }

  function dashboard(el) {
    const host = el.querySelector('.grid-metrics');
    if (!host) return;
    const cards = [...host.children];
    const role = Auth.profile?.role;
    const defaults = role === 'Helpdesk' ? [2, 1, 0, 3] : [0, 1, 2, 3];
    const pref = 'dashboard:' + role;
    let config = read(pref, { order: [...defaults], hidden: [] });
    if(!Array.isArray(config?.order)||!Array.isArray(config.hidden)||config.order.length!==cards.length||
      new Set(config.order).size!==cards.length||config.order.some(id=>!Number.isInteger(id)||!cards[id]))
      config={order:cards.map((_,i)=>i),hidden:[]};
    function apply() {
      for (const id of config.order) {
        const card = cards[id];
        card.hidden = config.hidden.includes(id);
        host.append(card);
      }
    }
    apply();
    el.querySelector('#ws-layout').onclick = () =>
      openModal({
        title: t('ws.layout'),
        body: '<div class="ws-layout"></div>',
        foot: `<button class="btn btn-outline" data-reset>${esc(t('cols.reset'))}</button><button class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
        onMount(o) {
          const list = o.querySelector('.ws-layout');
          const draw = () => {
            list.innerHTML = config.order
              .map(
                (
                  id,
                  i
                ) => `<div draggable="true" data-pos="${i}"><span class="ms">drag_indicator</span><label><input type="checkbox" data-show="${id}" ${config.hidden.includes(id) ? '' : 'checked'}> ${esc(cards[id].querySelector('.metric2-label').textContent)}</label>
            <button class="icon-btn" data-move="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="${esc(t('ws.up'))}"><span class="ms">arrow_upward</span></button>
            <button class="icon-btn" data-move="1" data-i="${i}" ${i === cards.length - 1 ? 'disabled' : ''} aria-label="${esc(t('ws.down'))}"><span class="ms">arrow_downward</span></button></div>`
              )
              .join('');
          };
          let from=null;
          list.ondragstart=e=>{from=Number(e.target.closest('[data-pos]').dataset.pos);e.dataTransfer.setData('text/plain',String(from));};
          list.ondragend=()=>{from=null;};
          list.ondragover=e=>e.preventDefault();
          list.ondrop=e=>{
            e.preventDefault();
            const target=e.target.closest('[data-pos]');
            if(from===null||!target)return;
            config.order.splice(Number(target.dataset.pos),0,config.order.splice(from,1)[0]);
            from=null;save(pref,config);apply();draw();
          };
          list.onchange = (e) => {
            const id = +e.target.dataset.show;
            config.hidden = e.target.checked ? config.hidden.filter((n) => n !== id) : [...config.hidden, id];
            save(pref, config);
            apply();
          };
          list.onclick = (e) => {
            const b = e.target.closest('[data-move]');
            if (!b) return;
            const i = +b.dataset.i,
              j = i + Number(b.dataset.move);
            [config.order[i], config.order[j]] = [config.order[j], config.order[i]];
            save(pref, config);
            apply();
            draw();
            list.querySelector('[data-i="' + j + '"]:not(:disabled)')?.focus();
          };
          o.querySelector('[data-reset]').onclick = () => {
            config = { order: [...defaults], hidden: [] };
            save(pref, config);
            apply();
            draw();
          };
          draw();
        },
      });
  }
  return { visit, theme, palette, dashboard };
})();
