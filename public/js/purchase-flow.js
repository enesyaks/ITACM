'use strict';
/* Shared by Hardware, Network, Purchasing and the approval screens: who may buy
   or see budgets, the balance around one purchase, and choosing devices to renew. */
const Purchasing = {
  buys: () => Auth.canIam('dashboard', 'read') && Auth.canIam('procurement', 'manage'),
  /** Purchasing, an unrestricted Admin, or a manager a department was shared with. */
  seesBudgets: () => Purchasing.buys() || Auth.can('viewRenewals'),
};

/** Where the addresses of screens that moved into Purchasing lead now; null for any other. */
function movedAddress(hash, params = {}) {
  if (hash === '#/renewals') return '#/purchases?tab=budget';
  if (!['#/assets', '#/dashboard'].includes(hash) || params.purchases !== '1') return null;
  return '#/purchases' + (params.open ? '?open=' + encodeURIComponent(params.open) : '');
}

const overBudget = (amount, currency) =>
  `<div class="po-alert"><span class="ms" aria-hidden="true">warning</span><span>${esc(t('po.over').replace('{amount}', () => fmtMoney(amount, currency)))}</span></div>`;

/** The budget around one purchase. Without a budget it says so and shows no zero. */
function purchaseBalance(b) {
  if (!b) return '';
  const money = (n) => fmtMoney(n, b.currency);
  const less = (n) => (n ? money(-n) : money(0));
  const row = (label, value, note = '', cls = '') =>
    `<div${cls ? ` class="${cls}"` : ''}><dt>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</dt><dd>${esc(value)}</dd></div>`;
  const about = `${b.department} · ${b.year}`;
  const waiting = row(t('po.waiting'), money(b.pending), t('po.waitingNote'));
  const taken = row(t('lc.approvedOpen'), less(b.approved)) + row(t('po.ordered'), less(b.ordered));
  if (b.budget === null) {
    return `<section class="po-balance" aria-label="${esc(t('po.limit'))}"><dl>
      ${row(t('po.limit'), t('po.noMatch'), `${about} · ${b.currency}`, 'sum')}
      ${row(t('po.this'), money(b.total))}</dl>
      <p class="cell-sub">${esc(t('po.unmatched'))}</p></section>`;
  }
  return `<section class="po-balance" aria-label="${esc(t('po.limit'))}"><dl>
    ${row(t('po.limit'), money(b.budget), about)}${waiting}${taken}
    ${row(t('po.remaining'), money(b.remaining), '', 'sum')}
    ${row(t('po.this'), less(b.total))}
    ${row(t('po.after'), money(b.after), '', `sum after${b.over ? ' over' : ''}`)}</dl>
    ${b.pending && b.afterPending !== null ? `<p class="cell-sub">${esc(t('po.waitingAll').replace('{amount}', () => money(b.afterPending)))}</p>` : ''}
    ${b.over ? overBudget(-b.after, b.currency) : ''}</section>`;
}

/** The same in two lines, for the confirmation window. */
function balanceRows(b) {
  if (!b) return [];
  if (b.budget === null) return [[t('po.limit'), t('po.noMatch')]];
  const after = fmtMoney(b.after, b.currency);
  return [
    [t('po.remaining'), fmtMoney(b.remaining, b.currency)],
    [t('po.after'), b.over ? `${after} · ${t('po.over').replace('{amount}', () => fmtMoney(-b.after, b.currency))}` : after],
  ];
}

/* ---- choosing devices to renew (Hardware, Network & Server) ---- */
const RENEWAL_MONTHS = ['12', '24', '36'];
const inPurchase = (x) => ['draft', 'ordered'].includes(x.renewal?.state);

/** Past its life, in its last tenth, or ending within `months`. */
function dueForRenewal(x, months) {
  if (['Sold', 'Scrap'].includes(x.status) || x.renewal?.state === 'replaced') return false;
  const left = lifecycleInfo(x).monthsLeft;
  return !!x.renewalDue || (left != null && left < Number(months));
}

function renewalPill(x) {
  const state = x.renewal?.state;
  if (!state || ['Sold', 'Scrap'].includes(x.status)) return '';
  const when = state === 'ordered' && x.renewal.expectedDelivery
    ? ` title="${esc(t('v120.expected.delivery') + ' · ' + fmtDate(x.renewal.expectedDelivery))}"` : '';
  return `<span class="pill ${state === 'draft' ? 'pill-slate' : 'pill-blue'}"${when}>${esc(t('po.mark.' + state))}</span>`;
}

