/**
 * Background scheduler for the automatic alert digest.
 *
 * A lightweight 1-minute interval (no cron dependency) asks the notification
 * service whether the configured daily/weekly digest is due right now. All the
 * "is it due / has it already run today" logic lives in digestSchedule.js, so
 * this file only owns the timer lifecycle.
 *
 * The same timer sweeps abandoned zimmet-import staging once an hour — those
 * rows hold real PDF bytes and nothing else ever deletes them if the reviewer
 * simply closes the tab.
 */
const notificationService = require('../providers/postgres/notificationService');
const zimmetImportService = require('../providers/postgres/zimmetImportService');
const backupService = require('../providers/postgres/backupService');
const ticketService = require('../providers/postgres/ticketService');
const approvalService = require('../providers/postgres/approvalService');
const inappService = require('../providers/postgres/inappService');
const inboundMailService = require('../providers/postgres/inboundMailService');
const reportIntegration=(key,failed)=>require('../providers/postgres/integrationHealth').observe(key,failed).catch(()=>console.warn('[scheduler] health update failed'));
const ldapService = require('../providers/postgres/ldapService');

const TICK_MS = 60 * 1000;
const PURGE_EVERY_TICKS = 60; // hourly
const REMINDER_EVERY_TICKS = 60; // hourly — reminders only need daily granularity
const NOTIF_PRUNE_EVERY_TICKS = 60 * 24; // once a day — bound the notifications table
const INBOUND_MAIL_EVERY_TICKS = 2; // every ~2 min — email-to-ticket poll (no-op when off)
const LDAP_SYNC_EVERY_TICKS = 15; // every ~15 min — directory sync due-check (no-op when off)
let timer = null;
let ticks = 0;

