/*
 * Screen views, faithful to the stitch_it_asset_control_pro mockups.
 *
 * XSS policy: innerHTML only ever receives trusted static template markup
 * combined with esc()-encoded dynamic values (see ui.js). No raw user/API
 * input reaches the DOM unescaped.
 */
'use strict';

var Views = window.Views || {};
window.Views = Views;

function pageHead(title, sub, actionsHtml = '') {
  const route = typeof ROUTES === 'undefined' ? null : ROUTES[location.hash.split('?')[0]];
  const icon = route?.icon;
  return `<div class="page-head module-heading" data-module="${esc(route?.view || '')}">
    <div class="module-caption">
      ${icon ? `<span class="ms module-emblem" aria-hidden="true">${esc(icon)}</span>` : ''}
      <div><h2>${esc(t(title))}</h2>${sub ? `<div class="sub">${esc(t(sub))}</div>` : ''}</div>
    </div>
    <div class="actions">${actionsHtml}</div>
  </div>`;
}

// Keep nested controls independent from the row action.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', event=>{
    if(event.defaultPrevented || event.repeat || !['Enter',' '].includes(event.key))return;
    if(!event.target.matches?.('[data-enter-open]'))return;
    event.preventDefault();
    event.target.click();
  });
}

// One filter for the desktop rows and their mobile card equivalents.
function recordFilter(el, initial = '') {
  const rows = [...el.querySelectorAll('tr[data-open]')];
  if (!rows.length) return;
  const entries = rows.map(row=>({
    row, text:row.textContent.replace(/\s+/g,' ').toLowerCase(),
    state: row.querySelector('.pill')?.textContent.trim()
  }));
  const cards = [...el.querySelectorAll('.m-rec-card[data-open]')];
  const states = [...new Set(entries.map(x=>x.state).filter(Boolean))];
  const bar=document.createElement('div');
  bar.className='ops-toolbar card';
  bar.innerHTML=`<span class="ms">search</span><input type="search" placeholder="${esc(t('ops.filterRows'))}" aria-label="${esc(t('ops.filterRows'))}">
    ${cards.length && states.length>1 ? `<select aria-label="${esc(t('tk.statusCol'))}"><option value="">${esc(t('ops.all'))}</option>${states.map(v=>`<option>${esc(v)}</option>`).join('')}</select>`:''}
    <output></output>`;
  el.querySelector('.module-heading')?.after(bar);
  const input=bar.querySelector('input');
  const select=bar.querySelector('select');
  input.value=initial;
  function apply(){
    const term=input.value.trim().toLowerCase();
    const shown=new Set();
    let count=0;
    entries.forEach(({row,text,state})=>{
      const match=(!select?.value || select.value===state) && text.includes(term);
      row.classList.toggle('hidden',!match);
      if(match){shown.add(row.dataset.open);count++;}
    });
    cards.forEach(card=>card.classList.toggle('hidden',!shown.has(card.dataset.open)));
    bar.querySelector('output').textContent=count? count+' / '+rows.length:t('ops.noMatch');
  }
  input.oninput=apply;
  if(select)select.onchange=apply;
  apply();
}

const CATEGORY_ICONS = {
  Laptop: 'laptop_mac', Desktop: 'desktop_windows', Monitor: 'desktop_windows', Television: 'tv',
  Phone: 'smartphone', Tablet: 'tablet', Printer: 'print', Network: 'router', Server: 'dns',
  Keyboard: 'keyboard', Mouse: 'mouse', Headset: 'headset_mic', 'Docking Station': 'dock',
  Webcam: 'videocam', Peripheral: 'mouse', Accessory: 'cable', Other: 'devices_other',
};
const catIcon = (c) => CATEGORY_ICONS[c] || 'devices_other';

/** Lifecycle: centrally-managed months per category, applied to every asset. */
function lifecycleInfo(x) {
  if (x.lifecycle && typeof x.lifecycle.months === 'number') {
    return { ...x.lifecycle, eol: x.lifecycle.eol ? new Date(x.lifecycle.eol) : null };
  }
  // Fallback for local previews without a server lifecycle snapshot.
  const lc = AppConfig.lifecycles || {};
  // Resolution: per-asset override -> catalog model default -> category default.
  // A category set to 0 in the Product Catalog is excluded from EOL tracking.
  const catMonths = lc[x.category] != null ? lc[x.category] : (lc.Other || 48);
  const months = x.lifecycleMonths || x.modelLifecycleMonths || catMonths;
  if (!months) return { months: 0, eol: null, pct: null, overdue: false, excluded: true };
  if (!x.purchaseDate) return { months, eol: null, pct: null, overdue: false };
  const start = new Date(x.purchaseDate._seconds ? x.purchaseDate._seconds * 1000 : x.purchaseDate);
  const eol = new Date(start.getTime() + months * 30.4375 * 86400000);
  const pct = Math.max(0, Math.floor(((Date.now() - start) / (eol - start)) * 100));
  return { months, eol, pct, overdue: Date.now() >= eol.getTime() };
}
function lifecycleLabel(x) {
  const l = lifecycleInfo(x);
  if (l.excluded) return 'EOL tracking off for this category';
  if (!l.eol) return `${l.months} months (no purchase date)`;
  return l.overdue
    ? `${l.months} months — EOL ${fmtDate(l.eol)} • OVERDUE, replacement due`
    : `${l.months} months — EOL ${fmtDate(l.eol)} (${Math.min(l.pct, 100)}% elapsed)`;
}

