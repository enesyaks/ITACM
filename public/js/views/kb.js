/* ===================== KNOWLEDGE BASE (staff) ===================== */

/* Fetch an authed image as a blob and point an <img> at it (the tag can't send
   the bearer token itself). */
async function kbAuthedBlob(el, url) {
  try {
    const tok = localStorage.getItem('itacm_token');
    const res = await fetch(url, { headers: { authorization: 'Bearer ' + tok } });
    if (!res.ok) return;
    el.src = URL.createObjectURL(await res.blob());
  } catch { /* leave it blank */ }
}

/* Render an authed PDF inline with PDF.js (a raw <iframe> to a blob: URL renders
   blank in most browsers — same reason the full-screen viewer uses PDF.js). */
async function kbRenderPdfInline(host, url) {
  try {
    const tok = localStorage.getItem('itacm_token');
    const res = await fetch(url, { headers: { authorization: 'Bearer ' + tok } });
    if (!res.ok) { host.innerHTML = `<div class="table-empty">${esc(t('doc.previewUnavailable') || '—')}</div>`; return; }
    const buf = await res.arrayBuffer();
    if (typeof renderPdfPreview === 'function') {
      renderPdfPreview(host, buf, () => { host.innerHTML = `<div class="table-empty">${esc(t('doc.previewUnavailable') || '—')}</div>`; });
    }
  } catch { host.innerHTML = ''; }
}

/* Render an article's attachments: images inline, PDFs in an inline PDF.js
   viewer, other files as download links. */
