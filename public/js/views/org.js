/* =============================== ORGANIZATION =============================== */
/* Topology-style org chart: Company → Departments → Teams drawn as an SVG node
 * graph (same look as the network topology view). Click a node to manage it.
 * Strings follow the app language via T(en, tr); other languages get English. */
Views.org = async function (el) {
  if (isStaleView(el)) return;
  const canManage = Auth.canIam('employee', 'manage');
  const canCreate = Auth.canIamOp('catalog', 'create');
  const canEdit = Auth.canIamOp('employee', 'update');
  const generation = el.dataset.navGen;
  const _lng = (typeof window.i18nLang === 'function' ? window.i18nLang() : 'en');
  const T = (en, tr) => (_lng === 'tr' ? tr : t(en));

  // Top-down chart: GAPX separates sibling columns, GAPYV separates levels.
  const NW = 216, NH = 66, GAPX = 40, GAPYV = 74, PAD = 30;
  const C_ROOT = '#7f77dd', C_DEPT = '#175cd3', C_TEAM = '#0f6e56', C_PERSON = '#b54708';
  const view = { mode: 'departments', collapsed: null, query: '', filter: 'all', page: 0 };
  let lastTree = null; // for re-rendering on fold/unfold without a refetch

  /* Clean HTML reporting tree (BambooHR-style): nested cards + connectors,
     using direct, team and department reporting lines. */
  function peopleTreeHtml(roots) {
    const li = (p) => {
      const kids = p.children.length;
      const collapsed = view.collapsed.has(p.id);
      const accent = p.isDeptManager ? C_DEPT : p.isTeamLead ? C_TEAM : C_PERSON;
      const role = p.isDeptManager ? T('Dept manager', 'Departman yöneticisi') : p.isTeamLead ? t('ws.teamLead') : '';
      const card = `<div class="orgn" data-person="${esc(p.id)}" style="--org-accent:${accent}">
          <span class="orgn-av" style="background:${accent}22;color:${accent}">${esc(initials(p.fullName))}</span>
          <div class="orgn-main">
            <span class="orgn-name">${esc(p.fullName)}</span>
            <span class="orgn-sub">${esc(p.title || '—')}${p.department ? ' · ' + esc(p.department) : ''}</span>
            ${role ? `<span class="orgn-role" style="color:${accent}">${esc(role)}</span>` : ''}
          </div>
          ${kids ? `<button type="button" class="orgn-toggle" data-toggle="${esc(p.id)}" title="${kids} ${esc(T('reports', 'bağlı'))}">${collapsed ? '+' + kids : '−'}</button>` : ''}
        </div>`;
      return `<li>${card}${kids && !collapsed ? `<ul>${p.children.map(li).join('')}</ul>` : ''}</li>`;
    };
    return `<div class="org-tree-wrap"><div class="org-tree"><ul class="org-roots">${roots.map(li).join('')}</ul></div></div>`;
  }
  const trunc = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  /* ---------- Employee picker (manager / lead) ---------- */
  function pickEmployee({ title, selected, onPick }) {
    openModal({
      title,
      body: `<div id="org-pick-host"></div>`,
      foot: `
        <button class="btn btn-outline" data-close>${esc(T('Cancel', 'İptal'))}</button>
        <button class="btn btn-outline" id="org-pick-none"><span class="ms">person_off</span> ${esc(T('Clear', 'Temizle'))}</button>
        <button class="btn btn-primary" id="org-pick-save" disabled>${esc(T('Save', 'Kaydet'))}</button>`,
      onMount(overlay) {
        let chosen = selected || null;
        mountEmployeeSearchField($('#org-pick-host', overlay), {
          selected: selected && selected.id ? selected : null,
          placeholder: T('Search by name, email or department…', 'İsim, e-posta veya departmanla ara…'),
          onChange(emp) { chosen = emp; $('#org-pick-save', overlay).disabled = !emp; },
        });
        $('#org-pick-save', overlay).addEventListener('click', async () => {
          try { await onPick(chosen ? chosen.id : null); closeModal(); await load(); }
          catch (err) { toast(err.message, 'error'); }
        });
        $('#org-pick-none', overlay).addEventListener('click', async () => {
          try { await onPick(null); closeModal(); await load(); }
          catch (err) { toast(err.message, 'error'); }
        });
      },
    });
  }

  function moveMember(dept, member) {
    const options = [
      ...dept.teams.map((tm) => `<button class="btn btn-outline" data-team="${esc(tm.id)}" style="justify-content:flex-start">${esc(tm.name)}</button>`),
      `<button class="btn btn-outline" data-team="" style="justify-content:flex-start"><span class="ms">person_off</span> ${esc(T('No team (department only)', 'Takımsız (sadece departman)'))}</button>`,
    ].join('');
    openModal({
      title: `${T('Move', 'Taşı')} — ${member.fullName}`,
      body: `<div style="display:flex;flex-direction:column;gap:8px">${dept.teams.length ? '' : `<div class="cell-sub">${esc(T('This department has no teams yet.', 'Bu departmanda henüz takım yok.'))}</div>`}${options}</div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(T('Close', 'Kapat'))}</button>`,
      stack: true,
      onMount(overlay) {
        overlay.querySelectorAll('[data-team]').forEach((b) => b.addEventListener('click', async () => {
          try {
            await api(`/org/employees/${encodeURIComponent(member.id)}/team`, { method: 'PATCH', body: { teamId: b.dataset.team || null } });
            toast(T('Member moved', 'Üye taşındı'), 'success'); closeModal(); await load();
          } catch (err) { toast(err.message, 'error'); }
        }));
      },
    });
  }

  const memberChips = (dept, members, leadId) => members.length
    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;max-height:240px;overflow:auto">${members.map((m) => `
        <span class="chip" ${canManage ? `data-move data-mid="${esc(m.id)}"` : ''} style="${canManage ? 'cursor:pointer' : ''}" title="${canManage ? esc(T('Move member', 'Üyeyi taşı')) : ''}">
          <span class="avatar" style="width:22px;height:22px;font-size:10px">${esc(initials(m.fullName))}</span>
          ${esc(m.fullName)}${leadId && leadId === m.id ? ' <span class="cell-sub">· Lead</span>' : ''}</span>`).join('')}</div>`
    : `<div class="cell-sub">${esc(T('No members yet.', 'Henüz üye yok.'))}</div>`;

  const managerPill = (p) => p
    ? `<span class="pill pill-indigo"><span class="ms ms-sm">badge</span> ${esc(p.fullName)}</span>`
    : `<span class="pill pill-slate"><span class="ms ms-sm">help</span> ${esc(T('Unassigned', 'Atanmadı'))}</span>`;

  /* ---------- Node management modals ---------- */
  function assignUnassigned(dept) {
    formModal({
      title: T('Assign employee', 'Çalışan bağla') + ' · ' + dept.name,
      fields: [
        { name: 'employeeId', type: 'select', required: true, full: true,
          label: t('ws.peopleMissing'),
          options: [{ value: '', label: T('Choose an employee', 'Çalışan seçin') },
            ...lastTree.unassigned.map((p) => ({ value: p.id, label: [p.fullName, p.title, p.department].filter(Boolean).join(' · ') }))] },
        { type: 'html', full: true, html: `<p class="cell-sub">${esc(T('Replaces any unmatched department name. The direct manager stays the same.', 'Varsa eşleşmeyen departman adı değişir. Doğrudan yönetici ataması korunur.'))}</p>` },
      ],
      submitLabel: T('Assign', 'Bağla'),
      async onSubmit(d) {
        await api('/employees/' + encodeURIComponent(d.employeeId), { method: 'PUT', body: { department: dept.name } });
        toast(T('Employee assigned', 'Çalışan bağlandı'), 'success');
        await load();
      },
    });
  }

  function openDeptModal(dept) {
    openModal({
      title: dept.name,
      wide: true,
      body: `
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <span class="cell-sub" style="min-width:68px">${esc(T('Manager', 'Yönetici'))}</span>${managerPill(dept.manager)}
          ${canManage ? `<button class="btn btn-outline btn-sm" id="dm-mgr" style="margin-left:auto"><span class="ms">manage_accounts</span> ${esc(t('ws.setManager'))}</button>` : ''}
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin:14px 0 6px">
          <h3 style="font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--on-surface-variant);margin:0">${esc(t('ws.teams'))} (${dept.teams.length})</h3>
          ${canManage ? `<button class="btn btn-primary btn-sm" id="dm-addteam"><span class="ms">add</span> ${esc(T('Add team', 'Takım ekle'))}</button>` : ''}
        </div>
        ${dept.teams.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">${dept.teams.map((tm) => `
          <button class="btn btn-outline btn-sm" data-open-team="${esc(tm.id)}"><span class="ms">groups</span> ${esc(tm.name)} <span class="badge-count">${tm.members.length}</span></button>`).join('')}</div>` : `<div class="cell-sub" style="margin-bottom:8px">${esc(T('No teams yet.', 'Henüz takım yok.'))}</div>`}
        <h3 style="font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--on-surface-variant);margin:14px 0 6px">${esc(T('Direct members', 'Doğrudan üyeler'))} (${dept.directMembers.length})</h3>
        ${memberChips(dept, dept.directMembers, null)}`,
      foot: `<button class="btn btn-outline" data-close>${esc(T('Close', 'Kapat'))}</button>
        ${canEdit && lastTree.unassigned.length ? `<button class="btn btn-primary" id="dm-assign">${esc(T('Assign employee', 'Çalışan bağla'))}</button>` : ''}`,
      onMount(overlay) {
        $('#dm-assign', overlay)?.addEventListener('click', () => assignUnassigned(dept));
        const mgr = $('#dm-mgr', overlay);
        if (mgr) mgr.addEventListener('click', () => setManager(dept));
        const add = $('#dm-addteam', overlay);
        if (add) add.addEventListener('click', () => formModal({
          title: T('Add team', 'Takım ekle'), stack: true,
          fields: [{ name: 'name', label: T('Team name', 'Takım adı'), required: true, full: true, maxlength: 60 }],
          submitLabel: T('Add', 'Ekle'),
          async onSubmit(d) { await api('/org/teams', { method: 'POST', body: { name: d.name, departmentId: dept.id } }); toast(T('Team added', 'Takım eklendi'), 'success'); closeModal(); await load(); },
        }));
        overlay.querySelectorAll('[data-open-team]').forEach((b) => b.addEventListener('click', () => {
          const tm = dept.teams.find((x) => x.id === b.dataset.openTeam);
          if (tm) { closeModal(); openTeamModal(dept, tm); }
        }));
        overlay.querySelectorAll('[data-move]').forEach((s) => s.addEventListener('click', () => {
          const m = dept.directMembers.find((x) => x.id === s.dataset.mid);
          if (m) moveMember(dept, m);
        }));
      },
    });
  }

  function openTeamModal(dept, tm) {
    openModal({
      title: `${dept.name} / ${tm.name}`,
      wide: true,
      body: `
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">
          <span class="cell-sub" style="min-width:52px">Lead</span>${managerPill(tm.lead)}
          ${canManage ? `<div class="actions" style="margin-left:auto">
            <button class="btn btn-outline btn-sm" id="tm-lead"><span class="ms">military_tech</span> ${esc(T('Set lead', 'Lead ata'))}</button>
            <button class="btn btn-outline btn-sm" id="tm-rename">${esc(T('Rename', 'Yeniden adlandır'))}</button>
            <button class="btn btn-outline btn-sm" id="tm-del"><span class="ms">delete</span></button>
          </div>` : ''}
        </div>
        <h3 style="font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--on-surface-variant);margin:14px 0 6px">${esc(T('Members', 'Üyeler'))} (${tm.members.length})</h3>
        ${memberChips(dept, tm.members, tm.lead && tm.lead.id)}`,
      foot: `<button class="btn btn-outline" data-close>${esc(T('Close', 'Kapat'))}</button>`,
      onMount(overlay) {
        const lead = $('#tm-lead', overlay);
        if (lead) lead.addEventListener('click', () => pickEmployee({
          title: `${T('Set lead', 'Lead ata')} — ${tm.name}`, selected: tm.lead,
          onPick: (id) => api(`/org/teams/${encodeURIComponent(tm.id)}`, { method: 'PATCH', body: { leadEmployeeId: id } }),
        }));
        const ren = $('#tm-rename', overlay);
        if (ren) ren.addEventListener('click', () => formModal({
          title: T('Rename', 'Yeniden adlandır'), stack: true,
          fields: [{ name: 'name', label: T('Team name', 'Takım adı'), required: true, full: true, value: tm.name, maxlength: 60 }],
          submitLabel: T('Save', 'Kaydet'),
          async onSubmit(d) { await api(`/org/teams/${encodeURIComponent(tm.id)}`, { method: 'PATCH', body: { name: d.name } }); toast(T('Saved', 'Kaydedildi'), 'success'); closeModal(); await load(); },
        }));
        const del = $('#tm-del', overlay);
        if (del) del.addEventListener('click', async () => {
          const gone = async () => { closeModal(false, overlay); await load(); };
          if (await confirmAction('team', { name: tm.name, sub: dept.name, refresh: gone,
            run: () => api(`/org/teams/${encodeURIComponent(tm.id)}`, { method: 'DELETE' }) })) {
            toast(T('Team deleted', 'Takım silindi'), 'success');
            await gone();
          }
        });
        overlay.querySelectorAll('[data-move]').forEach((s) => s.addEventListener('click', () => {
          const m = tm.members.find((x) => x.id === s.dataset.mid);
          if (m) moveMember(dept, m);
        }));
      },
    });
  }

  /* ---------- SVG topology builder (top-down, draggable) ---------- */
  const ORG_LAYOUT_KEY = 'itacm:org-topo-layout';
  const ORG_DRAG_THRESHOLD = 5;

  function loadOrgLayout() {
    try {
      const parsed = JSON.parse(localStorage.getItem(ORG_LAYOUT_KEY) || 'null');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch { return {}; }
  }
  function saveOrgLayout(map) {
    try { localStorage.setItem(ORG_LAYOUT_KEY, JSON.stringify(map)); } catch { /* private mode */ }
  }
  function clearOrgLayout() {
    try { localStorage.removeItem(ORG_LAYOUT_KEY); } catch { /* ignore */ }
  }
  const hasOrgLayout = () => Object.keys(loadOrgLayout()).length > 0;

  function nodeSvg(kind, id, key, x, y, title, sub, meta, accent) {
    return `
      <g class="net-topo-node" data-kind="${kind}" data-id="${esc(id)}" data-node="${esc(key)}"
         transform="translate(${x},${y})" role="button" tabindex="0">
        <rect class="net-topo-node-bg" width="${NW}" height="${NH}" rx="10" ry="10" fill="#fff"/>
        <rect class="net-topo-node-accent" width="6" height="${NH}" rx="3" fill="${accent}"/>
        <rect class="net-topo-node-stroke" width="${NW}" height="${NH}" rx="10" ry="10" fill="none" stroke="#e4e7ec" stroke-width="1.5"/>
        <text class="net-topo-title" x="18" y="25">${esc(trunc(title, 26))}</text>
        <text class="net-topo-sub" x="18" y="43">${esc(trunc(sub, 32))}</text>
        <text class="net-topo-meta" x="18" y="58">${esc(meta)}</text>
      </g>`;
  }

  /** Classic org-chart elbow: straight down out of the parent, across, then down
   *  into the child — stopping just short of the card so the arrow head lands on
   *  the border instead of overlapping the accent bar. */
  function orgEdgePath(a, b) {
    const x1 = a.x + NW / 2;
    const y1 = a.y + NH;
    const x2 = b.x + NW / 2;
    const y2 = b.y - 5;
    const midY = y1 + Math.max(18, (y2 - y1) / 2);
    return `M${x1} ${y1} V ${midY} H ${x2} V ${y2}`;
  }
  const edgeSvg = (from, to, a, b) =>
    `<path class="net-topo-edge" data-from="${esc(from)}" data-to="${esc(to)}" d="${orgEdgePath(a, b)}"
       fill="none" stroke="#cbd2dc" stroke-width="1.5" marker-end="url(#org-arrow)"/>`;

  function topologySvg(tree) {
    // Column packing: a department owns as many columns as it has teams, so teams
    // never collide and the parent sits centred above its own block.
    let cursor = 0;
    const layout = tree.departments.map((d) => {
      const span = Math.max(1, d.teams.length);
      const start = cursor; cursor += span;
      return { d, start, span };
    });
    const cols = Math.max(1, cursor);
    const COLW = NW + GAPX;
    const contentW = cols * COLW - GAPX;
    const levelY = (lv) => PAD + lv * (NH + GAPYV);
    const saved = loadOrgLayout();
    const at = (key, x, y) => {
      const p = saved[key];
      return Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
        ? { x: p[0], y: p[1] } : { x, y };
    };

    const peopleCount = tree.departments.reduce((n, d) => n + d.memberCount, 0) + tree.unassigned.length;
    const uPeople = T('people', 'kişi'), uTeams = T('teams', 'takım');

    const placed = [];
    const edges = [];
    const nodes = [];

    const root = at('root', PAD + contentW / 2 - NW / 2, levelY(0));
    placed.push(root);
    nodes.push(nodeSvg('root', '', 'root', root.x, root.y,
      AppConfig.companyName || T('Organization', 'Organizasyon'),
      `${tree.departments.length} ${T('departments', 'departman')}`,
      `${peopleCount.toLocaleString()} ${uPeople}`, C_ROOT));

    layout.forEach(({ d, start, span }) => {
      const dKey = `dept:${d.id}`;
      const dCentre = PAD + start * COLW + (span * COLW - GAPX) / 2;
      const dp = at(dKey, dCentre - NW / 2, levelY(1));
      placed.push(dp);
      edges.push(edgeSvg('root', dKey, root, dp));
      nodes.push(nodeSvg('dept', d.id, dKey, dp.x, dp.y, d.name,
        `${T('Mgr', 'Yön')}: ${d.manager ? d.manager.fullName : '—'}`,
        `${d.memberCount} ${uPeople} · ${d.teams.length} ${uTeams}`, C_DEPT));

      d.teams.forEach((tm, j) => {
        const tKey = `team:${tm.id}`;
        const tp = at(tKey, PAD + (start + j) * COLW, levelY(2));
        placed.push(tp);
        edges.push(edgeSvg(dKey, tKey, dp, tp));
        nodes.push(nodeSvg('team', tm.id, tKey, tp.x, tp.y, tm.name,
          `Lead: ${tm.lead ? tm.lead.fullName : '—'}`, `${tm.members.length} ${uPeople}`, C_TEAM));
      });
    });

    // The canvas must cover dragged nodes too, not just the generated grid.
    let width = PAD * 2 + contentW;
    let height = PAD * 2 + 3 * NH + 2 * GAPYV;
    placed.forEach((p) => {
      width = Math.max(width, p.x + NW + PAD);
      height = Math.max(height, p.y + NH + PAD);
    });

    return `
      <div class="net-topo-scroll" style="max-height:calc(100vh - 340px)">
        <svg class="net-topo-svg org-topo" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
          <defs><marker id="org-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 L10 5 L0 10 z" fill="#cbd2dc"/></marker></defs>
          <g class="net-topo-edges">${edges.join('')}</g>
          <g class="net-topo-nodes">${nodes.join('')}</g>
        </svg>
      </div>`;
  }

  /* ---------- reporting-line chart (people) ---------- */
  /** Everyone below level 1 starts folded — 97 cards at once is unreadable. */
  function defaultCollapsed(roots) {
    const set = new Set();
    const walk = (n, level) => {
      if (level >= 1 && n.children.length) set.add(n.id);
      n.children.forEach((c) => walk(c, level + 1));
    };
    roots.forEach((r) => walk(r, 0));
    return set;
  }

  /* ---------- dragging ---------- */
  function svgPoint(svg, clientX, clientY) {
    const pt = svg.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    const ctm = svg.getScreenCTM();
    return ctm ? pt.matrixTransform(ctm.inverse()) : { x: 0, y: 0 };
  }

  function refreshEdges(svg) {
    const boxes = new Map();
    svg.querySelectorAll('.net-topo-node').forEach((g) => {
      const m = /translate\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(g.getAttribute('transform') || '');
      if (m) boxes.set(g.dataset.node, { x: Number(m[1]), y: Number(m[2]) });
    });
    svg.querySelectorAll('.net-topo-edge').forEach((p) => {
      const a = boxes.get(p.dataset.from);
      const b = boxes.get(p.dataset.to);
      if (a && b) p.setAttribute('d', orgEdgePath(a, b));
    });
  }

  function growCanvas(svg, x, y) {
    const w = Math.max(Number(svg.getAttribute('width')) || 0, x + NW + PAD);
    const h = Math.max(Number(svg.getAttribute('height')) || 0, y + NH + PAD);
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }

  function bindOrgDrag(svg, onMoved) {
    let drag = null;

    const onMove = (e) => {
      if (!drag) return;
      const pt = svgPoint(svg, e.clientX, e.clientY);
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      if (!drag.moved && (dx * dx + dy * dy) < ORG_DRAG_THRESHOLD * ORG_DRAG_THRESHOLD) return;
      drag.moved = true;
      drag.g.classList.add('is-dragging');
      // Keep nodes on the canvas — negative coordinates would clip them away.
      drag.x = Math.max(0, drag.originX + dx);
      drag.y = Math.max(0, drag.originY + dy);
      drag.g.setAttribute('transform', `translate(${drag.x},${drag.y})`);
      refreshEdges(svg);
      growCanvas(svg, drag.x, drag.y);
    };

    const onUp = () => {
      if (!drag) return;
      const { g, key, moved, x, y, pointerId } = drag;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try { g.releasePointerCapture(pointerId); } catch { /* already released */ }
      g.classList.remove('is-dragging');
      drag = null;
      if (!moved) return;
      // Swallow the click that follows a drag so the node's modal stays shut.
      g.dataset.justDragged = '1';
      const map = loadOrgLayout();
      map[key] = [Math.round(x), Math.round(y)];
      saveOrgLayout(map);
      if (onMoved) onMoved();
    };

    svg.querySelectorAll('.net-topo-node').forEach((g) => {
      g.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        const m = /translate\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(g.getAttribute('transform') || '');
        if (!m) return;
        const pt = svgPoint(svg, e.clientX, e.clientY);
        drag = {
          g, key: g.dataset.node,
          originX: Number(m[1]), originY: Number(m[2]),
          x: Number(m[1]), y: Number(m[2]),
          startX: pt.x, startY: pt.y,
          moved: false, pointerId: e.pointerId,
        };
        try { g.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        e.preventDefault();
      });
    });
  }

  /* ------------------------------- Render ------------------------------- */
  const labels = {
    direct: t('ws.direct'),
    team: t('ws.teamLead'),
    department: t('ws.deptLead'),
    cycle: T('Check reporting cycle', 'Döngüsel bağlantıyı kontrol edin'),
  };
  const modes = [
    ['departments', 'domain', t('ws.departments')],
    ['members', 'group', t('ws.employees')],
    ['struct', 'corporate_fare', t('ws.structure')],
    ['people', 'account_tree', t('ws.lines')],
  ];
  const noDepartment = t('ws.noDept');
  const noManager = t('ws.noManager');
  const normalize = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').trim();

  function managerCell(manager, source) {
    return manager
      ? `<div class="org-identity"><span class="avatar">${esc(initials(manager.fullName))}</span>
          <div><strong>${esc(manager.fullName)}</strong>${source ? `<div class="cell-sub">${esc(labels[source])}</div>` : ''}</div></div>`
      : `<span class="cell-sub">${esc(source === 'cycle' ? labels.cycle : noManager)}</span>`;
  }

  function directory(tree) {
    const members = view.mode === 'members';
    const filters = members
      ? [['all', T('All employees', 'Tüm çalışanlar')], ['unassigned', noDepartment], ['missing', noManager],
        ...tree.departments.map((d) => [d.id, d.name])]
      : [['all', t('ws.allDept')], ['missing', noManager], ['empty', T('No employees', 'Çalışanı olmayanlar')]];
    if (!filters.some(([id]) => id === view.filter)) view.filter = 'all';
    const placeholder = members ? T('Find employee, team or manager', 'Çalışan, takım veya yönetici ara') : t('ws.findDept');
    return `<div class="org-tools">
      <label class="module-filter"><span class="ms">search</span>
        <input type="search" id="org-query" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}" value="${esc(view.query)}"></label>
      <select id="org-scope" aria-label="${esc(filters[0][1])}">
        ${filters.map(([id, name]) => `<option value="${esc(id)}" ${id === view.filter ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select>
    </div>
    ${members ? `<p class="org-note">${esc(T('Manager priority is direct manager, team lead, then department manager. Only active employees are listed.', 'Yönetici sırası doğrudan yönetici, takım lideri ve departman yöneticisidir. Yalnızca aktif çalışanlar listelenir.'))}</p>` : ''}
    <div id="org-results"></div>`;
  }

  function drawRows(tree) {
    const target = $('#org-results', el);
    if (!target) return;
    const members = view.mode === 'members';
    const list = members ? tree.people : tree.departments;
    const term = normalize(view.query);
    const shown = list.filter((r) => {
      if (view.filter === 'unassigned' && r.departmentId) return false;
      if (view.filter === 'missing' && r.manager) return false;
      if (view.filter === 'empty' && r.memberCount) return false;
      if (members && !['all', 'unassigned', 'missing'].includes(view.filter) && r.departmentId !== view.filter) return false;
      return !term || normalize([r.name, r.fullName, r.department, r.team, r.manager?.fullName, r.title].join(' ')).includes(term);
    });
    if (!shown.length) {
      target.innerHTML = `<div class="table-empty">${esc(!list.length
        ? members ? T('No active employees yet.', 'Henüz aktif çalışan yok.')
          : !canCreate ? T('No departments yet.', 'Henüz departman yok.') : T('Add your first department. Its manager and employees can be assigned later.', 'İlk departmanınızı ekleyin. Yönetici ve çalışanları daha sonra bağlayabilirsiniz.')
        : t('common.noResults'))}</div>`;
      return;
    }
    const pageSize = 20;
    view.page = Math.min(view.page, Math.floor((shown.length - 1) / pageSize));
    const start = view.page * pageSize;
    const page = shown.slice(start, start + pageSize);
    const heads = members
      ? [t('ws.employee'), T('Department / team', 'Departman / Takım'), T('Manager', 'Yönetici')]
      : [t('ws.unit'), labels.department, t('ws.teams'), t('ws.employees')];
    target.innerHTML = `<div class="table-wrap"><table class="data org-table">
      <thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}<th></th></tr></thead>
      <tbody>${page.map((r) => members ? `<tr>
        <td><strong>${esc(r.fullName)}</strong><div class="cell-sub">${esc(r.title || '')}</div></td>
        <td>${r.departmentId ? esc(r.department) : `<span class="pill pill-amber">${esc(noDepartment)}</span>`}
          <div class="cell-sub">${esc(r.departmentId ? r.team || '' : r.department ? T('Unmatched', 'Eşleşmeyen kayıt') + ' · ' + r.department : '')}</div></td>
        <td>${managerCell(r.manager, r.managerSource)}</td>
        <td class="actions">${canEdit ? `<button class="btn btn-outline btn-sm" data-edit-person="${r.id}">${esc(T('Edit', 'Düzenle'))}</button>` : ''}</td>
      </tr>` : `<tr>
        <td><button class="org-name" data-dept="${r.id}"><span class="ms">domain</span>${esc(r.name)}</button></td>
        <td>${managerCell(r.manager)}</td><td>${r.teams.length}</td>
        <td><button class="org-count" data-members="${r.id}" aria-label="${esc(r.name + ' · ' + t('ws.employees'))}">${r.memberCount}</button></td>
        <td class="actions">${canManage ? `<button class="btn btn-outline btn-sm" data-mgr="${r.id}">${esc(r.manager ? t('ws.changeManager') : t('ws.setManager'))}</button>` : ''}
          <button class="btn btn-outline btn-sm" data-dept="${r.id}">${esc(t('ws.details'))}</button></td>
      </tr>`).join('')}</tbody></table></div>
      <div class="hr-pager"><span class="cell-sub" role="status">${start + 1}–${start + page.length} / ${shown.length}</span>
        ${shown.length > pageSize ? `<button class="btn btn-outline btn-sm" data-turn="-1" ${!start ? 'disabled' : ''}>${esc(t('common.prev'))}</button>
        <button class="btn btn-outline btn-sm" data-turn="1" ${start + page.length >= shown.length ? 'disabled' : ''}>${esc(t('common.next'))}</button>` : ''}</div>`;
  }

  function changeMode(mode, filter = 'all') {
    Object.assign(view, { mode, filter, query: '', page: 0 });
    render(lastTree);
  }

  function setManager(dept) {
    pickEmployee({
      title: `${labels.department} · ${dept.name}`, selected: dept.manager,
      onPick: (id) => api('/org/departments/' + dept.id, { method: 'PATCH', body: { managerEmployeeId: id } }),
    });
  }

  function render(tree) {
    lastTree = tree;
    const reporting = tree.reporting;
    if (view.mode === 'people' && !view.collapsed) view.collapsed = defaultCollapsed(reporting);
    const teams = tree.departments.reduce((n, d) => n + d.teams.length, 0);
    const cards = [
      ['departments', 'all', t('ws.departments'), tree.departments.length, 'domain', 'indigo'],
      ['departments', 'missing', t('ws.deptMissing'), tree.departments.filter((d) => !d.manager).length, 'person_search', 'amber'],
      ['members', 'all', t('ws.active'), tree.people.length, 'group', 'blue'],
      ['members', 'unassigned', t('ws.peopleMissing'), tree.unassigned.length, 'group_add', 'amber'],
    ];
    el.innerHTML = `
      ${pageHead(T('Organization', 'Organizasyon'), T('Manage departments, teams and reporting lines.', 'Departmanları, takımları ve yönetici bağlantılarını yönetin.'), canCreate
        ? `<button class="btn btn-primary" id="org-add-dept"><span class="ms">add</span>${esc(t('ws.newDept'))}</button>` : '')}
      ${(tree.acting || []).map(a=>`<details class="card card-pad" style="margin-bottom:12px">
        <summary style="cursor:pointer"><strong>${esc(T('Acting assignments','Geçici vekâletler'))} · ${a.rows.length}</strong>
          <span class="pill pill-amber">${esc(T('Review','Kontrol'))} · ${esc(new Date(a.reviewAt).toLocaleString())}</span></summary>
        ${a.rows.map(r=>`<p>${esc(r.name)} → <strong>${esc(r.manager)}</strong></p>`).join('')}
        <p class="cell-sub">${esc(T('Adjust reporting lines in the chart first. Confirming keeps current assignments and ends reminders.','Gerekli değişiklikleri önce şemadan yapın. Onayladığınızda mevcut atamalar korunur ve hatırlatmalar sona erer.'))}</p>
        <button class="btn btn-outline btn-sm" data-confirm-acting="${esc(a.id)}">${esc(T('Confirm current assignments','Mevcut atamaları kalıcı yap'))}</button>
      </details>`).join('')}
      <div class="org-stats">${cards.map(([mode, filter, label, count, icon, tone]) => `
        <button class="card" data-jump="${mode}" data-filter="${filter}">${iconChip(icon, tone)}
          <span>${esc(label)}<strong>${count}</strong></span></button>`).join('')}</div>
      <section class="card org-directory">
        <div class="org-tabs">${modes.map(([mode, icon, label]) => `
          <button class="btn" data-org-mode="${mode}" aria-pressed="${view.mode === mode}"><span class="ms">${icon}</span>${esc(label)}</button>`).join('')}</div>
        ${view.mode === 'people'
          ? `<p class="org-note">${esc(T('Only connected people appear here. Edit assignments in Employees.', 'Şemada yalnızca yönetici bağlantısı olan kişiler ve yöneticileri görünür. Atamaları Çalışanlar sekmesinden düzenleyebilirsiniz.'))}</p>
            ${reporting.length ? peopleTreeHtml(reporting) : `<div class="table-empty">${esc(T('No reporting lines yet.', 'Henüz yönetici bağlantısı yok.'))}</div>`}`
          : view.mode === 'struct'
            ? `<div class="org-tools"><span class="cell-sub">${teams} ${esc(T('teams', 'takım'))} · ${esc(T('Select a unit to see details.', 'Ayrıntılar için bir birim seçin.'))}</span>
              <button class="btn btn-outline btn-sm" id="org-topo-reset" ${hasOrgLayout() ? '' : 'disabled'}>${esc(T('Reset layout', 'Düzeni sıfırla'))}</button></div>
              ${tree.departments.length ? topologySvg(tree) : `<div class="table-empty">${esc(T('No departments yet.', 'Henüz departman yok.'))}</div>`}`
            : directory(tree)}
      </section>`;
    drawRows(tree);
    wire(tree);
  }

  /* ------------------------------- Wiring ------------------------------- */
  function wire(tree) {
    el.querySelectorAll('[data-confirm-acting]').forEach(btn=>btn.onclick=async()=>{
      const a = tree.acting.find((x) => String(x.id) === btn.dataset.confirmActing);
      const reload = () => load().catch((err) => toast(err.message, 'error'));
      if (await confirmAction('acting', { rows: a.rows.map((r) => [r.name, r.manager]), refresh: reload,
        run: () => api('/org/acting/' + encodeURIComponent(a.id) + '/confirm', { method: 'POST', body: {} }) })) await reload();
    });
    const deptById = new Map(tree.departments.map((d) => [d.id, d]));
    const teamById = new Map();
    tree.departments.forEach((d) => d.teams.forEach((tm) => teamById.set(tm.id, { tm, dept: d })));

    const addDept = $('#org-add-dept', el);
    if (addDept) addDept.addEventListener('click', () => formModal({
      title: t('ws.newDept'),
      fields: [
        { name: 'name', label: T('Department name', 'Departman adı'), required: true, full: true },
        ...(canManage ? [{ name: 'managerEmployeeId', type: 'employeeSearch', full: true,
          label: T('Department manager (optional)', 'Departman yöneticisi (isteğe bağlı)') }] : []),
        { type: 'html', full: true, html: `<p class="cell-sub">${esc(T('You can assign people later. Choosing a manager does not transfer them to this department.', 'Çalışanları daha sonra bağlayabilirsiniz. Yönetici seçimi, kişinin kendi departmanını değiştirmez.'))}</p>` },
      ],
      onMount(overlay) { overlay.querySelector('[name=name]').maxLength = 60; },
      submitLabel: T('Add', 'Ekle'),
      async onSubmit(d) {
        AppConfig.departments = await api('/catalog/departments', { method: 'POST', body: d });
        Object.assign(view, { mode: 'departments', query: '', filter: 'all', page: 0 });
        toast(T('Department added', 'Departman eklendi'), 'success');
        await load();
      },
    }));
    el.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => changeMode(b.dataset.jump, b.dataset.filter)));
    el.querySelector('#org-query')?.addEventListener('input', (e) => {
      view.query = e.target.value;
      view.page = 0;
      drawRows(tree);
    });
    el.querySelector('#org-scope')?.addEventListener('change', (e) => {
      view.filter = e.target.value;
      view.page = 0;
      drawRows(tree);
    });
    el.querySelector('#org-results')?.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const { turn, dept, members, mgr, editPerson } = b.dataset;
      if (turn) {
        view.page += Number(turn);
        drawRows(tree);
      } else if (dept) openDeptModal(deptById.get(dept));
      else if (mgr && canManage) setManager(deptById.get(mgr));
      else if (members) changeMode('members', members);
      else if (editPerson && canEdit) editEmployee(editPerson);
    });

    const resetBtn = $('#org-topo-reset', el);
    if (resetBtn) resetBtn.addEventListener('click', () => { clearOrgLayout(); render(tree); });

    el.querySelectorAll('[data-org-mode]').forEach((b) => b.addEventListener('click', () => {
      if (view.mode === b.dataset.orgMode) return;
      changeMode(b.dataset.orgMode);
    }));

    const svg = el.querySelector('.org-topo');
    if (svg) {
      bindOrgDrag(svg, () => { if (resetBtn) resetBtn.disabled = false; });
      // A wide chart starts scrolled far left of its top node — centre on it.
      const scroller = svg.closest('.net-topo-scroll');
      let top = null;
      svg.querySelectorAll('.net-topo-node').forEach((g) => {
        const m = /translate\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(g.getAttribute('transform') || '');
        if (!m) return;
        const p = { x: Number(m[1]), y: Number(m[2]) };
        if (!top || p.y < top.y) top = p;
      });
      if (scroller && top) {
        scroller.scrollLeft = Math.max(0, top.x + NW / 2 - scroller.clientWidth / 2);
      }
    }

    el.querySelectorAll('.net-topo-node').forEach((g) => {
      const open = () => {
        const kind = g.dataset.kind;
        if (kind === 'dept') { const d = deptById.get(g.dataset.id); if (d) openDeptModal(d); }
        else if (kind === 'team') { const e = teamById.get(g.dataset.id); if (e) openTeamModal(e.dept, e.tm); }
        else if (kind === 'root' && canManage && addDept) addDept.click();
      };
      g.addEventListener('click', () => {
        if (g.dataset.justDragged) { delete g.dataset.justDragged; return; }
        open();
      });
      g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
    });

    // HTML reporting tree (people mode): ± folds a branch; clicking a card
    // sets that person's manager — reorganise the org straight from the chart.
    const chart = el.querySelector('.org-tree-wrap');
    if (chart) {
      const box = chart.getBoundingClientRect();
      // After a branch is opened its own card stays put; otherwise start on the top person.
      const held = view.held && [...chart.querySelectorAll('.orgn')].find((c) => c.dataset.person === view.held.id);
      const card = held || chart.querySelector('.orgn');
      if (card) {
        const at = card.getBoundingClientRect();
        chart.scrollLeft += held ? at.left - view.held.left : at.left + at.width / 2 - box.left - box.width / 2;
      }
      view.held = null;
    }
    el.querySelectorAll('.orgn-toggle').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = b.dataset.toggle;
      view.held = { id, left: b.closest('.orgn').getBoundingClientRect().left };
      if (view.collapsed.has(id)) view.collapsed.delete(id); else view.collapsed.add(id);
      if (lastTree) render(lastTree);
    }));
    if (canEdit) el.querySelectorAll('.orgn[data-person]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (!e.target.closest('.orgn-toggle')) editEmployee(card.dataset.person);
      });
    });
  }

  async function editEmployee(id) {
    let emp;
    try { emp = await api('/employees/' + encodeURIComponent(id)); }
    catch (err) { toast(err.message, 'error'); return; }
    if (generation !== el.dataset.navGen) return;
    const names = lastTree.departments.map((d) => d.name);
    const current = lastTree.people.find((r) => r.id === id);
    formModal({
      title: emp.fullName,
      fields: [
        { name: 'department', label: t('ws.unit'), type: 'select', full: true, value: emp.department || '',
          options: [{ value: '', label: noDepartment }, ...(emp.department && !names.includes(emp.department)
            ? [{ value: emp.department, label: emp.department + ' · ' + T('Unmatched', 'Eşleşmeyen kayıt') }] : []), ...names] },
        ...(current?.team ? [{ type: 'html', full: true, html: `<div class="cell-sub">${esc(T('Changing department removes membership of', 'Departman değişikliğinde bu takım üyeliği kaldırılır'))} · ${esc(current.team)}</div>` }] : []),
        { name: 'managerEmployeeId', label: labels.direct, type: 'employeeSearch', full: true,
          selected: emp.manager || null, excludeIds: [id] },
        { type: 'html', full: true, html: `<div class="cell-sub" id="org-inherit"></div>` },
        { name: 'approvalDelegateId', label: T('Approval delegate', 'Onay vekili'), type: 'employeeSearch', full: true, selected: emp.approvalDelegate || null, excludeIds: [id] },
        { name: 'approvalDelegateUntil', label: T('Delegate until (optional)', 'Vekâlet bitişi (isteğe bağlı)'), type: 'date', value: emp.approvalDelegateUntil || '' },
      ],
      onMount(overlay, form) {
        const hint = () => {
          const dept = lastTree.departments.find((d) => d.name === form.elements.department.value);
          const lead = dept?.teams.find((tm) => tm.id === emp.teamId)?.lead;
          const inherited = [lead, dept?.manager].find((m) => m && m.id !== id);
          $('#org-inherit', overlay).textContent = T('If left blank', 'Boş bırakılırsa') + ' · ' +
            (inherited ? inherited.fullName + ' (' + (lead === inherited ? labels.team : labels.department) + ')' : noManager);
        };
        form.elements.department.addEventListener('change', hint);
        hint();
      },
      submitLabel: T('Save', 'Kaydet'),
      async onSubmit(d) {
        await api('/employees/' + encodeURIComponent(id), { method: 'PUT', body: {
          department: d.department || null,
          ...((d.managerEmployeeId || null) !== (emp.manager?.id || null)
            ? { managerEmployeeId: d.managerEmployeeId || null } : {}),
          approvalDelegateId: d.approvalDelegateId || null,
          approvalDelegateUntil: d.approvalDelegateId ? (d.approvalDelegateUntil || null) : null,
        } });
        toast(T('Saved', 'Kaydedildi'), 'success');
        await load();
      },
    });
  }

  /* -------------------------------- Load -------------------------------- */
  async function load() {
    const tree = await api(canManage ? '/org/tree/management' : '/org/tree');
    if (generation !== el.dataset.navGen || isStaleView(el)) return;
    tree.departments.sort((a, b) => a.name.localeCompare(b.name, _lng));
    AppConfig.departments = tree.departments.map((d) => d.name);
    render(tree);
  }

  try {
    await load();
  } catch (err) {
    if (generation!==el.dataset.navGen || isStaleView(el)) return;
    el.innerHTML = `<div class="card card-pad"><div class="form-error">${esc(err.message)}</div></div>`;
  }
};
