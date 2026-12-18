'use strict';
(() => {
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  applyStaticI18n();
  const form = document.querySelector('#activate');
  const submit = form.querySelector('button');
  const message = document.querySelector('#message');
  if (!/^[a-f0-9]{64}$/.test(token)) {
    message.textContent = t('hr.inviteInvalid');
    return;
  }
  submit.disabled = false;
  form.onsubmit = async event => {
    event.preventDefault();
    const password = document.querySelector('#password').value;
    if (password !== document.querySelector('#confirm').value) {
      message.textContent = t('account.pwdMismatch');
      return;
    }
    submit.disabled = true;
    try {
      const response = await fetch('/api/auth/portal-invite', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({token,password}), credentials:'omit',
      });
      const result = await response.json();
      if (!result.success) {
        const reason = result.error || result.message;
        message.textContent = reason === 'Invalid or expired invitation'
          ? t('hr.inviteInvalid') : reason || t('common.error');
        submit.disabled = false;
        return;
      }
      form.reset();
      form.remove();
      message.textContent = t('login.signin') + ' · ' + result.data.email;
    } catch {
      message.textContent = t('common.error');
      submit.disabled = false;
    }
  };
})();
