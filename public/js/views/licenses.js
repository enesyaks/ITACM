// Both entry points use the same choice and the server's actual outcome.
function licenseAssignmentModal({ title, field, licenseId, employeeId, refresh }) {
  formModal({
    title,
    fields: [field, {
      name: 'requestApproval', label: 'lc.approval', type: 'checkbox', full: true,
      hint: 'lic.approvalHint', value: false,
    }],
    submitLabel: 'lic.direct',
    onMount(overlay, form) {
      const choice = form.elements.namedItem('requestApproval');
      const submit = overlay.querySelector('.modal-foot .btn-primary');
      choice.onchange = () => { submit.textContent = t(choice.checked ? 'lc.approval' : 'lic.direct'); };
    },
    async onSubmit(data) {
      const license = licenseId || data.licenseId;
      const employee = employeeId || data.employeeId;
      if (!license || !employee) throw new Error(t(!license ? 'emp.errLicense' : 'lic.errEmployee'));
      let result;
      try {
        result = await api(`/licenses/${license}/assign`, {
          method: 'POST', body: { employeeId: employee, requestApproval: data.requestApproval },
        });
      } catch (err) {
        if (err.status === 409) await refresh();
        throw err;
      }
      if (result.pendingApproval) {
        toast(t('asset.sentForApproval'), 'info');
      } else {
        toast(t('lic.assignedToast').replace('{name}', () => result.softwareName)
          .replace('{emp}', () => result.employeeName), 'success');
      }
      refresh();
    },
  });
}

