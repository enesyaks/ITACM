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
  async function operations() {
    const url = '/dashboard/operations';
    let data;
    try {
      data = await api(url);
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    if (!document.getElementById('ws-ops')) return;
    const fields = Object.keys(data.config).filter((k) => typeof data.config[k] === 'number');
    const choices = (k) => ['off', 'owner', 'email', 'ticket', ...(k === 'stock' ? ['draft'] : k === 'renewal' ? [] : ['notify'])];
    const groups = (rows) =>
      rows
        .map(
          (row) => `<div class="ops-line"><div><strong>${esc(row.ruleName || t('ops.' + row.kind))}</strong>
      <div class="cell-sub">${esc(row.examples.join(' · '))}</div></div><b>${row.total}</b></div>`
        )
        .join('') || `<p>${esc(t('common.noResults'))}</p>`;
    const summary = (d) => `<h3>${esc(t('ops.health'))}</h3>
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
      ${d.repairs.map((m) => `<div class="ops-line"><span>${esc(m.name || t('ops.unknown'))} · ${esc(m.year)} ( ${m.units} )</span><strong>${esc(fmtMoney(m.cost))}</strong></div>`).join('') || '—'}
      <h3>${esc(t('ops.history'))}</h3>
      ${d.history.map((m) => `<div class="ops-line"><span>${esc(m.ruleName || t('ops.' + m.kind))} · ${esc(m.label)}</span><small>${esc(fmtDateTime(m.createdAt))}</small></div>`).join('') || '—'}`;
    openModal({
      title: t('ops.title'),
      wide: true,
      body: `<form id="ops-config"><div class="ops-fields">${fields
        .map(
          (k) => `<div class="rule-field">
            <label>${esc(t('ops.' + k))}
              <input name="${k}" required type="number" min="1" max="${{ sla: 100, renewal: 360, stock: 100000 }[k] || 3650}" value="${data.config[k]}"></label>
            <select data-rule="${k}" aria-label="${esc(t('ops.' + k) + ' · ' + t('emp.offboardColAction'))}">
              ${choices(k)
                .map(
                  (value) =>
                    `<option value="${value}" ${data.config.actions?.[k] === value ? 'selected' : ''}>${esc(t('ops.action.' + value))}</option>`
                )
                .join('')}
            </select>
          </div>`
        )
        .join('')}</div>
        <label><input type="checkbox" name="enabled" ${data.config.enabled ? 'checked' : ''}> ${esc(t('ops.enable'))}</label></form>
        <div class="ops-summary" aria-live="polite">${summary(data)}</div>`,
      foot: `${Auth.canIam('report', 'export') ? `<button class="btn btn-outline" id="ops-xlsx"><span class="ms">download</span>${esc(t('ops.xlsx'))}</button>` : ''}
        <button class="btn btn-outline" id="ops-preview">${esc(t('ops.preview'))}</button>
        <button class="btn btn-primary" form="ops-config" type="submit">${esc(t('common.save'))}</button>`,
      onMount(o) {
        const f = o.querySelector('#ops-config');
        async function submit(preview) {
          if (!f.reportValidity() || f.dataset.busy) return;
          f.dataset.busy = 'yes';
          const body = Object.fromEntries(new FormData(f));
          body.enabled = f.elements.enabled.checked;
          body.actions = Object.fromEntries(
            [...f.querySelectorAll('[data-rule]')].map((s) => [s.dataset.rule, s.value])
          );
          try {
            if (!preview) {
              await api(url, { method: 'PUT', body });
              toast(t('ops.saved'), 'success');
            }
            const result = await api(url + '/preview', { method: 'POST', body });
            o.querySelector('.ops-summary').innerHTML = summary(result);
          } catch (err) {
            toast(err.message, 'error');
          } finally {
            delete f.dataset.busy;
          }
        }
        f.onsubmit = (e) => {
          e.preventDefault();
          submit(false);
        };
        o.querySelector('#ops-preview').onclick = () => submit(true);
        o.querySelector('#ops-xlsx')?.addEventListener('click', () =>
          downloadAuthed('/api' + url + '/inventory.xlsx')
        );
      },
    });
  }
  async function purchases() {
    const url = '/dashboard/purchases';
    let data;
    try {
      data = await api(url);
    } catch (err) {
      toast(err.message, 'error');
      return;
    }
    if (!document.getElementById('ws-purchases') && !document.querySelector('.lc-budget')) return;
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
    function item(p) {
      const editable = !p.approvalId || ['cancelled', 'rejected'].includes(p.approvalStatus);
      const state = p.receivedAt
        ? 'po.received'
        : p.orderedAt
          ? 'po.ordered'
          : { pending: 'mtk.apPending', approved: 'mtk.apApproved', rejected: 'mtk.apRejected' }[
              p.approvalStatus
            ] || 'po.plain';
      const sorted = p.quotes
        .map((q, i) => ({ ...q, i }))
        .sort((a, b) => a.currency.localeCompare(b.currency) || a.total - b.total);
      return `<details class="ad-sec" data-po="${esc(p.id)}"><summary>${esc(p.item)} × ${p.quantity} · ${esc(t(state))}</summary>
        <p class="cell-sub">PO-${esc(p.id.slice(0, 8))} · ${esc(p.requester || '')} ${esc(p.department || '')} ${esc(p.invoiceRef || '')} ${p.warrantyEnd ? esc(fmtDate(p.warrantyEnd)) : ''} ${p.expectedDelivery?esc(t('v120.delivery')+' · '+fmtDate(p.expectedDelivery)):''}</p>
        ${p.orderedAt?`<div class="flow18"><strong>${esc(t('po.received'))} · ${p.receivedQuantity} / ${p.quantity}</strong>
        <progress max="${p.quantity}" value="${p.receivedQuantity}"></progress>
        ${(p.receipts||[]).map(r=>`<small>${esc(fmtDateTime(r.at))} · ${esc(r.invoice)} × ${r.units}</small>`).join('')}</div>`:''}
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
    openModal({
      title: t('po.title'),
      wide: true,
      body: `<p class="cell-sub">${esc(t('po.info'))}</p>
        <div class="ws-task">${button('create', 'draft')}${button('budget', 'budget')}</div>
        ${data.budgets.map(b=>{
          const balance=Number(b.amount)-Number(b.committed);
          const forecast=balance-Number(b.approvedUnordered);
          const pct=Number(b.amount)>0?Math.round(100*b.committed/b.amount):null;
          return `<div class="v18-budget"><div class="sh-line"><b>${esc(b.department)} · ${b.fiscalYear}</b>
            <span class="pill ${balance<0?'pill-rose':pct>=80?'pill-amber':'pill-emerald'}">${esc(t(balance<0?'v18.over':'v18.left'))} · ${esc(fmtMoney(Math.abs(balance),b.currency))}</span></div>
            <progress aria-label="${esc(b.department)}" max="100" value="${Math.min(100,pct??(balance<0?100:0))}"></progress>
            <small>${esc(fmtMoney(b.committed,b.currency))} / ${esc(fmtMoney(b.amount,b.currency))} ${pct===null?'':' · '+pct+'%'}</small>
            ${Number(b.approvedUnordered)>0?`<div class="sh-line"><small>${esc(t('mtk.apApproved'))} · ${esc(fmtMoney(b.approvedUnordered,b.currency))}</small>
            <b class="pill ${forecast<0?'pill-rose':'pill-slate'}">${esc(t('v18.forecast'))} · ${esc(fmtMoney(forecast,b.currency))}</b></div>`:''}</div>`;
        }).join('')}
        ${data.items.map(item).join('') || `<div class="table-empty">${esc(t('common.noResults'))}</div>`}`,
      onMount(o) {
        o.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-action]');
          if (!b) return;
          const action = b.dataset.action,
            id = b.closest('[data-po]')?.dataset.po;
          const current = data.items.find((x) => x.id === id);
          if(action==='revise'){
            if(confirm(t('v120.cancel.approval.and.reopen.the.purchase'))&&await post20({action,id,approvalId:current.approvalId},url))purchases();
            return;
          }
          const index = b.closest('[data-idx]')?.dataset.idx;
          const forms = {
            create: [field('item'), { ...field('quantity', 'number'), value: 1 }],
            quote: [field('vendor'), field('total', 'number'), rates()],
            submit: [
              { name: 'requester', type: 'employeeSearch', full: true, label: t('tk.requester'), required: true },
            ],
            budget: [
              {
                name: 'department',
                type: 'select',
                label: t('hr.department'),
                options: AppConfig.departments || [],
                required: true,
              },
              { ...field('year', 'number'), value: new Date().getFullYear() },
              rates(),
              { ...field('amount', 'number'), label: t('po.limit') },
            ],
            receive: [
              field('invoice'),
              {name:'units',type:'number',required:true,label:t('po.quantity'),value:current?current.quantity-current.receivedQuantity:1},
              ...(current?.consumableId
                ? [{ type: 'html', html: esc(t('po.stock')) }]
                : [field('asset', 'text', false), field('warranty', 'date', false)]),
            ],
            order: [{name:'expected',type:'date',label:t('v120.expected.delivery')}],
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
              html: `<strong>${esc(current.item)} × ${current.quantity}</strong>`,
            });
          formModal({
            title: b.textContent,
            stack: true,
            fields,
            onMount(overlay, f) {
              if(f.elements.units){f.elements.units.min=1;f.elements.units.max=current.quantity-current.receivedQuantity;}
              for (const k of ['amount', 'total']) if (f.elements[k]) f.elements[k].step = '0.01';
            },
            onSubmit: async (d) => {
              await api(url, { method: 'POST', body: { ...d, id, index, action, requestId,assetTag: d.asset } });
              setTimeout(() => {
                if (o.isConnected) purchases();
              }, 0);
            },
          });
        });
      },
    });
  }
  return { visit, theme, palette, dashboard, operations, purchases };
})();
