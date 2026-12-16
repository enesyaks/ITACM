// Shared by the staff bell and the personal inbox.
function notificationTitle(n) {
  const title = n.title || '';
  const [prefix, state] = title.split(' · ');
  if (n.type === 'ticket_assigned') return prefix.split(' ')[0] + ' · ' + t('ops.assigned');
  if (n.type === 'ticket_status' && state) return prefix + ' · ' + tkStatusLabel(state);
  if (n.type === 'hr_request') return 'HR · ' + t(title.endsWith('Offboarding') ? 'ops.offboard' : 'ops.onboard');
  if (n.type === 'hr_status' && ['acknowledged', 'cancelled'].includes(state)) return 'HR · ' + t('ops.' + state);
  return title;
}

Views.notifications = async function (el) {
  const navGen = el.dataset.navGen;
  let unreadOnly = false,
    generation = 0,
    items = [];
  const rowHtml = (n) => `<button class="ops-note ${n.readAt ? '' : 'is-unread'}" data-id="${esc(n.id)}">
    ${iconChip(notifIcon(n.type), n.readAt ? 'slate' : 'indigo')}
    <span><strong>${esc(notificationTitle(n))}</strong>
      ${n.body ? `<span class="cell-sub">${esc(n.body)}</span>` : ''}
      <time class="cell-sub">${esc(deskTime(n.createdAt))}</time></span>
    ${n.link ? '<span class="ms">chevron_right</span>' : ''}
    </button>`;
  async function load(append = false) {
    const gen = ++generation;
    const offset = append ? items.length : 0;
    let data;
    try {
      data = await api(`/me/notifications?limit=31&offset=${offset}&unread=${Number(unreadOnly)}`);
    } catch (err) {
      if (gen !== generation || navGen !== el.dataset.navGen) return;
      el.innerHTML = `<div class="card card-pad">${esc(err.message)} <button class="btn btn-outline">${esc(t('ops.retry'))}</button></div>`;
      el.querySelector('button').onclick = () => load();
      return;
    }
    if (gen !== generation || navGen !== el.dataset.navGen) return;
    items = [...new Map([...(append ? items : []), ...data.items.slice(0, 30)].map((n) => [n.id, n])).values()];
    el.innerHTML = `${pageHead(t('notif.title'), t('notif.subtitle'), data.unread ? `<button class="btn btn-outline" id="ntf-readall"><span class="ms">done_all</span>${esc(t('notif.markAllRead'))}</button>` : '')}
    <div class="card ops-feed"><div class="ops-sizes">
    ${[false, true].map((flag) => `<button class="btn btn-outline" aria-pressed="${unreadOnly === flag}" data-unread="${flag}">${esc(t(flag ? 'ops.unread' : 'ops.all'))} ${flag ? data.unread : ''}</button>`).join('')}</div>
    ${items.length ? items.map(rowHtml).join('') : `<div class="table-empty">${esc(t('notif.none'))}</div>`}
    ${data.items.length > 30 ? `<button class="btn btn-outline" id="ntf-more">${esc(t('ops.more'))}</button>` : ''}</div>`;
    el.querySelectorAll('[data-unread]').forEach(
      (btn) =>
        (btn.onclick = () => {
          unreadOnly = btn.dataset.unread === 'true';
          load();
        })
    );
    el.querySelector('#ntf-more')?.addEventListener('click', () => load(true));
    async function read(btn, n) {
      btn.disabled = true;
      try {
        if (!n?.readAt) {
          await api('/me/notifications/' + (n ? encodeURIComponent(n.id) + '/read' : 'read-all'), {
            method: 'POST',
          });
          refreshNotifBadge();
        }
        if (navGen !== el.dataset.navGen || gen !== generation) return;
        if (n?.link && location.hash !== n.link) location.hash = n.link;
        else await load();
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    }
    el.querySelector('#ntf-readall')?.addEventListener('click', (e) => read(e.currentTarget));
    el.querySelectorAll('.ops-note').forEach((btn, i) => (btn.onclick = () => read(btn, items[i])));
  }
  await load();
};