const Renewal = {
  /** The months in the address, or '' when the filter is off. */
  months: (params) => (RENEWAL_MONTHS.includes(params.renew) ? params.renew : ''),

  /** Items left by the filter. `department` applies only together with it. */
  pick: (items, months, department) =>
    items.filter((x) => dueForRenewal(x, months) && (!department || x.department === department)),

  selects(items, months, department) {
    const names = [...new Set([department, ...items.filter((x) => months && dueForRenewal(x, months)).map((x) => x.department)].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, i18nLang()));
    return `<select data-renew aria-label="${esc(t('rn.count'))}"${months ? ' class="on"' : ''}>
        <option value="">${esc(t('rn.all'))}</option>
        ${RENEWAL_MONTHS.map((n) => `<option value="${n}" ${n === months ? 'selected' : ''}>${esc(t('rn.months').replace('{n}', n))}</option>`).join('')}</select>
      ${months ? `<select data-renew-department aria-label="${esc(t('hr.department'))}"${department ? ' class="on"' : ''}>
        <option value="">${esc(t('rn.departments'))}</option>
        ${names.map((n) => `<option ${n === department ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}`;
  },
  bindSelects(host, change) {
    host.querySelector('[data-renew]')?.addEventListener('change', (e) =>
      change({ renew: e.target.value, ...(e.target.value ? {} : { department: '' }) }));
    host.querySelector('[data-renew-department]')?.addEventListener('change', (e) => change({ department: e.target.value }));
  },

  /** Saved estimates of new prices and this year's budgets; empty where the person may not read them. */
  async figures() {
    const year = new Date().getFullYear();
    const [plan, budgets] = await Promise.all([
      Auth.can('manageRenewals') ? api('/assets/renewals').catch(() => null) : null,
      Purchasing.seesBudgets() ? api('/dashboard/budgets?year=' + year).catch(() => null) : null,
    ]);
    return { prices: new Map((plan?.assets || []).map((a) => [a.id, a.price])), budgets: budgets && budgets.rows };
  },

  tiles(items, { months, department, prices, budgets }) {
    // What is already in purchasing is in the budget lines; counting it here would take it twice.
    const open = items.filter((x) => !inPurchase(x));
    const moving = items.length - open.length;
    const price = (x) => Number(prices.get(x.id) || x.cost) || 0;
    const priced = open.filter(price);
    const total = priced.reduce((sum, x) => sum + price(x), 0);
    const showCost = Auth.canIam('asset', 'view_confidential') || Auth.can('canViewAssetCosts') || prices.size > 0;
    const tile = (label, value, icon, tone, subs) => `<div class="card card-pad metric">
      <div class="metric-top"><h3 class="card-title">${esc(label)}</h3>${iconChip(icon, tone)}</div>
      <div class="metric-value">${value}</div>${subs.filter(Boolean).map((s) => `<div class="cell-sub">${s}</div>`).join('')}</div>`;
    const say = (key, vars) => esc(Object.entries(vars).reduce((text, [k, v]) => text.replace(`{${k}}`, () => v), t(key)));
    const budgetTile = () => {
      const mine = budgets.filter((b) => b.department === department && b.available !== null);
      const main = mine.find((b) => b.currency === appCurrency());
      const others = mine.filter((b) => b !== main).map((b) => esc(fmtMoney(b.available, b.currency)));
      const short = main ? total - main.available : 0;
      const value = !department ? t('rn.pick') : main ? fmtMoney(main.available, main.currency) : others.length ? '—' : t('po.noMatch');
      return tile(t('po.remaining'), `<span${main ? '' : ' class="metric-word"'}>${esc(value)}</span>`, 'savings', 'amber', [
        showCost && short > 0 ? `<b class="po-short">${say('rn.over', { amount: fmtMoney(short, main.currency) })}</b>` : '', ...others]);
    };
    return `<div class="grid renew-tiles">
      ${tile(t('rn.count'), open.length.toLocaleString(i18nLang()), 'devices', 'indigo', [
        say('rn.within', { n: months }), moving ? say('rn.moving', { n: moving }) : ''])}
      ${showCost ? tile(t('rn.estimate'), esc(priced.length || !open.length ? fmtMoney(total) : '—'), 'payments', 'blue', [
        `<span class="renew-phone">${open.length} ${esc(t('ai.unitDevice'))}</span>`,
        priced.length ? say('rn.each', { amount: fmtMoney(Math.round(total / priced.length)) }) : '',
        priced.length < open.length ? say('rn.unpriced', { n: open.length - priced.length }) : '']) : ''}
      ${budgets ? budgetTile() : ''}</div>`;
  },
};

/** Department names for a choice; the people who cannot read the catalogue still see the ones in use. */
async function departmentNames(fallback = []) {
  const names = await api('/catalog/departments').catch(() => AppConfig.departments || []);
  return [...new Set([...names, ...fallback].filter(Boolean))].sort((a, b) => a.localeCompare(b, i18nLang()));
}

/** Who may be the requester: old devices fix the paying department, and only its people can ask. */
function requesterSource({ deviceDepartment, department }) {
  if (!deviceDepartment) return {};
  // The server reads a comma as a list of departments; such a name is matched here alone.
  const narrow = department.includes(',') ? '' : '&department=' + encodeURIComponent(department);
  return { searchUrl: '/employees?status=Active' + narrow, filterEmployee: (e) => e.department === department };
}

/**
 * Old devices still waiting for a replacement, as boxes to tick. The server hides the
 * tag and model of a device the receiver may not read but accepts it, so each keeps
 * its number in the purchase, and a colleague who sees the names can say which it is.
 */
function oldDeviceChoices(renewals) {
  const waiting = renewals.map((x, i) => ({ ...x, n: i + 1 })).filter((x) => !x.replacedAt);
  const name = (x) => (x.tag ? `<b class="mono">${esc(x.tag)}</b> ${esc(x.model)}` : esc(t('old.hidden')));
  return `<div>${waiting.map((x) => `<label><input type="checkbox" value="${esc(x.assetId)}"><span><small>${x.n}.</small> ${name(x)}</span></label>`).join('')}</div>
    ${waiting.some((x) => !x.tag) ? `<p class="cell-sub">${esc(t('old.hiddenInfo'))}</p>` : ''}`;
}

/** Suggest catalogue models while a product name is typed. */
function suggestProducts(input) {
  input.maxLength = 160;
  input.autocomplete = 'off';
  if (!Auth.canIam('catalog', 'read')) return;
  api('/catalog').then((rows) => {
    if (!input.isConnected || !Array.isArray(rows)) return;
    const list = document.createElement('datalist');
    list.id = 'po-catalog';
    for (const row of rows) list.append(new Option(row.category, [row.brand, row.model].join(' ')));
    input.after(list);
    input.setAttribute('list', list.id);
  }).catch(() => {});
}

/** Turn the chosen devices into purchase drafts, one per department. */
async function addToPurchase(devices, refresh) {
  const taken = devices.filter((x) => x.renewal);
  const fresh = devices.filter((x) => !x.renewal);
  const title = t('po.addTo');
  const tags = (list) => `<p class="renew-tags">${list.map((x) => `<span class="mono">${esc(x.assetTag)}</span>`).join('')}</p>`;
  const skipped = taken.length ? `<section class="po-hint"><strong>${esc(t('po.already'))} · ${taken.length}</strong>${tags(taken)}</section>` : '';
  if (!fresh.length) return void openModal({ title, body: skipped });
  const groups = new Map();
  for (const x of fresh) groups.set(x.department || '', [...(groups.get(x.department || '') || []), x]);
  const homeless = groups.get('') || [];
  const names = homeless.length ? await departmentNames([...groups.keys()]) : [];
  const choose = (attrs) => `<select ${attrs}><option value="">—</option>${names.map((n) => `<option>${esc(n)}</option>`).join('')}</select>`;
  let made, stale, form;
  formModal({
    title, wide: true, submitLabel: 'po.create',
    fields: [
      { name: 'item', label: t('po.newItem'), placeholder: t('cat.findPh'), required: true, nonBlank: true, full: true },
      { type: 'html', full: true, html: `
        ${[...groups].filter(([name]) => name).map(([name, list]) => `<div class="renew-group"><strong>${esc(name)} · ${list.length}</strong>${tags(list)}</div>`).join('')}
        ${homeless.length ? `<fieldset class="renew-ask"><legend>${esc(t('hr.department'))}</legend>
          ${homeless.length > 1 ? `<label><b>${esc(t('po.forAll'))}</b>${choose('data-all')}</label>` : ''}
          ${homeless.map((x) => `<label><span><span class="mono">${esc(x.assetTag)}</span> ${esc([x.brand, x.model].filter(Boolean).join(' '))}</span>${choose(`required data-asset="${esc(x.id)}"`)}</label>`).join('')}
        </fieldset>` : ''}
        ${skipped}<p class="cell-sub">${esc(t('po.split'))}</p>` },
    ],
    onMount(_, mounted) {
      form = mounted;
      suggestProducts(form.elements.namedItem('item'));
      form.elements.namedItem('item').focus();
      form.querySelector('[data-all]')?.addEventListener('change', (e) => {
        form.querySelectorAll('[data-asset]').forEach((s) => { s.value = e.target.value; });
      });
    },
    async onSubmit(d) {
      try {
        made = await api('/dashboard/purchases', { method: 'POST', body: {
          action: 'renew', item: d.item, assetIds: fresh.map((x) => x.id),
          departments: Object.fromEntries([...form.querySelectorAll('[data-asset]')].map((s) => [s.dataset.asset, s.value])),
        } });
      } catch (err) {
        // Somebody else was faster: the list behind the window is out of date.
        stale = stale || err.status === 409;
        throw err.message === 'Renewal unavailable' ? new Error(t('lc.duplicate')) : err;
      }
    },
    onClose() {
      if (!made) { if (stale) Promise.resolve().then(refresh); return; }
      toast(t('common.saved'), 'success');
      location.hash = '#/purchases?open=' + made.drafts.map((x) => x.id).join(',');
    },
  });
}

// The original array position identifies a quote, even for equal prices.
function offerFile(q) {
  return [q.document, ...(q.extraDocuments || [])].filter(Boolean).map(doc =>
    `<button type="button" class="btn btn-outline btn-sm" data-offer-file="${esc(doc.id)}">
      <span class="ms">attach_file</span>${esc(doc.filename)}</button>`).join('');
}
function offerDescription(q) {
  return q.description ? `<span class="cell-sub po-description">${esc(q.description)}</span>` : '';
}
function purchaseDescription(text) {
  return text ? `<div class="po-request-note"><strong>${esc(t('po.description'))}</strong><div>${esc(text)}</div></div>` : '';
}
function offerComparison(a, choose = false, selected) {
  const { offers, snapshot } = a.payload;
  const quantity = Number(snapshot?.quantity);
  const compare = offers.length > 1;
  const lowest = compare && offers.every(q => q.currency === offers[0].currency)
    ? Math.min(...offers.map(q => q.total)) : null;
  const pick = choose && a.currentLevel === 0 && compare;
  const label = t(pick ? 'po.chooseOffer' : 'po.quotes');
  const active = pick ? selected : a.payload.selected;
  const row = (key, render) => `<tr><th scope="row">${esc(t(key))}</th>${offers.map((q,i) =>
    `<td data-col="${i}" class="${i === active ? 'po-picked' : ''}">${render(q,i) || '—'}</td>`).join('')}</tr>`;
  const balances = a.offerBalances || [];
  const budget = (key, field) => row(key, (_,i) => {
    const b = balances[i];
    if (!b) return '';
    if (b.budget == null) return field === 'remaining' ? esc(t('po.noMatch')) : '';
    return `<span class="${b[field] < 0 ? 'po-short' : ''}">${esc(fmtMoney(b[field],b.currency))}</span>`;
  });
  return `${purchaseDescription(a.payload.requestDescription)}<section class="po-comparison">
    <strong>${esc(label)}</strong>
    <div class="po-scroll" tabindex="0" role="region" aria-label="${esc(label)}">
      <table style="--offers:${offers.length}">
        <thead><tr><th scope="col">${esc(t('po.vendor'))}</th>${offers.map((q,i) =>
          `<th scope="col" data-col="${i}" class="${i === active ? 'po-picked' : ''}">${pick
            ? `<label><input type="radio" name="${choose === 'detail' ? 'previewOffer' : 'offer'}" value="${i}" ${i === active ? 'checked' : ''}><span>${esc(q.vendor)}</span></label>`
            : (i === active ? '✓ ' : '') + esc(q.vendor)}</th>`).join('')}</tr></thead>
        <tbody>
          ${row('po.total',q => `<strong>${esc(fmtMoney(q.total,q.currency))}</strong>${q.total === lowest && offers.some(o=>o.total>lowest) ? `<small>${esc(t('po.lowest'))}</small>` : ''}`)}
          ${quantity > 1 ? row('po.unit',q => esc(fmtMoney(q.total / quantity,q.currency))) : ''}
          ${row('tk.description',offerDescription)}
          ${row('tk.attachments',offerFile)}
          ${balances.some(Boolean) ? budget('po.remaining','remaining') + budget('po.after','after') +
            row('po.budgets',(_,i) => balances[i] ? `<details><summary>${esc(t('po.limit'))} · ${esc(balances[i].currency)}</summary>${purchaseBalance(balances[i])}</details>` : '') : ''}
        </tbody>
      </table>
    </div>
  </section>`;
}
function bindOfferFiles(root,a) {
  const comparison = root.querySelector('.po-comparison');
  comparison?.addEventListener('change', e => {
    if (e.target.type !== 'radio') return;
    comparison.querySelectorAll('[data-col]').forEach(cell =>
      cell.classList.toggle('po-picked', cell.dataset.col === e.target.value));
  });
  comparison?.querySelector('input:checked')?.scrollIntoView({block:'nearest',inline:'nearest'});
  root.querySelectorAll('[data-offer-file]').forEach(b => b.onclick = () =>
    viewAuthed('/api/me/approvals/'+encodeURIComponent(a.id)+'/quotes/documents/'+encodeURIComponent(b.dataset.offerFile)+'/download'));
}
