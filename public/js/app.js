/*
 * App bootstrap: onboarding, branding, hash router, topbar, session lifecycle.
 * XSS policy: innerHTML templates below contain only trusted static markup
 * plus esc()-encoded values (see ui.js).
 */
'use strict';

const ROUTES = {
  '#/dashboard': { title: 'Dashboard', view: 'dashboard', icon: 'dashboard' },
  '#/zimmetlerim': { title: 'My Assets', view: 'myZimmet', icon: 'inventory_2' },
  '#/my-tickets': { title: 'My Tickets', view: 'myTickets', icon: 'support_agent', module: 'ticketing', portalOnly: true },
  '#/my-kb': { title: 'Help Center', view: 'myKb', icon: 'menu_book', module: 'ticketing', portalOnly: true },
  // Portal users have no topbar bell, so their notifications live on a page.
  '#/notifications': { title: 'Notifications', view: 'notifications', icon: 'notifications' },
  // HR-only screen. IT never opens this page — they review and approve tickets
  // from the Dashboard HR card, so the filing surface and the approving surface
  // stay separate.
  '#/hr': { title: 'HR Requests', view: 'hr', icon: 'group_add', hrOnly: true },
  '#/assets': { title: 'Hardware', view: 'assets', icon: 'devices' },
  '#/network': { title: 'Network & Server', view: 'network', icon: 'dns' },
  '#/catalog': { title: 'Product Catalog', view: 'catalog', icon: 'category' },
  '#/licenses': { title: 'Software & Licenses', view: 'licenses', icon: 'workspace_premium' },
  '#/lines': { title: 'Mobile Lines', view: 'lines', icon: 'sim_card' },
  '#/providers': { title: 'Providers & Contracts', view: 'providers', icon: 'apartment' },
  '#/consumables': { title: 'Consumables', view: 'consumables', icon: 'inventory_2' },
  '#/employees': { title: 'Employees', view: 'employees', icon: 'badge' },
  // `iam` is ALL-of: the import API gates on handover_document:upload AND
  // employee:view_handover, so listing only one here would show the menu item to
  // a group the server then 403s.
  '#/zimmet-import': {
    title: 'Zimmet Import', view: 'zimmetImport', icon: 'upload_file',
    iam: [['handover_document', 'upload'], ['employee', 'view_handover']],
  },
  '#/org': { title: 'Organization', view: 'org', icon: 'account_tree' },
  '#/handover': { title: 'Handover Ops', view: 'handover', icon: 'assignment_turned_in' },
  '#/maintenance': { title: 'Maintenance & Repair', view: 'maintenance', icon: 'build' },
  '#/tickets': {
    title: 'Service Desk', view: 'tickets', icon: 'confirmation_number',
    iam: [['ticket', 'read']], module: 'ticketing',
  },
  '#/problems': {
    title: 'Problems', view: 'problems', icon: 'troubleshoot',
    iam: [['problem', 'read']], module: 'ticketing',
  },
  '#/changes': {
    title: 'Changes', view: 'changes', icon: 'published_with_changes',
    iam: [['change', 'read']], module: 'ticketing',
  },
  '#/kb': {
    title: 'Knowledge Base', view: 'kb', icon: 'menu_book',
    iam: [['ticket', 'read']], module: 'ticketing',
  },
  // Approver inbox. Part of the service-desk (ticketing) module, so it hides when
  // that module is off. Not gated on a specific permission — anyone may be routed
  // a request to approve. Portal users approve from My Tickets instead.
  '#/approvals': { title: 'Approvals', view: 'approvals', icon: 'approval', module: 'ticketing' },
  '#/stockcount': { title: 'Stock Count', view: 'stockcount', icon: 'fact_check' },
  '#/reports': { title: 'Reports', view: 'reports', icon: 'summarize' },
  '#/audit': { title: 'Audit Log', view: 'audit', icon: 'history', perm: 'canViewAudit' },
  '#/integrations': { title: 'Integrations', view: 'integrations', icon: 'hub', perm: 'canAccessIntegrations' },
  '#/users': { title: 'IT Users', view: 'users', icon: 'vpn_key', perm: 'canManageUsers' },
};

// Portal = self-service employee login. It may only reach the "Zimmetlerim"
// page; every other route is hidden from the nav and blocked in navigate().
function isPortalUser() {
  return !!(Auth.profile && Auth.profile.role === 'Portal');
}
function isHrUser() {
  return !!(Auth.profile && Auth.profile.role === 'HR');
}
// An HR account is UI-confined to the HR screens only while it has no permission
// group. Once an admin places it in a group (to broaden it, e.g. + Employees),
// the group's permissions drive the nav like any other role — the backend
// enforces each route, and the HR screens stay available via the HR baseline.
function isHrConfined() {
  return isHrUser() && !(Auth.profile && Auth.profile.permissionGroupId);
}
const PORTAL_HASH = '#/zimmetlerim';
const HR_HOME_HASH = '#/hr';
const HR_ALLOWED_HASHES = new Set(['#/hr', '#/zimmetlerim']);

/**
 * The self-service surfaces: your own tickets, the help centre, your
 * notifications. Nothing here reads anyone else's data — every one of them
 * talks to /api/me/*, which the server already opens to Portal AND HR.
 *
 * A confined HR account needs these as much as a Portal one does: raising a
 * ticket about your own laptop is not an IT surface, and without this an HR
 * user had no way to open a ticket at all. One function so the sidebar filter
 * and the route guard below cannot drift apart.
 */
/**
 * Where a mail link aimed at a staff route should land for a self-service login.
 *
 * One link works for everyone: mail points at the staff route, and a Portal or
 * confined HR account is carried to the same thing on its own page rather than
 * dropped on its home screen with the link lost.
 *
 * An approval link names the request as well as the ticket, and for these
 * logins the request wins: the approver is not the requester, so the ticket
 * itself would refuse them — the approval, with the context it exposes, is
 * what they came to decide.
 */
function selfServiceTarget(rawHash, params) {
  if (!moduleOn('ticketing')) return null;
  if (params && params.approval && (rawHash === '#/tickets' || rawHash === '#/approvals')) {
    return `#/my-tickets?approval=${encodeURIComponent(params.approval)}`;
  }
  if (rawHash === '#/approvals' && params && params.open) {
    return `#/my-tickets?approval=${encodeURIComponent(params.open)}`;
  }
  if (rawHash === '#/tickets' && params && params.open) {
    return `#/my-tickets?open=${encodeURIComponent(params.open)}`;
  }
  return null;
}

function isSelfServiceHash(hash) {
  if (hash === '#/notifications') return true;
  if (hash === '#/my-tickets' || hash === '#/my-kb') return moduleOn('ticketing');
  return false;
}

/** A route's `iam` list is ALL-of — every [resource, action] pair must pass. */
function hasAllIam(pairs) {
  return (pairs || []).every(([resource, action]) => Auth.canIam(resource, action));
}

/** Is an optional module (e.g. 'ticketing') switched on for this instance? */
function moduleOn(m) {
  return !!(typeof AppConfig === 'object' && AppConfig && AppConfig[m + 'Enabled']);
}

/* ---------------- Sidebar customisation (per browser) ----------------
 * Order + hidden set, stored the same way table columns are. This is a display
 * preference layered ON TOP of the permission filter below — hiding an entry
 * never grants anything, and a route the user cannot reach is filtered out
 * before any of this runs. */
const NAV_PREF_KEY = 'itacm:nav:v1';

function loadNavPref() {
  try {
    const raw = JSON.parse(localStorage.getItem(NAV_PREF_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        order: Array.isArray(raw.o) ? raw.o.filter((h) => ROUTES[h]) : [],
        hidden: new Set((Array.isArray(raw.h) ? raw.h : []).filter((h) => ROUTES[h])),
      };
    }
  } catch { /* private mode / corrupt value → defaults */ }
  return { order: [], hidden: new Set() };
}
let navPref = loadNavPref();

function saveNavPref() {
  try {
    localStorage.setItem(NAV_PREF_KEY, JSON.stringify({ o: navPref.order, h: [...navPref.hidden] }));
  } catch { /* private mode — the preference just does not persist */ }
}

/** Every route this account may open, in declaration order. */
function permittedNavEntries() {
  return Object.entries(ROUTES).filter(([hash, r]) => {
    if (isPortalUser()) return hash === PORTAL_HASH || isSelfServiceHash(hash);
    if (isHrConfined()) return HR_ALLOWED_HASHES.has(hash) || isSelfServiceHash(hash);
    if (hash === '#/notifications') return false; // staff use the bell
    if (r.portalOnly) return false; // self-service-only routes never show for staff
    // Optional module (e.g. Service Desk): hidden unless the Owner enabled it.
    if (r.module && !moduleOn(r.module)) return false;
    if (r.hrOnly) return isHrUser(); // HR screen: any HR account, grouped or not
    if (r.iam && !hasAllIam(r.iam)) return false;
    return !r.perm || Auth.can(r.perm);
  });
}

/** Apply the saved order. Anything unranked keeps its declared position and
 *  lands after the customised entries — so a route added by an update shows up
 *  rather than disappearing. */
function orderedNavEntries(entries) {
  const rank = new Map(navPref.order.map((h, i) => [h, i]));
  const at = ([hash]) => (rank.has(hash) ? rank.get(hash) : Number.MAX_SAFE_INTEGER);
  return entries.slice().sort((a, b) => at(a) - at(b)); // sort is stable
}

/** Nav labels come from i18n. Prefer nav.<view>, then a few historical aliases. */
const NAV_KEY_ALIAS = { assets: 'hardware', licenses: 'software' };
function navLabel(r) {
  const primary = `nav.${r.view}`;
  const v = t(primary);
  if (v !== primary) return v;
  const alias = NAV_KEY_ALIAS[r.view] ? `nav.${NAV_KEY_ALIAS[r.view]}` : null;
  if (alias) {
    const a = t(alias);
    if (a !== alias) return a;
  }
  return r.title;
}

/** Re-apply the active highlight — renderNav() replaces the whole list. */
function markActiveNav(hash = location.hash.split('?')[0] || (isPortalUser() ? PORTAL_HASH : isHrConfined() ? HR_HOME_HASH : '#/dashboard')) {
  $$('#nav a').forEach((a) => {
    const active = a.dataset.route === hash;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

// The filter is local to the already rendered menu. It never changes saved preferences.
function bindModuleFilter(host, links) {
  host.replaceChildren();
  if (links.length < 5) return;
  const label = esc(t('nav.find'));
  host.innerHTML = `<label class="module-filter">
    <span class="ms" aria-hidden="true">search</span>
    <input type="search" autocomplete="off" placeholder="${label}" aria-label="${label}">
  </label><div role="status" class="module-empty" hidden>${esc(t('common.noResults'))}</div>`;
  const field = host.querySelector('input');
  const normalize = (value) => value.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').trim();
  const apply = () => {
    const term = normalize(field.value);
    let matches = 0;
    for (const link of links) {
      link.hidden = !normalize(link.querySelector('.module-label').textContent).includes(term);
      if (!link.hidden) matches++;
    }
    host.querySelector('[role=status]').hidden = matches > 0;
  };
  field.addEventListener('input', apply);
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && field.value) {
      e.preventDefault();
      e.stopPropagation();
      field.value = '';
      apply();
    } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      const first = links.find((a) => !a.hidden);
      if (!first) return;
      if (e.key === 'Enter') { field.value = ''; apply(); first.click(); }
      else first.focus();
    }
  });
  links.forEach((link) => link.addEventListener('click', () => {
    field.value = '';
    apply();
  }));
}

function renderNav() {
  // Portal users get a bare topbar: search/scan/notifications/help/settings are
  // IT tools their role cannot use anyway (CSS hides them via .is-portal).
  document.body.classList.toggle('is-portal', isPortalUser());
  document.body.classList.toggle('is-hr', isHrUser());

  Workspace.theme();
  const permitted = permittedNavEntries();
  const links = orderedNavEntries(permitted)
    .filter(([hash]) => !navPref.hidden.has(hash))
    .map(([hash, r]) =>
      `<a href="${hash}" data-route="${hash}"><span class="ms" aria-hidden="true">${r.icon}</span><span class="module-label">${esc(navLabel(r))}</span></a>`)
    .join('');

  // Only worth offering where there is actually a menu to arrange — a Portal
  // account sees a single entry.
  const canCustomize = permitted.length > 1;
  $('#nav').innerHTML = links + (canCustomize
    ? `<button type="button" class="nav-customize" id="nav-customize">
         <span class="ms">tune</span> ${esc(t('nav.customize'))}</button>`
    : '');

  bindModuleFilter($('#nav-filter'), $$('#nav a[data-route]'));
  const btn = $('#nav-customize');
  if (btn) btn.addEventListener('click', openNavCustomizer);
  markActiveNav();
  if (typeof syncMobileChrome === 'function') syncMobileChrome();
}

/** Modal: show/hide entries and move them up or down. Applies as you click. */
function openNavCustomizer() {
  const entries = orderedNavEntries(permittedNavEntries());
  // Work on a local copy so Cancel is possible; Reset writes through directly.
  let working = entries.map(([hash]) => hash);

  const rowHtml = (hash, i) => {
    const r = ROUTES[hash];
    const shown = !navPref.hidden.has(hash);
    return `<div class="nav-cust-row" draggable="true" data-navrow="${esc(hash)}">
      <span class="ms nav-cust-grip" aria-hidden="true">drag_indicator</span>
      <label class="nav-cust-label">
        <input type="checkbox" data-navcb="${esc(hash)}" ${shown ? 'checked' : ''}>
        <span class="ms">${r.icon}</span>
        <span class="grow">${esc(navLabel(r))}</span>
      </label>
      <button type="button" class="icon-btn" data-navup="${esc(hash)}" ${i === 0 ? 'disabled' : ''}
        title="${esc(t('nav.moveUp'))}" aria-label="${esc(t('nav.moveUp'))}"><span class="ms ms-sm">arrow_upward</span></button>
      <button type="button" class="icon-btn" data-navdown="${esc(hash)}" ${i === working.length - 1 ? 'disabled' : ''}
        title="${esc(t('nav.moveDown'))}" aria-label="${esc(t('nav.moveDown'))}"><span class="ms ms-sm">arrow_downward</span></button>
    </div>`;
  };

  openModal({
    title: t('nav.customizeTitle'),
    icon: 'tune',
    body: `<p class="cell-sub" style="margin:0 0 12px">${esc(t('nav.customizeHint'))}</p>
      <div class="nav-cust-list" data-navlist>${working.map(rowHtml).join('')}</div>`,
    foot: `<button type="button" class="btn btn-outline" data-navreset>
        <span class="ms">restart_alt</span> ${esc(t('nav.reset'))}</button>
      <button type="button" class="btn btn-primary" data-close>${esc(t('common.done') || 'Done')}</button>`,
    onMount(overlay) {
      const list = $('[data-navlist]', overlay);

      const apply = () => {
        navPref.order = working.slice();
        saveNavPref();
        renderNav();
        list.innerHTML = working.map(rowHtml).join('');
      };

      list.addEventListener('click', (e) => {
        const up = e.target.closest('[data-navup]');
        const down = e.target.closest('[data-navdown]');
        const hash = (up && up.dataset.navup) || (down && down.dataset.navdown);
        if (!hash) return;
        const i = working.indexOf(hash);
        const j = up ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= working.length) return;
        [working[i], working[j]] = [working[j], working[i]];
        apply();
      });

      list.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-navcb]');
        if (!cb) return;
        if (cb.checked) navPref.hidden.delete(cb.dataset.navcb);
        else navPref.hidden.add(cb.dataset.navcb);
        saveNavPref();
        renderNav();
      });

      // Drag as well as the buttons — the buttons are what work on a phone.
      const rowAfter = (y) => [...list.querySelectorAll('.nav-cust-row:not(.dragging)')]
        .reduce((closest, row) => {
          const box = row.getBoundingClientRect();
          const offset = y - box.top - box.height / 2;
          return (offset < 0 && offset > closest.offset) ? { offset, el: row } : closest;
        }, { offset: -Infinity, el: null }).el;
      list.addEventListener('dragstart', (e) => {
        const row = e.target.closest('.nav-cust-row');
        if (!row) return;
        row.classList.add('dragging');
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      });
      list.addEventListener('dragover', (e) => {
        e.preventDefault();
        const dragging = list.querySelector('.dragging');
        if (!dragging) return;
        const after = rowAfter(e.clientY);
        if (after == null) list.appendChild(dragging);
        else list.insertBefore(dragging, after);
      });
      list.addEventListener('dragend', () => {
        const dragging = list.querySelector('.dragging');
        if (dragging) dragging.classList.remove('dragging');
        working = [...list.querySelectorAll('.nav-cust-row')].map((r) => r.dataset.navrow);
        apply();
      });

      $('[data-navreset]', overlay).addEventListener('click', () => {
        navPref = { order: [], hidden: new Set() };
        saveNavPref();
        renderNav();
        working = orderedNavEntries(permittedNavEntries()).map(([hash]) => hash);
        list.innerHTML = working.map(rowHtml).join('');
      });
    },
  });
}

/** Full-page error/empty state rendered into #view (nav + topbar stay usable). */
function renderErrorState(view, { icon = 'error_outline', code = '', title = '', message = '', actions = [] }) {
  view.innerHTML = `
    <div class="error-state">
      <div class="error-state-badge"><span class="ms">${esc(icon)}</span></div>
      ${code ? `<div class="error-state-code">${esc(code)}</div>` : ''}
      <h2 class="error-state-title">${esc(title)}</h2>
      ${message ? `<p class="error-state-msg">${esc(message)}</p>` : ''}
      <div class="error-state-actions">
        ${actions.map((a, i) => `<button type="button" class="btn ${a.primary ? 'btn-primary' : 'btn-outline'}" data-err="${i}">${a.icon ? `<span class="ms">${esc(a.icon)}</span> ` : ''}${esc(a.label)}</button>`).join('')}
      </div>
    </div>`;
  actions.forEach((a, i) => {
    const b = view.querySelector(`[data-err="${i}"]`);
    if (b && typeof a.onClick === 'function') b.addEventListener('click', a.onClick);
  });
}

async function navigate() {
  closeNav();
  // Drop any open modal when the route changes — otherwise overlays from Users /
  // asset detail / etc. stay on top of the next page and block clicks.
  if (typeof closeModal === 'function') closeModal(true);
  const gen = bumpNavGen();
  // Support query params in the hash, e.g. #/assets?lifecycle=overdue
  const [rawHash, rawQuery] = location.hash.split('?');
  const homeHash = isPortalUser() ? PORTAL_HASH : (isHrConfined() ? HR_HOME_HASH : '#/dashboard');
  const params = Object.fromEntries(new URLSearchParams(rawQuery || ''));
  const view = $('#view');
  const goHome = { label: t('error.goHome'), icon: 'home', primary: true, onClick: () => { location.hash = homeHash; } };

  // Unknown / mistyped hash → 404 screen (nav stays usable). Empty hash → home.
  if (rawHash && rawHash !== '#/' && rawHash !== '#' && !ROUTES[rawHash]) {
    markActiveNav(null);
    view.dataset.navGen = String(gen);
    renderErrorState(view, {
      icon: 'wrong_location', code: '404',
      title: t('error.notFoundTitle'), message: t('error.notFoundMsg'), actions: [goHome],
    });
    return;
  }

  const hash = ROUTES[rawHash] ? rawHash : homeHash;
  const route = ROUTES[hash];
  // Portal accounts are confined to their own zimmet page (+ their own tickets).
  const portalOk = hash === PORTAL_HASH || isSelfServiceHash(hash);
  if (isPortalUser() && !portalOk) {
    const carried = selfServiceTarget(rawHash, params);
    if (carried) { location.hash = carried; return; }
    location.hash = PORTAL_HASH; return;
  }
  if (isHrConfined() && !(HR_ALLOWED_HASHES.has(hash) || isSelfServiceHash(hash))) {
    const carried = selfServiceTarget(rawHash, params);
    if (carried) { location.hash = carried; return; }
    location.hash = HR_HOME_HASH; return;
  }
  // Mirror permittedNavEntries: a portalOnly route or a disabled optional module
  // must bounce home on direct-URL / stale-bookmark hits (the sidebar hides them).
  if (route.portalOnly && !isPortalUser() && !isHrConfined()) { location.hash = homeHash; return; }
  if (route.module && !moduleOn(route.module)) { location.hash = homeHash; return; }
  // Typing #/hr by hand must not work for IT either — approving happens on the
  // Dashboard, and this page is scoped to the people who file the tickets.
  if (route.hrOnly && !isHrUser()) { location.hash = homeHash; return; }
  // A route the user isn't permitted to open → 403 screen (clearer than a silent bounce).
  if ((route.perm && !Auth.can(route.perm)) || (route.iam && !hasAllIam(route.iam))) {
    markActiveNav(null);
    view.dataset.navGen = String(gen);
    renderErrorState(view, {
      icon: 'lock', code: '403',
      title: t('error.forbiddenTitle'), message: t('error.forbiddenMsg'), actions: [goHome],
    });
    return;
  }

  Workspace.visit(hash);
  markActiveNav(hash);

  view.dataset.navGen = String(gen);
  if (view._viewAbort) view._viewAbort.abort(); // drop stale delegated listeners
  view.innerHTML = `<div class="view-loading"><div class="spinner"></div><span>${esc(t('common.loading'))}</span></div>`;
  try {
    await Views[route.view](view, params);
    if (isStaleView(view)) return;
  } catch (err) {
    if (isStaleView(view)) return;
    renderErrorState(view, {
      icon: 'error_outline',
      title: t('error.crashTitle'),
      message: (err && err.message) ? err.message : t('error.crashMsg'),
      actions: [
        { label: t('error.retry'), icon: 'refresh', primary: true, onClick: () => navigate() },
        { label: t('error.goHome'), icon: 'home', onClick: () => { location.hash = homeHash; } },
      ],
    });
  }
  if (isStaleView(view)) return;
  renderPageTip();
}

function openNav() {
  $('#menu-toggle').setAttribute('aria-expanded', 'true');
  document.body.classList.add('nav-open');
  const backdrop = $('#sidebar-backdrop');
  if (backdrop) backdrop.hidden = false;
  $('#nav a[aria-current], #nav a')?.focus({ preventScroll: true });
}
function closeNav() {
  $('#menu-toggle').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('nav-open');
  const backdrop = $('#sidebar-backdrop');
  if (backdrop) backdrop.hidden = true;
}
function toggleNav() {
  if (document.body.classList.contains('nav-open')) closeNav();
  else openNav();
}

/* ---- branding (company name + logo, used in UI and print forms) ---- */
function applyBranding() {
  const name = AppConfig.companyName || 'AssetControl';
  document.title = `${name} — IT Asset Control`;
  $$('[data-brand-name]').forEach((el) => { el.textContent = name; });
  $$('[data-brand-logo]').forEach((el) => {
    el.innerHTML = AppConfig.companyLogo
      ? `<img src="${esc(AppConfig.companyLogo)}" alt="logo">`
      : '<span class="ms">inventory_2</span>';
  });
}

/* ---- screens ---- */
function ownerNeedsMfaSetup(profile) {
  // When /api/config says ownerMfaRequired=false, skip the blocking enroll modal.
  if (typeof AppConfig !== 'undefined' && AppConfig.ownerMfaRequired === false) return false;
  return !!(profile && profile.role === 'Owner' && !profile.mfaEnabled);
}

function needsForcedPasswordChange(profile) {
  return !!(profile && profile.mustChangePassword);
}

async function showMandatoryPasswordChange() {
  $('#onboarding-screen').classList.add('hidden');
  $('#login-screen').classList.add('hidden');
  $('#app').classList.add('hidden');

  openModal({
    title: t('account.pwdRequiredTitle') || 'Set a new password',
    dismissible: false,
    body: `
      <p class="cell-sub" style="margin:0 0 12px">
        ${esc(t('account.pwdRequiredBody') || 'The temporary password emailed to you must be replaced before you can continue.')}
      </p>
      <div class="form-grid" style="grid-template-columns:1fr">
        <div class="form-field"><label>${esc(t('account.pwdCurrent') || 'Current password')}</label>
          <input type="password" id="force-pwd-cur" autocomplete="current-password"></div>
        <div class="form-field"><label>${esc(t('account.pwdNew') || 'New password')}</label>
          <input type="password" id="force-pwd-new" autocomplete="new-password"></div>
        <div class="form-field"><label>${esc(t('account.pwdConfirm') || 'Confirm new password')}</label>
          <input type="password" id="force-pwd-confirm" autocomplete="new-password"></div>
      </div>
      <div id="force-pwd-err" class="login-error hidden" style="margin-top:8px"></div>`,
    foot: `
      <button type="button" class="btn btn-outline" id="force-pwd-signout">
        <span class="ms">logout</span> ${esc(t('common.signout') || 'Sign out')}</button>
      <button type="button" class="btn btn-primary" id="force-pwd-submit">
        <span class="ms">lock</span> ${esc(t('account.pwdSubmit') || 'Save new password')}</button>`,
    onMount(overlay) {
      $('#force-pwd-signout', overlay).addEventListener('click', () => {
        closeModal();
        logout();
      });
      const submit = async () => {
        const err = $('#force-pwd-err', overlay);
        err.classList.add('hidden');
        const cur = ($('#force-pwd-cur', overlay).value || '');
        const n1 = ($('#force-pwd-new', overlay).value || '');
        const n2 = ($('#force-pwd-confirm', overlay).value || '');
        if (n1.length < 8) {
          err.textContent = t('account.pwdTooShort') || 'Password must be at least 8 characters';
          err.classList.remove('hidden');
          return;
        }
        if (n1 !== n2) {
          err.textContent = t('account.pwdMismatch') || 'New passwords do not match';
          err.classList.remove('hidden');
          return;
        }
        if (n1 === cur) {
          err.textContent = t('account.pwdSameAsOld') || 'New password must be different from the current password';
          err.classList.remove('hidden');
          return;
        }
        try {
          const res = await api('/auth/password', {
            method: 'POST',
            body: { currentPassword: cur, newPassword: n1 },
          });
          if (res.token) {
            Auth.token = res.token;
            try {
              const profile = await api('/auth/verify-token', { method: 'POST' });
              Auth.save(res.token, profile);
            } catch {
              const merged = {
                ...(Auth.profile || {}),
                ...(res.user || {}),
                mustChangePassword: false,
              };
              Auth.save(res.token, merged);
            }
          } else if (Auth.profile) {
            Auth.profile.mustChangePassword = false;
            Auth.persistProfile();
          }
          closeModal();
          showApp();
        } catch (e) {
          const msg = e.message || 'Failed';
          if (/different|same|current password/i.test(msg)) {
            err.textContent = t('account.pwdSameAsOld') || msg;
          } else {
            err.textContent = msg;
          }
          err.classList.remove('hidden');
        }
      };
      $('#force-pwd-submit', overlay).addEventListener('click', submit);
      overlay.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          submit();
        }
      });
    },
  });
}