Views.licenses = async function (el,params={}) {
  const viewGeneration = el.dataset.navGen;
  // The licence form is composed synchronously, so the company list has to be
  // resolved before this view opens it.
  await Companies.load().catch(() => {});
  if (el.dataset.navGen !== viewGeneration) return;
  const canEdit = Auth.canIamOp('license', 'update');
  const canCreateLic = Auth.canIamOp('license', 'create');
  const canAssign = Auth.canIam('license', 'assign') || Auth.canIam('license', 'manage');
  const canReview = Auth.canIam('employee','read') && Auth.canIam('license','read');
  if (params.verification==='1' && canReview) {
    el.innerHTML=`<section class="seat-center"><a class="btn btn-outline" href="#/licenses"><span class="ms">arrow_back</span>${esc(t('lic.pageTitle'))}</a>
      <div data-verify-admin></div></section>`;
    return Verification.admin(el,true);
  }
  const canRevoke = Auth.canIam('license', 'unassign') || canAssign;
  const canViewCosts = Auth.canIam('license', 'view_confidential') || Auth.can('canViewLicenseCosts');
  const canReadDocs = Auth.canIam('document', 'read') || Auth.can('canReadDocuments');
  const canDownloadDocs = Auth.canIam('document', 'download') || Auth.can('canDownloadDocuments');
  const canUploadDocs = Auth.canIam('document', 'upload') || Auth.canIam('document', 'create') || Auth.can('canUploadDocuments');
  const [items, providers, contracts] = await Promise.all([
    api('/licenses').then(rows=>params.open?rows.filter(r=>r.id===params.open):rows),
    api('/providers').catch(() => []),
    api('/contracts').catch(() => []),
  ]);
  if (el.dataset.navGen !== viewGeneration) return;
  const providerList = Array.isArray(providers) ? providers : (providers.items || []);
  const contractList = Array.isArray(contracts) ? contracts : (contracts.items || []);

  function lifecyclePill(l) {
    const life = l.lifecycle || 'active';
    if (life === 'cancelled') return `<span class="pill pill-slate">${esc(t('lic.stCancelled'))}</span>`;
    if (life === 'expired') return `<span class="pill pill-rose">${esc(t('lic.stExpired'))}${l.daysLeft != null ? ` · ${Math.abs(l.daysLeft)}d` : ''}</span>`;
    if (life === 'expiring') return `<span class="pill pill-amber">${esc((t('lic.daysLeft') || '{n}d left').replace('{n}', l.daysLeft))}</span>`;
    return `<span class="pill pill-emerald">${esc(t('lic.stActive'))}</span>`;
  }

  function chipTone(l) {
    if (l.lifecycle === 'cancelled') return 'slate';
    if (l.lifecycle === 'expired') return 'rose';
    if (l.lifecycle === 'expiring') return 'amber';
    return 'indigo';
  }

  function purchaseHint(l) {
    const bits = [];
    if (l.providerName) bits.push(l.providerName);
    if (l.purchaseType === 'contract' && l.contractTitle) bits.push(l.contractTitle);
    if (l.purchaseType === 'invoice' && l.invoiceNumber) bits.push(`${t('lic.invoice')} ${l.invoiceNumber}`);
    if (l.documentCount) bits.push((t('lic.nFiles') || '{n} file(s)').replace('{n}', l.documentCount));
    return bits.length ? `<div class="cell-sub">${esc(bits.join(' · '))}</div>` : '';
  }

  const licRowActions = (l) => {
    const cancelled = l.lifecycle === 'cancelled';
    return `<div class="actions" style="display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap">
      <button class="btn btn-outline btn-sm" data-holders="${esc(l.id)}" title="${esc(t('lic.tHolders'))}"><span class="ms">group</span></button>
      ${Number(l.discoveredInstalls) > 0
        ? `<button class="btn btn-outline btn-sm" data-sam="${esc(l.id)}" title="${esc(t('lic.samTitle').replace('{n}', Number(l.discoveredInstalls)))}"><span class="ms">analytics</span></button>` : ''}
      ${(canReadDocs || canUploadDocs) ? `<button class="btn btn-outline btn-sm" data-docs="${esc(l.id)}" title="${esc(t('common.documents'))}"><span class="ms">attach_file</span>${canReadDocs && l.documentCount ? ` ${l.documentCount}` : ''}</button>` : ''}
        ${canCreateLic ? `<button class="btn btn-outline btn-sm" data-duplicate="${esc(l.id)}" title="${esc(t('common.duplicate'))}"><span class="ms">content_copy</span></button>` : ''}
      ${canEdit ? `<button class="btn btn-outline btn-sm" data-edit="${esc(l.id)}" title="${esc(t('common.edit'))}"><span class="ms">edit</span></button>
        ${!cancelled ? `<button class="btn btn-outline btn-sm" data-renew="${esc(l.id)}" title="${esc(t('lic.tRenew'))}"><span class="ms">autorenew</span></button>
          <button class="btn btn-outline btn-sm" data-cancel-lic="${esc(l.id)}" title="${esc(t('common.cancel'))}"><span class="ms">cancel</span></button>`
          : `<button class="btn btn-primary btn-sm" data-renew="${esc(l.id)}"><span class="ms">autorenew</span> ${esc(t('lic.tRenew'))}</button>`}` : ''}
      ${canAssign && !cancelled && l.lifecycle !== 'expired' ? `<button class="btn btn-primary btn-sm" data-assign="${esc(l.id)}" title="${esc(t('lic.tAssign'))}"><span class="ms">person_add</span></button>` : ''}
    </div>`;
  };

  const licCols = columnPicker({
    storageKey: 'itacm_cols_licenses',
    onChange: () => { const s = $('#lic-table', el); if (s) s.innerHTML = tableHtml(); },
    columns: [
      { key: 'software', label: t('lic.f.software'), mandatory: true,
        render: (l) => `<div style="display:flex;align-items:center;gap:12px">${iconChip('vpn_key', chipTone(l))}<div><span class="cell-title">${esc(l.softwareName)}</span>${l.licenseKey ? `<div class="cell-sub mono">${esc(l.licenseKey)}</div>` : `<div class="cell-sub">${esc(t('lic.noKey'))}</div>`}${l.renewedAt ? `<div class="cell-sub">${esc((t('lic.renewedOn') || 'Renewed {date}').replace('{date}', fmtDate(l.renewedAt)))}</div>` : ''}${l.lifecycle === 'cancelled' && l.cancelledAt ? `<div class="cell-sub">${esc((t('lic.cancelledOn') || 'Cancelled {date}').replace('{date}', fmtDate(l.cancelledAt)))}</div>` : ''}</div></div>`,
        csv: (l) => l.softwareName },
      { key: 'provider', label: t('lic.f.provider'), render: (l) => `${esc(l.providerName || l.vendor || '—')}${purchaseHint(l)}`, csv: (l) => l.providerName || l.vendor || '' },
      { key: 'purchase', label: t('lic.colPurchase'), render: (l) => {
        const pl = l.purchaseType === 'contract' ? (l.contractTitle || t('lic.contract'))
          : l.purchaseType === 'invoice' ? (l.invoiceNumber ? `${t('lic.invoice')} ${l.invoiceNumber}` : t('lic.invoice')) : '—';
        return `<div class="cell-title" style="font-size:13px">${esc(pl)}</div>${l.purchaseAmount != null ? `<div class="cell-sub">${canViewCosts ? esc(fmtMoney(l.purchaseAmount, l.purchaseCurrency)) : '—'}</div>` : ''}`;
      }, csv: (l) => l.purchaseType || '' },
      { key: 'seats', label: t('lic.colSeats'), mandatory: true, render: (l) => {
        const used = l.usedSeats || 0;
        const pct = Math.min(100, Math.round((used / l.totalSeats) * 100));
        const parts = [];
        if (l.assignedUsers) parts.push((t('lic.nUsers') || '{n} user(s)').replace('{n}', l.assignedUsers));
        if (l.linkedAssets) parts.push((t('lic.nDevices') || '{n} device(s)').replace('{n}', l.linkedAssets));
        return `<div style="display:flex;align-items:center;gap:8px"><div class="seat-bar"><i style="width:${pct}%"></i></div><span class="cell-sub">${used}/${l.totalSeats}</span></div>${parts.length ? `<div class="cell-sub">${esc(parts.join(' · '))}</div>` : ''}`;
      }, csv: (l) => `${l.usedSeats || 0}/${l.totalSeats}` },
      { key: 'status', label: t('common.status'), mandatory: true, render: (l) => lifecyclePill(l), csv: (l) => l.lifecycle || '' },
      { key: 'contact', label: t('lic.contact'), default: false,
        render: l => esc(l.responsibleEmployeeStatus === 'Active' ? l.responsibleEmployeeName : (l.contractOwnerName || '—')),
        csv: l => l.responsibleEmployeeStatus === 'Active' ? l.responsibleEmployeeName : l.contractOwnerName || '' },
      { key: 'expires', label: t('lic.colExpires'), render: (l) => esc(fmtDate(l.expirationDate)), csv: (l) => fmtDate(l.expirationDate) },
      { key: 'users', label: t('cols.users'), default: false, render: (l) => String(l.assignedUsers || 0), csv: (l) => String(l.assignedUsers || 0) },
      { key: 'devices', label: t('cols.devices'), default: false, render: (l) => String(l.linkedAssets || 0), csv: (l) => String(l.linkedAssets || 0) },
      { key: 'installs', label: t('cols.installs'), default: false, render: (l) => String(l.discoveredInstalls || 0), csv: (l) => String(l.discoveredInstalls || 0) },
    ],
  });

  const tableHtml = () => `<div class="table-wrap"><table class="data">
    <thead><tr>${licCols.headerCells()}<th style="text-align:right"></th></tr></thead>
    <tbody>
      ${items.length === 0 ? `<tr><td colspan="${licCols.visibleColumns().length + 1}" class="table-empty">${esc(t('lic.noLicenses'))}</td></tr>` :
        items.map((l) => `<tr style="${l.lifecycle === 'cancelled' ? 'opacity:.72' : ''}">${licCols.bodyCells(l)}<td class="actions">${licRowActions(l)}</td></tr>`).join('')}
    </tbody>
  </table></div>`;

  el.innerHTML = `
    ${pageHead(t('lic.pageTitle'), t('lic.pageSub'), `
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">${licCols.gearHtml()}
      ${canReview?`<a class="btn btn-outline" href="#/licenses?verification=1"><span class="ms">fact_check</span>${t('vf.licenses')}</a>`:''}
      ${canCreateLic ? `<button class="btn btn-primary" id="lic-new"><span class="ms">add</span> ${esc(t('lic.f.newTitle'))}</button>` : ''}</div>`)}
    <div class="card"><div id="lic-table">${tableHtml()}</div></div>`;

  if(Auth.can('isOwner')||Auth.profile?.role==='Owner'){
    const box=document.createElement('div');
    el.querySelector('#lic-table').parentElement.before(box);
    cloudReport(box,true);
  }
  licCols.mountGear(el);

  if (canCreateLic) {
    $('#lic-new', el).addEventListener('click', () => openLicenseForm({
      providers: providerList, contracts: contractList, onDone: () => Views.licenses(el),
    }));
  }

  bindView(el, async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const lic = (id) => items.find((x) => x.id === id);

    if (b.dataset.edit && canEdit) {
      openLicenseForm({
        license: lic(b.dataset.edit),
        providers: providerList,
        contracts: contractList,
        onDone: () => Views.licenses(el),
      });
      return;
    }

    if (b.dataset.duplicate && canCreateLic) {
      const l = lic(b.dataset.duplicate);
      // License keys are unique to a purchase — a copy starts without one.
      const { id, ...rest } = l;
      openLicenseForm({
        seed: {
          ...rest,
          licenseKey: '',
          softwareName: `${l.softwareName} (Copy)`,
          duplicateOf: l.softwareName,
        },
        providers: providerList,
        contracts: contractList,
        onDone: () => Views.licenses(el),
      });
      return;
    }

    if (b.dataset.docs) {
      openLicenseDocs({ license: lic(b.dataset.docs), onDone: () => Views.licenses(el),
      });
      return;
    }

    if (b.dataset.sam) {
      try {
        const report = await api(`/integrations/licenses/${b.dataset.sam}/sam`);
        openModal({
          title: `SAM — ${esc(report.softwareName)}`,
          body: `
            <p class="cell-sub">${esc(t('lic.samSummary').replace('{total}', report.totalSeats).replace('{assigned}', report.assignedSeats).replace('{found}', report.installedCount))}
              ${report.overInstalled ? ` · <span class="pill pill-rose">${esc(t('lic.samOver'))}</span>` : ''}</p>
            <div class="table-wrap"><table class="data">
              <thead><tr><th>${esc(t('lic.samHost'))}</th><th>${esc(t('lic.samVersion'))}</th><th>${esc(t('lic.samSeen'))}</th></tr></thead>
              <tbody>
                ${(report.installs || []).length === 0
                  ? `<tr><td colspan="3" class="table-empty">${esc(t('lic.samEmpty'))} POST /api/integrations/sync/software-installs</td></tr>`
                  : report.installs.map((x) => `<tr>
                      <td>${esc(x.hostname || x.assetTag || '—')}</td>
                      <td class="mono">${esc(x.version || '—')}</td>
                      <td class="cell-sub">${x.seenAt ? fmtDate(x.seenAt) : '—'}</td>
                    </tr>`).join('')}
              </tbody>
            </table></div>`,
          foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
        });
      } catch (err) { toast(err.message, 'error'); }
      return;
    }

    if (b.dataset.seat && canEdit) {
      try {
        await api(`/licenses/${b.dataset.seat}/seats`, { method: 'POST', body: { delta: Number(b.dataset.delta) } });
        toast(t('lic.seatsUpdated'), 'success');
        Views.licenses(el);
      } catch (err) { toast(err.message, 'error'); }
    }

    if (b.dataset.renew && canEdit) {
      const l = lic(b.dataset.renew);
      const defDate = (() => {
        const today = new Date();
        const local = new Date(Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()));
        const end = new Date(String(l.expirationDate || '').slice(0,10));
        const base = end > local && l.lifecycle !== 'cancelled' ? end : local;
        const month = base.getUTCMonth();
        base.setUTCFullYear(base.getUTCFullYear()+1);
        if(base.getUTCMonth()!==month)base.setUTCDate(0);
        return base.toISOString().slice(0, 10);
      })();
      formModal({
        title: (t('lic.f.renewTitle') || 'Renew {name}').replace('{name}', l.softwareName),
        fields: [
          { name: 'expirationDate', label: `${t('lic.renewExpLabel')} *`, type: 'date', required: true, value: defDate },
          { name: 'licenseKey', label: t('lic.renewKeyLabel'), value: '', full: true },
        ],
        submitLabel: t('lic.markRenewed'),
        async onSubmit(d) {
          if (!d.expirationDate) throw new Error(t('lic.errExpiry'));
          if(l.lifecycle!=='cancelled' && d.expirationDate<=String(l.expirationDate||'').slice(0,10))throw new Error(t('ops.renewAfter'));
          const body = { expirationDate: d.expirationDate };
          if (d.licenseKey && String(d.licenseKey).trim()) body.licenseKey = String(d.licenseKey).trim();
          await api(`/licenses/${l.id}/renew`, { method: 'POST', body });
          toast((t('lic.renewedToast') || '{name} renewed').replace('{name}', l.softwareName), 'success');
          Views.licenses(el);
        },
      });
    }

    if (b.dataset.cancelLic && canEdit) {
      const l = lic(b.dataset.cancelLic);
      const assigned = Number(l.assignedUsers) || 0;
      formModal({
        title: (t('lic.f.cancelTitle') || 'Cancel {name}').replace('{name}', l.softwareName),
        fields: [
          ...(assigned > 0 ? [
            { type: 'html', full: true, html:
              `<div class="notice notice-amber">${esc((t('lic.cancelAssignedWarn') || '{n} user(s) currently hold this license.').replace('{n}', assigned))}</div>` },
            { name: 'revokeFirst', type: 'checkbox', full: true, value: true, label: 'lic.cancelRevokeFirst' },
          ] : []),
          { name: 'note', label: t('lic.cancelReason'), full: true,
            placeholder: t('lic.cancelReasonPh') },
        ],
        submitLabel: t('lic.markCancelled'),
        async onSubmit(d) {
          // Optionally free the seats first, so cancelling doesn't leave the
          // license "held" by users who can no longer use it.
          if (assigned > 0 && d.revokeFirst) {
            const holders = await api(`/licenses/${l.id}/assignments`).catch(() => []);
            for (const a of (Array.isArray(holders) ? holders : [])) {
              if (a && a.id && !a.revokedAt) {
                await api(`/licenses/assignments/${a.id}/revoke`, { method: 'POST' }).catch(() => {});
              }
            }
          }
          await api(`/licenses/${l.id}/cancel`, { method: 'POST', body: { note: d.note || '' } });
          toast((t('lic.cancelledToast') || '{name} cancelled').replace('{name}', l.softwareName), 'success');
          Views.licenses(el);
        },
      });
    }

    if (b.dataset.assign && canAssign) {
      const l = lic(b.dataset.assign);
      licenseAssignmentModal({
        title: t('lic.f.assignTitle').replace('{name}', () => l.softwareName),
        licenseId: l.id,
        field: {
          name: 'employeeId', label: t('hr.employee') + ' *', type: 'employeeSearch',
          required: true, placeholder: t('hr.searchEmp'), full: true,
        },
        refresh: () => Views.licenses(el),
      });
    }

    if (b.dataset.holders) {
      const l = lic(b.dataset.holders);
      const [assignments, devices] = await Promise.all([
        api(`/licenses/${l.id}/assignments`),
        api(`/licenses/${l.id}/assets`),
      ]);
      const total = assignments.length + devices.length;
      const usersBlock = assignments.length === 0 ? '' : `
        <div class="cell-sub" style="margin:4px 0 8px;font-weight:600">${esc((t('lic.holdersUsers') || 'Users ({n})').replace('{n}', assignments.length))}</div>
        ${assignments.map((a) => `
          <div class="history-item" style="justify-content:space-between">
            <span><span class="avatar" style="width:26px;height:26px;font-size:10px;margin-right:8px">${esc(initials(a.employeeName))}</span>
              <strong>${esc(a.employeeName)}</strong></span>
            <span class="cell-sub">${fmtDate(a.assignedAt)} • ${esc(t('common.by'))} ${esc(a.assignedByName || '—')}</span>
            ${canRevoke ? `<button class="btn btn-outline btn-sm" data-revoke-lic="${esc(a.id)}">${esc(t('common.revoke'))}</button>` : ''}
          </div>`).join('')}`;
      const devicesBlock = devices.length === 0 ? '' : `
        <div class="cell-sub" style="margin:${assignments.length ? '16px' : '4px'} 0 8px;font-weight:600">${esc((t('lic.holdersDevices') || 'Devices ({n})').replace('{n}', devices.length))}</div>
        ${devices.map((a) => `
          <div class="history-item" style="justify-content:space-between">
            <span>
              <span class="mono" style="margin-right:8px">${esc(a.assetTag)}</span>
              <strong>${esc([a.brand, a.model].filter(Boolean).join(' ') || a.category || '—')}</strong>
              <span class="cell-sub" style="margin-left:8px">${esc(a.serialNumber || '')}</span>
            </span>
            <span class="cell-sub">${esc(a.status || '')}${a.location ? ' · ' + esc(a.location) : ''}</span>
          </div>`).join('')}`;
      openModal({
        title: (t('lic.holdersTitle') || '{name} — Assigned ({n})').replace('{name}', l.softwareName).replace('{n}', total),
        body: total === 0
          ? `<div class="cell-sub">${esc(t('lic.holdersEmpty'))}</div>`
          : `${usersBlock}${devicesBlock}`,
        foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>
          ${total ? `<button class="btn btn-primary" id="lic-export"><span class="ms">download</span> ${esc(t('licenses.exportAssigned'))}</button>` : ''}`,
        onMount(overlay) {
          const exp = $('#lic-export', overlay);
          if (exp) {
            exp.addEventListener('click', () => {
              // One sheet covering both blocks the modal shows — users and the
              // devices the licence is tied to — so the export matches what is
              // on screen instead of only half of it.
              const rows = [
                ...assignments.map((a) => [
                  t('licenses.rowUser'), l.softwareName, a.employeeName || '',
                  a.employeeEmail || '', a.department || '',
                  fmtDate(a.assignedAt), a.assignedByName || '',
                ]),
                ...devices.map((d) => [
                  t('licenses.rowDevice'), l.softwareName,
                  [d.brand, d.model].filter(Boolean).join(' ') || d.category || '',
                  d.assetTag || '',
                  [d.serialNumber, d.status, d.location].filter(Boolean).join(' · '),
                  '', '',
                ]),
              ];
              // Local components, not toISOString: the latter names the file
              // with yesterday's date before 03:00 in Istanbul.
              const today = new Date();
              const stamp = today.getFullYear()
                + '-' + String(today.getMonth() + 1).padStart(2, '0')
                + '-' + String(today.getDate()).padStart(2, '0');
              csvDownload(
                `${String(l.softwareName || 'license').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-assigned-${stamp}.csv`,
                [t('licenses.colType'), t('licenses.colSoftware'), t('licenses.colName'),
                  t('licenses.colIdentifier'), t('licenses.colDetail'),
                  t('licenses.colAssignedAt'), t('licenses.colAssignedBy')],
                rows
              );
            });
          }
          overlay.querySelectorAll('[data-revoke-lic]').forEach((rb) => rb.addEventListener('click', async () => {
            try {
              const r = await api(`/licenses/assignments/${rb.dataset.revokeLic}/revoke`, { method: 'POST' });
              toast(t('lic.revokedToast').replace('{name}', () => r.softwareName).replace('{emp}', () => r.employeeName), 'success');
              closeModal();
              Views.licenses(el);
            } catch (err) { toast(err.message, 'error'); }
          }));
        },
      });
    }
  });
};

/** Create / edit license with provider + contract or invoice purchase proof. */
function openLicenseForm({ license = null, seed = null, providers = [], contracts = [], onDone }) {
  const OTHER_PROVIDER = '__other__';
  const canCreateProvider = Auth.canIamOp('provider', 'create');
  // `src` only prefills fields; edit mode (PATCH, title, button) keys off `license`.
  // A duplicate passes `seed` so the form opens filled but saves as a new license.
  const src = license || seed;
  // Non-privileged users are served the key masked (••••-••••-••••-1234). Never
  // prefill the input with it — submitting the mask back would overwrite the
  // real key. Show it as a placeholder and only send a key the user actually typed.
  const keyMasked = !!src?.licenseKey && String(src.licenseKey).includes('•');
  let providerList = providers.filter((p) => (p.status || 'Active') === 'Active' || p.id === src?.providerId);
  const toDate = (v) => (v ? String(v).slice(0, 10) : '');
  const canCosts = Auth.canIam('license', 'view_confidential') || Auth.can('canViewLicenseCosts');

  const providerOptionsHtml = (selectedId) => `
              <option value="">${esc(t('ctr.f.selectProvider'))}</option>
              ${providerList.map((p) =>
                `<option value="${esc(p.id)}" ${selectedId === p.id ? 'selected' : ''}>${esc(p.name)}${p.category ? ' · ' + esc(p.category) : ''}</option>`
              ).join('')}
              ${canCreateProvider
                ? `<option value="${OTHER_PROVIDER}">${esc(t('lic.f.otherProvider'))}</option>`
                : ''}`;

  openModal({
    title: license
      ? (t('lic.f.editTitle') || 'Edit {name}').replace('{name}', license.softwareName)
      : (seed?.duplicateOf ? `${t('common.duplicate')} — ${seed.duplicateOf}` : t('lic.f.newTitle')),
    wide: true,
    body: `
      <form id="lic-form" class="af-form" novalidate>
        <section class="af-sec">
          <div class="af-sec-head"><strong>${esc(t('lic.f.secLicense'))}</strong><span>${esc(t('lic.f.secLicenseSub'))}</span></div>
          <div class="form-field full"><label>${esc(t('lic.f.software'))} *</label>
            <input name="softwareName" required autocomplete="off" placeholder="${esc(t('lic.f.softwarePh'))}"
              value="${esc(src?.softwareName || '')}"></div>
          <div class="form-field full"><label>${esc(t('lic.f.licenseKey'))} <span class="ob-hint">${esc(t('lic.f.optional'))}</span></label>
            <input name="licenseKey" class="mono" autocomplete="off" spellcheck="false"
              placeholder="${esc(keyMasked ? src.licenseKey : t('lic.f.keyPh'))}"
              value="${esc(keyMasked ? '' : (src?.licenseKey || ''))}">
            <div class="cell-sub" style="margin-top:4px">${esc(t('lic.f.keyHint'))}</div>
          </div>
          <div class="form-field"><label>${esc(t('lic.f.totalSeats'))} *</label>
            <input name="totalSeats" type="number" min="1" required value="${esc(src?.totalSeats ?? 1)}"></div>
          <div class="form-field"><label>${esc(t('lic.f.expiration'))} *</label>
            <input name="expirationDate" type="date" required value="${esc(toDate(src?.expirationDate))}"></div>
          <div class="form-field full"><label>${esc(t('lic.contact'))}</label>
            <div id="lic-contact"></div>
            <div class="cell-sub">${esc(t('lic.contactHint'))}</div>
          </div>
          ${Companies.isMulti() ? `
          <div class="form-field"><label>${esc(t('co.field'))}</label>
            <select name="companyId">
              <option value="">${esc(t('co.noCompany'))}</option>
              ${Companies.active().map((c) => {
                const sel = src && src.companyId ? src.companyId === c.id : c.isDefault;
                return `<option value="${esc(c.id)}" ${sel ? 'selected' : ''}>${esc(c.name)}</option>`;
              }).join('')}
            </select></div>` : ''}
        </section>

        <section class="af-sec">
          <div class="af-sec-head"><strong>${esc(t('lic.f.secPurchase'))}</strong><span>${esc(t('lic.f.secPurchaseSub'))}</span></div>
          <div class="form-field full"><label>${esc(t('lic.f.provider'))}</label>
            <select name="providerId" id="lic-provider">
              ${providerOptionsHtml(src?.providerId || '')}
            </select>
            <div class="cell-sub" style="margin-top:4px">${canCreateProvider
              ? esc(t('lic.f.providerHintCreate'))
              : esc(t('lic.f.providerHint'))}</div>
          </div>
          <div class="form-field full"><label>${esc(t('lic.f.howPurchased'))}</label>
            <select name="purchaseType" id="lic-ptype">
              <option value="" ${!src?.purchaseType ? 'selected' : ''}>${esc(t('lic.f.notSet'))}</option>
              <option value="contract" ${src?.purchaseType === 'contract' ? 'selected' : ''}>${esc(t('lic.f.underContract'))}</option>
              <option value="invoice" ${src?.purchaseType === 'invoice' ? 'selected' : ''}>${esc(t('lic.f.oneOffInvoice'))}</option>
            </select>
            <div class="cell-sub" style="margin-top:4px">${esc(t('lic.f.purchaseTypeHint'))}</div>
          </div>
          <div class="form-field full hidden" id="lic-contract-wrap"><label>${esc(t('lic.f.linkedContract'))}</label>
            <select name="contractId" id="lic-contract">
              <option value="">${esc(t('lic.f.selectContract'))}</option>
            </select>
            <div class="cell-sub" style="margin-top:4px">${esc(t('lic.f.contractHint'))}</div>
          </div>
          <div class="form-field full hidden" id="lic-invoice-wrap"><label>${esc(t('lic.f.invoiceNumber'))}</label>
            <input name="invoiceNumber" value="${esc(src?.invoiceNumber || '')}" placeholder="${esc(t('lic.f.invoicePh'))}">
            <div class="cell-sub" style="margin-top:4px">${esc(t('lic.f.invoiceHint'))}</div>
          </div>
          <div class="form-field" id="lic-purchase-date-wrap"><label>${esc(t('lic.f.purchaseDate'))}</label>
            <input name="purchaseDate" type="date" value="${esc(toDate(src?.purchaseDate))}"></div>
          ${canCosts ? `
          <div class="form-field" id="lic-amount-wrap"><label>${esc(t('lic.f.amount'))}</label>
            <input name="purchaseAmount" type="number" step="0.01" min="0" value="${esc(src?.purchaseAmount ?? '')}"></div>
          <div class="form-field" id="lic-currency-wrap"><label>${esc(t('common.currency'))}</label>
            <select name="purchaseCurrency">
              ${currencyOptionsForSelect(src?.purchaseCurrency || appCurrency()).map((o) =>
                `<option value="${esc(o.value)}" ${(src?.purchaseCurrency || appCurrency()) === o.value ? 'selected' : ''}>${esc(o.label)}</option>`
              ).join('')}
            </select></div>` : `
          <input type="hidden" name="purchaseAmount" value="">
          <input type="hidden" name="purchaseCurrency" value="">`}
        </section>
      </form>`,
    foot: `
      <button class="btn btn-outline" data-close>${esc(t('common.cancel'))}</button>
      <button class="btn btn-primary" id="lic-save">
        <span class="ms">${license ? 'save' : 'add'}</span>
        ${license ? esc(t('lic.f.saveChanges')) : esc(t('lic.f.createLicense'))}
      </button>`,
    onMount(overlay) {
      const contact = mountEmployeeSearchField($('#lic-contact', overlay), {
        name: 'responsibleEmployeeId',
        selected: license?.responsibleEmployeeId ? {
          id:license.responsibleEmployeeId,fullName:license.responsibleEmployeeName
        } : null
      });
      const providerSel = $('#lic-provider', overlay);
      const contractSel = $('#lic-contract', overlay);
      const typeSel = $('#lic-ptype', overlay);
      let prevProviderId = providerSel.value || '';

      const contractWrap = $('#lic-contract-wrap', overlay);
      const invoiceWrap = $('#lic-invoice-wrap', overlay);
      const invoiceInput = invoiceWrap && invoiceWrap.querySelector('input[name="invoiceNumber"]');

      function fillContracts() {
        const pid = providerSel.value;
        if (pid === OTHER_PROVIDER) return;
        const opts = contracts.filter((c) => !pid || c.providerId === pid);
        const cur = contractSel.value || src?.contractId || '';
        contractSel.innerHTML = `<option value="">${esc(t('lic.f.selectContract'))}</option>` + (opts.length
          ? opts.map((c) =>
            `<option value="${esc(c.id)}" ${c.id === cur ? 'selected' : ''}>${esc(c.title)}${c.contractNumber ? ' · ' + esc(c.contractNumber) : ''} (${esc(c.status || '')})</option>`
          ).join('')
          : `<option value="" disabled>${esc(t(pid ? 'lic.noContracts' : 'lic.pickProviderFirst'))}</option>`);
      }

      /** Contract XOR invoice — only the path that matches purchase type is shown. */
      function syncTypeUi({ clearOther = false } = {}) {
        const t = typeSel.value;
        const showContract = t === 'contract';
        const showInvoice = t === 'invoice';
        if (contractWrap) contractWrap.classList.toggle('hidden', !showContract);
        if (invoiceWrap) invoiceWrap.classList.toggle('hidden', !showInvoice);
        if (clearOther) {
          if (!showContract) contractSel.value = '';
          if (!showInvoice && invoiceInput) invoiceInput.value = '';
        }
      }

      function applyCreatedProvider(created) {
        if (!created || !created.id) return;
        if (!providerList.some((p) => p.id === created.id)) providerList.push(created);
        if (Array.isArray(providers) && !providers.some((p) => p.id === created.id)) providers.push(created);
        providerSel.innerHTML = providerOptionsHtml(created.id);
        prevProviderId = created.id;
        fillContracts();
      }

      fillContracts();
      syncTypeUi({ clearOther: false });
      providerSel.addEventListener('change', () => {
        if (providerSel.value === OTHER_PROVIDER) {
          const restore = prevProviderId;
          providerSel.value = restore;
          if (typeof openProviderForm !== 'function') {
            toast(t('lic.providerFormMissing'), 'error');
            return;
          }
          let saved = false;
          openProviderForm(null, (created) => {
            saved = true;
            applyCreatedProvider(created);
          }, {
            stack: true,
            onClose: () => {
              if (!saved) {
                providerSel.value = restore;
                prevProviderId = restore;
              }
            },
          });
          return;
        }
        prevProviderId = providerSel.value;
        fillContracts();
      });
      typeSel.addEventListener('change', () => syncTypeUi({ clearOther: true }));

      $('#lic-save', overlay).addEventListener('click', async () => {
        const form = $('#lic-form', overlay);
        if (!form.reportValidity()) return;
        const fd = new FormData(form);
        const providerId = fd.get('providerId');
        const purchaseType = fd.get('purchaseType') || null;
        // Enforce one path: contract link OR invoice number — never both.
        const contractId = purchaseType === 'contract' ? (fd.get('contractId') || null) : null;
        const invoiceNumber = purchaseType === 'invoice' ? (fd.get('invoiceNumber') || null) : null;
        if (purchaseType === 'contract' && !contractId) {
          toast(t('lic.pickContract'), 'error');
          return;
        }
        const typedKey = String(fd.get('licenseKey') || '').trim();
        const body = {
          softwareName: String(fd.get('softwareName') || '').trim(),
          totalSeats: Number(fd.get('totalSeats')),
          expirationDate: fd.get('expirationDate'),
          responsibleEmployeeId: contact.getId() || null,
          providerId: !providerId || providerId === OTHER_PROVIDER ? null : providerId,
          purchaseType,
          contractId,
          invoiceNumber,
          purchaseDate: fd.get('purchaseDate') || null,
          purchaseAmount: fd.get('purchaseAmount') === '' ? null : fd.get('purchaseAmount'),
          purchaseCurrency: fd.get('purchaseCurrency') || null,
        };
        // Only present on a multi-company install; otherwise the server files
        // the pool under the default company itself.
        if (license) body.editVersion = license.editVersion;
        if (fd.has('companyId')) body.companyId = fd.get('companyId') || null;
        // Masked + untouched → leave the stored key alone. Otherwise send what
        // was typed (including '' to deliberately clear it).
        if (!(keyMasked && !typedKey)) body.licenseKey = typedKey;
        const btn = $('#lic-save', overlay);
        btn.disabled = true;
        try {
          if (license) await api(`/licenses/${license.id}`, { method: 'PATCH', body });
          else await api('/licenses', { method: 'POST', body });
          toast(t(license ? 'lic.updated' : 'lic.created'), 'success');
          closeModal();
          if (onDone) onDone();
        } catch (err) {
          toast(err.message, 'error');
          btn.disabled = false;
        }
      });
    },
  });
}

async function openLicenseDocs({ license, onDone }) {
  const canRead = Auth.canIam('document', 'read') || Auth.can('canReadDocuments');
  const canDownload = Auth.canIam('document', 'download') || Auth.can('canDownloadDocuments');
  const canUpload = Auth.canIam('document', 'upload') || Auth.canIam('document', 'create') || Auth.can('canUploadDocuments');
  const canDel = Auth.canIam('document', 'delete') || Auth.can('canDeleteDocuments');
  if (!canRead && !canUpload) {
    toast(t('common.forbidden') || 'You do not have permission to view documents', 'error');
    return;
  }
  const fmtKB = (n) => (n >= 1024 * 1024
    ? `${(n / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`);

  try {
    const documents = canRead ? await api(`/licenses/${license.id}/documents`).catch(() => []) : [];
    openModal({
      title: `${license.softwareName} — ${t('mnt.documents').replace('{n}', documents.length)}`,
      wide: true,
      body: `
        <div class="cell-sub" style="margin-bottom:10px">
          ${license.providerName ? `${esc(t('lic.f.provider'))}: <strong>${esc(license.providerName)}</strong> · ` : ''}
          ${license.purchaseType === 'contract' && license.contractTitle
            ? `${esc(t('lic.contract'))}: <strong>${esc(license.contractTitle)}</strong>. `
            : ''}
          ${esc(t('lic.docsHint'))}
        </div>
        <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
          ${canUpload ? `
          <select id="lic-doc-kind" style="max-width:160px">
            <option value="invoice">${esc(t('lic.invoice'))}</option>
            <option value="contract">${esc(t('lic.contract'))}</option>
            <option value="other">${esc(t('mtk.other'))}</option>
          </select>
          <button class="btn btn-primary btn-sm" id="lic-doc-upload"><span class="ms">upload_file</span> ${esc(t('common.upload'))}</button>` : ''}
        </div>
        <input type="file" id="lic-doc-file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp" class="hidden">
        ${!canRead
          ? `<div class="table-empty">${esc(t('doc.uploadOnly'))}</div>`
          : (documents.length === 0
          ? `<div class="table-empty">${esc(t('providers.docsEmpty'))}</div>`
          : `<div class="table-wrap" style="border:1px solid var(--outline-variant);border-radius:var(--radius-lg)"><table class="data">
              <thead><tr><th>${esc(t('emp.docColName'))}</th><th>${esc(t('licenses.colType'))}</th><th>${esc(t('emp.docColSize'))}</th><th>${esc(t('emp.docColAdded'))}</th><th style="text-align:right"></th></tr></thead>
              <tbody>
                ${documents.map((d) => `
                <tr>
                  <td>${docFileLabel(d, { canDownload, viewAttr: 'data-lic-view' })}</td>
                  <td><span class="pill pill-slate">${esc(t({ invoice: 'lic.invoice', contract: 'lic.contract' }[d.kind] || 'mtk.other'))}</span></td>
                  <td class="cell-sub">${fmtKB(d.byteSize || 0)}</td>
                  <td class="cell-sub">${fmtDateTime(d.createdAt)}${d.uploadedByName ? ' · ' + esc(d.uploadedByName) : ''}</td>
                  <td class="actions">
                    ${docRowActions(d, { canDownload, canDel, viewAttr: 'data-lic-view', dlAttr: 'data-lic-dl', delAttr: 'data-lic-del' })}
                  </td>
                </tr>`).join('')}
              </tbody>
            </table></div>`)}`,
      foot: `<button class="btn btn-outline" data-close>${esc(t('common.close'))}</button>`,
      onMount(overlay) {
        overlay.querySelectorAll('[data-lic-view]').forEach((a) => a.addEventListener('click', (e) => {
          e.preventDefault();
          viewAuthed(`/api/licenses/documents/${a.dataset.licView}/download`);
        }));
        overlay.querySelectorAll('[data-lic-dl]').forEach((a) => a.addEventListener('click', (e) => {
          e.preventDefault();
          downloadAuthed(`/api/licenses/documents/${a.dataset.licDl}/download`);
        }));
        overlay.querySelectorAll('[data-lic-del]').forEach((btn) => btn.addEventListener('click', async () => {
          const d = documents.find((x) => x.id === btn.dataset.licDel);
          const reload = () => { openLicenseDocs({ license, onDone }); if (onDone) onDone(); };
          if (!await confirmAction('doc', { name: d.filename, sub: [license.softwareName, fmtDate(d.createdAt)], refresh: reload,
            run: () => api(`/licenses/documents/${d.id}`, { method: 'DELETE' }) })) return;
          toast(t('doc.deleted'), 'success');
          reload();
        }));

        const upBtn = $('#lic-doc-upload', overlay);
        const upFile = $('#lic-doc-file', overlay);
        if (upBtn && upFile) {
          upBtn.addEventListener('click', () => upFile.click());
          upFile.addEventListener('change', async () => {
            const file = upFile.files[0];
            if (!file) return;
            if (file.size > 8 * 1024 * 1024) {
              toast(t('doc.tooLarge'), 'error');
              return;
            }
            upBtn.disabled = true;
            try {
              const base64 = await new Promise((res, rej) => {
                const r = new FileReader();
                r.onload = () => res(r.result);
                r.onerror = rej;
                r.readAsDataURL(file);
              });
              const kind = $('#lic-doc-kind', overlay)?.value || 'invoice';
              await api(`/licenses/${license.id}/documents`, {
                method: 'POST',
                body: { filename: file.name, base64, kind },
              });
              toast(t('doc.uploaded'), 'success');
              closeModal();
              openLicenseDocs({ license, onDone });
              if (onDone) onDone();
            } catch (err) {
              toast(err.message, 'error');
              upBtn.disabled = false;
            }
          });
        }
      },
    });
  } catch (err) {
    toast(err.message, 'error');
  }
}
