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
    `<div class="en-rule"><input aria-label="Group ID" class="input" placeholder="Group Object ID" value="${esc(r.id || '')}"><select aria-label="${t('entra.role')}" class="input">${['Portal', 'Viewer', 'Helpdesk', 'HR', 'Admin'].map((v) => `<option ${v === r.role ? 'selected' : ''}>${v}</option>`).join('')}</select><button type="button" class="btn btn-outline" data-e="remove" aria-label="${t('entra.remove')}">${ico('delete')}</button></div>`;
  const stamp = (x) => (x ? new Date(x).toLocaleString(i18nLang()) : '—');
  function render(tab = 'connection') {
    root.innerHTML = `<header class="en-hero"><div class="en-gem">${ico('diamond')}</div><div><small>MICROSOFT GRAPH · OIDC</small><h3>Microsoft Entra ID</h3><div>${t('int.ldap.lastRun')} · ${stamp(cfg.last)}</div></div><strong>${t(cfg.enabled ? 'int.st.on' : 'int.st.off')}</strong></header>
    <nav>${tabs.map(([id, icon, label]) => action(id, label, icon)).join('')}</nav>
    <div class="en-msg" role="status" aria-live="polite"></div>
    <div data-page="connection">
      <div class="en-two">${field('tenant', 'Tenant ID', 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx')}${field('clientId', 'Client ID', 'Application ID')}</div>
      <div class="en-checks">${toggle('enabled', t('int.ldap.enable'))}${toggle('login', t('int.sso.enable'))}${toggle('certificate', t('entra.certificate'))}</div>
      <div class="en-secret">${field('clientSecret', 'Client Secret', cfg.hasSecret ? '••••••••' : '', 'password')}</div>
      <div class="en-two en-cert"><label>${t('entra.public')} · PEM<textarea class="input" name="cert" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label>
      <label>${t('entra.private')} · PEM<textarea class="input" name="privateKey" autocomplete="off" placeholder="-----BEGIN PRIVATE KEY-----"></textarea></label></div>
      ${cfg.hasSecret ? '<small>' + esc(t('int.ldap.savedBlank')) + '</small>' : ''}
      <div class="en-return">${field('redirectUri', t('int.sso.redirect'), location.origin + '/api/auth/sso/callback')}</div>
      <aside>${ico('verified_user')}<div><b>Microsoft Graph · Application</b><p>User.Read.All · GroupMember.Read.All (${t('entra.rules')})</p>${t('entra.consent')}</div></aside>
    </div>
    <div data-page="mapping"><h4>${t('int.ldap.groupsTitle')}</h4>
      <small>${t('entra.priority')}</small>
      <div class="en-rules">${(cfg.rules || []).map(rule).join('')}</div>${action('add', t('int.ldap.addGroup'), 'add')}
      <div class="en-checks">${toggle('portal', t('entra.portal'))}${toggle('photos', t('entra.photos'))}</div>
      <div class="en-two"><label>${t('int.ldap.schedule')}<select class="input" name="schedule">${['off', 'hourly', 'daily'].map((k) => `<option value="${k}" ${cfg.schedule === k ? 'selected' : ''}>${t('int.ldap.sched.' + k)}</option>`).join('')}</select></label>
      ${field('hour', t('int.ldap.scheduleHour') + ' · UTC', '0', 'number')}</div>
      <aside>${ico('info')}<div>${t('entra.first')} ${t('entra.notice')}</div></aside>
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
    $('.en-cert').hidden = !cert;
    $('.en-return').hidden = !$('[name=login]').checked;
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
    ${r.samples.map((p) => `<div class="en-person"><div>${esc(p.name)}<small>${esc(p.email)}</small></div>${esc(p.role || '—')}</div>`).join('')}
    ${issues.map((p, i) => `<div class="en-person"><div><b>${esc(p.name || '—')}</b><small>${esc(p.email)} · ${esc(p.reason)}</small><small>${esc(p.oid)}</small>${p.match ? esc([p.match.ldap ? 'AD' : 'ITACM', p.match.label, p.match.role].filter(Boolean).join(' · ')) : ''}</div>${!preview && p.match?.employee ? action('link:' + i, t('entra.link'), 'link') : ''}${!preview && ['duplicate', 'conflict'].includes(p.reason) ? action('ignore:' + i, t('entra.skip'), 'block') : ''}</div>`).join('')}`;
  }
  async function find() {
    people = await api('/integrations/entra/people?q=' + encodeURIComponent(search));
    $('.en-people').innerHTML =
      people
        .map(
          (p, i) =>
            `<div class="en-person">${p.picture ? '<img width="40" height="40" alt="" src="data:image/jpeg;base64,' + esc(p.picture.replace(/\s/g, '')) + '">' : ico('person')}<div><b>${esc(p.name || '—')}</b><small>${esc(p.email || '')} · ${esc(p.active === 'true' ? t('int.st.on') : t('int.st.off'))}</small><small>${esc([p.company, p.location, p.match?.label, p.match?.role].filter(Boolean).join(' · '))}</small></div>${p.match ? action('review:' + i, t('entra.link'), 'link') : p.ignored ? action('restore:' + i, t('entra.restore'), 'undo') : p.employee_id && !p.managed && !p.managed_user ? action('unlink:' + i, t('entra.unlink'), 'link_off') : ''}</div>`,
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
        await req('/test', payload());
        message('✓ Microsoft Graph · ' + t('int.ldap.testOk'));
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
        if (
          !confirm(
            button.textContent.replace(button.querySelector('.ms').textContent, '').trim() +
              ' · ' +
              p.email +
              '\n' +
              [p.match?.label, p.match?.role, p.oid].filter(Boolean).join(' · '),
          )
        ) {
          message('');
          return;
        }
        await req('/resolve', {
          action: key === 'review' ? 'link' : key,
          oid: p.oid,
          email: (p.email || '').trim().toLowerCase(),
          match: p.match,
        });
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
      if (
        key === 'sync' &&
        !confirm(t('int.ldap.syncNow') + '?  +' + last.created + ' / −' + last.disabled)
      ) {
        message('');
        return;
      }
      const r = await req('/' + key);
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
