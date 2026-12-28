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
              ${roleLocked ? 'disabled title="Only an Owner can change Owner/Admin roles"' : ''}>
              ${roleOptionsFor(u).includes(u.role) ? '' : `<option selected disabled>${esc(u.role || '—')}</option>`}
              ${roleOptionsFor(u).map((r) => `<option ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
            </select>
          </td>
          <td>
            <select class="ops-select ops-select-wide" data-perm-group="${esc(u.uid)}"
              ${groupLocked ? 'disabled title="Only an Owner can change Owner/Admin groups"' : ''}>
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
                title="${u.status === 'Disabled' ? esc('Re-enable account') : esc('Disable sign-in')}">
                <span class="ms">${u.status === 'Disabled' ? 'lock_open' : 'block'}</span>
              </button>
              <button type="button" class="ops-icon-btn ops-icon-danger" data-del-user="${esc(u.uid)}" data-uname="${esc(u.username)}" title="${esc('Delete user')}">
                <span class="ms">delete</span>
              </button>` : ''}
            </div>
          </td>
        </tr>`;
        }).join('')}
      </tbody>
    </table></div></div>`;

  const IAM_CONSTRAINTS = [
    '', 'department', 'location', 'category', 'cost_limit', 'seats_limit', 'max_assets', 'owner_only',
  ];
  const canEditSystem = Auth.profile?.role === 'Owner';

  /** Illustrated guide: what each matrix row controls in the UI. */
  function openIamPermissionGuide(startKey) {
    const shot = (title, body) => `
      <div class="iam-shot" aria-hidden="true">
        <div class="iam-shot-chrome"><i></i>${esc(title)}</div>
        <div class="iam-shot-body">${body}</div>
      </div>`;
    const keyRow = (code, text) => `
      <div class="iam-guide-key"><code>${esc(code)}</code><span>${text}</span></div>`;

    const topics = [
      {
        key: 'general',
        icon: 'tune',
        label: 'General rules',
        title: 'How the matrix works',
        lead: 'Owner bypasses everything. Always test with a user in this group — not as Owner.',
        shot: shot('ITACM · add buttons', `
          <div class="iam-shot-row">
            <strong>Hardware Inventory</strong>
            <span class="muted">list visible with read</span>
            <div class="iam-shot-btns">
              <em class="off">+ New Asset</em>
              <span class="iam-shot-callout warn">needs create</span>
            </div>
          </div>
          <div class="iam-shot-row">
            <strong>Same page with create</strong>
            <span class="muted">manage alone is not enough</span>
            <div class="iam-shot-btns"><em>+ New Asset</em>
              <span class="iam-shot-callout ok">create ON</span></div>
          </div>`),
        keys: [
          keyRow('create', 'Shows “Add New / New Asset” buttons. <strong>manage does not</strong> unlock create.'),
          keyRow('manage', 'Also turns on read, update, delete and assign/unassign — never export, import, view_confidential, or employee view_*.'),
          keyRow('view_confidential', 'Shows money amounts on contracts, licenses, lines and repairs.'),
        ],
      },
      {
        key: 'document',
        icon: 'description',
        label: 'document',
        title: 'General documents (PDF / scans)',
        lead: 'Providers, contracts, licenses, and repair paperwork — not employee zimmet scans.',
        shot: shot('Provider · Documents', `
          <div class="iam-shot-row">
            <div class="iam-shot-lock">
              <span class="ms" style="color:#777">picture_as_pdf</span>
              <span class="iam-shot-blur">contract-invoice.pdf</span>
            </div>
            <span class="iam-shot-badge"><span class="ms ms-sm">lock</span> File on file — viewing locked</span>
            <div class="iam-shot-btns"><em class="lock">visibility</em><em class="lock">download</em>
              <span class="iam-shot-callout warn">read only</span></div>
          </div>
          <div class="iam-shot-row">
            <div class="iam-shot-lock">
              <span class="ms" style="color:#777">picture_as_pdf</span>
              <strong style="color:var(--primary,#3525cd)">contract-invoice.pdf</strong>
            </div>
            <span class="muted">39 KB · openable</span>
            <div class="iam-shot-btns"><em>visibility</em><em>download</em>
              <span class="iam-shot-callout ok">+ download</span></div>
          </div>`),
        keys: [
          keyRow('document:read', 'File is listed (blurred name, size, date). No open/download buttons.'),
          keyRow('document:download', 'View popup + download. Read alone does <strong>not</strong> open the file.'),
          keyRow('document:upload', 'Upload button on provider / contract / license / repair docs.'),
          keyRow('document:delete', 'Delete / remove file button.'),
        ],
      },
      {
        key: 'handover_document',
        icon: 'assignment',
        label: 'handover_document',
        title: 'Zimmet / handover documents',
        lead: 'Employee card Documents tab — generated zimmet PDFs and signed scans. Independent from document:*.',
        shot: shot('Employee · Documents', `
          <div class="iam-shot-row">
            <strong>Documents tab</strong>
            <span class="muted">needs employee:view_handover</span>
            <span class="iam-shot-callout ok">view_handover</span>
          </div>
          <div class="iam-shot-row">
            <div class="iam-shot-btns"><em>Upload scan</em></div>
            <span class="iam-shot-callout ok">handover_document:upload</span>
          </div>`),
        keys: [
          keyRow('handover_document:read', 'List zimmet PDFs / scans on the employee card.'),
          keyRow('handover_document:download', 'View / download zimmet files.'),
          keyRow('handover_document:upload', 'Upload signed scan. Also needs employee:view_handover.'),
          keyRow('handover_document:delete', 'Delete a zimmet archive file.'),
        ],
      },
      {
        key: 'report',
        icon: 'summarize',
        label: 'report',
        title: 'Reports & Analytics',
        lead: 'report:read opens the page. Each preset also needs that module’s read.',
        shot: shot('Reports', `
          <div class="iam-shot-row">
            <strong>Reports &amp; Analytics</strong>
            <span class="muted">page opens</span>
            <span class="iam-shot-callout ok">report:read</span>
          </div>
          <div class="iam-shot-row">
            <strong>Maintenance &amp; Cost</strong>
            <span class="muted">preset card hidden without module read</span>
            <span class="iam-shot-callout warn">needs maintenance:read</span>
          </div>
          <div class="iam-shot-row">
            <strong>Export CSV / Print</strong>
            <div class="iam-shot-btns"><em class="off">Export CSV</em></div>
            <span class="iam-shot-callout warn">needs export</span>
          </div>`),
        keys: [
          keyRow('report:read', 'Opens Reports & Analytics (KPIs, presets you are allowed to see).'),
          keyRow('report:export', 'CSV export and letterhead print buttons.'),
          keyRow('asset / maintenance / … :read', 'Each preset needs the matching module read (e.g. repair reports → maintenance:read).'),
        ],
      },
      {
        key: 'integration',
        icon: 'hub',
        label: 'integration',
        title: 'Integrations (SMTP, API, webhooks)',
        lead: 'Read can look at settings. Secrets stay blurred until manage.',
        shot: shot('Integrations · SMTP', `
          <div class="iam-shot-row">
            <strong>Password</strong>
            <span class="iam-shot-blur">••••••••••••</span>
            <span class="iam-shot-callout warn">read → locked</span>
          </div>
          <div class="iam-shot-row">
            <strong>Save / Create key</strong>
            <div class="iam-shot-btns"><em class="off">Save SMTP</em><em class="off">Create key</em></div>
            <span class="iam-shot-callout warn">needs manage</span>
          </div>`),
        keys: [
          keyRow('integration:read', 'View Integrations. Passwords, secrets and key prefixes are blurred; fields disabled.'),
          keyRow('integration:update', 'Edit custom-field values on asset / employee / contract forms (not SMTP config).'),
          keyRow('integration:manage', 'Change SMTP, webhooks, API keys, field definitions, sync API.'),
        ],
      },
      {
        key: 'consumable',
        icon: 'inventory_2',
        label: 'consumable',
        title: 'Consumables (toner, cables)',
        lead: 'Sarf malzeme stok ekranı — etiketlenmeyen kalemler.',
        shot: shot('Consumables', `
          <div class="iam-shot-row">
            <strong>Toner 83A</strong>
            <span class="muted">4 left · Min 5</span>
            <div class="iam-shot-btns"><em class="off">−1</em><em class="off">+1</em>
              <span class="iam-shot-callout warn">needs update</span></div>
          </div>
          <div class="iam-shot-row">
            <strong>+ New Item</strong>
            <span class="muted">create separate from manage</span>
            <span class="iam-shot-callout warn">needs create</span>
          </div>`),
        keys: [
          keyRow('consumable:read', 'Open Consumables list & related report presets.'),
          keyRow('consumable:create', 'New Item button.'),
          keyRow('consumable:update', '+1 / −1 / Adjust stock.'),
          keyRow('consumable:manage', 'read + update + delete. Create stays a separate toggle.'),
        ],
      },
      {
        key: 'maintenance',
        icon: 'build',
        label: 'maintenance',
        title: 'Maintenance & Repair',
        lead: 'Repair logs, send-to-repair, costs, and maintenance reports.',
        shot: shot('Maintenance & Repair', `
          <div class="iam-shot-row">
            <strong>HW-0981 · In Repair</strong>
            <span class="muted">list / Notes</span>
            <span class="iam-shot-callout ok">read</span>
          </div>
          <div class="iam-shot-row">
            <strong>Cost column</strong>
            <span class="muted">₺3.200 hidden as —</span>
            <span class="iam-shot-callout warn">view_confidential</span>
          </div>
          <div class="iam-shot-row">
            <strong>Send to repair</strong>
            <div class="iam-shot-btns"><em class="off">Repair</em></div>
            <span class="iam-shot-callout warn">needs create</span>
          </div>`),
        keys: [
          keyRow('maintenance:read', 'Repair log list + maintenance report presets.'),
          keyRow('maintenance:create', 'Send asset to repair (Hardware / Network row action).'),
          keyRow('maintenance:update', 'Close repair, add progress notes.'),
          keyRow('view_confidential', 'Show repair cost amounts.'),
        ],
      },
      {
        key: 'provider',
        icon: 'apartment',
        label: 'provider / contract',
        title: 'Providers & Contracts',
        lead: 'Same menu, separate permissions. You can open Providers without Contracts.',
        shot: shot('Providers & Contracts', `
          <div class="iam-shot-row">
            <strong>Providers tab</strong>
            <span class="muted">vendors · contacts · support</span>
            <span class="iam-shot-callout ok">provider:read</span>
          </div>
          <div class="iam-shot-row">
            <strong>Contracts tab</strong>
            <div class="iam-shot-btns"><em class="off">Contracts</em><em class="off">Add contract</em></div>
            <span class="iam-shot-callout warn">needs contract:read</span>
          </div>`),
        keys: [
          keyRow('provider:read', 'Open the page and list providers. Contracts tab stays hidden without contract:read.'),
          keyRow('provider:create|update|delete', 'Add / edit / remove vendor companies.'),
          keyRow('contract:read', 'Show Contracts tab, KPIs, and contract buttons on provider cards.'),
          keyRow('contract:create|update|delete', 'Manage commercial agreements. view_confidential = amounts.'),
        ],
      },
      {
        key: 'catalog',
        icon: 'category',
        label: 'catalog',
        title: 'Product Catalog',
        lead: 'Shared lists that feed every form: brands, models, locations, departments, specs.',
        shot: shot('Product Catalog', `
          <div class="iam-shot-row">
            <strong>Brands &amp; Models</strong>
            <span class="muted">Laptop · Dell · L5540</span>
            <span class="iam-shot-callout ok">read</span>
          </div>
          <div class="iam-shot-row">
            <strong>Locations / Specs / Lifecycle</strong>
            <div class="iam-shot-btns"><em class="off">Add</em><em class="off">Save</em></div>
            <span class="iam-shot-callout warn">create / update</span>
          </div>`),
        keys: [
          keyRow('catalog:read', 'Open Product Catalog page and load dropdown lists.'),
          keyRow('catalog:create', 'Add model, location, department, CPU/RAM option, import from assets.'),
          keyRow('catalog:update', 'Save lifecycle months, set default location.'),
          keyRow('catalog:delete', 'Remove catalog entries / locations / departments.'),
        ],
      },
      {
        key: 'employee',
        icon: 'badge',
        label: 'employee / handover',
        title: 'Employee card & zimmet',
        lead: 'Tabs and actions on the employee detail modal, plus handover create.',
        shot: shot('Employee · Ayşe Yılmaz', `
          <div class="iam-shot-row">
            <strong>Tabs</strong>
            <div class="iam-shot-btns"><em>Overview</em><em class="off">History</em><em class="off">Documents</em>
              <span class="iam-shot-callout warn">view_*</span></div>
          </div>
          <div class="iam-shot-row">
            <strong>Handover / Assign</strong>
            <div class="iam-shot-btns"><em class="off">Zimmet</em><em class="off">Assign license</em>
              <span class="iam-shot-callout warn">create / assign</span></div>
          </div>`),
        keys: [
          keyRow('handover:create', 'Make zimmet / handover form.'),
          keyRow('employee:view_handover', 'Handover receipts + Documents tab (files still need handover_document:*).'),
          keyRow('employee:view_inventory|view_history', 'Extra tabs on the employee card.'),
          keyRow('license:assign · line:assign · asset:unassign', 'Assign software / lines / return device from the card.'),
        ],
      },
      {
        key: 'asset',
        icon: 'devices',
        label: 'asset',
        title: 'Hardware Inventory',
        lead: 'Main device register. Network & Server shares the same asset permissions.',
        shot: shot('Hardware Inventory', `
          <div class="iam-shot-row">
            <strong>HW-1042 · MacBook</strong>
            <span class="muted">list / detail</span>
            <span class="iam-shot-callout ok">read</span>
          </div>
          <div class="iam-shot-row">
            <strong>+ New Asset / Import</strong>
            <div class="iam-shot-btns"><em class="off">New Asset</em><em class="off">Import</em>
              <span class="iam-shot-callout warn">create / import</span></div>
          </div>`),
        keys: [
          keyRow('asset:read', 'See inventory list and asset detail.'),
          keyRow('asset:create', 'New Asset button.'),
          keyRow('asset:assign|unassign', 'Assign / return device actions.'),
          keyRow('asset:export|import', 'CSV export and inventory import (manage does not include these).'),
        ],
      },
      {
        key: 'ticket',
        icon: 'confirmation_number',
        label: 'ticket',
        title: 'Service desk (tickets)',
        lead: 'Incidents and service requests. report and configure are separate from the day-to-day work so a regular IT user can’t open the report or change templates/SLA.',
        shot: shot('Service Desk · toolbar', `
          <div class="iam-shot-row">
            <strong>read + update + assign</strong>
            <span class="muted">works tickets</span>
            <div class="iam-shot-btns"><em class="off">Report</em><em class="off">Templates</em>
              <span class="iam-shot-callout warn">hidden</span></div>
          </div>
          <div class="iam-shot-row">
            <strong>+ report / configure</strong>
            <span class="muted">independent permissions</span>
            <div class="iam-shot-btns"><em>Report</em><em>Templates</em>
              <span class="iam-shot-callout ok">shown</span></div>
          </div>`),
        keys: [
          keyRow('ticket:read', 'See and work tickets (list, detail, worklog).'),
          keyRow('ticket:create', 'New ticket button.'),
          keyRow('ticket:assign', 'Pick up / reassign tickets.'),
          keyRow('ticket:report', 'Open the service-desk Report (SLA, CSAT, per-agent).'),
          keyRow('ticket:workload', 'View the team workload panel.'),
          keyRow('ticket:configure', 'Request templates, SLA targets and the approval-workflow settings.'),
          keyRow('ticket:manage', 'Queues, others’ tickets — and also read+update+assign.'),
        ],
      },
      {
        key: 'problem',
        icon: 'troubleshoot',
        label: 'problem',
        title: 'Problem management',
        lead: 'Root-cause records that group recurring incidents (known errors).',
        shot: shot('Problems', `
          <div class="iam-shot-row">
            <strong>read</strong><span class="muted">list &amp; detail</span>
            <div class="iam-shot-btns"><em class="off">New problem</em>
              <span class="iam-shot-callout warn">needs create</span></div>
          </div>`),
        keys: [
          keyRow('problem:read', 'See problems and their linked incidents.'),
          keyRow('problem:create', 'New problem button.'),
          keyRow('problem:update', 'Edit root cause, workaround, status; link/unlink incidents.'),
          keyRow('problem:manage', 'read + update.'),
        ],
      },
      {
        key: 'change',
        icon: 'published_with_changes',
        label: 'change',
        title: 'Change enablement',
        lead: 'Planned changes with an approval (CAB) decision distinct from editing.',
        shot: shot('Changes', `
          <div class="iam-shot-row">
            <strong>update</strong><span class="muted">edit the change</span>
            <div class="iam-shot-btns"><em class="off">Approve</em>
              <span class="iam-shot-callout warn">needs approve</span></div>
          </div>`),
        keys: [
          keyRow('change:read', 'See changes and their plans.'),
          keyRow('change:create', 'New change button.'),
          keyRow('change:update', 'Edit type, risk, schedule, plans.'),
          keyRow('change:approve', 'CAB decision — approve / reject (separate from update).'),
          keyRow('change:manage', 'read + update + approve.'),
        ],
      },
    ];

    const initial = topics.find((t) => t.key === startKey) ? startKey : 'general';
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay iam-guide-overlay';
    overlay.innerHTML = `
      <div class="modal modal-xl iam-guide-panel" role="dialog" aria-modal="true" aria-label="Permission guide">
        <div class="modal-head">
          <h3><span class="ms" style="vertical-align:-3px">help</span> What do these toggles control?</h3>
          <button type="button" class="modal-close" data-iam-guide-close aria-label="Close">×</button>
        </div>
        <div class="modal-body iam-guide-body">
          <nav class="iam-guide-nav" id="iam-guide-nav">
            ${topics.map((t) => `
              <button type="button" data-iam-topic="${esc(t.key)}" class="${t.key === initial ? 'is-on' : ''}">
                <span class="ms">${esc(t.icon)}</span>${esc(t.label)}
              </button>`).join('')}
          </nav>
          <div class="iam-guide-content" id="iam-guide-content"></div>
        </div>
        <div class="modal-foot">
          <span class="cell-sub" style="margin-right:auto">Tip: click the <strong>?</strong> on a matrix row to jump here.</span>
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
        <h3>${esc(topic.title)}</h3>
        <p class="iam-guide-lead">${esc(topic.lead)}</p>
        ${topic.shot}
        <div class="iam-guide-keys">${topic.keys.join('')}</div>`;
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
    const labels={calendar:t('nav.calendar'),executive:t('nav.executive'),security:t('nav.security'),storage:t('nav.storage'),automation:t('recovery.automation'),procurement:t('po.title'),report_schedule:t('v18.schedules'),hr_request:t('v120.hr.requests')};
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
              title="${esc(constrained ? `${entry.constraint_type}=${JSON.stringify(entry.constraint_value)}` : act)}">
              <input type="checkbox" data-iam-toggle data-resource="${esc(res)}" data-action="${esc(act)}"
                data-entry-id="${entry ? esc(entry.id) : ''}" ${on ? 'checked' : ''} ${editable ? '' : 'disabled'}>
              <span>${esc(act)}</span>
            </label>`;
        }).join('');
        const resLabelRaw = labels[res] || (typeof t === 'function') ? t(`iam.resource.${res}`) : '';
        const resLabel = (resLabelRaw && resLabelRaw !== `iam.resource.${res}`) ? resLabelRaw : res;
        return `<tr>
          <td class="iam-resource-cell">
            <strong title="${esc(res)}">${esc(resLabel)}</strong>
            ${notes[res]?`<small class="cell-sub" style="display:block;max-width:26ch;min-width:15ch;white-space:normal">${esc(notes[res])}</small>`:`<button type="button" class="iam-row-help" data-iam-resource-help="${esc(res)}"
              title="What does ${esc(res)} control?" aria-label="Help for ${esc(res)}">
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
                ? `<div class="cell-sub" style="margin-top:6px;color:var(--amber-700,#b45309)">${esc(t('iam.builtinWarn'))}<br><strong>${esc(t('iam.important'))}</strong> ${esc(t('iam.ownerVerify'))}</div>`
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

          <h4 class="iam-section-label">Add entry with constraint (optional)</h4>
          <div class="iam-add-row">
            <div>
              <label class="cell-sub iam-field-label">Resource</label>
              <select id="iam-add-resource">${IAM_RESOURCES.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select>
            </div>
            <div>
              <label class="cell-sub iam-field-label">Action</label>
              <select id="iam-add-action">${(ACTIONS_BY_RESOURCE[IAM_RESOURCES[0]] || []).map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}</select>
            </div>
            <div>
              <label class="cell-sub iam-field-label">Constraint</label>
              <select id="iam-add-constraint">${IAM_CONSTRAINTS.map((c) => `<option value="${esc(c)}">${esc(c || '— none —')}</option>`).join('')}</select>
            </div>
            <div style="flex:1;min-width:160px">
              <label class="cell-sub iam-field-label">Value (JSON / text)</label>
              <input type="text" id="iam-add-constraint-value" placeholder='e.g. ["IT","Finance"] or 50000'>
            </div>
            <button type="button" class="btn btn-primary" id="iam-add-entry-btn" ${editable ? '' : 'disabled'}>
              <span class="ms">add</span> Add
            </button>
          </div>
          <div id="iam-add-error" class="cell-sub" style="color:var(--danger);margin-top:6px;display:none"></div>

          ${constrainedEntries.length ? `
          <h4 class="iam-section-label" style="margin-top:18px">Constrained entries</h4>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>Resource</th><th>Action</th><th>Constraint</th><th></th></tr></thead>
            <tbody>
              ${constrainedEntries.map((e) => `
                <tr>
                  <td><strong>${esc(e.resource)}</strong></td>
                  <td><span class="pill pill-indigo" style="font-size:11px">${esc(e.action)}</span></td>
                  <td class="mono" style="font-size:12px">${esc(e.constraint_type)}=${esc(JSON.stringify(e.constraint_value))}</td>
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
          title: `Edit description — ${detail.name}`,
          fields: [
            ...(detail.is_system
              ? []
              : [{ name: 'name', label: 'Name *', value: detail.name, required: true }]),
            {
              name: 'description', label: 'Description', type: 'textarea',
              value: detail.description || '', full: true,
            },
          ],
          submitLabel: 'Save',
          async onSubmit(d) {
            const body = detail.is_system
              ? { description: d.description }
              : { name: d.name, description: d.description };
            await api(`/auth/permission-groups/${groupId}`, { method: 'PUT', body });
            toast('Group updated', 'success');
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
              toast(`Enabled ${resource}:${action}`, 'success');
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
              toast(`Disabled ${resource}:${action}`, 'success');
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
        sel.innerHTML = acts.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
      };
      document.getElementById('iam-add-resource')?.addEventListener('change', syncAddActions);

      document.getElementById('iam-add-entry-btn')?.addEventListener('click', async () => {
        if (!editable) return;
        const resource = document.getElementById('iam-add-resource')?.value;
        const action = document.getElementById('iam-add-action')?.value;
        const constraintType = document.getElementById('iam-add-constraint')?.value || null;
        const rawVal = String(document.getElementById('iam-add-constraint-value')?.value || '').trim();
        let constraintValue;
        if (constraintType) {
          if (!rawVal) {
            showErr('iam-add-error', 'Constraint value is required when a constraint type is selected');
            return;
          }
          try {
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
          toast(`Added ${resource}:${action}`, 'success');
          await reloadModal();
        } catch (err) {
          showErr('iam-add-error', err.message);
        }
      });

      document.querySelectorAll('.iam-del-entry').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await api(`/auth/permission-groups/${groupId}/entries/${b.dataset.entryId}`, { method: 'DELETE' });
            toast('Entry removed', 'success');
            await reloadModal();
          } catch (err) { toast(err.message, 'error'); }
        });
      });

      document.querySelectorAll('.iam-edit-constraint').forEach((b) => {
        b.addEventListener('click', () => {
          formModal({
            title: 'Edit constraint',
            fields: [
              {
                name: 'constraintType', label: 'Constraint type', type: 'select',
                value: b.dataset.ctype || '',
                options: IAM_CONSTRAINTS.map((c) => ({ value: c, label: c || '— none —' })),
              },
              {
                name: 'constraintValue', label: 'Value (JSON / text)',
                value: b.dataset.cval === '""' ? '' : (b.dataset.cval || ''),
                full: true,
                placeholder: '["IT"] or 50000 or true',
              },
            ],
            submitLabel: 'Save',
            async onSubmit(d) {
              let constraintValue = null;
              const raw = String(d.constraintValue || '').trim();
              if (d.constraintType) {
                if (!raw) throw new Error('Constraint value required');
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
              toast('Constraint updated', 'success');
              await reloadModal();
            },
          });
        });
      });
    };

    renderEntriesModal();
  };

  $('#iam-new-group', el)?.addEventListener('click', () => formModal({
    title: 'New permission group',
    fields: [
      { name: 'name', label: 'Name *', required: true },
      { name: 'description', label: 'Description', type: 'textarea', full: true },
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
        title: `Edit "${b.dataset.gname}"`,
        fields: [
          { name: 'name', label: 'Name *', value: b.dataset.gname, required: true },
          { name: 'description', label: 'Description', type: 'textarea', value: b.dataset.gdesc || '', full: true },
        ],
        submitLabel: 'Save',
        async onSubmit(d) {
          await api(`/auth/permission-groups/${b.dataset.iamEdit}`, { method: 'PUT', body: d });
          toast('Group updated', 'success');
          Views.users(el);
        },
      });
    });
  });

  el.querySelectorAll('[data-iam-del]').forEach((b) => {
    b.addEventListener('click', () => {
      confirmModal(`Delete permission group "${b.dataset.gname}"?`, async () => {
        try {
          await api(`/auth/permission-groups/${b.dataset.iamDel}`, { method: 'DELETE' });
          toast('Group deleted', 'success');
          Views.users(el);
        } catch (err) { toast(err.message, 'error'); }
      });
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
      toast(`${role} user created — sign-in details emailed to ${r.email}`, 'success');
      return;
    }
    if (r.tempPassword) {
      const why = r.emailError
        || (r.emailStatus === 'failed' ? 'Email could not be sent.' : 'SMTP is not configured.');
      // Reuse the same one-time credentials modal the employee grant-access flow uses.
      if (typeof showPortalCredentials === 'function') {
        const tr = (typeof window.i18nLang === 'function' && window.i18nLang() === 'tr');
        showPortalCredentials({
          why,
          email: r.email,
          password: r.tempPassword,
          title: tr ? `BT kullanıcısı oluşturuldu (${role})` : `IT user created (${role})`,
        });
      } else {
        openModal({
          title: 'IT user created',
          body: `<p>${esc(why)}</p><p><strong>${esc(r.email)}</strong></p>`
            + `<p>Temporary password: <code>${esc(r.tempPassword)}</code></p>`
            + '<p class="cell-sub">They must change it at first sign-in.</p>',
        });
      }
      toast(`${role} user created — password not emailed`, 'warning');
      return;
    }
    toast(`${role} user created`, 'success');
  }

  $('#user-new', el)?.addEventListener('click', () => {
    // Credentials are shown from onClose, not from onSubmit: formModal closes
    // itself the moment onSubmit resolves, which would race with — and tear
    // down — a dialog opened from inside the submit handler.
    let pendingCreds = null;

    formModal({
      title: 'New IT User',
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
        { name: 'role', label: t('usr.nu.role') + ' *', type: 'select', value: 'Helpdesk', options: roleOptions },
        {
          name: 'permissionGroupId',
          label: t('usr.nu.group'),
          type: 'select',
          value: groupList.find((g) => g.name === 'Helpdesk')?.id || '',
          options: [
            { value: '', label: '— ' + t('usr.noGroupOpt') + ' —' },
            ...groupList.map((g) => ({ value: g.id, label: g.name + (g.is_system ? ' (system)' : '') })),
          ],
        },
      ],
      submitLabel: t('usr.nu.create'),
      async onSubmit(d) {
        const body = d.employeeId
          ? { employeeId: d.employeeId, role: d.role }
          : { username: (d.username || '').trim(), email: (d.email || '').trim(), role: d.role };
        if (!d.employeeId && (!body.username || !body.email)) {
          throw new Error('Pick an employee, or fill in both display name and email');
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
      confirmModal(
        'Ownership transfer needs your two-factor authentication. Set up MFA on your Owner account first, then try again.',
        () => {},
      );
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
          label: `${c.username || c.email} (${c.email}) — ${c.role}${c.mfaEnabled ? '' : ' — ' + t('usr.ot.mfaReq')}`,
        })),
      });
      fields.push({ name: 'code', label: t('usr.ot.mfa') + ' *', required: true });
    } else {
      const note = pre.smtpConfigured
        ? 'The new account becomes Owner and an invite with a temporary password is emailed to it. You drop to Admin and must sign in again.'
        : 'The new account becomes Owner with the temporary password you set — share it with them. You drop to Admin and must sign in again.';
      fields.push({ type: 'html', full: true, html: `<p class="onb-hint" style="margin:0">${esc(note)}</p>` });
      fields.push({ name: 'username', label: 'New owner display name *', required: true });
      fields.push({ name: 'email', label: 'New owner email *', type: 'email', required: true });
      if (!pre.smtpConfigured) {
        fields.push({ name: 'password', label: 'Temporary password * (min 8)', type: 'password', required: true });
      }
      fields.push({ name: 'code', label: t('usr.ot.mfa') + ' *', required: true });
    }
    formModal({
      title: t('usr.ot.title'),
      fields,
      submitLabel: t('usr.ot.title'),
      async onSubmit(d) {
        const res = await api('/auth/owner/transfer', { method: 'POST', body: d });
        let msg = `Ownership transferred to ${res.newOwner.email}. You are now Admin — sign in again.`;
        if (res.mode === 'create' && res.smtpUsed && res.emailStatus === 'failed') {
          msg = `Owner created (${res.newOwner.email}) but the invite email failed. Temporary password: ${res.tempPassword} — share it securely, then sign in again.`;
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

  // Giving up your own role, or taking Owner from somebody, cannot be undone by
  // the person it happened to: ask first, and put the old role back on a no.
  const roleBefore = new Map([...el.querySelectorAll('select[data-role]')].map((s) => [s, s.value]));
  el.querySelectorAll('select[data-role]').forEach((s) => s.addEventListener('change', async () => {
    const from = roleBefore.get(s);
    const mine = s.dataset.role === (Auth.profile && Auth.profile.uid);
    if (mine || from === 'Owner') {
      const ask = t(mine ? 'usr.ownRoleConfirm' : 'usr.ownerRoleConfirm')
        .replace('{name}', () => s.closest('tr').querySelector('.ops-user-name').firstChild.textContent.trim())
        .replace('{from}', from).replace('{to}', s.value);
      const sure = await new Promise((resolve) => {
        confirmModal(ask, () => resolve(true), { onCancel: () => resolve(false) });
      });
      if (!sure) { s.value = from; return; }
    }
    try {
      await api(`/auth/users/${s.dataset.role}/role`, { method: 'PUT', body: { role: s.value } });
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
    if (next === 'Disabled') {
      const name = b.closest('tr').querySelector('.ops-user-name').firstChild.textContent.trim();
      const sure = await new Promise((resolve) => {
        confirmModal(t('usr.disableConfirm').replace('{name}', () => name), () => resolve(true), { onCancel: () => resolve(false) });
      });
      if (!sure) return;
    }
    try {
      await api(`/auth/users/${b.dataset.toggleStatus}/status`, { method: 'PUT', body: { status: next } });
      toast(t(next === 'Disabled' ? 'usr.disabledToast' : 'usr.enabledToast'), 'success');
      Views.users(el);
    } catch (err) { toast(err.message, 'error'); }
  }));
  el.querySelectorAll('button[data-del-user]').forEach((b) => b.addEventListener('click', () => {
    confirmModal(t('usr.deleteConfirm').replace('{name}', () => b.dataset.uname), async () => {
      try {
        await api(`/auth/users/${b.dataset.delUser}`, { method: 'DELETE' });
        toast(t('usr.deletedToast'), 'success');
        Views.users(el);
      } catch (err) { toast(err.message, 'error'); }
    });
  }));
  el.querySelectorAll('button[data-unlink-sso]').forEach((b) => b.addEventListener('click', () => {
    const msg = (t('usr.ssoUnlinkConfirm') || 'Unlink SSO for "{name}"? They will sign in with a password until they link again.').replace('{name}', b.dataset.uname || '');
    confirmModal(msg, async () => {
      try {
        await api(`/auth/users/${b.dataset.unlinkSso}/sso`, { method: 'DELETE' });
        toast(t('usr.ssoUnlinked') || 'SSO link removed', 'success');
        Views.users(el);
      } catch (err) { toast(err.message, 'error'); }
    });
  }));

};

/* ============================ PRODUCT CATALOG ============================ */
