'use strict';
function entraPanel(root, initial) {
  let cfg = initial,
    busy = false,
    dirty = false,
    last = null,
    people = [],
    search = '',
    issues = [];
  const $ = (s) => root.querySelector(s);
  const ico = (k) => '<span aria-hidden="true" class="ms ms-sm">' + k + '</span>';
  const action = (key, label, icon, primary = false) =>
    `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-outline'}" data-e="${key}">${ico(icon)}${esc(label)}</button>`;
  const field = (key, label, placeholder = '', type = 'text') =>
    `<label>${esc(label)}<input class="input" name="${key}" type="${type}" autocomplete="off" placeholder="${esc(placeholder)}" value="${esc(cfg[key] || '')}"></label>`;
  const toggle = (key, label) =>
    `<label class="en-toggle"><input type="checkbox" name="${key}" ${cfg[key] ? 'checked' : ''}>${esc(label)}</label>`;
  const tabs = [
    ['connection', 'link', t('entra.connection')],
    ['mapping', 'group', t('entra.mapping')],
    ['people', 'badge', t('entra.identities')],
    ['runs', 'history', t('common.history')],
  ];
  const rule = (r = {}) =>
    `<div class="en-rule"><input aria-label="Group ID" class="input" placeholder="Group Object ID" value="${esc(r.id || '')}"><select aria-label="${t('entra.role')}" class="input">${['Portal', 'Viewer', 'Helpdesk', 'HR', 'Admin'].map((v) => `<option value="${v}" ${v === r.role ? 'selected' : ''}>${esc(roleLabel(v))}</option>`).join('')}</select><button type="button" class="btn btn-outline" data-e="remove" aria-label="${t('entra.remove')}">${ico('delete')}</button></div>`;
  const stamp = (x) => (x ? new Date(x).toLocaleString(i18nLang()) : '—');
  function render(tab = 'connection') {
    root.innerHTML = `<header class="en-hero"><div class="en-gem">${ico('diamond')}</div><div><small>MICROSOFT GRAPH · OIDC</small><h3>Microsoft Entra ID</h3><div>${t('int.ldap.lastRun')} · ${stamp(cfg.last)}</div></div><strong>${t(cfg.enabled ? 'int.st.on' : 'int.st.off')}</strong></header>
    <nav>${tabs.map(([id, icon, label]) => action(id, label, icon)).join('')}</nav>
    <div class="en-msg" role="status" aria-live="polite"></div>
    <div data-page="connection">
      <details class="en-guide" ${cfg.hasSecret ? '' : 'open'}><summary>Microsoft Entra ID · ${t('en.setup')}</summary>
      <ol><li><a target="_blank" rel="noopener" href="https://entra.microsoft.com/">Microsoft Entra → App registrations → New registration ↗</a> · Single tenant · Web</li>
      <li>Redirect URI · ${action('copy', t('common.copy'), 'content_copy')}</li>
      <li>API permissions → Microsoft Graph → Application · User.Read.All · GroupMember.Read.All (${t('entra.rules')}) · LicenseAssignment.Read.All (Microsoft 365) → Grant admin consent</li>
      <li>Certificates &amp; secrets → ${t('int.ldap.test')} → ${action('mapping', t('entra.mapping'), 'arrow_forward')}</li></ol></details>
      <div class="en-two">${field('tenant', 'Tenant ID', 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx')}${field('clientId', 'Client ID', 'Application ID')}</div>
      <div class="en-checks">${toggle('enabled', t('int.ldap.enable'))}${toggle('login', t('int.sso.enable'))}${toggle('certificate', t('entra.certificate'))}</div>
      <div class="en-secret">${field('clientSecret', t('int.clientSecret'), cfg.hasSecret ? '••••••••' : '', 'password')}</div>
      <div class="en-two en-cert"><label>${t('entra.public')} · PEM<textarea class="input" name="cert" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label>
      <label>${t('entra.private')} · PEM<textarea class="input" name="privateKey" autocomplete="off" placeholder="-----BEGIN PRIVATE KEY-----"></textarea></label></div>
      ${cfg.hasSecret ? '<small>' + esc(t('int.ldap.savedBlank')) + '</small>' : ''}
      <div class="en-two">${toggle('licenses', 'Microsoft 365 · ' + t('lic.pageTitle'))}${field('expires', t('int.clientSecret') + ' · ' + t('lic.f.expiration'), '', 'date')}</div>
      ${cfg.expires && Date.parse(cfg.expires) - Date.now() < 30 * 86400000 ? '<aside>⚠ ' + esc(cfg.expires) + ' · ' + t('entra.review') + '</aside>' : ''}
      ${cfg.enabled && cfg.login && cfg.hasCursor ? action('copyLogin', 'Microsoft · ' + t('en.private'), 'content_copy') : ''}
      <div class="en-return">${field('redirectUri', t('int.sso.redirect'), location.origin + '/api/auth/sso/callback')}</div>
      <aside>${ico('verified_user')}<div><b>Microsoft Graph · Application</b><p>User.Read.All · GroupMember.Read.All (${t('entra.rules')})</p>${t('entra.consent')}</div></aside>
    </div>
    <div data-page="mapping"><h4>${t('int.ldap.groupsTitle')}</h4>
      <small>${t('entra.priority')}</small>
      <div class="en-rules">${(cfg.rules || []).map(rule).join('')}</div>${action('add', t('int.ldap.addGroup'), 'add')}
      <div class="en-checks">${toggle('scoped', t('en.scope'))}${toggle('portal', t('entra.portal'))}${toggle('photos', t('entra.photos'))}</div>
      <div class="en-two"><label>${t('int.ldap.schedule')}<select class="input" name="schedule">${['off', 'hourly', 'daily'].map((k) => `<option value="${k}" ${cfg.schedule === k ? 'selected' : ''}>${t('int.ldap.sched.' + k)}</option>`).join('')}</select></label>
      ${field('hour', t('int.ldap.scheduleHour') + ' · UTC', '0', 'number')}</div>
      <aside>${ico('info')}<div>${t('entra.first')} <span class="en-all">${t('entra.notice')}</span></div></aside>
    </div>
    <div data-page="people"><div class="en-search"><input class="input" type="search" placeholder="${esc(t('common.search'))}" aria-label="${esc(t('common.search'))}">${action('find', t('common.search'), 'search')}</div><div class="en-people"></div></div>
    <div data-page="runs">${cfg.runs.map((r) => `<div class="en-person"><div><b>${esc(r.mode)} · ${stamp(r.started)}</b><small>${esc(r.actor)}</small>${r.summary.issues?.length ? '<details><summary>' + t('entra.review') + '</summary>' + r.summary.issues.map((p) => '<small>' + esc(p.email) + ' · ' + esc(p.reason) + '</small>').join('') + '</details>' : ''}</div><span>${r.summary.error ? esc(String(r.summary.error)) : r.summary.read != null ? '＋ ' + r.summary.created + ' · ↻ ' + r.summary.updated + ' · ⚑ ' + r.summary.issueCount : esc(r.summary.oid || '')}</span></div>`).join('') || '—'}</div>
    <footer>${action('test', t('int.ldap.test'), 'cable')}${action('save', t('common.save'), 'save', true)}${action('preview', t('int.ldap.preview'), 'visibility')}${action('sync', t('int.ldap.syncNow'), 'sync')}</footer><div class="en-result"></div>`;
    if (!cfg.redirectUri) $('[name=redirectUri]').value = location.origin + '/api/auth/sso/callback';
    switchTab(tab);
    visibility();
  }
  function visibility() {
    const cert = $('[name=certificate]').checked;
    $('.en-secret').hidden = cert;
    $('.en-all').hidden = $('[name=scoped]').checked;
    $('[name=expires]').disabled = cert;
    $('.en-cert').hidden = !cert;
    $('.en-return').hidden = false;
    $('[name=hour]').disabled = $('[name=schedule]').value !== 'daily';
  }
  function switchTab(tab) {
    root.querySelectorAll('[data-page]').forEach((x) => (x.hidden = x.dataset.page !== tab));
    root
      .querySelectorAll('nav button')
      .forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.e === tab)));
    $('footer').hidden = ['people', 'runs'].includes(tab);
  }
  function payload() {
    const data = { revision: cfg.revision };
    root
      .querySelectorAll('[name]')
      .forEach((x) => (data[x.name] = x.type === 'checkbox' ? x.checked : x.value));
    if (data.certificate) data.clientSecret = data.privateKey;
    delete data.privateKey;
    data.rules = Array.from(root.querySelectorAll('.en-rule'), (x) => ({
      id: x.querySelector('input').value.trim(),
      role: x.querySelector('select').value,
    }));
    return data;
  }
  function message(s) {
    $('.en-msg').textContent = s;
  }
  function report(r, preview) {
    issues = r.issues;
    const stats = [
      [t('int.ldap.created'), r.created],
      [t('int.ldap.updated'), r.updated],
      [t('int.ldap.deactivated'), r.disabled],
      [t('entra.accounts'), r.accounts],
      [t('entra.roles'), r.roles],
      [t('entra.review'), r.issues.length],
    ];
    $('.en-result').innerHTML =
      `<h4>${preview ? t('int.ldap.preview') : t('int.ldap.syncDone')} · ${r.full ? t('entra.full') : 'Delta'}</h4><div class="en-stats">${stats.map(([k, v]) => `<div><b>${v}</b><small>${esc(k)}</small></div>`).join('')}</div>
    ${r.samples.map((p) => `<div class="en-person"><div>${esc(p.name)}<small>${esc(p.email)}</small></div>${esc(roleLabel(p.role) || '—')}</div>`).join('')}
    ${issues.map((p, i) => `<div class="en-person"><div><b>${esc(p.name || '—')}</b><small>${esc(p.email)} · ${esc(p.reason)}</small><small>${esc(p.oid)}</small>${p.match ? esc([p.match.ldap ? 'AD' : 'ITACM', p.match.label, roleLabel(p.match.role)].filter(Boolean).join(' · ')) : ''}</div>${!preview && p.match?.employee ? action('link:' + i, t('entra.link'), 'link') : ''}${!preview && ['duplicate', 'conflict'].includes(p.reason) ? action('ignore:' + i, t('entra.skip'), 'block') : ''}</div>`).join('')}`;
  }
  /** The record in a question changed meanwhile: read the page again. */
  async function reread() {
    try {
      cfg = await api('/integrations/entra');
      last = null;
      render('people');
      await find();
    } catch (err) {
      message(err.message);
    }
  }
  async function find() {
    people = await api('/integrations/entra/people?q=' + encodeURIComponent(search));
    $('.en-people').innerHTML =
      people
        .map(
          (p, i) =>
            `<div class="en-person">${p.picture ? '<img width="40" height="40" alt="" src="data:image/jpeg;base64,' + esc(p.picture.replace(/\s/g, '')) + '">' : ico('person')}<div><b>${esc(p.name || '—')}</b><small>${esc(p.email || '')} · ${esc(p.active === 'true' ? t('int.st.on') : t('int.st.off'))}</small><small>${esc([p.company, p.location, p.match?.label, roleLabel(p.match?.role)].filter(Boolean).join(' · '))}</small></div>${p.match ? action('review:' + i, t('entra.link'), 'link') : p.ignored ? action('restore:' + i, t('entra.restore'), 'undo') : p.employee_id && !p.managed && !p.managed_user ? action('unlink:' + i, t('entra.unlink'), 'link_off') : ''}</div>`,
        )
        .join('') || '—';
  }
  const change = () => {
    dirty = true;
    last = null;
    visibility();
    message(t('entra.saveFirst'));
  };
  root.oninput = (e) => {
    if (e.target.type !== 'search') change();
  };
  root.onchange = (e) => {
    if (e.target.type !== 'search') change();
  };
  root.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.type === 'search') $('[data-e=find]').click();
  };
  root.onclick = async (e) => {
    const button = e.target.closest('[data-e]');
    if (!button || busy) return;
    const [key, i] = button.dataset.e.split(':');
    if (key === 'copyLogin') {
      const url = location.origin + '/api/auth/sso/start?provider=entra&prompt=select_account';
      try {
        await navigator.clipboard.writeText(url);
        message(t('common.copied') + ' · ' + t('en.private'));
      } catch {
        message(url);
      }
      return;
    }
    if (key === 'copy') {
      const target = $('[name=redirectUri]');
      try {
        await navigator.clipboard.writeText(target.value);
        message(t('common.copied'));
      } catch {
        target.focus();
        target.select();
        message(t('common.copy'));
      }
      return;
    }
    if (key === 'add') {
      $('.en-rules').insertAdjacentHTML('beforeend', rule());
      change();
      return;
    }
    if (key === 'remove') {
      button.closest('.en-rule').remove();
      change();
      return;
    }
    if (key === 'runs' || key === 'connection' || key === 'mapping') {
      switchTab(key);
      return;
    }
    if (key === 'people') switchTab(key);
    if (dirty && !['test', 'save', 'people', 'find'].includes(key)) return change();
    const req = (path, body = {}, method = 'POST') => api('/integrations/entra' + path, { method, body });
    busy = true;
    message('…');
    root.setAttribute('aria-busy', 'true');
    try {
      if (key === 'find' || key === 'people') {
        search = $('.en-search input').value;
        await find();
        message('');
        return;
      }
      if (key === 'test') {
        const tested = await req('/test', payload());
        message(
          '✓ Microsoft Graph · ' +
            t('int.ldap.testOk') +
            ' · User.Read.All' +
            (tested.groups ? ' · GroupMember.Read.All' : '') +
            (payload().licenses ? ' · LicenseAssignment.Read.All' : ''),
        );
        return;
      }
      if (key === 'save') {
        cfg = await req('', payload(), 'PUT');
        dirty = false;
        last = null;
        render();
        message(t('common.saved'));
        return;
      }
      if (['link', 'review', 'ignore', 'restore', 'unlink'].includes(key)) {
        const p = ['link', 'ignore'].includes(key) ? issues[i] : people[i];
        const id = { link: 'msLink', review: 'msLink', unlink: 'msUnlink', ignore: 'msSkip', restore: 'msRestore' }[key];
        const done = await confirmAction(id, {
          name: p.name || p.email, sub: p.name && p.email,
          rows: id === 'msLink' ? [['ITACM', [p.match?.label, roleLabel(p.match?.role)].filter(Boolean).join(' · ')]] : [],
          show: id === 'msLink' && !p.match?.user ? [1] : undefined,
          vars: { restore: t('entra.restore') },
          refresh: reread,
          run: () => req('/resolve', {
            action: key === 'review' ? 'link' : key,
            oid: p.oid,
            email: (p.email || '').trim().toLowerCase(),
            match: p.match,
          }),
        });
        if (!done) {
          message('');
          return;
        }
        cfg = await api('/integrations/entra');
        last = null;
        render('people');
        await find();
        message(t('common.saved'));
        return;
      }
      if (key === 'sync' && !last) {
        message(t('entra.previewFirst'));
        return;
      }
      const r = key === 'sync'
        ? await confirmAction('msSync', {
          name: t('cf.msSync.n').replace('{n}', last.created).replace('{m}', last.disabled),
          show: last.disabled ? [1, 2] : [1], refresh: reread, run: () => req('/sync'),
        })
        : await req('/' + key);
      if (!r) {
        message('');
        return;
      }
      cfg = await api('/integrations/entra');
      render();
      report(r, key === 'preview');
      last = key === 'preview' ? r : null;
      message(key === 'preview' ? t('int.ldap.previewNote') : t('int.ldap.syncDone'));
      $('.en-result').scrollIntoView({ block: 'nearest' });
    } catch (err) {
      message(err.message);
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
    }
  };
  render();
}

