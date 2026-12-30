/* ============================ SERVICE DESK (ITIL) ============================ */

const TK_STATUS = ['new', 'open', 'in_progress', 'pending', 'resolved', 'closed', 'cancelled'];
const TK_BOARD_COLUMNS = ['new', 'open', 'in_progress', 'pending', 'resolved'];
const TK_PRIORITY = ['low', 'medium', 'high', 'urgent'];
const TK_STATUS_PILL = {
  new: 'pill-slate', open: 'pill-blue', in_progress: 'pill-amber', pending: 'pill-slate',
  resolved: 'pill-emerald', closed: 'pill-slate', cancelled: 'pill-rose',
};
const TK_PRIORITY_PILL = { low: 'pill-slate', medium: 'pill-blue', high: 'pill-amber', urgent: 'pill-rose' };
// Mirror of the server's Impact × Urgency matrix (ticketService.derivePriority).
const TK_PRIORITY_MATRIX = {
  high: { high: 'urgent', medium: 'high', low: 'medium' },
  medium: { high: 'high', medium: 'medium', low: 'low' },
  low: { high: 'medium', medium: 'low', low: 'low' },
};
const tkDerivePriority = (impact, urgency) => (TK_PRIORITY_MATRIX[impact] && TK_PRIORITY_MATRIX[impact][urgency]) || null;
const TK_RESOLUTION_CODES = ['fixed', 'workaround', 'no_fault', 'duplicate', 'not_reproducible', 'user_education', 'spam'];
const tkStars = (n) => `<span class="tk-stars" title="${n}/5">${'★'.repeat(n)}<span class="tk-stars-off">${'★'.repeat(5 - n)}</span></span>`;
const tkStatusLabel = (s) => t('tk.status.' + s) || s;
const tkPriorityLabel = (p) => t('tk.priority.' + p) || p;
const tkTypeLabel = (ty) => t('tk.type.' + ty) || ty;
/* Codes whose label already says everything the stored English detail says. */
const TK_ACTS_PLAIN = ['request_approved', 'request_rejected', 'request_withdrawn', 'closed_by_problem', 'sla_response', 'sla_resolve', 'reply_after_close'];
const TK_ACTS = [...TK_ACTS_PLAIN, 'created', 'status', 'priority', 'assigned', 'linked', 'asset', 'problem', 'batch', 'blocked',
  'rule_applied', 'approval_requested', 'approval_waiting', 'approval_skipped', 'auto_closed', 'task_created', 'task_done',
  'task_reopened', 'csat', 'escalated'];
/** One history line in the reader's language; codes inside the detail are translated, free text is kept. */
function tkActivityText({ action, detail }) {
  const label = TK_ACTS.includes(action) ? t('tk.act.' + action) : action;
  if (!detail || TK_ACTS_PLAIN.includes(action)) return label;
  const known = (prefix, code) => { const key = prefix + code, text = t(key); return text === key ? code : text; };
  // Sentences the server wrote; the lines below are for the bare codes.
  let text = storedText(detail);
  if (text !== detail) return `${label} (${text})`;
  if (action === 'created') text = detail.split(' · ').map((x, i) => known(i ? 'tk.priority.' : 'tk.type.', x)).join(' · ');
  else if (action === 'status' || action === 'priority') text = detail.split(' → ').map((x) => known(`tk.${action}.`, x)).join(' → ');
  return `${label} (${text})`;
}
// Readable label for an approval-chain level token (manager / manager2 /
// department / role:<team> / emp:<uuid> fixed approver).
const lvlLabel = (lv) => {
  const s = String(lv);
  if (s.startsWith('emp:')) return t('rt.finalApprover');
  if (s === 'role:it') return t('rt.itTeam');
  if (s.startsWith('role:')) return s.slice(5);
  return t('rt.' + s) || s;
};

// A parallel step has no single approver. Show only outstanding decisions.
function ticketApprovalSummary(ticket) {
  if (!['pending', 'waiting'].includes(ticket.approvalStatus)) return '';
  const names = (ticket.pendingApprovers || []).filter(Boolean);
  if (!names.length && ticket.approvalApprover) names.push(ticket.approvalApprover);
  const step = ticket.approvalSteps > 1 ? `${ticket.approvalStep} / ${ticket.approvalSteps} · ` : '';
  const rule = names.length > 1 ? t(ticket.approvalMode === 'any' ? 'tk.anyApproval' : 'tk.allApproval') : '';
  return `<span class="desk-pending">
    <span class="ms" aria-hidden="true">how_to_reg</span>
    <span>${esc(step)}${esc(t(names.length ? 'mtk.apWaiting' : 'mtk.apMissing'))}
      <strong>${names.map(esc).join(' · ')}</strong>${rule ? `<small>${esc(rule)}</small>` : ''}
    </span></span>`;
}

/** Approve or reject a request: what it is, and for a refusal why. Shared by every screen that decides. */
function confirmDecision(a, decision, opts) {
  const { due, requested } = a.payload || {};
  const steps = Array.isArray(a.levels) ? a.levels.length : 0;
  const loan = a.type === 'loan_extension';
  const rejected = decision === 'rejected';
  let review;
  if (a.type === 'purchase_request' && a.payload?.offers?.length) {
    const choose = !rejected && a.currentLevel === 0 && a.payload.offers.length > 1;
    let selected = choose ? opts?.offerIndex : undefined;
    review = {
      html: offerComparison(a, choose, selected),
      value: () => selected,
      mount(overlay, ok) {
        bindOfferFiles(overlay,a);
        if (!choose) return;
        ok.disabled = selected == null;
        overlay.querySelectorAll('input[name=offer]').forEach(input => input.onchange = () => {
          selected = Number(input.value);
          ok.disabled = false;
        });
      },
    };
  }
  const id = rejected ? (loan ? 'denyLoan' : 'reject')
    : { purchase_request: 'purchase', asset_scrap: 'scrap', asset_sale: 'sale', loan_extension: 'loan' }[a.type] || 'request';
  const kind = { asset_scrap: 'lc.scrap', asset_sale: 'lc.sale', purchase_request: 'ws.purchase', loan_extension: 'lc.extension' }[a.type];
  return confirmAction(id, {
    review,
    name: approvalSummary(a) || a.resourceRef || t('mtk.apGeneric'),
    sub: [kind && t(kind), a.requesterName],
    rows: [
      ...(a.exit ? [[t('hr.notes'), a.exit.notes || '—'],
        [t('myz.assets') + ' (' + a.exit.assets.length + ')', a.exit.assets.join(', ') || '—']] : []),
      requestAmount(a.payload) || [],
      ...balanceRows(a.balance),
      ...(loan ? [[t('lc.returnDue'), due && fmtDate(due)], [t('lc.newDate'), requested && fmtDate(requested)]] : []),
      [t('tk.approval'), steps > 1 ? `${(a.currentLevel || 0) + 1} / ${steps}` : ''],
    ],
    // The server keeps 500 characters for an extension or an HR request, 1000 otherwise.
    ...(rejected ? { reason: { max: loan || a.hrRequestId ? 500 : 1000 } } : {}),
    ...opts,
  });
}

/* Approval decision trail. `history` = [{ at, decision, deciderName, approverName, note }].
   Shared by the staff and portal ticket detail; returns '' when there's nothing to show. */
function renderApprovalTimeline(history) {
  const rows = Array.isArray(history) ? history : [];
  if (!rows.length) return '';
  const items = rows.map((h) => {
    const kind = h.decision === 'approved' ? 'ok' : h.decision === 'escalated' ? 'esc' : 'no';
    const icon = kind === 'ok' ? 'check_circle' : kind === 'esc' ? 'trending_up' : 'cancel';
    const pill = kind === 'ok' ? 'pill-emerald' : kind === 'esc' ? 'pill-amber' : 'pill-rose';
    const label = kind === 'ok' ? t('mtk.apApproved') : kind === 'esc' ? t('mtk.apEscalated') : t('mtk.apRejected');
    const when = deskTime(h.at);
    const who = h.deciderName || h.approverName || '—';
    const asSlot = h.approverName && h.deciderName && h.approverName !== h.deciderName ? ` <span class="cell-sub">(${esc(t('mtk.apFor'))} ${esc(h.approverName)})</span>` : '';
    return `<li class="tk-appr-ev">
        <span class="ms ms-sm tk-appr-${kind}">${icon}</span>
        <div class="tk-appr-body">
          <div class="tk-appr-line"><strong>${esc(who)}</strong>${asSlot}
            <span class="pill ${pill}">${esc(label)}</span></div>
          <div class="cell-sub">${esc(when)}</div>
          ${h.note ? `<div class="tk-appr-note">“${esc(h.note)}”</div>` : ''}</div>
      </li>`;
  }).join('');
  return `<div class="form-field full"><label>${esc(t('tk.approvalTrail'))}</label>
    <ul class="tk-appr-timeline">${items}</ul></div>`;
}

/* --- SLA badges (staff views only — portal payloads carry no `sla`) --- */
const TK_SLA_PILL = { due: 'pill-blue', breached: 'pill-rose', met: 'pill-emerald', paused: 'pill-slate', na: 'pill-slate', none: 'pill-slate' };
function tkFmtRemaining(ms) {
  const m = Math.max(0, Math.ceil((ms || 0) / 60000));
  if (m < 60) return (t('tk.sla.inMin') || '{n}m').replace('{n}', m);
  const h = Math.floor(m / 60);
  if (h < 48) return (t('tk.sla.inHour') || '{n}h').replace('{n}', h);
  return (t('tk.sla.inDay') || '{n}d').replace('{n}', Math.floor(h / 24));
}
function tkSlaLabel(leg) {
  if (!leg || leg.state === 'none' || leg.state === 'na') return t('tk.sla.na');
  if (leg.state === 'met') return t('tk.sla.met');
  if (leg.state === 'breached') return t('tk.sla.breached');
  if (leg.state === 'paused') return t('tk.sla.paused') + ' · ' + tkFmtRemaining(leg.remainingMs);
  return tkFmtRemaining(leg.remainingMs);
}
function tkSlaBadge(leg) {
  const cls = TK_SLA_PILL[(leg && leg.state) || 'none'] || 'pill-slate';
  const clock = leg?.state === 'due' ? ` data-sla-end="${Date.now()+Number(leg.remainingMs)}"` : '';
  return `<span class="pill ${cls}"${clock}>${esc(tkSlaLabel(leg))}</span>`;
}
setInterval(() => {
  if (document.hidden) return;
  document.querySelectorAll('[data-sla-end]').forEach(b => {
    const left = Number(b.dataset.slaEnd)-Date.now();
    if (left > 0) { b.textContent=tkFmtRemaining(left); return; }
    b.textContent=t('tk.sla.breached');
    b.classList.replace('pill-blue','pill-rose');
    delete b.dataset.slaEnd;
  });
}, 15000);

function slaDue(leg) {
  if (!leg || !leg.dueAt || leg.state === 'paused') return '';
  return ` <span class="cell-sub">· ${esc(t('tk.sla.target'))} ${esc(new Date(leg.dueAt).toLocaleString(i18nLang(), {dateStyle:'short',timeStyle:'short'}))}</span>`;
}

function deskTime(value,withTime=true){
  if(!value)return '—';
  return new Date(value).toLocaleString(i18nLang(),{dateStyle:'short',...(withTime?{timeStyle:'short'}:{})});
}

function deskLabelFields(root) {
  root.querySelectorAll('.form-field').forEach(field=>{
    const label=field.querySelector('label');
    const control=field.querySelector('input:not([type=hidden]),select,textarea');
    if(!label||!control)return;
    if(!control.id)control.id=control.parentElement.closest('[id]').id+'-input';
    label.htmlFor=control.id;
  });
}

function deskValidate(root,prefix){
  const subject=$(`#${prefix}-c-subject`,root);
  const amount=$(`#${prefix}-c-amount`,root);
  const invalid=!subject.value.trim()?subject:amount?.getClientRects().length && !amount.validity.valid?amount:null;
  if(!invalid)return true;
  invalid.focus();
  invalid.setAttribute('aria-invalid','true');
  invalid.addEventListener('input',()=>invalid.removeAttribute('aria-invalid'),{once:true});
  toast(t(invalid===subject?'mtk.subjectReq':'desk.amount'),'error');
  return false;
}

