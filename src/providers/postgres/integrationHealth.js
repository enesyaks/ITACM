'use strict';
const { query, withTransaction } = require('./pool');
const labels = { smtp: 'SMTP', inbound: 'IMAP', ldap: 'AD / LDAP', entra: 'Microsoft Entra ID' };
async function observe(service, failed, at = new Date()) {
  if (!Object.hasOwn(labels, service)) throw Error('Unknown service');
  await withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(122001)');
    const prev = (await db.query('SELECT * FROM integration_health WHERE service=$1', [service])).rows[0];
    if (prev && +prev.checked_at > +at) return;
    const count = failed ? (prev?.failures || 0) + 1 : 0;
    await db.query(
      'INSERT INTO integration_health VALUES($1,$2,$3) ON CONFLICT(service) DO UPDATE SET failures=$3,checked_at=$2',
      [service, at, count],
    );
    if (count !== 1 && count !== 3 && !(count === 0 && prev?.failures)) return;
    const {
      rows: [cfg],
    } = await db.query('SELECT language,integration_tickets,ticketing_enabled FROM app_settings WHERE id=1');
    const tr = cfg.language === 'tr';
    const title =
      labels[service] +
      ' · ' +
      (failed ? (tr ? 'İşlem başarısız' : 'Operation failed') : tr ? 'Yeniden çalışıyor' : 'Recovered');
    if (count === 3) {
      if (cfg.integration_tickets && cfg.ticketing_enabled)
        await db.query(
          "INSERT INTO operation_jobs(kind,title,action,summary) VALUES('integration',$1,'ticket',$2)",
          [
            title,
            tr
              ? 'Üç ardışık hata. Entegrasyon ayarlarını kontrol edin.'
              : 'Three consecutive failures. Review integration settings.',
          ],
        );
    } else
      await db.query(
        "INSERT INTO notifications(user_id,type,title,link) SELECT id,'integration',$1,$2 FROM users WHERE role='Owner' AND status='Active'",
        [title, '#/integrations?s=' + service],
      );
  });
}
async function status() {
  const { rows } = await query('SELECT * FROM integration_health ORDER BY service');
  const {
    rows: [cfg],
  } = await query('SELECT integration_tickets FROM app_settings WHERE id=1');
  const backup = (await query('SELECT updated_at,outcome FROM backup_status LIMIT 1')).rows[0];
  return {
    results: rows.map((r) => ({ ...r, label: labels[r.service] })),
    tickets: cfg.integration_tickets,
    backup,
  };
}
async function configure(b) {
  if (typeof b.enabled !== 'boolean')
    throw require('../../utils/httpError').HttpError.badRequest('Invalid setting');
  await query('UPDATE app_settings SET integration_tickets=$1 WHERE id=1', [b.enabled]);
  return status();
}
module.exports = { observe, status, configure };