/* ---- Printable Code 128 asset labels (barcode + product info) ---- */
/* Sizes + field toggles are configured instance-wide in Settings → Barcode label
   (AppConfig.labelConfig). LABEL_DEFAULTS is only the offline fallback. */
const LABEL_DEFAULTS = { widthMm: 58, heightMm: 32, barcodeMm: 12, copies: 1,
  showLogo: true, showCompany: true, showModel: true, showCategory: true, showSerial: true };
const MM_TO_PX = 96 / 25.4; // CSS: 1mm = 96/25.4 px

function labelOpts() {
  return { ...LABEL_DEFAULTS, ...(AppConfig.labelConfig || {}) };
}

function assetLabelHTML(a, opts = LABEL_DEFAULTS) {
  let bc = '';
  try {
    bc = code128SVG(a.assetTag, { height: Math.round(opts.barcodeMm * MM_TO_PX), moduleWidth: 2, margin: 20, showText:false }).replace('<svg ', '<svg preserveAspectRatio="none" ');
  } catch { bc = ''; }
  const info = [a.brand, a.model].filter(Boolean).join(' ');
  const logo = (opts.showLogo && AppConfig.companyLogo)
    ? `<img class="al-logo" src="${esc(AppConfig.companyLogo)}" alt="">` : '';
  const co = opts.showCompany
    ? `<span class="al-co">${esc((AppConfig.companyName || 'IT Asset Control Pro').toUpperCase())}</span>` : '';
  const head = (logo || co) ? `<div class="al-head">${logo}${co}</div>` : '';
  const model = (opts.showModel && info) ? `<div class="al-model">${esc(info)}</div>` : '';
  const metaParts = [];
  if (opts.showCategory && a.category) metaParts.push(`<span class="al-cat">${esc(a.category)}</span>`);
  if (opts.showSerial) metaParts.push(`<span class="al-sn mono">SN ${esc(a.serialNumber || '—')}</span>`);
  const meta = metaParts.length ? `<div class="al-meta">${metaParts.join('')}</div>` : '';
  // Reserve a readable tag and quiet zones before fitting optional lines.
  const h = opts.heightMm;
  const small = h < 20;
  const header = h >= 20 ? head : '';
  const product = h >= 16 ? model : '';
  const details = h >= 24 ? meta : '';
  const reserved = (small ? 5 : 7) + (header ? 5 : 0) + (product ? 3.5 : 0) + (details ? 3 : 0);
  const barHeight = Math.min(opts.barcodeMm, Math.max(4, h-reserved));
  const compact = header !== head || product !== model || details !== meta || barHeight < opts.barcodeMm;
  const font = Math.min(small ? 2.6 : 3.6, (opts.widthMm-3)/(Math.max(1,String(a.assetTag).length)*0.68));
  return `<div class="asset-label ops-label" ${compact?'data-compact="1"':''} style="width:${opts.widthMm}mm;height:${h}mm;--tag-font:${font}mm">
    ${header}
    <div class="al-bc" style="height:${barHeight}mm">${bc}</div>
    <strong class="ops-tag" dir="ltr">${esc(a.assetTag)}</strong>
    ${product}${details}
  </div>`;
}

/** Set (or clear) a dynamic @page rule so the printer's page size equals the
 *  physical label — the only reliable way to make a label/thermal printer feed
 *  and cut one label at a time from the browser. Cleared after printing so it
 *  never leaks into A4 receipt printing. */
function setLabelPrintPage(widthMm, heightMm) {
  let s = document.getElementById('label-print-style');
  if (!s) { s = document.createElement('style'); s.id = 'label-print-style'; document.head.appendChild(s); }
  s.textContent = !widthMm ? '' : `@media print {
    @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
    .print-root { padding: 0 !important; }
    .print-root .label-page { padding: 0 !important; gap: 0 !important; margin: 0 !important; }
    .print-root .asset-label { width: ${widthMm}mm !important; height: ${heightMm}mm !important;
      border: none !important; border-radius: 0 !important; }
  }`;
}

/**
 * Print ONE label per page at exactly the label's size — every copy of every
 * asset is its own page, so a label/thermal printer feeds and cuts them one by
 * one. The label design (sizes + which fields to show) comes from Settings.
 */
function printAssetLabels(assets) {
  const list = (assets || []).filter(Boolean)
    .slice().sort((a, b) => String(a.assetTag).localeCompare(String(b.assetTag), undefined, { numeric: true }));
  if (!list.length) return toast('Select at least one asset to print labels', 'error');
  const opts = labelOpts();
  const copies = Math.min(50, Math.max(1, Math.round(opts.copies || 1)));
  const pages = [];
  for (const a of list) {
    for (let i = 0; i < copies; i++) pages.push(`<div class="label-page">${assetLabelHTML(a, opts)}</div>`);
  }
  const root = $('#print-root');
  root.classList.add('labels');
  root.innerHTML = pages.join('');
  setLabelPrintPage(opts.widthMm, opts.heightMm);
  const cleanup = () => {
    setLabelPrintPage(null);          // restore A4 @page for receipts
    root.classList.remove('labels');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(cleanup, 60000);         // safety net if afterprint never fires
  window.print();
}

/* =============================== DASHBOARD =============================== */
