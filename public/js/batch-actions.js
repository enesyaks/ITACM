// Network and personal hardware share approval handling and result counts.
function bindAssetBatchActions(slot, pick, refresh) {
  const actions = {
    place: {
      label: 'network.bulkPlace',
      statuses: ['In Stock', 'Assigned', 'In Repair', 'Reserved'],
      run: (x, fields) =>
        api(`/assets/${x.id}`, {
          method: 'PUT',
          body: { location: fields.location, responsibleEmployeeId: fields.responsibleEmployeeId },
        }),
    },
    return: {
      label: 'hw.stockReturn',
      statuses: ['Assigned'],
      run: (x) => api(`/assets/${x.id}/return`, { method: 'POST', body: { conditionNote: t('hw.stockReturn') } }),
    },
    repair: {
      label: 'network.bulkRepair',
      statuses: ['In Stock', 'Assigned'],
      run: (x, fields) => api('/maintenance', { method: 'POST', body: { ...fields, assetId: x.id } }),
    },
    scrap: {
      label: 'network.bulkScrapConfirm',
      statuses: ['In Stock', 'In Repair'],
      run: (x) => api(`/assets/${x.id}`, { method: 'PUT', body: { status: 'Scrap' } }),
    },
  };
  for (const [key, action] of Object.entries(actions)) {
    $('#bulk-' + key, slot)?.addEventListener('click', () => {
      const rows = pick();
      const targets = rows.filter((x) => action.statuses.includes(x.status));
      const skipped = rows.filter((x) => !action.statuses.includes(x.status));
      const title = t(action.label);
      const list = (label, assets) =>
        !assets.length
          ? ''
          : `
          <h4>${esc(label)} · ${assets.length}</h4>
          <ul class="bulk-preview">${assets
            .map(
              (x) => `<li><strong>${esc(x.assetTag)}</strong>
            <span>${esc(x.brand)} ${esc(x.model)}</span>${badge(x.status)}</li>`
            )
            .join('')}</ul>`;
      const preview = list(title, targets) + list(t('imp.skipped'), skipped);
      if (!targets.length) {
        openModal({ title, body: `<p>${esc(t('network.bulkNonePlace'))}</p>${preview}` });
        return;
      }
      const placement =
        key === 'place'
          ? `
          <label class="form-field">${esc(t('network.colLocation'))}
            <select name="location" required>
              <option value="">${esc(t('network.noLocation'))}</option>
              ${(AppConfig.locations || []).map((location) => `<option value="${esc(location)}">${esc(location)}</option>`).join('')}
            </select>
          </label>
          <div class="form-field"><label>${esc(t('network.colOwner'))}</label><div data-owner></div></div>`
          : '';
      openModal({
        title,
        body: `${preview}<form id="bulk-fields">${placement}${
          key === 'repair'
            ? `
            <label class="form-field">${esc(t('mnt.colServiceCompany'))}<input required name="serviceCompany"></label>
            <label class="form-field">${esc(t('mnt.colIssue'))}<textarea required name="issueDescription"></textarea></label>`
            : ''
        }</form>`,
        foot: `<button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
            <button class="btn ${key === 'scrap' ? 'btn-danger' : 'btn-primary'}" type="submit" form="bulk-fields">${esc(title)} (${targets.length})</button>`,
        onMount(overlay) {
          const owner =
            key === 'place'
              ? mountEmployeeSearchField($('[data-owner]', overlay), {
                  name: 'responsibleEmployeeId',
                  required: true,
                })
              : null;
          $('#bulk-fields', overlay).onsubmit = async (event) => {
            event.preventDefault();
            const fields = Object.fromEntries(new FormData(event.currentTarget));
            if (owner) {
              if (!owner.validate()) return toast(t('network.ownerRequired'), 'error');
              fields.responsibleEmployeeId = owner.getId();
            }
            await runBatch({
              title,
              targets,
              skipped: skipped.length,
              slot,
              refresh,
              identify: (x) => x.assetTag,
              run: (x) => action.run(x, fields),
            });
          };
        },
      });
    });
  }
}

async function runBatch({ title, targets, skipped = 0, slot, refresh, identify, run }) {
  const progress = openModal({
    title,
    dismissible: false,
    body: `<progress class="batch-progress" max="${targets.length}" value="0"></progress><p role="status"></p>`,
  });
  const failures = [];
  let pending = 0,
    ok = 0;
  for (const x of targets) {
    $('[role=status]', progress).textContent = identify(x);
    try {
      const result = await run(x);
      if (result?.pendingApproval) pending++;
      else ok++;
    } catch (err) {
      failures.push(`<li>${esc(identify(x))} · ${esc(err.message)}</li>`);
    }
    $('progress', progress).value++;
  }
  if (!progress.isConnected) return;
  const currentRoute = location.hash;
  openModal({
    onClose: () =>
      queueMicrotask(() => {
        if (location.hash === currentRoute && slot.isConnected) refresh();
      }),
    title,
    body: `<strong>${esc(t('tk.bulkDone').replace('{ok}', ok).replace('{fail}', failures.length))}</strong>
                  <p>${esc(t('mtk.apPending'))} · ${pending}</p><p>${esc(t('imp.skipped'))} · ${skipped}</p>
                  <ul class="bulk-preview">${failures.join('')}</ul>`,
    foot: `<button class="btn btn-primary" data-close>${esc(t('common.close'))}</button>`,
  });
}
