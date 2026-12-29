// Shared by the staff bell and the personal inbox.
const notificationBody = (n) => (String(n.type).startsWith('approval') ? storedText(n.body) : n.body || '');
function notificationTitle(n) {
  // A ticket reply holds what somebody typed, so only approval lines are read as ours.
  const title = String(n.type).startsWith('approval') ? storedText(n.title) : n.title || '';
  if (n.type==='handover' && title==='reapproved') return t('vf.accepted');
  if (n.type==='handover_dispute') return t('vf.receipt')+' · '+t('vf.dispute');
  if (n.type==='handover' && ['resend','reclaim'].includes(title)) return t('vf.'+title);
  if (title==='handover_reminder') return t('vf.receiptReminder');
  if (n.type==='handover' && title.includes('Confirm receipt')) return t('vf.receipt');
  if (n.type==='verification') {
    const key = {license_employee:'licenses',license_manager:'licenses',equipment_manager:'teamCheck',verification_start:'check',verification_overdue:'late',verification_reminder:'remind'}[title];
    if (key) return t('vf.'+key);
  }
  const [prefix, state] = title.split(' · ');
  if (n.type === 'ticket_assigned') return prefix.split(' ')[0] + ' · ' + t('ops.assigned');
  if (n.type === 'ticket_mail_failed') return mailFailedTitle(title);
  if (n.type === 'ticket_status' && state) return prefix + ' · ' + tkStatusLabel(state);
  if (n.type === 'hr_request') return 'HR · ' + t(title.endsWith('Offboarding') ? 'ops.offboard' : 'ops.onboard');
  if (n.type === 'hr_status' && ['acknowledged', 'cancelled'].includes(state)) return 'HR · ' + t('ops.' + state);
  return title;
}

const NOTIF_KINDS = ['approval', 'approval_request', 'approval_waiting', 'approval_approved', 'approval_rejected', 'ticket_reply',
  'ticket_status', 'ticket_assigned', 'loan_extension', 'hr_request', 'hr_status', 'handover', 'handover_dispute', 'verification',
  'operations', 'storage', 'sla', 'line_commitment', 'security', 'integration'];
const notifKindLabel = (k) => NOTIF_KINDS.includes(k) ? t('notif.k.' + k) : k.replaceAll('_', ' ');

function notificationAction(action, label, glyph, name) {
  return `<button class="btn btn-ghost" data-${action} title="${esc(t(label))}" aria-label="${esc(t(label))} · ${esc(name)}"><span class="ms" aria-hidden="true">${glyph}</span></button>`;
}

async function deleteNotification(name, id, type = '') {
  const target = id ? encodeURIComponent(id) : 'read?type=' + encodeURIComponent(type);
  const done = await confirmAction(id ? 'noticeDel' : 'noticesClear', {
    name,
    refresh: () => refreshNotifBadge(true),
    run: () => api('/me/notifications/' + target, { method: 'DELETE' }),
  });
  if (done) refreshNotifBadge();
  return done;
}