/** Trigger a client-side text-file download (used for MFA backup codes). */
function downloadTextFile(filename, text) {
  try {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch { /* download blocked — codes stay visible on screen */ }
}

/** Wrap raw backup codes in a friendly, dated text file body. */
function mfaCodesFileBody(codes) {
  return `ITACM — MFA backup codes\nGenerated: ${new Date().toISOString()}\n`
    + `Each code works once. Keep them somewhere safe.\n\n${codes}\n`;
}

async function showMandatoryOwnerMfa() {
  $('#onboarding-screen').classList.add('hidden');
  $('#login-screen').classList.add('hidden');
  $('#app').classList.add('hidden');

  openModal({
    title: t('account.mfaOwnerTitle') || 'MFA required for Owners',
    dismissible: false,
    body: `
      <p class="cell-sub" style="margin:0 0 12px">
        ${esc(t('account.mfaOwnerBody') || 'Owner accounts must enable authenticator-app MFA before using the app. Scan the QR code, then confirm with a 6-digit code.')}
      </p>
      <div id="owner-mfa-enroll">
        <button type="button" class="btn btn-primary" id="owner-mfa-start">
          <span class="ms">phonelink_lock</span> ${esc(t('account.mfaSetup') || 'Set up MFA')}
        </button>
      </div>`,
    foot: `<button type="button" class="btn btn-outline" id="owner-mfa-signout">
             <span class="ms">logout</span> ${esc(t('common.signout') || 'Sign out')}</button>`,
    onMount(overlay) {
      $('#owner-mfa-signout', overlay).addEventListener('click', () => {
        closeModal();
        logout();
      });
      const start = async () => {
        const box = $('#owner-mfa-enroll', overlay);
        try {
          const setup = await api('/auth/mfa/setup', { method: 'POST' });
          box.innerHTML = `
            <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">
              <img src="${esc(setup.qrDataUrl)}" alt="MFA QR" width="160" height="160"
                   style="border-radius:8px;border:1px solid var(--outline-variant)">
              <div style="flex:1;min-width:180px">
                <p class="cell-sub" style="margin:0 0 8px">${esc(t('account.mfaScanHint') || 'Scan with Google Authenticator, 1Password, Authy…')}</p>
                <div class="mono cell-sub" style="word-break:break-all;margin-bottom:8px">${esc(setup.secret)}</div>
                <div class="form-field"><label>${esc(t('login.mfaCode') || 'Authentication code')}</label>
                  <input type="text" id="owner-mfa-code" inputmode="numeric" maxlength="8" autocomplete="one-time-code"></div>
                <button type="button" class="btn btn-primary btn-sm" id="owner-mfa-confirm" style="margin-top:8px">
                  ${esc(t('account.mfaEnable') || 'Enable MFA')}
                </button>
                <div id="owner-mfa-err" class="login-error hidden" style="margin-top:8px"></div>
              </div>
            </div>`;
          $('#owner-mfa-confirm', box).addEventListener('click', async () => {
            const err = $('#owner-mfa-err', box);
            err.classList.add('hidden');
            try {
              const res = await api('/auth/mfa/enable', {
                method: 'POST',
                body: { code: ($('#owner-mfa-code', box).value || '').trim() },
              });
              const codes = (res.backupCodes || []).join('\n');
              box.innerHTML = `
                <p class="pill pill-emerald">${esc(t('account.mfaEnabled') || 'MFA enabled')}</p>
                <p class="cell-sub">${esc(t('account.mfaBackupSave') || 'Save these backup codes somewhere safe — each works once:')}</p>
                <pre class="mono" style="background:var(--surface-low);padding:12px;border-radius:8px;white-space:pre-wrap;max-height:160px;overflow:auto">${esc(codes)}</pre>
                <button type="button" class="btn btn-primary" id="owner-mfa-continue" style="margin-top:12px">
                  ${esc(t('account.mfaContinue') || 'Continue to app')}
                </button>`;
              if (Auth.profile) {
                Auth.profile.mfaEnabled = true;
                Auth.profile.mfaEnrollmentRequired = false;
                Auth.persistProfile();
              }
              $('#owner-mfa-continue', box).addEventListener('click', () => {
                if (codes) downloadTextFile('itacm-mfa-backup-codes.txt', mfaCodesFileBody(codes));
                closeModal();
                showApp();
              });
            } catch (e) {
              err.textContent = e.message || 'Failed';
              err.classList.remove('hidden');
            }
          });
        } catch (e) {
          toast(e.message, 'error');
        }
      };
      $('#owner-mfa-start', overlay).addEventListener('click', start);
      start();
    },
  });
}

/** Fade out the first-load boot splash once a real screen is ready. */
function hideBootSplash() {
  const b = document.getElementById('boot-splash');
  if (b && !b.classList.contains('hidden')) {
    b.classList.add('hidden');
    setTimeout(() => b.remove(), 300);
  }
}

async function showApp() {
  hideBootSplash();
  if (needsForcedPasswordChange(Auth.profile)) {
    showMandatoryPasswordChange();
    return;
  }
  if (ownerNeedsMfaSetup(Auth.profile)) {
    showMandatoryOwnerMfa();
    return;
  }
  $('#onboarding-screen').classList.add('hidden');
  $('#login-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  if (typeof applyStaticI18n === 'function') applyStaticI18n();
  const name = Auth.profile.username || Auth.profile.email;
  $('#user-name').textContent = name;
  const roleEl = $('#user-role');
  if (roleEl) {
    roleEl.textContent = (typeof roleLabel === 'function')
      ? roleLabel(Auth.profile.role)
      : Auth.profile.role;
  }
  $('#user-avatar').textContent = initials(name);
  $('#topbar-avatar').textContent = initials(name);
  const logoutBtn = $('#logout-btn');
  if (logoutBtn) logoutBtn.title = t('common.signout') || 'Sign out';
  const verEl = $('#sidebar-version');
  if (verEl && AppConfig && AppConfig.version) {
    verEl.textContent = `v${AppConfig.version}`;
    verEl.title = `ITACM — IT Asset Control Pro v${AppConfig.version}`;
    verEl.hidden = false;
  }
  $('#sidebar-new-asset').style.display = Auth.canIam('asset', 'create') ? '' : 'none';
  // Barcode/QR scan looks an asset up by its tag — only for users who can read
  // assets (hides it for Portal self-service, HR and inventory-less staff).
  const scanBtn = $('#btn-quick-scan');
  if (scanBtn) scanBtn.style.display = Auth.canIam('asset', 'read') ? '' : 'none';
  applyBranding();
  // Everything below renders from the instance settings, and the config in hand
  // may still be the anonymous one fetched on the login screen.
  if (typeof ensureFullConfig === 'function') {
    await ensureFullConfig();
    applyBranding();
    if (typeof refreshLang === 'function') refreshLang();
  }
  if (typeof initMobileShell === 'function' && !window.__mobileShellReady) {
    window.__mobileShellReady = true;
    initMobileShell();
  }
  renderNav();
  // Warm the company list so asset/employee forms and filters can render their
  // picker without a round trip. Failure is non-fatal — the forms await it too.
  if (typeof Companies !== 'undefined') Companies.load().catch(() => {});
  navigate().then(() => {
    if (typeof syncAssistantChrome === 'function') syncAssistantChrome().catch(() => {});
    if (localStorage.getItem('itacm_tips_pending') === '1') {
      localStorage.removeItem('itacm_tips_pending');
      setTimeout(() => {
        openModal({
          title: t('ob.tipsTitle'),
          body: `
            <p class="ob-slide-desc">${esc(t('ob.tipsIntro'))}</p>
            <ul class="ob-bullets">
              <li><span class="ms">check_circle</span> ${esc(t('ob.tipsBullet1'))}</li>
              <li><span class="ms">check_circle</span> ${esc(t('ob.tipsBullet2'))}</li>
              <li><span class="ms">check_circle</span> ${esc(t('ob.tipsBullet3'))}</li>
            </ul>`,
          foot: `<button class="btn btn-outline" id="tips-later" data-close>${esc(t('ob.tipsLater'))}</button>
                 <button class="btn btn-primary" id="tips-start"><span class="ms">tour</span> ${esc(t('ob.tipsStart'))}</button>`,
          onMount(overlay) {
            $('#tips-later', overlay).addEventListener('click', () => setTipsEnabled(true));
            $('#tips-start', overlay).addEventListener('click', () => {
              closeModal();
              setTipsEnabled(true);
              startUiTour();
            });
          },
        });
      }, 500);
    }
    if (typeof checkOnboardingDueOnLogin === 'function') {
      checkOnboardingDueOnLogin().catch(() => {});
    }
    // First look at the service desk after it's switched on → explain the module.
    if (typeof maybeShowServiceDeskOnboarding === 'function') {
      setTimeout(() => { try { maybeShowServiceDeskOnboarding(); } catch { /* ignore */ } }, 700);
    }
    if (typeof maybeShowUpdateNotice === 'function') {
      setTimeout(() => {
        try {
          const shown = maybeShowUpdateNotice();
          if (!shown && typeof maybeShowUpstreamNotice === 'function') maybeShowUpstreamNotice();
        } catch { /* ignore */ }
      }, 800);
    }
  });
}

function showLogin() {
  hideBootSplash();
  $('#app').classList.add('hidden');
  $('#onboarding-screen').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  if (typeof teardownAssistantChrome === 'function') teardownAssistantChrome();
  if (typeof setMobileChromeVisible === 'function') setMobileChromeVisible(false);
  else if (typeof syncMobileChrome === 'function') syncMobileChrome();
  if (typeof applyStaticI18n === 'function') applyStaticI18n();
  applyBranding();
  $('#login-mode-note').textContent = (AppConfig && AppConfig.version)
    ? `v${AppConfig.version}`
    : 'IT Asset Control Pro';
  const loginForm = $('#login-form');
  const mfaForm = $('#mfa-form');
  if (loginForm) loginForm.classList.remove('hidden');
  if (mfaForm) {
    mfaForm.classList.add('hidden');
    mfaForm.reset();
    mfaForm.dataset.mfaToken = '';
    mfaForm.dataset.rememberMe = '';
  }
  const ssoBox = $('#login-sso');
  if (ssoBox) {
    const on = !!(AppConfig && AppConfig.sso && AppConfig.sso.enabled);
    ssoBox.classList.toggle('hidden', !on);
    if (on) {
      const lbl = $('#login-sso-label');
      if (lbl) lbl.textContent = (AppConfig.sso.label || '').trim() || (t('login.ssoBtn') || 'Sign in with SSO');
    }
  }
  showConfigError('#login-error');
  const mfaErr = $('#mfa-error');
  if (mfaErr) mfaErr.classList.add('hidden');
}

// Surface a server configuration problem (e.g. database unreachable) so the
// user sees the real issue instead of a blank screen.
function showConfigError(targetSel) {
  const box = $(targetSel);
  if (!box) return;
  if (AppConfig.configError) {
    box.textContent = '⚠ ' + AppConfig.configError;
    box.classList.remove('hidden');
  } else {
    box.classList.add('hidden');
  }
}

function showOnboarding() {
  hideBootSplash();
  $('#app').classList.add('hidden');
  $('#login-screen').classList.add('hidden');
  $('#onboarding-screen').classList.remove('hidden');
  if (typeof setMobileChromeVisible === 'function') setMobileChromeVisible(false);
  else if (typeof syncMobileChrome === 'function') syncMobileChrome();
  showConfigError('#onboarding-error');
}

/* ---- onboarding ---- */
/** Visual zimmet designs (mirrors server HANDOVER_DESIGNS). */
const HANDOVER_DESIGN_CATALOG = [
  {
    id: 'terminal', name: 'Terminal Protocol',
    desc: 'Dark navy header, violet accents — modern IT look',
    swatches: ['#131b2e', '#3525cd', '#e2dfff'],
  },
  {
    id: 'classic', name: 'Classic Formal',
    desc: 'Black & white corporate document — formal print look',
    swatches: ['#111111', '#ffffff', '#e8e8e8'],
  },
  {
    id: 'corporate', name: 'Corporate Blue',
    desc: 'Steel-blue header and calm blue accents',
    swatches: ['#1e3a5f', '#2b6cb0', '#ebf4ff'],
  },
  {
    id: 'slate', name: 'Slate Teal',
    desc: 'Teal accents on a soft slate header',
    swatches: ['#1a2e2a', '#0d9488', '#ccfbf1'],
  },
];

let obDefaultTplId = 'terminal';
let obLogoDataUrl = null;
/** Cached one-time setup key when revealed by a trusted (loopback) client. */
let obSetupToken = null;

function designSwatchesHtml(swatches) {
  return `<span class="ob-tpl-swatches">${(swatches || []).map((c) =>
    `<i style="background:${esc(c)};border:1px solid rgba(0,0,0,.12)"></i>`).join('')}</span>`;
}

function renderObTplCards() {
  const box = $('#ob-tpl-cards');
  if (!box) return;
  box.innerHTML = HANDOVER_DESIGN_CATALOG.map((p) => `
    <label class="ob-tpl-card ${obDefaultTplId === p.id ? 'selected' : ''}">
      <input type="radio" name="obTpl" value="${esc(p.id)}" ${obDefaultTplId === p.id ? 'checked' : ''}>
      <span class="ob-tpl-card-body">
        <strong>${esc(p.name)} ${designSwatchesHtml(p.swatches)}</strong>
        <span>${esc(p.desc)}</span>
      </span>
    </label>`).join('');
  box.querySelectorAll('input[name="obTpl"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      obDefaultTplId = inp.value;
      box.querySelectorAll('.ob-tpl-card').forEach((c) => c.classList.toggle('selected', c.querySelector('input').checked));
    });
  });
}

const OB_TPL_TOGGLES = [
  ['Header', [['showLogo', 'Company logo']]],
  ['Employee fields', [['showEmployeeId', 'Employee ID / Sicil No'], ['showDepartment', 'Department'], ['showTitle', 'Position / Title']]],
  ['Equipment columns', [['colCategory', 'Category'], ['colSerial', 'Serial number'], ['colMac', 'MAC address'], ['colCondition', 'Condition'], ['colOwnerCompany', 'Owner company (multi-company only)']]],
  ['Sections', [['showTerms', 'Terms & Conditions'], ['showReturnSection', 'Equipment return section']]],
];
let obTplOptions = null;
function getObTplOptions() {
  if (!obTplOptions) {
    const d = defaultTemplateFields();
    obTplOptions = {
      showLogo: d.showLogo, showEmployeeId: d.showEmployeeId, showDepartment: d.showDepartment, showTitle: d.showTitle,
      colCategory: d.colCategory, colSerial: d.colSerial, colMac: d.colMac, colCondition: d.colCondition,
      colOwnerCompany: d.colOwnerCompany,
      showTerms: d.showTerms, showReturnSection: d.showReturnSection,
    };
  }
  return obTplOptions;
}

function renderObTplOptions() {
  const box = $('#ob-tpl-options');
  if (!box) return;
  const opts = getObTplOptions();
  const groupI18n = {
    'Header': 'ob.optHeader',
    'Employee fields': 'ob.optEmployee',
    'Equipment columns': 'ob.optEquipment',
    'Sections': 'ob.optSections',
  };
  box.innerHTML = OB_TPL_TOGGLES.map(([grp, items]) => {
    const i18nKey = groupI18n[grp] || '';
    return `<fieldset class="ob-opt-group">
      <legend${i18nKey ? ` data-i18n="${i18nKey}"` : ''}>${esc(grp)}</legend>
      <div class="ob-opt-grid">${items.map(([k, l]) =>
        `<label class="ob-opt-check"><input type="checkbox" data-ob-tpl="${esc(k)}" ${opts[k] ? 'checked' : ''}> ${esc(l)}</label>`
      ).join('')}</div>
    </fieldset>`;
  }).join('');
  box.querySelectorAll('input[data-ob-tpl]').forEach((inp) => {
    inp.addEventListener('change', () => {
      getObTplOptions()[inp.dataset.obTpl] = inp.checked;
    });
  });
  box.querySelectorAll('[data-i18n]').forEach((el) => {
    if (typeof t === 'function') el.textContent = t(el.dataset.i18n);
  });
}

function buildTemplatesForSetup(defaultDesignId) {
  const pick = HANDOVER_DESIGN_CATALOG.find((p) => p.id === defaultDesignId) || HANDOVER_DESIGN_CATALOG[0];
  const base = { ...defaultTemplateFields(), ...getObTplOptions() };
  // One template per visual design; selected design becomes the default (first).
  const all = HANDOVER_DESIGN_CATALOG.map((d) => ({
    ...base,
    id: d.id,
    name: d.name,
    design: d.id,
  }));
  const chosen = all.find((t) => t.id === pick.id) || all[0];
  return [chosen, ...all.filter((t) => t.id !== chosen.id)];
}

// Guided feature tour shown before the setup form — one slide per product area.
const OB_TOUR = [
  {
    id: 'welcome', icon: 'inventory_2',
    title: 'Welcome to IT Asset Control',
    desc: 'Your self-hosted ITAM workspace for hardware, people, zimmet paperwork, licenses, lines, vendors, repairs and stock counts — with a full audit trail.',
    bullets: [
      'Everything in one app — no more scattered Excel sheets',
      'Onboarding reservations, vendor contracts and network inventory included',
      'Roles, search, currency and alerts built in from day one',
    ],
    tip: 'After setup, open Help (?) anytime to replay this tour or turn page tips on/off.',
    preview: 'welcome',
  },
  {
    id: 'howto', icon: 'play_circle',
    title: 'See the product in action',
    desc: 'A short walkthrough of the daily loop: register hardware → assign people → print zimmet → renew licenses and contracts — all with an audit trail.',
    bullets: [
      'A short animated walkthrough of the daily loop — no account needed',
    ],
    tip: 'Use the left rail to jump ahead — every module shows a live-style UI preview.',
    preview: 'howto',
  },
  {
    id: 'dashboard', icon: 'dashboard', route: '#/dashboard',
    title: 'Dashboard',
    desc: 'Your morning ops overview: stock KPIs, recent zimmet, EOL risk, scheduled hires, and license / consumable alerts.',
    bullets: [
      'Asset counts by status (In Stock, Assigned, Reserved, Repair…)',
      'Scheduled onboarding card when start dates are coming up',
      'Expiring licenses, low consumables and bell notifications',
    ],
    tip: 'Use the bell for the same alerts from any page; click a card to jump into the detail list.',
    preview: 'dashboard',
  },
  {
    id: 'hardware', icon: 'devices', route: '#/assets',
    title: 'Hardware Inventory',
    desc: 'The live register of personal devices you zimmet to people — laptops, monitors, phones and accessories.',
    bullets: [
      'Auto sequential asset tags + QR / barcode labels',
      'Filters: status (incl. Reserved / Sold), location, category, lifecycle (EOL)',
      'Bulk return, repair, labels — and Excel/CSV import',
    ],
    tip: 'Add devices with New Asset, print labels, then assign them via Employees or Zimmet.',
    preview: 'hardware',
  },
  {
    id: 'network', icon: 'dns', route: '#/network',
    title: 'Network & Server',
    desc: 'Infra appliances with site owners, rack placement, firmware and linked licenses — separate from personal zimmet.',
    bullets: [
      'Network / Server category with responsible person (not personal handover)',
      'Rack, U-slot, management IP and firmware tracking',
      'Topology-style view and parent / child relationships',
    ],
    tip: 'Record switches, firewalls and servers here with a site owner — not a personal handover.',
    preview: 'network',
  },
  {
    id: 'catalog', icon: 'category', route: '#/catalog',
    title: 'Product Catalog',
    desc: 'Shared lists that every form uses — categories, brands/models, CPU/RAM options, locations and departments.',
    bullets: [
      'Categories with default lifecycle months',
      'CPU / RAM / Storage option lists',
      'Locations, departments and provider / contract categories',
    ],
    tip: 'Fill the catalog before mass-adding assets so dropdowns stay clean and consistent.',
    preview: 'catalog',
  },
  {
    id: 'employees', icon: 'badge', route: '#/employees',
    title: 'Employees',
    desc: 'The people directory: who holds which assets, licenses and lines — plus hire onboarding and structured offboarding.',
    bullets: [
      'Onboard: pick start date, reserve In Stock gear as Reserved',
      'Start-day reminder (bell + once-per-day modal) → print zimmet',
      'Offboard dispositions (return / transfer / scrap / sell) with notes archive',
    ],
    tip: 'Open a person to see their kit; use Onboard before day one and Offboard when they leave.',
    preview: 'employees',
  },
  {
    id: 'handover', icon: 'assignment_turned_in', route: '#/handover',
    title: 'Handover (Zimmet)',
    desc: 'One atomic basket: pick an employee, add hardware and/or mobile lines, confirm — then print or download PDF.',
    bullets: [
      'Single or separate documents per item',
      'Accepts Reserved gear when completing a scheduled onboarding',
      'Multiple visual zimmet designs and editable print preview',
    ],
    tip: 'This is the signed handover workflow — confirm the basket, then print/download the protocol.',
    preview: 'handover',
  },
  {
    id: 'licenses', icon: 'workspace_premium', route: '#/licenses',
    title: 'Software & Licenses',
    desc: 'Software seat pools (M365, Adobe, VPN…) with assign / revoke — next to hardware zimmet.',
    bullets: [
      'Total vs used seats, atomic claim',
      'Assign from the employee detail or license screen',
      '30-day expiry alerts on the dashboard',
    ],
    tip: 'Create a pool with seat count, assign people, and watch expiry warnings on the dashboard.',
    preview: 'licenses',
  },
  {
    id: 'lines', icon: 'sim_card', route: '#/lines',
    title: 'Mobile Lines',
    desc: 'Company SIMs and numbers: assign to people, reserve for new hires, and list them on zimmet PDFs.',
    bullets: [
      'Operator, plan, SIM serial, monthly cost (app currency)',
      'Assign / take-back with history; reserve for a future hire',
      'Add free lines into the handover basket',
    ],
    tip: 'Treat lines like devices: assign, reserve for onboarding, then include free lines in zimmet.',
    preview: 'lines',
  },
  {
    id: 'providers', icon: 'apartment', route: '#/providers',
    title: 'Providers & Contracts',
    desc: 'Vendor directory for ISPs, MSPs and suppliers — contacts, support, contracts and uploaded documents.',
    bullets: [
      'Primary + support contacts; http(s) website / portal links',
      'Contracts with term, cost, currency per deal, auto-renew and owner',
      'Upload signed PDFs / invoices; expiring ≤60 days callouts',
    ],
    tip: 'Add the vendor once, attach contracts/PDFs, and track renewals before they expire.',
    preview: 'providers',
  },
  {
    id: 'consumables', icon: 'inventory_2', route: '#/consumables',
    title: 'Consumables',
    desc: 'Bulk stock that is not tagged as assets — toner, cables, adapters — with minimum alerts.',
    bullets: [
      'Track quantity and reorder threshold',
      'Low-stock chips on the dashboard',
      'Simple adjustments without full asset tagging',
    ],
    tip: 'Set a minimum quantity so the dashboard and bell warn you before you run out.',
    preview: 'consumables',
  },
  {
    id: 'maintenance', icon: 'build', route: '#/maintenance',
    title: 'Maintenance & Repair',
    desc: 'Send a device to service, log progress and costs, attach paperwork, then return or scrap it.',
    bullets: [
      'Repair state restores previous assignment when possible',
      'Notes land in the device history; costs use app currency',
      'Attach invoices / photos to the repair log',
    ],
    tip: 'Start repair from an asset row or here; close it by returning the device or marking scrap.',
    preview: 'maintenance',
  },
  {
    id: 'stockcount', icon: 'fact_check', route: '#/stockcount',
    title: 'Stock Count',
    desc: 'Physical inventory sessions: scan barcodes (camera or typed) and reconcile against live stock.',
    bullets: [
      'Open a count, scan from any signed-in device',
      'Found / missing / unknown filters when closed',
      'Export filtered CSV of the result',
    ],
    tip: 'Open a session, scan tags on the floor, then review found vs missing before closing.',
    preview: 'stockcount',
  },
  {
    id: 'reports', icon: 'summarize', route: '#/reports',
    title: 'Reports',
    desc: 'Preset and custom reports with columns, filters, CSV export and letterhead printing.',
    bullets: [
      'Ready-made presets for common IT questions',
      'Build your own from multiple data sources',
      'Export CSV for Excel or print with company branding',
    ],
    tip: 'Start from a preset, then save a custom report if you need the same cut every week.',
    preview: 'reports',
  },
  {
    id: 'audit', icon: 'history', route: '#/audit',
    title: 'Audit Log',
    desc: 'Immutable trail of who changed assets, zimmet, onboardings, settings, logins and more.',
    bullets: [
      'Filter by action, actor and time range',
      'Sensitive fields (passwords, tokens) are redacted',
      'Owner / Admin visibility for compliance reviews',
    ],
    tip: 'After imports or offboarding, filter by actor/time here to verify every write landed.',
    preview: 'audit',
  },
  {
    id: 'integrations', icon: 'hub', route: '#/integrations',
    title: 'Integrations',
    desc: 'Connect ITACM outward: webhooks, custom fields, SMTP digests and inbound software-install sync.',
    bullets: [
      'Outbound webhooks for asset / handover events',
      'Custom fields on assets, employees and contracts',
      'Optional SAM seat analytics when installs are synced in',
    ],
    tip: 'Define custom fields and webhooks here so forms and automations stay in sync with your stack.',
    preview: 'integrations',
  },
  {
    id: 'users', icon: 'vpn_key', route: '#/users',
    title: 'IT Users & Security',
    desc: 'Invite IT staff with the right role. Owner controls branding, zimmet designs, language and default currency.',
    bullets: [
      'Owner / Admin / Helpdesk / Viewer',
      'Settings: language, default currency, logo, label sizes',
      'Only Owner can change another Owner’s role',
    ],
    tip: 'Helpdesk runs daily zimmet/repairs; Admin manages users; Owner alone owns branding & designs.',
    preview: 'users',
  },
];

/* Localized copy for the onboarding tour, keyed by language → item id. Any
   language/field not present falls back to the English source in OB_TOUR. */