function cloudReport(root, licenses) {
  root.className = 'cloud122 card card-pad';
  root.innerHTML = `<details><summary><span class="ms">${licenses ? 'cloud' : 'fact_check'}</span> ${licenses ? 'Microsoft 365' : t('en.quality')}</summary><div class="cloud-content"></div></details>`;
  const panel = root.querySelector('.cloud-content');
  async function load() {
    panel.textContent = '…';
    try {
      const data = await api('/integrations/entra/overview');
      if (!licenses) {
        const labels = {
          duplicate: 'ops.duplicate',
          inactive: 'status.inactive',
          warranty: 'po.warranty',
          department: 'hr.department',
        };
        panel.innerHTML = Object.entries(labels)
          .map(([k, label]) => {
            const list = data.issues.filter((r) => r.reason === k);
            return `<details><summary>${k === 'department' || k === 'warranty' ? t('common.missing') + ' · ' : ''}${esc(t(label))} · ${list.length}</summary><div class="cloud-list">${list.map((r) => `<button type="button" class="btn btn-outline" data-record="${esc(r.id)}" data-type="${k}">${esc(r.name)} · ${esc(r.detail || '—')}</button>`).join('')}</div></details>`;
          })
          .join('');
        panel.onclick = async (ev) => {
          const b = ev.target.closest('[data-record]');
          if (!b) return;
          try {
            if (b.dataset.type === 'department') await showEmployeeDetail({ id: b.dataset.record }, true);
            else await showAssetDetail(b.dataset.record, load);
          } catch (e) {
            toast(e.message, 'error');
          }
        };
        return;
      }
      const money = (n) =>
        new Intl.NumberFormat(i18nLang(), { style: 'currency', currency: data.currency }).format(n);
      panel.innerHTML =
        `<a href="#/integrations?s=entra">Microsoft Entra ID ↗</a> · ${data.last ? esc(new Date(data.last).toLocaleString(i18nLang())) : '—'}` +
        data.inventory
          .map((s, i) => {
            const free = Math.max(0, s.total - s.used);
            const inactive = new Set(s.people.filter((p) => p.active !== 'true' || p.status !== 'Active'));
            const departments = new Map();
            for (const person of s.people) {
              const key = person.department || '—';
              departments.set(key, (departments.get(key) || 0) + 1);
            }
            return `<article><b>${esc(s.name)}</b><p>${t('lic.colSeats')} · ${s.used} / ${s.total} · ${t('en.free')} ${free}</p>
 <progress max="${Math.max(1, s.total)}" value="${s.used}"></progress>
 <details><summary>${t('entra.identities')} · ${s.people.length} · ${t('status.inactive')} ${inactive.size}</summary>
 <div class="cloud-list">${s.people.map((p) => `<p>${inactive.has(p) ? '⚠ ' : ''}${esc(p.name)} · ${esc(p.department || '—')}${s.price != null ? ' · ' + money(s.price) : ''}</p>`).join('')}</div></details>
 <details><summary>${t('hr.department')} · ${departments.size}</summary>
 <div class="cloud-list">${Array.from(departments, ([key, n]) => `<p>${esc(key)} · ${n}${s.price != null ? ' · ' + money(n * s.price) : ''}</p>`).join('')}</div></details>
 <form data-index="${i}"><label>${t('en.monthly')}<input class="input" type="number" required min="0" max="100000000" step=".01" value="${s.price ?? ''}"></label><select class="input" aria-label="ISO 4217" ${data.inventory.some((x) => x.price != null) ? 'disabled' : ''}>${['TRY', 'EUR', 'USD', 'GBP'].map((v) => `<option ${v === data.currency ? 'selected' : ''}>${v}</option>`).join('')}</select><button class="btn btn-outline">${t('common.save')}</button></form>
 ${s.price != null ? '<strong>' + t('en.annual') + ' · ' + money(free * 12 * s.price) + '</strong>' : ''}</article>`;
          })
          .join('');
      panel.onsubmit = async (ev) => {
        ev.preventDefault();
        const f = ev.target;
        try {
          await api('/integrations/entra/price', {
            method: 'POST',
            body: {
              id: data.inventory[f.dataset.index].id,
              price: f.querySelector('input').valueAsNumber,
              currency: f.querySelector('select').value,
            },
          });
          await load();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    } catch (err) {
      panel.textContent = err.message;
    }
  }
  root.querySelector('details').ontoggle = (ev) => {
    if (ev.target.open) load();
  };
}

async function integrationResults(root) {
  const path = '/integrations/entra/health';
  try {
    const state = await api(path);
    const results = state.results;
    if (state.backup)
      results.push({
        label: t('storage.title'),
        service: 'backup',
        checked_at: state.backup.updated_at,
        failures: ['failed', 'partial'].includes(state.backup.outcome) ? 1 : 0,
      });
    root.innerHTML = `<strong>${esc(t('int.ldap.lastRun'))}</strong><div class="int-tiles">${results.map((r) => `<button type="button" class="int-tile" data-go="${esc(r.service)}"><span class="ms">${r.failures ? 'error' : 'check_circle'}</span><span class="int-tile-main"><b>${esc(r.label)}</b><small style="display:block">${esc(new Date(r.checked_at).toLocaleString(i18nLang()))}</small>${r.failures ? esc(t('int.st.error')) + ' × ' + r.failures : ''}</span></button>`).join('')}</div>
 <label><input type="checkbox" ${state.tickets ? 'checked' : ''}> ${esc(t('en.alert'))} · SMTP / IMAP / AD / Entra ID</label>`;
    const backup = root.querySelector('[data-go=backup]');
    if (backup)
      backup.onclick = (ev) => {
        ev.stopPropagation();
        location.hash = '#/storage';
      };
    const input = root.querySelector('input');
    input.onchange = async () => {
      input.disabled = true;
      try {
        await api(path, { method: 'PUT', body: { enabled: input.checked } });
        toast(t('common.saved'), 'success');
      } catch (err) {
        input.checked = !input.checked;
        toast(err.message, 'error');
      } finally {
        input.disabled = false;
      }
    };
  } catch (err) {
    root.textContent = err.message;
  }
}