function start() {
  if (timer) return timer;
  backupService.recoverInterrupted().catch(err => console.warn('[backup] clean-up failed:', err.message));
  timer = setInterval(() => {
    require('../providers/postgres/accountDevices').deliver().catch(()=>console.warn('[push] check failed'));
    require('../providers/postgres/centerActions').alertFailures().catch(()=>console.warn('[security] alert check failed'));
    if(ticks%60===0)require('../providers/postgres/executive').monthly().catch(()=>console.warn('[executive] report failed'));
    require('../providers/postgres/reportDelivery').drain().catch(()=>console.warn('[reports] check failed'));
    notificationService.runScheduledDigest().catch((err) => {
      console.warn('[scheduler] digest tick failed:', err.message);
    });
    notificationService.drainMail().catch(err=>console.warn('[mail] retry failed:',err.message));
    if(ticks%1440===0)require('../providers/postgres/storageHealth').scan().catch(err=>console.warn('[storage] scan',err.message));
    if(ticks%5===0)require('../providers/postgres/storageHealth').sample().catch(err=>console.warn('[storage]',err.message));
    backupService.runIfDue().catch((err) => {
      console.warn('[scheduler] backup tick failed:', err.message);
    });
    if (ticks % 60 === 0) require('../providers/postgres/lineService').notifyExpiring()
      .catch(err=>console.warn('[scheduler] mobile line reminders:',err.message));
    require('../providers/postgres/exitPlan').runDue().catch(err => console.warn('[scheduler] exits:',err.message));
    approvalService.retryWaitingTickets().catch(err => console.warn('[scheduler] approval routing:', err.message));
    ticketService.sweepSlaBreaches()
      .then((n) => { if (n) console.log(`[scheduler] flagged ${n} SLA breach(es)`); })
      .catch((err) => { console.warn('[scheduler] SLA sweep failed:', err.message); });
    require('../providers/postgres/importService').drainQueue()
      .catch(err=>console.warn('[scheduler] imports:',err.message));
    require('../providers/postgres/verificationService').sweep()
      .catch(err => console.warn('[verification]',err.message))
      .then(()=>require('../providers/postgres/verificationMail').drain())
      .catch(err => console.warn('[verification mail]',err.message));
    ticks += 1;
    if(ticks%60===1)require('../providers/postgres/lifecycle').remind().catch(()=>console.warn('[scheduler] loan reminder failed'));
    if (ticks === 1 || ticks % 5 === 0) {
      require('../providers/postgres/verificationService').remind(null)
        .catch(err => console.warn('[receipt reminder]',err.message));
      require('../providers/postgres/operationsService').run()
        .catch(err=>console.warn('[scheduler] operations:',err.message));
    }
    if (ticks % PURGE_EVERY_TICKS === 0) {
      // Refused sign-ins are useful while investigating and noise afterwards;
      // 7 days is the window authProvider keeps them for.
      require('../providers/postgres/authProvider').purgeLoginFailures()
        .then((n) => { if (n) console.log(`[scheduler] purged ${n} expired login failure(s)`); })
        .catch((err) => { console.warn('[scheduler] login failure purge failed:', err.message); });
      zimmetImportService.purgeStale().then((r) => {
        const n = r ? (r.purgedItems || 0) + (r.clearedOrphans || 0) : 0;
        if (n) console.log(`[scheduler] cleared ${n} stale zimmet-import staging row(s)`);
      }).catch((err) => {
        console.warn('[scheduler] zimmet staging purge failed:', err.message);
      });
    }
    if (ticks % REMINDER_EVERY_TICKS === 0) {
      approvalService.sweepReminders()
        .then((n) => { if (n) console.log(`[scheduler] sent ${n} approval reminder(s)`); })
        .catch((err) => { console.warn('[scheduler] approval reminder sweep failed:', err.message); });
      approvalService.sweepEscalations()
        .then((n) => { if (n) console.log(`[scheduler] escalated ${n} approval(s)`); })
        .catch((err) => { console.warn('[scheduler] approval escalation sweep failed:', err.message); });
    }
    if (ticks % INBOUND_MAIL_EVERY_TICKS === 0) {
      inboundMailService.poll()
        .then((r) => { if(r&&r.reason!=='disabled')reportIntegration('inbound',!!r.skipped);
        if (r && (r.created || r.appended)) console.log(`[scheduler] email-to-ticket: ${r.created || 0} new, ${r.appended || 0} appended`); })
        .catch((err) => { reportIntegration('inbound',true); console.warn('[scheduler] inbound mail poll failed:', err.message); });
    }
    if (ticks % LDAP_SYNC_EVERY_TICKS === 0) {
      // runIfDue is a no-op unless a schedule is configured and this hour/day
      // has not run yet, so the tick itself costs one settings read.
      require('../providers/postgres/entraService').run({scheduled:true})
        .catch(()=>console.warn('[scheduler] Entra sync failed'));
      ldapService.runIfDue()
        .then((r) => { if(r)reportIntegration('ldap',!!r.error); if (r) console.log(`[scheduler] directory sync: ${r.created} created, ${r.updated} updated, ${r.deactivated} deactivated`); })
        .catch((err) => { reportIntegration('ldap',true); console.warn('[scheduler] directory sync failed:', err.message); });
    }
    if (ticks % NOTIF_PRUNE_EVERY_TICKS === 0) {
      inappService.pruneOld()
        .then((n) => { if (n) console.log(`[scheduler] pruned ${n} old notification(s)`); })
        .catch((err) => { console.warn('[scheduler] notification prune failed:', err.message); });
      ticketService.sweepAutoCloseResolved()
        .then((n) => { if (n) console.log(`[scheduler] auto-closed ${n} resolved ticket(s)`); })
        .catch((err) => { console.warn('[scheduler] auto-close sweep failed:', err.message); });
    }
  }, TICK_MS);
  // Don't keep the event loop alive just for the scheduler (clean shutdown / tests).
  if (timer.unref) timer.unref();
  console.log('[itacm] notification scheduler started (1-minute tick)');
  return timer;
}

function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
    ticks = 0;
  }
}

module.exports = { start, stop };