const OB_TOUR_I18N = {
  tr: {
  welcome: {
    title: 'IT Asset Control\'e hoş geldiniz',
    desc: 'Donanım, çalışan, zimmet, lisans, hat, tedarikçi, onarım ve stok sayımı için kendi sunucunuzda çalışan ITAM alanı — tam denetim iziyle.',
    bullets: [
      'Her şey tek uygulamada — dağınık Excel dosyaları yok',
      'Onboarding rezervasyonu, tedarikçi sözleşmeleri ve ağ envanteri dahil',
      'Roller, arama, para birimi ve uyarılar ilk günden hazır',
    ],
    tip: 'Kurulumdan sonra Yardım (?) ile turu tekrar oynatın veya sayfa ipuçlarını açıp kapatın.',
  },
  howto: {
    title: 'Ürünü işleyişte görün',
    desc: 'Günlük döngü: donanım kaydı → kişiye zimmet → PDF yazdırma → lisans / sözleşme yenileme — hepsi denetim iziyle.',
    bullets: [
      'Günlük döngünün kısa animasyonlu turu — hesap gerekmez',
    ],
    tip: 'Soldaki listeden modüllere atlayın — her adımda canlı tarzı arayüz önizlemesi vardır.',
  },
  dashboard: {
    title: 'Panel',
    desc: 'Sabah operasyon özeti: stok KPI\'ları, son zimmetler, EOL riski, planlı işe alımlar ve lisans / sarf uyarıları.',
    bullets: [
      'Duruma göre varlık sayıları (Stokta, Zimmetli, Rezerve, Onarımda…)',
      'Yaklaşan başlangıç tarihlerinde planlı onboarding kartı',
      'Süresi dolan lisans, kritik sarf ve zil bildirimleri',
    ],
    tip: 'Zil ile aynı uyarıları her sayfadan görün; karta tıklayınca ilgili listeye gidersiniz.',
  },
  hardware: {
    title: 'Donanım Envanteri',
    desc: 'Kişilere zimmetlenen kişisel cihazların canlı kaydı — dizüstü, monitör, telefon ve aksesuarlar.',
    bullets: [
      'Otomatik sıralı varlık etiketleri + QR / barkod etiketleri',
      'Filtreler: durum (Rezerve / Satıldı dahil), konum, kategori, EOL',
      'Toplu iade, onarım, etiket — ve Excel/CSV içe aktarma',
    ],
    tip: 'Yeni Cihaz ile ekleyin, etiket yazdırın, sonra Çalışanlar veya Zimmet ile atayın.',
  },
  network: {
    title: 'Ağ ve Sunucu',
    desc: 'Altyapı cihazları — saha sorumlusu, rack, firmware ve bağlı lisanslar; kişisel zimmetten ayrı.',
    bullets: [
      'Network / Server kategorisi, sorumlu kişi (kişisel zimmet değil)',
      'Rack, U, yönetim IP ve firmware takibi',
      'Topoloji görünümü ve üst / alt ilişkiler',
    ],
    tip: 'Switch, firewall ve sunucuları burada saha sorumlusuyla kaydedin — kişisel zimmet değil.',
  },
  catalog: {
    title: 'Ürün Kataloğu',
    desc: 'Tüm formların kullandığı ortak listeler — kategori, marka/model, CPU/RAM, konum ve departman.',
    bullets: [
      'Varsayılan yaşam süresi (ay) olan kategoriler',
      'CPU / RAM / Depolama seçenek listeleri',
      'Konum, departman ve tedarikçi / sözleşme kategorileri',
    ],
    tip: 'Toplu cihaz eklemeden önce kataloğu doldurun; açılır listeler tutarlı kalsın.',
  },
  employees: {
    title: 'Çalışanlar',
    desc: 'Kimde ne var: cihaz, lisans ve hatlar — artı işe alım onboarding’i ve yapılandırılmış offboarding.',
    bullets: [
      'Onboard: başlangıç tarihi seçin, stoktaki cihazları Rezerve edin',
      'Başlangıç günü hatırlatması (zil + günlük modal) → zimmet yazdırın',
      'Offboard tasfiyeleri (iade / transfer / hurda / satış) not arşiviyle',
    ],
    tip: 'Kişiyi açıp zimmetini görün; ilk günden önce Onboard, ayrılırken Offboard kullanın.',
  },
  handover: {
    title: 'Zimmet',
    desc: 'Tek atomik sepet: çalışanı seçin, donanım ve/veya hat ekleyin, onaylayın — yazdırın veya PDF indirin.',
    bullets: [
      'Kalem başına tek veya ayrı belgeler',
      'Planlı onboarding tamamlanırken Rezerve cihazları kabul eder',
      'Birden çok görsel zimmet tasarımı ve düzenlenebilir önizleme',
    ],
    tip: 'İmzalı zimmet akışı buradadır — sepeti onaylayın, sonra tutanağı yazdırın / indirin.',
  },
  licenses: {
    title: 'Yazılım ve Lisanslar',
    desc: 'Yazılım koltuk havuzları (M365, Adobe, VPN…) — atama / geri alma; donanım zimmetinin yanında.',
    bullets: [
      'Toplam ve kullanılan koltuk, atomik tahsis',
      'Çalışan detayından veya lisans ekranından atama',
      'Panelde 30 gün kala süre uyarıları',
    ],
    tip: 'Koltuk sayısıyla havuz oluşturun, kişilere atayın; süre uyarılarını panelde izleyin.',
  },
  lines: {
    title: 'Mobil Hatlar',
    desc: 'Kurumsal SIM ve numaralar: kişiye ata, yeni işe alım için rezerve et, zimmet PDF’inde listele.',
    bullets: [
      'Operatör, tarife, SIM seri no, aylık maliyet (uygulama para birimi)',
      'Geçmişle atama / geri alma; gelecek işe alım için rezervasyon',
      'Boş hatları zimmet sepetine ekleyin',
    ],
    tip: 'Hatları cihaz gibi yönetin: atayın, onboarding için rezerve edin, boşa zimmete ekleyin.',
  },
  providers: {
    title: 'Tedarikçiler ve Sözleşmeler',
    desc: 'ISP, MSP ve satıcı dizini — iletişim, destek, sözleşmeler ve yüklenen belgeler.',
    bullets: [
      'Birincil + destek kişileri; http(s) web / portal linkleri',
      'Süre, tutar, sözleşme başına para birimi, otomatik yenileme ve sahip',
      'İmzalı PDF / fatura yükleme; ≤60 gün kala yenileme uyarıları',
    ],
    tip: 'Tedarikçiyi bir kez ekleyin, sözleşme/PDF bağlayın; yenilemeleri süresi dolmadan takip edin.',
  },
  consumables: {
    title: 'Sarf Malzemeleri',
    desc: 'Varlık etiketi olmayan toplu stok — toner, kablo, adaptör — minimum uyarılarıyla.',
    bullets: [
      'Miktar ve yeniden sipariş eşiğini takip edin',
      'Panelde kritik stok rozetleri',
      'Tam varlık etiketlemesi olmadan basit düzeltmeler',
    ],
    tip: 'Minimum miktar koyun; panel ve zil stok bitmeden uyarsın.',
  },
  maintenance: {
    title: 'Bakım ve Onarım',
    desc: 'Cihazı servise gönderin, ilerleme ve maliyeti yazın, evrak ekleyin; iade edin veya hurdaya ayırın.',
    bullets: [
      'Onarım durumu, mümkünse önceki zimmeti geri yükler',
      'Notlar cihaz geçmişine düşer; maliyetler uygulama para biriminde',
      'Onarım kaydına fatura / fotoğraf ekleyin',
    ],
    tip: 'Onarımı cihaz satırından veya buradan başlatın; iade veya hurda ile kapatın.',
  },
  stockcount: {
    title: 'Stok Sayımı',
    desc: 'Fiziksel sayım oturumları: barkod tarayın (kamera veya yazarak) ve canlı stoğa göre kapatın.',
    bullets: [
      'Bir sayım açın, oturum açan herhangi bir cihazdan tarayın',
      'Kapatınca bulunan / eksik / bilinmeyen filtreleri',
      'Sonucun filtrelenmiş CSV çıktısı',
    ],
    tip: 'Oturum açın, sahada etiket tarayın; kapatmadan önce bulunan / eksik listesini kontrol edin.',
  },
  reports: {
    title: 'Raporlar',
    desc: 'Hazır ve özel raporlar — kolon, filtre, CSV çıktısı ve antetli yazdırma.',
    bullets: [
      'Yaygın BT soruları için hazır şablonlar',
      'Birden çok veri kaynağından kendi raporunuzu oluşturun',
      'Excel için CSV çıktısı veya şirket markasıyla yazdırma',
    ],
    tip: 'Önce hazır şablonla başlayın; her hafta aynı kesiti istiyorsanız özel rapor kaydedin.',
  },
  audit: {
    title: 'Denetim Kaydı',
    desc: 'Kim neyi değiştirdi — varlık, zimmet, onboarding, ayar, giriş ve diğer olayların değişmez kaydı.',
    bullets: [
      'Eylem, aktör ve zaman aralığına göre filtreleyin',
      'Hassas alanlar (şifre, token) gizlenir',
      'Uyumluluk için Owner / Admin görünürlüğü',
    ],
    tip: 'İçe aktarma veya offboarding sonrası aktör/zaman ile filtreleyip yazımları doğrulayın.',
  },
  integrations: {
    title: 'Entegrasyonlar',
    desc: 'ITACM’i dışarı bağlayın: webhook, özel alanlar, SMTP özetleri ve yazılım kurulum senkronu.',
    bullets: [
      'Varlık / zimmet olayları için giden webhook\'lar',
      'Varlık, çalışan ve sözleşmelerde özel alanlar',
      'Kurulumlar senkronlanınca isteğe bağlı SAM koltuk analitiği',
    ],
    tip: 'Özel alan ve webhook’ları burada tanımlayın; formlar ve otomasyonlar stack’inizle uyumlu kalsın.',
  },
  users: {
    title: 'BT Kullanıcıları ve Güvenlik',
    desc: 'BT ekibini doğru rolle davet edin. Marka, zimmet tasarımı, dil ve varsayılan para birimini Owner yönetir.',
    bullets: [
      'Owner / Admin / Helpdesk / Viewer',
      'Ayarlar: dil, varsayılan para birimi, logo, etiket boyutları',
      'Owner rolünü yalnızca başka bir Owner değiştirebilir',
    ],
    tip: 'Helpdesk günlük zimmet/onarım; Admin kullanıcılar; marka ve tasarımlar yalnızca Owner’da.',
  },

  },
  de: {
    welcome: { title: 'Willkommen bei IT Asset Control', desc: 'Ihr selbst gehosteter ITAM-Arbeitsbereich für Hardware, Personen, Übergabebelege, Lizenzen, Rufnummern, Reparaturen und Inventuren — mit vollständigem Prüfprotokoll.', bullets: ['Alles in einer App — keine verstreuten Excel-Tabellen mehr', 'Druckbare Übergabeformulare in mehreren Designs', 'Rollen, Suche und Warnungen von Anfang an'], tip: 'Nach der Einrichtung können Sie diese Tour über Hilfe (?) erneut starten oder Tipps ein-/ausschalten.' },
    dashboard: { title: 'Übersicht', desc: 'Starten Sie jeden Morgen hier — KPIs, letzte Übergaben, EOL-Warnungen und Lizenz-/Bestandshinweise.', bullets: ['Gerätezahlen nach Status (Auf Lager, Zugewiesen, Reparatur…)', 'Ablaufende Lizenzen und niedrige Verbrauchsmaterialien', 'Direkt zu überfälligen Lebenszyklus-Geräten springen'], tip: 'Öffnen Sie die Benachrichtigungen (Glocke) für dieselben Warnungen auf jeder Seite.' },
    hardware: { title: 'Hardware-Inventar', desc: 'Das Live-Register aller Geräte — Laptops, Monitore, Telefone, Netzwerktechnik und mehr.', bullets: ['Automatische fortlaufende Asset-Tags + QR-/Barcode-Etiketten', 'Filter: Status, Standort, Kategorie, Lebenszyklus (EOL)', 'Sammel-Rückgabe, -Reparatur, -Etiketten — und Excel/CSV-Import'], tip: 'Nutzen Sie die Schaltfläche „Neues Gerät" in der Seitenleiste für die schnellste Erfassung.' },
    network: { title: 'Netzwerk & Server', desc: 'Infrastruktur-Geräte mit Standort-Owner, Rack, Firmware und verbundenen Lizenzen — getrennt von persönlicher Übergabe.', bullets: ['Kategorie Network/Server mit Verantwortlichem (keine persönliche Zimmet)', 'Rack, U, Management-IP und Firmware-Tracking', 'Topologie-Ansicht und Parent-/Child-Beziehungen'], tip: 'Switches, Firewalls und Server hier mit Standortverantwortlichem führen — getrennt von persönlicher Zimmet.' },
    catalog: { title: 'Produktkatalog', desc: 'Zentrale Listen, die jedes Formular speisen — kein Chaos durch frei eingegebene Marken.', bullets: ['Kategorien mit Standard-Lebensdauer (Monate)', 'CPU-/RAM-/Speicher-Optionslisten', 'App-weit verwendete Standorte und Abteilungen'], tip: 'Aktualisieren Sie zuerst den Katalog für saubere Dropdowns bei neuen Assets.' },
    employees: { title: 'Mitarbeiter', desc: 'Wer was hat — Geräte, Softwareplätze, Rufnummern und unterschriebene Dokumente.', bullets: ['Mitarbeiterkarte mit aktiven Assets und Verlaufszeitachse', 'Übergabe erneut drucken oder aktuelles Zuweisungsformular erstellen', 'Unterschriebene PDF-/Foto-Scans ins Archiv hochladen'], tip: 'Öffnen Sie einen Mitarbeiter → Reiter Dokumente für erzeugte PDFs und Scans.' },
    handover: { title: 'Übergabe (Zimmet)', desc: 'Atomarer Korb: Mitarbeiter wählen, Hardware und/oder Rufnummern hinzufügen, bestätigen — drucken oder als PDF herunterladen.', bullets: ['Ein oder getrennte Dokumente pro Position', 'Mehrere visuelle Übergabe-Designs (Terminal, Classic…)', 'Optionaler Rückgabebereich und bearbeitbare Druckvorschau'], tip: 'Wählen Sie das Formulardesign in den Einstellungen — oder wechseln Sie es im Druckdialog.' },
    licenses: { title: 'Software & Lizenzen', desc: 'Platz-Pools mit Zuweisen/Entziehen — Software-Übergabe neben Hardware.', bullets: ['Gesamte vs. genutzte Plätze, atomare Zuweisung', 'Zuweisung aus Mitarbeiterdetail oder Lizenzansicht', '30-Tage-Ablaufwarnungen im Dashboard'], tip: 'Das Entziehen eines Platzes gibt ihn sofort für andere frei.' },
    lines: { title: 'Rufnummern', desc: 'Firmen-SIMs und Rufnummern — wie Geräte zuweisbar und auf Übergabeformularen aufgeführt.', bullets: ['Anbieter, Tarif, SIM-Seriennummer, monatliche Kosten', 'Zuweisen/Zurücknehmen mit Verlauf', 'Freie Rufnummern in den Übergabekorb legen'], tip: 'Nur aktive und nicht zugewiesene Rufnummern erscheinen im Übergabekorb.' },
    providers: { title: 'Anbieter & Verträge', desc: 'Firmenlieferanten, ISPs und MSPs — Kontakte, Support, Verträge und angehängte Dokumente.', bullets: ['Primär- und Supportkontakte; http(s)-Links', 'Verträge mit Laufzeit, Kosten, Währung, Auto-Verlängerung', 'PDF-/Rechnungs-Uploads; Ablauf ≤60 Tage'], tip: 'Standardwährung in den Einstellungen — Verträge können USD/EUR überschreiben.' },
    consumables: { title: 'Verbrauchsmaterial', desc: 'Toner, Kabel, Adapter — Bestände mit Mindestwarnungen.', bullets: ['Menge und Nachbestellschwelle verfolgen', 'Warnhinweise bei niedrigem Bestand im Dashboard', 'Einfache Anpassungen ohne vollständige Asset-Kennzeichnung'], tip: 'Legen Sie einen Mindestbestand fest, damit die Glocke vor dem Leerstand warnt.' },
    maintenance: { title: 'Wartung & Reparatur', desc: 'Gerät zur Reparatur senden, Fortschrittsnotizen hinzufügen, zurückgeben oder verschrotten — mit angehängten Belegen.', bullets: ['Reparaturstatus stellt die vorherige Zuweisung wenn möglich wieder her', 'Notizen landen im Geräteverlauf', 'Rechnungen/Fotos an das Reparaturprotokoll anhängen'], tip: 'Starten Sie eine Reparatur aus der Asset-Zeile — nicht nur über diesen Bildschirm.' },
    stockcount: { title: 'Inventur', desc: 'Physische Inventursitzungen — Barcodes scannen (Kamera oder Foto) und gegen den Live-Bestand abschließen.', bullets: ['Zählung öffnen, von jedem angemeldeten Gerät scannen', 'Gefunden-/Fehlt-/Unbekannt-Filter nach Abschluss', 'Gefiltertes CSV des Ergebnisses exportieren'], tip: 'Bevorzugen Sie auf Telefonen das kontinuierliche Kamera-Scannen.' },
    reports: { title: 'Berichte', desc: 'Vordefinierte und benutzerdefinierte Berichte — Spalten, Filter, CSV-Export und Briefkopfdruck.', bullets: ['Fertige Vorlagen für gängige IT-Fragen', 'Erstellen Sie eigene aus mehreren Datenquellen', 'CSV für Excel exportieren oder mit Firmenlogo drucken'], tip: 'Nutzen Sie zuerst Vorlagen — klonen Sie die Idee dann in einen eigenen Bericht.' },
    audit: { title: 'Audit-Protokoll', desc: 'Wer hat was geändert — Systemereignisse für Assets, Übergaben, Onboardings, Einstellungen und mehr.', bullets: ['Filter nach Aktion, Akteur und Zeitraum', 'Sensible Felder werden redigiert', 'Owner/Admin-Sicht für Compliance'], tip: 'Öffnen Sie Audit nach Imports oder Offboarding zur Kontrolle.' },
    users: { title: 'IT-Benutzer & Sicherheit', desc: 'Laden Sie Ihr Team mit der richtigen Rolle ein. Der Owner steuert Branding und Vorlagen.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Konten deaktivieren ohne Prüfverlauf zu verlieren', 'Gehärtete Standards: CSP, Ratenlimits, transaktionale Schreibvorgänge'], tip: 'Nur der Owner kann Einstellungen → Übergabe-Designs und Firmenlogo öffnen.' },
  },
  fr: {
    welcome: { title: 'Bienvenue dans IT Asset Control', desc: 'Votre espace ITAM auto-hébergé pour le matériel, les personnes, les documents de remise, les licences, les lignes, les réparations et les inventaires — avec une piste d\'audit complète.', bullets: ['Tout dans une seule app — fini les fichiers Excel éparpillés', 'Formulaires de remise imprimables avec plusieurs designs', 'Rôles, recherche et alertes dès le premier jour'], tip: 'Après la configuration, utilisez Aide (?) pour rejouer cette visite ou activer/désactiver les astuces.' },
    dashboard: { title: 'Tableau de bord', desc: 'Commencez ici chaque matin — indicateurs, dernières remises, alertes de fin de vie et de licences/stock.', bullets: ['Nombre d\'appareils par statut (En stock, Attribué, Réparation…)', 'Licences expirant et consommables faibles', 'Accédez directement aux appareils en fin de vie dépassée'], tip: 'Ouvrez les notifications (cloche) pour les mêmes alertes depuis n\'importe quelle page.' },
    hardware: { title: 'Inventaire matériel', desc: 'Le registre en direct de chaque appareil — ordinateurs, écrans, téléphones, équipements réseau et plus.', bullets: ['Étiquettes d\'actifs séquentielles automatiques + étiquettes QR/code-barres', 'Filtres : statut, emplacement, catégorie, cycle de vie (EOL)', 'Retour, réparation, étiquettes en masse — et import Excel/CSV'], tip: 'Utilisez le bouton « Nouvel actif » dans la barre latérale pour l\'ajout le plus rapide.' },
    network: { title: 'Réseau et serveurs', desc: 'Équipements d’infra avec responsable de site, rack, firmware et licences liées — séparés du zimmet personnel.', bullets: ['Catégorie Network/Server avec responsable (pas de remise personnelle)', 'Rack, U, IP de gestion et firmware', 'Vue topologie et relations parent/enfant'], tip: 'Suivez switches, pare-feu et serveurs ici avec un responsable de site — hors zimmet personnel.' },
    catalog: { title: 'Catalogue produits', desc: 'Listes centrales qui alimentent chaque formulaire — pas de chaos de marques saisies librement.', bullets: ['Catégories avec durée de vie par défaut (mois)', 'Listes d\'options CPU/RAM/Stockage', 'Emplacements et services utilisés dans toute l\'app'], tip: 'Mettez d\'abord le catalogue à jour pour des menus déroulants propres.' },
    employees: { title: 'Employés', desc: 'Qui détient quoi — appareils, licences logicielles, lignes mobiles et documents signés.', bullets: ['Fiche employé avec actifs actifs et chronologie', 'Réimprimer la remise ou générer un formulaire d\'attribution actuel', 'Téléverser des scans PDF/photo signés dans l\'archive'], tip: 'Ouvrez un employé → onglet Documents pour les PDF générés et les scans signés.' },
    handover: { title: 'Remise (Zimmet)', desc: 'Panier atomique : choisissez un employé, ajoutez du matériel et/ou des lignes, confirmez — imprimez ou téléchargez le PDF.', bullets: ['Un document unique ou séparé par article', 'Plusieurs designs visuels de remise (Terminal, Classic…)', 'Section de retour optionnelle et aperçu d\'impression modifiable'], tip: 'Choisissez le design du formulaire dans les Paramètres — ou changez-le dans la boîte d\'impression.' },
    licenses: { title: 'Logiciels et licences', desc: 'Pools de sièges avec attribution/révocation — remise logicielle à côté du matériel.', bullets: ['Sièges totaux vs utilisés, attribution atomique', 'Attribuer depuis la fiche employé ou l\'écran des licences', 'Alertes d\'expiration à 30 jours sur le tableau de bord'], tip: 'Révoquer un siège le libère immédiatement pour quelqu\'un d\'autre.' },
    lines: { title: 'Lignes mobiles', desc: 'SIM et numéros de l\'entreprise — attribuables comme des appareils et listés sur les formulaires de remise.', bullets: ['Opérateur, forfait, numéro de série SIM, coût mensuel', 'Attribuer/reprendre avec historique', 'Ajouter des lignes libres au panier de remise'], tip: 'Seules les lignes actives et non attribuées apparaissent dans le panier.' },
    providers: { title: 'Fournisseurs et contrats', desc: 'Fournisseurs, FAI et MSP — contacts, support, contrats et documents joints.', bullets: ['Contacts principal + support ; liens http(s)', 'Contrats avec durée, coût, devise, reconduction', 'PDF / factures ; échéances ≤60 jours'], tip: 'Devise par défaut dans Paramètres — chaque contrat peut utiliser USD/EUR.' },
    consumables: { title: 'Consommables', desc: 'Toner, câbles, adaptateurs — niveaux de stock avec alertes minimales.', bullets: ['Suivre la quantité et le seuil de réapprovisionnement', 'Puces de stock faible sur le tableau de bord', 'Ajustements simples sans étiquetage complet'], tip: 'Définissez un stock minimum pour que la cloche vous prévienne avant la rupture.' },
    maintenance: { title: 'Maintenance et réparation', desc: 'Envoyez un appareil en réparation, ajoutez des notes de suivi, retournez ou mettez au rebut — avec documents joints.', bullets: ['L\'état de réparation restaure l\'attribution précédente si possible', 'Les notes apparaissent dans l\'historique de l\'appareil', 'Joignez factures/photos au journal de réparation'], tip: 'Démarrez une réparation depuis la ligne de l\'actif — pas seulement depuis cet écran.' },
    stockcount: { title: 'Inventaire', desc: 'Sessions d\'inventaire physique — scannez les codes-barres (caméra ou photo) et clôturez face au stock en direct.', bullets: ['Ouvrez un comptage, scannez depuis tout appareil connecté', 'Filtres trouvé/manquant/inconnu à la clôture', 'Exportez le CSV filtré du résultat'], tip: 'Sur téléphone, préférez le scan caméra continu.' },
    reports: { title: 'Rapports', desc: 'Rapports prédéfinis et personnalisés — colonnes, filtres, export CSV et impression à en-tête.', bullets: ['Modèles prêts pour les questions IT courantes', 'Créez le vôtre à partir de plusieurs sources', 'Exportez en CSV pour Excel ou imprimez avec la marque'], tip: 'Utilisez d\'abord les modèles — puis clonez l\'idée dans un rapport personnalisé.' },
    audit: { title: 'Journal d’audit', desc: 'Qui a modifié quoi — événements pour actifs, remises, intégrations, paramètres, etc.', bullets: ['Filtrer par action, acteur et période', 'Champs sensibles caviardés', 'Visibilité Owner/Admin pour la conformité'], tip: 'Ouvrez Audit après un import ou un offboarding.' },
    users: { title: 'Utilisateurs IT et sécurité', desc: 'Invitez votre équipe avec le bon rôle. L\'Owner contrôle la marque et les modèles.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Désactivez des comptes sans perdre l\'historique d\'audit', 'Valeurs par défaut renforcées : CSP, limites de débit, écritures transactionnelles'], tip: 'Seul l\'Owner peut ouvrir Paramètres → designs de remise et logo.' },
  },
  es: {
    welcome: { title: 'Bienvenido a IT Asset Control', desc: 'Su espacio ITAM autoalojado para hardware, personas, documentos de entrega, licencias, líneas, reparaciones e inventarios — con auditoría completa.', bullets: ['Todo en una app — sin hojas de Excel dispersas', 'Formularios de entrega imprimibles con varios diseños', 'Roles, búsqueda y alertas desde el primer día'], tip: 'Tras la configuración, use Ayuda (?) para repetir este recorrido o activar/desactivar consejos.' },
    dashboard: { title: 'Panel', desc: 'Empiece aquí cada mañana — KPIs, últimas entregas, avisos de fin de vida y de licencias/stock.', bullets: ['Recuento de dispositivos por estado (En stock, Asignado, Reparación…)', 'Licencias por vencer y consumibles bajos', 'Vaya directo a dispositivos con ciclo de vida vencido'], tip: 'Abra Notificaciones (campana) para las mismas alertas desde cualquier página.' },
    hardware: { title: 'Inventario de hardware', desc: 'El registro en vivo de cada dispositivo — portátiles, monitores, teléfonos, equipos de red y más.', bullets: ['Etiquetas de activos secuenciales automáticas + etiquetas QR/código de barras', 'Filtros: estado, ubicación, categoría, ciclo de vida (EOL)', 'Devolución, reparación y etiquetas masivas — e importación Excel/CSV'], tip: 'Use el botón «Nuevo activo» en la barra lateral para añadir más rápido.' },
    network: { title: 'Red y servidores', desc: 'Aparatos de infra con responsable de sede, rack, firmware y licencias vinculadas — separados del zimmet personal.', bullets: ['Categoría Network/Server con responsable (no entrega personal)', 'Rack, U, IP de gestión y firmware', 'Vista de topología y relaciones padre/hijo'], tip: 'Registre switches, firewalls y servidores con responsable de sede — aparte del zimmet personal.' },
    catalog: { title: 'Catálogo de productos', desc: 'Listas centrales que alimentan cada formulario — sin caos de marcas escritas a mano.', bullets: ['Categorías con vida útil predeterminada (meses)', 'Listas de opciones de CPU/RAM/Almacenamiento', 'Ubicaciones y departamentos usados en toda la app'], tip: 'Actualice primero el catálogo para menús desplegables limpios.' },
    employees: { title: 'Empleados', desc: 'Quién tiene qué — dispositivos, puestos de software, líneas móviles y documentos firmados.', bullets: ['Ficha de empleado con activos activos y línea de tiempo', 'Reimprimir la entrega o generar un formulario de asignación actual', 'Suba escaneos PDF/foto firmados al archivo'], tip: 'Abra un empleado → pestaña Documentos para PDFs generados y escaneos.' },
    handover: { title: 'Entrega (Zimmet)', desc: 'Cesta atómica: elija un empleado, añada hardware y/o líneas, confirme — imprima o descargue PDF.', bullets: ['Documento único o separado por artículo', 'Varios diseños visuales de entrega (Terminal, Classic…)', 'Sección de devolución opcional y vista previa editable'], tip: 'Elija el diseño del formulario en Ajustes — o cámbielo en el diálogo de impresión.' },
    licenses: { title: 'Software y licencias', desc: 'Grupos de puestos con asignar/revocar — entrega de software junto al hardware.', bullets: ['Puestos totales vs usados, asignación atómica', 'Asignar desde el detalle del empleado o la pantalla de licencias', 'Alertas de vencimiento a 30 días en el panel'], tip: 'Revocar un puesto lo libera de inmediato para otra persona.' },
    lines: { title: 'Líneas móviles', desc: 'SIM y números de la empresa — asignables como dispositivos y listados en los formularios de entrega.', bullets: ['Operador, plan, número de serie SIM, coste mensual', 'Asignar/recuperar con historial', 'Añadir líneas libres a la cesta de entrega'], tip: 'Solo las líneas activas y sin asignar aparecen en la cesta.' },
    providers: { title: 'Proveedores y contratos', desc: 'Proveedores, ISP y MSP — contactos, soporte, contratos y documentos adjuntos.', bullets: ['Contactos principal + soporte; enlaces http(s)', 'Contratos con plazo, coste, moneda y autorrenovación', 'PDF/facturas; vencimientos ≤60 días'], tip: 'Moneda predeterminada en Ajustes — cada contrato puede usar USD/EUR.' },
    consumables: { title: 'Consumibles', desc: 'Tóner, cables, adaptadores — niveles de stock con alertas mínimas.', bullets: ['Seguir cantidad y umbral de reposición', 'Indicadores de stock bajo en el panel', 'Ajustes simples sin etiquetado completo'], tip: 'Establezca stock mínimo para que la campana avise antes de agotarse.' },
    maintenance: { title: 'Mantenimiento y reparación', desc: 'Envíe un dispositivo a servicio, añada notas de progreso, devuelva o deseche — con documentación adjunta.', bullets: ['El estado de reparación restaura la asignación previa si es posible', 'Las notas van al historial del dispositivo', 'Adjunte facturas/fotos al registro de reparación'], tip: 'Inicie una reparación desde la fila del activo — no solo desde esta pantalla.' },
    stockcount: { title: 'Recuento de stock', desc: 'Sesiones de inventario físico — escanee códigos (cámara o foto) y cierre contra el stock en vivo.', bullets: ['Abra un recuento, escanee desde cualquier dispositivo conectado', 'Filtros encontrado/faltante/desconocido al cerrar', 'Exporte el CSV filtrado del resultado'], tip: 'En móviles, prefiera el escaneo continuo con cámara.' },
    reports: { title: 'Informes', desc: 'Informes predefinidos y personalizados — columnas, filtros, exportación CSV e impresión con membrete.', bullets: ['Plantillas listas para preguntas comunes de TI', 'Cree el suyo desde varias fuentes de datos', 'Exporte CSV para Excel o imprima con la marca'], tip: 'Use primero las plantillas — luego clone la idea en un informe personalizado.' },
    audit: { title: 'Registro de auditoría', desc: 'Quién cambió qué — eventos de activos, entregas, onboarding, ajustes y más.', bullets: ['Filtrar por acción, actor y periodo', 'Campos sensibles redactados', 'Visibilidad Owner/Admin para cumplimiento'], tip: 'Abra Auditoría tras importaciones u offboarding.' },
    users: { title: 'Usuarios TI y seguridad', desc: 'Invite a su equipo con el rol correcto. El Owner controla marca y plantillas.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Desactive cuentas sin perder el historial de auditoría', 'Valores reforzados: CSP, límites de tasa, escrituras transaccionales'], tip: 'Solo el Owner puede abrir Ajustes → diseños de entrega y logo.' },
  },
  it: {
    welcome: { title: 'Benvenuto in IT Asset Control', desc: 'Il tuo spazio ITAM self-hosted per hardware, persone, documenti di consegna, licenze, linee, riparazioni e inventari — con audit trail completo.', bullets: ['Tutto in un\'app — niente più fogli Excel sparsi', 'Moduli di consegna stampabili con più design', 'Ruoli, ricerca e avvisi fin dal primo giorno'], tip: 'Dopo la configurazione, usa Aiuto (?) per rivedere questo tour o attivare/disattivare i suggerimenti.' },
    dashboard: { title: 'Pannello', desc: 'Inizia qui ogni mattina — KPI, ultime consegne, avvisi di fine vita e di licenze/scorte.', bullets: ['Conteggio dispositivi per stato (In stock, Assegnato, Riparazione…)', 'Licenze in scadenza e consumabili scarsi', 'Vai direttamente ai dispositivi a fine vita scaduti'], tip: 'Apri Notifiche (campana) per gli stessi avvisi da qualsiasi pagina.' },
    hardware: { title: 'Inventario hardware', desc: 'Il registro live di ogni dispositivo — laptop, monitor, telefoni, apparati di rete e altro.', bullets: ['Tag asset sequenziali automatici + etichette QR/codice a barre', 'Filtri: stato, sede, categoria, ciclo di vita (EOL)', 'Reso, riparazione, etichette in blocco — e import Excel/CSV'], tip: 'Usa il pulsante «Nuovo asset» nella barra laterale per l\'aggiunta più rapida.' },
    network: { title: 'Rete e server', desc: 'Apparecchi infra con responsabile di sede, rack, firmware e licenze collegate — separati dallo zimmet personale.', bullets: ['Categoria Network/Server con responsabile (non consegna personale)', 'Rack, U, IP di gestione e firmware', 'Vista topologia e relazioni parent/child'], tip: 'Traccia switch, firewall e server con responsabile di sede — fuori dallo zimmet personale.' },
    catalog: { title: 'Catalogo prodotti', desc: 'Elenchi centrali che alimentano ogni modulo — niente caos di marche digitate a mano.', bullets: ['Categorie con durata di vita predefinita (mesi)', 'Elenchi di opzioni CPU/RAM/Storage', 'Sedi e reparti usati in tutta l\'app'], tip: 'Aggiorna prima il catalogo per menu a discesa puliti.' },
    employees: { title: 'Dipendenti', desc: 'Chi ha cosa — dispositivi, postazioni software, linee mobili e documenti firmati.', bullets: ['Scheda dipendente con asset attivi e cronologia', 'Ristampa la consegna o genera un modulo di assegnazione attuale', 'Carica scansioni PDF/foto firmate nell\'archivio'], tip: 'Apri un dipendente → scheda Documenti per PDF generati e scansioni.' },
    handover: { title: 'Consegna (Zimmet)', desc: 'Carrello atomico: scegli un dipendente, aggiungi hardware e/o linee, conferma — stampa o scarica il PDF.', bullets: ['Documento unico o separato per articolo', 'Più design visivi di consegna (Terminal, Classic…)', 'Sezione di reso opzionale e anteprima di stampa modificabile'], tip: 'Scegli il design del modulo nelle Impostazioni — o cambialo nella finestra di stampa.' },
    licenses: { title: 'Software e licenze', desc: 'Pool di postazioni con assegna/revoca — consegna software accanto all\'hardware.', bullets: ['Postazioni totali vs usate, assegnazione atomica', 'Assegna dal dettaglio dipendente o dalla schermata licenze', 'Avvisi di scadenza a 30 giorni sul pannello'], tip: 'Revocare una postazione la libera subito per un altro.' },
    lines: { title: 'Linee mobili', desc: 'SIM e numeri aziendali — assegnabili come dispositivi ed elencati sui moduli di consegna.', bullets: ['Operatore, piano, seriale SIM, costo mensile', 'Assegna/riprendi con cronologia', 'Aggiungi linee libere al carrello di consegna'], tip: 'Solo le linee attive e non assegnate compaiono nel carrello.' },
    providers: { title: 'Fornitori e contratti', desc: 'Fornitori, ISP e MSP — contatti, supporto, contratti e documenti allegati.', bullets: ['Contatti primario + supporto; link http(s)', 'Contratti con durata, costo, valuta, rinnovo auto', 'PDF/fatture; scadenze ≤60 giorni'], tip: 'Valuta predefinita in Impostazioni — ogni contratto può usare USD/EUR.' },
    consumables: { title: 'Consumabili', desc: 'Toner, cavi, adattatori — livelli di scorta con avvisi minimi.', bullets: ['Traccia quantità e soglia di riordino', 'Indicatori di scorta bassa sul pannello', 'Regolazioni semplici senza etichettatura completa'], tip: 'Imposta una scorta minima così la campana ti avvisa prima dell\'esaurimento.' },
    maintenance: { title: 'Manutenzione e riparazione', desc: 'Invia un dispositivo in assistenza, aggiungi note di avanzamento, restituisci o rottama — con documenti allegati.', bullets: ['Lo stato di riparazione ripristina l\'assegnazione precedente se possibile', 'Le note finiscono nella cronologia del dispositivo', 'Allega fatture/foto al registro di riparazione'], tip: 'Avvia una riparazione dalla riga dell\'asset — non solo da questa schermata.' },
    stockcount: { title: 'Inventario', desc: 'Sessioni di inventario fisico — scansiona i codici (fotocamera o foto) e chiudi rispetto alle scorte live.', bullets: ['Apri un conteggio, scansiona da qualsiasi dispositivo connesso', 'Filtri trovato/mancante/sconosciuto alla chiusura', 'Esporta il CSV filtrato del risultato'], tip: 'Su telefono, preferisci la scansione continua con fotocamera.' },
    reports: { title: 'Report', desc: 'Report predefiniti e personalizzati — colonne, filtri, export CSV e stampa intestata.', bullets: ['Modelli pronti per le domande IT comuni', 'Crea il tuo da più fonti dati', 'Esporta CSV per Excel o stampa con il marchio'], tip: 'Usa prima i modelli — poi clona l\'idea in un report personalizzato.' },
    audit: { title: 'Registro di audit', desc: 'Chi ha cambiato cosa — eventi su asset, consegne, onboarding, impostazioni e altro.', bullets: ['Filtra per azione, attore e intervallo', 'Campi sensibili redatti', 'Visibilità Owner/Admin per compliance'], tip: 'Apri Audit dopo import o offboarding.' },
    users: { title: 'Utenti IT e sicurezza', desc: 'Invita il team con il ruolo giusto. L\'Owner controlla brand e modelli.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Disattiva account senza perdere la cronologia di audit', 'Impostazioni rafforzate: CSP, limiti di frequenza, scritture transazionali'], tip: 'Solo l\'Owner può aprire Impostazioni → design di consegna e logo.' },
  },
  pt: {
    welcome: { title: 'Bem-vindo ao IT Asset Control', desc: 'Seu espaço ITAM auto-hospedado para hardware, pessoas, documentos de entrega, licenças, linhas, reparos e inventários — com trilha de auditoria completa.', bullets: ['Tudo em um app — sem planilhas de Excel espalhadas', 'Formulários de entrega imprimíveis com vários designs', 'Funções, busca e alertas desde o primeiro dia'], tip: 'Após a configuração, use Ajuda (?) para repetir este tour ou ativar/desativar dicas.' },
    dashboard: { title: 'Painel', desc: 'Comece aqui toda manhã — KPIs, últimas entregas, avisos de fim de vida e de licenças/estoque.', bullets: ['Contagem de dispositivos por status (Em estoque, Atribuído, Reparo…)', 'Licenças a vencer e consumíveis baixos', 'Vá direto para dispositivos com ciclo de vida vencido'], tip: 'Abra Notificações (sino) para os mesmos alertas em qualquer página.' },
    hardware: { title: 'Inventário de hardware', desc: 'O registro ao vivo de cada dispositivo — notebooks, monitores, telefones, equipamentos de rede e mais.', bullets: ['Etiquetas de ativo sequenciais automáticas + etiquetas QR/código de barras', 'Filtros: status, local, categoria, ciclo de vida (EOL)', 'Devolução, reparo e etiquetas em massa — e importação Excel/CSV'], tip: 'Use o botão «Novo ativo» na barra lateral para adicionar mais rápido.' },
    network: { title: 'Rede e servidores', desc: 'Aparelhos de infra com responsável do site, rack, firmware e licenças vinculadas — separados do zimmet pessoal.', bullets: ['Categoria Network/Server com responsável (não entrega pessoal)', 'Rack, U, IP de gestão e firmware', 'Vista de topologia e relações pai/filho'], tip: 'Acompanhe switches, firewalls e servidores com responsável do site — fora do zimmet pessoal.' },
    catalog: { title: 'Catálogo de produtos', desc: 'Listas centrais que alimentam cada formulário — sem caos de marcas digitadas à mão.', bullets: ['Categorias com vida útil padrão (meses)', 'Listas de opções de CPU/RAM/Armazenamento', 'Locais e departamentos usados em todo o app'], tip: 'Atualize o catálogo primeiro para menus suspensos limpos.' },
    employees: { title: 'Funcionários', desc: 'Quem tem o quê — dispositivos, licenças de software, linhas móveis e documentos assinados.', bullets: ['Cartão do funcionário com ativos ativos e linha do tempo', 'Reimprima a entrega ou gere um formulário de atribuição atual', 'Envie digitalizações PDF/foto assinadas para o arquivo'], tip: 'Abra um funcionário → aba Documentos para PDFs gerados e digitalizações.' },
    handover: { title: 'Entrega (Zimmet)', desc: 'Cesta atômica: escolha um funcionário, adicione hardware e/ou linhas, confirme — imprima ou baixe o PDF.', bullets: ['Documento único ou separado por item', 'Vários designs visuais de entrega (Terminal, Classic…)', 'Seção de devolução opcional e pré-visualização editável'], tip: 'Escolha o design do formulário nas Configurações — ou troque na caixa de impressão.' },
    licenses: { title: 'Software e licenças', desc: 'Pools de assentos com atribuir/revogar — entrega de software ao lado do hardware.', bullets: ['Assentos totais vs usados, atribuição atômica', 'Atribua pelo detalhe do funcionário ou tela de licenças', 'Alertas de expiração de 30 dias no painel'], tip: 'Revogar um assento o libera imediatamente para outra pessoa.' },
    lines: { title: 'Linhas móveis', desc: 'SIMs e números da empresa — atribuíveis como dispositivos e listados nos formulários de entrega.', bullets: ['Operadora, plano, série do SIM, custo mensal', 'Atribua/retome com histórico', 'Adicione linhas livres à cesta de entrega'], tip: 'Apenas linhas ativas e não atribuídas aparecem na cesta.' },
    providers: { title: 'Fornecedores e contratos', desc: 'Fornecedores, ISPs e MSPs — contatos, suporte, contratos e documentos anexos.', bullets: ['Contatos principal + suporte; links http(s)', 'Contratos com prazo, custo, moeda e renovação', 'PDF/faturas; vencimentos ≤60 dias'], tip: 'Moeda padrão em Configurações — cada contrato ainda pode usar USD/EUR.' },
    consumables: { title: 'Consumíveis', desc: 'Toner, cabos, adaptadores — níveis de estoque com alertas mínimos.', bullets: ['Acompanhe quantidade e limite de reposição', 'Selos de estoque baixo no painel', 'Ajustes simples sem etiquetagem completa'], tip: 'Defina estoque mínimo para o sino avisar antes de acabar.' },
    maintenance: { title: 'Manutenção e reparo', desc: 'Envie um dispositivo para assistência, adicione notas de progresso, devolva ou descarte — com documentação anexada.', bullets: ['O estado de reparo restaura a atribuição anterior quando possível', 'As notas vão para o histórico do dispositivo', 'Anexe faturas/fotos ao registro de reparo'], tip: 'Inicie um reparo pela linha do ativo — não apenas por esta tela.' },
    stockcount: { title: 'Contagem de estoque', desc: 'Sessões de inventário físico — escaneie códigos (câmera ou foto) e feche contra o estoque ao vivo.', bullets: ['Abra uma contagem, escaneie de qualquer dispositivo conectado', 'Filtros encontrado/faltante/desconhecido ao fechar', 'Exporte o CSV filtrado do resultado'], tip: 'Em celulares, prefira a leitura contínua por câmera.' },
    reports: { title: 'Relatórios', desc: 'Relatórios predefinidos e personalizados — colunas, filtros, exportação CSV e impressão com timbre.', bullets: ['Modelos prontos para perguntas comuns de TI', 'Crie o seu a partir de várias fontes de dados', 'Exporte CSV para Excel ou imprima com a marca'], tip: 'Use primeiro os modelos — depois clone a ideia em um relatório personalizado.' },
    audit: { title: 'Registro de auditoria', desc: 'Quem alterou o quê — eventos de ativos, entregas, onboarding, configurações e mais.', bullets: ['Filtrar por ação, ator e período', 'Campos sensíveis redactados', 'Visibilidade Owner/Admin para conformidade'], tip: 'Abra Auditoria após importações ou offboarding.' },
    users: { title: 'Usuários de TI e segurança', desc: 'Convide sua equipe com a função certa. O Owner controla marca e modelos.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Desative contas sem perder o histórico de auditoria', 'Padrões reforçados: CSP, limites de taxa, gravações transacionais'], tip: 'Somente o Owner pode abrir Configurações → designs de entrega e logo.' },
  },
  nl: {
    welcome: { title: 'Welkom bij IT Asset Control', desc: 'Je zelf-gehoste ITAM-werkruimte voor hardware, personen, overdrachtsdocumenten, licenties, lijnen, reparaties en tellingen — met volledig audittraject.', bullets: ['Alles in één app — geen verspreide Excel-bestanden meer', 'Afdrukbare overdrachtsformulieren met meerdere ontwerpen', 'Rollen, zoeken en meldingen vanaf dag één'], tip: 'Gebruik na de installatie Help (?) om deze rondleiding opnieuw te bekijken of tips aan/uit te zetten.' },
    dashboard: { title: 'Dashboard', desc: 'Begin hier elke ochtend — KPI\'s, recente overdrachten, EOL-waarschuwingen en licentie-/voorraadmeldingen.', bullets: ['Aantal apparaten per status (Op voorraad, Toegewezen, Reparatie…)', 'Verlopende licenties en lage verbruiksartikelen', 'Ga direct naar verlopen levenscyclusapparaten'], tip: 'Open Meldingen (bel) voor dezelfde waarschuwingen op elke pagina.' },
    hardware: { title: 'Hardware-inventaris', desc: 'Het live register van elk apparaat — laptops, monitoren, telefoons, netwerkapparatuur en meer.', bullets: ['Automatische opeenvolgende asset-tags + QR-/barcode-labels', 'Filters: status, locatie, categorie, levenscyclus (EOL)', 'Bulk retour, reparatie, labels — en Excel/CSV-import'], tip: 'Gebruik de knop «Nieuw item» in de zijbalk voor de snelste toevoeging.' },
    network: { title: 'Netwerk & server', desc: 'Infra-apparaten met site-eigenaar, rack, firmware en gekoppelde licenties — los van persoonlijke zimmet.', bullets: ['Categorie Network/Server met verantwoordelijke (geen persoonlijke overdracht)', 'Rack, U, management-IP en firmware', 'Topologieweergave en parent/child-relaties'], tip: 'Volg switches, firewalls en servers hier met een siteverantwoordelijke — los van persoonlijke zimmet.' },
    catalog: { title: 'Productcatalogus', desc: 'Centrale lijsten die elk formulier voeden — geen chaos van vrij getypte merken.', bullets: ['Categorieën met standaard levensduur (maanden)', 'CPU-/RAM-/opslag-optielijsten', 'Locaties en afdelingen die overal in de app worden gebruikt'], tip: 'Werk eerst de catalogus bij voor schone keuzelijsten.' },
    employees: { title: 'Medewerkers', desc: 'Wie heeft wat — apparaten, softwareplaatsen, mobiele lijnen en ondertekende documenten.', bullets: ['Medewerkerkaart met actieve items en tijdlijn', 'Overdracht opnieuw afdrukken of huidig toewijzingsformulier maken', 'Ondertekende PDF-/fotoscans uploaden naar het archief'], tip: 'Open een medewerker → tabblad Documenten voor gegenereerde PDF\'s en scans.' },
    handover: { title: 'Overdracht (Zimmet)', desc: 'Atomair mandje: kies een medewerker, voeg hardware en/of lijnen toe, bevestig — afdrukken of pdf downloaden.', bullets: ['Eén of aparte documenten per item', 'Meerdere visuele overdrachtsontwerpen (Terminal, Classic…)', 'Optionele retoursectie en bewerkbaar afdrukvoorbeeld'], tip: 'Kies het formulierontwerp in Instellingen — of wissel het in het afdrukvenster.' },
    licenses: { title: 'Software en licenties', desc: 'Zetel-pools met toewijzen/intrekken — softwareoverdracht naast hardware.', bullets: ['Totaal vs gebruikte zetels, atomaire toewijzing', 'Toewijzen vanuit medewerkerdetail of licentiescherm', 'Vervalmeldingen van 30 dagen op het dashboard'], tip: 'Een zetel intrekken maakt deze direct vrij voor iemand anders.' },
    lines: { title: 'Mobiele lijnen', desc: 'Bedrijfs-simkaarten en nummers — toewijsbaar als apparaten en vermeld op overdrachtsformulieren.', bullets: ['Provider, abonnement, simkaart-serienummer, maandkosten', 'Toewijzen/terugnemen met historie', 'Vrije lijnen toevoegen aan het overdrachtsmandje'], tip: 'Alleen actieve en niet-toegewezen lijnen verschijnen in het mandje.' },
    providers: { title: 'Leveranciers & contracten', desc: 'Leveranciers, ISP’s en MSP’s — contacten, support, contracten en bijlagen.', bullets: ['Primair + support; http(s)-links', 'Contracten met looptijd, kosten, valuta, auto-verlenging', 'PDF/facturen; verval ≤60 dagen'], tip: 'Standaardvaluta in Instellingen — contracten kunnen USD/EUR gebruiken.' },
    consumables: { title: 'Verbruiksartikelen', desc: 'Toner, kabels, adapters — voorraadniveaus met minimummeldingen.', bullets: ['Volg hoeveelheid en besteldrempel', 'Waarschuwingen voor lage voorraad op het dashboard', 'Eenvoudige aanpassingen zonder volledige labeling'], tip: 'Stel een minimumvoorraad in zodat de bel je waarschuwt voordat het op is.' },
    maintenance: { title: 'Onderhoud en reparatie', desc: 'Stuur een apparaat naar reparatie, voeg voortgangsnotities toe, retourneer of sloop — met bijgevoegde documenten.', bullets: ['Reparatiestatus herstelt indien mogelijk de vorige toewijzing', 'Notities komen in de apparaatgeschiedenis', 'Voeg facturen/foto\'s toe aan het reparatielogboek'], tip: 'Start een reparatie vanaf de itemrij — niet alleen vanaf dit scherm.' },
    stockcount: { title: 'Voorraadtelling', desc: 'Fysieke inventarisatiesessies — scan barcodes (camera of foto) en sluit af tegen de live voorraad.', bullets: ['Open een telling, scan vanaf elk aangemeld apparaat', 'Gevonden-/ontbrekend-/onbekend-filters bij afsluiten', 'Exporteer de gefilterde CSV van het resultaat'], tip: 'Geef op telefoons de voorkeur aan continu camerascannen.' },
    reports: { title: 'Rapporten', desc: 'Vooraf ingestelde en aangepaste rapporten — kolommen, filters, CSV-export en briefhoofdafdruk.', bullets: ['Kant-en-klare sjablonen voor veelvoorkomende IT-vragen', 'Bouw je eigen uit meerdere gegevensbronnen', 'Exporteer CSV voor Excel of druk af met bedrijfsmerk'], tip: 'Gebruik eerst sjablonen — kloon het idee daarna in een aangepast rapport.' },
    audit: { title: 'Auditlogboek', desc: 'Wie wijzigde wat — systeemevenementen voor assets, overdrachten, onboarding, instellingen en meer.', bullets: ['Filter op actie, actor en periode', 'Gevoelige velden geredigeerd', 'Owner/Admin-zicht voor compliance'], tip: 'Open Audit na imports of offboarding.' },
    users: { title: 'IT-gebruikers en beveiliging', desc: 'Nodig je team uit met de juiste rol. De Owner beheert branding en sjablonen.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Schakel accounts uit zonder audithistorie te verliezen', 'Verharde standaarden: CSP, snelheidslimieten, transactionele schrijfacties'], tip: 'Alleen de Owner kan Instellingen → overdrachtsontwerpen en logo openen.' },
  },
  pl: {
    welcome: { title: 'Witaj w IT Asset Control', desc: 'Twoja samodzielnie hostowana przestrzeń ITAM dla sprzętu, osób, dokumentów przekazania, licencji, linii, napraw i inwentaryzacji — z pełnym śladem audytu.', bullets: ['Wszystko w jednej aplikacji — koniec z rozproszonymi arkuszami Excel', 'Drukowalne formularze przekazania w wielu wzorach', 'Role, wyszukiwanie i alerty od pierwszego dnia'], tip: 'Po konfiguracji użyj Pomocy (?), aby ponownie odtworzyć ten przewodnik lub włączyć/wyłączyć wskazówki.' },
    dashboard: { title: 'Panel', desc: 'Zaczynaj tu każdego ranka — wskaźniki, ostatnie przekazania, ostrzeżenia EOL oraz alerty licencji/zapasów.', bullets: ['Liczba urządzeń wg statusu (W magazynie, Przypisane, Naprawa…)', 'Wygasające licencje i niskie materiały eksploatacyjne', 'Przejdź od razu do urządzeń po terminie EOL'], tip: 'Otwórz Powiadomienia (dzwonek), aby zobaczyć te same alerty z każdej strony.' },
    hardware: { title: 'Inwentarz sprzętu', desc: 'Aktualny rejestr każdego urządzenia — laptopy, monitory, telefony, sprzęt sieciowy i więcej.', bullets: ['Automatyczne sekwencyjne etykiety zasobów + etykiety QR/kod kreskowy', 'Filtry: status, lokalizacja, kategoria, cykl życia (EOL)', 'Zbiorczy zwrot, naprawa, etykiety — oraz import Excel/CSV'], tip: 'Użyj przycisku „Nowy zasób" na pasku bocznym, aby dodać najszybciej.' },
    network: { title: 'Sieć i serwery', desc: 'Urządzenia infra z właścicielem lokalizacji, szafą, firmware i powiązanymi licencjami — osobno od osobistego zimmet.', bullets: ['Kategoria Network/Server z odpowiedzialnym (bez osobistego przekazania)', 'Szafa, U, IP zarządzania i firmware', 'Widok topologii oraz relacje parent/child'], tip: 'Śledź switche, firewalle i serwery z odpowiedzialnym za lokalizację — osobno od zimmet osobistego.' },
    catalog: { title: 'Katalog produktów', desc: 'Centralne listy zasilające każdy formularz — bez chaosu ręcznie wpisywanych marek.', bullets: ['Kategorie z domyślnym czasem życia (miesiące)', 'Listy opcji CPU/RAM/Dysk', 'Lokalizacje i działy używane w całej aplikacji'], tip: 'Najpierw zaktualizuj katalog, aby mieć czyste listy rozwijane.' },
    employees: { title: 'Pracownicy', desc: 'Kto co ma — urządzenia, stanowiska oprogramowania, linie komórkowe i podpisane dokumenty.', bullets: ['Karta pracownika z aktywnymi zasobami i osią czasu', 'Wydrukuj ponownie przekazanie lub wygeneruj bieżący formularz przydziału', 'Prześlij podpisane skany PDF/zdjęcia do archiwum'], tip: 'Otwórz pracownika → zakładka Dokumenty dla wygenerowanych PDF i skanów.' },
    handover: { title: 'Przekazanie (Zimmet)', desc: 'Atomowy koszyk: wybierz pracownika, dodaj sprzęt i/lub linie, potwierdź — drukuj lub pobierz PDF.', bullets: ['Jeden lub osobne dokumenty na pozycję', 'Wiele wzorów wizualnych przekazania (Terminal, Classic…)', 'Opcjonalna sekcja zwrotu i edytowalny podgląd wydruku'], tip: 'Wybierz wzór formularza w Ustawieniach — lub zmień go w oknie drukowania.' },
    licenses: { title: 'Oprogramowanie i licencje', desc: 'Pule stanowisk z przypisz/cofnij — przekazanie oprogramowania obok sprzętu.', bullets: ['Stanowiska łącznie vs użyte, atomowe przypisanie', 'Przypisz z detalu pracownika lub ekranu licencji', '30-dniowe alerty wygaśnięcia na panelu'], tip: 'Cofnięcie stanowiska natychmiast zwalnia je dla kogoś innego.' },
    lines: { title: 'Linie komórkowe', desc: 'Firmowe karty SIM i numery — przypisywalne jak urządzenia i wymienione na formularzach przekazania.', bullets: ['Operator, taryfa, numer seryjny SIM, koszt miesięczny', 'Przypisz/odbierz z historią', 'Dodaj wolne linie do koszyka przekazania'], tip: 'W koszyku pojawiają się tylko aktywne i nieprzypisane linie.' },
    providers: { title: 'Dostawcy i umowy', desc: 'Dostawcy, ISP i MSP — kontakty, wsparcie, umowy i załączniki.', bullets: ['Kontakt główny + support; linki http(s)', 'Umowy z terminem, kosztem, walutą, auto-odnowieniem', 'PDF/faktury; terminy ≤60 dni'], tip: 'Domyślna waluta w Ustawieniach — umowa może użyć USD/EUR.' },
    consumables: { title: 'Materiały eksploatacyjne', desc: 'Toner, kable, adaptery — poziomy zapasów z alertami minimalnymi.', bullets: ['Śledź ilość i próg ponownego zamówienia', 'Oznaczenia niskiego stanu na panelu', 'Proste korekty bez pełnego etykietowania'], tip: 'Ustaw minimalny stan, aby dzwonek ostrzegł przed wyczerpaniem.' },
    maintenance: { title: 'Konserwacja i naprawa', desc: 'Wyślij urządzenie do serwisu, dodaj notatki postępu, zwróć lub zezłomuj — z załączoną dokumentacją.', bullets: ['Stan naprawy przywraca poprzedni przydział, gdy to możliwe', 'Notatki trafiają do historii urządzenia', 'Załącz faktury/zdjęcia do dziennika napraw'], tip: 'Rozpocznij naprawę z wiersza zasobu — nie tylko z tego ekranu.' },
    stockcount: { title: 'Inwentaryzacja', desc: 'Sesje inwentaryzacji fizycznej — skanuj kody (aparat lub zdjęcie) i zamknij wobec bieżącego stanu.', bullets: ['Otwórz spis, skanuj z dowolnego zalogowanego urządzenia', 'Filtry znalezione/brakujące/nieznane po zamknięciu', 'Eksportuj przefiltrowany CSV wyniku'], tip: 'Na telefonach preferuj ciągłe skanowanie aparatem.' },
    reports: { title: 'Raporty', desc: 'Gotowe i niestandardowe raporty — kolumny, filtry, eksport CSV i wydruk z papierem firmowym.', bullets: ['Gotowe szablony dla typowych pytań IT', 'Zbuduj własny z wielu źródeł danych', 'Eksportuj CSV do Excela lub drukuj z marką'], tip: 'Najpierw użyj szablonów — potem sklonuj pomysł do raportu niestandardowego.' },
    audit: { title: 'Dziennik audytu', desc: 'Kto co zmienił — zdarzenia zasobów, przekazań, onboardingu, ustawień i innych.', bullets: ['Filtruj wg akcji, aktora i czasu', 'Wrażliwe pola zredagowane', 'Widoczność Owner/Admin'], tip: 'Otwórz Audyt po importach lub offboardingu.' },
    users: { title: 'Użytkownicy IT i bezpieczeństwo', desc: 'Zaproś zespół z właściwą rolą. Owner kontroluje markę i szablony.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Wyłączaj konta bez utraty historii audytu', 'Wzmocnione domyślne: CSP, limity zapytań, zapisy transakcyjne'], tip: 'Tylko Owner może otworzyć Ustawienia → wzory przekazania i logo.' },
  },
  ru: {
    welcome: { title: 'Добро пожаловать в IT Asset Control', desc: 'Ваше локальное ITAM-пространство для оборудования, сотрудников, актов передачи, лицензий, линий, ремонтов и инвентаризаций — с полным журналом аудита.', bullets: ['Всё в одном приложении — больше никаких разрозненных таблиц Excel', 'Печатные акты передачи с несколькими дизайнами', 'Роли, поиск и оповещения с первого дня'], tip: 'После настройки используйте Помощь (?), чтобы повторить тур или включить/выключить подсказки.' },
    dashboard: { title: 'Панель', desc: 'Начинайте каждое утро отсюда — KPI, последние передачи, предупреждения EOL и лицензий/запасов.', bullets: ['Количество устройств по статусу (На складе, Назначено, Ремонт…)', 'Истекающие лицензии и низкие расходники', 'Переходите сразу к устройствам с истёкшим сроком службы'], tip: 'Откройте Уведомления (колокол), чтобы видеть те же оповещения с любой страницы.' },
    hardware: { title: 'Инвентарь оборудования', desc: 'Живой реестр каждого устройства — ноутбуки, мониторы, телефоны, сетевое оборудование и другое.', bullets: ['Автоматические последовательные метки + QR/штрихкод-этикетки', 'Фильтры: статус, местоположение, категория, срок службы (EOL)', 'Массовый возврат, ремонт, этикетки — и импорт Excel/CSV'], tip: 'Используйте кнопку «Новый актив» на боковой панели для быстрого добавления.' },
    network: { title: 'Сеть и серверы', desc: 'Инфраструктура с ответственным за площадку, стойкой, прошивкой и связанными лицензиями — отдельно от личного zimmet.', bullets: ['Категория Network/Server с ответственным (не личная выдача)', 'Стойка, U, IP управления и прошивка', 'Топология и связи parent/child'], tip: 'Ведите коммутаторы, МСЭ и серверы с ответственным за площадку — отдельно от личного zimmet.' },
    catalog: { title: 'Каталог продуктов', desc: 'Центральные списки, питающие каждую форму — без хаоса вручную введённых брендов.', bullets: ['Категории со сроком службы по умолчанию (месяцы)', 'Списки вариантов CPU/RAM/накопителя', 'Локации и отделы, используемые во всём приложении'], tip: 'Сначала обновите каталог для чистых выпадающих списков.' },
    employees: { title: 'Сотрудники', desc: 'У кого что — устройства, места ПО, мобильные линии и подписанные документы.', bullets: ['Карточка сотрудника с активами и хронологией', 'Повторно печатайте передачу или создавайте текущую форму назначения', 'Загружайте подписанные PDF/фото-сканы в архив'], tip: 'Откройте сотрудника → вкладка Документы для созданных PDF и сканов.' },
    handover: { title: 'Передача (Zimmet)', desc: 'Атомарная корзина: выберите сотрудника, добавьте оборудование и/или линии, подтвердите — печать или PDF.', bullets: ['Один или отдельные документы на позицию', 'Несколько визуальных дизайнов передачи (Terminal, Classic…)', 'Опциональный раздел возврата и редактируемый предпросмотр'], tip: 'Выберите дизайн формы в Настройках — или смените его в диалоге печати.' },
    licenses: { title: 'ПО и лицензии', desc: 'Пулы мест с назначением/отзывом — передача ПО рядом с оборудованием.', bullets: ['Всего и использовано мест, атомарное назначение', 'Назначайте из карточки сотрудника или экрана лицензий', '30-дневные оповещения об истечении на панели'], tip: 'Отзыв места сразу освобождает его для другого.' },
    lines: { title: 'Мобильные линии', desc: 'Корпоративные SIM и номера — назначаются как устройства и указываются в формах передачи.', bullets: ['Оператор, тариф, серийный номер SIM, ежемесячная стоимость', 'Назначение/возврат с историей', 'Добавляйте свободные линии в корзину передачи'], tip: 'В корзине показываются только активные и неназначенные линии.' },
    providers: { title: 'Провайдеры и договоры', desc: 'Поставщики, ISP и MSP — контакты, поддержка, договоры и вложения.', bullets: ['Основной + support; ссылки http(s)', 'Договоры со сроком, суммой, валютой, автопродлением', 'PDF/счета; срок ≤60 дней'], tip: 'Валюта по умолчанию в Настройках — договор может быть в USD/EUR.' },
    consumables: { title: 'Расходные материалы', desc: 'Тонер, кабели, адаптеры — уровни запасов с оповещениями о минимуме.', bullets: ['Отслеживайте количество и порог дозаказа', 'Метки низкого запаса на панели', 'Простые корректировки без полной маркировки'], tip: 'Задайте минимальный запас, чтобы колокол предупреждал до исчерпания.' },
    maintenance: { title: 'Обслуживание и ремонт', desc: 'Отправьте устройство в сервис, добавьте заметки о ходе, верните или спишите — с приложенными документами.', bullets: ['Статус ремонта восстанавливает прежнее назначение, если возможно', 'Заметки попадают в историю устройства', 'Прикрепляйте счета/фото к журналу ремонта'], tip: 'Начинайте ремонт из строки актива — не только с этого экрана.' },
    stockcount: { title: 'Инвентаризация', desc: 'Сессии физической инвентаризации — сканируйте коды (камера или фото) и закрывайте по текущему остатку.', bullets: ['Откройте пересчёт, сканируйте с любого авторизованного устройства', 'Фильтры найдено/отсутствует/неизвестно при закрытии', 'Экспортируйте отфильтрованный CSV результата'], tip: 'На телефонах предпочитайте непрерывное сканирование камерой.' },
    reports: { title: 'Отчёты', desc: 'Готовые и настраиваемые отчёты — столбцы, фильтры, экспорт CSV и печать с фирменным бланком.', bullets: ['Готовые шаблоны для типовых ИТ-вопросов', 'Создавайте свои из нескольких источников данных', 'Экспортируйте CSV для Excel или печатайте с брендом'], tip: 'Сначала используйте шаблоны — затем клонируйте идею в свой отчёт.' },
    audit: { title: 'Журнал аудита', desc: 'Кто что изменил — события активов, выдач, онбординга, настроек и др.', bullets: ['Фильтр по действию, автору и периоду', 'Чувствительные поля скрыты', 'Видимость Owner/Admin'], tip: 'Откройте Аудит после импорта или офбординга.' },
    users: { title: 'ИТ-пользователи и безопасность', desc: 'Приглашайте команду с нужной ролью. Owner управляет брендингом и шаблонами.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'Отключайте учётные записи без потери истории аудита', 'Усиленные умолчания: CSP, лимиты запросов, транзакционные записи'], tip: 'Только Owner может открыть Настройки → дизайны передачи и логотип.' },
  },
  ar: {
    welcome: { title: 'مرحبًا بك في IT Asset Control', desc: 'مساحة ITAM ذاتية الاستضافة للأجهزة والأشخاص ومستندات التسليم والتراخيص والخطوط والإصلاحات والجرد — مع سجل تدقيق كامل.', bullets: ['كل شيء في تطبيق واحد — لا مزيد من جداول Excel المبعثرة', 'نماذج تسليم قابلة للطباعة بتصاميم متعددة', 'الأدوار والبحث والتنبيهات منذ اليوم الأول'], tip: 'بعد الإعداد، استخدم المساعدة (?) لإعادة تشغيل هذه الجولة أو تفعيل/إيقاف التلميحات.' },
    dashboard: { title: 'لوحة التحكم', desc: 'ابدأ من هنا كل صباح — المؤشرات، آخر عمليات التسليم، تنبيهات نهاية العمر والتراخيص/المخزون.', bullets: ['عدد الأجهزة حسب الحالة (في المخزون، مُسند، إصلاح…)', 'التراخيص المنتهية والمستهلكات المنخفضة', 'انتقل مباشرة إلى الأجهزة المتأخرة عن نهاية العمر'], tip: 'افتح الإشعارات (الجرس) للتنبيهات نفسها من أي صفحة.' },
    hardware: { title: 'مخزون الأجهزة', desc: 'السجل الحي لكل جهاز — حواسيب محمولة وشاشات وهواتف ومعدات شبكة والمزيد.', bullets: ['وسوم أصول تسلسلية تلقائية + ملصقات QR/باركود', 'عوامل تصفية: الحالة، الموقع، الفئة، دورة الحياة (EOL)', 'إرجاع وإصلاح وملصقات جماعية — واستيراد Excel/CSV'], tip: 'استخدم زر «أصل جديد» في الشريط الجانبي لأسرع إضافة.' },
    network: { title: 'الشبكة والخوادم', desc: 'أجهزة البنية مع مسؤول الموقع والرف والبرنامج الثابت والتراخيص المرتبطة — منفصلة عن العهدة الشخصية.', bullets: ['فئة Network/Server مع مسؤول (ليست تسليمًا شخصيًا)', 'رف ووحدة U وIP الإدارة والبرنامج الثابت', 'عرض الطوبولوجيا وعلاقات الأصل/الفرع'], tip: 'تتبّع المبدلات والجدران النارية والخوادم مع مسؤول موقع — بمعزل عن العهدة الشخصية.' },
    catalog: { title: 'كتالوج المنتجات', desc: 'قوائم مركزية تغذّي كل نموذج — دون فوضى العلامات المكتوبة يدويًا.', bullets: ['فئات بعمر افتراضي (بالأشهر)', 'قوائم خيارات المعالج/الذاكرة/التخزين', 'المواقع والأقسام المستخدمة في التطبيق'], tip: 'حدّث الكتالوج أولًا للحصول على قوائم منسدلة نظيفة.' },
    employees: { title: 'الموظفون', desc: 'من يملك ماذا — الأجهزة ومقاعد البرامج والخطوط والمستندات الموقعة.', bullets: ['بطاقة الموظف مع الأصول النشطة والخط الزمني', 'أعد طباعة التسليم أو أنشئ نموذج إسناد حالي', 'ارفع نسخ PDF/صور موقعة إلى الأرشيف'], tip: 'افتح موظفًا → علامة التبويب المستندات لملفات PDF المُنشأة والمسح الضوئي.' },
    handover: { title: 'التسليم (Zimmet)', desc: 'سلة ذرّية: اختر موظفًا، أضف أجهزة و/أو خطوطًا، أكّد — اطبع أو نزّل PDF.', bullets: ['مستند واحد أو منفصل لكل عنصر', 'تصاميم تسليم مرئية متعددة (Terminal، Classic…)', 'قسم إرجاع اختياري ومعاينة طباعة قابلة للتحرير'], tip: 'اختر تصميم النموذج في الإعدادات — أو بدّله في مربع الطباعة.' },
    licenses: { title: 'البرامج والتراخيص', desc: 'مجمعات مقاعد مع الإسناد/الإلغاء — تسليم البرامج بجانب الأجهزة.', bullets: ['إجمالي المقاعد مقابل المستخدمة، إسناد ذرّي', 'أسند من تفاصيل الموظف أو شاشة التراخيص', 'تنبيهات انتهاء خلال 30 يومًا على اللوحة'], tip: 'إلغاء مقعد يحرره فورًا لشخص آخر.' },
    lines: { title: 'الخطوط الجوالة', desc: 'شرائح وأرقام الشركة — قابلة للإسناد كالأجهزة ومدرجة في نماذج التسليم.', bullets: ['المشغّل، الباقة، الرقم التسلسلي للشريحة، التكلفة الشهرية', 'إسناد/استرجاع مع السجل', 'أضف خطوطًا حرة إلى سلة التسليم'], tip: 'تظهر في السلة الخطوط النشطة وغير المسندة فقط.' },
    providers: { title: 'الموردون والعقود', desc: 'الموردون ومزودو الخدمة — جهات اتصال ودعم وعقود ومستندات.', bullets: ['اتصال أساسي ودعم؛ روابط http(s)', 'عقود بالمدة والتكلفة والعملة والتجديد', 'PDF/فواتير؛ انتهاؤها خلال ≤60 يومًا'], tip: 'العملة الافتراضية في الإعدادات — يمكن للعقد استخدام USD/EUR.' },
    consumables: { title: 'المستهلكات', desc: 'الحبر والكابلات والمحولات — مستويات المخزون مع تنبيهات الحد الأدنى.', bullets: ['تتبّع الكمية وحد إعادة الطلب', 'شارات المخزون المنخفض على اللوحة', 'تعديلات بسيطة دون وسم كامل'], tip: 'حدد حدًا أدنى للمخزون لينبّهك الجرس قبل النفاد.' },
    maintenance: { title: 'الصيانة والإصلاح', desc: 'أرسل جهازًا للصيانة، أضف ملاحظات تقدّم، أعده أو اشطبه — مع إرفاق المستندات.', bullets: ['تعيد حالة الإصلاح الإسناد السابق عند الإمكان', 'تُسجّل الملاحظات في سجل الجهاز', 'أرفق الفواتير/الصور بسجل الإصلاح'], tip: 'ابدأ الإصلاح من صف الأصل — وليس فقط من هذه الشاشة.' },
    stockcount: { title: 'جرد المخزون', desc: 'جلسات جرد مادي — امسح الرموز (كاميرا أو صورة) وأغلق مقابل المخزون الحي.', bullets: ['افتح جردًا، امسح من أي جهاز مسجّل الدخول', 'عوامل تصفية موجود/مفقود/غير معروف عند الإغلاق', 'صدّر CSV مُصفّى للنتيجة'], tip: 'على الهواتف، يُفضّل المسح المستمر بالكاميرا.' },
    reports: { title: 'التقارير', desc: 'تقارير جاهزة ومخصصة — أعمدة وعوامل تصفية وتصدير CSV وطباعة بترويسة.', bullets: ['قوالب جاهزة للأسئلة الشائعة لتقنية المعلومات', 'أنشئ تقريرك من مصادر بيانات متعددة', 'صدّر CSV إلى Excel أو اطبع بالعلامة التجارية'], tip: 'استخدم القوالب أولًا — ثم استنسخ الفكرة في تقرير مخصص.' },
    audit: { title: 'سجل التدقيق', desc: 'من غيّر ماذا — أحداث الأصول والتسليم والتأهيل والإعدادات والمزيد.', bullets: ['تصفية حسب الإجراء والفاعل والفترة', 'حجب الحقول الحساسة', 'رؤية Owner/Admin للامتثال'], tip: 'افتح التدقيق بعد الاستيراد أو المغادرة.' },
    users: { title: 'مستخدمو تقنية المعلومات والأمان', desc: 'ادعُ فريقك بالدور المناسب. يتحكم Owner في العلامة والقوالب.', bullets: ['Owner / Admin / Helpdesk / Viewer', 'عطّل الحسابات دون فقدان سجل التدقيق', 'إعدادات معززة: CSP، حدود المعدل، كتابات معاملاتية'], tip: 'يمكن لـ Owner فقط فتح الإعدادات → تصاميم التسليم والشعار.' },
  },
  ja: {
    welcome: { title: 'IT Asset Control へようこそ', desc: 'ハードウェア、担当者、貸与書類、ライセンス、回線、修理、棚卸しのためのセルフホスト型 ITAM ワークスペース — 完全な監査証跡付き。', bullets: ['すべてが1つのアプリに — バラバラのExcelはもう不要', '複数のデザインで印刷可能な貸与書類', 'ロール・検索・アラートを初日から'], tip: 'セットアップ後は、ヘルプ (?) からこのツアーを再生したりヒントを切り替えたりできます。' },
    dashboard: { title: 'ダッシュボード', desc: '毎朝ここから — KPI、最近の貸与、EOL警告、ライセンス/在庫アラート。', bullets: ['ステータス別の資産数（在庫、割当済み、修理中…）', '期限切れ間近のライセンスと在庫僅少の消耗品', 'EOL超過の機器へ直接ジャンプ'], tip: '通知（ベル）を開くと、どのページからでも同じアラートを確認できます。' },
    hardware: { title: 'ハードウェア資産', desc: 'すべての機器のライブ台帳 — ノートPC、モニター、電話、ネットワーク機器など。', bullets: ['自動連番の資産タグ + QR/バーコードラベル', 'フィルター：ステータス、場所、カテゴリ、ライフサイクル（EOL）', '一括返却・修理・ラベル — および Excel/CSV インポート'], tip: 'サイドバーの「新規資産」ボタンで最速追加。' },
    network: { title: 'ネットワークとサーバー', desc: 'サイト責任者・ラック・ファームウェア・関連ライセンス付きのインフラ機器 — 個人貸与とは分離。', bullets: ['Network/Server カテゴリと責任者（個人貸与ではない）', 'ラック、U、管理IP、ファームウェア追跡', 'トポロジ表示と親子関係'], tip: 'スイッチ・ファイアウォール・サーバーをサイト責任者付きで管理 — 個人貸与とは別。' },
    catalog: { title: '製品カタログ', desc: 'すべてのフォームを支える中央リスト — 手入力ブランドの混乱なし。', bullets: ['既定のライフサイクル（月数）付きカテゴリ', 'CPU/RAM/ストレージの選択肢リスト', 'アプリ全体で使う場所と部署'], tip: 'まずカタログを更新して、きれいなドロップダウンに。' },
    employees: { title: '従業員', desc: '誰が何を保有 — 機器、ソフトウェア席、モバイル回線、署名済み書類。', bullets: ['有効資産と履歴タイムライン付きの従業員カード', '貸与を再印刷、または現在の割当書類を生成', '署名済み PDF/写真スキャンをアーカイブへアップロード'], tip: '従業員を開く → 書類タブで生成PDFとスキャンを確認。' },
    handover: { title: '貸与 (Zimmet)', desc: 'アトミックなカゴ：従業員を選び、ハードや回線を追加、確定 — 印刷またはPDFダウンロード。', bullets: ['項目ごとに単一または個別の書類', '複数のビジュアル貸与デザイン（Terminal、Classic…）', '任意の返却セクションと編集可能な印刷プレビュー'], tip: 'フォームデザインは設定で選択 — または印刷ダイアログで切替。' },
    licenses: { title: 'ソフトウェアとライセンス', desc: '席プールで割当/取消 — ハードと並ぶソフト貸与。', bullets: ['総席数と使用席数、アトミックな割当', '従業員詳細またはライセンス画面から割当', 'ダッシュボードに30日前の期限アラート'], tip: '席を取り消すと即座に他の人へ解放されます。' },
    lines: { title: 'モバイル回線', desc: '会社のSIMと番号 — 機器のように割当でき、貸与書類に記載。', bullets: ['通信事業者、プラン、SIMシリアル、月額費用', '履歴付きで割当/回収', '空き回線を貸与カゴに追加'], tip: 'カゴには有効かつ未割当の回線のみ表示されます。' },
    providers: { title: 'プロバイダーと契約', desc: 'ベンダー・ISP・MSP — 連絡先、サポート、契約、添付書類。', bullets: ['主担当+サポート；http(s)リンク', '期間・金額・通貨・自動更新の契約', 'PDF/請求書；≤60日の期限'], tip: 'デフォルト通貨は設定 — 契約ごとにUSD/EURも可。' },
    consumables: { title: '消耗品', desc: 'トナー、ケーブル、アダプター — 最小アラート付きの在庫レベル。', bullets: ['数量と再発注しきい値を追跡', 'ダッシュボードの在庫僅少バッジ', '完全なタグ付けなしの簡単な調整'], tip: '最小在庫を設定すると、切れる前にベルが警告します。' },
    maintenance: { title: '保守と修理', desc: '機器を修理に出し、進捗メモを追加、返却または廃棄 — 書類添付付き。', bullets: ['修理状態は可能なら以前の割当を復元', 'メモは機器履歴に記録', '請求書/写真を修理ログに添付'], tip: '修理は資産の行から開始 — この画面だけではありません。' },
    stockcount: { title: '棚卸し', desc: '実地棚卸しセッション — バーコードをスキャン（カメラまたは写真）し、ライブ在庫に対して締め。', bullets: ['棚卸しを開き、サインイン済みの任意の端末からスキャン', '締め後に 発見/不足/不明 フィルター', '結果の絞り込みCSVをエクスポート'], tip: 'スマホでは連続カメラスキャンを推奨。' },
    reports: { title: 'レポート', desc: 'プリセットとカスタムのレポート — 列、フィルター、CSVエクスポート、レターヘッド印刷。', bullets: ['一般的なIT課題向けの既製プリセット', '複数のデータソースから自作', 'Excel用にCSV出力、または会社ブランドで印刷'], tip: 'まずプリセットを使用 — その後アイデアをカスタムレポートに複製。' },
    audit: { title: '監査ログ', desc: '誰が何を変更したか — 資産・貸与・オンボード・設定などのイベント。', bullets: ['操作・実行者・期間で絞り込み', '機密フィールドは伏字', 'Owner/Admin向けの可視化'], tip: 'インポートやオフボード後に監査を確認。' },
    users: { title: 'ITユーザーとセキュリティ', desc: '適切なロールでチームを招待。Owner がブランドとテンプレートを管理。', bullets: ['Owner / Admin / Helpdesk / Viewer', '監査履歴を失わずにアカウントを無効化', '強化された既定：CSP、レート制限、トランザクション書き込み'], tip: 'Owner のみが 設定 → 貸与デザインとロゴ を開けます。' },
  },
};

