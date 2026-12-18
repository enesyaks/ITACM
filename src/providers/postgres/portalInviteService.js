'use strict';
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { query, withTransaction } = require('./pool');
const { isUuid } = require('./rowMapper');
const { HttpError } = require('../../utils/httpError');
const mail = require('./notificationService');
const audit = require('./auditService');

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
// Check the original employee and work address again on redemption. Never
// repurpose an existing user, LDAP identity or a re-used corporate mailbox.
const eligible = `SELECT c.request_id, c.personal_email, e.email, e.full_name, e.id,
                         o.start_date <= CURRENT_DATE AS started
  FROM hr_onboard_contacts c
  JOIN hr_requests r ON r.id=c.request_id AND r.employee_id=c.new_employee_id
  JOIN employee_onboardings o ON o.id=r.onboarding_id AND o.employee_id=c.new_employee_id
  JOIN employees e ON e.id=c.new_employee_id AND lower(e.email)=lower(r.email)
  WHERE r.type='onboard' AND r.status='acknowledged' AND o.status IN ('scheduled','completed')
    AND e.status='Active' AND e.ldap_guid IS NULL
    AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=lower(e.email))`;

async function recipient(id) {
  if (!isUuid(id)) throw HttpError.badRequest('Invalid onboarding');
  const { rows: [row] } = await query(eligible + ' AND o.id=$1', [id]);
  if (!row) throw HttpError.conflict('No eligible new portal account for this onboarding');
  if (!row.started) throw HttpError.conflict('Send the invitation on or after the start date');
  return { personalEmail: row.personal_email, workEmail: row.email };
}

async function send(id, actor, confirmedAddress) {
  const { personalEmail, workEmail } = await recipient(id);
  if (confirmedAddress !== personalEmail) throw HttpError.conflict('Confirm the HR contact first');
  const { notify, smtp } = await mail.getMailConfig();
  if (!mail.hasMailTransport(smtp)) throw HttpError.badRequest('Configure email delivery in notification settings');
  let url;
  try { url = new URL(mail.appBaseUrl(notify)); } catch { /* checked below */ }
  if (url?.protocol !== 'https:' || url.username || url.password || url.hostname === 'localhost') {
    throw HttpError.badRequest('Configure a public HTTPS application URL in notification settings');
  }
  const token = crypto.randomBytes(32).toString('hex');
  const hash = digest(token);
  url.search = '';
  url.pathname = url.pathname.replace(/\/$/, '') + '/activate.html';
  url.hash = token;
  const { rowCount } = await query(
    `UPDATE hr_onboard_contacts SET invite_hash=$2, expires_at=now()+interval '24 hours', invited_by=$3
      WHERE request_id IN (SELECT id FROM hr_requests WHERE onboarding_id=$1 AND status='acknowledged')
        AND personal_email=$4`, [id,hash,actor.uid || actor.id,personalEmail]
  );
  if (!rowCount) throw HttpError.conflict('Invitation no longer available');
  try {
    await mail.sendMail({
      to: personalEmail, subject: 'ITACM · Portal daveti / Portal invitation',
      text: `ITACM\n\nOturum adı / Sign-in email: ${workEmail}\n\nParolanızı oluşturmak için 24 saat içinde bu tek kullanımlık bağlantıyı açın.\nUse this single-use link within 24 hours to set your password.\n\n${url.href}`,
    });
  } catch {
    await query('UPDATE hr_onboard_contacts SET invite_hash=NULL, expires_at=NULL WHERE invite_hash=$1', [hash]);
    throw HttpError.badRequest('Invitation not sent. Check email delivery settings and try again.');
  }
  await audit.logEvent({action:'portal.invite',source:'employees',actorId:actor.uid || actor.id,
    entityType:'onboarding',entityId:id,summary:'Portal invitation sent'}).catch(()=>{});
  return { sent: true };
}

async function activate({ token, password }) {
  const invalid = () => HttpError.badRequest('Invalid or expired invitation');
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw invalid();
  if (typeof password !== 'string' || Buffer.byteLength(password)>72) throw HttpError.badRequest('Invalid password');
  require('./authProvider').assertPasswordPolicy(password);
  const hash = digest(token);
  const sql = eligible + ' AND c.invite_hash=$1 AND c.expires_at>clock_timestamp() AND o.start_date<=CURRENT_DATE';
  if (!(await query(sql,[hash])).rowCount) throw invalid();
  const passwordHash = await bcrypt.hash(password,12);
  return withTransaction(async t=>{
    const { rows:[row] } = await t.query(sql+' FOR UPDATE OF o,e,c',[hash]);
    if (!row) throw invalid();
    const created = await t.query(
      `INSERT INTO users (username,email,password_hash,role,must_change_password)
       VALUES ($1,lower($2),$3,'Portal',false) ON CONFLICT DO NOTHING`,[row.full_name,row.email,passwordHash]);
    if (!created.rowCount) throw invalid();
    await t.query(`UPDATE hr_onboard_contacts SET invite_hash=NULL, expires_at=NULL, new_employee_id=NULL
                   WHERE request_id=$1`,[row.request_id]);
    return { email:row.email };
  });
}

module.exports = { recipient, send, activate };
