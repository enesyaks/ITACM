'use strict';

/**
 * Scheduled database backups with retention + restore verification.
 *
 * Off by default (BACKUP_ENABLED=1 to turn on). The 1-minute scheduler tick calls
 * runIfDue(), which runs at most once per day at/after BACKUP_HOUR — it uses the
 * newest existing backup's date as "already ran today", so it survives restarts
 * without a separate state file and never double-dumps.
 *
 * Each .sql.gz is paired with a .documents.tar.gz of the same base name.
 * Stream checks detect broken archives. Restore drills are still required.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createGzip, createGunzip } = require('zlib');
const { pipeline } = require('stream/promises');
const config = require('../../config');

const BACKUP_RE = /^itacm-.*\.sql\.gz$/;
// itacm-<UTC time>-<the same moment in ms>.sql.gz. The app has written this form
// for as long as it has written pairs, so nothing else is ever its to delete.
const OWN_RE = /^itacm-(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)-(\d{13})\.sql\.gz$/;

function isOwn(name) {
  const m = OWN_RE.exec(name);
  return !!m && Math.abs(Number(m[5]) - Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`)) < 2000;
}

// Waits before each new upload of a backup that only exists locally: about 7 hours in all.
const RETRY_MINUTES = [5, 15, 45, 120, 240];
// A running backup shows signs of life every 30 s; after this much silence its process is gone.
const BEAT_MS = 30 * 1000;
const SILENT_MS = 3 * 60 * 1000;
// The status goes silent together with the files; judge it first, while they still show what happened.
const STATUS_SILENT_MS = SILENT_MS - 2 * BEAT_MS;

function backupDir() {
  return config.backup.dir || path.join(config.dataDir, 'backups');
}

function stamp(now = new Date()) {
  return now.toISOString().replace('T', '_').replace(/:/g, '-').slice(0, 19);
}

/* ----------------------------- pure decisions ----------------------------- */

/** Should a scheduled backup run right now? Pure so it can be unit-tested. */
function dueDecision({ enabled, hour, now, latestMs }) {
  if (!enabled) return false;
  if (now.getHours() < hour) return false;
  if (!latestMs) return true; // never backed up
  return new Date(latestMs).toDateString() !== now.toDateString();
}

/** Is it time to upload the newest backup again? `entry` is the first history line. */
function retryDue(entry, nowMs) {
  if (entry?.outcome !== 'partial' || !entry.file) return false;
  const wait = RETRY_MINUTES[entry.retries || 0];
  return wait !== undefined && nowMs >= Date.parse(entry.triedAt || entry.at) + wait * 60000;
}

/** Given backup names newest-first, which to delete to keep only `keep`. Pure. */
function toPrune(namesNewestFirst, keep) {
  const n = Math.max(1, Number(keep) || 1);
  return namesNewestFirst.slice(n);
}

/* ------------------------------ filesystem -------------------------------- */

function pairInfo(file) {
  const docs=fs.statSync(file.path.replace(/\.sql\.gz$/,'.documents.tar.gz'),{throwIfNoEntry:false});
  return {documentBytes:docs?.size||0, complete:Boolean(file.bytes>0 && docs?.isFile() && docs.size>0)};
}