/** Resolve an OB_TOUR item in the active language (localized overrides, else English). */
function obItem(s) {
  const lang = (typeof i18nLang === 'function') ? i18nLang() : 'en';
  const map = OB_TOUR_I18N[lang];
  const loc = map && map[s.id];
  return loc ? { ...s, ...loc } : s;
}

function obYoutubeEmbed(url) {
  try {
    const u = new URL(url);
    let id = '';
    if (u.hostname.includes('youtu.be')) id = u.pathname.replace(/^\//, '');
    else id = u.searchParams.get('v') || '';
    if (!id) return null;
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0`;
  } catch { return null; }
}

function obDemoReelHtml() {
  return `
    <div class="ob-demo-reel" aria-hidden="true">
      <div class="ob-demo-stage">
        <div class="ob-demo-scene s1">
          <div class="ob-demo-tag">HW-1042</div>
          <div class="ob-demo-copy"><b>${esc(t('ob.demo.hwTitle'))}</b><span>${esc(t('ob.demo.hwSub'))}</span></div>
        </div>
        <div class="ob-demo-scene s2">
          <div class="ob-demo-avatar"></div>
          <div class="ob-demo-copy"><b>${esc(t('ob.demo.peopleTitle'))}</b><span>${esc(t('ob.demo.peopleSub'))}</span></div>
        </div>
        <div class="ob-demo-scene s3">
          <div class="ob-demo-doc"><i></i><i></i><i></i></div>
          <div class="ob-demo-copy"><b>${esc(t('ob.demo.zimmetTitle'))}</b><span>${esc(t('ob.demo.zimmetSub'))}</span></div>
        </div>
        <div class="ob-demo-scene s4">
          <div class="ob-demo-kpi">12 / 20</div>
          <div class="ob-demo-copy"><b>${esc(t('ob.demo.licTitle'))}</b><span>${esc(t('ob.demo.licSub'))}</span></div>
        </div>
      </div>
      <div class="ob-demo-dots"><i class="on"></i><i></i><i></i><i></i></div>
    </div>`;
}

function obHowtoMediaHtml() {
  const custom = (typeof AppConfig !== 'undefined' && AppConfig.onboardingVideoUrl)
    ? String(AppConfig.onboardingVideoUrl).trim()
    : '';
  const yt = custom ? obYoutubeEmbed(custom) : null;
  if (yt) {
    return `
      <div class="ob-howto">
        <div class="ob-howto-frame">
          <iframe title="Product walkthrough" src="${esc(yt)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>
        </div>
        <div class="ob-preview-caption">${esc(t('ob.videoCaption'))}</div>
      </div>`;
  }
  const src = custom || '';
  return `
    <div class="ob-howto">
      <div class="ob-howto-video-wrap hidden" data-ob-video>
        <video class="ob-howto-video" controls playsinline preload="metadata"
          ${src ? `src="${esc(src)}"` : ''}
          data-fallbacks="/media/how-it-works.webm,/media/how-it-works.mp4"></video>
      </div>
      <div class="ob-howto-fallback" data-ob-reel>
        ${obDemoReelHtml()}
      </div>
      <div class="ob-preview-caption">${esc(t('ob.videoCaption'))}</div>
    </div>`;
}

function mountObHowtoMedia(root) {
  const wrap = root && root.querySelector('[data-ob-video]');
  const reel = root && root.querySelector('[data-ob-reel]');
  const video = wrap && wrap.querySelector('video');
  if (!video || !wrap) return;

  const showVideo = () => {
    wrap.classList.remove('hidden');
    if (reel) reel.classList.add('hidden');
  };
  const showReel = () => {
    wrap.classList.add('hidden');
    video.removeAttribute('src');
    try { video.load(); } catch { /* ignore */ }
    if (reel) reel.classList.remove('hidden');
  };

  const custom = (typeof AppConfig !== 'undefined' && AppConfig.onboardingVideoUrl)
    ? String(AppConfig.onboardingVideoUrl).trim()
    : '';
  if (custom && !obYoutubeEmbed(custom)) {
    video.addEventListener('loadeddata', showVideo, { once: true });
    video.addEventListener('error', showReel, { once: true });
    return;
  }
  if (custom) return; // YouTube iframe already rendered

  const fallbacks = String(video.dataset.fallbacks || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let i = 0;
  const tryNext = () => {
    if (i >= fallbacks.length) { showReel(); return; }
    const url = fallbacks[i++];
    fetch(url, { method: 'HEAD' }).then((r) => {
      const ct = String(r.headers.get('content-type') || '').toLowerCase();
      // Missing files fall through to SPA index.html (200) — require video/*.
      if (r.ok && ct.startsWith('video/')) {
        video.src = url;
        showVideo();
      } else tryNext();
    }).catch(tryNext);
  };
  tryNext();
}

function obPreviewHtml(kind) {
  const shell = (main, extraClass = '') => `
    <div class="ob-mock ${extraClass}" aria-hidden="true">
      <div class="ob-mock-side">
        <div class="ob-mock-logo"></div>
        <i></i><i></i><i class="on"></i><i></i><i></i><i></i>
      </div>
      <div class="ob-mock-main">${main}</div>
    </div>`;

  const kpi = (label, val, tone = '') =>
    `<div class="ob-kpi ${tone}"><span>${esc(label)}</span><strong>${esc(val)}</strong></div>`;
  const row = (a, b, c, tone = '') =>
    `<div class="ob-tr ${tone}"><span>${esc(a)}</span><span>${esc(b)}</span><em>${esc(c)}</em></div>`;
  const chip = (txt, on = false) =>
    `<span class="ob-chip ${on ? 'on' : ''}">${esc(txt)}</span>`;

  const map = {
    welcome: `
      <div class="ob-mock-hero rich">
        <strong>IT Asset Control Pro</strong>
        <span>${esc(t('ob.mock.tagline'))}</span>
      </div>
      <div class="ob-mod-map">
        <span><i class="ms">devices</i> ${esc(t('ob.mock.hardware'))}</span>
        <span><i class="ms">badge</i> ${esc(t('ob.mock.people'))}</span>
        <span><i class="ms">assignment_turned_in</i> ${esc(t('ob.mock.handover'))}</span>
        <span><i class="ms">workspace_premium</i> ${esc(t('ob.mock.licenses'))}</span>
        <span><i class="ms">dns</i> ${esc(t('ob.mock.network'))}</span>
        <span><i class="ms">apartment</i> ${esc(t('ob.mock.vendors'))}</span>
        <span><i class="ms">fact_check</i> ${esc(t('ob.mock.counts'))}</span>
        <span><i class="ms">history</i> ${esc(t('ob.mock.audit'))}</span>
      </div>`,
    howto: null, // rendered via obHowtoMediaHtml
    dashboard: `
      <div class="ob-mock-kpis rich">
        ${kpi(t('ob.mock.inStock'), '48')}
        ${kpi(t('common.assigned'), '312')}
        ${kpi(t('ob.mock.repair'), '7', 'warn')}
        ${kpi(t('ob.mock.licenses'), '3⚠', 'warn')}
      </div>
      ${row('EOL soon', '14 laptops', 'Review')}
      ${row('Onboard due', 'Ayşe Yılmaz', 'Today', 'hi')}
      <div class="ob-mock-alert rich">⚠ Low stock · HDMI adapters (2 left)</div>`,
    hardware: `
      <div class="ob-mock-toolbar rich">
        ${chip('All', true)}${chip('In Stock')}${chip('Assigned')}${chip('Reserved')}
      </div>
      ${row('HW-1042', 'MacBook Pro 14"', 'In Stock')}
      ${row('HW-1043', 'Dell U2723QE', 'Assigned', 'hi')}
      ${row('HW-0981', 'iPhone 15', 'Repair', 'warn')}
      ${row('HW-1100', 'ThinkPad T14', 'Reserved')}`,
    network: `
      <div class="ob-mock-toolbar rich">${chip('Topology', true)}${chip('Racks')}</div>
      <div class="ob-topo">
        <b>Core SW</b><b>Firewall</b><b>Rack A / U12</b>
      </div>
      ${row('NW-021', 'Cisco C9300', '10.0.0.1')}
      ${row('SV-004', 'Dell R750', 'Firmware OK')}`,
    catalog: `
      <div class="ob-mock-grid rich">
        <b>Categories<small>Lifecycle months</small></b>
        <b>CPU / RAM<small>Dropdown lists</small></b>
        <b>Locations<small>HQ · Branch</small></b>
        <b>Departments<small>IT · Sales</small></b>
      </div>
      ${row('Laptop', '36 mo default', 'Active')}`,
    employees: `
      <div class="ob-mock-person rich">
        <span></span>
        <div><b>Ayşe Yılmaz</b><i>IT · Start Mon</i></div>
        <em>Onboard</em>
      </div>
      <div class="ob-mock-tabs rich">${chip('Assets', true)}${chip('Licenses')}${chip('Lines')}</div>
      ${row('HW-1043', 'Dell monitor', 'Assigned')}
      ${row('LC-MS365', 'E3 seat', 'Active')}`,
    handover: `
      <div class="ob-mock-split rich">
        <div>
          ${row('Employee', 'Ayşe Yılmaz', 'IT')}
          ${row('Add', 'HW-1042', '+')}
          ${row('Add', '0532…91', 'SIM')}
        </div>
        <div class="ob-mock-basket rich">
          <b>Basket · 2 items</b>
          <i>MacBook Pro 14"</i>
          <i>Turkcell business line</i>
          <em>Confirm &amp; print</em>
        </div>
      </div>`,
    licenses: `
      <div class="ob-mock-toolbar rich">${chip('Pools', true)}${chip('Expiring')}</div>
      <div class="ob-mock-seats rich">
        <b><span>M365 E3</span><strong>47 / 50</strong></b>
        <b><span>Adobe CC</span><strong>12 / 15</strong></b>
        <b class="warn"><span>VPN</span><strong>exp 12d</strong></b>
      </div>`,
    lines: `
      ${row('0532 111 22 33', 'Turkcell · Flex', 'Free')}
      ${row('0533 444 55 66', 'Vodafone · Pro', 'Assigned', 'hi')}
      ${row('0535 777 88 99', 'Türk Telekom', 'Reserved')}`,
    providers: `
      <div class="ob-mock-tabs rich">${chip('Vendors', true)}${chip('Contracts')}</div>
      <div class="ob-mock-person rich">
        <span></span>
        <div><b>Acme Cloud MSP</b><i>support@acme.example</i></div>
      </div>
      ${row('ISP uplink', '₺12.400 / mo', 'Renew 45d', 'warn')}
      ${row('Helpdesk SLA', 'USD 2.100', 'Auto-renew')}`,
    consumables: `
      <div class="ob-mock-kpis rich small">
        ${kpi('SKUs', '28')}
        ${kpi('Low', '3', 'warn')}
      </div>
      ${row('Toner 83A', '4 left', 'Min 5', 'warn')}
      ${row('HDMI 2m', '22', 'OK')}`,
    maintenance: `
      ${row('HW-0981', 'iPhone 15', 'In repair', 'warn')}
      <div class="ob-mock-note rich">Screen replacement · quote ₺3.200 · parts ordered</div>
      ${row('Attach', 'invoice.pdf', 'Add note')}`,
    stockcount: `
      <div class="ob-mock-scan rich"><span>Scan barcode / QR</span></div>
      <div class="ob-mock-chips rich">${chip('Found 86', true)}${chip('Missing 4')}${chip('Unknown 1')}</div>
      ${row('HW-1100', 'Found', 'Cam')}`,
    reports: `
      <div class="ob-mock-grid rich">
        <b>Assigned by dept</b>
        <b>EOL next 90d</b>
        <b>License usage</b>
        <b>Custom…</b>
      </div>
      ${row('Export', 'CSV · Letterhead print', 'Go')}`,
    audit: `
      <div class="ob-mock-toolbar rich">${chip('All', true)}${chip('Handovers')}${chip('Settings')}</div>
      ${row('14:02', 'zimmet.complete', 'ayşe@…')}
      ${row('13:41', 'asset.update', 'admin@…')}
      ${row('11:05', 'onboard.schedule', 'admin@…')}`,
    integrations: `
      <div class="ob-mock-grid rich">
        <b>Webhooks<small>Asset events</small></b>
        <b>Custom fields<small>project_alfa</small></b>
        <b>SMTP digest<small>Daily alerts</small></b>
        <b>Install sync<small>SAM seats</small></b>
      </div>
      ${row('Hook', 'https://hooks…/itacm', 'Active')}`,
    users: `
      <div class="ob-mock-person rich"><span></span><div><b>Owner</b><i>Full branding + security</i></div></div>
      <div class="ob-mock-person rich"><span></span><div><b>Helpdesk</b><i>Handovers · repairs</i></div></div>
      <div class="ob-mock-person rich"><span></span><div><b>Viewer</b><i>Read-only inventory</i></div></div>`,
  };

  if (kind === 'howto') return obHowtoMediaHtml();
  return shell(map[kind] || map.welcome, kind === 'welcome' ? 'ob-mock-welcome' : '');
}

let obStep = 0;                 // setup step: 0 company · 1 handover design · 2 owner
let obPhase = 'choice';         // 'choice' -> 'tour' | 'migrate' -> 'setup'
let obTourIdx = 0;              // index into OB_TOUR while in the tour phase
const OB_SETUP_STEPS = 3;

/**
 * Logical sections of the product tour — index ranges into OB_TOUR, so the 18
 * features read as a story (start → what you track → who gets it → where it
 * comes from → keeping it running → proving it) instead of a flat list.
 * Keep the ranges in sync with OB_TOUR's order.
 */
const OB_TOUR_GROUPS = [
  { label: 'ob.grpStart', from: 0, to: 2 },      // welcome · in action · dashboard
  { label: 'ob.grpInventory', from: 3, to: 5 },  // hardware · network & server · catalog
  { label: 'ob.grpPeople', from: 6, to: 9 },     // employees · handover · licenses · lines
  { label: 'ob.grpSupply', from: 10, to: 11 },   // providers & contracts · consumables
  { label: 'ob.grpOps', from: 12, to: 13 },      // maintenance · stock count
  { label: 'ob.grpGov', from: 14, to: 17 },      // reports · audit · integrations · users
];
const obGroupOf = (i) => OB_TOUR_GROUPS.find((g) => i >= g.from && i <= g.to) || OB_TOUR_GROUPS[0];

/**
 * Tour slides backed by a real UI screenshot at /media/tour/<id>.webp (1760×1011,
 * the app's content column with the sidebar clipped off so it reads near 1:1).
 * Slides not listed here (welcome, howto) keep the drawn preview instead.
 */
const OB_SHOTS = new Set([
  'dashboard', 'hardware', 'network', 'catalog', 'employees', 'handover', 'licenses',
  'lines', 'providers', 'consumables', 'maintenance', 'stockcount', 'reports', 'audit',
  'integrations', 'users',
]);

/**
 * Languages we actually ship shots for, under /media/tour/<lang>/. Everything else
 * shows the English set — which is honest rather than lazy: only ~13% of the visible
 * text on these module pages is translated today, so a localized shot would be ~87%
 * identical and cost 16 more images per language. Once a module's UI is genuinely
 * translated, capture that language and add the code here.
 */
const OB_SHOT_LANGS = new Set(['en']);

/**
 * Numbered markers pinned onto those screenshots, keyed by slide id.
 * `b` is the 1-based bullet the marker explains; x/y are percentages of the image,
 * read off each module's real DOM rather than eyeballed. A bullet describing something
 * the shot doesn't show simply gets no marker.
 * If a module's layout changes, re-run the capture + anchor scripts and update these.
 */
const OB_HOTSPOTS = {
  dashboard: [{ b: 1, x: 17.6, y: 41.4 }, { b: 3, x: 71.5, y: 48.7 }],
  hardware: [{ b: 1, x: 11.1, y: 90.2 }, { b: 2, x: 33.5, y: 66 }],
  network: [{ b: 1, x: 67.5, y: 87 }, { b: 2, x: 38.5, y: 87 }, { b: 3, x: 16, y: 57 }],
  catalog: [{ b: 1, x: 64, y: 47.6 }],
  employees: [{ b: 1, x: 13.6, y: 39.3 }, { b: 3, x: 89.4, y: 75.8 }],
  handover: [{ b: 1, x: 77.4, y: 96.2 }, { b: 2, x: 28.7, y: 49.7 }, { b: 3, x: 77.4, y: 52.9 }],
  licenses: [{ b: 1, x: 43.4, y: 43.2 }, { b: 2, x: 89.8, y: 43 }, { b: 3, x: 60.6, y: 43 }],
  lines: [{ b: 1, x: 86, y: 36.9 }, { b: 2, x: 89, y: 73.5 }],
  providers: [{ b: 1, x: 13.8, y: 69.1 }, { b: 2, x: 13.6, y: 39.3 }],
  consumables: [{ b: 1, x: 42.5, y: 39.6 }, { b: 2, x: 63.9, y: 49.4 }, { b: 3, x: 92.8, y: 39.6 }],
  maintenance: [{ b: 1, x: 19, y: 47.9 }, { b: 2, x: 88.6, y: 47.9 }],
  stockcount: [{ b: 1, x: 14.9, y: 43.5 }, { b: 2, x: 91.7, y: 43.5 }],
  reports: [{ b: 1, x: 13.8, y: 87.8 }, { b: 2, x: 26.5, y: 59.8 }, { b: 3, x: 13.8, y: 40.1 }],
  audit: [{ b: 1, x: 50, y: 33.8 }, { b: 2, x: 41.5, y: 56.1 }],
  integrations: [{ b: 1, x: 9, y: 23.8 }, { b: 2, x: 26.8, y: 57.5 }],
  users: [{ b: 1, x: 17.8, y: 43.3 }],
};

/** Validate the current setup step's fields; on failure show an inline error + focus. */
function validateObStep(step) {
  const err = $('#onboarding-error');
  const f = $('#onboarding-form').elements;
  const fail = (msg, el) => {
    if (err) { err.textContent = msg; err.classList.remove('hidden'); }
    if (el) { try { el.focus(); } catch (e) { /* ignore */ } }
    return false;
  };
  if (err) err.classList.add('hidden');
  if (step === 0) {
    if (!f.companyName.value.trim()) return fail('Company name is required.', f.companyName);
    if (f.assetTagPrefix) {
      const p = String(f.assetTagPrefix.value || '').trim().replace(/[^A-Za-z0-9]/g, '');
      if (p && (p.length < 1 || p.length > 12)) {
        return fail('Asset tag prefix must be 1–12 letters or digits.', f.assetTagPrefix);
      }
    }
  } else if (step === 2) {
    if (!f.adminUsername.value.trim()) return fail('Display name is required.', f.adminUsername);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.adminEmail.value.trim())) return fail('A valid email address is required.', f.adminEmail);
    if ((f.adminPassword.value || '').length < 8) return fail('Password must be at least 8 characters.', f.adminPassword);
    if (!obSetupToken && !(f.setupToken && f.setupToken.value.trim())) {
      const wrap = $('#ob-setup-key-wrap');
      if (wrap) wrap.classList.remove('hidden');
      if (f.setupToken) f.setupToken.required = true;
      return fail(
        'Setup key is required — open from this host, or paste it from the server logs.',
        f.setupToken
      );
    }
  }
  return true;
}

/** Highlight the left step rail: choice → tour → setup (or migrate). */
function setObIndicator() {
  const scr = $('#onboarding-screen'); if (!scr) return;
  const pastChoice = obPhase === 'tour' || obPhase === 'setup' || obPhase === 'migrate';
  const pastTour = obPhase === 'setup';
  scr.querySelectorAll('#onb-steps li').forEach((li) => {
    const nav = li.dataset.nav;
    if (nav === 'choice') {
      li.classList.toggle('on', obPhase === 'choice');
      li.classList.toggle('done', pastChoice);
    } else if (nav === 'tour') {
      li.classList.toggle('on', obPhase === 'tour');
      li.classList.toggle('done', pastTour || obPhase === 'migrate');
      li.classList.toggle('hidden', obPhase === 'migrate');
    } else {
      const i = Number(li.dataset.step);
      li.classList.toggle('on', obPhase === 'setup' && i === obStep);
      li.classList.toggle('done', obPhase === 'setup' && i < obStep);
      li.classList.toggle('hidden', obPhase === 'migrate' || obPhase === 'choice');
    }
  });
}


/**
 * Screenshot-led slide: the real UI is the hero and numbered markers pin each bullet
 * to the spot in the app it talks about, so the words and the picture teach the same
 * thing. A bullet whose subject isn't visible in the shot stays unnumbered.
 */
function obShotSlideHtml(s, badge) {
  const uiLang = (typeof i18nLang === 'function') ? i18nLang() : 'en';
  const lang = OB_SHOT_LANGS.has(uiLang) ? uiLang : 'en';
  const spots = OB_HOTSPOTS[s.id] || [];
  const numOf = (bulletNo) => {
    const k = spots.findIndex((h) => h.b === bulletNo);
    return k < 0 ? 0 : k + 1;
  };
  const pins = spots
    .map((h, k) => `<span class="obs-pin" style="left:${h.x}%; top:${h.y}%">${k + 1}</span>`)
    .join('');
  const legend = s.bullets.map((b, i) => {
    const n = numOf(i + 1);
    const mark = n ? `<span class="obs-num">${n}</span>` : '<span class="obs-dot"></span>';
    return `<li>${mark}<span>${esc(b)}</span></li>`;
  }).join('');
  return `
    <div class="ob-slide ob-slide-shot onb-anim">
      <div class="obs-head">
        ${badge}
        <h2 class="ob-slide-title">${esc(s.title)}</h2>
        <p class="ob-slide-desc">${esc(s.desc)}</p>
      </div>
      <figure class="obs-figure">
        <img class="obs-img" src="/media/tour/${encodeURIComponent(lang)}/${encodeURIComponent(s.preview)}.webp"
             data-shot="${esc(s.preview)}" alt=""
             width="1320" height="758" fetchpriority="high" decoding="async">
        ${pins}
      </figure>
      <ul class="obs-legend">${legend}</ul>
      ${s.tip ? `<div class="ob-tip-callout"><span class="ms">lightbulb</span> ${esc(s.tip)}</div>` : ''}
    </div>`;
}

/** Product-tour slide — reuses OB_TOUR content + the feature preview visuals. */
function renderObTourSlide() {
  const host = $('#ob-tour');
  const form = $('#onboarding-form');
  if (!host || !form) return;
  obTourIdx = Math.max(0, Math.min(OB_TOUR.length - 1, obTourIdx));
  host.classList.remove('hidden');
  form.classList.add('hidden');
  const skip = $('#onb-skip'); if (skip) skip.classList.remove('hidden');
  const s = obItem(OB_TOUR[obTourIdx]);
  const grp = obGroupOf(obTourIdx);
  const badge = `<span class="ob-slide-badge"><span class="ms ms-sm">${s.icon}</span> ${esc(t(grp.label))} · ${obTourIdx - grp.from + 1}/${grp.to - grp.from + 1}</span>`;
  host.innerHTML = OB_SHOTS.has(s.preview)
    ? obShotSlideHtml(s, badge)
    : `
    <div class="ob-slide ob-slide-rich onb-anim">
      ${badge}
      <div class="ob-slide-grid">
        <div>
          <h2 class="ob-slide-title">${esc(s.title)}</h2>
          <p class="ob-slide-desc">${esc(s.desc)}</p>
          <ul class="ob-bullets">${s.bullets.map((b) => `<li><span class="ms">check_circle</span> ${esc(b)}</li>`).join('')}</ul>
          ${s.tip ? `<div class="ob-tip-callout"><span class="ms">lightbulb</span> ${esc(s.tip)}</div>` : ''}
        </div>
        <div class="ob-preview-wrap">${obPreviewHtml(s.preview)}${s.preview !== 'howto' ? `<div class="ob-preview-caption">${esc(t('ob.preview'))}</div>` : ''}</div>
      </div>
    </div>`;
  mountObHowtoMedia(host);
  // Shots are captured per language; if one is missing, show the English set rather
  // than an empty frame. CSP forbids inline handlers, so wire it here.
  const shotImg = host.querySelector('.obs-img');
  if (shotImg) {
    shotImg.addEventListener('error', () => {
      if (shotImg.dataset.fellBack) return;
      shotImg.dataset.fellBack = '1';
      shotImg.src = `/media/tour/en/${encodeURIComponent(shotImg.dataset.shot)}.webp`;
    }, { once: true });
  }
  const back = $('#ob-form-back'); if (back) back.style.visibility = obTourIdx === 0 ? 'hidden' : '';
  const next = $('#onb-next'); if (next) next.classList.remove('hidden');
  const done = $('#onboarding-btn'); if (done) done.classList.add('hidden');
  const bar = $('#ob-bar'); if (bar) bar.style.width = `${(obTourIdx / Math.max(1, OB_TOUR.length - 1)) * 45}%`;
  const lbl = $('#ob-step-label'); if (lbl) lbl.textContent = `${t('ob.tourNav')} ${obTourIdx + 1}/${OB_TOUR.length}`;

  // Left rail: every feature in the tour — shows progress and jumps straight to one.
  const rail = $('#onb-tour-rail');
  if (rail) {
    rail.classList.remove('hidden');
    rail.innerHTML = OB_TOUR_GROUPS.map((g) => `
      <div class="onb-rail-group">${esc(t(g.label))}</div>
      ${OB_TOUR.slice(g.from, g.to + 1).map((raw, k) => {
        const i = g.from + k;
        const it = obItem(raw);
        return `<button type="button" class="onb-rail-item ${i === obTourIdx ? 'on' : ''}${i < obTourIdx ? ' done' : ''}" data-tour="${i}">
          <span class="ms">${it.icon}</span><span class="onb-rail-text">${esc(it.title)}</span></button>`;
      }).join('')}`).join('');
    rail.querySelectorAll('[data-tour]').forEach((b) => {
      b.addEventListener('click', () => { obTourIdx = Number(b.dataset.tour); renderTour(); });
    });
    const active = rail.querySelector('.onb-rail-item.on');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }
  const asideBody = $('.onb-aside-body'); if (asideBody) asideBody.classList.add('hidden');
  setObIndicator();
}

/** Setup step — company / handover design / owner account. */
function renderObSetupStep() {
  const host = $('#ob-tour');
  const form = $('#onboarding-form');
  if (!form) return;
  if (host) host.classList.add('hidden');
  form.classList.remove('hidden');
  const skip = $('#onb-skip'); if (skip) skip.classList.add('hidden');
  obStep = Math.max(0, Math.min(OB_SETUP_STEPS - 1, obStep));
  form.querySelectorAll('.onb-step').forEach((s) => {
    const on = Number(s.dataset.step) === obStep;
    s.classList.toggle('hidden', !on);
    if (on) { s.classList.remove('onb-anim'); void s.offsetWidth; s.classList.add('onb-anim'); }
  });
  const bar = $('#ob-bar'); if (bar) bar.style.width = `${45 + (obStep / (OB_SETUP_STEPS - 1)) * 55}%`;
  const lbl = $('#ob-step-label'); if (lbl) lbl.textContent = `${obStep + 1} / ${OB_SETUP_STEPS}`;
  const back = $('#ob-form-back'); if (back) back.style.visibility = '';
  const last = obStep === OB_SETUP_STEPS - 1;
  const next = $('#onb-next'); if (next) next.classList.toggle('hidden', last);
  const done = $('#onboarding-btn'); if (done) done.classList.toggle('hidden', !last);
  if (obStep === 1) { renderObTplCards(); renderObTplOptions(); }
  const rail = $('#onb-tour-rail'); if (rail) rail.classList.add('hidden');
  const asideBody = $('.onb-aside-body'); if (asideBody) asideBody.classList.remove('hidden');
  setObIndicator();
  const focusable = form.querySelector(`.onb-step[data-step="${obStep}"] input:not([type=file]), .onb-step[data-step="${obStep}"] select`);
  if (focusable) setTimeout(() => { try { focusable.focus(); } catch (e) { /* ignore */ } }, 90);
}

/** Choice screen: new workspace vs migrate from another server. */
function renderObChoice() {
  const host = $('#ob-tour');
  const form = $('#onboarding-form');
  if (!host) return;
  host.classList.remove('hidden');
  if (form) form.classList.add('hidden');
  const skip = $('#onb-skip'); if (skip) skip.classList.add('hidden');
  const next = $('#onb-next'); if (next) next.classList.add('hidden');
  const done = $('#onboarding-btn'); if (done) done.classList.add('hidden');
  const back = $('#ob-form-back'); if (back) back.style.visibility = 'hidden';
  const rail = $('#onb-tour-rail'); if (rail) rail.classList.add('hidden');
  const asideBody = $('.onb-aside-body'); if (asideBody) asideBody.classList.remove('hidden');
  const bar = $('#ob-bar'); if (bar) bar.style.width = '5%';
  const lbl = $('#ob-step-label'); if (lbl) lbl.textContent = t('ob.choiceNav');
  host.innerHTML = `
    <div class="ob-slide onb-anim">
      <span class="ob-slide-badge"><span class="ms ms-sm">fork_right</span> ${esc(t('ob.choiceNav'))}</span>
      <h2 class="ob-slide-title">${esc(t('ob.choiceTitle'))}</h2>
      <p class="ob-slide-desc">${esc(t('ob.choiceDesc'))}</p>
      <div class="ob-choice-grid" style="display:grid;gap:12px;margin-top:20px;max-width:520px">
        <button type="button" class="btn btn-primary" id="ob-choice-new" style="justify-content:flex-start;padding:14px 18px;text-align:left">
          <span class="ms">rocket_launch</span>
          <span style="display:flex;flex-direction:column;align-items:flex-start;margin-left:8px">
            <strong>${esc(t('ob.choiceNew'))}</strong>
            <span style="font-weight:400;font-size:12px;line-height:1.35;margin-top:2px;color:rgba(255,255,255,.88)">${esc(t('ob.choiceNewHint'))}</span>
          </span>
        </button>
        <button type="button" class="btn btn-outline" id="ob-choice-migrate" style="justify-content:flex-start;padding:14px 18px;text-align:left">
          <span class="ms">cloud_download</span>
          <span style="display:flex;flex-direction:column;align-items:flex-start;margin-left:8px">
            <strong>${esc(t('ob.choiceMigrate'))}</strong>
            <span class="cell-sub" style="font-weight:400;opacity:.85">${esc(t('ob.choiceMigrateHint'))}</span>
          </span>
        </button>
      </div>
      <p class="onb-hint" style="margin-top:16px">${esc(t('ob.choiceJwtHint'))}</p>
    </div>`;
  $('#ob-choice-new', host)?.addEventListener('click', () => {
    obPhase = 'tour'; obTourIdx = 0; renderTour();
  });
  $('#ob-choice-migrate', host)?.addEventListener('click', () => {
    obPhase = 'migrate'; renderTour();
  });
  setObIndicator();
}

/** Migrate upload screen (fresh instance only). */
function renderObMigrate() {
  const host = $('#ob-tour');
  const form = $('#onboarding-form');
  if (!host) return;
  host.classList.remove('hidden');
  if (form) form.classList.add('hidden');
  const skip = $('#onb-skip'); if (skip) skip.classList.add('hidden');
  const next = $('#onb-next'); if (next) next.classList.add('hidden');
  const done = $('#onboarding-btn'); if (done) done.classList.add('hidden');
  const back = $('#ob-form-back'); if (back) back.style.visibility = '';
  const rail = $('#onb-tour-rail'); if (rail) rail.classList.add('hidden');
  const asideBody = $('.onb-aside-body'); if (asideBody) asideBody.classList.remove('hidden');
  const bar = $('#ob-bar'); if (bar) bar.style.width = '20%';
  const lbl = $('#ob-step-label'); if (lbl) lbl.textContent = t('ob.migrateNav');
  const needKey = !obSetupToken;
  host.innerHTML = `
    <div class="ob-slide onb-anim">
      <span class="ob-slide-badge"><span class="ms ms-sm">cloud_download</span> ${esc(t('ob.migrateNav'))}</span>
      <h2 class="ob-slide-title">${esc(t('ob.migrateTitle'))}</h2>
      <p class="ob-slide-desc">${esc(t('ob.migrateDesc'))}</p>
      <label class="onb-field"><span>${esc(t('ob.migrateFile'))}</span>
        <input type="file" id="ob-migrate-file" accept=".tar.gz,.tgz,.zip,application/gzip,application/zip">
      </label>
      <div id="ob-migrate-key-wrap" class="${needKey ? '' : 'hidden'}">
        <label class="onb-field"><span>${esc(t('ob.migrateToken'))}</span>
          <input type="text" id="ob-migrate-token" autocomplete="off" spellcheck="false"
            placeholder="${esc(t('ob.migrateTokenPh'))}">
        </label>
      </div>
      <p class="onb-hint">${esc(t('ob.migrateJwtHint'))}</p>
      <div id="ob-migrate-error" class="banner banner-rose hidden" style="margin:12px 0"></div>
      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">
        <button type="button" class="btn btn-outline" id="ob-migrate-back">${esc(t('ob.back'))}</button>
        <button type="button" class="btn btn-primary" id="ob-migrate-go">
          <span class="ms">upload</span> ${esc(t('ob.migrateUpload'))}
        </button>
      </div>
    </div>`;
  $('#ob-migrate-back', host)?.addEventListener('click', () => {
    obPhase = 'choice'; renderTour();
  });
  $('#ob-migrate-go', host)?.addEventListener('click', () => submitObMigrate(host));
  setObIndicator();
}

async function submitObMigrate(host) {
  const errBox = $('#ob-migrate-error', host);
  const btn = $('#ob-migrate-go', host);
  const fileInp = $('#ob-migrate-file', host);
  const tokenInp = $('#ob-migrate-token', host);
  if (errBox) { errBox.classList.add('hidden'); errBox.textContent = ''; }
  const file = fileInp && fileInp.files && fileInp.files[0];
  if (!file) {
    if (errBox) { errBox.textContent = t('ob.migrateNeedFile'); errBox.classList.remove('hidden'); }
    return;
  }
  const setupToken = ((tokenInp && tokenInp.value) || '').trim() || obSetupToken || '';
  if (!setupToken) {
    const wrap = $('#ob-migrate-key-wrap', host);
    if (wrap) wrap.classList.remove('hidden');
    if (errBox) { errBox.textContent = t('ob.migrateNeedToken'); errBox.classList.remove('hidden'); }
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/setup/migrate', {
      method: 'POST',
      headers: { 'X-Setup-Token': setupToken },
      body: file,
    });
    let json = {};
    try { json = await res.json(); } catch { /* non-json */ }
    if (!res.ok || json.success === false) {
      throw new Error((json && json.error) || `Import failed (${res.status})`);
    }
    toast(t('ob.migrateDone'), 'success');
    await loadAppConfig();
    location.reload();
  } catch (err) {
    if (errBox) { errBox.textContent = err.message || String(err); errBox.classList.remove('hidden'); }
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** Routes to the active onboarding phase (choice → tour/migrate → setup). */
function renderTour() {
  const scr = $('#onboarding-screen');
  if (!scr) return;
  const nav = $('#onb-nav');
  if (nav) nav.classList.toggle('is-tour', obPhase === 'tour');
  if (obPhase === 'choice') renderObChoice();
  else if (obPhase === 'migrate') renderObMigrate();
  else if (obPhase === 'tour') renderObTourSlide();
  else renderObSetupStep();
}


function bindOnboarding() {
  const form = $('#onboarding-form');

  // Fetch setup key only via /api/setup/status (never from /api/config).
  // Loopback gets the token automatically; remote clients paste from logs / SETUP_TOKEN.
  (async () => {
    const wrap = $('#ob-setup-key-wrap');
    const input = form.elements.setupToken;
    const showSetupKeyField = () => {
      obSetupToken = null;
      if (wrap) wrap.classList.remove('hidden');
      if (input) input.required = true;
    };
    const hideSetupKeyField = (token) => {
      obSetupToken = token;
      if (wrap) wrap.classList.add('hidden');
      if (input) { input.required = false; input.value = ''; }
    };
    try {
      const res = await fetch('/api/setup/status');
      const json = await res.json();
      const data = (json && json.data) || {};
      if (data.setupToken) {
        // Trusted (loopback) client — auto-fill in memory, hide the paste field.
        hideSetupKeyField(data.setupToken);
      } else {
        // Remote host, preview on an already-onboarded instance, or any case
        // without an auto token: always show the paste field so setup is possible.
        showSetupKeyField();
      }
    } catch {
      // Offline / status failed — still let the user paste a key from logs.
      showSetupKeyField();
    }
  })();

  // Language picker: applies immediately to this browser and is saved as the
  // instance default when setup completes (changeable later in Settings).
  const langSel = $('#ob-lang');
  langSel.innerHTML = Object.entries(I18N_LANGS)
    .map(([code, name]) => `<option value="${code}" ${i18nLang() === code ? 'selected' : ''}>${name}</option>`).join('');
  langSel.addEventListener('change', () => setLang(langSel.value));

  // Live sample for asset tag prefix (IT-1001 → ACME-1001).
  const tagPrefixInp = form.elements.assetTagPrefix || $('#ob-tag-prefix');
  const tagSample = $('#ob-tag-sample');
  const refreshTagSample = () => {
    if (!tagSample) return;
    const raw = String((tagPrefixInp && tagPrefixInp.value) || 'IT').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'IT';
    tagSample.textContent = `${raw}-1001`;
  };
  if (tagPrefixInp) {
    tagPrefixInp.addEventListener('input', refreshTagSample);
    refreshTagSample();
  }

  // Onboarding navigation — choice first, then tour/setup or migrate
  obPhase = 'choice';
  obTourIdx = 0;
  obStep = 0;
  renderObTplCards();
  renderObTplOptions();
  renderTour();

  const obGoSetup = () => { obPhase = 'setup'; obStep = 0; renderTour(); };
  const obNext = () => {
    if (obPhase === 'choice') { obPhase = 'tour'; obTourIdx = 0; renderTour(); return; }
    if (obPhase === 'tour') {
      if (obTourIdx >= OB_TOUR.length - 1) obGoSetup();
      else { obTourIdx++; renderTour(); }
    } else if (obPhase === 'setup' && validateObStep(obStep)) { obStep++; renderTour(); }
  };
  const obBack = () => {
    if (obPhase === 'migrate') { obPhase = 'choice'; renderTour(); return; }
    if (obPhase === 'tour') {
      if (obTourIdx > 0) { obTourIdx--; renderTour(); }
      else { obPhase = 'choice'; renderTour(); }
    } else if (obPhase === 'setup') {
      if (obStep > 0) { obStep--; renderTour(); }
      else { obPhase = 'tour'; obTourIdx = OB_TOUR.length - 1; renderTour(); }
    }
  };

  const obNextBtn = $('#onb-next');
  if (obNextBtn) obNextBtn.addEventListener('click', obNext);
  const obBackBtn = $('#ob-form-back');
  if (obBackBtn) obBackBtn.addEventListener('click', obBack);
  const obSkipBtn = $('#onb-skip');
  if (obSkipBtn) obSkipBtn.addEventListener('click', obGoSetup);

  const obStepsList = $('#onb-steps');
  if (obStepsList) obStepsList.querySelectorAll('li').forEach((li) => {
    li.addEventListener('click', () => {
      if (li.dataset.nav === 'choice') { obPhase = 'choice'; renderTour(); return; }
      if (li.dataset.nav === 'tour') {
        if (obPhase === 'migrate') return;
        obPhase = 'tour'; renderTour();
        return;
      }
      if (obPhase !== 'setup') return;
      const i = Number(li.dataset.step);
      if (i <= obStep) { obStep = i; renderTour(); }
    });
  });

  // Arrow keys page through the tour (ignored while typing in a field)
  $('#onboarding-screen').addEventListener('keydown', (e) => {
    if (obPhase !== 'tour' || isEditableKeyTarget(e.target)) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); obNext(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); obBack(); }
  });

  const setupKeyHelpBtn = $('#ob-setup-key-help');
  const setupKeyHelpPanel = $('#ob-setup-key-help-panel');
  if (setupKeyHelpBtn && setupKeyHelpPanel) {
    setupKeyHelpBtn.addEventListener('click', (e) => {
      e.preventDefault();
      setupKeyHelpPanel.classList.toggle('hidden');
      setupKeyHelpBtn.setAttribute(
        'aria-expanded',
        setupKeyHelpPanel.classList.contains('hidden') ? 'false' : 'true'
      );
    });
  }

  form.elements.logoFile.addEventListener('change', () => {
    const file = form.elements.logoFile.files[0];
    obLogoDataUrl = null;
    const preview = $('#ob-logo-preview');
    preview.classList.add('hidden');
    if (!file) return;
    if (file.size > 300 * 1024) {
      toast('Logo too large — keep it under 300KB', 'error');
      form.elements.logoFile.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      obLogoDataUrl = reader.result;
      preview.innerHTML = `<img src="${esc(obLogoDataUrl)}" alt="logo preview">`;
      preview.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    obPhase = 'setup';
    if (!validateObStep(0)) { obStep = 0; renderTour(); return; }
    if (!validateObStep(2)) { obStep = 2; renderTour(); return; }
    const btn = $('#onboarding-btn');
    const errBox = $('#onboarding-error');
    errBox.classList.add('hidden');
    btn.disabled = true;
    try {
      const typedKey = (form.elements.setupToken && form.elements.setupToken.value || '').trim();
      const setupToken = typedKey || obSetupToken || AppConfig.setupToken || '';
      if (!setupToken) {
        const wrap = $('#ob-setup-key-wrap');
        if (wrap) wrap.classList.remove('hidden');
        if (form.elements.setupToken) {
          form.elements.setupToken.required = true;
          try { form.elements.setupToken.focus(); } catch { /* ignore */ }
        }
        throw new Error('Setup key required — open from this host, or paste the key from server logs / SETUP_TOKEN');
      }
      const body = {
        setupToken,
        companyName: form.elements.companyName.value.trim(),
        companyLogo: obLogoDataUrl,
        companyAddress: (form.elements.companyAddress && form.elements.companyAddress.value || '').trim(),
        assetTagPrefix: (form.elements.assetTagPrefix && form.elements.assetTagPrefix.value || 'IT').trim() || 'IT',
        adminUsername: form.elements.adminUsername.value.trim(),
        adminEmail: form.elements.adminEmail.value.trim(),
        adminPassword: form.elements.adminPassword.value,
        language: i18nLang(), // chosen during the tour → instance default
        defaultTemplateId: obDefaultTplId,
        handoverTemplates: buildTemplatesForSetup(obDefaultTplId),
      };
      // Tips preference (UI coach marks after first login)
      const tipsBox = form.elements.enableTips;
      localStorage.setItem('itacm_tips', tipsBox && tipsBox.checked ? '1' : '0');
      if (tipsBox && tipsBox.checked) localStorage.setItem('itacm_tips_pending', '1');

      const res = await fetch('/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || json.success === false) throw new Error(json.error || 'Setup failed');

      await loadAppConfig();
      toast(`Welcome, ${body.companyName}! Sign in with your new Admin account.`, 'success');
      $('#login-form').elements.email.value = body.adminEmail;
      showLogin();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });
}

/* ---- topbar: global cross-entity search ---- */
function isEditableKeyTarget(el) {
  if (!el || el === document.body || el === document.documentElement) return false;
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;
  return !!(el.closest && el.closest('input, textarea, select, [contenteditable="true"]'));
}

function topbarSearchVisible() {
  const gs = $('#global-search');
  const wrap = gs && gs.closest('.topbar-search');
  if (!gs || !wrap) return false;
  const st = getComputedStyle(wrap);
  return st.display !== 'none' && st.visibility !== 'hidden' && wrap.offsetWidth > 0;
}

/** Cmd/Ctrl+K (and mobile search button): focus topbar, or open a prompt when it is hidden. */
function focusGlobalSearch() {
  if (Auth.profile) Workspace.palette($('#global-search')?.value || '');
}

async function globalSearch(qText) {
  const needle = qText.trim();
  if (!needle) return;
  const low = needle.toLowerCase();

  const [assetsRes, empsRes, licenses] = await Promise.all([
    api(`/assets?search=${encodeURIComponent(needle)}&limit=50`).catch(() => ({ items: [] })),
    api(`/employees?search=${encodeURIComponent(needle)}&limit=1000`).catch(() => ({ items: [] })),
    api('/licenses').catch(() => []),
  ]);
  const assets = (assetsRes.items || []).slice(0, 8);
  const emps = employeeList(empsRes).items.slice(0, 8);
  const lics = (Array.isArray(licenses) ? licenses : []).filter((l) =>
    [l.softwareName, l.vendor, l.licenseKey].filter(Boolean).some((v) => String(v).toLowerCase().includes(low))
  ).slice(0, 5);

  openModal({
    title: `Search results — “${needle}”`,
    wide: true,
    body: (assets.length + emps.length + lics.length === 0)
      ? '<div class="table-empty">No matches in hardware, employees, or software.</div>'
      : `
      ${assets.length ? `<div class="gs-section">Hardware (${assets.length})</div>` +
        assets.map((a) => `
        <div class="gs-item" data-gs-asset="${esc(a.id)}">
          <span class="ms">${catIcon(a.category)}</span>
          <div style="flex:1"><strong>${esc(a.brand)} ${esc(a.model)}</strong>
            <span class="cell-sub mono">${esc(a.assetTag)} · ${esc(a.serialNumber)}</span></div>
          ${badge(a.status)}
        </div>`).join('') : ''}
      ${emps.length ? `<div class="gs-section">Employees (${emps.length})</div>` +
        emps.map((p) => `
        <div class="gs-item" data-gs-emp="${esc(p.id)}">
          <span class="avatar" style="width:28px;height:28px;font-size:11px">${esc(initials(p.fullName))}</span>
          <div style="flex:1"><strong>${esc(p.fullName)}</strong>
            <span class="cell-sub">${esc(p.department || '—')} · ${esc(p.email)}</span></div>
          <span class="badge-count ${p.activeAssetCount ? '' : 'zero'}">${p.activeAssetCount}</span>
        </div>`).join('') : ''}
      ${lics.length ? `<div class="gs-section">Software (${lics.length})</div>` +
        lics.map((l) => `
        <div class="gs-item" data-gs-lic>
          <span class="ms">vpn_key</span>
          <div style="flex:1"><strong>${esc(l.softwareName)}</strong>
            <span class="cell-sub">${l.usedSeats}/${l.totalSeats} seats</span></div>
        </div>`).join('') : ''}`,
    foot: `
      <button class="btn btn-outline" id="gs-again"><span class="ms">search</span> Search again</button>
      <button class="btn btn-outline" data-close>Close</button>`,
    onMount(overlay) {
      const again = $('#gs-again', overlay);
      if (again) again.addEventListener('click', () => {
        closeModal();
        Workspace.palette(needle);
      });
      overlay.querySelectorAll('[data-gs-asset]').forEach((it) => it.addEventListener('click', () => {
        closeModal(); showAssetDetail(it.dataset.gsAsset);
      }));
      overlay.querySelectorAll('[data-gs-emp]').forEach((it) => it.addEventListener('click', () => {
        closeModal();
        const emp = emps.find((p) => String(p.id) === String(it.dataset.gsEmp));
        if (emp && typeof showEmployeeDetail === 'function') showEmployeeDetail(emp);
        else location.hash = '#/employees';
      }));
      overlay.querySelectorAll('[data-gs-lic]').forEach((it) => it.addEventListener('click', () => {
        closeModal(); location.hash = '#/licenses';
      }));
    },
  });
}

/* ---- update notice: tell the Owner when the running version changed ---- */
const SEEN_VERSION_KEY = 'itacm_seen_version';

// Compare dotted numeric versions (e.g. "1.10.0" vs "1.2.0"). Returns
// >0 when a is newer, <0 when older, 0 when equal. Non-numeric suffixes are
// ignored so "1.1.0-beta" still compares by its numeric core.
function compareVersions(a, b) {
  const parts = (v) => String(v || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * On login/app-load, if the server is running a NEWER version than the one this
 * browser last acknowledged, show the Owner a one-time popup. Fresh installs (no
 * stored version) and non-Owner users see nothing. The seen version is recorded
 * even on downgrade/rollback so the popup never fires spuriously.
 */
function maybeShowUpdateNotice() {
  const cur = AppConfig && AppConfig.version;
  if (!cur) return false;
  const isOwner = !!(Auth.profile && Auth.profile.role === 'Owner');
  let seen = null;
  try { seen = localStorage.getItem(SEEN_VERSION_KEY); } catch { return false; }
  // First run on this browser, or a downgrade/rollback: just record it silently.
  if (!seen || compareVersions(cur, seen) <= 0) {
    try { localStorage.setItem(SEEN_VERSION_KEY, cur); } catch { /* private mode */ }
    return false;
  }
  // Newer version is live. Record it now (single-shot) and, for the Owner, announce.
  try { localStorage.setItem(SEEN_VERSION_KEY, cur); } catch { /* private mode */ }
  if (isOwner) { showUpdateModal(seen, cur); return true; }
  return false;
}

const UPSTREAM_SEEN_KEY = 'itacm_upstream_seen';

/**
 * Opt-in upstream notice: when the server (UPDATE_CHECK on) reports a release
 * newer than the running version, tell the Owner once per upstream version so
 * they know to upgrade — even though this instance hasn't changed yet. Shown
 * only if the "system updated" popup didn't fire this load.
 */
function maybeShowUpstreamNotice() {
  if (!(Auth.profile && Auth.profile.role === 'Owner')) return;
  const cur = AppConfig && AppConfig.version;
  const avail = AppConfig && AppConfig.updateAvailable;
  if (!avail || !cur || compareVersions(avail, cur) <= 0) return;
  let seen = null;
  try { seen = localStorage.getItem(UPSTREAM_SEEN_KEY); } catch { return; }
  if (seen === avail) return; // already told about this upstream version
  try { localStorage.setItem(UPSTREAM_SEEN_KEY, avail); } catch { /* private mode */ }
  showUpstreamModal(cur, avail);
}

function showUpstreamModal(current, avail) {
  const fill = (key) => (t(key) || '')
    .replace('{version}', avail)
    .replace('{current}', current);
  const repo = 'https://github.com/enesyaks/ITACM';
  openModal({
    icon: 'system_update_alt',
    title: t('update.availTitle') || 'Update available',
    body: `
      <p class="ob-slide-desc">${esc(fill('update.availBody'))}</p>
      <div style="margin-top:14px">
        <a class="btn btn-outline" href="${repo}/releases/tag/v${esc(avail)}" target="_blank" rel="noopener noreferrer">
          <span class="ms">description</span> ${esc(t('update.notes') || 'Release notes')}
        </a>
      </div>`,
    foot: `
      <button class="btn btn-outline" data-close>${esc(t('update.later') || 'Later')}</button>
      <a class="btn btn-primary" href="${repo}/releases/latest" target="_blank" rel="noopener noreferrer">
        <span class="ms">upgrade</span> ${esc(t('update.availHow') || 'How to update')}
      </a>`,
  });
}

function showUpdateModal(prev, cur) {
  const fill = (key, version) => (t(key) || '').replace('{version}', version);
  const repo = 'https://github.com/enesyaks/ITACM';
  openModal({
    icon: 'rocket_launch',
    title: t('update.title') || 'System updated',
    body: `
      <p class="ob-slide-desc">${esc(fill('update.body', cur))}</p>
      <div class="cell-sub" style="margin-top:6px">${esc(fill('update.prev', prev))}</div>
      <div style="margin-top:14px">
        <a class="btn btn-outline" href="${repo}/releases/tag/v${esc(cur)}" target="_blank" rel="noopener noreferrer">
          <span class="ms">description</span> ${esc(t('update.notes') || 'Release notes')}
        </a>
      </div>`,
    foot: `<button class="btn btn-primary" data-close><span class="ms">check</span> ${esc(t('update.ok') || 'Got it')}</button>`,
  });
}

/* ---- topbar buttons: notifications / help / settings / profile ---- */
function notifDismissKey() {
  const uid = (Auth.profile && (Auth.profile.uid || Auth.profile.id)) || 'anon';
  return `itacm_notif_dismissed.${uid}`;
}
function loadDismissedNotifs() {
  try { return JSON.parse(localStorage.getItem(notifDismissKey()) || '{}'); }
  catch { return {}; }
}
function saveDismissedNotifs(map) {
  localStorage.setItem(notifDismissKey(), JSON.stringify(map || {}));
}
function dismissNotifIds(ids) {
  const map = loadDismissedNotifs();
  const now = Date.now();
  (ids || []).forEach((id) => { map[id] = now; });
  // Keep map from growing forever
  const entries = Object.entries(map);
  if (entries.length > 200) {
    entries.sort((a, b) => a[1] - b[1]);
    entries.slice(0, entries.length - 200).forEach(([k]) => { delete map[k]; });
  }
  saveDismissedNotifs(map);
}
function clearDismissedNotifs() {
  localStorage.removeItem(notifDismissKey());
}

function notifIcon(type) {
  if (String(type).startsWith('approval')) return 'how_to_reg';
  if (type === 'ticket_assigned') return 'confirmation_number';
  if (type === 'ticket_reply') return 'chat';
  return 'notifications';
}

// Poll the unread count, paint the bell badge, and pop a toast when new ones land.
let _lastNotifUnread = null;
let notifOwner, notifSequence=0;
async function refreshNotifBadge() {
  if (!Auth.profile) return;
  const profile=Auth.profile;
  const sequence=++notifSequence;
  if(notifOwner!==profile.uid){notifOwner=profile.uid;_lastNotifUnread=null;}
  try {
    const d = await api('/me/notifications?unread=1&limit=1');
    if(sequence!==notifSequence || profile!==Auth.profile)return;
    const n = (d && d.unread) || 0;
    const badge = document.getElementById('notif-badge');
    if (badge) { badge.textContent = n > 9 ? '9+' : String(n); badge.classList.toggle('hidden', !n); }
    document.querySelectorAll('a[data-route="#/notifications"]').forEach(a=>{
      let count=a.querySelector('.ops-unread');
      if(!count){count=document.createElement('span');count.className='ops-unread';a.append(count);}
      count.textContent=n>99?'99+':String(n);
      count.hidden=!n;
    });
    if (_lastNotifUnread != null && n > _lastNotifUnread) {
      const diff = n - _lastNotifUnread;
      toast(diff === 1 ? t('notif.one') : t('notif.many').replace('{n}', String(diff)), 'info');
    }
    _lastNotifUnread = n;
  } catch { /* badge refresh is best-effort */ }
}

async function showNotifications() {
  const [d,inapp] = await Promise.all([api('/dashboard/stats').catch(()=>null), api('/me/notifications?limit=20')]);
  if (!d?.alerts) { location.hash = '#/notifications'; return; }
  const inappItems = (inapp.items || []).map((n) => ({
    id: `inapp:${n.id}`,
    icon: notifIcon(n.type),
    tone: n.readAt ? 'slate' : 'indigo',
    text: notificationTitle(n) + (n.body ? ` — ${n.body}` : ''),
    go: n.link || null,
    unread: !n.readAt,
  }));
  const todayStr = (() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  })();
  const dismissed = loadDismissedNotifs();
  const onboardSched = d.alerts.onboardingScheduled || [];
  const raw = [
    ...inappItems,
    ...onboardSched.map((o) => {
      const sd = String(o.startDate || '').slice(0, 10);
      const due = sd && sd <= todayStr;
      return {
        id: `onboard:${o.id}`,
        icon: 'event_available',
        tone: due ? 'rose' : 'indigo',
        label: due
          ? `${o.employeeName || 'Employee'} — onboarding due (${o.itemCount || 0} reserved)`
          : `${o.employeeName || 'Employee'} — scheduled ${sd} (${o.itemCount || 0} reserved)`,
        go: null,
        onboardId: o.id,
      };
    }),
    ...d.alerts.expiringLicenses.map((l) => ({
      id: `lic:${l.id || l.softwareName}`,
      icon: 'vpn_key', tone: l.daysLeft <= 7 ? 'rose' : 'amber',
      text: `${l.softwareName} expires in ${l.daysLeft} days`, go: '#/licenses',
    })),
    ...d.alerts.lowStockConsumables.map((c) => ({
      id: `stock:${c.id || c.itemName}:${c.totalStock}`,
      icon: 'inventory_2', tone: 'rose',
      text: `${c.itemName} is low on stock (${c.totalStock}/min ${c.minimumStockAlertLevel})`, go: '#/consumables',
    })),
    ...(d.assets.inRepair > 0 ? [{
      id: `repair:${d.assets.inRepair}`,
      icon: 'build', tone: 'amber',
      text: `${d.assets.inRepair} device(s) currently in repair`, go: '#/maintenance',
    }] : []),
  ];
  const items = raw.filter(n => n.id.startsWith('inapp:') || !dismissed[n.id]);
  const alerts = items.filter(n=>!n.id.startsWith('inapp:'));
  openModal({
    title: t('notif.title') + ' (' + inapp.unread + ')',
    body: items.length ? items.map((n,i)=>`<div class="ops-alert ${n.unread?'is-unread':''}">
      <button class="ops-note" data-note="${i}">${iconChip(n.icon,n.tone)}<span>${esc(n.label||n.text)}</span></button>
      ${!n.id.startsWith('inapp:')?`<button class="btn btn-ghost" data-dismiss="${i}" aria-label="${esc(t('common.close'))}"><span class="ms">close</span></button>`:''}</div>`).join('') : `<div class="table-empty">${esc(t('notif.none'))}</div>`,
    foot: `${alerts.length ? `<button class="btn btn-outline" id="notif-clear-all">${esc(t('ops.clear'))}</button>`:''}
      <button class="btn btn-primary" id="notif-feed">${esc(t('notif.title'))} · ${esc(t('ops.all'))}</button>`,
    onMount(overlay) {
      $('#notif-feed',overlay).onclick=()=>{closeModal();location.hash='#/notifications';};
      const dismiss = list => {
        dismissNotifIds(list.map(n=>n.id));
        closeModal();
        if (typeof refreshOnboardingBell === 'function') refreshOnboardingBell();
      };
      overlay.querySelectorAll('[data-dismiss]').forEach(btn=>btn.onclick=()=>dismiss([items[Number(btn.dataset.dismiss)]]));
      $('#notif-clear-all',overlay)?.addEventListener('click',()=>dismiss(alerts));
      overlay.querySelectorAll('[data-note]').forEach((it) => it.addEventListener('click', async () => {
        const n = items[Number(it.dataset.note)];
        if(n.unread && n.id.startsWith('inapp:')){
          it.disabled=true;
          try {await api('/me/notifications/'+encodeURIComponent(n.id.slice(6))+'/read',{method:'POST'});refreshNotifBadge();}
          catch(err){toast(err.message,'error');it.disabled=false;return;}
        }
        closeModal();
        if (n.onboardId && typeof openOnboardingDueModal === 'function') {
          openOnboardingDueModal({ force: true, focusId: n.onboardId }).catch((err) => toast(err.message, 'error'));
          return;
        }
        if (n.go) location.hash = n.go;
      }));
    },
  });
}

function showHelp() {
  const tipsOn = tipsEnabled();
  const routeTip = tipForCurrentRoute();
  openModal({
    title: t('hlp.title'),
    wide: true,
    body: `
      <div class="gs-section">${esc(t('hlp.uiTips'))}</div>
      <label class="ob-check" style="margin-bottom:12px">
        <input type="checkbox" id="help-tips-toggle" ${tipsOn ? 'checked' : ''}>
        <span>${esc(t('hlp.showPageTips'))}</span>
      </label>
      ${routeTip ? `<div class="ob-tip-callout" style="margin-bottom:14px">
        <span class="ms">lightbulb</span>
        <div><strong>${esc(t('hlp.thisPage'))}</strong> ${esc(routeTip.tip || routeTip.desc)}</div>
      </div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px">
        <button type="button" class="btn btn-outline" id="help-page-tip"><span class="ms">push_pin</span> ${esc(t('hlp.showTipPage'))}</button>
        <button type="button" class="btn btn-outline" id="help-ui-tour"><span class="ms">tour</span> ${esc(t('hlp.guidedTour'))}</button>
        <button type="button" class="btn btn-outline" id="help-product-tour"><span class="ms">auto_awesome</span> ${esc(t('hlp.replayIntro'))}</button>
      </div>
      <div class="gs-section">${esc(t('hlp.keyboard'))}</div>
      <div class="gs-item"><span class="ms">keyboard_command_key</span><div style="flex:1">${esc(t('hlp.focusSearch'))}</div><code>Cmd/Ctrl + K</code></div>
      <div class="gs-item"><span class="ms">search</span><div style="flex:1">${esc(t('hlp.focusSearch'))}</div><code>/</code></div>
      <div class="gs-section">${esc(t('hlp.roles'))}</div>
      <div class="gs-item">${badge('Owner')}<div style="flex:1">${esc(t('hlp.roleOwner'))}</div></div>
      <div class="gs-item">${badge('Admin')}<div style="flex:1">${esc(t('hlp.roleAdmin'))}</div></div>
      <div class="gs-item">${badge('Helpdesk')}<div style="flex:1">${esc(t('hlp.roleHelpdesk'))}</div></div>
      <div class="gs-item">${badge('Viewer')}<div style="flex:1">${esc(t('hlp.roleViewer'))}</div></div>
      <div class="gs-section">${esc(t('hlp.about'))}</div>
      <div class="cell-sub">ITACM — IT Asset Control Pro${AppConfig.version ? ` v${esc(AppConfig.version)}` : ''}. Backend: ${esc(AppConfig.backend)}.
        ${esc(t('hlp.aboutText'))}</div>`,
    foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
    onMount(overlay) {
      $('#help-tips-toggle', overlay).addEventListener('change', (e) => {
        setTipsEnabled(e.target.checked);
        renderPageTip();
        toast(e.target.checked ? t('hlp.tipsEnabled') : t('hlp.tipsHidden'), 'success');
      });
      $('#help-page-tip', overlay).addEventListener('click', () => {
        closeModal();
        setTipsEnabled(true);
        renderPageTip({ force: true });
        toast(t('hlp.tipPinned'), 'success');
      });
      $('#help-ui-tour', overlay).addEventListener('click', () => {
        closeModal();
        startUiTour();
      });
      $('#help-product-tour', overlay).addEventListener('click', () => {
        closeModal();
        showProductTourModal();
      });
    },
  });
}

/* ---- In-app tips & coach marks ---- */
function tipsEnabled() {
  return localStorage.getItem('itacm_tips') !== '0';
}
function setTipsEnabled(on) {
  localStorage.setItem('itacm_tips', on ? '1' : '0');
}

function tipForCurrentRoute() {
  const [raw] = (location.hash || '#/dashboard').split('?');
  const found = OB_TOUR.find((s) => s.route === raw);
  return found ? obItem(found) : null;
}

function renderPageTip(opts = {}) {
  const el = $('#page-tip');
  if (!el) return;
  const tip = tipForCurrentRoute();
  if (!tip || (!tipsEnabled() && !opts.force)) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = `
    <details class="page-tip-body" ${opts.force ? 'open' : ''}>
      <summary><span class="ms">lightbulb</span>${esc(tip.title)} · ${esc(t('ob.tipsTitle'))}<span class="ms">expand_more</span></summary>
      <p>${esc(tip.desc || tip.tip)}</p>
    </details>
    <button type="button" class="page-tip-dismiss" id="page-tip-hide" aria-label="${esc(t('common.close'))}">
      <span class="ms">close</span>
    </button>`;
  const hide = $('#page-tip-hide', el);
  if (hide) hide.addEventListener('click', () => {
    setTipsEnabled(false);
    el.classList.add('hidden');
    toast(t('ob.tipsOffToast'), 'success');
  });
}

function showProductTourModal() {
  let step = 0;
  const paint = (overlay) => {
    const s = obItem(OB_TOUR[step]);
    $('#pt-body', overlay).innerHTML = `
      <div class="ob-slide-grid" style="margin:0">
        <div>
          <span class="ob-slide-badge"><span class="ms ms-sm">${s.icon}</span> ${step + 1}/${OB_TOUR.length}</span>
          <h2 class="ob-slide-title" style="font-size:20px">${esc(s.title)}</h2>
          <p class="ob-slide-desc">${esc(s.desc)}</p>
          <ul class="ob-bullets">${s.bullets.map((b) => `<li><span class="ms">check_circle</span> ${esc(b)}</li>`).join('')}</ul>
          ${s.tip ? `<div class="ob-tip-callout"><span class="ms">lightbulb</span> ${esc(s.tip)}</div>` : ''}
        </div>
        <div class="ob-preview-wrap">${obPreviewHtml(s.preview)}</div>
      </div>`;
    $('#pt-back', overlay).disabled = step === 0;
    $('#pt-next', overlay).innerHTML = step === OB_TOUR.length - 1
      ? `<span class="ms">check</span> ${esc(t('ob.tourDone'))}`
      : `${esc(t('ob.next'))} <span class="ms">arrow_forward</span>`;
  };
  openModal({
    title: t('ob.tourTitle'),
    wide: true,
    body: '<div id="pt-body"></div>',
    foot: `<button class="btn btn-outline" id="pt-back"><span class="ms">arrow_back</span> ${esc(t('ob.back'))}</button>
           <button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
           <button class="btn btn-primary" id="pt-next">${esc(t('ob.next'))}</button>`,
    onMount(overlay) {
      const repaint = () => { paint(overlay); mountObHowtoMedia(overlay); };
      repaint();
      $('#pt-back', overlay).addEventListener('click', () => { if (step > 0) { step--; repaint(); } });
      $('#pt-next', overlay).addEventListener('click', () => {
        if (step >= OB_TOUR.length - 1) closeModal();
        else { step++; repaint(); }
      });
    },
  });
}

function startUiTour() {
  const steps = OB_TOUR.filter((s) => s.route);
  let i = 0;
  const coach = $('#tip-coach');
  if (!coach) return;

  const clear = () => {
    coach.classList.add('hidden');
    coach.innerHTML = '';
    $$('#nav a.tip-highlight').forEach((a) => a.classList.remove('tip-highlight'));
  };

  const show = () => {
    if (i >= steps.length) {
      clear();
      toast(t('ob.sidebarTourDone'), 'success');
      return;
    }
    const s = obItem(steps[i]);
    location.hash = s.route;
    setTimeout(() => {
      $$('#nav a').forEach((a) => a.classList.toggle('tip-highlight', a.dataset.route === s.route));
      const navLink = $(`#nav a[data-route="${s.route}"]`);
      let top = 120;
      let left = 280;
      if (navLink) {
        const r = navLink.getBoundingClientRect();
        top = Math.max(72, r.top);
        left = Math.min(window.innerWidth - 340, r.right + 12);
      }
      coach.classList.remove('hidden');
      coach.style.top = `${top}px`;
      coach.style.left = `${left}px`;
      coach.innerHTML = `
        <div class="tip-coach-card">
          <div class="tip-coach-head">
            <span class="ms">${s.icon}</span>
            <strong>${esc(s.title)}</strong>
            <span class="cell-sub">${i + 1}/${steps.length}</span>
          </div>
          <p>${esc(s.desc)}</p>
          ${Array.isArray(s.bullets) && s.bullets.length
            ? `<ul class="tip-coach-bullets">${s.bullets.slice(0, 2).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`
            : ''}
          ${s.tip ? `<p class="tip-coach-extra">${esc(s.tip)}</p>` : ''}
          <div class="tip-coach-actions">
            <button type="button" class="btn btn-outline btn-sm" id="coach-skip">${esc(t('ob.tourSkip') || 'Skip tour')}</button>
            <button type="button" class="btn btn-primary btn-sm" id="coach-next">
              ${i === steps.length - 1 ? esc(t('ob.tourDone')) : esc(t('ob.next'))} <span class="ms">arrow_forward</span>
            </button>
          </div>
        </div>`;
      // Now that the card is rendered we know its real height — clamp the top so
      // the whole card (including the Skip / Next buttons) stays on-screen even
      // for tall steps near the bottom of the sidebar.
      const ch = coach.offsetHeight;
      coach.style.top = `${Math.max(12, Math.min(top, window.innerHeight - ch - 16))}px`;
      $('#coach-skip', coach).addEventListener('click', clear);
      $('#coach-next', coach).addEventListener('click', () => { i++; show(); });
      renderPageTip();
    }, 280);
  };
  setTipsEnabled(true);
  show();
}

async function showAccountSecurity() {
  let status = { enabled: false, backupCodesRemaining: 0, mandatory: false };
  try { status = await api('/auth/mfa'); } catch { /* ignore */ }
  const mandatory = !!(status.mandatory || (Auth.profile && Auth.profile.role === 'Owner'));
  // Directory accounts keep their password in AD/LDAP — there is nothing local
  // to change, and the server refuses the call anyway. Show why instead of a
  // form that can only fail.
  const directory = !!(Auth.profile && Auth.profile.directoryManaged);

  openModal({
    title: t('account.security') || 'Account security',
    body: `
      <div class="settings-shell">
        <section class="settings-panel">
          <header class="settings-panel-head"><h3>Password</h3></header>
          ${directory ? `
          <p class="cell-sub" style="margin:0">${esc(t('account.pwdDirectory'))}</p>
          ` : `
          <div class="form-grid" style="grid-template-columns:1fr">
            <div class="form-field"><label>Current password</label>
              <input type="password" id="sec-cur" autocomplete="current-password"></div>
            <div class="form-field"><label>New password (min 8)</label>
              <input type="password" id="sec-new" autocomplete="new-password"></div>
            <div class="form-field"><label>Confirm new password</label>
              <input type="password" id="sec-new2" autocomplete="new-password"></div>
          </div>
          <button class="btn btn-primary btn-sm" id="sec-pwd" style="margin-top:8px">Change password</button>
          `}
        </section>
        <section class="settings-panel" style="margin-top:16px">
          <header class="settings-panel-head">
            <h3>Two-factor authentication (TOTP)</h3>
            <span class="pill ${status.enabled ? 'pill-emerald' : 'pill-slate'}">${status.enabled ? 'Enabled' : 'Off'}</span>
            ${mandatory ? '<span class="pill pill-amber">Required</span>' : ''}
          </header>
          <p class="cell-sub" style="margin:0 0 10px">${mandatory
            ? esc(t('account.mfaOwnerNote') || 'MFA is mandatory for Owner accounts and cannot be turned off.')
            : 'Use an authenticator app (Google Authenticator, 1Password, Authy…).'}
            Backup codes remaining: <strong>${status.backupCodesRemaining || 0}</strong></p>
          <div id="sec-mfa-body">
            ${status.enabled
              ? (mandatory
                ? `<p class="cell-sub">${esc(t('account.mfaOwnerLocked') || 'Disable is not available for Owner accounts.')}</p>`
                : `<div class="form-grid" style="grid-template-columns:1fr 1fr">
                   <div class="form-field"><label>Password</label><input type="password" id="sec-dis-pwd"></div>
                   <div class="form-field"><label>Authenticator code</label><input type="text" id="sec-dis-code" inputmode="numeric" maxlength="8"></div>
                 </div>
                 <button class="btn btn-danger btn-sm" id="sec-mfa-off" style="margin-top:8px">Disable MFA</button>`)
              : `<button class="btn btn-primary btn-sm" id="sec-mfa-on">Set up MFA</button>`}
          </div>
        </section>
      </div>`,
    foot: `<button class="btn btn-outline" data-close>Close</button>`,
  });

  const modal = document.querySelector('.modal-overlay .modal') || document.querySelector('.modal');
  const root = modal || document;

  $('#sec-pwd', root)?.addEventListener('click', async () => {
    const cur = $('#sec-cur', root).value;
    const n1 = $('#sec-new', root).value;
    const n2 = $('#sec-new2', root).value;
    if (n1 !== n2) return toast(t('account.pwdMismatch') || 'New passwords do not match', 'error');
    if (n1.length < 8) return toast(t('account.pwdTooShort') || 'Password must be at least 8 characters', 'error');
    try {
      const res = await api('/auth/password', { method: 'POST', body: { currentPassword: cur, newPassword: n1 } });
      if (res.token) {
        Auth.token = res.token;
        try {
          const profile = await api('/auth/verify-token', { method: 'POST' });
          Auth.save(res.token, profile);
        } catch {
          Auth.save(res.token, { ...(Auth.profile || {}), ...(res.user || {}), mustChangePassword: false });
        }
      }
      toast('Password updated', 'success');
      $('#sec-cur', root).value = '';
      $('#sec-new', root).value = '';
      $('#sec-new2', root).value = '';
    } catch (err) { toast(err.message, 'error'); }
  });

  $('#sec-mfa-on', root)?.addEventListener('click', async () => {
    try {
      const setup = await api('/auth/mfa/setup', { method: 'POST' });
      const body = $('#sec-mfa-body', root);
      body.innerHTML = `
        <p class="cell-sub">Scan this QR with your authenticator app, then enter a code to confirm.</p>
        <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">
          <img src="${esc(setup.qrDataUrl)}" alt="MFA QR" width="160" height="160" style="border-radius:8px;border:1px solid var(--outline-variant)">
          <div style="flex:1;min-width:180px">
            <div class="mono cell-sub" style="word-break:break-all;margin-bottom:8px">${esc(setup.secret)}</div>
            <div class="form-field"><label>Code from app</label>
              <input type="text" id="sec-en-code" inputmode="numeric" maxlength="8"></div>
            <button class="btn btn-primary btn-sm" id="sec-mfa-confirm" style="margin-top:8px">Enable MFA</button>
          </div>
        </div>`;
      $('#sec-mfa-confirm', body).addEventListener('click', async () => {
        try {
          const res = await api('/auth/mfa/enable', {
            method: 'POST',
            body: { code: $('#sec-en-code', body).value.trim() },
          });
          const codes = (res.backupCodes || []).join('\n');
          body.innerHTML = `
            <p class="pill pill-emerald">MFA enabled</p>
            <p class="cell-sub">Save these backup codes somewhere safe — each works once:</p>
            <pre class="mono" style="background:var(--surface-low);padding:12px;border-radius:8px;white-space:pre-wrap">${esc(codes)}</pre>`;
          if (codes) downloadTextFile('itacm-mfa-backup-codes.txt', mfaCodesFileBody(codes));
          if (Auth.profile) Auth.profile.mfaEnabled = true;
          toast('MFA enabled', 'success');
        } catch (err) { toast(err.message, 'error'); }
      });
    } catch (err) { toast(err.message, 'error'); }
  });

  $('#sec-mfa-off', root)?.addEventListener('click', async () => {
    try {
      await api('/auth/mfa/disable', {
        method: 'POST',
        body: {
          password: $('#sec-dis-pwd', root).value,
          code: $('#sec-dis-code', root).value.trim(),
        },
      });
      toast('MFA disabled', 'success');
      closeModal();
      showAccountSecurity();
    } catch (err) { toast(err.message, 'error'); }
  });
}

function showSettings() {
  if (!Auth.can('canManageBranding')) {
    toast('Only the Owner can change company & branding settings', 'error');
    return;
  }
  let newLogo = null;
  const hasLogo = !!AppConfig.companyLogo;

  openModal({
    title: t('ops.branding'),
    xwide: true,
    body: `
      <div class="settings-shell">
        <div class="settings-intro">
          <p class="settings-lede">Workspace identity, zimmet look, and barcode labels used across the app.</p>
          <span class="draft-chip">Owner only</span>
        </div>

        <section class="settings-panel">
          <header class="settings-panel-head">
            <span class="icon-chip chip-indigo"><span class="ms">apartment</span></span>
            <div>
              <h4>Brand identity</h4>
              <p>Shown in the sidebar, zimmet forms, and printed labels.</p>
            </div>
          </header>
          <div class="form-grid">
            <div class="form-field">
              <label>Company name</label>
              <input id="set-company" value="${esc(AppConfig.companyName || '')}" maxlength="80" placeholder="Acme Teknoloji A.Ş.">
            </div>
            <div class="form-field">
              <label>Language / Dil</label>
              <select id="set-lang">
                ${Object.entries(I18N_LANGS).map(([code, name]) =>
                  `<option value="${code}" ${i18nLang() === code ? 'selected' : ''}>${name}</option>`).join('')}
              </select>
              <span class="ob-hint">Applies to this browser; also saved as the instance default.</span>
            </div>
            <div class="form-field">
              <label>Default currency</label>
              <select id="set-currency">
                ${currencyOptionsForSelect(AppConfig.currency).map((o) =>
                  `<option value="${esc(o.value)}" ${appCurrency() === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
              </select>
              <span class="ob-hint">Used for lines, repairs, sales. Contracts can still pick USD / EUR etc. per deal.</span>
            </div>
            <div class="form-field">
              <label>Asset tag prefix</label>
              <input id="set-tag-prefix" value="${esc(AppConfig.assetTagPrefix || 'IT')}" maxlength="12"
                autocomplete="off" spellcheck="false" pattern="[A-Za-z0-9]{1,12}"
                style="text-transform:uppercase;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.04em;max-width:10rem"
                placeholder="IT">
              <span class="ob-hint">Auto tags become <strong class="mono" id="set-tag-sample">${esc((AppConfig.assetTagPrefix || 'IT') + '-1001')}</strong>. Network/Server tags stay manual. Existing tags are unchanged.</span>
            </div>
            <div class="form-field full">
              <label>Company address <span class="ob-hint">(optional — under the logo on zimmet forms)</span></label>
              <input id="set-address" value="${esc(AppConfig.companyAddress || '')}" maxlength="200"
                placeholder="e.g. Maslak, İstanbul / Büyükdere Cad. No:123">
            </div>
            <div class="form-field full">
              <label>Company logo</label>
              <div class="settings-logo-row">
                <div id="set-logo-preview" class="settings-logo-preview ${hasLogo ? '' : 'is-empty'}">
                  ${hasLogo
                    ? `<img src="${esc(AppConfig.companyLogo)}" alt="logo">`
                    : `<span class="ms">image</span><span>No logo</span>`}
                </div>
                <div class="settings-logo-actions">
                  <label class="btn btn-outline" for="set-logo"><span class="ms">upload</span> Upload logo</label>
                  <input type="file" id="set-logo" accept="image/png,image/jpeg,image/svg+xml,image/webp" class="hidden">
                  <span class="ob-hint">PNG, JPG, SVG or WebP · max 300KB</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="settings-panel">
          <header class="settings-panel-head">
            <span class="icon-chip chip-indigo"><span class="ms">description</span></span>
            <div>
              <h4>Zimmet form</h4>
              <p>Default design and legal terms printed on every handover.</p>
            </div>
          </header>
          <div class="form-grid">
            <div class="form-field full">
              <label>Terms &amp; conditions
                <span class="ob-hint">Blank line between paragraphs; 2nd paragraph prints italic.</span></label>
              <textarea id="set-terms" rows="5" placeholder="Paste your handover terms…">${esc(AppConfig.handoverTerms || '')}</textarea>
            </div>
            <div class="form-field full">
              <label>Default design</label>
              <div class="ob-tpl-cards" id="set-design-cards" style="margin-top:8px"></div>
              <button type="button" class="btn btn-outline" id="set-customize-tpl" style="margin-top:10px">
                <span class="ms">tune</span> Fine-tune fields &amp; labels…
              </button>
            </div>
          </div>
        </section>

        <section class="settings-panel">
          <header class="settings-panel-head">
            <span class="icon-chip chip-indigo"><span class="ms">qr_code_2</span></span>
            <div>
              <h4>${esc(t('ops.barcode'))}</h4>
              <p>${esc(t('ops.barhint'))}</p>
            </div>
          </header>
          <div class="ops-sizes">${[[40,25,9],[58,32,12],[70,40,16],[100,50,22]].map(([w,h,bc])=>`<button type="button" class="btn btn-outline btn-sm" data-roll="${w},${h},${bc}">${w} × ${h} mm</button>`).join('')}</div>
          <div class="form-grid">
            <div class="form-field"><label for="lbl-w">${esc(t('ops.width'))} (mm)</label>
              <input type="number" id="lbl-w" min="20" max="150"></div>
            <div class="form-field"><label for="lbl-h">${esc(t('ops.height'))} (mm)</label>
              <input type="number" id="lbl-h" min="10" max="150"></div>
            <div class="form-field"><label for="lbl-bc">${esc(t('ops.bars'))} (mm)</label>
              <input type="number" id="lbl-bc" min="5" max="40"></div>
            <div class="form-field"><label for="lbl-copies">${esc(t('ops.copies'))}</label>
              <input type="number" id="lbl-copies" min="1" max="50"></div>
            <div class="form-field full">
              <label>${esc(t('ops.fields'))}</label>
              <div id="lbl-toggles" class="lbl-toggles settings-toggles">
                <label class="settings-toggle"><input type="checkbox" id="lbl-logo"> Logo</label>
                <label class="settings-toggle"><input type="checkbox" id="lbl-company"> ${esc(t('ops.co'))}</label>
                <label class="settings-toggle"><input type="checkbox" id="lbl-model"> ${esc(t('ops.model'))}</label>
                <label class="settings-toggle"><input type="checkbox" id="lbl-category"> ${esc(t('ops.category'))}</label>
                <label class="settings-toggle"><input type="checkbox" id="lbl-serial"> ${esc(t('ops.serial'))}</label>
              </div>
            </div>
            <div class="form-field full">
              <label>${esc(t('ops.labelPreview'))}</label>
              <output id="lbl-summary"></output><div id="lbl-preview" class="lbl-preview"></div>
            </div>
          </div>
        </section>

        <section class="settings-note">
          <span class="ms">folder_managed</span>
          <div>
            <strong>Document storage</strong>
            <p>Signed scans and repair paperwork are kept on the server filesystem
              (<code>DATA_DIR</code> / Docker volume <code>app-data</code>), role-gated.
              Accepted uploads: PDF, PNG, JPEG, WebP · max 8MB.</p>
          </div>
        </section>
      </div>`,
    foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-primary" id="set-save"><span class="ms">save</span> ${esc(t('common.save'))}</button>`,
    onMount(overlay) {
      $('#set-logo', overlay).addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 300 * 1024) { toast('Logo too large — max 300KB', 'error'); e.target.value = ''; return; }
        const r = new FileReader();
        r.onload = () => {
          newLogo = r.result;
          const box = $('#set-logo-preview', overlay);
          box.classList.remove('is-empty');
          box.innerHTML = `<img src="${esc(newLogo)}" alt="logo">`;
        };
        r.readAsDataURL(file);
      });
      $('#set-customize-tpl', overlay).addEventListener('click', () => showTemplateCustomizer());

      // ---- Barcode label designer (live preview) ----
      const LBL_DEF = { widthMm: 58, heightMm: 32, barcodeMm: 12, copies: 1,
        showLogo: true, showCompany: true, showModel: true, showCategory: true, showSerial: true };
      const lc = { ...LBL_DEF, ...(AppConfig.labelConfig || {}) };
      $('#lbl-w', overlay).value = lc.widthMm;
      $('#lbl-h', overlay).value = lc.heightMm;
      $('#lbl-bc', overlay).value = lc.barcodeMm;
      $('#lbl-copies', overlay).value = lc.copies;
      $('#lbl-logo', overlay).checked = !!lc.showLogo;
      $('#lbl-company', overlay).checked = !!lc.showCompany;
      $('#lbl-model', overlay).checked = !!lc.showModel;
      $('#lbl-category', overlay).checked = !!lc.showCategory;
      $('#lbl-serial', overlay).checked = !!lc.showSerial;
      const readLabelCfg = () => ({
        widthMm: Math.min(150, Math.max(20, Number($('#lbl-w', overlay).value) || LBL_DEF.widthMm)),
        heightMm: Math.min(150, Math.max(10, Number($('#lbl-h', overlay).value) || LBL_DEF.heightMm)),
        barcodeMm: Math.min(40, Math.max(5, Number($('#lbl-bc', overlay).value) || LBL_DEF.barcodeMm)),
        copies: Math.min(50, Math.max(1, Math.round(Number($('#lbl-copies', overlay).value) || 1))),
        showLogo: $('#lbl-logo', overlay).checked,
        showCompany: $('#lbl-company', overlay).checked,
        showModel: $('#lbl-model', overlay).checked,
        showCategory: $('#lbl-category', overlay).checked,
        showSerial: $('#lbl-serial', overlay).checked,
      });
      const sampleAsset = { assetTag: 'IT-1042', brand: 'Dell', model: 'Latitude 5540',
        category: 'Laptop', serialNumber: 'SN-10231' };
      const renderLabelPreview = () => {
        const box = $('#lbl-preview', overlay);
        if (!box || typeof assetLabelHTML !== 'function') return;
        const cfg = readLabelCfg();
        box.innerHTML = assetLabelHTML(sampleAsset, cfg);
        const tag = box.firstElementChild;
        const scale = Math.min(1, (box.clientWidth - 36) / tag.offsetWidth);
        if (scale > 0) tag.style.zoom = scale;
        $('#lbl-summary',overlay).textContent = `${cfg.widthMm} × ${cfg.heightMm} mm · CODE 128 · ×${cfg.copies}${tag.dataset.compact ? ' · '+t('ops.compact') : ''}`;
        overlay.querySelectorAll('[data-roll]').forEach(btn => {
          const [w,h] = btn.dataset.roll.split(',').map(Number);
          btn.setAttribute('aria-pressed',String(cfg.widthMm===w && cfg.heightMm===h));
        });
      };
      overlay.querySelectorAll('[data-roll]').forEach(btn=>btn.onclick=()=>{
        const values=btn.dataset.roll.split(',');
        ['w','h','bc'].forEach((key,i)=>$('#lbl-'+key,overlay).value=values[i]);
        renderLabelPreview();
      });
      overlay.querySelectorAll('#lbl-w, #lbl-h, #lbl-bc, #lbl-copies, #lbl-toggles input')
        .forEach((inp) => inp.addEventListener('input', renderLabelPreview));
      renderLabelPreview();
      // Design picker cards — selecting one promotes that template (by design id) to default.
      const designBox = $('#set-design-cards', overlay);
      let selectedDesign = (AppConfig.handoverTemplate && AppConfig.handoverTemplate.design)
        || (AppConfig.handoverTemplates && AppConfig.handoverTemplates[0] && AppConfig.handoverTemplates[0].design)
        || 'terminal';
      const renderDesignCards = () => {
        designBox.innerHTML = HANDOVER_DESIGN_CATALOG.map((p) => `
          <label class="ob-tpl-card ${selectedDesign === p.id ? 'selected' : ''}">
            <input type="radio" name="setDesign" value="${esc(p.id)}" ${selectedDesign === p.id ? 'checked' : ''}>
            <span class="ob-tpl-card-body">
              <strong>${esc(p.name)} ${designSwatchesHtml(p.swatches)}</strong>
              <span>${esc(p.desc)}</span>
            </span>
          </label>`).join('');
        designBox.querySelectorAll('input[name="setDesign"]').forEach((inp) => {
          inp.addEventListener('change', () => {
            selectedDesign = inp.value;
            renderDesignCards();
          });
        });
      };
      renderDesignCards();

      const tagPrefixEl = $('#set-tag-prefix', overlay);
      const tagSampleEl = $('#set-tag-sample', overlay);
      if (tagPrefixEl && tagSampleEl) {
        const refresh = () => {
          const p = String(tagPrefixEl.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'IT';
          tagSampleEl.textContent = `${p}-1001`;
        };
        tagPrefixEl.addEventListener('input', refresh);
      }

      $('#set-save', overlay).addEventListener('click', async () => {
        try {
          const invalid = [...overlay.querySelectorAll('#lbl-w,#lbl-h,#lbl-bc,#lbl-copies')].find(el=>!el.value||!el.checkValidity());
          if(invalid){invalid.focus();toast(t('ops.invalidLabel'),'error');return;}
          const langChoice = $('#set-lang', overlay).value;
          const currencyChoice = $('#set-currency', overlay).value;
          const tagPrefixChoice = String(($('#set-tag-prefix', overlay) && $('#set-tag-prefix', overlay).value) || 'IT')
            .trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'IT';
          const prevCurrency = appCurrency();
          const prevTagPrefix = AppConfig.assetTagPrefix || 'IT';
          // Ensure a template exists for the chosen design, then promote it.
          let list = (AppConfig.handoverTemplates && AppConfig.handoverTemplates.length
            ? AppConfig.handoverTemplates.map((t) => ({ ...defaultTemplateFields(), ...t }))
            : buildTemplatesForSetup(selectedDesign));
          if (!list.some((t) => t.design === selectedDesign || t.id === selectedDesign)) {
            const d = HANDOVER_DESIGN_CATALOG.find((x) => x.id === selectedDesign);
            list = [{
              ...defaultTemplateFields(),
              id: selectedDesign,
              name: (d && d.name) || selectedDesign,
              design: selectedDesign,
            }, ...list];
          }
          // Match by design field first, then id.
          const idx = list.findIndex((t) => t.design === selectedDesign || t.id === selectedDesign);
          if (idx > 0) {
            const [row] = list.splice(idx, 1);
            row.design = selectedDesign;
            list.unshift(row);
          } else if (idx === 0) {
            list[0].design = selectedDesign;
          }
          const saved = await api('/settings', {
            method: 'PUT',
            body: {
              companyName: $('#set-company', overlay).value.trim(),
              companyLogo: newLogo || undefined,
              companyAddress: $('#set-address', overlay).value.trim(),
              handoverTerms: $('#set-terms', overlay).value,
              language: langChoice,
              currency: currencyChoice,
              assetTagPrefix: tagPrefixChoice,
              handoverTemplates: list,
              defaultTemplateId: list[0].id,
              labelConfig: readLabelCfg(),
            },
          });
          AppConfig.companyName = saved.companyName;
          AppConfig.companyLogo = saved.companyLogo;
          AppConfig.companyAddress = saved.companyAddress;
          AppConfig.handoverTerms = saved.handoverTerms;
          AppConfig.handoverTemplates = saved.handoverTemplates;
          AppConfig.handoverTemplate = saved.handoverTemplate;
          AppConfig.labelConfig = saved.labelConfig;
          AppConfig.currency = saved.currency || currencyChoice;
          AppConfig.assetTagPrefix = saved.assetTagPrefix || tagPrefixChoice;
          AppConfig.language = saved.language || langChoice;
          applyBranding();
          toast('Settings saved', 'success');
          closeModal();
          // Always write the browser locale key — independent of remember-me / session storage.
          const prevLang = i18nLang();
          if (typeof setLang === 'function') setLang(langChoice, { reload: false });
          if (langChoice !== prevLang) location.reload();
          else if (currencyChoice !== prevCurrency) location.reload();
          else if (tagPrefixChoice !== prevTagPrefix) {
            /* prefix change only affects new tags — no reload required */
          }
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  });
}

/* ---- Zimmet Tutanağı multi-template manager (popup with live preview) ---- */
function newClientTemplateId() {
  return `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function defaultTemplateFields() {
  return {
    design: 'terminal',
    titleEn: 'Asset Handover', titleTr: 'Zimmet Belgesi',
    subtitle: 'Corporate Resource Management',
    showLogo: true, showEmployeeId: true, showDepartment: true, showTitle: true,
    colCategory: true, colSerial: true, colMac: false, colCondition: true,
    colOwnerCompany: true,
    showTerms: true, showReturnSection: false,
    deliveredByLabel: '', receivedByLabel: '', footerNote: '',
  };
}

function showTemplateCustomizer() {
  if (!Auth.can('canManageBranding')) {
    toast('Only the Owner can customize the handover template', 'error');
    return;
  }

  // Working copy of the full template list. First entry = default for new handovers.
  let list = (AppConfig.handoverTemplates && AppConfig.handoverTemplates.length
    ? AppConfig.handoverTemplates
    : [{ id: 'default', name: 'Standard', ...(AppConfig.handoverTemplate || defaultTemplateFields()) }]
  ).map((t) => ({ ...defaultTemplateFields(), ...t }));
  let activeId = list[0].id;

  const TOGGLES = [
    ['Header', [['showLogo', 'Company logo']]],
    ['Employee fields', [['showEmployeeId', 'Employee ID / Sicil No'], ['showDepartment', 'Department'], ['showTitle', 'Position / Title']]],
    ['Equipment columns', [['colCategory', 'Category'], ['colSerial', 'Serial number'], ['colMac', 'MAC address'], ['colCondition', 'Condition'], ['colOwnerCompany', 'Owner company (multi-company only)']]],
    ['Sections', [['showTerms', 'Terms & Conditions'], ['showReturnSection', 'Equipment return section']]],
  ];
  const TEXTS = [
    ['titleEn', 'Title (English)', 60], ['titleTr', 'Title (Turkish)', 60], ['subtitle', 'Header subtitle', 100],
    ['deliveredByLabel', 'Delivered-by label', 80], ['receivedByLabel', 'Received-by label', 80], ['footerNote', 'Footer note (optional)', 200],
  ];

  const sampleTerms = `<p>${esc(t('handover.termsBody'))}</p>`;
  const sample = {
    companyName: AppConfig.companyName, companyLogo: AppConfig.companyLogo,
    companyAddress: AppConfig.companyAddress,
    formNo: 'HF-ÖRNEK01', formSuffix: '', dateStr: new Date().toLocaleDateString(),
    pageNum: 1, pageTotal: 1,
    employeeName: 'Ahmet Yılmaz', employeeId: 'EMP12345', department: 'Bilgi İşlem', title: 'Sistem Uzmanı',
    deliveredByName: (Auth.profile && Auth.profile.username) || 'IT Department', termsHtml: sampleTerms,
    items: [
      { assetTag: 'IT-1042', brand: 'Dell', model: 'Latitude 5540', category: 'Laptop', serialNumber: 'SN-10231', macAddress: '02:00:00:00:10:42', conditionNote: 'New' },
      { assetTag: 'IT-1120', brand: 'LG', model: '27UP850', category: 'Monitor', serialNumber: 'MN-88120', macAddress: 'N/A', conditionNote: 'Good' },
      { kind: 'line', phoneNumber: '+90 532 000 00 00', operator: 'Turkcell', plan: 'Kurumsal 20GB', simSerial: '8990012345678901234' },
    ],
  };

  const active = () => list.find((t) => t.id === activeId) || list[0];

  openModal({
    title: 'Manage Zimmet Templates',
    wide: true,
    body: `
      <div class="tc-grid">
        <div class="tc-options">
          <div class="gs-section" style="margin:0 0 8px;display:flex;align-items:center;justify-content:space-between;gap:8px">
            <span>Templates</span>
            <span style="display:flex;gap:4px">
              <button type="button" class="btn btn-outline btn-sm" id="tc-add" title="Add"><span class="ms">add</span></button>
              <button type="button" class="btn btn-outline btn-sm" id="tc-dup" title="Duplicate"><span class="ms">content_copy</span></button>
            </span>
          </div>
          <div id="tc-list" class="tc-tpl-list"></div>
          <div class="cell-sub" style="margin:8px 0 12px">First in the list is the default. Use ↑ to promote.</div>
          <div id="tc-editor"></div>
        </div>
        <div class="tc-preview-wrap">
          <div class="gs-section" style="margin:6px 0 8px">Live preview</div>
          <div class="tc-preview-scroll"><div id="tc-preview"></div></div>
        </div>
      </div>`,
    foot: `<button class="btn btn-outline" data-close>Cancel</button>
           <button class="btn btn-primary" id="tc-save"><span class="ms">save</span> Save all templates</button>`,
    onMount(overlay) {
      const editor = $('#tc-editor', overlay);
      const listEl = $('#tc-list', overlay);

      const renderList = () => {
        listEl.innerHTML = list.map((t, i) => `
          <div class="tc-tpl-item ${t.id === activeId ? 'selected' : ''}" data-id="${esc(t.id)}">
            <button type="button" class="tc-tpl-pick grow" data-pick="${esc(t.id)}">
              <strong>${esc(t.name || 'Untitled')}</strong>
              ${i === 0 ? '<span class="stock-chip" style="margin-left:6px">Default</span>' : ''}
            </button>
            <button type="button" class="icon-btn" data-up="${esc(t.id)}" title="Make default / move up" ${i === 0 ? 'disabled' : ''}>
              <span class="ms">arrow_upward</span>
            </button>
            <button type="button" class="icon-btn" data-del="${esc(t.id)}" title="Delete" ${list.length <= 1 ? 'disabled' : ''}>
              <span class="ms">delete</span>
            </button>
          </div>`).join('');
        listEl.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => {
          activeId = b.dataset.pick;
          renderAll();
        }));
        listEl.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => {
          const idx = list.findIndex((t) => t.id === b.dataset.up);
          if (idx <= 0) return;
          const [row] = list.splice(idx, 1);
          list.unshift(row);
          activeId = row.id;
          renderAll();
        }));
        listEl.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
          if (list.length <= 1) return;
          if (!confirm('Delete this template?')) return;
          list = list.filter((t) => t.id !== b.dataset.del);
          if (!list.find((t) => t.id === activeId)) activeId = list[0].id;
          renderAll();
        }));
      };

      const renderEditor = () => {
        const tpl = active();
        const designOpts = HANDOVER_DESIGN_CATALOG.map((d) =>
          `<option value="${esc(d.id)}" ${tpl.design === d.id ? 'selected' : ''}>${esc(d.name)}</option>`
        ).join('');
        editor.innerHTML = `
          <div class="form-field" style="margin-bottom:10px">
            <label>Template name</label>
            <input data-tpl="name" maxlength="60" value="${esc(tpl.name || '')}" placeholder="e.g. Terminal / Classic">
          </div>
          <div class="form-field" style="margin-bottom:10px">
            <label>Visual design</label>
            <select data-tpl="design">${designOpts}</select>
            <div style="margin-top:6px">${designSwatchesHtml(
              (HANDOVER_DESIGN_CATALOG.find((d) => d.id === tpl.design) || HANDOVER_DESIGN_CATALOG[0]).swatches
            )}</div>
          </div>
          ${TOGGLES.map(([grp, items]) => `
            <div class="gs-section" style="margin:6px 0 6px">${esc(grp)}</div>
            ${items.map(([k, l]) =>
              `<label class="tc-opt"><input type="checkbox" data-tpl="${k}" ${tpl[k] ? 'checked' : ''}> ${esc(l)}</label>`
            ).join('')}`).join('')}
          <div class="gs-section" style="margin:14px 0 6px">Titles & labels</div>
          ${TEXTS.map(([k, l, m]) =>
            `<div class="form-field" style="margin-bottom:8px"><label>${esc(l)}</label>
               <input data-tpl="${k}" maxlength="${m}" value="${esc(tpl[k] == null ? '' : tpl[k])}"></div>`
          ).join('')}`;
        editor.querySelectorAll('[data-tpl]').forEach((inp) => {
          const evt = inp.type === 'checkbox' ? 'change' : 'input';
          const ev2 = inp.tagName === 'SELECT' ? 'change' : evt;
          inp.addEventListener(ev2, () => {
            const cur = active();
            cur[inp.dataset.tpl] = inp.type === 'checkbox' ? inp.checked : inp.value;
            if (inp.dataset.tpl === 'name') renderList();
            if (inp.dataset.tpl === 'design') {
              const d = HANDOVER_DESIGN_CATALOG.find((x) => x.id === cur.design);
              if (d && (!cur.name || HANDOVER_DESIGN_CATALOG.some((x) => x.name === cur.name))) {
                cur.name = d.name;
                renderList();
              }
              renderEditor();
              renderPreview();
              return;
            }
            renderPreview();
          });
        });
      };

      const renderPreview = () => {
        $('#tc-preview', overlay).innerHTML =
          `<div class="preview-paper">${handoverReceiptHTML(sample, active())}</div>`;
      };

      const renderAll = () => {
        renderList();
        renderEditor();
        renderPreview();
      };

      $('#tc-add', overlay).addEventListener('click', () => {
        if (list.length >= 12) { toast('Maximum 12 templates', 'error'); return; }
        const n = {
          id: newClientTemplateId(),
          name: `Template ${list.length + 1}`,
          ...defaultTemplateFields(),
        };
        list.push(n);
        activeId = n.id;
        renderAll();
      });
      $('#tc-dup', overlay).addEventListener('click', () => {
        if (list.length >= 12) { toast('Maximum 12 templates', 'error'); return; }
        const src = active();
        const n = { ...src, id: newClientTemplateId(), name: `${src.name || 'Template'} (copy)` };
        list.push(n);
        activeId = n.id;
        renderAll();
      });

      $('#tc-save', overlay).addEventListener('click', async () => {
        try {
          if (list.some((t) => !String(t.name || '').trim())) {
            throw new Error('Every template needs a name');
          }
          const saved = await api('/settings', { method: 'PUT', body: { handoverTemplates: list } });
          AppConfig.handoverTemplates = saved.handoverTemplates;
          AppConfig.handoverTemplate = saved.handoverTemplate;
          toast('Zimmet templates saved', 'success');
          closeModal();
        } catch (err) { toast(err.message, 'error'); }
      });

      renderAll();
    },
  });
}

/** Resolve a handover template by id (falls back to default / first). */
function resolveHandoverTpl(templateId) {
  const list = AppConfig.handoverTemplates || [];
  if (templateId && list.length) {
    const found = list.find((t) => t.id === templateId);
    if (found) return found;
  }
  return AppConfig.handoverTemplate || list[0] || defaultTemplateFields();
}

function handoverTplSelectHtml(selectedId) {
  const list = AppConfig.handoverTemplates && AppConfig.handoverTemplates.length
    ? AppConfig.handoverTemplates
    : HANDOVER_DESIGN_CATALOG.map((d) => ({ id: d.id, name: d.name, design: d.id }));
  const sel = selectedId || (list[0] && list[0].id) || '';
  return `<label class="ho-tpl-pick" style="display:flex;align-items:center;gap:8px;margin:0 0 10px;flex-wrap:wrap">
    <span class="cell-sub" style="font-weight:600">${esc(t('handover.template'))}</span>
    <select id="ho-tpl-select" style="min-width:180px;flex:1">
      ${list.map((tpl) => {
        const d = HANDOVER_DESIGN_CATALOG.find((x) => x.id === (tpl.design || tpl.id));
        const label = tpl.name || (d && d.name) || tpl.id;
        return `<option value="${esc(tpl.id)}" ${tpl.id === sel ? 'selected' : ''}>${esc(label)}</option>`;
      }).join('')}
    </select>
  </label>`;
}

function showProfile() {
  const p = Auth.profile;
  openModal({
    title: 'My profile',
    body: `
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px">
        <span class="avatar" style="width:48px;height:48px;font-size:16px">${esc(initials(p.username || p.email))}</span>
        <div>
          <div class="cell-title" style="font-size:16px">${esc(p.username || '—')}</div>
          <div class="cell-sub">${esc(p.email)}</div>
        </div>
        <span style="margin-left:auto">${badge(p.role)}</span>
      </div>
      <div class="cell-sub">Backend: ${esc(AppConfig.backend)} • Company: ${esc(AppConfig.companyName || '—')}</div>`,
    foot: `<button class="btn btn-outline" data-close>Close</button>
           <button class="btn btn-danger" id="profile-logout"><span class="ms">logout</span> Sign out</button>`,
    onMount(overlay) {
      $('#profile-logout', overlay).addEventListener('click', () => { closeModal(); logout(); });
    },
  });
}

/* ---- init ---- */
async function init() {
  await loadAppConfig();
  if (typeof refreshLang === 'function') refreshLang(); // pick up instance language after config
  applyStaticI18n(); // translate login/topbar statics per the resolved language
  applyBranding();
  bindOnboarding();

  // SSO handoff: the callback redirected back with a one-time ticket (or an
  // error code) in the URL hash. Handle it before the session/onboarding checks.
  let ssoRefused = false;
  const ssoHash = (() => {
    const h = location.hash || '';
    const pick = (k) => { const m = new RegExp('(?:^|[#&])' + k + '=([^&]+)').exec(h); return m ? decodeURIComponent(m[1]) : null; };
    return { ticket: pick('sso_ticket'), error: pick('sso_error') };
  })();
  if (ssoHash.ticket || ssoHash.error) {
    // Strip the marker/ticket from the address bar + history immediately.
    try { history.replaceState(null, '', location.pathname + location.search); } catch { location.hash = ''; }
  }
  if (ssoHash.ticket) {
    try {
      await loginWithSsoTicket(ssoHash.ticket);
      showApp();
      return;
    } catch {
      hideBootSplash();
      toast(t('login.ssoFailed') || 'SSO sign-in failed', 'error');
    }
  } else if (ssoHash.error) {
    hideBootSplash();
    // Every reason the server can refuse gets its own line. Collapsing them into
    // one "denied" message is what sends people down the wrong path: a rejection
    // by the allowed-domains list reads exactly like "no account exists".
    const SSO_ERRORS = {
      sso_no_account: 'login.ssoNoAccount',
      sso_domain: 'login.ssoDomain',
      sso_email_unverified: 'login.ssoEmailUnverified',
      sso_conflict: 'login.ssoConflict',
      sso_required: 'login.ssoRequired',
    };
    toast(t(SSO_ERRORS[ssoHash.error] || 'login.ssoDenied'), 'error');
    // The provider kept the session behind the identity it just refused, so the
    // normal button would hand back the same one without showing a picker.
    ssoRefused = true;
  }

  const rememberPref = (() => {
    try { return localStorage.getItem('itacm_remember_me') === '1'; } catch { return false; }
  })();
  const rememberBox = $('#login-remember');
  if (rememberBox) rememberBox.checked = rememberPref;

  const ssoBtn = $('#login-sso-btn');
  if (ssoBtn) ssoBtn.addEventListener('click', () => { window.location.href = '/api/auth/sso/start'; });

  // Offered only after a refusal. prompt=select_account makes the provider show
  // its account chooser instead of replaying the session it already has —
  // without it there is no way back to the picker short of clearing cookies.
  if (ssoRefused) {
    const retry = $('#login-sso-retry');
    if (retry) retry.classList.remove('hidden');
    const other = $('#login-sso-other');
    if (other) {
      other.addEventListener('click', (e) => {
        e.preventDefault();
        window.location.href = '/api/auth/sso/start?prompt=select_account';
      });
    }
  }

  const revealBtn = $('#login-reveal');
  if (revealBtn) {
    revealBtn.addEventListener('click', () => {
      const input = $('#login-form').elements.password;
      if (!input) return;
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      const icon = revealBtn.querySelector('.ms');
      if (icon) icon.textContent = reveal ? 'visibility_off' : 'visibility';
      const label = t(reveal ? 'login.hidePassword' : 'login.showPassword');
      revealBtn.title = label;
      revealBtn.setAttribute('aria-label', label);
    });
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#login-btn');
    const errBox = $('#login-error');
    errBox.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = t('login.signingIn') || 'Signing in…';
    try {
      const email = e.target.elements.email.value.trim();
      const password = e.target.elements.password.value;
      const rememberMe = !!(e.target.elements.rememberMe && e.target.elements.rememberMe.checked);
      try { localStorage.setItem('itacm_remember_me', rememberMe ? '1' : '0'); } catch { /* ignore */ }
      const result = await loginWithPassword(email, password, { rememberMe });
      if (result && result.mfaRequired) {
        $('#login-form').classList.add('hidden');
        $('#login-sso')?.classList.add('hidden'); // SSO/“or” belongs to the password step only
        const mfaForm = $('#mfa-form');
        mfaForm.classList.remove('hidden');
        mfaForm.dataset.mfaToken = result.mfaToken;
        mfaForm.dataset.rememberMe = rememberMe ? '1' : '0';
        const acct = $('#mfa-account');
        if (acct) acct.textContent = email;
        const firstCell = mfaForm.querySelector('.mfa-cell');
        (firstCell || mfaForm.elements.code).focus();
        return;
      }
      showApp();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = t('login.signin') || 'Sign in';
    }
  });

  const mfaForm = $('#mfa-form');
  if (mfaForm) {
    mfaForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#mfa-btn');
      const errBox = $('#mfa-error');
      errBox.classList.add('hidden');
      btn.disabled = true;
      try {
        const code = e.target.elements.code.value.trim();
        const backupCode = e.target.elements.backupCode.value.trim();
        await loginWithMfa({
          mfaToken: mfaForm.dataset.mfaToken,
          code: code || undefined,
          backupCode: backupCode || undefined,
          rememberMe: mfaForm.dataset.rememberMe === '1',
        });
        showApp();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
        mfaForm.classList.add('bad');
      } finally {
        btn.disabled = false;
      }
    });
    $('#mfa-back').addEventListener('click', () => {
      mfaForm.classList.add('hidden');
      mfaForm.reset();
      mfaForm.dataset.mfaToken = '';
      mfaForm.dataset.rememberMe = '';
      $('#login-form').classList.remove('hidden');
      // Restore the SSO/“or” block that the MFA step hid (only if SSO is on).
      const on = !!(AppConfig && AppConfig.sso && AppConfig.sso.enabled);
      $('#login-sso')?.classList.toggle('hidden', !on);
      $('#mfa-error').classList.add('hidden');
    });

    // Segmented 6-digit code: auto-advance, backspace, paste-distribute; the
    // joined value is mirrored into the hidden name="code" the submit reads.
    const codeWrap = mfaForm.querySelector('#mfa-code');
    if (codeWrap) {
      const cells = Array.from(codeWrap.querySelectorAll('.mfa-cell'));
      const hidden = mfaForm.elements.code;
      const verifyBtn = $('#mfa-btn');
      const backupWrap = $('#mfa-backup');
      const backupInput = mfaForm.elements.backupCode;
      const toggleLink = $('#mfa-toggle-backup');
      const joined = () => cells.map((c) => c.value).join('');
      const sync = () => {
        cells.forEach((c) => c.classList.toggle('filled', !!c.value));
        hidden.value = joined();
        const backupOn = backupWrap && backupWrap.classList.contains('show');
        const ok = joined().length === cells.length
          || (backupOn && backupInput.value.trim().length >= 4);
        verifyBtn.disabled = !ok;
      };
      cells.forEach((cell, idx) => {
        cell.addEventListener('input', () => {
          const digits = cell.value.replace(/\D/g, '');
          if (digits.length > 1) {
            for (let k = 0; k < digits.length && idx + k < cells.length; k += 1) cells[idx + k].value = digits[k];
            cells[Math.min(idx + digits.length, cells.length - 1)].focus();
          } else {
            cell.value = digits;
            if (digits && idx < cells.length - 1) cells[idx + 1].focus();
          }
          mfaForm.classList.remove('bad');
          sync();
        });
        cell.addEventListener('keydown', (e) => {
          if (e.key === 'Backspace' && !cell.value && idx > 0) {
            cells[idx - 1].focus(); cells[idx - 1].value = ''; sync(); e.preventDefault();
          } else if (e.key === 'ArrowLeft' && idx > 0) {
            cells[idx - 1].focus();
          } else if (e.key === 'ArrowRight' && idx < cells.length - 1) {
            cells[idx + 1].focus();
          }
        });
        cell.addEventListener('paste', (e) => {
          e.preventDefault();
          const raw = (e.clipboardData || window.clipboardData).getData('text') || '';
          const digits = raw.replace(/\D/g, '').slice(0, cells.length).split('');
          digits.forEach((d, i) => { if (cells[i]) cells[i].value = d; });
          (cells[Math.min(digits.length, cells.length - 1)] || cell).focus();
          sync();
        });
      });
      if (backupInput) backupInput.addEventListener('input', sync);
      if (toggleLink && backupWrap) {
        toggleLink.addEventListener('click', () => {
          backupWrap.classList.toggle('show');
          const on = backupWrap.classList.contains('show');
          toggleLink.textContent = t(on ? 'login.mfaBackToCode' : 'login.mfaUseBackup');
          if (on) backupInput.focus(); else if (cells[0]) cells[0].focus();
          sync();
        });
      }
      mfaForm.addEventListener('reset', () => {
        // reset() clears the native fields; run after so our derived state matches.
        setTimeout(() => {
          cells.forEach((c) => { c.value = ''; c.classList.remove('filled'); });
          hidden.value = '';
          if (backupWrap) backupWrap.classList.remove('show');
          if (toggleLink) toggleLink.textContent = t('login.mfaUseBackup');
          mfaForm.classList.remove('bad');
          sync();
        }, 0);
      });
      sync();
    }
  }

  $('#logout-btn').addEventListener('click', () => logout());
  const userInfo = document.querySelector('.sidebar-user-info');
  if (userInfo) {
    userInfo.style.cursor = 'pointer';
    userInfo.title = t('account.security') || 'Account security';
    userInfo.addEventListener('click', () => { if (Auth.profile) showAccountSecurity(); });
  }  window.addEventListener('itacm:logout', showLogin);
  window.addEventListener('hashchange', () => { if (Auth.profile) navigate(); });

  const density = $('#btn-density');
  function setCompact(on) {
    document.body.classList.toggle('compact-tables', on);
    density.setAttribute('aria-pressed', String(on));
  }
  try { setCompact(localStorage.getItem('itacm:compact') === '1'); } catch { setCompact(false); }
  density.addEventListener('click', () => {
    const on = !document.body.classList.contains('compact-tables');
    setCompact(on);
    try { localStorage.setItem('itacm:compact', on ? '1' : '0'); } catch { /* session only */ }
  });
  const menuToggle = $('#menu-toggle');
  const backdrop = $('#sidebar-backdrop');
  if (menuToggle) menuToggle.addEventListener('click', () => toggleNav());
  $('#sidebar').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('nav-open')) {
      closeNav();
      menuToggle.focus();
    }
  });
  if (backdrop) backdrop.addEventListener('click', () => closeNav());
  // Close the drawer after picking a nav item on phones.
  $('#nav').addEventListener('click', (e) => {
    if (e.target.closest('a[data-route]')) closeNav();
  });

  // Sidebar "+ New Asset" shortcut → Hardware view with the create modal open.
  $('#sidebar-new-asset').addEventListener('click', async () => {
    if (location.hash !== '#/assets') {
      location.hash = '#/assets';
      await new Promise((r) => setTimeout(r, 400)); // let the view render
    }
    const btn = $('#asset-new');
    if (btn) btn.click();
  });

  // Topbar buttons
  $('#btn-notifications').addEventListener('click', () => { if (Auth.profile) showNotifications().catch((e2) => toast(e2.message, 'error')); });
  (() => {
    const bell = $('#btn-notifications');
    if (bell && !$('#notif-badge')) {
      const b = document.createElement('span');
      b.id = 'notif-badge'; b.className = 'notif-badge hidden';
      bell.appendChild(b);
    }
  })();
  setInterval(() => { if (Auth.profile) refreshNotifBadge(); }, 60000);
  setTimeout(() => { if (Auth.profile) refreshNotifBadge(); }, 1500);
  $('#btn-help').addEventListener('click', showHelp);
  $('#btn-settings').addEventListener('click', () => { if (Auth.profile) showSettings(); });
  $('#topbar-avatar').addEventListener('click', () => { if (Auth.profile) showProfile(); });

  // Global search: searches hardware + employees + software together.
  const gs = $('#global-search');
  if (gs) {
    gs.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && Auth.profile) globalSearch(gs.value).catch((e2) => toast(e2.message, 'error'));
    });
  }
  const gsBtn = $('#btn-global-search');
  if (gsBtn) gsBtn.addEventListener('click', () => focusGlobalSearch());

  // Capture phase so Cmd/Ctrl+K wins over the browser omnibox when possible.
  document.addEventListener('keydown', (e) => {
    if (!Auth.profile || isPortalUser()) return;
    const key = (e.key || '').toLowerCase();
    if ((e.metaKey || e.ctrlKey) && key === 'k') {
      e.preventDefault();
      e.stopPropagation();
      focusGlobalSearch();
      return;
    }
    // Cmd/Ctrl+J opens the AI assistant when the floating launcher is active.
    if ((e.metaKey || e.ctrlKey) && key === 'j' && !isHrUser()
      && document.body.classList.contains('ai-launcher-on')) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof toggleAssistant === 'function') toggleAssistant();
      return;
    }
    if (key === 'escape' && document.body.classList.contains('ai-open')
      && typeof closeAssistant === 'function') {
      e.preventDefault();
      closeAssistant();
      return;
    }
    // Slash focuses search when not already typing in a field.
    if (key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableKeyTarget(e.target)) {
      e.preventDefault();
      focusGlobalSearch();
    }
  }, true);

  // First run → onboarding wizard.
  if (AppConfig.onboarded === false) {
    showOnboarding();
    return;
  }

  // Design/dev preview without resetting the instance.
  if (new URLSearchParams(location.search).get('previewOnboarding') === '1') {
    showOnboarding();
    return;
  }

  // Resume session if a token is stored and still valid.
  if (Auth.token) {
    try {
      const profile = await api('/auth/verify-token', { method: 'POST' });
      Auth.save(Auth.token, profile);
      showApp();
      return;
    } catch { Auth.clear(); }
  }
  showLogin();
}

// Boot. If init throws before any screen renders, fall back to login so the
// splash never sticks; a timeout is the last-resort failsafe.
init().catch((err) => {
  console.error('Boot failed:', err);
  try { showLogin(); } catch { hideBootSplash(); }
});
setTimeout(hideBootSplash, 10000);