Views.notifications = async function (el) {
  const navGen = el.dataset.navGen;
  let type='', unreadOnly = false,
    generation = 0,
    items = [];
  const rowHtml = (n) => `<div class="ops-alert ${n.readAt ? '' : 'is-unread'}" data-id="${esc(n.id)}">
    <button class="ops-note">
    ${iconChip(notifIcon(n.type), n.readAt ? 'slate' : 'indigo')}
    <span><strong>${esc(notificationTitle(n))}</strong>
      ${n.body ? `<span class="cell-sub">${esc(notificationBody(n))}</span>` : ''}
      <time class="cell-sub">${esc(deskTime(n.createdAt))}</time></span>
    ${n.link ? '<span class="ms">chevron_right</span>' : ''}
    </button>
    <div class="ntf-actions">
      ${n.readAt ? '' : notificationAction('read', 'notif.read', 'mark_email_read', notificationTitle(n))}
      ${notificationAction('remove', 'common.delete', 'delete', notificationTitle(n))}
    </div></div>`;
  async function load(append = false) {
    const gen = ++generation;
    const offset = append ? items.length : 0;
    let data;
    try {
      data = await api(`/me/notifications?limit=31&type=${encodeURIComponent(type)}&offset=${offset}&unread=${Number(unreadOnly)}`);
    } catch (err) {
      if (gen !== generation || navGen !== el.dataset.navGen) return;
      el.innerHTML = `<div class="card card-pad">${esc(err.message)} <button class="btn btn-outline">${esc(t('ops.retry'))}</button></div>`;
      el.querySelector('button').onclick = () => load();
      return;
    }
    if (gen !== generation || navGen !== el.dataset.navGen) return;
    data.muted ??= [];
    data.types ??= data.items.map(n=>n.type);
    items = [...new Map([...(append ? items : []), ...data.items.slice(0, 30)].map((n) => [n.id, n])).values()];
    el.innerHTML = `${pageHead(t('notif.title'), t('notif.subtitle'), data.unread ? `<button class="btn btn-outline" id="ntf-readall"><span class="ms">done_all</span>${esc(t('notif.markAllRead'))}</button>` : '')}
    <div class="vf-actions" style="margin-bottom:14px">
      <select id="ntf-kind" aria-label="${esc(t('notif.title'))}" class="ops-select"><option value="">${esc(t('ops.all'))}</option>
      ${[...new Set([...data.types,...data.muted.filter(m=>m!=='*'),type])].filter(Boolean).map(k=>`<option value="${esc(k)}" ${k===type?'selected':''}>${esc(notifKindLabel(k))}</option>`).join('')}</select>
      <button class="btn btn-outline" id="ntf-mute" aria-pressed="${data.muted.includes(type||'*')}"><span class="ms">notifications_off</span>
       ${esc(t(data.muted.includes(type||'*')?'live.unmute':'live.mute'))} · ${esc(type?notifKindLabel(type):t('ops.all'))}</button>
      ${data.hasRead && !unreadOnly ? `<button class="btn btn-outline" id="ntf-clear"><span class="ms">delete</span>${esc(t('notif.clearRead'))}</button>` : ''}
      ${NotificationSound.button()}</div>
    <div class="card ops-feed"><div class="ops-sizes">
    ${[false, true].map((flag) => `<button class="btn btn-outline" aria-pressed="${unreadOnly === flag}" data-unread="${flag}">${esc(t(flag ? 'ops.unread' : 'ops.all'))} ${flag ? data.unread : ''}</button>`).join('')}</div>
    ${items.length ? items.map(rowHtml).join('') : `<div class="table-empty">${esc(t('notif.none'))}</div>`}
    ${data.items.length > 30 ? `<button class="btn btn-outline" id="ntf-more">${esc(t('ops.more'))}</button>` : ''}</div>`;
    el.querySelector('.ops-feed').addEventListener('notice',()=>load());
    NotificationSound.paint();
    el.querySelector('#ntf-kind').onchange=e=>{type=e.target.value;load();};
    el.querySelector('#ntf-mute').onclick=async e=>{
      const key=type||'*',muted=new Set(data.muted);
      if(muted.has(key))muted.delete(key);else muted.add(key);
      e.currentTarget.disabled=true;
      try{await api('/me/notifications/preferences',{method:'PUT',body:{muted:[...muted]}});}
      catch(err){toast(err.message,'error');}
      await load();
    };
    el.querySelectorAll('[data-unread]').forEach(
      (btn) =>
        (btn.onclick = () => {
          unreadOnly = btn.dataset.unread === 'true';
          load();
        })
    );
    el.querySelector('#ntf-more')?.addEventListener('click', () => load(true));
    async function read(btn, n, open = true) {
      btn.disabled = true;
      try {
        if (!n?.readAt) {
          await api('/me/notifications/' + (n ? encodeURIComponent(n.id) + '/read' : 'read-all?type=' + encodeURIComponent(type)), {
            method: 'POST',
          });
          refreshNotifBadge();
        }
        if (navGen !== el.dataset.navGen) return;
        if (open && n?.link && location.hash !== n.link) location.hash = n.link;
        else await load();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    }
    el.querySelector('#ntf-readall')?.addEventListener('click', (e) => read(e.currentTarget));
    el.querySelector('#ntf-clear')?.addEventListener('click', async () => {
      if (await deleteNotification(type ? notifKindLabel(type) : t('ops.all'), null, type) && navGen === el.dataset.navGen) await load();
    });
    el.querySelectorAll('.ops-alert').forEach((row, i) => {
      const n = items[i];
      row.querySelector('.ops-note').onclick = e => read(e.currentTarget, n);
      row.querySelector('[data-read]')?.addEventListener('click', e => read(e.currentTarget, n, false));
      row.querySelector('[data-remove]').onclick = async () => {
        if (await deleteNotification(notificationTitle(n), n.id) && navGen === el.dataset.navGen) await load();
      };
    });
  }
  await load();
};
