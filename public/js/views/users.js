Views.users = async function (el) {
  const [items, groups] = await Promise.all([
    api('/auth/users'),
    api('/auth/permission-groups'),
  ]);
  const canAddUsers=Auth.canIam('user_management','create');
  const canChangeUsers=Auth.canIam('user_management','update');
  const canRemoveUsers=Auth.canIam('user_management','delete');
  const groupList = Array.isArray(groups) ? groups : [];
  const systemOrder = { Owner: 0, Admin: 1, Helpdesk: 2, Viewer: 3 };
  const sortedGroups = [...groupList].sort((a, b) => {
    const as = a.is_system ? 0 : 1;
    const bs = b.is_system ? 0 : 1;
    if (as !== bs) return as - bs;
    if (a.is_system && b.is_system) {
      return (systemOrder[a.name] ?? 50) - (systemOrder[b.name] ?? 50)
        || String(a.name).localeCompare(String(b.name));
    }
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
  // Only an Owner may assign Owner or Admin; Admin may manage Helpdesk & Viewer.
  const roleOptions = Auth.can('canManageOwner') ? ['Owner', 'Admin', 'Helpdesk', 'Viewer', 'HR'] : ['Helpdesk', 'Viewer', 'HR'];
  // Keep current Admin rows selectable when an Admin edits peers' lower roles only;
  // existing Admin targets stay visible but cannot be assigned by non-Owners.
  const roleOptionsFor = (u) => {
    if (Auth.can('canManageOwner')) return roleOptions;
    if (u.role === 'Admin' || u.role === 'Owner') return [u.role, 'Helpdesk', 'Viewer', 'HR'];
    return roleOptions;
  };

  const groupOptionsHtml = (selectedId) => `
    <option value="">— ${esc(t('usr.noGroupOpt'))} —</option>
    ${groupList.map((g) => `
      <option value="${esc(g.id)}" ${g.id === selectedId ? 'selected' : ''}>
        ${esc(g.name)}${g.is_system ? ' (system)' : ''}
      </option>`).join('')}`;

  el.innerHTML = `
    ${pageHead(
      'IT Users',
      'usr.sub',
      `${Auth.profile?.role === 'Owner' ? `<button class="btn btn-outline" id="owner-transfer"><span class="ms">swap_horiz</span> ${esc(t('usr.transferOwnership'))}</button>` : ''}
       ${canAddUsers?`       <button class="btn btn-outline" id="iam-new-group"><span class="ms">shield_person</span> ${esc(t('usr.newGroup'))}</button>
       <button class="btn btn-primary" id="user-new"><span class="ms">person_add</span> ${esc(t('usr.newUser'))}</button>`:''}`
    )}

    <h3 class="section-title" style="margin:4px 0 10px">${esc(t('usr.permGroups'))}</h3>
    <div class="iam-groups">
      ${groupList.length ? sortedGroups.map((g) => {
        const nUsers = Number(g.user_count || 0);
        const desc = (g.description || '').trim();
        return `
        <article class="iam-group-card${g.is_system ? ' is-system' : ''}">
          <div class="iam-group-head">
            <div class="iam-group-id">
              <span class="iam-group-icon ms" aria-hidden="true">${g.is_system ? 'verified_user' : 'group'}</span>
              <div class="iam-group-title-wrap">
                <div class="iam-group-title-row">
                  <h4 class="iam-group-name">${esc(g.name)}</h4>
                  ${g.is_system ? `<span class="pill pill-blue">${esc(t('usr.system'))}</span>` : `<span class="pill">${esc(t('crb.custom'))}</span>`}
                </div>
                ${(g.is_system && t('usr.desc.' + g.name)) || desc ? `<p class="iam-group-desc">${esc((g.is_system && t('usr.desc.' + g.name)) || desc)}</p>` : `<p class="iam-group-desc is-empty">${esc(t('usr.noDescription'))}</p>`}
              </div>
            </div>
            <div class="iam-group-actions">
              <button type="button" class="btn btn-outline btn-sm" data-iam-view="${esc(g.id)}" title="${esc(t('usr.viewManage'))}">
                <span class="ms">visibility</span>
              </button>
              ${!g.is_system && canChangeUsers ? `
              <button type="button" class="btn btn-outline btn-sm" data-iam-edit="${esc(g.id)}" data-gname="${esc(g.name)}" data-gdesc="${esc(g.description || '')}" title="${esc(t('usr.renameEdit'))}">
                <span class="ms">edit</span>
              </button>
              ` : ''}
              ${!g.is_system && canRemoveUsers ? `
              <button type="button" class="btn btn-outline btn-sm" data-iam-del="${esc(g.id)}" data-gname="${esc(g.name)}" title="${esc(t('cat.delete'))}">
                <span class="ms">delete</span>
              </button>` : ''}
            </div>
          </div>
          <div class="iam-group-foot">
            <span class="iam-group-users">${(t('iam.nUsers') || '{n} users').replace('{n}', nUsers)}</span>
            ${g.is_system ? `<span class="iam-group-hint">${esc(t('usr.builtin'))}</span>` : ''}
          </div>
        </article>`;
      }).join('') : `<div class="iam-groups-empty cell-sub">${esc(t('usr.noGroups'))}</div>`}
    </div>

    <h3 class="section-title" style="margin:4px 0 10px">${esc(t('usr.operators'))}</h3>
    <div class="card ops-card"><div class="table-wrap"><table class="data ops-table">
      <thead><tr>
        <th>${esc(t('usr.colUser'))}</th>
        <th>${esc(t('usr.colRole'))}</th>
        <th>${esc(t('usr.colPermGroup'))}</th>
        <th>${esc(t('common.status'))}</th>
        <th>${esc(t('usr.colLastLogin'))}</th>
        <th class="ops-col-actions"></th>
      </tr></thead>
      <tbody>
        ${items.map((u) => {
          const isSelf = u.uid === (Auth.profile && Auth.profile.uid);
          const canAdminRow = Auth.can('canManageOwner') && !isSelf;
          const roleLocked = !canChangeUsers || (u.role === 'Owner' || u.role === 'Admin') && !Auth.can('canManageOwner');
          const groupLocked = roleLocked;
          return `
        <tr class="ops-row${u.status === 'Disabled' ? ' is-disabled' : ''}${isSelf ? ' is-self' : ''}">
          <td>
            <div class="ops-user">
              <span class="avatar">${esc(initials(u.username))}</span>
              <div class="ops-user-text">
                <div class="ops-user-name">${esc(u.username)}${isSelf ? ` <span class="ops-you">${esc(t('usr.you'))}</span>` : ''}${u.ssoLinked ? ` <span class="pill pill-blue" title="${esc(t('usr.ssoLinkedHint') || 'Signs in via SSO')}">SSO</span>` : ''}</div>
                <div class="ops-user-email">${esc(u.email)}</div>
              </div>
            </div>
          </td>
          <td>
            <select class="ops-select" data-role="${esc(u.uid)}"
              ${roleLocked ? `disabled title="${esc(t('usr.ownerRole'))}"` : ''}>
              ${roleOptionsFor(u).includes(u.role) ? '' : `<option selected disabled value="${esc(u.role || '')}">${esc(roleLabel(u.role) || '—')}</option>`}
              ${roleOptionsFor(u).map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${esc(roleLabel(r))}</option>`).join('')}
            </select>
          </td>
          <td>
            <select class="ops-select ops-select-wide" data-perm-group="${esc(u.uid)}"
              ${groupLocked ? `disabled title="${esc(t('usr.ownerGroup'))}"` : ''}>
              ${groupOptionsHtml(u.permissionGroupId)}
            </select>
            ${u.permissionGroupName && !u.permissionGroupId ? `<div class="cell-sub">${esc(u.permissionGroupName)}</div>` : ''}
          </td>
          <td>${u.status === 'Disabled'
            ? `<span class="pill pill-rose">${esc(t('usr.stDisabled'))}</span>`
            : `<span class="pill pill-emerald">${esc(t('usr.stActive'))}</span>`}</td>
          <td class="ops-login">${u.lastLoginAt
            ? `<span title="${esc(fmtDateTime(u.lastLoginAt))}">${esc(fmtDateTime(u.lastLoginAt))}</span>`
            : `<span class="cell-sub">${esc(t('usr.never'))}</span>`}</td>
          <td class="actions">
            <div class="ops-actions">
              <button type="button" class="ops-icon-btn" data-logins="${esc(u.uid)}" data-uname="${esc(u.username)}" data-uemail="${esc(u.email)}" title="${esc(t('usr.loginHistory'))}">
                <span class="ms">history</span>
              </button>
              ${canAdminRow && u.ssoLinked ? `
              <button type="button" class="ops-icon-btn" data-unlink-sso="${esc(u.uid)}" data-uname="${esc(u.username)}"
                title="${esc(t('usr.ssoUnlink') || 'Unlink SSO')}">
                <span class="ms">link_off</span>
              </button>` : ''}
              ${canAdminRow ? `
              <button type="button" class="ops-icon-btn" data-toggle-status="${esc(u.uid)}" data-cur="${esc(u.status || 'Active')}"
                title="${esc(t(u.status === 'Disabled' ? 'usr.signinOn' : 'usr.signinOff'))}">
                <span class="ms">${u.status === 'Disabled' ? 'lock_open' : 'block'}</span>
              </button>
              <button type="button" class="ops-icon-btn ops-icon-danger" data-del-user="${esc(u.uid)}" data-uname="${esc(u.username)}" title="${esc(t('usr.deleteAccount'))}">
                <span class="ms">delete</span>
              </button>` : ''}
            </div>
          </td>
        </tr>`;
        }).join('')}
      </tbody>
    </table></div></div>`;

  const IAM_CONSTRAINTS = [
    '', 'department', 'location', 'company', 'category', 'cost_limit', 'seats_limit', 'max_assets', 'owner_only',
  ];
  const canEditSystem = Auth.profile?.role === 'Owner';

  const RESOURCE_LABELS = {
    asset: 'nav.hardware', license: 'nav.software', employee: 'nav.employees', contract: 'providers.tabContracts', provider: 'ctr.f.provider',
    line: 'nav.lines', consumable: 'nav.consumables', maintenance: 'nav.maintenance', stock_count: 'nav.stockcount', report: 'nav.reports',
    audit: 'nav.audit', dashboard: 'nav.dashboard', settings: 'common.settings', user_management: 'nav.users', integration: 'nav.integrations',
    catalog: 'nav.catalog', handover: 'nav.handover', onboarding: 'mail.kind.onboarding', calendar: 'nav.calendar', executive: 'nav.executive',
    security: 'nav.security', storage: 'nav.storage', automation: 'recovery.automation', procurement: 'po.title', report_schedule: 'v18.schedules',
    hr_request: 'v120.hr.requests',
  };
  const resourceLabel = (res) => {
    const key = RESOURCE_LABELS[res] || 'iam.resource.' + res;
    const label = t(key);
    return label === key ? res : label;
  };
  const actionLabel = (act) => {
    const label = t('iam.a.' + act);
    return label === 'iam.a.' + act ? act : label;
  };
  const permLabel = (res, act) => `${resourceLabel(res)} · ${actionLabel(act)}`;
  const limitLabel = (type) => (type ? t('iam.lim.' + type) : `— ${t('iam.noLimit')} —`);
  /** "asset:export|import" → "Export / Import"; the code itself stays in the tooltip. */
  const codeLabel = (code) => code.replace(/^.*:/, '').split('|').map(actionLabel).join(' / ');

  /** Illustrated guide: what each matrix row controls in the UI. */
  function openIamPermissionGuide(startKey) {
    // Each picture row: what the person sees, the button on it, the permission behind it, and whether this person has it.
    const shot = (title, rows) => `
      <div class="iam-shot" aria-hidden="true">
        <div class="iam-shot-chrome"><i></i>${esc(title)}</div>
        <div class="iam-shot-body">${rows.map(([what, button, act, ok]) => `
          <div class="iam-shot-row">
            <strong>${esc(what)}</strong>
            <div class="iam-shot-btns">${button ? `<em class="${ok ? '' : 'off'}">${esc(button)}</em>` : ''}
              <span class="iam-shot-callout ${ok ? 'ok' : 'warn'}">${ok ? '✓' : '✕'} ${esc(actionLabel(act))}</span></div>
          </div>`).join('')}</div>
      </div>`;
    const keyRow = ([code, text]) => `
      <div class="iam-guide-key"><code style="font-family:inherit" title="${esc(code)}">${esc(codeLabel(code))}</code><span>${esc(t(text))}</span></div>`;

    const add = t('common.add'), hw = t('nav.hardware'), docs = t('common.documents');
    const topics = [
      { key: 'general', icon: 'tune', label: t('ig.general'),
        shot: [[hw, add, 'create', false], [hw, add, 'create', true]],
        keys: [['create', 'ig.create'], ['manage', 'ig.manage'], ['view_confidential', 'ig.money']] },
      { key: 'document', icon: 'description',
        shot: [['contract-invoice.pdf', t('common.open'), 'download', false], ['contract-invoice.pdf', t('common.open'), 'download', true]],
        keys: [['document:read', 'ig.file.read'], ['document:download', 'ig.file.download'], ['document:upload', 'ig.file.upload'], ['document:delete', 'ig.file.delete']] },
      { key: 'handover_document', icon: 'assignment',
        shot: [[docs, '', 'view_handover', true], [docs, t('emp.uploadScan'), 'upload', true]],
        keys: [['handover_document:read', 'ig.file.read'], ['handover_document:download', 'ig.file.download'], ['handover_document:upload', 'ig.ho.upload'], ['handover_document:delete', 'ig.file.delete']] },
      { key: 'report', icon: 'summarize',
        shot: [[t('nav.reports'), '', 'read', true], [t('nav.reports'), t('rep.exportCsv'), 'export', false]],
        keys: [['report:read', 'ig.read'], ['report:export', 'ig.rep.export'], ['maintenance:read', 'ig.rep.module']] },
      { key: 'integration', icon: 'hub',
        shot: [[t('login.password'), '••••••••', 'read', true], [t('login.password'), t('common.save'), 'manage', false]],
        keys: [['integration:read', 'ig.read'], ['integration:update', 'ig.int.update'], ['integration:manage', 'ig.int.manage']] },
      { key: 'consumable', icon: 'inventory_2',
        shot: [['Toner 83A', '−1 / +1', 'update', false], [t('nav.consumables'), t('con.newItem'), 'create', false]],
        keys: [['consumable:read', 'ig.read'], ['consumable:create', 'ig.create'], ['consumable:update', 'ig.con.update'], ['consumable:manage', 'ig.manage']] },
      { key: 'maintenance', icon: 'build',
        shot: [['HW-0981', '', 'read', true], ['HW-0981', '—', 'view_confidential', false], ['HW-0982', t('network.bulkRepair'), 'create', false]],
        keys: [['maintenance:read', 'ig.read'], ['maintenance:create', 'ig.mnt.create'], ['maintenance:update', 'ig.mnt.update'], ['view_confidential', 'ig.money']] },
      { key: 'provider', icon: 'apartment', label: t('nav.providers'),
        shot: [[t('ctr.f.provider'), '', 'read', true], [t('providers.tabContracts'), t('providers.addContract'), 'read', false]],
        keys: [['provider:read', 'ig.read'], ['provider:create|update|delete', 'ig.update'], ['contract:read', 'ig.prov.contract'], ['contract:view_confidential', 'ig.money']] },
      { key: 'catalog', icon: 'category',
        shot: [[t('nav.catalog'), '', 'read', true], [t('asset.f.location'), add, 'create', false]],
        keys: [['catalog:read', 'ig.read'], ['catalog:create', 'ig.create'], ['catalog:update', 'ig.update'], ['catalog:delete', 'ig.delete']] },
      { key: 'employee', icon: 'badge', label: `${t('nav.employees')} / ${t('nav.m.handover')}`,
        shot: [['Ayşe Yılmaz', t('common.history'), 'view_history', false], ['Ayşe Yılmaz', t('nav.m.handover'), 'create', false]],
        keys: [['handover:create', 'ig.emp.handover'], ['employee:view_handover|view_inventory|view_history', 'ig.emp.tabs'], ['license:assign|unassign', 'ig.emp.assign']] },
      { key: 'asset', icon: 'devices',
        shot: [['HW-1042 · MacBook', '', 'read', true], [hw, t('common.newAsset'), 'create', false], [hw, t('common.import'), 'import', false]],
        keys: [['asset:read', 'ig.read'], ['asset:create', 'ig.create'], ['asset:assign|unassign', 'ig.emp.assign'], ['asset:export|import', 'ig.asset.files']] },
      { key: 'ticket', icon: 'confirmation_number',
        shot: [[t('nav.tickets'), t('tk.report'), 'report', false], [t('nav.tickets'), t('common.settings'), 'configure', true]],
        keys: [['ticket:read', 'ig.read'], ['ticket:create', 'ig.create'], ['ticket:assign', 'ig.tk.assign'], ['ticket:report', 'ig.tk.report'], ['ticket:workload', 'ig.tk.workload'], ['ticket:configure', 'ig.tk.configure'], ['ticket:manage', 'ig.manage']] },
      { key: 'problem', icon: 'troubleshoot',
        shot: [[t('nav.problems'), t('pr.new'), 'create', false]],
        keys: [['problem:read', 'ig.read'], ['problem:create', 'ig.create'], ['problem:update', 'ig.pr.update'], ['problem:manage', 'ig.manage']] },
      { key: 'change', icon: 'published_with_changes',
        shot: [[t('nav.changes'), t('ch.approve'), 'approve', false]],
        keys: [['change:read', 'ig.read'], ['change:create', 'ig.create'], ['change:update', 'ig.update'], ['change:approve', 'ig.ch.approve'], ['change:manage', 'ig.manage']] },
    ].map((topic) => ({ ...topic, label: topic.label || resourceLabel(topic.key) }));

    const initial = topics.some((topic) => topic.key === startKey) ? startKey : 'general';
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay iam-guide-overlay';
    overlay.innerHTML = `
      <div class="modal modal-xl iam-guide-panel" role="dialog" aria-modal="true" aria-label="${esc(t('iam.whatToggles'))}">
        <div class="modal-head">
          <h3><span class="ms" style="vertical-align:-3px">help</span> ${esc(t('iam.whatToggles'))}</h3>
          <button type="button" class="modal-close" data-iam-guide-close aria-label="${esc(t('common.close'))}">×</button>
        </div>
        <div class="modal-body iam-guide-body">
          <nav class="iam-guide-nav" id="iam-guide-nav">
            ${topics.map((topic) => `
              <button type="button" data-iam-topic="${esc(topic.key)}" class="${topic.key === initial ? 'is-on' : ''}">
                <span class="ms">${esc(topic.icon)}</span>${esc(topic.label)}
              </button>`).join('')}
          </nav>
          <div class="iam-guide-content" id="iam-guide-content"></div>
        </div>
        <div class="modal-foot">
          <span class="cell-sub" style="margin-right:auto">${esc(t('iam.guideTip'))}</span>
          <button type="button" class="btn btn-outline" data-iam-guide-close>${esc(t('common.close') || 'Close')}</button>
        </div>
      </div>`;

    const renderTopic = (key) => {
      const topic = topics.find((x) => x.key === key) || topics[0];
      overlay.querySelectorAll('[data-iam-topic]').forEach((b) => {
        b.classList.toggle('is-on', b.dataset.iamTopic === topic.key);
      });
      const box = overlay.querySelector('#iam-guide-content');
      if (!box) return;
      box.innerHTML = `
        <h3>${esc(topic.label)}</h3>
        <p class="iam-guide-lead">${esc(t(`ig.${topic.key}.lead`))}</p>
        ${shot(topic.label, topic.shot)}
        <div class="iam-guide-keys">${topic.keys.map(keyRow).join('')}</div>`;
    };

    const close = () => {
      overlay.remove();
      if (!$('#modal-root')?.firstElementChild && !$('.doc-lightbox') && !$('.iam-guide-overlay')) {
        document.body.classList.remove('modal-open');
      }
    };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-iam-guide-close]')) close();
    });
    overlay.querySelector('#iam-guide-nav')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-iam-topic]');
      if (!btn) return;
      renderTopic(btn.dataset.iamTopic);
    });
    document.body.classList.add('modal-open');
    document.body.appendChild(overlay);
    renderTopic(initial);
  }

  const RESOURCE_GUIDE_KEY = {
    document: 'document',
    handover_document: 'handover_document',
    report: 'report',
    integration: 'integration',
    consumable: 'consumable',
    maintenance: 'maintenance',
    catalog: 'catalog',
    employee: 'employee',
    handover: 'employee',
    asset: 'asset',
    license: 'asset',
    line: 'employee',
    provider: 'provider',
    contract: 'provider',
    ticket: 'ticket',
    problem: 'problem',
    change: 'change',
  };

  const refreshDetail = async (groupId, detail) => {
    const updated = await api(`/auth/permission-groups/${groupId}`);
    detail.entries = updated.entries;
    detail.users = updated.users;
    detail.description = updated.description;
    detail.name = updated.name;
    detail.is_system = updated.is_system;
  };

  const openGroupDetail = async (groupId) => {
    const [detail,schema] = await Promise.all([api(`/auth/permission-groups/${groupId}`),api('/auth/iam-schema')]);
    const {resources:IAM_RESOURCES,actionsByResource:ACTIONS_BY_RESOURCE,actions:IAM_ACTIONS_FLAT}=schema;
    const notes={
      calendar:t('v120.view.dates.for.accessible.modules'),
      executive:t('v120.view.organization.wide.costs.and.performance'),
      security:t('v120.read.all.sessions.manage.allows.revocation'),
      storage:t('v120.read.health.and.diagnostics.backup.controls'),
      automation:t('v120.edit.and.run.system.wide.email'),
      procurement:t('v120.manage.all.budgets.orders.and.receipts'),
      report_schedule:t('v120.schedule.organization.wide.summaries.to.own'),
      hr_request:t('v120.create.view.or.update.hr.requests')
    };
    const editable = !detail.is_system || canEditSystem;

    const renderEntriesModal = () => {
      const entryKey = (resource, action) => `${resource}::${action}`;
      const byKey = {};
      (detail.entries || []).forEach((e) => {
        // Prefer unconstrained entry as the toggle target when duplicates exist
        const k = entryKey(e.resource, e.action);
        if (!byKey[k] || (!e.constraint_type && byKey[k].constraint_type)) byKey[k] = e;
      });

      const rowsHtml = IAM_RESOURCES.map((res) => {
        const acts = ACTIONS_BY_RESOURCE[res] || [];
        const actionCells = acts.map((act) => {
          const entry = byKey[entryKey(res, act)];
          const on = !!entry;
          const constrained = !!(entry && entry.constraint_type);
          return `
            <label class="iam-action-cell ${on ? 'is-on' : ''} ${constrained ? 'is-constrained' : ''}"
              title="${esc(constrained ? `${res}:${act} · ${limitLabel(entry.constraint_type)}: ${JSON.stringify(entry.constraint_value)}` : `${res}:${act}`)}">
              <input type="checkbox" data-iam-toggle data-resource="${esc(res)}" data-action="${esc(act)}"
                data-entry-id="${entry ? esc(entry.id) : ''}" ${on ? 'checked' : ''} ${editable ? '' : 'disabled'}>
              <span>${esc(actionLabel(act))}</span>
            </label>`;
        }).join('');
        const resLabel = resourceLabel(res);
        return `<tr>
          <td class="iam-resource-cell">
            <strong title="${esc(res)}">${esc(resLabel)}</strong>
            ${notes[res]?`<small class="cell-sub" style="display:block;max-width:26ch;min-width:15ch;white-space:normal">${esc(notes[res])}</small>`:`<button type="button" class="iam-row-help" data-iam-resource-help="${esc(res)}"
              title="${esc(tx('iam.helpFor', { name: resLabel }))}" aria-label="${esc(tx('iam.helpFor', { name: resLabel }))}">
              <span class="ms">help</span>
            </button>`}
          </td>
          <td><div class="iam-action-grid">${actionCells}</div></td>
        </tr>`;
      }).join('');

      const constrainedEntries = (detail.entries || []).filter((e) => e.constraint_type);

      openModal({
        title: `${detail.name}${detail.is_system ? ` (${t('iam.system')})` : ''}`,
        wide: true,
        body: `
          <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;margin-bottom:12px">
            <div>
              <p class="cell-sub" style="margin:0 0 6px">${esc((detail.is_system && t('usr.desc.' + detail.name)) || detail.description || '')}</p>
              <div class="cell-sub">${(t('iam.nUsers') || '{n} users').replace('{n}', (detail.users || []).length)}
                ${(detail.users || []).length ? ` · ${detail.users.map((u) => esc(u.username)).join(', ')}` : ''}</div>
              ${detail.is_system && canEditSystem
                ? `<div class="cell-sub" style="margin-top:6px;color:var(--amber-800)">${esc(t('iam.builtinWarn'))}<br><strong>${esc(t('iam.important'))}</strong> ${esc(t('iam.ownerVerify'))}</div>`
                : ''}
              ${!detail.is_system
                ? `<div class="cell-sub" style="margin-top:6px">${esc(t('iam.changesApply'))}</div>`
                : ''}
              ${!editable
                ? `<div class="cell-sub" style="margin-top:6px;color:var(--rose-700,#be123c)">${esc(t('iam.onlyOwnerEdit'))}</div>`
                : ''}
            </div>
            ${!detail.is_system || canEditSystem ? `
            <button type="button" class="btn btn-outline btn-sm" id="iam-edit-desc-btn">
              <span class="ms">edit</span> ${esc(t('iam.description'))}
            </button>` : ''}
          </div>

          <div class="iam-matrix-head">
            <h4 class="iam-section-label">${esc(t('iam.matrixTitle'))}</h4>
            <button type="button" class="iam-help-btn" id="iam-open-guide">
              <span class="ms">help</span> ${esc(t('iam.whatToggles'))}
            </button>
          </div>
          <p class="cell-sub" style="margin:-2px 0 12px">${esc(t('iam.matrixHint'))}</p>
          <input id="iam-filter" type="search" class="input" style="width:100%;margin-bottom:10px" placeholder="${t('v120.find.module.or.permission')}" aria-label="${esc(t('iam.matrixTitle'))}">
          <div class="table-wrap iam-matrix-wrap"  style="margin-bottom:18px">
            <table class="data iam-matrix">
              <thead><tr><th style="width:140px">${esc(t('iam.colResource'))}</th><th>${esc(t('iam.colActions'))}</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <div id="iam-toggle-error" class="cell-sub" style="color:var(--danger);margin:-8px 0 12px;display:none"></div>

          <h4 class="iam-section-label">${esc(t('iam.addLimited'))}</h4>
          <div class="iam-add-row">
            <div>
              <label class="cell-sub iam-field-label">${esc(t('iam.colResource'))}</label>
              <select id="iam-add-resource">${IAM_RESOURCES.map((r) => `<option value="${esc(r)}">${esc(resourceLabel(r))}</option>`).join('')}</select>
            </div>
            <div>
              <label class="cell-sub iam-field-label">${esc(t('audit.action'))}</label>
              <select id="iam-add-action">${(ACTIONS_BY_RESOURCE[IAM_RESOURCES[0]] || []).map((a) => `<option value="${esc(a)}">${esc(actionLabel(a))}</option>`).join('')}</select>
            </div>
            <div>
              <label class="cell-sub iam-field-label">${esc(t('iam.limit'))}</label>
              <select id="iam-add-constraint">${IAM_CONSTRAINTS.map((c) => `<option value="${esc(c)}">${esc(limitLabel(c))}</option>`).join('')}</select>
            </div>
            <div style="flex:1;min-width:160px">
              <label class="cell-sub iam-field-label">${esc(t('iam.limitValue'))}</label>
              <select id="iam-company" hidden></select>
              <input type="text" id="iam-add-constraint-value"  placeholder='["IT","Finance"] · 50000'>
            </div>
            <button type="button" class="btn btn-primary" id="iam-add-entry-btn" ${editable ? '' : 'disabled'}>
              <span class="ms">add</span> ${esc(t('common.add'))}
            </button>
          </div>
          <div id="iam-add-error" class="cell-sub" style="color:var(--danger);margin-top:6px;display:none"></div>

          ${constrainedEntries.length ? `
          <h4 class="iam-section-label" style="margin-top:18px">${esc(t('iam.limited'))}</h4>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>${esc(t('iam.colResource'))}</th><th>${esc(t('audit.action'))}</th><th>${esc(t('iam.limit'))}</th><th></th></tr></thead>
            <tbody>
              ${constrainedEntries.map((e) => `
                <tr>
                  <td><strong title="${esc(e.resource)}">${esc(resourceLabel(e.resource))}</strong></td>
                  <td><span class="pill pill-indigo" style="font-size:11px">${esc(actionLabel(e.action))}</span></td>
                  <td class="mono" style="font-size:12px">${esc(limitLabel(e.constraint_type))}: ${esc(JSON.stringify(e.constraint_value))}</td>
                  <td>
                    <button type="button" class="btn btn-outline btn-sm iam-edit-constraint" data-entry-id="${esc(e.id)}"
                      data-ctype="${esc(e.constraint_type || '')}" data-cval="${esc(JSON.stringify(e.constraint_value ?? ''))}"
                      ${editable ? '' : 'disabled'}><span class="ms">edit</span></button>
                    <button type="button" class="btn btn-outline btn-sm iam-del-entry" data-entry-id="${esc(e.id)}"
                      ${editable ? '' : 'disabled'}><span class="ms">close</span></button>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table></div>` : ''}
        `,
        foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
      });

      const showErr = (id, msg) => {
        const box = document.getElementById(id);
        if (!box) return;
        box.textContent = msg || '';
        box.style.display = msg ? 'block' : 'none';
      };

      const reloadModal = async () => {
        await refreshDetail(groupId, detail);
        document.querySelector('#modal-root .modal-overlay [data-close], #modal-root [data-close]')?.click();
        // closeModal removes overlay; reopen with fresh data
        setTimeout(() => renderEntriesModal(), 120);
      };

      document.getElementById('iam-edit-desc-btn')?.addEventListener('click', () => {
        formModal({
          title: tx('iam.editGroup', { name: detail.name }),
          fields: [
            ...(detail.is_system
              ? []
              : [{ name: 'name', label: t('prov.f.name') + ' *', value: detail.name, required: true }]),
            {
              name: 'description', label: t('iam.description'), type: 'textarea',
              value: detail.description || '', full: true,
            },
          ],
          submitLabel: t('common.save'),
          async onSubmit(d) {
            const body = detail.is_system
              ? { description: d.description }
              : { name: d.name, description: d.description };
            await api(`/auth/permission-groups/${groupId}`, { method: 'PUT', body });
            toast(t('iam.groupSaved'), 'success');
            await reloadModal();
            Views.users(el);
          },
        });
      });

      document.getElementById('iam-filter').oninput=e=>{
        const value=e.target.value.trim().toLocaleLowerCase(i18nLang());
        document.querySelectorAll('.iam-matrix tbody tr').forEach(row=>{
          const res=row.querySelector('strong').title;
          row.hidden=![row.textContent,...ACTIONS_BY_RESOURCE[res].map(a=>res+':'+a)].join(' ').toLocaleLowerCase(i18nLang()).includes(value);
        });
      };
      document.getElementById('iam-open-guide')?.addEventListener('click', () => openIamPermissionGuide('general'));
      document.querySelectorAll('[data-iam-resource-help]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const res = btn.dataset.iamResourceHelp;
          openIamPermissionGuide(RESOURCE_GUIDE_KEY[res] || 'general');
        });
      });

      document.querySelectorAll('[data-iam-toggle]').forEach((cb) => {
        cb.addEventListener('change', async () => {
          if (!editable) return;
          const resource = cb.dataset.resource;
          const action = cb.dataset.action;
          showErr('iam-toggle-error', '');
          cb.disabled=true;
          try {
            if (cb.checked) {
              const created = await api(`/auth/permission-groups/${groupId}/entries`, {
                method: 'POST',
                body: { resource, action },
              });
              cb.dataset.entryId = created?.id || '';
              cb.closest('.iam-action-cell')?.classList.add('is-on');
              toast(tx('iam.on', { name: permLabel(resource, action) }), 'success');
              // manage expands sibling ops server-side — refresh matrix
              if (action === 'manage') {
                await refreshDetail(groupId, detail);
                renderEntriesModal();
                return;
              }
            } else {
              // Delete ALL entries for this resource+action (duplicates + constrained)
              await api(`/auth/permission-groups/${groupId}/entries?resource=${encodeURIComponent(resource)}&action=${encodeURIComponent(action)}`, {
                method: 'DELETE',
              });
              cb.dataset.entryId = '';
              cb.closest('.iam-action-cell')?.classList.remove('is-on', 'is-constrained');
              toast(tx('iam.off', { name: permLabel(resource, action) }), 'success');
            }
          } catch (err) {
            cb.checked = !cb.checked;
            showErr('iam-toggle-error', err.message);
            toast(err.message, 'error');
          } finally { cb.disabled=false; }
        });
      });

      const syncAddActions = () => {
        const res = document.getElementById('iam-add-resource')?.value;
        const sel = document.getElementById('iam-add-action');
        if (!sel) return;
        const acts = ACTIONS_BY_RESOURCE[res] || IAM_ACTIONS_FLAT;
        sel.innerHTML = acts.map((a) => `<option value="${esc(a)}">${esc(actionLabel(a))}</option>`).join('');
      };
      document.getElementById('iam-add-resource')?.addEventListener('change', syncAddActions);

      document.getElementById('iam-add-constraint')?.addEventListener('change', async e => {
        const company = e.target.value === 'company';
        const select = document.getElementById('iam-company');
        select.hidden = !company;
        document.getElementById('iam-add-constraint-value').hidden = company;
        if (company) {
          const firms = await Companies.load();
          select.replaceChildren(new Option('—', ''), ...firms.map(c => new Option(c.name, c.id)));
        }
      });
      document.getElementById('iam-add-entry-btn')?.addEventListener('click', async () => {
        if (!editable) return;
        const resource = document.getElementById('iam-add-resource')?.value;
        const action = document.getElementById('iam-add-action')?.value;
        const constraintType = document.getElementById('iam-add-constraint')?.value || null;
        const rawVal = String(document.getElementById(constraintType === 'company' ? 'iam-company' : 'iam-add-constraint-value')?.value || '').trim();
        let constraintValue;
        if (constraintType) {
          if (!rawVal) {
            showErr('iam-add-error', t('iam.limitNeeded'));
            return;
          }
          if (constraintType === 'company') constraintValue = [rawVal];
          else try {
            constraintValue = JSON.parse(rawVal);
          } catch {
            // plain string / number
            constraintValue = /^\d+(\.\d+)?$/.test(rawVal) ? Number(rawVal) : rawVal;
            if (rawVal === 'true') constraintValue = true;
            if (rawVal === 'false') constraintValue = false;
          }
        }
        showErr('iam-add-error', '');
        try {
          await api(`/auth/permission-groups/${groupId}/entries`, {
            method: 'POST',
            body: { resource, action, constraintType: constraintType || null, constraintValue },
          });
          toast(tx('iam.on', { name: permLabel(resource, action) }), 'success');
          await reloadModal();
        } catch (err) {
          showErr('iam-add-error', err.message);
        }
      });

      document.querySelectorAll('.iam-del-entry').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await api(`/auth/permission-groups/${groupId}/entries/${b.dataset.entryId}`, { method: 'DELETE' });
            toast(tx('iam.off', { name: t('iam.limited') }), 'success');
            await reloadModal();
          } catch (err) { toast(err.message, 'error'); }
        });
      });

      document.querySelectorAll('.iam-edit-constraint').forEach((b) => {
        b.addEventListener('click', () => {
          formModal({
            title: t('iam.editLimit'),
            fields: [
              {
                name: 'constraintType', label: t('iam.limit'), type: 'select',
                value: b.dataset.ctype || '',
                options: IAM_CONSTRAINTS.map((c) => ({ value: c, label: limitLabel(c) })),
              },
              {
                name: 'constraintValue', label: t('iam.limitValue'),
                value: b.dataset.cval === '""' ? '' : (b.dataset.cval || ''),
                full: true,
                placeholder: '["IT"] · 50000 · true',
              },
            ],
            submitLabel: t('common.save'),
            async onSubmit(d) {
              let constraintValue = null;
              const raw = String(d.constraintValue || '').trim();
              if (d.constraintType) {
                if (!raw) throw new Error(t('iam.limitNeeded'));
                try { constraintValue = JSON.parse(raw); }
                catch {
                  constraintValue = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
                  if (raw === 'true') constraintValue = true;
                  if (raw === 'false') constraintValue = false;
                }
              }
              await api(`/auth/permission-groups/${groupId}/entries/${b.dataset.entryId}`, {
                method: 'PUT',
                body: {
                  constraintType: d.constraintType || null,
                  constraintValue,
                },
              });
              toast(t('iam.limitSaved'), 'success');
              await reloadModal();
            },
          });
        });
      });
    };

    renderEntriesModal();
  };

  $('#iam-new-group', el)?.addEventListener('click', () => formModal({
    title: t('usr.newGroup'),
    fields: [
      { name: 'name', label: t('prov.f.name') + ' *', required: true },
      { name: 'description', label: t('iam.description'), type: 'textarea', full: true },
    ],
    submitLabel: 'usr.createGroup',
    async onSubmit(d) {
      await api('/auth/permission-groups', { method: 'POST', body: d });
      toast(t('common.saved'), 'success');
      Views.users(el);
    },
  }));

  el.querySelectorAll('[data-iam-view]').forEach((b) => {
    b.addEventListener('click', async () => {
      try { await openGroupDetail(b.dataset.iamView); }
      catch (err) { toast(err.message, 'error'); }
    });
  });

  el.querySelectorAll('[data-iam-edit]').forEach((b) => {
    b.addEventListener('click', () => {
      formModal({
        title: tx('iam.editGroup', { name: b.dataset.gname }),
        fields: [
          { name: 'name', label: t('prov.f.name') + ' *', value: b.dataset.gname, required: true },
          { name: 'description', label: t('iam.description'), type: 'textarea', value: b.dataset.gdesc || '', full: true },
        ],
        submitLabel: t('common.save'),
        async onSubmit(d) {
          await api(`/auth/permission-groups/${b.dataset.iamEdit}`, { method: 'PUT', body: d });
          toast(t('iam.groupSaved'), 'success');
          Views.users(el);
        },
      });
    });
  });

  el.querySelectorAll('[data-iam-del]').forEach((b) => {
    b.addEventListener('click', async () => {
      if (await confirmAction('group', { name: b.dataset.gname, refresh: () => Views.users(el),
        run: () => api(`/auth/permission-groups/${b.dataset.iamDel}`, { method: 'DELETE' }) })) {
        toast(t('iam.groupDeleted'), 'success');
        Views.users(el);
      }
    });
  });

  /**
   * Report the outcome of creating an IT user. Never claims the credentials
   * were emailed unless emailStatus === 'sent'; when they were not, the
   * generated password is surfaced once so the admin can hand it over.
   */
  function reportItUserCreated(r, role) {
    if (!r) return;
    if (r.emailStatus === 'sent') {
      toast(tx('usr.createdMailed', { role: roleLabel(role), email: r.email }), 'success');
      return;
    }
    if (r.tempPassword) {
      const why = mailNotSentText(r);
      // The same one-time credentials window the employee grant-access flow uses.
      showPortalCredentials({ why, email: r.email, password: r.tempPassword, title: tx('usr.created', { role: roleLabel(role) }) });
      toast(tx('usr.createdNoMail', { role: roleLabel(role) }), 'warning');
      return;
    }
    toast(tx('usr.created', { role: roleLabel(role) }), 'success');
  }

  $('#user-new', el)?.addEventListener('click', () => {
    // Credentials are shown from onClose, not from onSubmit: formModal closes
    // itself the moment onSubmit resolves, which would race with — and tear
    // down — a dialog opened from inside the submit handler.
    let pendingCreds = null;

    formModal({
      title: t('usr.newUser'),
      onClose() {
        if (!pendingCreds) return;
        const { result, role } = pendingCreds;
        pendingCreds = null;
        // Refresh the list FIRST, then show the credentials: the dialog is
        // stacked into #modal-root (outside `el`), so a re-render after it is
        // open cannot remove it — the reverse order races and loses it.
        Promise.resolve(Views.users(el))
          .catch(() => {})
          .then(() => reportItUserCreated(result, role));
      },
      fields: [
        {
          type: 'html',
          full: true,
          html: `<p class="onb-hint" style="margin:0">${esc(t('usr.nu.hint'))}</p>
            <p class="onb-hint" style="margin:8px 0 0"><span class="ms ms-sm" style="vertical-align:-2px">info</span> ${esc(t('usr.nu.webNote'))}</p>`,
        },
        {
          // Server-side search over people who do NOT already hold a login, so
          // the list stays usable at any headcount and can never offer someone
          // the backend would reject as a duplicate.
          name: 'employeeId',
          label: t('usr.nu.existing'),
          type: 'employeeSearch',
          full: true,
          searchUrl: '/auth/users/employee-candidates',
          placeholder: t('usr.nu.existingPh'),
        },
        { name: 'username', label: t('usr.nu.name') },
        { name: 'email', label: t('usr.nu.email'), type: 'email' },
        { name: 'password', label: t('usr.nu.pass'), type: 'password' },
        { name: 'role', label: t('usr.nu.role') + ' *', type: 'select', value: 'Helpdesk', options: roleOptions.map((r) => ({ value: r, label: roleLabel(r) })) },
        {
          name: 'permissionGroupId',
          label: t('usr.nu.group'),
          type: 'select',
          value: groupList.find((g) => g.name === 'Helpdesk')?.id || '',
          options: [
            { value: '', label: '— ' + t('usr.noGroupOpt') + ' —' },
            ...groupList.map((g) => ({ value: g.id, label: g.name + (g.is_system ? ` (${t('iam.system')})` : '') })),
          ],
        },
      ],
      submitLabel: t('usr.nu.create'),
      async onSubmit(d) {
        const body = d.employeeId
          ? { employeeId: d.employeeId, role: d.role }
          : { username: (d.username || '').trim(), email: (d.email || '').trim(), role: d.role };
        if (!d.employeeId && (!body.username || !body.email)) {
          throw new Error(t('usr.pickOrFill'));
        }
        if (d.password) body.password = d.password;

        const created = await api('/auth/users', { method: 'POST', body });
        if (d.permissionGroupId && created?.uid) {
          await api(`/auth/users/${created.uid}/permission-group`, {
            method: 'PUT',
            body: { groupId: d.permissionGroupId || null },
          }).catch(() => {});
        }
        // Hand the result to onClose (see above); it owns the refresh + dialog.
        pendingCreds = { result: created, role: d.role };
      },
    });
  });

  $('#owner-transfer', el)?.addEventListener('click', async () => {
    let pre;
    try { pre = await api('/auth/owner/transfer/preflight'); } catch (err) { toast(err.message, 'error'); return; }
    if (!pre.mfaEnrolled) {
      confirmAction('mfa');
      return;
    }
    const candidates = pre.candidates || [];
    const fields = [];
    if (candidates.length > 0) {
      fields.push({
        type: 'html', full: true,
        html: `<p class="onb-hint" style="margin:0">${esc(t('usr.ot.hint'))}</p>`,
      });
      fields.push({
        name: 'targetUserId',
        label: t('usr.ot.to') + ' *',
        type: 'select',
        required: true,
        options: candidates.map((c) => ({
          value: c.uid,
          label: `${c.username || c.email} (${c.email}) — ${roleLabel(c.role)}${c.mfaEnabled ? '' : ' — ' + t('usr.ot.mfaReq')}`,
        })),
      });
      fields.push({ name: 'code', label: t('usr.ot.mfa') + ' *', required: true });
    } else {
      const note = pre.smtpConfigured
        ? t('usr.ot.newMail')
        : t('usr.ot.newPass');
      fields.push({ type: 'html', full: true, html: `<p class="onb-hint" style="margin:0">${esc(note)}</p>` });
      fields.push({ name: 'username', label: t('usr.ot.newName') + ' *', required: true });
      fields.push({ name: 'email', label: t('usr.ot.newEmail') + ' *', type: 'email', required: true });
      if (!pre.smtpConfigured) {
        fields.push({ name: 'password', label: t('usr.ot.tempPass') + ' *', type: 'password', required: true });
      }
      fields.push({ name: 'code', label: t('usr.ot.mfa') + ' *', required: true });
    }
    formModal({
      title: t('usr.ot.title'),
      fields,
      submitLabel: t('usr.ot.title'),
      async onSubmit(d) {
        const res = await api('/auth/owner/transfer', { method: 'POST', body: d });
        let msg = tx('usr.ot.done', { email: res.newOwner.email });
        if (res.mode === 'create' && res.smtpUsed && res.emailStatus === 'failed') {
          msg = tx('usr.ot.mailFailed', { email: res.newOwner.email, password: res.tempPassword });
        }
        toast(msg, 'success');
        // Sessions were revoked server-side; force a fresh login as the demoted (Admin) account.
        setTimeout(() => {
          try { if (typeof Auth !== 'undefined' && Auth.clear) Auth.clear(); else { localStorage.removeItem('itacm_token'); localStorage.removeItem('itacm_profile'); sessionStorage.removeItem('itacm_token'); sessionStorage.removeItem('itacm_profile'); } } catch (e) { /* ignore */ }
          location.reload();
        }, 2200);
      },
    });
  });

  /** Whose row a button sits in, for the windows that ask about that account. */
  const accountOf = (control) => {
    const row = control.closest('tr');
    return {
      name: row.querySelector('.ops-user-name').firstChild.textContent.trim(),
      email: row.querySelector('.ops-user-email').textContent.trim(),
      role: row.querySelector('select[data-role]').value,
    };
  };

  // Giving up your own role, or taking Owner from somebody, cannot be undone by
  // the person it happened to: ask first, and put the old role back on a no.
  const roleBefore = new Map([...el.querySelectorAll('select[data-role]')].map((s) => [s, s.value]));
  el.querySelectorAll('select[data-role]').forEach((s) => s.addEventListener('change', async () => {
    const from = roleBefore.get(s);
    const mine = s.dataset.role === (Auth.profile && Auth.profile.uid);
    const to = s.value;
    const save = () => api(`/auth/users/${s.dataset.role}/role`, { method: 'PUT', body: { role: to } });
    const asks = mine || from === 'Owner';
    if (asks) {
      const { name, email } = accountOf(s);
      const done = await confirmAction(mine ? 'roleMe' : 'ownerOff', {
        name, sub: mine ? `${roleLabel(from)} → ${roleLabel(to)}` : email, vars: { to: roleLabel(to), owner: roleLabel('Owner') }, refresh: () => Views.users(el), run: save,
      });
      if (!done) { s.value = from; return; }
    }
    try {
      if (!asks) await save();
      roleBefore.set(s, s.value);
      toast(t('usr.roleUpdated'), 'success');
    } catch (err) {
      toast(err.message, 'error');
      Views.users(el);
    }
  }));

  el.querySelectorAll('select[data-perm-group]').forEach((s) => s.addEventListener('change', async () => {
    try {
      await api(`/auth/users/${s.dataset.permGroup}/permission-group`, {
        method: 'PUT',
        body: { groupId: s.value || null },
      });
      toast(t('usr.groupSet'), 'success');
    } catch (err) {
      toast(err.message, 'error');
      Views.users(el);
    }
  }));

  // Recorded account actions that have a label; anything newer shows its raw code.
  const ACCOUNT_ACTIONS = ['deleted', 'disabled', 'enabled', 'role_changed', 'ownership_granted', 'ownership_transferred',
    'portal_access_granted', 'portal_access_reset', 'portal_access_revoked'];
  el.querySelectorAll('button[data-logins]').forEach((b) => b.addEventListener('click', async () => {
    const [logs, adminLogs] = await Promise.all([
      api(`/auth/users/${b.dataset.logins}/logins`),
      api(`/auth/users/admin-logs?email=${encodeURIComponent(b.dataset.uemail || '')}`).catch(() => []),
    ]);
    openModal({
      title: `${t('usr.accountHistory')} — ${b.dataset.uname}`,
      body: `
        ${adminLogs.length === 0 ? '' : `
        <h3 style="font-size:11px;text-transform:uppercase;color:var(--on-surface-variant);margin:0 0 6px">${esc(t('usr.adminActions'))}</h3>
        ${adminLogs.map((a) => `
        <div class="history-item">
          <span class="when">${fmtDateTime(a.timestamp)}</span>
          <span class="pill ${a.action === 'deleted' || a.action === 'disabled' ? 'pill-rose' : a.action === 'enabled' ? 'pill-emerald' : 'pill-indigo'}">${esc(ACCOUNT_ACTIONS.includes(a.action) ? t('usr.act.' + a.action) : a.action)}</span>
          ${a.detail ? `<span class="cell-sub">${esc(a.detail)}</span>` : ''}
          <span class="cell-sub">· ${esc(a.byName)}</span>
        </div>`).join('')}
        <h3 style="font-size:11px;text-transform:uppercase;color:var(--on-surface-variant);margin:14px 0 6px">${esc(t('usr.loginHistory'))}</h3>`}
        ${logs.length === 0 ? `<div class="cell-sub">${esc(t('usr.noLogins'))}</div>` : `
        <div class="table-wrap"><table class="data">
          <thead><tr><th>${esc(t('audit.when'))}</th><th>IP</th><th>${esc(t('usr.client'))}</th></tr></thead>
          <tbody>
            ${logs.map((l) => `
            <tr>
              <td>${fmtDateTime(l.timestamp)}</td>
              <td class="mono">${esc(l.ip || '—')}</td>
              <td class="cell-sub" title="${esc(l.userAgent || '')}">${esc(String(l.userAgent || '—').slice(0, 60))}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>`}`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
    });
  }));

  // Owner-only account administration: disable/enable and delete (audited).
  el.querySelectorAll('button[data-toggle-status]').forEach((b) => b.addEventListener('click', async () => {
    const next = b.dataset.cur === 'Disabled' ? 'Active' : 'Disabled';
    const save = () => api(`/auth/users/${b.dataset.toggleStatus}/status`, { method: 'PUT', body: { status: next } });
    try {
      if (next === 'Disabled') {
        const { name, email, role } = accountOf(b);
        if (!await confirmAction('block', { name, sub: [email, roleLabel(role)], refresh: () => Views.users(el), run: save })) return;
      } else await save();
      toast(t(next === 'Disabled' ? 'usr.disabledToast' : 'usr.enabledToast'), 'success');
      Views.users(el);
    } catch (err) { toast(err.message, 'error'); }
  }));
  const askAccount = (id, b, path, done) => {
    const { name, email, role } = accountOf(b);
    return confirmAction(id, { name, sub: [email, roleLabel(role)], refresh: () => Views.users(el), run: () => api(path, { method: 'DELETE' }) })
      .then((yes) => { if (yes) { toast(t(done), 'success'); Views.users(el); } });
  };
  el.querySelectorAll('button[data-del-user]').forEach((b) => b.addEventListener('click',
    () => askAccount('userDel', b, `/auth/users/${b.dataset.delUser}`, 'usr.deletedToast')));
  el.querySelectorAll('button[data-unlink-sso]').forEach((b) => b.addEventListener('click',
    () => askAccount('sso', b, `/auth/users/${b.dataset.unlinkSso}/sso`, 'usr.ssoUnlinked')));

};

/* ============================ PRODUCT CATALOG ============================ */