Views.tickets = async function (el, params = {}) {
  const canCreate = Auth.canIam('ticket', 'create') || Auth.canIam('ticket', 'manage');
  const canUpdate = Auth.canIam('ticket', 'update') || Auth.canIam('ticket', 'manage');
  const canAssign = canUpdate && (Auth.canIam('ticket', 'assign') || Auth.canIam('ticket', 'manage'));
  const canManage = Auth.canIam('ticket', 'manage');
  const canReport = Auth.canIam('ticket', 'report');
  const canConfigure = Auth.canIam('ticket', 'configure');
  const canWorkload = Auth.canIam('ticket', 'workload');
  const canDocRead = Auth.canIam('document', 'read');
  const canDocUpload = Auth.canIam('document', 'upload') || Auth.canIam('document', 'create');
  const canDocDelete = Auth.canIam('document', 'delete');
  const canLinkProblem = Auth.canIam('problem', 'update') || Auth.canIam('problem', 'manage');
  let mode = localStorage.getItem('tk_mode') === 'board' ? 'board' : 'list';

  const generation=el.dataset.navGen;
  const [staff, stats0, catsRes, cannedRes, problemsRes, tplRes, workflow] = await Promise.all([
    api('/tickets/assignees').catch(() => []),
    api('/tickets/stats').catch(() => null),
    api('/tickets/categories').catch(() => []),
    api('/tickets/canned').catch(() => []),
    canLinkProblem ? api('/problems?limit=500').catch(() => []) : Promise.resolve([]),
    api('/request-templates').catch(() => []),
    api('/tickets/transitions').catch(() => null),
  ]);
  if(el.dataset.navGen!==generation)return;
  let transitions = workflow?.transitions;
  const mayMove = (from,to,approval) => (from===to || (!transitions || transitions[from]?.includes(to))
    && ((!approval || approval === 'approved') || !['resolved','closed'].includes(to))
    && (from===to || !['pending','waiting'].includes(approval) || to!=='in_progress'));
  let templates = (Array.isArray(tplRes) ? tplRes : []).filter((tp) => tp.enabled !== false);
  const problemsList = Array.isArray(problemsRes) ? problemsRes : [];
  const probLabel = (p) => `${p.number} · ${p.title}`;
  const catList = Array.isArray(catsRes) ? catsRes : [];
  // <option>s for a category <select>; keeps a legacy/current value that is no
  // longer in the managed list so it isn't silently dropped on save.
  const catOptions = (sel) => {
    const opts = sel && !catList.includes(sel) ? [sel, ...catList] : catList;
    return opts.map((c) => `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(c)}</option>`).join('');
  };
  let canned = Array.isArray(cannedRes) ? cannedRes : [];
  let sortKey = 'created';
  let sortOrder = 'desc';
  let searchTerm = '';
  let searchTimer = null;
  let page = 0, revision = 0;
  const pageSize = 100;
  let visibleTickets = [];
  const selected = new Set(); // bulk-select ids for the current painted list

  // KPI strip: open · unassigned · SLA-breached · resolved today.
  const statsHtml = (s) => {
    if (!s) return '';
    const card = (label, val, icon, tone) => `<div class="card card-pad metric">
      <div class="metric-top"><h3 class="card-title">${esc(label)}</h3>${iconChip(icon, tone)}</div>
      <div class="metric-value">${val}</div></div>`;
    const compliance = s.slaCompliance != null
      ? (s.slaCompliance >= 90 ? 'var(--emerald-600)' : s.slaCompliance >= 75 ? 'var(--amber-600)' : 'var(--rose-600)') : '';
    const extra = (s.slaCompliance != null || s.csatCount)
      ? `<div style="display:flex;gap:22px;flex-wrap:wrap;margin:-6px 0 16px;padding:0 2px;font-size:13px">
          ${s.slaCompliance != null ? `<span><span class="cell-sub">${esc(t('tk.slaCompliance'))}:</span> <strong style="color:${compliance}">%${s.slaCompliance}</strong> <span class="cell-sub">(30${esc(t('tk.daysShort'))})</span></span>` : ''}
          ${s.csatCount ? `<span><span class="cell-sub">${esc(t('tk.csatAvg'))}:</span> <strong>${esc(String(s.csatAvg))} / 5</strong> <span class="cell-sub">(${s.csatCount} ${esc(t('tk.votes'))})</span></span>` : ''}
        </div>` : '';
    return `<div class="grid grid-4" style="margin-bottom:${extra ? '10px' : '16px'}">
      ${card(t('tk.kpiOpen'), s.open, 'confirmation_number', 'indigo')}
      ${card(t('tk.kpiUnassigned'), s.unassigned, 'person_off', s.unassigned ? 'amber' : 'emerald')}
      ${card(t('tk.kpiBreached'), s.breached, 'warning', s.breached ? 'rose' : 'emerald')}
      ${card(t('tk.kpiResolvedToday'), s.resolvedToday, 'task_alt', 'blue')}
    </div>${extra}`;
  };
  const staffList = Array.isArray(staff) ? staff : [];

  // Searchable pickers (datalist): build unique label→id maps for requester + asset.
  // Keep the queue fast. Resolve directories only when opening an editor.
  let peoplePromise,assetPromise;
  const getPeople=()=>peoplePromise ||= fetchInventoryPages('/employees?status=Active',1000).catch(()=>{peoplePromise=null;return [];});
  const getAssets=()=>assetPromise ||= fetchInventoryPages('/assets',1000).catch(()=>{assetPromise=null;return [];});
  const empLabel = (e) => [e.fullName, e.department || e.title].filter(Boolean).join(' · ') || e.fullName || '—';
  const assetLabel = (x) => [x.assetTag, [x.brand, x.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ');


  const canBulk = canUpdate;
  const pill = (cls, label) => `<span class="pill ${cls}">${esc(label)}</span>`;
  const avatar = (name) => `<span class="tk-assignee"><span class="tk-avatar">${esc(initials(name))}</span><span>${esc(name)}</span></span>`;
  const waitBadge = tk => tk.approvalStatus === 'waiting' ? pill('pill-amber', t('mtk.apMissing')) : '';
  const rowHtml = (tk) => `<tr data-open="${esc(tk.id)}" class="tk-row prio-${esc(tk.priority)}" style="cursor:pointer">
      ${canBulk ? `<td class="tk-selcell"><input type="checkbox" class="tk-sel" aria-label="${esc(tk.number)}" data-id="${esc(tk.id)}"></td>` : ''}
      <td class="mono tk-num"><button type="button" class="btn-link">${esc(tk.number)}</button></td>
      <td><span class="tk-type"><span class="ms ms-sm">${tk.type === 'request' ? 'assignment' : 'bolt'}</span>${esc(tkTypeLabel(tk.type))}</span></td>
      <td><div class="cell-title">${esc(tk.subject)}</div>${tk.assetTag ? `<div class="cell-sub"><span class="ms ms-sm" style="vertical-align:-3px">devices</span> ${esc(tk.assetTag)}</div>` : ''}</td>
      <td>${pill(TK_STATUS_PILL[tk.status], tkStatusLabel(tk.status))} ${waitBadge(tk)}</td>
      <td>${pill(TK_PRIORITY_PILL[tk.priority], tkPriorityLabel(tk.priority))}</td>
      <td>${tkSlaBadge(tk.sla && tk.sla.resolve)}</td>
      <td class="cell-sub">${esc(tk.requesterName || '—')}${tk.requesterVip ? ` <span class="pill pill-amber">${esc(t('emp.vip'))}</span>` : ''}</td>
      <td>${tk.assigneeName ? avatar(tk.assigneeName) : `<span class="tk-unassigned">${esc(t('tk.unassigned'))}</span>`}</td>
      <td class="cell-sub tk-date">${esc(deskTime(tk.createdAt,false))}</td>
    </tr>`;

  const sortTh = (key, label) => {
    const arrow = sortKey === key ? (sortOrder === 'asc' ? ' ▲' : ' ▼') : '';
    return `<th class="tk-sortable${sortKey === key ? ' active' : ''}" data-sort="${key}">${esc(label)}${arrow}</th>`;
  };
  /* Nine columns become nine label/value rows on a phone, so one ticket fills
     the screen and the subject — the only part anyone reads while scanning —
     lands in the middle of the stack. The card leads with the subject and shows
     the rest only where it earns the space: the asset line when the ticket is
     about one, the VIP chip for a VIP requester, and the SLA badge only while
     the clock still means something (a met, paused or absent target is not
     something to act on). Priority is the card's left edge and one quiet
     coloured word, so status stays the only filled chip.

     The requester is deliberately absent: printed next to the assignee it was
     just a second unlabelled name, and nobody triaging a queue needs it before
     opening the ticket. */
  const mCardHtml = (tk) => {
    const leg = tk.sla && tk.sla.resolve;
    const live = leg && (leg.state === 'due' || leg.state === 'breached');
    return `<div class="m-rec-card prio-${esc(tk.priority)}" data-open="${esc(tk.id)}" role="button" tabindex="0">
      <div class="m-rec-top">
        <span class="m-rec-num mono">${esc(tk.number)}</span>
        ${tk.requesterVip ? `<span class="pill pill-amber">${esc(t('emp.vip'))}</span>` : ''}
        <span class="m-rec-state">${pill(TK_STATUS_PILL[tk.status], tkStatusLabel(tk.status))} ${waitBadge(tk)}</span>
      </div>
      <div class="m-rec-title">${esc(tk.subject)}</div>
      ${tk.assetTag ? `<div class="m-rec-sub"><span class="ms ms-sm">devices</span>${esc(tk.assetTag)}</div>` : ''}
      <div class="m-rec-meta">
        <span class="m-rec-mark prio-${esc(tk.priority)}">${esc(t('tk.priorityOf.' + tk.priority) || tkPriorityLabel(tk.priority))}</span>
        <span class="m-rec-who">${esc(tk.assigneeName || t('tk.unassigned'))}</span>
      </div>
      ${live ? `<div class="m-rec-when">${tkSlaBadge(leg)}</div>` : ''}
    </div>`;
  };

  const mListHtml = (list) => `<div class="m-rec-list">${list.length ? list.map(mCardHtml).join('')
      : `<div class="table-empty" style="padding:24px">${esc(t('tk.none'))}</div>`}</div>`;

  const tableHtml = (list) => `<div class="card">${mListHtml(list)}<div class="table-wrap"><table class="data tk-list">
      <thead><tr>
        ${canBulk ? `<th class="tk-selcell"><input type="checkbox" id="tk-sel-all" aria-label="${esc(t('hw.selectPage'))}"></th>` : ''}
        ${sortTh('number', '#')}<th>${esc(t('tk.type'))}</th>${sortTh('subject', t('tk.subject'))}
        ${sortTh('status', t('tk.statusCol'))}${sortTh('priority', t('tk.priorityCol'))}${sortTh('sla', t('tk.slaCol'))}
        <th>${esc(t('tk.requester'))}</th><th>${esc(t('tk.assignee'))}</th>${sortTh('created', t('tk.createdCol'))}
      </tr></thead>
      <tbody id="tk-rows">${list.length ? list.map(rowHtml).join('')
        : `<tr><td colspan="${canBulk ? 10 : 9}" class="table-empty">${esc(t('tk.none'))}</td></tr>`}</tbody>
    </table></div></div>`;

  const cardHtml = (tk) => `<div class="tk-card" tabindex="0" role="button" data-approval="${esc(tk.approvalStatus||'')}" data-id="${esc(tk.id)}" data-status="${esc(tk.status)}"${canUpdate ? ' draggable="true"' : ''}>
      <div class="tk-card-top"><span class="mono cell-sub">${esc(tk.number)}</span>${pill(TK_PRIORITY_PILL[tk.priority], tkPriorityLabel(tk.priority))}</div>
      <div class="tk-card-title">${esc(tk.subject)} ${waitBadge(tk)}</div>
      <div class="tk-card-foot">${tkSlaBadge(tk.sla && tk.sla.resolve)}<span class="cell-sub">${esc(tk.assigneeName || t('tk.unassigned'))}</span></div>
    </div>`;

  const boardHtml = (list) => {
    const by = {}; TK_BOARD_COLUMNS.forEach((s) => { by[s] = []; });
    list.forEach((tk) => { if (by[tk.status]) by[tk.status].push(tk); });
    return `<div class="tk-board">${TK_BOARD_COLUMNS.map((s) => `
      <div class="tk-col">
        <div class="tk-col-head">${pill(TK_STATUS_PILL[s], tkStatusLabel(s))}<span class="tk-col-count" data-count="${s}">${by[s].length}</span></div>
        <div class="tk-col-body" data-col="${s}">${by[s].map(cardHtml).join('')}</div>
      </div>`).join('')}</div>`;
  };

  const paintList = (list) => {
    const box = $('#tk-content', el); if (!box) return;
    visibleTickets = list;
    selected.clear(); // a fresh paint (sort/filter/refresh) starts with no selection
    box.innerHTML = tableHtml(list);
    box.querySelectorAll('[data-open]').forEach((node) => {
      node.addEventListener('click', () => openTicket(node.dataset.open));
      if (node.getAttribute('role') === 'button') {
        node.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTicket(node.dataset.open); }
        });
      }
    });
    box.querySelectorAll('th.tk-sortable').forEach((th) => th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (sortKey === key) sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
      else { sortKey = key; sortOrder = key === 'subject' || key === 'number' ? 'asc' : 'desc'; }
      refresh();
    }));
    // Bulk-select checkboxes (don't let a checkbox click open the ticket).
    box.querySelectorAll('.tk-sel').forEach((cb) => {
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(cb.dataset.id); else selected.delete(cb.dataset.id);
        const all = $('#tk-sel-all', box);
        if (all) {
          all.checked = selected.size === list.length && list.length > 0;
          all.indeterminate = selected.size > 0 && selected.size < list.length;
        }
        renderBulk();
      });
    });
    const selAll = $('#tk-sel-all', box);
    if (selAll) selAll.addEventListener('change', () => {
      selected.clear();
      box.querySelectorAll('.tk-sel').forEach((cb) => { cb.checked = selAll.checked; if (selAll.checked) selected.add(cb.dataset.id); });
      renderBulk();
    });
    renderBulk();
  };

  const paintBoard = (list) => {
    visibleTickets=list;
    const box = $('#tk-content', el); if (!box) return;
    selected.clear();
    visibleTickets=list;
    box.innerHTML = boardHtml(list);
    box.querySelectorAll('.tk-card').forEach((card) => {
      card.addEventListener('click', () => { if (!card.dataset.dragging) openTicket(card.dataset.id); });
      card.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();openTicket(card.dataset.id);}});
      card.addEventListener('dragstart', (e) => { card.dataset.dragging = '1'; card.classList.add('dragging'); e.dataTransfer.setData('text/plain', card.dataset.id); e.dataTransfer.effectAllowed = 'move'; });
      card.addEventListener('dragend', () => { delete card.dataset.dragging; card.classList.remove('dragging'); });
    });
    box.querySelectorAll('.tk-col-body').forEach((col) => {
      col.addEventListener('dragover', (e) => { const drag=box.querySelector('.tk-card.dragging');
        if(drag && mayMove(drag.dataset.status,col.dataset.col,drag.dataset.approval)){
          e.preventDefault(); col.classList.add('drop-target');
        } });
      col.addEventListener('dragleave', () => col.classList.remove('drop-target'));
      col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('drop-target'); onDrop(col, e.dataTransfer.getData('text/plain')); });
    });
  };

  const updateCounts = () => el.querySelectorAll('.tk-col-body').forEach((col) => {
    const span = el.querySelector(`.tk-col-count[data-count="${col.dataset.col}"]`);
    if (span) span.textContent = col.querySelectorAll('.tk-card').length;
  });

  async function onDrop(col, id) {
    const to = col.dataset.col;
    const card = id && el.querySelector(`.tk-card[data-id="${id}"]`);
    if (!canUpdate || !card || card.dataset.status === to || !mayMove(card.dataset.status,to,card.dataset.approval)) return;
    if(card.dataset.saving)return;
    const dropped=visibleTickets.find(x=>x.id===id);
    // These need words from the person moving the card, so ask before it moves.
    if(to==='cancelled'||(dropped&&needsResolution(dropped,to)&&!(dropped.resolutionCode&&dropped.resolutionNote)))
      return bulkApply({status:to},tkStatusLabel(to),$('#tk-bulk',el),[dropped].filter(Boolean));
    card.dataset.saving='1';
    const prevBody = card.parentNode;
    col.appendChild(card); card.dataset.status = to; updateCounts(); // optimistic
    try {
      await api('/tickets/' + encodeURIComponent(id), { method: 'PATCH', body: { status: to } });
      await refresh();
    } catch (err) {
      toast(err.message, 'error');
      if (prevBody) { prevBody.appendChild(card); card.dataset.status = prevBody.dataset.col; updateCounts(); }
    } finally {delete card.dataset.saving;}
  }

  function refreshStats(){
    const target=$('#tk-stats',el), current=revision;
    api('/tickets/stats').then(s=>{
      if(target?.isConnected&&current===revision&&s)target.innerHTML=statsHtml(s);
    }).catch(()=>{});
  }

  function renderBulk() {
    const box = $('#tk-bulk', el); if (!box) return;
    if (!selected.size) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'flex';
    box.innerHTML = `
      <span class="tk-bulk-count">${esc(t('tk.selected').replace('{n}', selected.size))}</span>
      ${canAssign ? `<select class="ops-select" id="tk-bulk-assign">
        <option value="">${esc(t('tk.bulkAssign'))}</option>
        <option value="__none__">${esc(t('tk.unassigned'))}</option>
        ${staffList.map((u) => `<option value="${esc(u.uid)}">${esc(u.username)}</option>`).join('')}
      </select>` : ''}
      ${canUpdate ? `<select class="ops-select" id="tk-bulk-priority">
        <option value="">${esc(t('tk.bulkPriority'))}</option>
        ${TK_PRIORITY.map((p) => `<option value="${p}">${esc(tkPriorityLabel(p))}</option>`).join('')}
      </select>` : ''}
      ${canUpdate ? `<select class="ops-select" id="tk-bulk-status">
        <option value="">${esc(t('tk.bulkStatus'))}</option>
        ${TK_STATUS.map((s) => `<option value="${s}">${esc(tkStatusLabel(s))}</option>`).join('')}
      </select>` : ''}
      <button class="btn btn-outline btn-sm" id="tk-bulk-clear" style="margin-left:auto">${esc(t('tk.clearSel'))}</button>`;
    const actions = { assign: 'assigneeUserId', priority: 'priority', status: 'status' };
    for (const [action, field] of Object.entries(actions)) {
      $('#tk-bulk-' + action, box)?.addEventListener('change', ({target}) => {
        if (!target.value) return;
        const patch = { [field]: target.value === '__none__' ? null : target.value };
        const label = target.selectedOptions[0].textContent;
        target.selectedIndex = 0;
        bulkApply(patch, label, box);
      });
    }
    $('#tk-bulk-clear', box)?.addEventListener('click', () => { selected.clear(); el.querySelectorAll('.tk-sel, #tk-sel-all').forEach((cb) => { cb.checked = cb.indeterminate = false; }); renderBulk(); });
  }

  const needsResolution = (tk, to) => ['resolved','closed'].includes(to) && !['resolved','closed'].includes(tk.status);

  function bulkApply(patch, label, slot, specific) {
    const targets = specific || visibleTickets.filter(tk => selected.has(tk.id));
    if(patch.status && targets.some(tk=>!mayMove(tk.status,patch.status,tk.approvalStatus))){
      toast(t('desk.bulkConflict'),'error');return;
    }
    if (!targets.length) return;
    const title = t('tk.bulkReview').replace('{n}', targets.length);
    const before = tk => patch.status ? tkStatusLabel(tk.status)
      : patch.priority ? tkPriorityLabel(tk.priority) : tk.assigneeName || t('tk.unassigned');
    const askCode = targets.some(tk => needsResolution(tk, patch.status));
    openModal({
      title,
      body: `<ul class="bulk-preview">${targets.map(tk => `<li>
        <strong>${esc(tk.number)}</strong><span>${esc(tk.subject)}</span>
        <span>${esc(before(tk))} → <strong>${esc(label)}</strong></span>
      </li>`).join('')}</ul>
      ${askCode ? `<div class="form-field" style="margin:14px 0"><label for="tk-bulk-rescode">${esc(t('tk.resolutionCode'))} *</label>
        <select required id="tk-bulk-rescode"><option value="">—</option>${TK_RESOLUTION_CODES.map(rc => `<option value="${rc}">${esc(t('tk.rescode.' + rc))}</option>`).join('')}</select></div>` : ''}
      <label class="vf-confirm">${esc(t(patch.status==='cancelled'?'hr.cancelReasonPh':askCode?'tk.resolutionNote':'live.reason'))} *
        <textarea required id="tk-cancel-note" maxlength="8000" rows="3"></textarea></label>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
        <button class="btn btn-primary" id="tk-bulk-confirm">${esc(t('common.confirm'))}</button>`,
      onMount(overlay) {
        const reason=$('#tk-cancel-note',overlay);
        if(reason){
          const ok=$('#tk-bulk-confirm',overlay);
          ok.disabled=true;
          const code=$('#tk-bulk-rescode',overlay);
          const sync=()=>{
            patch.batchReason=reason.value.trim();
            if(['cancelled','resolved','closed'].includes(patch.status))patch.resolutionNote=patch.batchReason;
            if(code)patch.resolutionCode=code.value;
            ok.disabled=!patch.batchReason||(!!code&&!code.value);
          };
          reason.oninput=sync;
          if(code)code.onchange=sync;
          (code||reason).focus();
        }
        $('#tk-bulk-confirm',overlay).onclick = () => runBatch({
          title: label, targets, reason:patch.batchReason,slot, refresh:()=>refresh(page), identify: tk => tk.number,
          run: tk => api('/tickets/' + encodeURIComponent(tk.id), { method: 'PATCH', body: patch }),
        });
      },
    });
  }

  /* ------------------------- saved views (per browser) ------------------------- */
  const savedViewsKey = 'tk_saved_views:' + (Auth.profile?.uid || Auth.profile?.id || 'guest');
  const loadViews = () => { try { return JSON.parse(localStorage.getItem(savedViewsKey) || '[]'); } catch { return []; } };
  const storeViews = (v) => localStorage.setItem(savedViewsKey, JSON.stringify(v.slice(0, 50)));

  const currentFilters = () => ({
    search: searchTerm,
    status: $('#tk-f-status', el) ? $('#tk-f-status', el).value : 'open',
    type: $('#tk-f-type', el) ? $('#tk-f-type', el).value : '',
    priority: $('#tk-f-priority', el) ? $('#tk-f-priority', el).value : '',
    category: $('#tk-f-category', el) ? $('#tk-f-category', el).value : '',
    queue: $('#tk-f-queue', el)?.value || '',
    mine: !!($('#tk-f-mine', el) && $('#tk-f-mine', el).checked),
    sortKey, sortOrder,
  });

  const applyView = (f) => {
    searchTerm = f.search || '';
    if ($('#tk-f-search', el)) $('#tk-f-search', el).value = searchTerm;
    if ($('#tk-f-status', el)) $('#tk-f-status', el).value = f.status != null ? f.status : 'open';
    if ($('#tk-f-type', el)) $('#tk-f-type', el).value = f.type || '';
    if ($('#tk-f-priority', el)) $('#tk-f-priority', el).value = f.priority || '';
    if ($('#tk-f-category', el)) $('#tk-f-category', el).value = f.category || '';
    $('#tk-f-queue', el).value = f.queue || '';
    if ($('#tk-f-mine', el)) $('#tk-f-mine', el).checked = !!f.mine;
    sortKey = f.sortKey || 'created';
    sortOrder = f.sortOrder || 'desc';
    refresh();
  };

  function renderViewsSelect() {
    const wrap = $('#tk-views-wrap', el); if (!wrap) return;
    const views = loadViews();
    wrap.innerHTML = `<select id="tk-views" class="ops-select">
      <option value="">${esc(t('tk.views'))}</option>
      ${views.map((v, i) => `<option value="v:${i}">${esc(v.name)}</option>`).join('')}
      <option value="__save__">＋ ${esc(t('tk.saveView'))}</option>
      ${views.length ? `<option value="__manage__">${esc(t('tk.manageViews'))}…</option>` : ''}
    </select>`;
    $('#tk-views', wrap).addEventListener('change', (e) => {
      const v = e.target.value;
      if (v === '__save__') saveCurrentView();
      else if (v === '__manage__') openViewsManager();
      else if (v.startsWith('v:')) applyView(views[Number(v.slice(2))].filters);
      e.target.value = '';
    });
  }

  function saveCurrentView() {
    openModal({
      title: t('tk.saveView'),
      body: `<div class="form-field full"><label>${esc(t('tk.viewName'))}</label><input id="tk-view-name" maxlength="60" placeholder="${esc(t('tk.viewNamePh'))}"></div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button><button class="btn btn-primary" id="tk-view-save">${esc(t('common.save'))}</button>`,
      onMount(ov) {
        const inp = $('#tk-view-name', ov); inp.focus();
        $('#tk-view-save', ov).addEventListener('click', () => {
          const name = inp.value.trim(); if (!name) return;
          const views = loadViews(); views.push({ name, filters: currentFilters() }); storeViews(views);
          closeModal(); renderViewsSelect(); toast(t('tk.viewSaved'), 'success');
        });
      },
    });
  }

  function openViewsManager() {
    const views = loadViews();
    openModal({
      title: t('tk.manageViews'),
      body: views.length
        ? `<ul class="tk-views-list" style="list-style:none;padding:0;margin:0">${views.map((v, i) => `
            <li style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--outline-variant)">
              <span style="flex:1">${esc(v.name)}</span>
              <button class="btn btn-outline btn-sm tk-view-del" data-i="${i}"><span class="ms ms-sm">delete</span></button>
            </li>`).join('')}</ul>`
        : `<p class="cell-sub">${esc(t('tk.noViews'))}</p>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
      onMount(ov) {
        ov.querySelectorAll('.tk-view-del').forEach((b) => b.addEventListener('click', () => {
          const cur = loadViews(); cur.splice(Number(b.dataset.i), 1); storeViews(cur);
          closeModal(); renderViewsSelect(); openViewsManager();
        }));
      },
    });
  }

  const setMode = (m) => {
    const filters = currentFilters();
    mode = m;
    localStorage.setItem('tk_mode', m);
    render();
    applyView(filters);
  };

  const render = () => {
    el.innerHTML = `
      ${pageHead(t('tk.title'), t('tk.subtitle'),
        `${canReport ? `<button class="btn btn-outline" id="tk-report"><span class="ms">insights</span> ${esc(t('tk.report'))}</button>` : ''}`
        + `${canConfigure ? `<details class="desk-config"><summary class="btn btn-outline"><span class="ms">tune</span>${esc(t('common.settings'))}<span class="ms">expand_more</span></summary><div><button class="btn btn-outline" id="tk-templates" ><span class="ms">assignment</span> ${esc(t('rt.title'))}</button>` : ''}`
        + `${canConfigure ? `<button class="btn btn-outline" id="tk-sla"><span class="ms">schedule</span> ${esc(t('tk.slaSettings'))}</button>` : ''}`
        + `${canConfigure ? `<button class="btn btn-outline" id="tk-workflow"><span class="ms">account_tree</span> ${esc(t('wf.title'))}</button>` : ''}`
        + `${canConfigure ? `<button class="btn btn-outline" id="tk-rules"><span class="ms">bolt</span> ${esc(t('atr.title'))}</button></div></details>` : ''}`
        + `<button class="btn btn-outline" id="tk-calendar"><span class="ms">calendar_month</span>${esc(t('tk.calendar'))}</button>`
        + `${canCreate ? `<button class="btn btn-primary" id="tk-new" ><span class="ms">add</span> ${esc(t('tk.new'))}</button>` : ''}`)}
      <div id="tk-stats">${statsHtml(stats0)}</div>
      ${canWorkload ? `<details class="card card-pad flow18" id="team18"><summary>${ui18('team')}</summary><div></div></details>` : ''}
      <div class="card desk-tools"><div class="desk-line">
        <div class="seg" role="tablist">
          <button class="seg-btn ${mode === 'list' ? 'active' : ''}" id="tk-mode-list"><span class="ms ms-sm">list</span> ${esc(t('tk.viewList'))}</button>
          <button class="seg-btn ${mode === 'board' ? 'active' : ''}" id="tk-mode-board"><span class="ms ms-sm">view_kanban</span> ${esc(t('tk.viewBoard'))}</button>
        </div>
        <input type="search" id="tk-f-search" class="ops-select" placeholder="${esc(t('tk.searchTickets'))}" style="min-width:200px" value="${esc(searchTerm)}">
        <button type="button" id="desk-more" class="btn btn-outline" aria-expanded="false" aria-controls="desk-filters">
          <span class="ms">tune</span>${esc(t('common.filter'))} <span id="desk-count"></span></button>
        <span id="tk-views-wrap"></span>
        <button class="btn btn-outline btn-sm" id="tk-csv"><span class="ms ms-sm">download</span> ${esc(t('tk.exportCsv'))}</button>
        </div><div id="desk-filters" class="desk-filters">
        <select id="tk-f-queue"  class="ops-select" aria-label="${esc(t('tk.queues'))}">
          <option value="">${esc(t('tk.queues'))}</option>
          <option value="slaSoon">${esc(t('v18.soon'))}</option>
          <option value="slaLate">${esc(t('v18.late'))}</option>
          <option value="general">${esc(t('tk.general'))}</option>
          <option value="waiting">${esc(t('mtk.apMissing'))}</option>
        </select>
        <select id="tk-f-status"  class="ops-select" ${mode === 'board' ? 'style="display:none"' : ''}>
          <option value="open">${esc(t('tk.filterOpen'))}</option>
          <option value="">${esc(t('tk.filterAll'))}</option>
          ${TK_STATUS.map((s) => `<option value="${s === 'open' ? 'exact-open' : s}">${esc(tkStatusLabel(s))}</option>`).join('')}
        </select>
        <select id="tk-f-type" class="ops-select">
          <option value="">${esc(t('tk.allTypes'))}</option>
          <option value="incident">${esc(tkTypeLabel('incident'))}</option>
          <option value="request">${esc(tkTypeLabel('request'))}</option>
        </select>
        <select id="tk-f-priority" class="ops-select">
          <option value="">${esc(t('tk.allPriorities'))}</option>
          ${TK_PRIORITY.map((p) => `<option value="${p}">${esc(tkPriorityLabel(p))}</option>`).join('')}
        </select>
        ${catList.length ? `<select id="tk-f-category" class="ops-select">
          <option value="">${esc(t('tk.allCategories'))}</option>
          ${catList.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
        </select>` : ''}
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px">
          <input type="checkbox" id="tk-f-mine"> ${esc(t('tk.mineOnly'))}</label>
        <button class="btn btn-ghost btn-sm" id="desk-clear" aria-label="${esc(t('desk.reset'))}" title="${esc(t('desk.reset'))}"><span class="ms">filter_alt_off</span></button></div>
      </div>
      <div id="tk-bulk" class="tk-bulk" style="display:none"></div>
      <div id="tk-content"></div><div class="desk-pages" id="desk-pages"></div>`;
    const more=$('#desk-more',el);
    more.onclick=()=>{
      const expanded=more.closest('.desk-tools').classList.toggle('expanded');
      more.setAttribute('aria-expanded',String(expanded));
    };
    $('#desk-clear',el).onclick=()=>applyView({});
    const settings=el.querySelector('.desk-config');
    if(settings){
      settings.addEventListener('click',e=>{if(e.target.closest('button'))settings.open=false;});
      settings.onkeydown=e=>{if(e.key==='Escape'){settings.open=false;settings.querySelector('summary').focus();}};
      settings.onfocusout=()=>setTimeout(()=>{if(!settings.contains(document.activeElement))settings.open=false;},100);
    }
    for (const select of el.querySelectorAll('.desk-filters select')) select.setAttribute('aria-label',select.options[0].text);
    $('#tk-f-search',el).setAttribute('aria-label',t('tk.searchTickets'));

    $('#tk-calendar',el)?.addEventListener('click',showCalendar);
    const nb = $('#tk-new', el);
    if (nb) nb.addEventListener('click', openCreate);
    const sb = $('#tk-sla', el);
    if (sb) sb.addEventListener('click', openSlaEditor);
    const wb = $('#tk-workflow', el);
    if (wb) wb.addEventListener('click', openWorkflowEditor);
    const rb = $('#tk-rules', el);
    if (rb) rb.addEventListener('click', openRulesEditor);
    const tb = $('#tk-templates', el);
    if (tb) tb.addEventListener('click', openRequestTemplates);
    $('#tk-report', el)?.addEventListener('click', openReport);
    $('#tk-mode-list', el)?.addEventListener('click', () => { if (mode !== 'list') setMode('list'); });
    $('#tk-mode-board', el)?.addEventListener('click', () => { if (mode !== 'board') setMode('board'); });
    const reload = () => refresh();
    $('#tk-f-status', el)?.addEventListener('change', e=>{
      if (['resolved','closed','cancelled'].includes(e.target.value)) $('#tk-f-queue',el).value='';
      reload();
    });
    $('#tk-f-type', el)?.addEventListener('change', reload);
    $('#tk-f-priority', el)?.addEventListener('change', reload);
    $('#tk-f-category', el)?.addEventListener('change', reload);
    $('#tk-f-mine', el)?.addEventListener('change', () => {
      if ($('#tk-f-queue', el).value === 'general') $('#tk-f-queue', el).value = '';
      reload();
    });
    if (canWorkload) workload18(el);
    $('#tk-f-queue', el).addEventListener('change', e => {
      if (e.target.value === 'general') $('#tk-f-mine', el).checked = false;
      if (e.target.value) $('#tk-f-status', el).value = 'open';
      reload();
    });
    $('#tk-f-search', el)?.addEventListener('input', (e) => {
      revision++;
      searchTerm = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(refresh, 300);
    });
    $('#tk-csv', el)?.addEventListener('click', exportCsv);
    renderViewsSelect();
  };

  // Shared query string from the active filters (mode-aware).
  function filterQs() {
    const qs = new URLSearchParams();
    const type = $('#tk-f-type', el)?.value;
    const priority = $('#tk-f-priority', el)?.value;
    const category = $('#tk-f-category', el)?.value;
    const mine = $('#tk-f-mine', el)?.checked;
    if (searchTerm.trim()) qs.set('search', searchTerm.trim());
    if (type) qs.set('type', type);
    if (priority) qs.set('priority', priority);
    if (category) qs.set('category', category);
    const queue = $('#tk-f-queue', el)?.value;
    if (queue) qs.set('queue', queue);
    if (mine && Auth.profile) qs.set('assignee', Auth.profile.uid);
    if (mode === 'board') {
      qs.set('board', '1');
    } else {
      const status = $('#tk-f-status', el)?.value;
      if (status === 'open') qs.set('open', '1'); else if (status) qs.set('status', status === 'exact-open' ? 'open' : status);
      qs.set('sort', sortKey); qs.set('order', sortOrder);
    }
    return qs;
  }

  async function exportCsv() {
    const qs = filterQs();
    let arr;
    try { arr = await fetchInventoryPages('/tickets?' + qs, 1000); }
    catch(err){ toast(err.message,'error'); return; }
    const cell = v => '"' + csvCell(v).replace(/"/g,'""') + '"';
    const headers = ['#', ...['type','subject','statusCol','priorityCol','category','requester','assignee','createdCol','sla.resolution','slaCol'].map(k=>cell(t('tk.'+k)))];
    const rows = arr.map((tk) => [
      tk.number, tkTypeLabel(tk.type), tk.subject, tkStatusLabel(tk.status), tkPriorityLabel(tk.priority),
      tk.category || '', tk.requesterName || '', tk.assigneeName || '',
      deskTime(tk.createdAt),
      tk.sla && tk.sla.resolve && tk.sla.resolve.dueAt ? deskTime(tk.sla.resolve.dueAt) : '',
      tk.sla && tk.sla.resolve ? tkSlaLabel(tk.sla.resolve) : '',
    ].map(cell).join(','));
    const csv = '﻿' + [headers.join(','), ...rows].join('\r\n'); // BOM for Excel/Turkish chars
    downloadTextFile(`tickets-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    toast(t('tk.exported').replace('{n}', arr.length), 'success');
  }

  async function refresh(nextPage = 0) {
    clearTimeout(searchTimer);
    const box = $('#tk-content',el);
    if (!box || !box.isConnected || generation!==el.dataset.navGen) return;
    const request = ++revision;
    const pager = $('#desk-pages',el);
    const qs = filterQs();
    const filters=currentFilters();
    const active=[mode==='list'&&filters.status!=='open',filters.mine,filters.priority,filters.type,filters.category,filters.queue].filter(Boolean).length;
    $('#desk-count',el).textContent=active?'('+active+')':'';
    box.setAttribute('aria-busy','true');
    if(mode === 'list'){
      qs.set('limit',pageSize+1);
      qs.set('offset',pageSize*nextPage);
    }
    try {
      const rows = mode === 'board' ? await fetchInventoryPages('/tickets?' + qs,500) : await api('/tickets?' + qs);
      if(request!==revision || !box.isConnected) return;
      if(!rows.length && nextPage>0) return refresh(nextPage-1);
      refreshStats();
      page = nextPage;
      pager.replaceChildren();
      if(mode==='board') paintBoard(rows);
      else {
        paintList(rows.slice(0,pageSize));
        if(page || rows.length>pageSize){
          pager.innerHTML=`<button class="btn btn-outline" ${page?'':'disabled'}>${esc(t('desk.prev'))}</button>
            <span>${page*pageSize+1}–${page*pageSize+visibleTickets.length}</span>
            <button class="btn btn-outline" ${rows.length>pageSize?'':'disabled'}>${esc(t('desk.next'))}</button>`;
          pager.firstElementChild.onclick=()=>refresh(page-1);
          pager.lastElementChild.onclick=()=>refresh(page+1);
        }
      }
    } catch(err){
      if(request!==revision || !box.isConnected)return;
      selected.clear(); renderBulk(); pager.replaceChildren();
      box.innerHTML=`<div class="card table-empty" role="alert">${esc(t('desk.unavailable'))} <button class="btn btn-outline">${esc(t('error.retry'))}</button></div>`;
      box.querySelector('button').onclick=()=>refresh(nextPage);
    } finally { if(request===revision) box.removeAttribute('aria-busy'); }
  }

  async function openRequestTemplates() {
    let tpls,cfg;
    try { [tpls,cfg]=await Promise.all([api('/request-templates'),api('/approvals/config')]); }
    catch(err){toast(err.message,'error');return;}
    const loaded = Array.isArray(tpls) ? tpls : [];
    // Parallel steps move as one group, even when adjacent steps are reordered.
    const STEP_ICON = { manager: 'person', manager2: 'supervisor_account', department: 'apartment' };
    const stepMeta = (tok) => {
      if (tok === 'role:it') return { icon: 'groups', label: t('rt.itTeam') };
      if (tok.startsWith('emp:')) return { icon: 'account_balance', label: t('rt.specificPerson') };
      return { icon: STEP_ICON[tok] || 'person', label: lvlLabel(tok) };
    };
    // One draggable step row. emp: steps carry an inline person picker + threshold.
    const stepRowHtml = (tok, threshold) => {
      if(typeof tok==='object'){
        return `<div class="rt-step" draggable="true" data-group="${esc(JSON.stringify(tok.levels))}">
          <span class="rt-drag ms">drag_indicator</span><span class="rt-step-no"></span>
          <span class="rt-step-label">${esc(tok.levels.map(lvlLabel).join(' · '))}</span>
          <select class="rt-group-mode ops-select" aria-label="${esc(t('rt.chainLabel'))}">
            ${['all','any'].map(m=>`<option value="${m}" ${m===tok.mode?'selected':''}>${esc(t(m==='all'?'rt.parAll':'rt.parAny'))}</option>`).join('')}
          </select>
          <button type="button" class="rt-step-del" aria-label="${esc(t('common.remove'))}"><span class="ms">close</span></button>
        </div>`;
      }
      const m = stepMeta(tok); const isEmp = tok.startsWith('emp:');
      return `<div class="rt-step" draggable="true" data-token="${esc(tok)}">
        <span class="rt-drag ms" title="${esc(t('rt.dragHint'))}">drag_indicator</span>
        <span class="rt-step-no"></span>
        <span class="rt-step-ic" style="background:${isEmp ? 'var(--primary)' : 'var(--surface)'};color:${isEmp ? '#fff' : 'var(--primary)'}"><span class="ms ms-sm">${m.icon}</span></span>
        ${isEmp
          ? `<div class="rt-emp-host" data-empid="${esc(tok.slice(4))}"></div>
             <input class="rt-emp-amt" type="number" min="0" step="0.01" value="${esc(threshold != null ? threshold : '')}" placeholder="${esc(t('rt.thresholdPh').replace('₺', appCurrency()))}" title="${esc(t('rt.amountThresholdHint'))}">`
          : `<span class="rt-step-label">${esc(m.label)}</span>`}
        <button class="rt-step-del" type="button" title="${esc(t('common.remove') || 'Remove')}"><span class="ms ms-sm">close</span></button>
      </div>`;
    };
    const rowHtml = (tp) => {
      const chain = tp?.approvalLevels || [];
      const threshold = (tp && tp.amountThreshold != null) ? tp.amountThreshold : '';
      return `<div class="rt-card" data-id="${esc((tp && tp.id) || '')}">
        <div class="rt-card-head">
          <div class="rt-field rt-grow"><label class="rt-lbl">${esc(t('rt.name'))}</label>
            <input class="rt-name" maxlength="160" placeholder="${esc(t('rt.namePh'))}" value="${esc((tp && tp.name) || '')}"></div>
          <div class="rt-field rt-cat-field"><label class="rt-lbl">${esc(t('tk.category'))}</label>
            <input class="rt-cat" placeholder="${esc(t('rt.catPh'))}" value="${esc((tp && tp.category) || '')}"></div>
          <label class="rt-toggle"><input type="checkbox" class="rt-en" ${(tp && tp.enabled !== false) ? 'checked' : ''}> ${esc(t('rt.enabled'))}</label>
          <button class="btn btn-ghost btn-sm rt-del" type="button" title="${esc(t('common.remove') || 'Remove')}"><span class="ms">delete</span></button>
        </div>
        <div class="rt-field rt-desc-field"><label class="rt-lbl">${esc(t('rt.description'))} <span class="cell-sub">${esc(t('rt.descHint'))}</span></label>
          <input class="rt-desc" maxlength="2000" placeholder="${esc(t('rt.descPh'))}" value="${esc((tp && tp.description) || '')}"></div>
        <div class="rt-section">
          <div class="rt-sec-head"><span class="rt-lbl">${esc(t('rt.chainLabel'))}</span>
            <span class="rt-sec-hint">${esc(t('rt.dragHint'))}</span></div>
          <div class="rt-chain">${chain.map((tok) => stepRowHtml(tok, threshold)).join('')}</div>
          <p class="rt-chain-empty"${chain.length ? ' hidden' : ''}>${esc(t('rt.chainEmpty'))}</p>
          <button class="btn btn-outline btn-sm rt-addstep" type="button"><span class="ms ms-sm">add</span> ${esc(t('rt.addStep'))}</button>
        </div>
      </div>`;
    };
    openModal({
      title: t('rt.title'),
      wide: true,
      body: `<div class="rt-config">
          <label class="rt-config-main">
            <input type="checkbox" id="rt-approvals-on" ${cfg.enabled ? 'checked' : ''}>
            <strong>${esc(t('rt.enableApprovals'))}</strong></label>
          <div class="rt-config-timers">
            <label class="rt-config-rem" title="${esc(t('rt.reminderHint'))}">
              <span class="ms ms-sm" style="vertical-align:-3px">notifications_active</span> ${esc(t('rt.reminderDays'))}
              <input type="number" id="rt-reminder-days" min="0" max="90" step="1" value="${esc(cfg.reminderDays || 0)}"></label>
            <label class="rt-config-rem" title="${esc(t('rt.escalateHint'))}">
              <span class="ms ms-sm" style="vertical-align:-3px">trending_up</span> ${esc(t('rt.escalateDays'))}
              <input type="number" id="rt-escalate-days" min="0" max="90" step="1" value="${esc(cfg.escalateDays || 0)}"></label>
          </div>
        </div>
        <p class="rt-off-warn" id="rt-off-warn"${cfg.enabled ? ' hidden' : ''}><span class="ms ms-sm">warning</span> ${esc(t('rt.approvalsOffWarn'))}</p>
        <p class="cell-sub rt-hint">${esc(t('rt.enableApprovalsSub'))} ${esc(t('rt.hint'))}</p>
        <div class="ws-task">
          ${['purchase','software','access'].map(k=>`<button type="button" class="btn btn-outline btn-sm" data-preset="${k}"><span class="ms">add</span>${esc(t('ws.'+k))}</button>`).join('')}
        </div>
        <div id="rt-list">${(loaded.length ? loaded : [null]).map(rowHtml).join('')}</div>
        <button class="btn btn-outline btn-sm rt-add-btn" id="rt-add" type="button"><span class="ms ms-sm">add</span> ${esc(t('rt.add'))}</button>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
             <button class="btn btn-primary" id="rt-save">${esc(t('common.save'))}</button>`,
      onMount(ov) {
        const listEl = $('#rt-list', ov);
        // The chains below look identical whether or not they will ever run, so
        // say it next to the switch that decides it — and follow the switch.
        const offWarn = $('#rt-off-warn', ov);
        $('#rt-approvals-on', ov)?.addEventListener('change', (e) => { if (offWarn) offWarn.hidden = e.target.checked; });
        const wireDel = () => listEl.querySelectorAll('.rt-del').forEach((b) => { b.onclick = () => b.closest('.rt-card').remove(); });
        // Number every chain's steps (1,2,3…) after add / remove / reorder.
        const renumber = (scope) => {
          const cards = scope ? [scope] : [...listEl.querySelectorAll('.rt-card')];
          cards.forEach((c) => {
            const steps = [...c.querySelectorAll('.rt-chain .rt-step')];
            steps.forEach((s, i) => { const n = s.querySelector('.rt-step-no'); if (n) n.textContent = i + 1; });
            const empty = c.querySelector('.rt-chain-empty'); if (empty) empty.hidden = steps.length > 0;
          });
        };
        // Mount a person picker on any emp step that doesn't have one yet.
        const mountPickers = () => listEl.querySelectorAll('.rt-emp-host').forEach((host) => {
          if (host._picker) return;
          host._picker = mountEmployeeSearchField(host, { name: 'rt-emp', placeholder: t('rt.finalApproverPh') });
          const empId = host.dataset.empid || '';

          if (empId) api('/employees/' + encodeURIComponent(empId))
            .then((e) => { if (e && !host._picker.getId() && !host.querySelector('input:focus')) host._picker.setSelected({ id: e.id, fullName: e.fullName, department: e.department, email: e.email }); })
            .catch(() => {});
        });
        // Drag-reorder: which step should the dragged one go before, given cursor Y.
        const getAfter = (chain, y) => {
          let closest = { offset: -Infinity, el: null };
          chain.querySelectorAll('.rt-step:not(.rt-dragging)').forEach((el) => {
            const b = el.getBoundingClientRect(); const off = y - b.top - b.height / 2;
            if (off < 0 && off > closest.offset) closest = { offset: off, el };
          });
          return closest.el;
        };
        // Options shown in the "add step" picker dialog.
        const STEP_OPTS = [
          { v: 'manager', icon: 'person', label: t('rt.manager') },
          { v: 'manager2', icon: 'supervisor_account', label: t('rt.manager2') },
          { v: 'department', icon: 'apartment', label: t('rt.department') },
          { v: 'role:it', icon: 'groups', label: t('rt.itTeam') },
          { v: 'emp', icon: 'account_balance', label: t('rt.specificPerson') },
        ];
        const wireCard = (card) => {
          const chain = card.querySelector('.rt-chain');
          const addBtn = card.querySelector('.rt-addstep');
          // Clicking "Add step" opens a small stacked dialog — robust, no dropdown
          // to dismiss. Picking an option appends the step and closes the dialog.
          addBtn.addEventListener('click', () => {
            openModal({
              title: t('rt.addStep'),
              stack: true,
              body: `<div class="rt-addgrid">${STEP_OPTS.map((o) => `<button type="button" class="rt-addopt" data-add="${esc(o.v)}"><span class="rt-addopt-ic"><span class="ms">${o.icon}</span></span><span>${esc(o.label)}</span></button>`).join('')}</div>`,
              foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>`,
              onMount(mov) {
                mov.querySelectorAll('.rt-addopt').forEach((b) => b.addEventListener('click', () => {
                  const tok = b.dataset.add === 'emp' ? 'emp:' : b.dataset.add;
                  if (tok !== 'emp:' && [...chain.querySelectorAll('.rt-step')].some((s) => s.dataset.token === tok)) { closeModal(); return; }
                  chain.insertAdjacentHTML('beforeend', stepRowHtml(tok, ''));
                  mountPickers(); renumber(card); closeModal();
                }));
              },
            });
          });
          chain.addEventListener('click', (e) => { const d = e.target.closest('.rt-step-del'); if (!d) return; d.closest('.rt-step').remove(); renumber(card); });
          chain.addEventListener('dragstart', (e) => { const s = e.target.closest('.rt-step'); if (!s) return; s.classList.add('rt-dragging'); e.dataTransfer.effectAllowed = 'move'; });
          chain.addEventListener('dragend', (e) => { const s = e.target.closest('.rt-step'); if (s) s.classList.remove('rt-dragging'); renumber(card); });
          chain.addEventListener('dragover', (e) => { e.preventDefault(); const dragging = chain.querySelector('.rt-dragging'); if (!dragging) return; const after = getAfter(chain, e.clientY); if (after == null) chain.appendChild(dragging); else chain.insertBefore(dragging, after); });
        };
        [...listEl.querySelectorAll('.rt-card')].forEach(wireCard);
        wireDel(); mountPickers(); renumber();

        ov.querySelectorAll('[data-preset]').forEach(button=>button.onclick=()=>{
          const kind=button.dataset.preset;
          const name=t('ws.'+kind);
          if([...listEl.querySelectorAll('.rt-name')].some(n=>n.value===name))return;
          const levels={purchase:['manager'],software:['manager','role:it'],access:['department','role:it']};
          listEl.insertAdjacentHTML('beforeend',rowHtml({name,category:name,approvalLevels:levels[kind],enabled:true}));
          const card=listEl.lastElementChild;
          wireCard(card);wireDel();mountPickers();renumber(card);
          card.querySelector('.rt-name').focus();
        });
        $('#rt-add', ov).addEventListener('click', () => {
          listEl.insertAdjacentHTML('beforeend', rowHtml(null));
          const card = listEl.lastElementChild; wireCard(card); wireDel(); mountPickers(); renumber(card);
        });
        listEl.oninput=e=>{
          if(!e.target.matches('.rt-emp-amt'))return;
          e.target.closest('.rt-card').querySelectorAll('.rt-emp-amt').forEach(n=>{if(n!==e.target)n.value=e.target.value;});
        };
        $('#rt-save', ov).addEventListener('click', async event => {
          const save=event.currentTarget;
          const panel=$('.modal-body',ov);
          const invalid=panel.querySelector('input:invalid');
          if(invalid){ invalid.reportValidity();return; }
          save.disabled=true;
          panel.inert=true;
          try {
            const rows = [...listEl.querySelectorAll('.rt-card')].map((r) => {
              // Steps in their on-screen (dragged) order → an ordered token chain.
              const steps = []; let amountThreshold = null;
              [...r.querySelectorAll('.rt-chain .rt-step')].forEach((s) => {
                if(s.dataset.group){
                  steps.push({levels:JSON.parse(s.dataset.group),mode:s.querySelector('select').value});
                  return;
                }
                const tok = s.dataset.token;
                if (tok && tok.startsWith('emp')) {
                  const host = s.querySelector('.rt-emp-host'); const empId = host && host._picker ? host._picker.getId() : null;
                  if (!empId)throw new Error(t('desk.templateError'));
                  if (empId) {
                    steps.push('emp:' + empId);
                    const amtRaw = (s.querySelector('.rt-emp-amt').value || '').trim();
                    if (amountThreshold == null && amtRaw !== '' && Number(amtRaw) >= 0) amountThreshold = Number(amtRaw);
                  }
                } else if (tok) steps.push(tok);
              });
              const approvalLevels=steps;
              if(steps.length>6)throw new Error(t('desk.templateError'));
              return { id: r.dataset.id || null, name: r.querySelector('.rt-name').value.trim(), description: r.querySelector('.rt-desc').value.trim(), category: r.querySelector('.rt-cat').value.trim(), approvalLevels, amountThreshold, enabled: r.querySelector('.rt-en').checked };
            });
            if(rows.some(r=>!r.name && (r.id||r.description||r.category||r.approvalLevels.length||r.enabled)))throw new Error(t('desk.templateError'));
            const saved=await api('/request-templates',{
              method:'PUT',
              body:{
                items:rows.filter(r=>r.name),
                removed:loaded.filter(orig=>!rows.some(r=>r.id===orig.id)).map(orig=>orig.id),
                approvals:{
                  enabled:$('#rt-approvals-on',ov).checked,
                  reminderDays:Number($('#rt-reminder-days',ov).value),
                  escalateDays:Number($('#rt-escalate-days',ov).value),
                }
              }
            });
            templates=saved.filter(r=>r.enabled);
            if(ov.isConnected)closeModal();toast(t('common.saved'),'success');
          }catch(err){toast(err.message,'error');}
          finally{save.disabled=false;panel.inert=false;}
        });
      },
    });
  }

  function openReport() {
    const number = new Intl.NumberFormat(i18nLang(), {maximumFractionDigits: 2});
    const percent = new Intl.NumberFormat(i18nLang(), {style:'percent'});
    const fmtH = h => h == null ? '—' : (h >= 24
      ? number.format(Math.round(h / 2.4) / 10) + ' ' + t('tk.daysShort')
      : number.format(h) + ' ' + t('tk.hoursShort'));
    const pctTxt = p => p == null ? '—' : percent.format(p / 100);
    const metric = (label, val, sub) => `<div class="card card-pad metric">
      <div class="metric-top"><h3 class="card-title">${esc(label)}</h3></div>
      <div class="metric-value">${esc(String(val))}</div>${sub ? `<div class="cell-sub">${esc(sub)}</div>` : ''}</div>`;
    const PRIO_COLOR = { urgent: 'var(--rose-600,#e11d48)', high: 'var(--amber-600,#d97706)', medium: 'var(--primary)', low: 'var(--outline)' };
    // Grouped daily bar chart: opened (primary) vs resolved (emerald).
    /**
     * Opened vs resolved per day.
     *
     * The bars used to be laid out at a fixed 14px pitch and the SVG given that
     * same intrinsic width, so a four-day filter drew a 116px chart pinned to the
     * left of a 900px panel. The day slot is now derived from the range: it grows
     * to fill the panel when there are few days and stops shrinking at a floor,
     * where the chart scrolls instead of turning into a smear.
     *
     * Labels thinned out on `i % ceil(n/12)`, which is 1 for any range under
     * twelve days — so a short range labelled EVERY bar, and "08-03" is wider
     * than the slot it sat in. They now thin on the space a label actually needs.
     */
    const trendChart = (trend) => {
      if (!trend || !trend.length) return '';
      const n = trend.length;
      const max = Math.max(1, ...trend.map((d) => Math.max(d.opened, d.resolved)));
      const VBW = 900;            // viewBox units ≈ the panel's own width
      const MIN_PITCH = 15;       // below this a day is unreadable — scroll instead
      const pad = 12; const h = 150; const base = h - 22;
      const pitch = Math.max(MIN_PITCH, (VBW - pad * 2) / n);
      const w = Math.round(pad * 2 + n * pitch);
      const bw = Math.max(4, Math.min(18, Math.round(pitch * 0.34)));
      const groupW = bw * 2 + 2;
      const LABEL_W = 34;         // "08-03" plus breathing room, in viewBox units
      const every = Math.max(1, Math.ceil(LABEL_W / pitch));
      const bars = trend.map((d, i) => {
        const gx = pad + i * pitch + (pitch - groupW) / 2;
        const oh = Math.round(d.opened / max * (base - 8));
        const rh = Math.round(d.resolved / max * (base - 8));
        const mid = gx + groupW / 2;
        // Count the grid back from the LAST day rather than forward from the
        // first. Forcing the final label on top of a forward grid puts it a
        // single slot from its neighbour whenever the range does not divide
        // evenly — which is most ranges.
        const showLbl = (n - 1 - i) % every === 0;
        const lbl = showLbl
          ? `<text x="${mid.toFixed(1)}" y="${h - 6}" font-size="11" fill="var(--on-surface-variant)" text-anchor="middle">${esc(d.date.slice(5))}</text>`
          : '';
        return `<rect x="${gx.toFixed(1)}" y="${base - oh}" width="${bw}" height="${oh}" rx="2" fill="var(--primary)"><title>${esc(d.date)}: ${d.opened} ${esc(t('tk.reportOpened'))}</title></rect>`
          + `<rect x="${(gx + bw + 2).toFixed(1)}" y="${base - rh}" width="${bw}" height="${rh}" rx="2" fill="var(--emerald-600,#059669)"><title>${esc(d.date)}: ${d.resolved} ${esc(t('tk.reportResolved'))}</title></rect>${lbl}`;
      }).join('');
      // Only a range too dense to fit needs to scroll; anything shorter fills the
      // panel and stays whole.
      const scrolls = w > VBW;
      const svg = `<svg viewBox="0 0 ${w} ${h}" ${scrolls ? `width="${w}"` : 'width="100%"'} height="${h}"
        preserveAspectRatio="xMidYMid meet" style="${scrolls ? 'max-width:none' : 'display:block'}"
        role="img" aria-label="${esc(t('tk.reportTrend'))}">${bars}<line x1="${pad}" y1="${base}" x2="${w - pad}" y2="${base}" stroke="var(--outline-variant)"/></svg>`;
      return `<div class="tkr-legend"><span><i style="background:var(--primary)"></i> ${esc(t('tk.reportOpened'))}</span><span><i style="background:var(--emerald-600,#059669)"></i> ${esc(t('tk.reportResolved'))}</span></div>
        <div class="tkr-chart-scroll"${scrolls ? '' : ' style="overflow-x:visible"'}>${svg}</div>`;
    };
    const hBars = (items, labelFn, colorFn) => {
      const max = Math.max(1, ...items.map((x) => x.n));
      return `<div class="tkr-hbars">${items.map((x) => `<div class="tkr-hbar-row">
        <span class="tkr-hbar-label">${esc(labelFn(x))}</span>
        <div class="tkr-hbar"><i style="width:${Math.round(x.n / max * 100)}%;background:${colorFn ? colorFn(x) : 'var(--primary)'}"></i></div>
        <span class="cell-sub tkr-hbar-n">${x.n}</span></div>`).join('')}</div>`;
    };
    const renderReport = (rep) => {
      const maxN = Math.max(1, ...rep.csat.distribution.map((d) => d.n));
      return `
        <h3 class="tkr-h">${esc(t('tk.reportVolume'))}</h3>
        <div class="grid grid-4">
          ${metric(t('tk.reportOpened'), rep.volume.opened, `${rep.volume.openedIncidents} ${tkTypeLabel('incident')} · ${rep.volume.openedRequests} ${tkTypeLabel('request')}`)}
          ${metric(t('tk.reportResolved'), rep.volume.resolved)}
          ${metric(t('tk.reportClosed'), rep.volume.closed)}
          ${metric(t('tk.csat'), rep.csat.avg != null ? number.format(rep.csat.avg) + ' / 5' : '—', `${rep.csat.count} ${t('tk.votes')}`)}
        </div>
        <h3 class="tkr-h">${esc(t('tk.reportTrend'))}</h3>
        ${trendChart(rep.trend)}
        <div class="grid grid-2" style="margin-top:16px">
          <div><h3 class="tkr-h" style="margin-top:0">${esc(t('tk.priorityCol'))}</h3>
            ${hBars(rep.byPriority || [], (x) => tkPriorityLabel(x.priority), (x) => PRIO_COLOR[x.priority] || 'var(--primary)')}</div>
          <div><h3 class="tkr-h" style="margin-top:0">${esc(t('tk.category'))}</h3>
            ${(rep.byCategory && rep.byCategory.length) ? hBars(rep.byCategory, (x) => x.category) : `<p class="cell-sub">${esc(t('tk.none'))}</p>`}</div>
        </div>
        <h3 class="tkr-h">${esc(t('tk.slaCol'))}
          <button class="btn btn-outline btn-sm" id="tkr-sla-csv" style="float:right"><span class="ms ms-sm">download</span> CSV</button></h3>
        <p class="cell-sub" style="margin:-4px 0 8px">${esc(t('tk.slaExportHint'))}</p>
        <div class="grid grid-4">
          ${metric(t('tk.sla.response'), pctTxt(rep.sla.responseCompliance), `${t('tk.reportAvg')} ${fmtH(rep.sla.avgResponseHours)}`)}
          ${metric(t('tk.sla.resolution'), pctTxt(rep.sla.resolutionCompliance), `${t('tk.reportAvg')} ${fmtH(rep.sla.avgResolutionHours)}`)}
        </div>
        <h3 class="tkr-h">${esc(t('tk.csat'))}</h3>
        <div class="tkr-csat">${rep.csat.distribution.slice().reverse().map((d) => `<div class="tkr-csat-row">
          <span class="tkr-csat-star">${d.rating}★</span><div class="tkr-bar"><i style="width:${Math.round(d.n / maxN * 100)}%"></i></div>
          <span class="cell-sub">${d.n}</span></div>`).join('')}</div>
        <h3 class="tkr-h">${esc(t('tk.reportByAgent'))} <button class="btn btn-outline btn-sm" id="tkr-csv" style="float:right"><span class="ms ms-sm">download</span> CSV</button></h3>
        <p class="cell-sub" style="margin:-4px 0 8px">${esc(t('tk.reportAgentHint'))}</p>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>${esc(t('tk.assignee'))}</th><th>${esc(t('tk.reportResolved'))}</th><th>${esc(t('tk.reportClosed'))}</th><th>${esc(t('tk.reportAvgRes'))}</th><th>${esc(t('tk.slaCompliance'))}</th><th>${esc(t('tk.csat'))}</th></tr></thead>
          <tbody>${rep.agents.length ? rep.agents.map((a) => `<tr data-agent="${esc(a.userId || '')}" style="cursor:pointer">
            <td><button class="attn-link" style="margin:0;color:var(--primary)">${esc(a.agent)}<span class="ms ms-sm" aria-hidden="true">chevron_right</span></button></td><td>${a.resolved}</td><td>${a.closed}</td>
            <td>${fmtH(a.avgResolutionHours)}</td><td>${pctTxt(a.slaCompliance)}<div class="cell-sub">${a.slaMeasured ?? '—'} / ${a.resolved}</div></td>
            <td>${a.csatAvg != null ? number.format(a.csatAvg) + ' / 5' : '—'}<div class="cell-sub">${a.votes ?? 0} ${esc(t('tk.votes'))}</div></td></tr>`).join('')
            : `<tr><td colspan="6" class="table-empty">${esc(t('tk.none'))}</td></tr>`}</tbody>
        </table></div>`;
    };
    /**
     * SLA export: one row per ticket, both clocks beside their targets.
     *
     * The panel above answers "did we hit target"; a percentage cannot be traced
     * back to a priority, an agent or a requester. This is the same window's
     * tickets laid out so a breach can be attributed rather than argued about.
     *
     * Booleans are written as met/missed/n-a rather than true/false/empty: an
     * empty cell in a spreadsheet reads as "no data", and a ticket whose clock
     * never applied is a different thing from one that missed.
     */
    const exportSla = async (from, to) => {
      const data = await api(`/tickets/report/sla?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
        .catch(() => null);
      if (!data || !Array.isArray(data.rows)) { toast(t('common.error') || 'Error', 'error'); return; }
      if (!data.rows.length) { toast(t('tk.none'), 'error'); return; }

      const met = (v) => (v === true ? t('tk.slaMet') : v === false ? t('tk.slaMissed') : t('tk.slaNa'));
      const dt = (v) => (v ? String(v).replace('T', ' ').slice(0, 19) : '');
      const num = (v) => (v == null ? '' : String(v));
      const cols = [
        ['number', (r) => r.number], ['type', (r) => r.type], ['subject', (r) => r.subject],
        ['status', (r) => r.status], ['scope', (r) => r.state],
        ['priority', (r) => r.priority], ['impact', (r) => r.impact], ['urgency', (r) => r.urgency],
        ['category', (r) => r.category || ''],
        ['requester', (r) => r.requesterName || ''], ['requesterDepartment', (r) => r.requesterDepartment || ''],
        ['requesterCompany', (r) => r.requesterCompany || ''], ['requesterVip', (r) => (r.requesterVip ? 'VIP' : '')],
        ['assignee', (r) => r.assigneeName || ''],
        ['createdAt', (r) => dt(r.createdAt)], ['firstResponseAt', (r) => dt(r.firstResponseAt)],
        ['resolvedAt', (r) => dt(r.resolvedAt)], ['closedAt', (r) => dt(r.closedAt)],
        ['responseDueAt', (r) => dt(r.responseDueAt)], ['responseHours', (r) => num(r.responseHours)],
        ['responseTargetHours', (r) => num(r.responseTargetHours)],
        ['responseOverMinutes', (r) => num(r.responseOverMinutes)], ['responseSla', (r) => met(r.responseMet)],
        ['resolveDueAt', (r) => dt(r.resolveDueAt)], ['resolutionHours', (r) => num(r.resolutionHours)],
        ['resolutionTargetHours', (r) => num(r.resolutionTargetHours)],
        ['resolutionOverMinutes', (r) => num(r.resolutionOverMinutes)], ['resolutionSla', (r) => met(r.resolutionMet)],
        ['slaPausedAt', (r) => dt(r.slaPausedAt)],
        ['resolutionCode', (r) => r.resolutionCode || ''], ['csat', (r) => num(r.csatRating)],
      ];
      const esc2 = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [cols.map((c) => esc2(c[0])).join(',')];
      data.rows.forEach((r) => lines.push(cols.map((c) => esc2(c[1](r))).join(',')));
      // BOM so Excel opens Turkish characters correctly, matching the other exports.
      downloadTextFile(`sla-report-${data.from}_${data.to}.csv`, '\uFEFF' + lines.join('\r\n'));
      toast(t('tk.slaExported').replace('{n}', data.rows.length), 'success');
    };

    const exportAgents = (rep) => {
      const rows = [['Agent', 'Resolved', 'Closed', 'AvgResolutionHours', 'SLACompliance%', 'CSATAvg', 'SLAMeasured', 'CSATVotes']];
      rep.agents.forEach((a) => rows.push([a.agent, a.resolved, a.closed, a.avgResolutionHours ?? '', a.slaCompliance ?? '', a.csatAvg ?? '', a.slaMeasured, a.votes]));
      const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
      downloadTextFile(`ticket-report-${rep.from}_${rep.to}.csv`, csv);
    };
    const openAgentDetail = async (userId, from, to) => {
      const data = await api(`/tickets/report/agent?userId=${encodeURIComponent(userId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).catch(() => null);
      if (!data) { toast(t('common.error') || 'Error', 'error'); return; }
      const prPill = (p) => pill(TK_PRIORITY_PILL[p], tkPriorityLabel(p));
      const resolvedRows = data.resolved.map((r) => `<tr data-open="${esc(r.id || '')}" style="cursor:pointer">
          <td class="mono">${esc(r.number)}</td><td><div class="cell-title">${esc(r.subject)}</div>${r.category ? `<div class="cell-sub">${esc(r.category)}</div>` : ''}</td>
          <td>${prPill(r.priority)}</td><td>${fmtH(r.resolutionHours)}</td>
          <td>${r.slaMet == null ? '—' : (r.slaMet ? `<span class="pill pill-emerald">${esc(t('tk.sla.met'))}</span>` : `<span class="pill pill-rose">${esc(t('tk.sla.breached'))}</span>`)}</td>
          <td>${r.csatRating ? '★'.repeat(r.csatRating) : '—'}</td>
          <td class="cell-sub">${esc(deskTime(r.resolvedAt,false))}</td></tr>`).join('');
      const openRows = data.open.map((r) => `<tr data-open="${esc(r.id || '')}" style="cursor:pointer">
          <td class="mono">${esc(r.number)}</td><td><div class="cell-title">${esc(r.subject)}</div></td>
          <td>${prPill(r.priority)}</td><td>${pill(TK_STATUS_PILL[r.status], tkStatusLabel(r.status))}</td>
          <td class="cell-sub">${esc(deskTime(r.createdAt,false))}</td></tr>`).join('');
      openModal({
        title: `${data.agent} · ${data.from} → ${data.to}`,
        xwide: true,
        stack: true,
        body: `
          <h3 class="tkr-h" style="margin-top:0">${esc(t('tk.reportResolved'))} <span class="pill pill-slate">${data.resolved.length}</span></h3>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>#</th><th>${esc(t('tk.subject'))}</th><th>${esc(t('tk.priorityCol'))}</th><th>${esc(t('tk.reportAvgRes'))}</th><th>SLA</th><th>${esc(t('tk.csat'))}</th><th>${esc(t('tk.reportResolved'))}</th></tr></thead>
            <tbody>${resolvedRows || `<tr><td colspan="7" class="table-empty">${esc(t('tk.none'))}</td></tr>`}</tbody></table></div>
          ${data.closed?.length ? `<details class="report-closed">
            <summary>${esc(t('tk.reportClosed'))} · ${data.closed.length}</summary>
            ${data.closed.map(r => `<button class="btn btn-outline" data-open="${esc(r.id)}">
              <span class="mono">${esc(r.number)}</span> ${esc(r.subject)} <small>${esc(fmtDateTime(r.closedAt))}</small>
            </button>`).join('')}
          </details>` : ''}
          <h3 class="tkr-h">${esc(t('tk.reportAgentOpen'))} <span class="pill pill-amber">${data.open.length}</span></h3>
          <div class="table-wrap"><table class="data">
            <thead><tr><th>#</th><th>${esc(t('tk.subject'))}</th><th>${esc(t('tk.priorityCol'))}</th><th>${esc(t('tk.statusCol'))}</th><th>${esc(t('tk.createdCol'))}</th></tr></thead>
            <tbody>${openRows || `<tr><td colspan="5" class="table-empty">${esc(t('tk.none'))}</td></tr>`}</tbody></table></div>`,
        foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
        onMount(ov) {
          ov.querySelectorAll('tr[data-open], .report-closed [data-open]').forEach((tr) => tr.addEventListener('click', () => {
            // Stacked with a way back: the manager is going through a list,
            // not leaving the report.
            if (tr.dataset.open) openTicket(tr.dataset.open, { back: true });
          }));
        },
      });
    };
    /* ---- Advanced tab: the breakdowns behind the summary, plus the workbook ---- */

    /** Opened / resolved / backlog over the window. Backlog is the line that
     *  matters: daily counts never show whether the queue is growing. */
    const backlogChart = (daily) => {
      if (!daily || !daily.length) return '';
      const n = daily.length;
      const vals = daily.map((d) => d.backlog);
      const hi = Math.max(0, ...vals); const lo = Math.min(0, ...vals);
      const span = Math.max(1, hi - lo);
      const VBW = 900; const pad = 12; const h = 130; const top = 10;
      const plot = h - top - 22;
      const x = (i) => pad + (n === 1 ? (VBW - pad * 2) / 2 : (i * (VBW - pad * 2)) / (n - 1));
      const y = (v) => top + plot - ((v - lo) / span) * plot;
      const line = daily.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.backlog).toFixed(1)}`).join(' ');
      const zero = y(0);
      const every = Math.max(1, Math.ceil(34 / ((VBW - pad * 2) / n)));
      const labels = daily.map((d, i) => ((n - 1 - i) % every === 0
        ? `<text x="${x(i).toFixed(1)}" y="${h - 6}" font-size="11" fill="var(--on-surface-variant)" text-anchor="middle">${esc(d.date.slice(5))}</text>`
        : '')).join('');
      return `<svg viewBox="0 0 ${VBW} ${h}" width="100%" height="${h}" preserveAspectRatio="xMidYMid meet"
        style="display:block" role="img" aria-label="${esc(t('tk.repBacklog'))}">
        <line x1="${pad}" y1="${zero.toFixed(1)}" x2="${VBW - pad}" y2="${zero.toFixed(1)}" stroke="var(--outline-variant)" stroke-dasharray="3 3"/>
        <path d="${line}" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linejoin="round"/>
        ${labels}</svg>`;
    };

    /** Compliance table: a percentage next to the count it was computed from —
     *  100% of two tickets and 100% of two hundred are not the same claim. */
    const complianceRows = (rows) => (rows && rows.length ? `
      <div class="table-wrap"><table class="data">
        <thead><tr><th>${esc(t('tk.repBreakdown'))}</th><th>${esc(t('tk.reportResolved'))}</th>
          <th>${esc(t('tk.slaCompliance'))}</th><th>${esc(t('tk.repAvgOver'))}</th></tr></thead>
        <tbody>${rows.map((r) => `<tr>
          <td class="cell-title">${esc(r.key)}</td>
          <td>${r.resolved}</td>
          <td>${r.compliance == null ? '—' : `${r.compliance}% <span class="cell-sub">(${r.met}/${r.measurable})</span>`}</td>
          <td>${r.avgOverMinutes == null ? '—' : esc(fmtH(Math.round(r.avgOverMinutes / 6) / 10))}</td>
        </tr>`).join('')}</tbody></table></div>` : `<p class="cell-sub">${esc(t('tk.none'))}</p>`);

    const renderAdvanced = (d) => {
      const has = (k) => d.sections.includes(k);
      const bars = (rows, cf) => hBars(rows.map((r) => ({ ...r, n: r.n != null ? r.n : r.resolved })), (x) => x.key, cf);
      return `
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap">
          <span class="cell-sub">${esc(d.from)} → ${esc(d.to)}</span>
          <span style="flex:1"></span>
          <button class="btn btn-primary btn-sm" id="tkr-xlsx"><span class="ms ms-sm">download</span> ${esc(t('tk.repExcel'))}</button>
        </div>
        <p class="cell-sub" style="margin:-6px 0 14px">${esc(t('tk.repExcelHint'))}</p>

        ${has('workload') ? `
        <h3 class="tkr-h">${esc(t('tk.repBacklog'))}
          <span class="cell-sub" style="float:right;font-weight:400">${esc(t('tk.repNetBacklog').replace('{n}', d.workload.netBacklog > 0 ? '+' + d.workload.netBacklog : d.workload.netBacklog))}</span></h3>
        <div class="tkr-chart-scroll" style="overflow-x:visible">${backlogChart(d.workload.daily)}</div>` : ''}

        ${has('sla') ? `
        <h3 class="tkr-h">${esc(t('tk.repSlaByPriority'))}</h3>
        ${complianceRows(d.sla.byPriority)}
        <h3 class="tkr-h">${esc(t('tk.repSlaByAgent'))}</h3>
        ${complianceRows(d.sla.byAgent)}
        <h3 class="tkr-h">${esc(t('tk.repWorst'))}</h3>
        ${d.sla.worst.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>${esc(t('tk.number'))}</th><th>${esc(t('tk.subject'))}</th><th>${esc(t('tk.priority'))}</th>
            <th>${esc(t('tk.assignee'))}</th><th>${esc(t('tk.repOver'))}</th></tr></thead>
          <tbody>${d.sla.worst.slice(0, 10).map((r) => `<tr>
            <td class="mono">${esc(r.number)}</td><td>${esc(r.subject)}</td>
            <td>${esc(tkPriorityLabel(r.priority))}</td><td>${esc(r.assignee)}</td>
            <td>${esc(fmtH(Math.round(r.overMinutes / 6) / 10))}</td></tr>`).join('')}</tbody></table></div>`
          : `<p class="cell-sub">${esc(t('tk.none'))}</p>`}` : ''}

        ${has('csat') ? `
        <h3 class="tkr-h">${esc(t('tk.repCsatByAgent'))}</h3>
        ${d.csat.byAgent.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>${esc(t('tk.assignee'))}</th><th>${esc(t('tk.repVotes'))}</th><th>${esc(t('tk.repAvg'))}</th><th>${esc(t('tk.repLow'))}</th></tr></thead>
          <tbody>${d.csat.byAgent.map((r) => `<tr><td class="cell-title">${esc(r.key)}</td><td>${r.votes}</td>
            <td>${r.avg == null ? '—' : number.format(r.avg) + ' / 5'}</td><td>${r.low || '—'}</td></tr>`).join('')}</tbody></table></div>`
          : `<p class="cell-sub">${esc(t('tk.none'))}</p>`}` : ''}

        ${has('inventory') ? `
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:16px;margin-top:14px">
          <div><h3 class="tkr-h" style="margin-top:0">${esc(t('tk.repFleetAge'))}</h3>
            ${bars(d.inventory.ageBuckets)}</div>
          <div><h3 class="tkr-h" style="margin-top:0">${esc(t('tk.repByCompany'))}</h3>
            ${bars(d.inventory.byCompany)}</div>
        </div>` : ''}`;
    };

    let summaryVersion=0, advancedVersion=0;
    const loadAdvanced = async (ov, key) => {
      const request=++advancedVersion;
      const box = $('#tkr-more', ov);
      const [from, to] = key.split('_');
      box.innerHTML = `<p class="cell-sub">${esc(t('common.loading') || '…')}</p>`;
      const d = await api(`/tickets/report/advanced?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
        .catch(() => null);
      if(request!==advancedVersion||!box.isConnected)return;
      if (!d) { box.textContent=t('common.error');return; }
      box.innerHTML = renderAdvanced(d);
      $('#tkr-xlsx', box)?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try {
          await downloadAuthed(`/api/tickets/report/advanced.xlsx?from=${encodeURIComponent(d.from)}&to=${encodeURIComponent(d.to)}`);
        } finally { b.disabled = false; }
      });
    };

    const load = async (ov, range) => {
      const request=++summaryVersion;
      const [from,to]=range.split('_');
      const box = $('#tkr-body', ov);
      box.innerHTML = `<p class="cell-sub">${esc(t('common.loading') || '…')}</p>`;
      const rep = await api(`/tickets/report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).catch(() => null);
      if(request!==summaryVersion||!box.isConnected)return;
      if (!rep) { box.textContent=t('common.error');return; }
      box.innerHTML = renderReport(rep);
      $('#tkr-csv', ov)?.addEventListener('click', () => exportAgents(rep));
      $('#tkr-sla-csv', ov)?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try { await exportSla(rep.from, rep.to); } finally { b.disabled = false; }
      });
      box.querySelectorAll('tr[data-agent]').forEach((tr) => tr.addEventListener('click', () => {
        if (tr.dataset.agent) openAgentDetail(tr.dataset.agent, rep.from, rep.to);
      }));
    };
    openModal({
      title: t('tk.report'),
      xwide: true,
      body: `<div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin-bottom:14px">
          <div class="form-field"><label>${esc(t('tk.reportFrom'))}</label><input type="date" id="tkr-from"></div>
          <div class="form-field"><label>${esc(t('tk.reportTo'))}</label><input type="date" id="tkr-to"></div>
          <button class="btn btn-outline btn-sm" id="tkr-apply">${esc(t('common.apply') || 'Apply')}</button>
        </div>
        <div class="rep-tabs" role="tablist">
          <button type="button" class="rep-tab on" data-rtab="summary" role="tab">${esc(t('tk.repTabSummary'))}</button>
          <button type="button" class="rep-tab" data-rtab="advanced" role="tab">${esc(t('tk.repTabAdvanced'))}</button>
        </div>
        <div id="tkr-body"></div>
        <div id="tkr-more" class="hidden"></div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
      onMount(ov) {
        $('#tkr-from', ov).value = new Date(Date.parse(localDay())-29*86400000).toISOString().slice(0,10);
        $('#tkr-to', ov).value = localDay();
        const from=$('#tkr-from',ov),to=$('#tkr-to',ov);
        from.required=to.required=true;
        let applied=from.value+'_'+to.value;
        let tab = 'summary';
        let advLoadedFor = null;   // the range the advanced tab currently shows
        const paint = () => {
          $('#tkr-body', ov).classList.toggle('hidden', tab !== 'summary');
          $('#tkr-more', ov).classList.toggle('hidden', tab !== 'advanced');
          ov.querySelectorAll('[data-rtab]').forEach((b) => b.classList.toggle('on', b.dataset.rtab === tab));
        };
        // The advanced tab is several extra queries, so it is fetched when it is
        // first opened and re-fetched only when the range actually moves.
        const wantAdv = () => {
          const key = applied;
          if (advLoadedFor === key) return;
          advLoadedFor = key;
          loadAdvanced(ov, key);
        };
        ov.querySelectorAll('[data-rtab]').forEach((b) => b.addEventListener('click', () => {
          tab = b.dataset.rtab; paint();
          if (tab === 'advanced') wantAdv();
        }));
        $('#tkr-apply', ov).addEventListener('click', () => {
          if(!from.reportValidity()||!to.reportValidity())return;
          if(from.value>to.value){toast(t('crb.dateOrder'),'error');return;}
          applied=from.value+'_'+to.value;
          advancedVersion++;
          load(ov,applied);
          advLoadedFor = null;
          if (tab === 'advanced') wantAdv();
        });
        paint();
        load(ov,applied);
      },
    });
  }

  async function openSlaEditor() {
    const cfg = await api('/tickets/sla').catch(() => null);
    if (!cfg) { toast(t('common.error') || 'Error', 'error'); return; }
    const field = (p, key, label, value) => `<label>
      <span>${esc(t(label))} (${esc(t('tk.mins'))})</span>
      <input type="number" required min="1" step="1" max="100000" id="sla-${p}-${key}" value="${esc(value)}">
      <output for="sla-${p}-${key}"></output></label>`;
    openModal({
      title:t('tk.slaSettings'), icon:'schedule', wide:true,
      body:`<div class="desk-sla">
        <div class="desk-info"><span class="ms">timer</span><div><strong>${esc(t('tk.slaSettings'))}</strong>
          <p>${esc(t('tk.slaHint'))}</p></div></div>
        ${[...TK_PRIORITY].reverse().map(p=>`<section>
          <div>${pill(TK_PRIORITY_PILL[p],tkPriorityLabel(p))}</div>
          ${field(p,'resp','tk.sla.response',cfg[p].responseMins)}
          ${field(p,'res','tk.sla.resolution',cfg[p].resolveMins)}
        </section>`).join('')}
        <label class="line18"><input type="checkbox" id="sla-work" ${cfg.calendar?'checked':''}>
          <span>${esc(t('desk.workdays'))}</span></label>
        <p id="sla-always">${esc(t('desk.clock'))}</p>
        <fieldset id="sla-calendar">
          <legend>Europe/Istanbul</legend>
          <label>${esc(t('desk.starts'))}<input type="time" id="sla-start" value="${esc(cfg.calendar?.start || '09:00')}"></label>
          <label>${esc(t('desk.ends'))}<input type="time" id="sla-end" value="${esc(cfg.calendar?.end || '18:00')}"></label>
          <label>${esc(t('desk.holidays'))}<textarea id="sla-holidays" placeholder="2027-01-01">${esc((cfg.calendar?.holidays || []).join('\n'))}</textarea></label>
        </fieldset>
        <label class="line18"><input type="checkbox" id="sla-escalate" ${cfg.escalateToAdmins?'checked':''}>
        <span>${ui18('late')} → ${esc(t('ops.action.admins'))}</span></label>
        <div role="alert" class="form-error"></div></div>`,
      foot:`<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
        <button class="btn btn-primary" id="sla-save">${esc(t('common.save'))}</button>`,
      onMount(ov){
        const save=$('#sla-save',ov);
        const duration = mins => [ [Math.floor(mins/1440),'day'], [Math.floor(mins/60)%24,'hour'], [mins%60,'minute'] ]
          .filter(([n])=>n>0).map(([n,unit])=>new Intl.NumberFormat(i18nLang(),{style:'unit',unit,unitDisplay:'short'}).format(n)).join(' ');
        function validate(){
          const body={};
          let valid=true;
          for(const p of TK_PRIORITY){
            const first=$(`#sla-${p}-resp`,ov), last=$(`#sla-${p}-res`,ov);
            const responseMins=first.valueAsNumber,resolveMins=last.valueAsNumber;
            body[p]={responseMins,resolveMins};
            for(const field of [first,last]){
              const ok=field.validity.valid && !(responseMins>resolveMins);
              field.setAttribute('aria-invalid',String(!ok));
              field.nextElementSibling.textContent=ok ? duration(field.valueAsNumber) : '—';
              if(!ok)valid=false;
            }
          }
          const work = $('#sla-work',ov).checked;
          $('#sla-always',ov).hidden = work;
          $('#sla-calendar',ov).hidden = !work;
          let error = valid ? '' : t('desk.badMinutes');
          if (work) {
            const start = $('#sla-start',ov).value, end = $('#sla-end',ov).value;
            const holidays = $('#sla-holidays',ov).value.split(/[\s,;]+/).filter(Boolean);
            if (!start || !end || start >= end || holidays.length > 366 ||
                holidays.some(x => !/^\d{4}-\d{2}-\d{2}$/.test(x) || !Number.isFinite(Date.parse(x)) || new Date(x).toISOString().slice(0,10) !== x)) {
              error = t('desk.calendarInvalid');
              valid = false;
            }
            body.calendar = { start, end, holidays };
          }
          $('.desk-sla .form-error',ov).textContent=error;
          save.disabled=!valid;
          return valid?body:null;
        }
        const panel=$('.desk-sla',ov);
        panel.oninput=validate;
        validate();
        save.onclick=async()=>{
          const body=validate();
          if(!body)return;
          save.disabled=true;panel.inert=true;
          try{
            body.escalateToAdmins=$('#sla-escalate',ov).checked;
            await api('/tickets/sla',{method:'PUT',body});
            if(ov.isConnected)closeModal();
            toast(t('common.saved'),'success');
          }catch(err){toast(err.message,'error');save.disabled=false;panel.inert=false;}
        };
      }
    });
  }

  // --- Workflow (status-transition) editor --------------------------------
  // Jira-like: a live directed graph of the allowed status moves + an editable
  // from→to matrix. Saves to app_settings via PUT /tickets/workflow.
  const WF_COLORS = {
    new: '#64748b', open: '#2563eb', in_progress: '#d97706', pending: '#7c3aed',
    resolved: '#059669', closed: '#475569', cancelled: '#e11d48',
  };
  const WF_TERMINAL = new Set(['resolved', 'closed', 'cancelled']);

  function wfGraph(statuses, trans) {
    const nodeW = 116, nodeH = 42, gap = 46, slot = nodeW + gap;
    const marginX = 24, centerY = 200, height = 400;
    const width = marginX * 2 + (statuses.length - 1) * slot + nodeW;
    const cx = (i) => marginX + i * slot + nodeW / 2;
    const idx = {}; statuses.forEach((s, i) => { idx[s] = i; });
    const arcs = [];
    statuses.forEach((from) => (trans[from] || []).forEach((to) => {
      const i = idx[from], j = idx[to];
      if (i == null || j == null || i === j) return;
      const span = Math.abs(j - i);
      const xi = cx(i), xj = cx(j), mx = (xi + xj) / 2;
      const up = j > i; // forward arcs bow up, backward bow down
      const y0 = up ? centerY - nodeH / 2 : centerY + nodeH / 2;
      const cpY = up ? y0 - (34 + span * 20) : y0 + (34 + span * 20);
      arcs.push(`<path d="M ${xi} ${y0} Q ${mx} ${cpY} ${xj} ${y0}" fill="none"
        stroke="${WF_COLORS[to] || '#94a3b8'}" stroke-width="2" opacity="0.75"
        marker-end="url(#wf-arrow)"></path>`);
    }));
    const nodes = statuses.map((s, i) => {
      const x = marginX + i * slot, y = centerY - nodeH / 2, c = WF_COLORS[s] || '#64748b';
      return `<g>
        <rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="10"
          fill="${c}22" stroke="${c}" stroke-width="1.5"></rect>
        <circle cx="${x + 16}" cy="${centerY}" r="5" fill="${c}"></circle>
        <text x="${x + 30}" y="${centerY + 4}" font-size="12.5" font-weight="600"
          fill="var(--on-surface)">${esc(tkStatusLabel(s))}</text>
      </g>`;
    }).join('');
    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="max-width:none">
      <defs><marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8"></path></marker></defs>
      ${arcs.join('')}${nodes}</svg>`;
  }

  async function openWorkflowEditor() {
    const wf = await api('/tickets/workflow').catch(() => null);
    if (!wf) { toast(t('common.error') || 'Error', 'error'); return; }
    const statuses = wf.statuses || TK_STATUS;
    // Mutable working copy: { from: Set(to) }.
    const state = {}; statuses.forEach((s) => { state[s] = new Set(wf.transitions[s] || []); });

    const cell = (from, to) => {
      if (from === to) return '<td class="wf-cell wf-self">·</td>';
      const on = state[from].has(to);
      return `<td class="wf-cell"><label class="wf-chk"><input type="checkbox" aria-label="${esc(tkStatusLabel(from))} → ${esc(tkStatusLabel(to))}" data-from="${from}" data-to="${to}" ${on ? 'checked' : ''}><span></span></label></td>`;
    };
    const matrix = `<table class="wf-matrix"><thead><tr>
        <th class="wf-corner">${esc(t('wf.fromTo'))}</th>
        ${statuses.map((s) => `<th><span class="wf-hdr" style="color:${WF_COLORS[s]}">${esc(tkStatusLabel(s))}</span></th>`).join('')}
      </tr></thead><tbody>
        ${statuses.map((from) => `<tr>
          <th class="wf-row-h"><span class="wf-hdr" style="color:${WF_COLORS[from]}">${esc(tkStatusLabel(from))}</span>${WF_TERMINAL.has(from) ? '' : ' <span class="wf-req" title="' + esc(t('wf.needsExit')) + '">*</span>'}</th>
          ${statuses.map((to) => cell(from, to)).join('')}
        </tr>`).join('')}
      </tbody></table>`;

    openModal({
      title: t('wf.title'), icon:'account_tree',
      xwide: true,
      body: `<p class="cell-sub" style="margin:0 0 12px">${esc(t('wf.hint'))}</p>
        <div id="wf-review" role="status"></div>
        <details class="desk-graph"><summary>${esc(t('desk.transitions'))}</summary><div class="wf-graph-scroll"><div id="wf-graph"></div></div></details>
        <p class="cell-sub wf-desktop" style="margin:14px 0 6px">${esc(t('wf.matrixHint'))}</p>
        <div class="wf-desktop" style="overflow-x:auto">${matrix}</div>
        <div class="wf-compact">
          <label for="wf-from">${esc(t('wf.fromTo'))}</label><select id="wf-from"  aria-label="${esc(t('wf.fromTo'))}">${statuses.map(key=>`<option value="${key}">${esc(tkStatusLabel(key))}</option>`).join('')}</select>
          <div id="wf-to"></div>
        </div>
        <p class="cell-sub" style="margin:10px 0 0"><span class="wf-req">*</span> ${esc(t('wf.needsExit'))}</p>
        <div class="wf-auto">
          <div class="wf-auto-head"><span class="ms">bolt</span> ${esc(t('wf.autoTitle'))}</div>
          <label class="wf-auto-row">
            <span>${esc(t('wf.autoClosePre'))}</span>
            <input type="number" id="wf-autoclose" required min="0" max="365" step="1" value="${esc(wf.autoCloseResolvedDays || 0)}">
            <span>${esc(t('wf.autoClosePost'))}</span>
          </label>
          <p class="cell-sub" style="margin:6px 0 0">${esc(t('wf.autoCloseHint'))}</p>
        </div>`,
      foot: `<button class="btn btn-ghost" id="wf-reset" style="margin-right:auto">${esc(t('wf.reset'))}</button>
             <button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
             <button class="btn btn-primary" id="wf-save">${esc(t('common.save'))}</button>`,
      onMount(ov) {
        const toObj = () => { const o = {}; statuses.forEach((s) => { o[s] = [...state[s]]; }); return o; };
        const days=$('#wf-autoclose',ov);
        const save=$('#wf-save',ov);
        const fromSelect=$('#wf-from',ov);
        function compact(){
          const from=fromSelect.value;
          $('#wf-to',ov).innerHTML=statuses.filter(k=>k!==from).map(to=>`<label><input type="checkbox" data-destination="${to}" ${state[from].has(to)?'checked':''}> ${esc(tkStatusLabel(to))}</label>`).join('');
        }
        fromSelect.onchange=compact;
        $('#wf-to',ov).onchange=e=>{
          const dest=e.target.dataset.destination;
          const box=ov.querySelector(`.wf-matrix [data-from="${fromSelect.value}"][data-to="${dest}"]`);
          box.checked=e.target.checked;
          box.dispatchEvent(new Event('change'));
          ov.querySelector(`[data-destination="${dest}"]`)?.focus({preventScroll:true});
        };
        const redraw=()=>{
          compact();
          $('#wf-graph',ov).innerHTML=wfGraph(statuses,toObj());
          const reachable=new Set(WF_TERMINAL);
          for(let previous=-1;previous!==reachable.size;){
            previous=reachable.size;
            for(const from of statuses) if([...state[from]].some(to=>reachable.has(to)))reachable.add(from);
          }
          const blocked=statuses.filter(s=>!reachable.has(s));
          const problem=blocked.length ? t('desk.blocked').replace('{states}',blocked.map(tkStatusLabel).join(', '))
            : !days.validity.valid ? t('desk.days')
            : days.valueAsNumber && !state.resolved.has('closed') ? t('desk.autoConflict') : '';
          const review=$('#wf-review',ov);
          review.textContent=problem||t('desk.flowOk');
          review.classList.toggle('invalid',!!problem);
          save.disabled=!!problem;
          ov.querySelectorAll('.wf-matrix tbody tr').forEach((tr,i)=>tr.classList.toggle('invalid',blocked.includes(statuses[i])));
        };
        days.oninput=redraw;
        redraw();
        ov.querySelectorAll('.wf-matrix input[type=checkbox]').forEach((c) => c.addEventListener('change', (e) => {
          const { from, to } = e.target.dataset;
          if (e.target.checked) state[from].add(to); else state[from].delete(to);
          redraw();
        }));
        $('#wf-save', ov).addEventListener('click', async () => {
          const autoCloseResolvedDays=days.valueAsNumber;
          save.disabled=true;
          const form=$('.modal-body',ov);
          form.inert=true;
          $('#wf-reset',ov).disabled=true;
          try { await api('/tickets/workflow', { method: 'PUT', body: { transitions: toObj(), autoCloseResolvedDays } });
            transitions=toObj();
            if(ov.isConnected)closeModal(); toast(t('common.saved'), 'success'); }
          catch(err){form.inert=false;save.disabled=false;$('#wf-reset',ov).disabled=false;toast(err.message,'error');}
        });
        // Reset repopulates the matrix to the built-in defaults locally; nothing is
        // persisted until Save, so Cancel still discards it.
        $('#wf-reset', ov).addEventListener('click', () => {
          days.value=0;
          const def = wf.defaults || {};
          statuses.forEach((s) => { state[s] = new Set(def[s] || []); });
          ov.querySelectorAll('.wf-matrix input[type=checkbox]').forEach((c) => {
            c.checked = state[c.dataset.from].has(c.dataset.to);
          });
          redraw();
          toast(t('wf.resetDone'), 'info');
        });
      },
    });
  }

  /* ------- Automation rules: "when a ticket is opened, if X then Y" ------- */

  // Field / operator vocabularies mirror ticketRuleService.FIELDS / .OPS — the
  // server re-validates both, so a stale client can only ever get a 400.
  const TR_FIELDS = ['subject', 'description', 'text', 'category', 'type', 'source',
    'requesterName', 'requesterEmail', 'requesterDepartment', 'templateName'];
  const TR_OPS = ['contains', 'not_contains', 'equals', 'not_equals',
    'starts_with', 'ends_with', 'is_empty', 'is_not_empty'];
  const TR_VALUELESS = new Set(['is_empty', 'is_not_empty']);
  const TR_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
  const TR_LEVELS = ['low', 'medium', 'high'];

  async function openRulesEditor() {
    const tree = Auth.canIamOp('employee','read') ? await api('/org/tree').catch(()=>null) : null;
    const balances = [{v:'balance:helpdesk',l:t('ws.balance')+' · Helpdesk'},
      ...(tree?.departments || []).flatMap(d=>d.teams.map(tm=>({v:'balance:'+tm.id,l:t('ws.balance')+' · '+d.name+' / '+tm.name})))];
    const saved = await api('/tickets/rules').catch(() => null);
    if (!saved) { toast(t('common.error') || 'Error', 'error'); return; }
    let rules = Array.isArray(saved) ? saved : [];

    const sel = (opts, cur, blank) => (cur && !opts.some(o=>o.v===cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '') + (blank ? `<option value="">${esc(blank)}</option>` : '')
      + opts.map((o) => `<option value="${esc(o.v)}"${o.v === cur ? ' selected' : ''}>${esc(o.l)}</option>`).join('');
    const fieldOpts = () => TR_FIELDS.map((f) => ({ v: f, l: t('atr.field.' + f) }));
    const opOpts = () => TR_OPS.map((o) => ({ v: o, l: t('atr.op.' + o) }));
    const prioOpts = () => TR_PRIORITIES.map((v) => ({ v, l: tkPriorityLabel(v) }));
    const levelOpts = () => TR_LEVELS.map((v) => ({ v, l: tkPriorityLabel(v) }));
    const agentOpts = () => staffList
      .map((u) => ({ v: u.uid, l: u.username }));

    const condRow = (c) => {
      const op = (c && c.op) || 'contains';
      return `<div class="tr-cond">
        <select class="tr-c-field ops-select">${sel(fieldOpts(), (c && c.field) || 'subject')}</select>
        <select class="tr-c-op ops-select">${sel(opOpts(), op)}</select>
        <input class="tr-c-val" maxlength="200" placeholder="${esc(t('atr.valuePh'))}"
               value="${esc((c && c.value) || '')}"${TR_VALUELESS.has(op) ? ' disabled' : ''}>
        <button type="button" class="btn btn-ghost btn-sm tr-c-del" title="${esc(t('common.remove') || 'Remove')}"><span class="ms">close</span></button>
      </div>`;
    };

    const card = (r) => {
      const a = (r && r.actions) || {};
      const conds = (r && r.conditions && r.conditions.length) ? r.conditions : [{ field: 'subject', op: 'contains', value: '' }];
      const stats = (r && r.matchCount)
        ? `<span class="cell-sub tr-stat"><span class="ms ms-sm">check_circle</span> ${esc(String(r.matchCount))} ${esc(t('atr.matches'))}${r.lastMatchedAt ? ' · ' + esc(deskTime(r.lastMatchedAt)) : ''}</span>`
        : `<span class="cell-sub tr-stat">${esc(t('atr.neverMatched'))}</span>`;
      return `<div class="rt-card tr-card" data-id="${esc((r && r.id) || '')}">
        <div class="rt-card-head">
          <div class="rt-field rt-grow"><label class="rt-lbl">${esc(t('atr.name'))}</label>
            <input class="tr-name" maxlength="120" value="${esc((r && r.name) || '')}" placeholder="${esc(t('atr.namePh'))}"></div>
          <label class="rt-toggle"><input type="checkbox" class="tr-enabled" ${r && r.enabled === false ? '' : 'checked'}> ${esc(t('atr.enabled'))}</label>
          <button type="button" class="btn btn-ghost btn-sm rt-del tr-del" title="${esc(t('common.remove') || 'Remove')}"><span class="ms">delete</span></button>
        </div>

        <div class="tr-sec">
          <div class="tr-sec-head"><span class="ms ms-sm">filter_alt</span> ${esc(t('atr.when'))}
            <select class="tr-match ops-select tr-match-sel">${sel([{ v: 'all', l: t('atr.matchAll') }, { v: 'any', l: t('atr.matchAny') }], r && r.matchAll === false ? 'any' : 'all')}</select>
          </div>
          <label class="rt-toggle"><input type="checkbox" class="tr-every" ${r && !r.conditions?.length ? 'checked':''}> ${esc(t('desk.allRules'))}</label>
          <div class="tr-conds">${conds.map(condRow).join('')}</div>
          <button type="button" class="btn btn-outline btn-sm tr-c-add"><span class="ms ms-sm">add</span> ${esc(t('atr.addCondition'))}</button>
        </div>

        <div class="tr-sec">
          <div class="tr-sec-head"><span class="ms ms-sm">bolt</span> ${esc(t('atr.then'))}</div>
          <div class="tr-actions">
            <div class="rt-field"><label class="rt-lbl">${esc(t('tk.category'))}</label>
              <select class="tr-a-cat ops-select">${sel(catList.map((c) => ({ v: c, l: c })), a.setCategory || '', t('atr.noChange'))}</select></div>
            <div class="rt-field"><label class="rt-lbl">${esc(t('tk.priorityCol'))}</label>
              <select class="tr-a-prio ops-select">${sel(prioOpts(), a.setPriority || '', t('atr.noChange'))}</select></div>
            <div class="rt-field"><label class="rt-lbl">${esc(t('tk.impact'))}</label>
              <select class="tr-a-imp ops-select">${sel(levelOpts(), a.setImpact || '', t('atr.noChange'))}</select></div>
            <div class="rt-field"><label class="rt-lbl">${esc(t('tk.urgency'))}</label>
              <select class="tr-a-urg ops-select">${sel(levelOpts(), a.setUrgency || '', t('atr.noChange'))}</select></div>
            <div class="rt-field rt-grow"><label class="rt-lbl">${esc(t('tk.assignee'))}</label>
              <select class="tr-a-asg ops-select">${sel([...balances,...agentOpts()], a.balanceTeam?'balance:'+a.balanceTeam:a.setAssigneeUserId || '', t('atr.noChange'))}</select></div>
          </div>
          <div class="rt-field tr-note-field"><label class="rt-lbl">${esc(t('atr.addNote'))}</label>
            <textarea class="tr-a-note" rows="2" maxlength="2000" placeholder="${esc(t('atr.addNotePh'))}">${esc(a.addNote || '')}</textarea></div>
        </div>

        <div class="tr-foot">
          <label class="rt-toggle"><input type="checkbox" class="tr-stop" ${r && r.stopOnMatch ? 'checked' : ''}> ${esc(t('atr.stopOnMatch'))}</label>
          ${stats}
        </div>
      </div>`;
    };

    // Read the whole editor back out of the DOM — same approach as the canned-
    // reply and category editors, so there is no parallel state to drift.
    const collect = (ov) => [...ov.querySelectorAll('.tr-card')].map((el2) => {
      const val = (q) => { const n = el2.querySelector(q); return n ? n.value.trim() : ''; };
      const actions = {};
      if (val('.tr-a-cat')) actions.setCategory = val('.tr-a-cat');
      if (val('.tr-a-prio')) actions.setPriority = val('.tr-a-prio');
      if (val('.tr-a-imp')) actions.setImpact = val('.tr-a-imp');
      if (val('.tr-a-urg')) actions.setUrgency = val('.tr-a-urg');
      if (val('.tr-a-asg').startsWith('balance:')) actions.balanceTeam = val('.tr-a-asg').slice(8);
      else if (val('.tr-a-asg')) actions.setAssigneeUserId = val('.tr-a-asg');
      if (val('.tr-a-note')) actions.addNote = val('.tr-a-note');
      return {
        id: el2.dataset.id || null,
        name: val('.tr-name'),
        enabled: el2.querySelector('.tr-enabled').checked,
        matchAll: val('.tr-match') !== 'any',
        stopOnMatch: el2.querySelector('.tr-stop').checked,
        conditions: el2.querySelector('.tr-every').checked ? [] : [...el2.querySelectorAll('.tr-cond')].map((c) => ({
          field: c.querySelector('.tr-c-field').value,
          op: c.querySelector('.tr-c-op').value,
          value: c.querySelector('.tr-c-val').value.trim(),
        })),
        actions,
      };
    });

    openModal({
      title: t('atr.title'),
      wide: true,
      body: `<p class="cell-sub" style="margin:0 0 14px">${esc(t('atr.hint'))}</p>
        <div id="tr-list">${(rules.length ? rules : [null]).map(card).join('')}</div>
        <button class="btn btn-outline btn-sm rt-add-btn" id="tr-add" type="button"><span class="ms ms-sm">add</span> ${esc(t('atr.addRule'))}</button>
        <div class="wf-auto tr-test">
          <div class="wf-auto-head"><span class="ms">science</span> ${esc(t('atr.testTitle'))}</div>
          <p class="cell-sub" style="margin:0 0 10px">${esc(t('atr.testHint'))}</p>
          <div class="tr-test-grid">
            <input id="tr-t-subject" placeholder="${esc(t('atr.testSubjectPh'))}" maxlength="300">
            <select id="tr-t-source" class="ops-select">
              <option value="staff">${esc(t('atr.source.staff'))}</option>
              <option value="portal">${esc(t('atr.source.portal'))}</option>
              <option value="email">${esc(t('atr.source.email'))}</option>
            </select>
            <input id="tr-t-email" placeholder="${esc(t('atr.testEmailPh'))}" maxlength="200">
          </div>
          <textarea id="tr-t-body" rows="2" placeholder="${esc(t('atr.testBodyPh'))}" maxlength="2000" style="width:100%;margin-top:8px"></textarea>
          <div class="tr-test-grid">
            <select data-sample="type" aria-label="${esc(t('tk.type'))}"><option value="incident">${esc(tkTypeLabel('incident'))}</option><option value="request">${esc(tkTypeLabel('request'))}</option></select>
            ${['category','requesterName','requesterDepartment','templateName'].map(k=>`<input data-sample="${k}" aria-label="${esc(t('atr.field.'+k))}" placeholder="${esc(t('atr.field.'+k))}">`).join('')}
          </div>
          <button class="btn btn-outline btn-sm" id="tr-test"  type="button" style="margin-top:8px"><span class="ms ms-sm">play_arrow</span> ${esc(t('atr.runTest'))}</button>
          <div id="tr-test-out" class="tr-test-out"></div>
        </div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
             <button class="btn btn-primary" id="tr-save">${esc(t('common.save'))}</button>`,
      onMount(ov) {
        const list = $('#tr-list', ov);
        let testVersion=0;
        function invalidateTest(){
          testVersion++;
          $('#tr-test-out',ov).replaceChildren();
          for(const el of list.querySelectorAll('.tr-card')){
            const every=el.querySelector('.tr-every').checked;
            el.querySelectorAll('.tr-conds,.tr-c-add,.tr-match').forEach(n=>n.hidden=every);
          }
        }
        invalidateTest();
        ov.addEventListener('input',invalidateTest);
        ov.addEventListener('click',e=>{if(e.target.closest('.tr-del,.tr-c-add,.tr-c-del,#tr-add'))invalidateTest();});
        const draftRules=()=>{
          const items=collect(ov).filter(r=>r.id||r.name||Object.keys(r.actions).length||r.conditions.some(c=>c.value||TR_VALUELESS.has(c.op)));
          if(items.some(r=>r.conditions.some(c=>!TR_VALUELESS.has(c.op)&&!c.value)))throw new Error(t('desk.ruleError'));
          return items;
        };
        // One delegated listener for the whole editor: rows and cards come and go,
        // so per-node wiring would have to be redone on every add.
        list.addEventListener('click', (e) => {
          const del = e.target.closest('.tr-del');
          if (del) { del.closest('.tr-card').remove(); return; }
          const cdel = e.target.closest('.tr-c-del');
          if (cdel) {
            const box = cdel.closest('.tr-conds');
            if (box.querySelectorAll('.tr-cond').length > 1) cdel.closest('.tr-cond').remove();
            else toast(t('atr.needsCondition'), 'info');
            return;
          }
          const cadd = e.target.closest('.tr-c-add');
          if (cadd) {
            cadd.closest('.tr-sec').querySelector('.tr-conds')
              .insertAdjacentHTML('beforeend', condRow({ field: 'subject', op: 'contains', value: '' }));
          }
        });
        // "is empty" / "is not empty" take no value — grey the box out so the rule
        // reads the way it will actually run.
        list.addEventListener('change', (e) => {
          if (!e.target.classList.contains('tr-c-op')) return;
          const row = e.target.closest('.tr-cond');
          const box = row.querySelector('.tr-c-val');
          box.disabled = TR_VALUELESS.has(e.target.value);
          if (box.disabled) box.value = '';
        });
        $('#tr-add', ov).addEventListener('click', () => {
          list.insertAdjacentHTML('beforeend', card(null));
          list.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });

        $('#tr-test', ov).addEventListener('click', async () => {
          const out = $('#tr-test-out', ov);
          const current=++testVersion;
          const sample = {
            subject: $('#tr-t-subject', ov).value,
            description: $('#tr-t-body', ov).value,
            source: $('#tr-t-source', ov).value,
            requesterEmail: $('#tr-t-email', ov).value,
            ...Object.fromEntries([...ov.querySelectorAll('[data-sample]')].map(n=>[n.dataset.sample,n.value])),
          };
          try {
            // Test the UNSAVED draft, so a rule can be tried before committing it.
            const res = await api('/tickets/rules/test', { method: 'POST', body: { sample, items: draftRules() } });
            if(current!==testVersion)return;
            const acts = Object.entries(res.actions || {});
            out.innerHTML = res.matched.length
              ? `<div class="tr-test-hit"><strong>${esc(t('atr.testMatched'))}:</strong> ${res.matched.map((m) => `<span class="pill pill-emerald">${esc(m.name)}</span>`).join(' ')}</div>`
                + (acts.length ? `<ul class="tr-test-acts">${acts.map(([k, v]) => `<li>${esc(t('atr.act.' + k) || k)}: <strong>${esc(String(v))}</strong></li>`).join('')}</ul>` : '')
              : `<div class="cell-sub">${esc(t('atr.testNoMatch'))}</div>`;
          } catch (err) { if(current!==testVersion)return; out.innerHTML = `<div class="cell-sub" style="color:var(--rose-600)">${esc(err.message)}</div>`; }
        });

        $('#tr-save', ov).addEventListener('click', async () => {
          try {
            const items=draftRules();
            $('#tr-save',ov).disabled=true;
            $('.modal-body',ov).inert=true;
            rules = await api('/tickets/rules', { method: 'PUT', body: { items } });
            if(ov.isConnected)closeModal();
            toast(t('common.saved'), 'success');
          } catch (err) { $('#tr-save',ov).disabled=false; $('.modal-body',ov).inert=false;toast(err.message, 'error'); }
        });
      },
    });
  }

  function openCannedEditor() {
    const rowHtml = (c) => `<div class="rt-card tk-canned-card">
      <div class="rt-card-head">
        <div class="rt-field rt-grow"><label class="rt-lbl">${esc(t('tk.cannedTitle'))}</label>
          <input class="tk-cn-title" maxlength="120" value="${esc((c && c.title) || '')}" placeholder="${esc(t('tk.cannedTitlePh'))}"></div>
        <button class="btn btn-ghost btn-sm tk-cn-del" type="button" title="${esc(t('common.remove') || 'Remove')}"><span class="ms">delete</span></button>
      </div>
      <div class="rt-field" style="margin-top:10px"><label class="rt-lbl">${esc(t('tk.cannedBody'))}</label>
        <textarea class="tk-cn-body" rows="3" maxlength="4000" placeholder="${esc(t('tk.cannedBodyPh'))}">${esc((c && c.body) || '')}</textarea></div>
    </div>`;
    openModal({
      title: t('tk.cannedManage'),
      wide: true,
      stack: true, // sit on top of the ticket detail so saving doesn't close it
      body: `<p class="cell-sub" style="margin:0 0 14px">${esc(t('tk.cannedHint'))}</p>
        <div id="tk-cn-list">${(canned.length ? canned : [{ title: '', body: '' }]).map(rowHtml).join('')}</div>
        <button class="btn btn-outline btn-sm rt-add-btn" id="tk-cn-add" type="button"><span class="ms ms-sm">add</span> ${esc(t('tk.cannedAdd'))}</button>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
             <button class="btn btn-primary" id="tk-cn-save">${esc(t('common.save'))}</button>`,
      onMount(ov) {
        const list = $('#tk-cn-list', ov);
        const wireDel = () => list.querySelectorAll('.tk-cn-del').forEach((b) => { b.onclick = () => b.closest('.tk-canned-card').remove(); });
        wireDel();
        $('#tk-cn-add', ov).addEventListener('click', () => { list.insertAdjacentHTML('beforeend', rowHtml()); wireDel(); });
        $('#tk-cn-save', ov).addEventListener('click', async () => {
          const items = [...list.querySelectorAll('.tk-canned-card')]
            .map((r) => ({ title: r.querySelector('.tk-cn-title').value.trim(), body: r.querySelector('.tk-cn-body').value.trim() }))
            .filter((x) => x.title && x.body);
          try {
            const saved = await api('/tickets/canned', { method: 'PUT', body: { items } });
            canned = Array.isArray(saved) ? saved : items;
            closeModal(); toast(t('common.saved'), 'success');
          } catch (err) { toast(err.message, 'error'); }
        });
      },
    });
  }

  async function openCreate() {
    const trigger=$('#tk-new',el);
    trigger.disabled=true;
    const [emps,assets,config]=await Promise.all([getPeople(),getAssets(),
      api('/approvals/config').catch(()=>null)]);
    if(!config){trigger.disabled=false;toast(t('common.error'),'error');return;}
    const guided=templates.map(tp=>{
      const approvalLevels=config.enabled?tp.approvalLevels||[]:[];
      const fixed=approvalLevels.some(step=>typeof step==='string'&&step.startsWith('emp:'));
      return {...tp,approvalLevels,amountThreshold:fixed?tp.amountThreshold:null};
    });
    // These portal shortcuts submit a type, never a template ID or approval amount.
    const choices=[
      {id:null,plainType:'incident',name:t('desk.issue'),hint:t('mtk.incidentDesc')},
      {id:null,plainType:'request',name:t('tk.quickRequest'),hint:t('desk.request')},
      ...guided,
    ];
    trigger.disabled=false;
    if(!trigger.isConnected)return;
    openModal({
      title: t('tk.new'), icon:'add_task',
      xwide: true,
      body: `<div class="tkc">
        <div class="tkc-grp"><h4 class="full"><span class="ms">person</span>${esc(t('desk.context'))}</h4>
          <div class="form-field full"><label>${esc(t('tk.requester'))}</label>
            <div id="tk-c-requester-host"></div>
            <div class="cell-sub" id="tk-c-requester-hint">${esc(t('tk.requesterHint'))}</div></div>
          <div class="form-field full"><label>${esc(t('tk.asset'))}</label>
            <div id="tk-c-asset-host"></div>
            <div class="cell-sub" id="tk-c-asset-scope"></div></div>
        </div>

        <div class="tkc-grp tkc-details"><h4 class="full"><span class="ms">description</span>${esc(t('desk.detail'))}</h4>
          <div class="form-field full tkc-subject"><label>${esc(t('tk.subject'))} *</label>
            <input id="tk-c-subject" required maxlength="300" placeholder="${esc(t('mtk.subjectPh'))}"></div>
          <div class="form-field full"><label>${esc(t('tk.description'))}</label>
            <textarea id="tk-c-desc" maxlength="8000" rows="6" placeholder="${esc(t('mtk.descPh'))}"></textarea></div>
        </div>

        <div class="tkc-grp tkc-class"><h4 class="full"><span class="ms">tune</span>${esc(t('desk.routing'))}</h4>
          <div class="form-field span2"><label>${esc(t('tk.type'))} / ${esc(t('tk.template'))} <span class="cell-sub">(${choices.length})</span></label>
            <div id="tk-c-tpl-host"></div></div>
          <div class="form-field full" id="tk-c-type-wrap"><label>${esc(t('tk.type'))}</label>
            <select id="tk-c-type"><option value="incident">${esc(tkTypeLabel('incident'))}</option><option value="request">${esc(tkTypeLabel('request'))}</option></select></div>
          ${templates.length ? `<div class="cell-sub full" id="tk-c-tpl-hint"></div>` : ''}
          <div class="form-field"><label>${esc(t('tk.impact'))}</label>
            <select id="tk-c-impact">${['low', 'medium', 'high'].map((l) => `<option value="${l}"${l === 'medium' ? ' selected' : ''}>${esc(tkPriorityLabel(l))}</option>`).join('')}</select></div>
          <div class="form-field"><label>${esc(t('tk.urgency'))}</label>
            <select id="tk-c-urgency">${['low', 'medium', 'high'].map((l) => `<option value="${l}"${l === 'medium' ? ' selected' : ''}>${esc(tkPriorityLabel(l))}</option>`).join('')}</select>
            <div class="cell-sub" id="tk-c-vip-note"></div></div>
          <div class="full desk-priority"><span>${esc(t('desk.preview'))}</span><output id="tk-priority-preview"></output></div>
          <div class="form-field full" id="tk-c-cat-wrap"><label>${esc(t('tk.category'))}</label>
            <select id="tk-c-cat"><option value="">${esc(t('tk.categoryNone'))}</option>${catOptions()}</select></div>
          <div class="form-field" id="tk-c-amount-wrap" style="display:none"><label>${esc(t('mtk.amount').replace('₺', appCurrency()))}</label>
            <input id="tk-c-amount" type="number" min="0" step="0.01" placeholder="0">
            <div class="cell-sub" id="tk-c-amount-hint"></div></div>
        </div>
      </div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
             <button class="btn btn-primary" id="tk-c-save">${esc(t('tk.create'))}</button>`,
      onMount(ov) {
        // Requester first, and picking one actually pays off: the asset list below
        // narrows to the devices that person holds, which is the device the ticket
        // is about nine times out of ten. "Show all" backs out of the narrowing
        // for the cases where it isn't (a spare, someone else's machine).
        const assetHost = $('#tk-c-asset-host', ov);
        const scopeEl = $('#tk-c-asset-scope', ov);
        const reqHint = $('#tk-c-requester-hint', ov);
        const heldBy = (empId) => assets.filter((x) => x.currentEmployee && x.currentEmployee.id === empId);

        // Raise urgency once per VIP pick, and undo it if the requester is cleared
        // or swapped for a non-VIP — as long as the operator has not since chosen
        // an urgency themselves, in which case their choice stands.
        const urgencySel = $('#tk-c-urgency', ov);
        const vipNote = $('#tk-c-vip-note', ov);
        const preview=()=>{
          const priority=tkDerivePriority($('#tk-c-impact',ov).value,urgencySel.value);
          $('#tk-priority-preview',ov).innerHTML=pill(TK_PRIORITY_PILL[priority],tkPriorityLabel(priority));
        };
        let vipRaisedFrom = null;
        urgencySel.onchange=()=>{vipRaisedFrom=null;vipNote.textContent='';preview();};
        $('#tk-c-impact',ov).onchange=preview;
        preview();
        const applyVipUrgency = (emp) => {
          if (!urgencySel) return;
          const RAISE = { low: 'medium', medium: 'high', high: 'high' };
          if (emp && emp.vip) {
            if (vipRaisedFrom === null) vipRaisedFrom = urgencySel.value;
            urgencySel.value = RAISE[vipRaisedFrom] || urgencySel.value;
            if (vipNote) vipNote.textContent = t('tk.vipUrgency');
          } else {
            // Only roll back the exact value we set; if the operator changed it in
            // the meantime, leave their pick alone.
            if (vipRaisedFrom !== null
                && urgencySel.value === (RAISE[vipRaisedFrom] || vipRaisedFrom)) {
              urgencySel.value = vipRaisedFrom;
            }
            vipRaisedFrom = null;
            if (vipNote) vipNote.textContent = '';
          }
        };

        let assetCPicker = null;
        // Re-mounting is how the combobox takes a new list; keep the current pick
        // when it survives the narrowing so a chosen asset isn't silently dropped.
        const mountAssets = (list) => {
          const keep = assetCPicker ? assetCPicker.getSelected() : null;
          const stillThere = keep && list.some((x) => x.id === keep.id) ? keep : null;
          assetCPicker = mountCombobox(assetHost, {
            items: list,
            labelOf: assetLabel,
            subOf: (x) => x.serialNo || x.status || '',
            placeholder: t('tk.searchPh'),
            value: stillThere,
            emptyText: list.length ? null : t('tk.assetNoneForPerson'),
          });
          deskLabelFields(assetHost.closest('.form-field').parentNode);
        };

        const scopeAssets = (emp) => {
          if (!emp) {
            mountAssets(assets);
            scopeEl.textContent = '';
            return;
          }
          const own = heldBy(emp.id);
          mountAssets(own);
          scopeEl.innerHTML = own.length
            ? `${esc(t('tk.assetScoped').replace('{name}', emp.fullName || ''))}
               · <button type="button" class="btn-link" id="tk-c-asset-all">${esc(t('tk.assetShowAll'))}</button>`
            : `${esc(t('tk.assetNoneForPerson'))} · <button type="button" class="btn-link" id="tk-c-asset-all">${esc(t('tk.assetShowAll'))}</button>`;
        };

        // Delegated, bound once: the scope line is rewritten on every requester
        // change, so a listener attached to the button itself dies with the node
        // it was attached to and has to be re-bound in exactly the right order.
        // One handler on the container that outlives them all cannot fall out of
        // step with the markup.
        scopeEl.addEventListener('click', (e) => {
          if (!e.target.closest('#tk-c-asset-all')) return;
          mountAssets(assets);
          scopeEl.textContent = '';
        });

        const reqPicker = mountCombobox($('#tk-c-requester-host', ov), {
          items: emps,
          labelOf: empLabel,
          subOf: (e) => e.email || '',
          placeholder: t('tk.searchPh'),
          onSelect: (emp) => {
            if (emp) {
              reqHint.innerHTML = `${emp.vip ? `<span class="pill pill-amber">${esc(t('emp.vip'))}</span> ` : ''}${
                esc(t('tk.requesterPicked')
                  .replace('{dept}', emp.department || emp.title || '—')
                  .replace('{n}', heldBy(emp.id).length))}`;
            } else {
              reqHint.textContent = t('tk.requesterHint');
            }
            // A VIP's downtime costs more, so urgency starts a step higher — done
            // HERE, in the open, so the operator sees it happen and can dial it
            // back before saving. (The server applies the same raise only on the
            // paths where nobody picks an urgency: portal, email, API.)
            applyVipUrgency(emp);
            preview();
            scopeAssets(emp);
          },
        });
        mountAssets(assets);
        // Template picker: choosing one turns this into a request (category +
        // approval chain come from the template); the type/category fields hide
        // and an amount field appears when the template gates on a threshold.
        const chainStr = (levels) => (levels || []).map((el) => {
          if (el && typeof el === 'object') return '(' + (el.levels || []).map(lvlLabel).join(el.mode === 'all' ? ' & ' : ' / ') + ')';
          return lvlLabel(el);
        }).join(' → ');
        function effectiveSteps(tp) {
          const amount=$('#tk-c-amount',ov);
          const skip=tp.amountThreshold!=null&&amount.validity.valid&&amount.valueAsNumber>0&&amount.valueAsNumber<tp.amountThreshold;
          return tp.approvalLevels.filter(step=>!(skip&&typeof step==='string'&&step.startsWith('emp:')));
        }
        const onTpl = (tp) => {
          $('#tk-c-amount',ov).value='';
          $('#tk-c-amount',ov).oninput=null;
          const typeWrap = $('#tk-c-type-wrap', ov); const catWrap = $('#tk-c-cat-wrap', ov);
          const amtWrap = $('#tk-c-amount-wrap', ov); const hint = $('#tk-c-tpl-hint', ov);
          if (tp?.plainType) {
            typeWrap.style.display='none';
            catWrap.style.display='';
            amtWrap.style.display='none';
            if (hint) hint.textContent='';
          } else if (tp) {
            typeWrap.style.display = 'none'; catWrap.style.display = 'none';
            const updateChain=()=>{
              const chain=chainStr(effectiveSteps(tp));
            if (hint) hint.innerHTML = `${tp.category ? `<span class="pill pill-slate">${esc(tp.category)}</span> ` : ''}${chain ? `<span class="ms ms-sm" style="vertical-align:-3px">how_to_reg</span> ${esc(t('mtk.approvalChain'))}: ${esc(chain)}` : ''}`;
            };
            updateChain();
            $('#tk-c-amount',ov).oninput=updateChain;
            if (tp.amountThreshold != null) {
              amtWrap.style.display = '';
              $('#tk-c-amount-hint', ov).textContent = t('mtk.amountHint').replace('{n}', fmtMoney(tp.amountThreshold));
            } else amtWrap.style.display = 'none';
          } else {
            typeWrap.style.display = ''; catWrap.style.display = ''; amtWrap.style.display = 'none';
            if (hint) hint.textContent = '';
          }
        };
        // The two fields above this one are already searchable pickers; a native
        // <select> here rendered the OS popup instead — dark system chrome over a
        // light form, unstyleable, and unsearchable once the template list grows.
        //
        // The list also gains the thing that actually decides the choice: a
        // template commits the request to a category and an approval chain, and
        // that used to surface only AFTER picking, in the hint line below. It now
        // sits under each name, where the decision is made.
        let tplPicker = null;
        const tplHost = $('#tk-c-tpl-host', ov);
        if (tplHost) {
          tplPicker = mountCombobox(tplHost, {
            items: choices,
            maxResults: choices.length,
            labelOf: (tp) => tp.name || '—',
            subOf: (tp) => {
              if (tp.plainType) return tp.hint;
              const chain = Array.isArray(tp.approvalLevels) && tp.approvalLevels.length
                ? `${t('mtk.approvalChain')}: ${chainStr(tp.approvalLevels)}`
                : '';
              return [tp.category, chain].filter(Boolean).join(' · ');
            },
            placeholder: t('tk.templatePh'),
            onSelect: (tp) => onTpl(tp),
          });
        }
        onTpl(null);
        deskLabelFields(ov);
        const save=$('#tk-c-save',ov);
        save.addEventListener('click', async () => {
          if (!deskValidate(ov,'tk')) return;
          const tplId = tplPicker ? tplPicker.getId() : null;
          const body = {
            subject: $('#tk-c-subject', ov).value.trim(),
            description: $('#tk-c-desc', ov).value.trim(),
            impact: $('#tk-c-impact', ov).value,
            urgency: $('#tk-c-urgency', ov).value,
            requesterEmployeeId: reqPicker.getId(),
            assetId: assetCPicker.getId(),
          };
          if (tplId) {
            if(!body.requesterEmployeeId && effectiveSteps(tplPicker.getSelected()).length){
              $('#tk-c-requester-host input',ov).focus();
              toast(t('tk.requester')+' *','error');
              return;
            }
            body.templateId = tplId;
            const amt = $('#tk-c-amount', ov).valueAsNumber;
            if (Number.isFinite(amt) && amt >= 0 && $('#tk-c-amount-wrap', ov).style.display !== 'none') body.amount = amt;
          } else {
            body.type = tplPicker?.getSelected()?.plainType || $('#tk-c-type', ov).value;
            body.category = $('#tk-c-cat', ov).value.trim();
          }
          save.disabled=true;
          $('.tkc',ov).inert=true;
          try {
            await api('/tickets', { method: 'POST', body });
            if(ov.isConnected)closeModal();
            toast(t('tk.created'), 'success');
            refresh();
          } catch (err) { save.disabled=false; $('.tkc',ov).inert=false; toast(err.message, 'error'); }
        });
      },
    });
  }

  /** opts.back: opened from a list that sits in a modal (the report's agent
   *  drill-down). The detail then stacks on top of it and gets a Back button
   *  instead of wiping the report away. */
  const localDay = () => new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
  function showCalendar(){
    openModal({
      title:t('tk.calendar'),icon:'calendar_month',wide:true,
      body:`<div class="desk-month">
        <div class="desk-line"><button data-move="-1" class="btn btn-outline" aria-label="${esc(t('desk.prev'))}"><span class="ms">chevron_left</span></button>
        <strong id="month-label" aria-live="polite"></strong>
        <button data-move="1" class="btn btn-outline" aria-label="${esc(t('desk.next'))}"><span class="ms">chevron_right</span></button>
        <button data-move="0" class="btn btn-outline">${esc(t('desk.today'))}</button></div>
        <div class="days-grid"></div>
        <div class="desk-line"><button class="btn btn-outline btn-sm" id="month-all">${esc(t('desk.allMonth'))}</button><strong id="month-summary"></strong></div>
        <div class="ws-schedule" aria-live="polite"></div>
      </div>`,
      onMount(ov){
        const grid=$('.days-grid',ov), slot=$('.ws-schedule',ov);
        const today=localDay();
        let month=today.slice(0,7), selectedDay='',tasks=[],version=0;
        const fmt=(date,options)=>date.toLocaleDateString(i18nLang(),options);
        const start=()=>new Date(month+'-01T12:00:00');
        function draw(){
          const date=start();
          const cells=[];
          for(let i=0;i<7;i++)cells.push(`<small>${esc(fmt(new Date(2024,0,1+i),{weekday:'short'}))}</small>`);
          const offset=(date.getDay()+6)%7;
          const last=new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
          for(let i=1;i<=last;i++){
            const day=month+'-'+String(i).padStart(2,'0');
            const list=tasks.filter(x=>x.scheduled===day);
            const done=list.filter(x=>x.completedAt).length;
            cells.push(`<button type="button" data-day="${day}" aria-label="${day} · ${list.length} ${esc(t('tk.subtasks'))}" aria-pressed="${day===selectedDay}"
              ${day===today?'aria-current="date"':''} ${i===1?'style="grid-column-start:'+(offset+1)+'"':''}>
              ${i}${list.length?`<b class="${done===list.length?'complete':''}">${done}/${list.length}</b>`:''}</button>`);
          }
          grid.innerHTML=cells.join('');
          const items=tasks.filter(x=>!selectedDay||x.scheduled===selectedDay);
          $('#month-summary',ov).textContent=(selectedDay?fmtDate(selectedDay)+' · ':'')+t('tk.subtasks')+' '+items.filter(x=>x.completedAt).length+'/'+items.length;
          slot.innerHTML=items.map(x=>`<button class="ops-line" data-ticket="${esc(x.ticketId)}">
            <span>${esc(fmtDate(x.scheduled))} · ${esc(x.number)} · ${esc(x.assignee||t('tk.unassigned'))}</span>
            <strong>${esc(t('tk.work.'+x.kind))} · ${esc(x.title)} ${x.completedAt?'✓':''}</strong></button>`).join('')||`<p class="cell-sub">${esc(t('desk.calendarEmpty'))}</p>`;
        }
        async function load(){
          const request=++version;
          $('#month-label',ov).textContent=fmt(start(),{month:'long',year:'numeric'});
          grid.replaceChildren();
          $('#month-summary',ov).textContent='';
          $('#month-all',ov).disabled=true;
          slot.textContent=t('common.loading');
          try{
            const items=await api('/tickets/calendar/month?month='+month);
            if(request!==version || !ov.isConnected)return;
            tasks=items;draw();
            $('#month-all',ov).disabled=false;
          }catch(err){if(request===version)slot.textContent=err.message;}
        }
        ov.querySelectorAll('[data-move]').forEach(btn=>btn.onclick=()=>{
          const move=Number(btn.dataset.move),date=start();
          date.setMonth(date.getMonth()+move);
          month=move?date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0'):today.slice(0,7);
          selectedDay=move?'':today;
          load();
        });
        grid.onclick=e=>{
          const day=e.target.closest('[data-day]')?.dataset.day;
          if(!day)return;
          selectedDay=day===selectedDay?'':day;
          draw();grid.querySelector(`[data-day="${day}"]`)?.focus({preventScroll:true});
        };
        $('#month-all',ov).onclick=()=>{selectedDay='';draw();};
        slot.onclick=e=>{const b=e.target.closest('[data-ticket]');if(b)openTicket(b.dataset.ticket,{back:true,onTask:load});};
        load();
      }
    });
  }

  async function openTicket(id, opts = {}) {
    const [tk,assets]=await Promise.all([
      api('/tickets/'+encodeURIComponent(id)).catch(e=>{toast(e.message,'error');return null;}),
      canUpdate?getAssets():Promise.resolve([])
    ]);
    if(!tk||el.dataset.navGen!==generation)return;
    // If this ticket is awaiting approval AND the signed-in user is the pending
    // approver, /me/approvals/pending returns a request whose resourceRef is the
    // ticket number — surface Approve / Reject right here so IT staff who are the
    // approver don't have to hunt for it in the portal.
    let myAppr = null;
    if (tk.approvalStatus === 'pending') {
      const pend = await api('/me/approvals/pending').catch(() => []);
      myAppr = (Array.isArray(pend) ? pend : []).find((a) => a.resourceRef === tk.number) || null;
    }
    const myId = Auth.profile?.uid || Auth.profile?.id;
    const selfAssignable = canAssign && myId && ['Owner', 'Admin', 'Helpdesk'].includes(Auth.profile.role);
    const showAssignMe = () => selfAssignable && tk.assigneeUserId !== myId
      && !['resolved', 'closed', 'cancelled'].includes(tk.status);
    if (selfAssignable && !staffList.some(u => u.uid === myId)) {
      staffList.push({ uid: myId, username: Auth.profile.username });
    }
    const currentAssignee = tk.assigneeUserId && !staffList.some(u=>u.uid===tk.assigneeUserId)
      ? `<option value="${esc(tk.assigneeUserId)}" selected disabled>${esc(tk.assigneeName||t('tk.unassigned'))}</option>`:'';
    const assignOpts = currentAssignee + `<option value="">${esc(t('tk.unassigned'))}</option>` +
      staffList.map((u) => `<option value="${esc(u.uid)}"${u.uid === tk.assigneeUserId ? ' selected' : ''}>${esc(u.username)}</option>`).join('');
    const tkdSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((b || 0) / 1024)) + ' KB');
    const commentDocs = (docs) => (docs && docs.length) ? `<div class="tk-comment-docs">${docs.map((d) => `<a href="#" class="tk-cdoc" data-cdl="${esc(d.id)}"><span class="ms ms-sm">${(d.mime || '').startsWith('image/') ? 'image' : 'description'}</span> <span class="tk-cdoc-name">${esc(d.filename)}</span> <span class="cell-sub">${esc(tkdSize(d.byteSize))}</span></a>`).join('')}</div>` : '';
    const comments = (tk.comments || []).map((c) => `
      <div class="tk-comment${c.internal ? ' tk-internal' : ''}">
        <div class="tk-comment-head"><strong>${esc(c.authorName || '')}</strong>
          ${c.staffOnly ? `<span class="pill pill-slate"><span class="ms ms-sm" style="vertical-align:-2px">engineering</span> ${esc(t('tk.visStaff'))}</span>` : (c.internal ? `<span class="pill pill-amber"><span class="ms ms-sm" style="vertical-align:-2px">shield_person</span> ${esc(t('tk.visInternal'))}</span>` : '')}
          <span class="cell-sub">${esc(deskTime(c.createdAt))}</span></div>
        <div>${esc(c.body).replace(/\n/g, '<br>')}</div>
        ${commentDocs(c.documents)}
      </div>`).join('') || `<p class="cell-sub">${esc(t('tk.noComments'))}</p>`;
    const activity = (tk.activity || []).map((a) => {
      const mail = mailActivity(a.action, a.detail);
      const what = mail
        ? `<span class="ms ms-sm" aria-hidden="true" style="vertical-align:-3px">${mail.icon}</span> ${esc(mail.title)}${mail.text ? ' (' + esc(mail.text) + ')' : ''}`
        : esc(tkActivityText(a));
      return `<li><span class="cell-sub">${esc(deskTime(a.createdAt))}</span> · ${esc(a.actorName || '')} — ${what}</li>`;
    }).join('');

    // Duplicates. The same problem arrives twice all the time — someone writes
    // in again after hearing nothing, four people report one dead printer — so
    // the people who already have an open ticket are listed right here, and
    // linking them makes this one ticket close them all.
    const linked = tk.linked || [];
    const candidates = tk.duplicateCandidates || [];
    const lnkRow = (x, tail) => `<div class="tkd-lnk prio-${esc(x.priority || 'medium')}">
        <span class="tkd-lnk-no mono" data-open="${esc(x.id)}">${esc(x.number)}</span>
        <span class="tkd-lnk-subj" data-open="${esc(x.id)}">${esc(x.subject)}</span>
        ${pill(TK_STATUS_PILL[x.status] || 'pill-slate', tkStatusLabel(x.status))}
        <span class="cell-sub">${esc(deskTime(x.createdAt,false))}</span>
        ${tail}
      </div>`;
    const dupSection = (linked.length || candidates.length) ? `<section class="tkd-sec tkd-lnk-sec">
        <h4 class="tkd-h tkd-h-sm"><span class="ms ms-sm" style="vertical-align:-3px">merge</span> ${esc(t('tk.linkTitle'))}${linked.length ? ` <span class="cell-sub">(${linked.length})</span>` : ''}</h4>
        ${linked.length ? `<p class="cell-sub tkd-lnk-note">${esc(t('tk.linkedHint'))}</p>
          <div class="tkd-lnk-list">${linked.map((x) => lnkRow(x, canUpdate
            ? `<button type="button" class="btn-link tkd-lnk-off" data-unlink="${esc(x.id)}">${esc(t('tk.linkRemove'))}</button>` : '')).join('')}</div>` : ''}
        ${candidates.length ? `<p class="cell-sub tkd-lnk-note">${esc(t('tk.linkCandHint'))}</p>
          <div class="tkd-lnk-list">${candidates.map((x) => lnkRow(x, canUpdate
            ? `<input type="checkbox" class="tkd-lnk-pick" value="${esc(x.id)}" aria-label="${esc(x.number)}">` : '')).join('')}</div>
          ${canUpdate ? `<button type="button" class="btn btn-outline btn-sm tkd-lnk-go" id="tk-link-go" disabled>${esc(t('tk.linkAction'))}</button>` : ''}` : ''}
      </section>` : '';

    // A re-open (after a comment, a link, an approval…) replaces the detail
    // that is already up rather than stacking a second copy over it.
    if (opts.back) {
      while ($('#modal-root')?.lastElementChild?._tkDetail) closeModal();
    }
    const clocks = () => ['response','resolve'].map(key=>{
      const leg=tk.sla?.[key];
      return `<div><strong>${esc(t(key==='response'?'tk.sla.response':'tk.sla.resolution'))}</strong>
        ${tkSlaBadge(leg)}${slaDue(leg)}</div>`;
    }).join('');
    openModal({
      title: `${tk.number} · ${tk.subject}`,
      xwide: true,
      body: `
        <div class="tkd">
          <div class="tkd-topbar">
            <span class="tkd-typeicon tkd-type-${tk.type === 'incident' ? 'incident' : 'request'}"><span class="ms">${tk.type === 'incident' ? 'error' : 'assignment'}</span></span>
            <div class="tkd-topbar-info">
              <div class="tkd-badges">
                ${pill(TK_STATUS_PILL[tk.status] || 'pill-slate', tkStatusLabel(tk.status))}
                ${pill(TK_PRIORITY_PILL[tk.priority], tkPriorityLabel(tk.priority))}
                ${tk.approvalStatus ? pill({ pending: 'pill-amber', approved: 'pill-emerald', rejected: 'pill-rose' }[tk.approvalStatus] || 'pill-slate', t(tk.approvalStatus === 'waiting' ? 'mtk.apMissing' : 'mtk.ap' + tk.approvalStatus.charAt(0).toUpperCase() + tk.approvalStatus.slice(1))) : ''}
              </div>
              <div class="tkd-submeta">${esc(tkTypeLabel(tk.type))}${tk.requesterName ? ' · ' + esc(tk.requesterName) : ''} · <span class="ms ms-sm">schedule</span> ${esc(deskTime(tk.createdAt))}</div>
            </div>
            ${selfAssignable ? `<button type="button" class="btn btn-primary btn-sm" id="tk-assign-me" ${showAssignMe() ? '' : 'hidden'}>
              <span class="ms ms-sm">person_add</span> ${esc(t('tk.assignMe'))}</button>` : ''}
          </div>
          <div id="tk-approval-summary">${ticketApprovalSummary(tk)}</div>
          ${tk.linkedToId ? `<div class="tkd-linked-note">
            <span class="ms ms-sm">merge</span>
            <span>${esc(t('tk.linkedBanner').replace('{n}', tk.linkedToNumber || ''))}</span>
            <button type="button" class="btn-link" data-open="${esc(tk.linkedToId)}">${esc(t('tk.linkOpenMaster'))}</button>
          </div>` : ''}
          <div class="desk-clocks">${clocks()}</div>
          <nav class="desk-jump">
            <button type="button" class="btn btn-outline btn-sm" data-jump=".tkd-side">${esc(t('tk.statusCol'))} · ${esc(t('tk.assignee'))}</button>
            <button type="button" class="btn btn-outline btn-sm" data-jump="#tk-work">${esc(t('tk.subtasks'))}</button>
            ${canUpdate?`<button type="button" class="btn btn-outline btn-sm" data-jump="#tk-d-comment">${esc(t('tk.worklog'))}</button>`:''}
          </nav>
          <div class="tkd-grid">
            <div class="tkd-main">
              <details class="dv-sec" id="tk-work">
                <summary>${esc(t('tk.subtasks'))} · ${(tk.tasks||[]).filter(x=>x.completedAt).length}/${(tk.tasks||[]).length}</summary>
                <div data-task-list></div>
                ${canUpdate?`<form class="ws-task" ${['closed','resolved','cancelled'].includes(tk.status)?'hidden':''}>
                  <input required name="title" aria-label="${esc(t('tk.subtasks'))}" placeholder="${esc(t('tk.subtasks'))}" maxlength="200">
                  <select name="kind" aria-label="${esc(t('tk.type'))}"><option value="support">${esc(t('tk.work.support'))}</option><option value="maintenance">${esc(t('tk.work.maintenance'))}</option></select>
                  <input type="date" name="scheduled" required aria-label="${esc(t('tk.calendar'))}" value="${localDay()}">
                  <button class="btn btn-outline" type="submit">${esc(t('common.add'))}</button></form>`:''}
              </details>
              <section class="tkd-sec">
                <h4 class="tkd-h">${esc(t('tk.description'))}</h4>
                <div class="tk-desc">${esc(tk.description || '—').replace(/\n/g, '<br>')}</div>
              </section>
              ${dupSection}
              <section class="tkd-sec">
                <h4 class="tkd-h">${esc(t('tk.worklog'))}</h4>
                <div class="tk-comments">${comments}</div>
                ${canUpdate ? `<div class="tkd-reply">
                  ${(canned.length || canManage) ? `<select id="tk-d-canned" class="ops-select" style="margin-bottom:6px">
                    <option value="">${esc(t('tk.cannedPick'))}</option>
                    ${canned.map((c, i) => `<option value="${i}">${esc(c.title)}</option>`).join('')}
                    ${canManage ? `<option value="__manage__">— ${esc(t('tk.cannedManage'))} —</option>` : ''}
                  </select>` : ''}
                  <textarea id="tk-d-comment" maxlength="8000" rows="3" placeholder="${esc(t('tk.addComment'))}"></textarea>
                  <div class="mtk-files" id="tk-d-reply-files"></div>
                  <div class="tkd-reply-foot">
                    <div class="tkd-reply-left">
                      <label class="btn btn-ghost btn-sm" style="margin:0"><span class="ms ms-sm">attach_file</span> ${esc(t('tk.attach'))}
                        <input type="file" id="tk-d-reply-file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp" multiple hidden></label>
                      <div class="tkd-vis" id="tk-d-vis" data-vis="public" title="${esc(t('tk.visHint'))}">
                        <button type="button" class="tkd-vis-opt" data-v="public"><span class="ms ms-sm">public</span> ${esc(t('tk.visPublic'))}</button>
                        <button type="button" class="tkd-vis-opt" data-v="internal"><span class="ms ms-sm">shield_person</span> ${esc(t('tk.visInternal'))}</button>
                        <button type="button" class="tkd-vis-opt" data-v="staff"><span class="ms ms-sm">engineering</span> ${esc(t('tk.visStaff'))}</button>
                      </div>
                    </div>
                    <button class="btn btn-primary btn-sm" id="tk-d-addcomment">${esc(t('tk.post'))}</button>
                  </div>
                </div>` : ''}
              </section>
              ${canDocRead ? `<section class="tkd-sec">
                <h4 class="tkd-h">${esc(t('tk.attachments'))}</h4>
                <div id="tk-docs" class="tk-docs"><p class="cell-sub">${esc(t('common.loading') || '…')}</p></div>
                ${canDocUpload ? `<div class="tkd-upload-row"><label class="btn btn-outline btn-sm" style="margin:0">
                  <span class="ms ms-sm">upload_file</span> ${esc(t('tk.attach'))}
                  <input type="file" id="tk-doc-file" style="display:none"></label>
                  <div class="tkd-vis" id="tk-doc-vis" data-vis="public" title="${esc(t('tk.visHint'))}">
                    <button type="button" class="tkd-vis-opt" data-v="public"><span class="ms ms-sm">public</span> ${esc(t('tk.visPublic'))}</button>
                    <button type="button" class="tkd-vis-opt" data-v="internal"><span class="ms ms-sm">shield_person</span> ${esc(t('tk.visInternal'))}</button>
                    <button type="button" class="tkd-vis-opt" data-v="staff"><span class="ms ms-sm">engineering</span> ${esc(t('tk.visStaff'))}</button>
                  </div>
                  <span class="cell-sub">${esc(t('tk.attachHint'))}</span></div>` : ''}
              </section>` : ''}
              <details class="tkd-activity"><summary class="cell-sub">${esc(t('tk.activity'))}</summary>
                <ul class="tk-activity">${activity}</ul></details>
              ${(tk.similar && tk.similar.length) ? `<section class="tkd-sec tkd-sim-sec">
                <h4 class="tkd-h tkd-h-sm"><span class="ms ms-sm" style="vertical-align:-3px">history</span> ${esc(t('tk.similarTitle'))} <span class="cell-sub">(${tk.similar.length})</span></h4>
                <div class="tkd-sim-list">${tk.similar.map((s) => {
                  const solved = ['resolved', 'closed'].includes(s.status);
                  const res = solved && s.resolutionNote ? String(s.resolutionNote).trim() : '';
                  return `<div class="tkd-sim prio-${esc(s.priority || 'medium')}" data-open="${esc(s.id)}">
                    <span class="tkd-sim-no mono">${esc(s.number)}</span>
                    <div class="tkd-sim-main"><div class="tkd-sim-subj">${esc(s.subject)}</div>
                      <div class="tkd-sim-meta">${pill(TK_STATUS_PILL[s.status] || 'pill-slate', tkStatusLabel(s.status))}${s.sameRequester ? ` <span class="tkd-sim-badge">${esc(t('tk.similarSameUser'))}</span>` : ''}${s.sameCategory ? ` <span class="tkd-sim-badge tkd-sim-badge-cat">${esc(t('tk.similarSameCat'))}</span>` : ''}${s.csatRating ? ` <span class="cell-sub">${'★'.repeat(s.csatRating)}</span>` : ''} <span class="cell-sub">${esc(deskTime(s.createdAt,false))}</span></div>
                      ${res ? `<div class="tkd-sim-res" title="${esc(res)}"><span class="ms ms-sm">lightbulb</span> <span class="tkd-sim-res-lbl">${esc(t('tk.similarSolution'))}:</span> ${esc(res.slice(0, 160))}${res.length > 160 ? '…' : ''}</div>` : ''}
                    </div>
                    <span class="ms ms-sm tkd-sim-chev">chevron_right</span>
                  </div>`;
                }).join('')}</div>
              </section>` : ''}
            </div>
            <aside class="tkd-side"><h4 class="tkd-h"><span class="ms">tune</span> ${esc(t('desk.routing'))}</h4>
              <div class="tkd-prop"><span class="tkd-plabel">${esc(t('tk.statusCol'))}</span>
                <select id="tk-d-status" ${canUpdate ? '' : 'disabled'}>${TK_STATUS.filter(s => mayMove(tk.status,s,tk.approvalStatus)).map((s) => `<option value="${s}"${s === tk.status ? ' selected' : ''}>${esc(tkStatusLabel(s))}</option>`).join('')}</select></div>
              <div class="tkd-2col">
                <div class="tkd-prop"><span class="tkd-plabel req">${esc(t('tk.impact'))}</span>
                  <select id="tk-d-impact" ${canUpdate ? '' : 'disabled'}><option value="">—</option>${['low', 'medium', 'high'].map((l) => `<option value="${l}"${l === tk.impact ? ' selected' : ''}>${esc(tkPriorityLabel(l))}</option>`).join('')}</select></div>
                <div class="tkd-prop"><span class="tkd-plabel">${esc(t('tk.urgency'))}</span>
                  <select id="tk-d-urgency" ${canUpdate ? '' : 'disabled'}><option value="">—</option>${['low', 'medium', 'high'].map((l) => `<option value="${l}"${l === tk.urgency ? ' selected' : ''}>${esc(tkPriorityLabel(l))}</option>`).join('')}</select></div>
              </div>
              <div class="tkd-prop"><span class="tkd-plabel">${esc(t('tk.priorityCol'))}</span>
                <div class="tkd-val" id="desk-detail-priority">${pill(TK_PRIORITY_PILL[tk.priority], tkPriorityLabel(tk.priority))}${(tk.impact && tk.urgency && tkDerivePriority(tk.impact, tk.urgency) === tk.priority) ? ` <span class="cell-sub">${esc(t('tk.derived'))}</span>` : ''}</div></div>
              <div class="tkd-prop"><span class="tkd-plabel req">${esc(t('tk.assignee'))}</span>
                <select id="tk-d-assignee" ${canAssign ? '' : 'disabled'}>${assignOpts}</select></div>
              <div class="tkd-prop"><span class="tkd-plabel req">${esc(t('tk.category'))}</span>
                <select id="tk-d-cat" ${canUpdate ? '' : 'disabled'}><option value="">${esc(t('tk.categoryNone'))}</option>${catOptions(tk.category)}</select></div>
              <div class="tkd-prop"><span class="tkd-plabel">${esc(t('tk.requester'))}</span>
                <div class="tkd-val">${esc(tk.requesterName || '—')}${tk.requesterVip ? ` <span class="pill pill-amber">${esc(t('emp.vip'))}</span>` : ''}</div></div>
              ${tk.approvalStatus ? `<div class="tkd-prop"><span class="tkd-plabel">${esc(t('rt.approval'))}</span>
                <div class="tkd-val">${pill({ pending: 'pill-amber', approved: 'pill-emerald', rejected: 'pill-rose' }[tk.approvalStatus] || 'pill-slate', t(tk.approvalStatus === 'waiting' ? 'mtk.apMissing' : 'mtk.ap' + tk.approvalStatus.charAt(0).toUpperCase() + tk.approvalStatus.slice(1)))}${tk.approvalStatus === 'pending' && tk.approvalApprover ? ` <span class="cell-sub">· ${esc(tk.approvalApprover)}</span>` : ''}${tk.approvalWaitReason === 'no_admin' ? `<div class="cell-sub">${esc(t('mtk.apNoAdmin'))}</div>` : ''}</div>
                ${myAppr ? `<div class="tkd-appr-actions">
                  <button class="btn btn-primary btn-sm" id="tk-d-appr-approve"><span class="ms ms-sm">check</span> ${esc(t('ch.approve'))}</button>
                  <button class="btn btn-outline btn-sm" id="tk-d-appr-reject" style="color:var(--rose-700)"><span class="ms ms-sm">close</span> ${esc(t('ch.reject'))}</button>
                </div>` : ''}</div>` : ''}
              ${(canUpdate && tk.requesterEmployeeId && tk.approvalStatus !== 'pending') ? `<div class="tkd-prop"><span class="tkd-plabel">${esc(t('tk.approval'))}</span>
                <div><button class="btn btn-outline btn-sm" id="tk-d-send-approval"><span class="ms ms-sm">how_to_reg</span> ${esc(t('tk.sendToApproval'))}</button></div></div>` : ''}
              ${renderApprovalTimeline(tk.approvalHistory)}
              <div class="tkd-prop"><span class="tkd-plabel">${esc(t('tk.asset'))}</span>
                <div id="tk-d-asset-host"></div></div>
              ${canLinkProblem ? `<div class="tkd-prop"><span class="tkd-plabel">${esc(t('pr.problemLink'))}</span>
                <div id="tk-d-problem-host"></div></div>`
              : (tk.problemNumber ? `<div class="tkd-prop"><span class="tkd-plabel">${esc(t('pr.problemLink'))}</span><div class="mono">${esc(tk.problemNumber)}</div></div>` : '')}
              <div class="tkd-prop"><span class="tkd-plabel req">${esc(t('tk.resolutionCode'))}</span>
                <select id="tk-d-rescode" ${canUpdate ? '' : 'disabled'}><option value="">—</option>${TK_RESOLUTION_CODES.map((rc) => `<option value="${rc}"${rc === tk.resolutionCode ? ' selected' : ''}>${esc(t('tk.rescode.' + rc))}</option>`).join('')}</select></div>
              <div class="tkd-prop"><span class="tkd-plabel">${esc(t('tk.csat'))}</span>
                <div class="tkd-val">${tk.csatRating ? `${tkStars(tk.csatRating)}${tk.csatComment ? ` <span class="cell-sub">“${esc(tk.csatComment)}”</span>` : ''}` : `<span class="cell-sub">${esc(t('tk.csatNone'))}</span>`}</div></div>
              <div class="tkd-prop"><span class="tkd-plabel req">${esc(t('tk.resolutionNote'))}</span>
                <textarea id="tk-d-resnote" maxlength="8000" rows="2" ${canUpdate ? '' : 'disabled'} placeholder="${esc(t('tk.resolutionNotePh'))}">${esc(tk.resolutionNote || '')}</textarea>
                ${canUpdate ? `<button type="button" class="btn btn-primary btn-sm tkd-resnote-save" id="tk-d-resnote-save" disabled>${esc(t('tk.resolutionNoteSave'))}</button>` : ''}</div>
              ${canUpdate ? `<button type="button" ${['resolved','closed','cancelled'].includes(tk.status)?'hidden':''} class="btn btn-outline btn-sm tkd-spam" id="tk-d-spam">
                <span class="ms ms-sm">block</span> ${esc(t('tk.spamAction'))}</button>` : ''}
            </aside>
          </div>
        </div>`,
      stack: !!opts.back,
      foot: opts.back
        ? `<button class="btn btn-outline" data-close style="margin-right:auto"><span class="ms ms-sm">arrow_back</span> ${esc(t('common.back'))}</button>
           <button class="btn btn-outline" id="tk-d-close-all">${esc(t('common.close'))}</button>`
        : `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
      onMount(ov) {
        const work=ov.querySelector('#tk-work');
        const taskForm=work.querySelector('form');
        function drawTasks(items){
          work.querySelector('summary').textContent=t('tk.subtasks')+' · '+items.filter(x=>x.completedAt).length+'/'+items.length;
          work.querySelector('[data-task-list]').innerHTML=items.map(x=>`<label class="ws-task"><input data-task="${esc(x.id)}" type="checkbox" ${x.completedAt?'checked':''} ${taskForm&&!taskForm.hidden?'':'disabled'}>
            <span>${esc(x.title)}</span><small>${esc(t('tk.work.'+x.kind))} · ${esc(fmtDate(x.scheduled))}</small></label>`).join('');
        }
        drawTasks(tk.tasks||[]);
        async function submitTask(body){
          if(work.dataset.busy)return;
          work.dataset.busy='1';
          work.querySelectorAll('input,button,select').forEach(n=>n.disabled=true);
          try{
            await api('/tickets/'+id+'/tasks',{method:'POST',body});
            if(!body.taskId)taskForm.reset();
            tk.tasks=(await api('/tickets/'+id)).tasks;
            opts.onTask?.();
          }catch(err){toast(err.message,'error');}
          finally{delete work.dataset.busy;taskForm?.querySelectorAll('input,button,select').forEach(n=>n.disabled=false);drawTasks(tk.tasks||[]);}
        }
        if(taskForm)taskForm.onsubmit=e=>{e.preventDefault();submitTask(Object.fromEntries(new FormData(taskForm)));};
        work.onchange=e=>{if(e.target.dataset.task)submitTask({taskId:e.target.dataset.task,done:e.target.checked});};

        ov._tkDetail = true;
        for(const button of ov.querySelectorAll('[data-jump]'))button.onclick=()=>{
          const target=ov.querySelector(button.dataset.jump);
          if(target.matches('details'))target.open=true;
          target.scrollIntoView({block:'start'});
          (target.matches('textarea')?target:target.querySelector('summary,select'))?.focus({preventScroll:true});
        };
        for(const action of ov.querySelectorAll('#tk-d-spam,#tk-d-send-approval'))action.hidden=['resolved','closed','cancelled'].includes(tk.status);
        $('#tk-d-close-all', ov)?.addEventListener('click', () => closeModal(true));
        const side=$('.tkd-side',ov);
        const assignMe = $('#tk-assign-me', ov);
        side.querySelectorAll('.tkd-prop').forEach(field=>{
          const label=field.querySelector('.tkd-plabel');
          const input=field.querySelector('select,textarea');
          if(label&&input)input.setAttribute('aria-label',label.textContent);
        });
        const fields={status:'status',impact:'impact',urgency:'urgency',assignee:'assigneeUserId',cat:'category',rescode:'resolutionCode'};
        function syncTicket(){
          if (assignMe) assignMe.hidden = !showAssignMe();
          $('#tk-approval-summary', ov).innerHTML = ticketApprovalSummary(tk);
          const status=$('#tk-d-status',ov);
          status.replaceChildren(...TK_STATUS.filter(s=>mayMove(tk.status,s,tk.approvalStatus)).map(s=>new Option(tkStatusLabel(s),s)));
          for(const [suffix,key] of Object.entries(fields)){
            const control=$('#tk-d-'+suffix,ov);
            if(control)control.value=tk[key]||'';
          }
          const badges=$('.tkd-badges',ov);
          badges.children[0].outerHTML=pill(TK_STATUS_PILL[tk.status],tkStatusLabel(tk.status));
          badges.children[1].outerHTML=pill(TK_PRIORITY_PILL[tk.priority],tkPriorityLabel(tk.priority));
          $('.desk-clocks',ov).innerHTML=clocks();
          $('#desk-detail-priority',ov).innerHTML=pill(TK_PRIORITY_PILL[tk.priority],tkPriorityLabel(tk.priority))+
            (tkDerivePriority(tk.impact,tk.urgency)===tk.priority?` <span class="cell-sub">${esc(t('tk.derived'))}</span>`:'');
          const final=['resolved','closed','cancelled'].includes(tk.status);
          if(taskForm)taskForm.hidden=final;
          for(const action of ov.querySelectorAll('#tk-d-spam,#tk-d-send-approval'))action.hidden=final;
          drawTasks(tk.tasks||[]);
        }
        const patch = async (body) => {
          if (assignMe) assignMe.disabled = true;
          side.inert=true;
          side.setAttribute('aria-busy','true');
          try {
            const updated=await api('/tickets/' + encodeURIComponent(id), { method: 'PATCH', body });
            Object.assign(tk,updated);
            toast(t('tk.saved'),'success');
            refresh(page);
            return true;
          } catch(err) {
            toast(err.message,'error');
            return false;
          } finally {
            if (assignMe) assignMe.disabled = false;
            side.inert=false;
            side.removeAttribute('aria-busy');
            syncTicket();
          }
        };
        // Click a similar past ticket to open it.
        ov.querySelectorAll('.tkd-sim[data-open]').forEach((row) => row.addEventListener('click', () => {
          if (row.dataset.open) { closeModal(); openTicket(row.dataset.open, opts); }
        }));
        // An advert that got past the filter. One action does the lot — classify,
        // close, take the clock off — and the sender is a separate question,
        // because blocking the wrong address drops that person's future requests
        // in silence.
        $('#tk-d-spam', ov)?.addEventListener('click', () => {
          const sender = tk.requesterEmail || '';
          const close = async (block) => {
            await api('/tickets/' + encodeURIComponent(id) + '/spam', {
              method: 'POST', body: { block, category: t('tk.rescode.spam') },
            });
            toast(block ? t('tk.spamDoneBlocked').replace('{a}', sender) : t('tk.spamDone'), 'success');
            // Back mode: drop this dialog and the detail, land on the report list.
            if (opts.back) { closeModal(); closeModal(); } else closeModal(true);
            refresh();
          };
          openModal({
            stack: true,
            title: t('tk.spamAction'),
            icon: 'block',
            body: `<p style="margin:0 0 10px">${esc(t('tk.spamExplain').replace('{n}', tk.number))}</p>
              ${sender
    ? `<p style="margin:0"><strong>${esc(t('tk.spamAsk'))}</strong><br>
                   <span class="mono">${esc(sender)}</span></p>`
    : `<p class="cell-sub" style="margin:0">${esc(tk.requesterEmail && !canBlock ? t('tk.spamNoBlockRight') : t('tk.spamNoSender'))}</p>`}`,
            foot: sender
              ? `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
                 <button class="btn btn-outline" id="tk-spam-no">${esc(t('tk.spamCloseOnly'))}</button>
                 <button class="btn btn-danger" id="tk-spam-yes">${esc(t('tk.spamBlockAndClose'))}</button>`
              : `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
                 <button class="btn btn-danger" id="tk-spam-no">${esc(t('tk.spamCloseOnly'))}</button>`,
            onMount(ov2) {
              const run = (btn, block) => btn?.addEventListener('click', async () => {
                btn.disabled = true;
                try { await close(block); } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
              });
              run($('#tk-spam-no', ov2), false);
              run($('#tk-spam-yes', ov2), true);
            },
          });
        });
        // Duplicates: open one, link the ones that are the same problem, detach
        // one that turned out not to be.
        ov.querySelectorAll('.tkd-linked-note [data-open], .tkd-lnk [data-open]').forEach((el) =>
          el.addEventListener('click', () => { closeModal(); openTicket(el.dataset.open, opts); }));
        const picks = () => [...ov.querySelectorAll('.tkd-lnk-pick:checked')].map((c) => c.value);
        const goBtn = $('#tk-link-go', ov);
        ov.querySelectorAll('.tkd-lnk-pick').forEach((c) => c.addEventListener('change', () => {
          if (goBtn) goBtn.disabled = picks().length === 0;
        }));
        goBtn?.addEventListener('click', async () => {
          const ids = picks();
          if (!ids.length) return;
          goBtn.disabled = true;
          try {
            await api('/tickets/' + encodeURIComponent(id) + '/links', { method: 'POST', body: { ticketIds: ids } });
            toast(t('tk.linkDone').replace('{n}', ids.length), 'success');
            closeModal(); openTicket(id, opts); refresh();
          } catch (err) { toast(err.message, 'error'); goBtn.disabled = false; }
        });
        ov.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', async () => {
          try {
            await api('/tickets/' + encodeURIComponent(id) + '/links/' + encodeURIComponent(b.dataset.unlink), { method: 'DELETE' });
            toast(t('tk.unlinkDone'), 'success');
            closeModal(); openTicket(id, opts); refresh();
          } catch (err) { toast(err.message, 'error'); }
        }));
        // Visibility segmented selector (Everyone / Approvers-only / IT-team-only);
        // the chosen level lives on the group's data-vis.
        ov.querySelectorAll('.tkd-vis').forEach((grp) => {
          const sync = () => grp.querySelectorAll('.tkd-vis-opt').forEach((b) => b.classList.toggle('act', b.dataset.v === grp.dataset.vis));
          grp.querySelectorAll('.tkd-vis-opt').forEach((b) => b.addEventListener('click', () => { grp.dataset.vis = b.dataset.v; sync(); }));
          sync();
        });
        const visFlags = (sel) => { const v = ($(sel, ov) && $(sel, ov).dataset.vis) || 'public'; return { internal: v !== 'public', staffOnly: v === 'staff' }; };
        // Resolving/closing requires impact, category and an assignee. Pre-check
        // on the client for a friendly, translated message (backend also enforces),
        // reverting the dropdown and flagging the empty fields.
        $('#tk-d-status', ov)?.addEventListener('change', async (e) => {
          const next = e.target.value;
          if (next === 'resolved' || next === 'closed') {
            const impactEl = $('#tk-d-impact', ov);
            const catEl = $('#tk-d-cat', ov);
            const asgEl = $('#tk-d-assignee', ov);
            const need = [];
            if (impactEl && !impactEl.value) need.push([impactEl, t('tk.impact')]);
            if (catEl && !catEl.value) need.push([catEl, t('tk.category')]);
            if (asgEl && !asgEl.value) need.push([asgEl, t('tk.assignee')]);
            if (needsResolution(tk, next)) {
              const codeEl = $('#tk-d-rescode', ov);
              const solution = $('#tk-d-resnote', ov);
              if (codeEl && !codeEl.value) need.push([codeEl, t('tk.resolutionCode')]);
              if (solution && !solution.value.trim()) need.push([solution, t('tk.resolutionNote')]);
            }
            if (need.length) {
              e.target.value = tk.status; // revert
              syncNote();
              ov.querySelectorAll('.tkd-need').forEach((n) => { n.classList.remove('tkd-need'); n.removeAttribute('aria-invalid'); });
              need.forEach(([el]) => { el.classList.add('tkd-need'); el.setAttribute('aria-invalid', 'true'); });
              need[0][0].focus();
              toast(t('tk.requiredBeforeClose').replace('{fields}', need.map((x) => x[1]).join(', ')), 'error');
              return;
            }
          }
          // A resolution note typed but not yet sent rides along with the status
          // change: the mail that announces "resolved" quotes the note, and it
          // would otherwise go out empty when the agent resolves first and saves
          // the note a moment later.
          const pending = $('#tk-d-resnote', ov);
          if(next==='cancelled' && !pending?.value.trim()){
            e.target.value=tk.status;
            toast(t('hr.cancelReasonPh'),'error');
            pending?.focus();
            return;
          }
          const dirty = pending && (next==='cancelled' || pending.value.trim() !== (tk.resolutionNote || '').trim());
          const saved=await patch(dirty ? { status: next, resolutionNote: pending.value.trim() } : { status: next });
          if (saved && dirty) { tk.resolutionNote = pending.value.trim(); const b = $('#tk-d-resnote-save', ov); if (b) b.disabled = true; }
          syncNote();
        });
        // Clear the required-field highlight once the user fills one in.
        ['#tk-d-impact', '#tk-d-cat', '#tk-d-assignee', '#tk-d-rescode', '#tk-d-resnote'].forEach((sel) => $(sel, ov)?.addEventListener('change', (e) => { if (e.target.value) { e.target.classList.remove('tkd-need'); e.target.removeAttribute('aria-invalid'); } }));
        $('#tk-d-send-approval', ov)?.addEventListener('click', () => {
          formModal({
            title: t('tk.sendToApproval'),
            stack: true,
            fields: [
              { name: 'level', label: t('tk.approvalLevel'), type: 'select', full: true, value: 'manager', options: [
                { value: 'manager', label: t('rt.manager') },
                { value: 'manager2', label: t('rt.manager2') },
                { value: 'department', label: t('rt.department') },
                { value: 'emp', label: t('tk.approvalSpecific') },
              ] },
              // Only meaningful for the 'emp' choice; onMount hides it otherwise.
              { name: 'approverEmployeeId', label: t('tk.approvalPerson'), type: 'employeeSearch', full: true },
            ],
            onMount(ov) {
              const sel = ov.querySelector('[name="level"]');
              const host = ov.querySelector('[data-emp-search="approverEmployeeId"]');
              const row = host && host.closest('.form-field');
              if (!sel || !row) return;
              const sync = () => { row.style.display = sel.value === 'emp' ? '' : 'none'; };
              sel.addEventListener('change', sync);
              sync();
            },
            submitLabel: t('tk.sendToApproval'),
            async onSubmit(d) {
              // The org levels go through as-is; a named person becomes the
              // 'emp:<uuid>' step the approval engine already understands.
              let level = d.level;
              if (level === 'emp') {
                // Throwing, not returning: formModal closes as soon as onSubmit
                // resolves, so a bare return would dismiss the dialog silently.
                if (!d.approverEmployeeId) throw new Error(t('tk.approvalPersonRequired'));
                level = 'emp:' + d.approverEmployeeId;
              }
              // Let a failure propagate so formModal surfaces it and stays open.
              await api('/tickets/' + encodeURIComponent(id) + '/send-approval', { method: 'POST', body: { level } });
              toast(t('tk.sentToApproval'), 'success');
              // Re-open the detail (fresh approval status) after formModal auto-closes.
              setTimeout(() => openTicket(id, opts), 0);
            },
          });
        });
        const decideAppr = async (decision) => {
          const reopen = () => { if (ov.isConnected) { closeModal(false, ov); openTicket(id, opts); } };
          if (!await confirmDecision(myAppr, decision, { refresh: reopen,
            run: (note = '') => api('/me/approvals/' + encodeURIComponent(myAppr.id) + '/decide', { method: 'POST', body: { decision, note } }) })) return;
          toast(t(decision === 'approved' ? 'mtk.apApproved' : 'mtk.apRejected'), 'success');
          if (typeof refreshNotifBadge === 'function') refreshNotifBadge();
          reopen();
        };
        $('#tk-d-appr-approve', ov)?.addEventListener('click', () => decideAppr('approved'));
        $('#tk-d-appr-reject', ov)?.addEventListener('click', () => decideAppr('rejected'));
        $('#tk-d-impact', ov)?.addEventListener('change', (e) => patch({ impact: e.target.value || null }));
        $('#tk-d-urgency', ov)?.addEventListener('change', (e) => patch({ urgency: e.target.value || null }));
        assignMe?.addEventListener('click', () => {
          if (showAssignMe()) patch({ assigneeUserId: myId });
        });
        $('#tk-d-assignee', ov)?.addEventListener('change', (e) => patch({ assigneeUserId: e.target.value || null }));
        $('#tk-d-cat', ov)?.addEventListener('change', (e) => patch({ category: e.target.value.trim() }));
        $('#tk-d-rescode', ov)?.addEventListener('change', (e) => patch({ resolutionCode: e.target.value || null }));
        // The resolution note is what the requester is shown as the answer, so it
        // is saved when somebody says so — not on blur. Half a sentence used to
        // be enough to file it, and clicking away was enough to send it.
        const noteEl = $('#tk-d-resnote', ov);
        const noteBtn = $('#tk-d-resnote-save', ov);
        let syncNote = () => {};
        if (noteEl && noteBtn) {
          const saved = () => (tk.resolutionNote || '').trim();
          const finished = () => ['resolved', 'closed', 'cancelled'].includes(tk.status);
          const sync = () => {
            const text = noteEl.value.trim();
            noteBtn.disabled = text === saved() && (finished() || !text);
          };
          syncNote = sync;
          noteEl.addEventListener('input', sync);
          noteBtn.addEventListener('click', async () => {
            noteBtn.disabled = true;
            const text = noteEl.value.trim();
            // Sending the solution is what resolves the ticket: go through the
            // status box, which checks the required fields and carries the note.
            const status = $('#tk-d-status', ov);
            const resolves = text && !finished();
            if (resolves && mayMove(tk.status, 'resolved', tk.approvalStatus)) {
              status.value = 'resolved';
              status.dispatchEvent(new Event('change'));
              return;
            }
            try {
              await api('/tickets/' + encodeURIComponent(id), { method: 'PATCH', body: { resolutionNote: text } });
              tk.resolutionNote = text; // the button stays quiet until it changes again
              toast(resolves ? t('tk.noteOnly').replace('{status}', tkStatusLabel(tk.status)) : t('tk.saved'), resolves ? 'warning' : 'success');
              sync();
              refresh();
            } catch (err) { toast(err.message, 'error'); noteBtn.disabled = false; }
          });
          // Ctrl/Cmd+Enter from the field itself, for people who never leave the keyboard.
          noteEl.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !noteBtn.disabled) noteBtn.click();
          });
          sync();
        }
        const assetHost = $('#tk-d-asset-host', ov);
        if (assetHost) {
          const assetVal = tk.assetId ? (assets.find(x=>x.id===tk.assetId) || { id: tk.assetId, assetTag: tk.assetTag || tk.assetId }) : null;
          let committed=assetVal;
          const picker=mountCombobox(assetHost, {
            items: assets, labelOf: assetLabel, subOf: (x) => x.serialNo || x.status || '', value: assetVal,
            disabled: !canUpdate, placeholder: t('tk.searchPh'),
            onSelect: async it=>{
              if((it?.id||null)===(committed?.id||null))return;
              if(await patch({assetId:it?.id||null}))committed=it;
              else picker.setSelected(committed);
            },
          });
        }
        const probHost = $('#tk-d-problem-host', ov);
        if (probHost) {
          const probVal = tk.problemId ? { id: tk.problemId, number: tk.problemNumber, title: tk.problemTitle } : null;
          let committed=probVal;
          const picker=mountCombobox(probHost, {
            items: problemsList, labelOf: probLabel, subOf: (p) => (p.status ? (t('pr.status.' + p.status) || p.status) : ''),
            value: probVal, placeholder: t('pr.searchPh'), emptyText: t('pr.noneToLink'),
            onSelect: async it=>{
              if((it?.id||null)===(committed?.id||null))return;
              if(await patch({problemId:it?.id||null}))committed=it;
              else picker.setSelected(committed);
            },
          });
        }
        // Attachments (reuse the vetted document store).
        if (canDocRead) {
          const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
          const loadDocs = async () => {
            const box = $('#tk-docs', ov); if (!box) return;
            // Every attachment is listed here, including files posted with a comment
            // (those also render beneath their comment).
            const docs = await api('/tickets/' + encodeURIComponent(id) + '/documents').catch(() => []);
            box.innerHTML = docs.length ? docs.map((d) => `<div class="tk-doc">
                <span class="ms ms-sm">${(d.mime || '').startsWith('image/') ? 'image' : 'description'}</span>
                <a href="#" data-dl="${esc(d.id)}" class="tk-doc-name">${esc(d.filename)}</a>
                ${d.internal ? `<span class="pill pill-amber">${esc(t('tk.internal'))}</span>` : ''}
                <span class="cell-sub">${esc(fmtSize(d.byteSize || 0))}</span>
                ${canDocDelete ? `<button class="btn btn-outline btn-sm tk-doc-del" data-id="${esc(d.id)}" title="${esc(t('common.remove') || 'Remove')}"><span class="ms ms-sm">delete</span></button>` : ''}
              </div>`).join('') : `<p class="cell-sub">${esc(t('tk.noAttachments'))}</p>`;
            box.querySelectorAll('[data-dl]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); viewAuthed('/api/tickets/documents/' + a.dataset.dl + '/download?view=1'); }));
            box.querySelectorAll('.tk-doc-del').forEach((b) => b.addEventListener('click', async () => {
              const d = docs.find((x) => x.id === b.dataset.id);
              if (await confirmAction('doc', { name: d.filename, sub: [d.uploadedByName, d.createdAt && fmtDate(d.createdAt)], refresh: loadDocs,
                run: () => api('/tickets/documents/' + d.id, { method: 'DELETE' }) })) loadDocs();
            }));
          };
          loadDocs();
          $('#tk-doc-file', ov)?.addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0]; if (!file) return;
            const reader = new FileReader();
            reader.onload = async () => {
              const base64 = String(reader.result).split(',')[1] || '';
              const vf = visFlags('#tk-doc-vis');
              try { await api('/tickets/' + encodeURIComponent(id) + '/documents', { method: 'POST', body: { base64, filename: file.name, internal: vf.internal, staffOnly: vf.staffOnly } }); toast(t('tk.attached'), 'success'); loadDocs(); }
              catch (err) { toast(err.message, 'error'); }
              e.target.value = '';
            };
            reader.readAsDataURL(file);
          });
        }
        $('#tk-d-canned', ov)?.addEventListener('change', (e) => {
          const v = e.target.value;
          if (v === '__manage__') { e.target.value = ''; openCannedEditor(); return; }
          if (v === '') return;
          const tpl = canned[Number(v)];
          if (tpl) {
            const ta = $('#tk-d-comment', ov);
            ta.value = ta.value.trim() ? ta.value.trim() + '\n' + tpl.body : tpl.body;
            ta.focus();
          }
          e.target.value = '';
        });
        // Comment-linked files open with the same authed download path.
        ov.querySelectorAll('.tk-cdoc').forEach((a) => a.addEventListener('click', (e) => {
          e.preventDefault(); viewAuthed('/api/tickets/documents/' + a.dataset.cdl + '/download?view=1');
        }));
        // Stage files on the reply, uploaded and linked to the comment after it posts.
        const replyStaged = [];
        const replyFilesBox = $('#tk-d-reply-files', ov);
        const renderReplyFiles = () => {
          if (!replyFilesBox) return;
          replyFilesBox.innerHTML = replyStaged.map((f, i) => `<div class="mtk-file">
            <span class="ms ms-sm">${f.type.startsWith('image/') ? 'image' : 'description'}</span>
            <span class="mtk-file-name">${esc(f.name)}</span>
            <button type="button" class="mtk-file-x" data-i="${i}"><span class="ms ms-sm">close</span></button></div>`).join('');
          replyFilesBox.querySelectorAll('.mtk-file-x').forEach((b) => b.addEventListener('click', () => { replyStaged.splice(Number(b.dataset.i), 1); renderReplyFiles(); }));
        };
        $('#tk-d-reply-file', ov)?.addEventListener('change', (e) => {
          for (const f of e.target.files) {
            if (!/\.(pdf|png|jpe?g|webp)$/i.test(f.name)) { toast(t('mtk.fileType').replace('{n}', f.name), 'error'); continue; }
            if (f.size > 8 * 1024 * 1024) { toast(t('mtk.fileTooBig').replace('{n}', f.name), 'error'); continue; }
            replyStaged.push(f);
          }
          e.target.value = ''; renderReplyFiles();
        });
        const readReplyB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('read failed')); r.readAsDataURL(file); });
        $('#tk-d-addcomment', ov)?.addEventListener('click', async event => {
          const body = $('#tk-d-comment', ov).value.trim();
          if (!body && !replyStaged.length) return;
          const vf = visFlags('#tk-d-vis');
          const reply=event.currentTarget.closest('.tkd-reply');
          if(reply.inert)return;
          reply.inert=true;
          let failed=0;
          try {
            // The files can only be linked after the comment exists, so tell the
            // server how many are coming — otherwise the mail to the requester
            // goes out before they land and never mentions them.
            const resp = await api('/tickets/' + encodeURIComponent(id) + '/comments', { method: 'POST', body: { body: body || t('tk.fileOnlyComment'), internal: vf.internal, staffOnly: vf.staffOnly, attachmentCount: replyStaged.length } });
            const commentId = resp && resp.newCommentId;
            for (const f of replyStaged) {
              try { await api('/tickets/' + encodeURIComponent(id) + '/documents', { method: 'POST', body: { base64: await readReplyB64(f), filename: f.name, internal: vf.internal, staffOnly: vf.staffOnly, commentId } }); }
              catch { failed++; }
            }
            if(failed)toast(t('mtk.replyAttachFailed').replace('{n}',failed),'error');
            if(ov.isConnected){closeModal(); openTicket(id, opts); refresh(); }
          } catch (err) { reply.inert=false; toast(err.message, 'error'); }
        });
      },
    });
  }

  render();
  // Initial paint: reuse the open-tickets fetch for list mode; board needs all statuses.
  await refresh();
  // Deep-link: #/tickets?open=<id> (e.g. from an asset's related-tickets list).
  if (params && params.open) openTicket(params.open);
};