function listBackups() {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => BACKUP_RE.test(f))
    .map((f) => {
      const p = path.join(dir, f);
      const st = fs.statSync(p);
      return { name: f, path: p, bytes: st.size, mtimeMs: st.mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function dumpTo(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const dump = spawn('pg_dump', ['--clean','--if-exists',config.databaseUrl], {
    stdio:['ignore','pipe','pipe'],env:process.env,
  });
  let stderr='';
  dump.stderr.on('data',c=>{if(stderr.length<400)stderr+=c;});
  const exit=new Promise((resolve,reject)=>{
    dump.once('error',reject);
    dump.once('close',code=>code===0?resolve():reject(new Error(`pg_dump exited ${code}: ${stderr.slice(0,400)}`)));
  });
  const stream=pipeline(dump.stdout,require('../../utils/dumpHeader').portableHeader,createGzip(),fs.createWriteStream(filePath,{mode:0o600,flags:'wx'}));
  const results=await Promise.allSettled([exit,stream]);
  for(const r of results)if(r.status==='rejected')throw r.reason;
}

/**
 * Restore-verification: fully decompress the archive (which fails on a truncated
 * or corrupt gzip) and confirm it carries the pg_dump header. Resolves true only
 * when the whole stream inflated cleanly AND looks like a database dump.
 */
function verifyBackup(filePath) {
  return new Promise((resolve) => {
    let head = '';
    let sawMarker = false;
    const gunzip = createGunzip();
    const rs = fs.createReadStream(filePath);
    gunzip.on('data', (c) => {
      if (head.length < 4096) head += c.toString('utf8');
      if (!sawMarker && /PostgreSQL database dump/i.test(head)) sawMarker = true;
    });
    gunzip.on('end', () => resolve(sawMarker));
    gunzip.on('error', () => resolve(false));
    rs.on('error', () => resolve(false));
    rs.pipe(gunzip);
  });
}

function audit(action, summary, meta) {
  try {
    return require('./auditService')
      .logEvent({ action, source: 'system', summary, meta: meta || null })
      .catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

const targetService=require('./backupTarget');
let running = false;
let retryAfter = 0;
async function finish(outcome,run){
  retryAfter=outcome==='failed'?Date.now()+30*60*1000:0;
  await targetService.record(outcome,run);
  await require('./backupAlerts').notify(outcome).catch(()=>console.warn('[backup] alert delivery failed'));
}
let manualAt=0;
function startManual(){
  if(running||Date.now()-manualAt<60000)return false;
  manualAt=Date.now();
  runBackup().catch(()=>console.warn('[backup] manual job failed'));
  return true;
}

/** Run one backup now: dump → verify → prune → audit. */
async function runBackup(scheduled=false) {
  if (running) return { skipped: 'in-progress' };
  running = true;
  const run={scheduled,started:Date.now()};
  const file = path.join(backupDir(), `itacm-${stamp(new Date(run.started))}-${run.started}.sql.gz`);
  run.file=path.basename(file);
  const docs = file.replace('.sql.gz','.documents.tar.gz');
  const partial = file+'.partial';
  const beat = setInterval(()=>{
    const now=new Date();
    for(const f of [partial,docs+'.partial'])fs.utimes(f,now,now,()=>{});
    targetService.keepAlive().catch(()=>{});
  },BEAT_MS);
  try {
    // A younger mark may belong to another live process.
    await targetService.failInterrupted(STATUS_SILENT_MS);
    const policy=await targetService.read();
    run.revision=policy.revision;
    run.provider=policy.locked?null:policy.target?.provider||'local';
    await targetService.record('running',run);
    await dumpTo(partial);
    const bytes = fs.statSync(partial).size;
    const verified = await verifyBackup(partial);
    if (!verified) {
      await audit('backup.failed', `Database backup could not be verified: ${path.basename(file)}`,
        { file: path.basename(file), bytes, verified: false });
      await finish('failed',run);
      return { ok: false, file, bytes, verified: false };
    }
    // Publish the SQL file last so incomplete pairs never trigger retention.
    await require('./migrationService').packDocuments(docs+'.partial');
    await new Promise((resolve,reject)=>{
      const tar=spawn('tar',['tzf',docs+'.partial'],{stdio:'ignore'});
      tar.once('error',reject);
      tar.once('close',code=>code===0?resolve():reject(new Error('Unreadable document archive')));
    });
    fs.chmodSync(docs+'.partial',0o600);
    fs.renameSync(docs+'.partial',docs);
    fs.renameSync(partial,file);
    let outcome='localOk';
    if(policy.locked||policy.target){
      try{
        if(policy.locked)throw new Error('Locked');
        await targetService.uploadPair(policy.target,[docs,file]);
        outcome='remoteOk';
      }catch(err){
        outcome='partial';
        run.reason=policy.locked?'backup.locked':targetService.remoteFailure(err).message;
        await audit('backup.remote_failed','Remote copy failed. Local backup retained',{file:path.basename(file)});
      }
    }
    run.bytes=bytes+fs.statSync(docs).size;
    await finish(outcome,run);
    const removed = toPrune(listBackups().filter(f=>isOwn(f.name)&&pairInfo(f).complete).map((b) => b.name), policy.keep);
    for (const name of removed) {
      try {
        fs.unlinkSync(path.join(backupDir(), name));
        fs.rmSync(path.join(backupDir(), name.replace('.sql.gz','.documents.tar.gz')),{force:true});
      } catch { /* ignore */ }
    }
    await audit('backup.created',
      `Database backup created and verified (${(bytes / 1048576).toFixed(1)} MB)`,
      { file: path.basename(file), bytes, verified: true, pruned: removed.length });
    running = false;
    return { ok: outcome!=='partial', outcome, file, bytes, verified: true, pruned: removed };
  } catch (err) {
    if (!fs.existsSync(file)) fs.rmSync(docs,{force:true});
    const reason=targetService.reasonOf(err);
    if(reason==='backup.why.disk')run.reason=reason;
    await finish('failed',run).catch(()=>{});
    await audit('backup.failed','Backup failed',{});
    running = false;
    throw err;
  } finally {
    clearInterval(beat);
    running=false;
    for(const tmp of [partial,docs+'.partial'])fs.rmSync(tmp,{force:true});
  }
}

/**
 * Clean up after a process that died during a backup. Another live copy of the
 * app keeps touching its own files and status, so those are left alone.
 */
const undeletable = new Set();
async function recoverInterrupted() {
  if (running) return;
  const dir = backupDir(), groups = new Map();
  const { history: [last] = [] } = await targetService.lastRun();
  let trace = false; // did that backup run on this server?
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (isOwn(name) && Number(OWN_RE.exec(name)[5]) > Date.parse(last?.at || 0)) trace = true;
    const m = /^(.+)\.(?:sql|documents\.tar)\.gz\.partial$/.exec(name);
    if (!m || !isOwn(m[1] + '.sql.gz')) continue;
    const at = fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.mtimeMs || 0;
    groups.set(m[1], Math.max(groups.get(m[1]) || 0, at));
  }
  // A dump always holds the mark of the run that made it. After a restore there is no
  // trace of that run here, so the mark is dropped without an alarm.
  if (!trace && !groups.size) await targetService.forgetRunning(STATUS_SILENT_MS);
  else if (await targetService.failInterrupted(STATUS_SILENT_MS))
    await require('./backupAlerts').notify('failed').catch(()=>console.warn('[backup] alert delivery failed'));
  for (const [name, at] of groups) {
    if (Date.now() - at < SILENT_MS) continue;
    const file = path.join(dir, name);
    const leftovers = ['.sql.gz.partial', '.documents.tar.gz.partial'];
    if (!fs.existsSync(file + '.sql.gz')) leftovers.push('.documents.tar.gz');
    try {
      for (const ext of leftovers) fs.rmSync(file + ext, { force: true });
      console.warn('[backup] removed the remains of an interrupted backup');
    } catch (err) {
      // Read-only or protected folder: say it once, and never hold up the next backup.
      if (!undeletable.has(name)) console.warn(`[backup] cannot remove ${name}.*.partial (${err.code})`);
      undeletable.add(name);
    }
  }
}

/** Upload the newest pair again when only its remote copy is missing. */
async function retryRemote(policy, now) {
  if (policy.locked || !policy.target) return null;
  const { history: [entry] = [] } = await targetService.lastRun();
  if (!retryDue(entry, now.getTime()) || !isOwn(entry.file)) return null;
  const file = path.join(backupDir(), entry.file);
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (!st || !pairInfo({ path: file, bytes: st.size }).complete) return null;
  if (running) return null; // a manual backup may have started during the queries above
  running = true;
  try {
    const patch = { retries: (entry.retries || 0) + 1, triedAt: now.toISOString() };
    try {
      await targetService.uploadPair(policy.target, [file.replace('.sql.gz', '.documents.tar.gz'), file]);
    } catch (err) {
      await targetService.settle(entry.file, 'partial', { ...patch, reason: targetService.remoteFailure(err).message });
      return { ok: false, retried: entry.file };
    }
    await targetService.settle(entry.file, 'remoteOk',
      { ...patch, reason: null, revision: policy.revision, provider: policy.target.provider }, policy.revision);
    await require('./backupAlerts').notify('remoteOk').catch(()=>console.warn('[backup] alert delivery failed'));
    await audit('backup.remote_retried', 'Remote copy completed on a later attempt', { file: entry.file });
    return { ok: true, retried: entry.file };
  } finally { running = false; }
}

/** Called every scheduler tick; runs a backup only when one is due. */
async function runIfDue(now = new Date()) {
  if(running)return null;
  await recoverInterrupted().catch(err=>console.warn('[backup] clean-up failed:',err.message));
  // Another process, or one that died a moment ago: look again on the next tick.
  if((await targetService.lastRun()).outcome==='running')return null;
  const policy=await targetService.read();
  if(!policy.enabled||running||Date.now()<retryAfter)return retryRemote(policy,now);
  const latest = listBackups().find(f=>isOwn(f.name)&&pairInfo(f).complete);
  const due = dueDecision({
    enabled: policy.enabled,
    hour: policy.hour,
    now,
    latestMs: latest ? latest.mtimeMs : 0,
  });
  if (!due) return retryRemote(policy,now);
  return runBackup(true).catch((err) => {
    console.warn('[backup] scheduled backup failed:', err.message);
    return null;
  });
}

module.exports = { isOwn,retryDue,RETRY_MINUTES,recoverInterrupted,pairInfo,startManual,isRunning:()=>running,runBackup, runIfDue, listBackups, verifyBackup, dueDecision, toPrune, backupDir };