function kbRenderAttachments(box, docs, urlFor) {
  if (!box) return;
  if (!docs.length) { box.innerHTML = ''; return; }
  box.innerHTML = docs.map((d) => {
    const mime = d.mime || '';
    if (mime.startsWith('image/')) return `<img class="kb-img" data-blob="${esc(d.id)}" alt="${esc(d.filename)}">`;
    if (mime === 'application/pdf') return `<div class="kb-pdf">
        <div class="kb-pdf-head"><span class="ms ms-sm">picture_as_pdf</span> <span style="flex:1">${esc(d.filename)}</span>
          <a href="#" data-dl="${esc(d.id)}" class="cell-sub">${esc(t('kb.openFull'))}</a></div>
        <div class="kb-pdf-host" data-pdf="${esc(d.id)}"><div class="table-empty">${esc(t('common.loading') || '…')}</div></div></div>`;
    return `<div class="tk-doc"><span class="ms ms-sm">description</span><a href="#" data-dl="${esc(d.id)}" class="tk-doc-name">${esc(d.filename)}</a></div>`;
  }).join('');
  box.querySelectorAll('[data-blob]').forEach((el) => kbAuthedBlob(el, urlFor(el.dataset.blob)));
  box.querySelectorAll('[data-pdf]').forEach((host) => kbRenderPdfInline(host, urlFor(host.dataset.pdf)));
  box.querySelectorAll('[data-dl]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); viewAuthed(urlFor(a.dataset.dl)); }));
}

Views.kb = async function (el) {
  const canManage = Auth.canIam('ticket', 'manage');
  // Only privileged staff may hand out a shareable article link.
  const canShare = ['Owner', 'Admin', 'Helpdesk'].includes(Auth.profile && Auth.profile.role);
  const generation=el.dataset.navGen;
  let searchVersion=0;
  let searchTerm = '';

  const rowHtml = (a) => `<tr tabindex="0" data-enter-open data-open="${esc(a.id)}" class="tk-row" style="cursor:pointer">
      <td><div class="cell-title">${esc(a.title)}</div>${a.category ? `<div class="cell-sub">${esc(a.category)}</div>` : ''}</td>
      <td>${a.published ? '<span class="pill pill-emerald">' + esc(t('kb.published')) + '</span>' : '<span class="pill pill-slate">' + esc(t('kb.draft')) + '</span>'}</td>
      <td class="cell-sub">${esc(String(a.views || 0))}</td>
      <td class="cell-sub tk-date">${esc(deskTime(a.updatedAt,false))}</td>
    </tr>`;

  /* On a phone the four-column table stacks into a label/value dump that buries
     the one thing that matters — the title. The card keeps the title big and
     lets everything else stay quiet; the draft chip appears only when an
     article is NOT published, because published is the normal state. */
  const cardHtml = (a) => `<div class="m-kb-card" data-open="${esc(a.id)}" role="button" tabindex="0">
      <div class="m-kb-title">${esc(a.title)}</div>
      <div class="m-kb-meta">
        ${a.published ? '' : `<span class="m-kb-draft">${esc(t('kb.draft'))}</span>`}
        <span class="m-kb-cat">${esc(a.category || '—')}</span>
        <span class="m-kb-views">${esc(String(a.views || 0))} ${esc(t('kb.views'))}</span>
      </div>
    </div>`;

  const cardsHtml = (rows) => (Array.isArray(rows) && rows.length)
    ? rows.map(cardHtml).join('')
    : `<div class="table-empty" style="padding:24px">${esc(t('kb.none'))}</div>`;

  /* One place that wires both the desktop rows and the phone cards, so a tap
     opens the article on either. */
  function bindOpen() {
    el.querySelectorAll('[data-open]').forEach((node) => {
      node.addEventListener('click', () => openArticle(node.dataset.open));
      if (node.getAttribute('role') === 'button') {
        node.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openArticle(node.dataset.open); }
        });
      }
    });
  }

  async function refresh() {
    const version=++searchVersion;
    const list = await api('/kb?search=' + encodeURIComponent(searchTerm)).catch(err=>{
      if(version===searchVersion && generation===el.dataset.navGen)toast(err.message,'error');
      return null;
    });
    if(!list || version!==searchVersion || generation!==el.dataset.navGen)return;
    const body = $('#kb-rows', el);
    if (body) body.innerHTML = (Array.isArray(list) && list.length) ? list.map(rowHtml).join('')
      : `<tr><td colspan="4" class="table-empty">${esc(t('kb.none'))}</td></tr>`;
    const cards = $('#kb-cards', el);
    if (cards) cards.innerHTML = cardsHtml(list);
    bindOpen();
  }

  const list = await api('/kb');
  if(generation!==el.dataset.navGen)return;
  el.innerHTML = `
    ${pageHead(t('kb.title'), t('kb.subtitle'), canManage
      ? `<button class="btn btn-primary" id="kb-new"><span class="ms">add</span> ${esc(t('kb.new'))}</button>` : '')}
    <div class="card card-pad" style="margin-bottom:14px">
      <input type="search" id="kb-search" class="ops-select" placeholder="${esc(t('kb.searchPh'))}" style="min-width:280px"></div>
    <div class="card">
      <div class="m-kb-list" id="kb-cards">${cardsHtml(list)}</div>
      <div class="table-wrap"><table class="data tk-list">
        <thead><tr><th>${esc(t('kb.article'))}</th><th>${esc(t('tk.statusCol'))}</th><th>${esc(t('kb.views'))}</th><th>${esc(t('tk.createdCol'))}</th></tr></thead>
        <tbody id="kb-rows">${(Array.isArray(list) && list.length) ? list.map(rowHtml).join('')
          : `<tr><td colspan="4" class="table-empty">${esc(t('kb.none'))}</td></tr>`}</tbody>
      </table></div>
    </div>`;

  bindOpen();
  const nb = $('#kb-new', el);
  if (nb) nb.addEventListener('click', () => openEditor(null));
  let searchTimer = null;
  $('#kb-search', el).addEventListener('input', (e) => { searchVersion++; searchTerm = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(refresh, 300); });

  function openEditor(a) {
    openModal({
      title: a ? t('kb.edit') : t('kb.new'),
      wide: true,
      body: `<div class="form-grid">
        <div class="form-field full"><label>${esc(t('kb.articleTitle'))} *</label><input id="kb-e-title" maxlength="300" value="${esc((a && a.title) || '')}"></div>
        <div class="form-field"><label>${esc(t('tk.category'))}</label><input id="kb-e-cat" maxlength="120" value="${esc((a && a.category) || '')}"></div>
        <div class="form-field"><label>&nbsp;</label><label style="display:inline-flex;gap:6px;align-items:center;padding-top:8px"><input type="checkbox" id="kb-e-pub" ${a && a.published ? 'checked' : ''}> ${esc(t('kb.publish'))}</label></div>
        <div class="form-field full"><label>${esc(t('kb.body'))}</label><textarea id="kb-e-body" rows="10" placeholder="${esc(t('kb.bodyPh'))}">${esc((a && a.body) || '')}</textarea></div>
      </div>
      ${a ? `<h3 style="margin:14px 0 8px">${esc(t('kb.attachments'))}</h3>
        <div id="kb-e-attach" class="kb-attach"></div>
        <div style="margin-top:8px"><label class="btn btn-outline btn-sm" style="margin:0">
          <span class="ms ms-sm">image</span> ${esc(t('kb.addImage'))}<input type="file" id="kb-e-file" style="display:none"></label>
          <span class="cell-sub" style="margin-left:8px">${esc(t('tk.attachHint'))}</span></div>`
        : `<p class="cell-sub" style="margin-top:10px">${esc(t('kb.saveFirst'))}</p>`}`,
      foot: `${a ? `<button class="btn btn-outline" id="kb-e-del" style="color:var(--rose-700);margin-right:auto">${esc(t('common.delete') || 'Delete')}</button>` : ''}
             <button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
             <button class="btn btn-primary" id="kb-e-save">${esc(t('common.save'))}</button>`,
      onMount(ov) {
        $('#kb-e-save', ov).addEventListener('click', async () => {
          const body = { title: $('#kb-e-title', ov).value.trim(), category: $('#kb-e-cat', ov).value.trim(), body: $('#kb-e-body', ov).value.trim(), published: $('#kb-e-pub', ov).checked };
          if (!body.title) return toast(t('common.titleRequired'), 'error');
          try {
            if (a) await api('/kb/' + encodeURIComponent(a.id), { method: 'PATCH', body });
            else await api('/kb', { method: 'POST', body });
            closeModal(); toast(t('kb.saved'), 'success'); refresh();
          } catch (err) { toast(err.message, 'error'); }
        });
        $('#kb-e-del', ov)?.addEventListener('click', async () => {
          const gone = () => { closeModal(false, ov); refresh(); };
          if (await confirmAction('article', { name: a.title, sub: a.category, refresh: gone,
            run: () => api('/kb/' + encodeURIComponent(a.id), { method: 'DELETE' }) })) {
            toast(t('kb.deleted'),'success');
            gone();
          }
        });
        // Attachment management (edit mode only).
        if (a) {
          const attachBox = $('#kb-e-attach', ov);
          const loadDocs = async () => {
            const docs = await api('/kb/' + encodeURIComponent(a.id) + '/documents').catch(() => []);
            const list = Array.isArray(docs) ? docs : [];
            if (!list.length) { attachBox.innerHTML = `<p class="cell-sub">${esc(t('tk.noAttachments'))}</p>`; return; }
            attachBox.innerHTML = list.map((d) => `<div class="tk-doc">
                <span class="ms ms-sm">${(d.mime || '').startsWith('image/') ? 'image' : 'description'}</span>
                <span class="tk-doc-name" style="flex:1">${esc(d.filename)}</span>
                <button class="btn btn-outline btn-sm kb-doc-del" data-id="${esc(d.id)}"><span class="ms ms-sm">delete</span></button>
              </div>`).join('');
            attachBox.querySelectorAll('.kb-doc-del').forEach((b) => b.addEventListener('click', async () => {
              const d = list.find((x) => x.id === b.dataset.id);
              if (await confirmAction('doc', { name: d.filename, sub: [a.title, d.createdAt && fmtDate(d.createdAt)], refresh: loadDocs,
                run: () => api('/kb/documents/' + d.id, { method: 'DELETE' }) })) loadDocs();
            }));
          };
          loadDocs();
          $('#kb-e-file', ov)?.addEventListener('change', (e) => {
            const file = e.target.files && e.target.files[0]; if (!file) return;
            const reader = new FileReader();
            reader.onload = async () => {
              try { await api('/kb/' + encodeURIComponent(a.id) + '/documents', { method: 'POST', body: { base64: String(reader.result).split(',')[1] || '', filename: file.name } }); toast(t('tk.attached'), 'success'); loadDocs(); }
              catch (err) { toast(err.message, 'error'); }
              e.target.value = '';
            };
            reader.readAsDataURL(file);
          });
        }
      },
    });
  }

  async function openArticle(id) {
    const a = await api('/kb/' + encodeURIComponent(id)).catch((e) => { toast(e.message, 'error'); return null; });
    if (!a) return;
    openModal({
      title: a.title,
      wide: true,
      body: `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
          ${a.category ? `<span class="pill pill-slate">${esc(a.category)}</span>` : ''}
          ${a.published ? `<span class="pill pill-emerald">${esc(t('kb.published'))}</span>` : `<span class="pill pill-slate">${esc(t('kb.draft'))}</span>`}
          <span class="cell-sub">${esc(String(a.views || 0))} ${esc(t('kb.views'))}</span>
        </div>
        <div class="tk-desc" style="line-height:1.6">${esc(a.body || '—').replace(/\n/g, '<br>')}</div>
        <div id="kb-v-attach" class="kb-attach" style="margin-top:12px"></div>`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
             ${canShare ? `<button class="btn btn-outline" id="kb-v-share"><span class="ms">link</span> ${esc(t('kb.copyLink'))}</button>` : ''}
             ${canManage ? `<button class="btn btn-primary" id="kb-v-edit"><span class="ms">edit</span> ${esc(t('common.edit'))}</button>` : ''}`,
      async onMount(ov) {
        // Reflect the open article in the URL so it can be copied/shared directly.
        history.replaceState(null, '', '#/kb?a=' + encodeURIComponent(a.id));
        $('#kb-v-share', ov)?.addEventListener('click', async () => {
          const url = `${location.origin}${location.pathname}#/kb?a=${encodeURIComponent(a.id)}`;
          try { await navigator.clipboard.writeText(url); toast(t('kb.linkCopied'), 'success'); }
          catch { toast(url, 'info'); }
        });
        $('#kb-v-edit', ov)?.addEventListener('click', () => { closeModal(); openEditor(a); });
        const docs = await api('/kb/' + encodeURIComponent(a.id) + '/documents').catch(() => []);
        kbRenderAttachments($('#kb-v-attach', ov), Array.isArray(docs) ? docs : [], (docId) => '/api/kb/documents/' + docId + '/download');
      },
      onClose() { history.replaceState(null, '', '#/kb'); },
    });
  }

  // Deep link: #/kb?a=<id> opens that article directly (shared links).
  const deep = (location.hash.split('?')[1] || '').match(/(?:^|&)a=([^&]+)/);
  if (deep) openArticle(decodeURIComponent(deep[1]));
};
