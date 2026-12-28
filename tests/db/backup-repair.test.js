'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {gzipSync}=require('node:zlib');
const {execFileSync}=require('node:child_process');
const db=require('./helpers/db');

test('backup repairs (024)',db.skipReason?{skip:db.skipReason}:{},async t=>{
  // Stand-ins for the PostgreSQL tools, so the test needs only the database.
  const bin=fs.mkdtempSync(path.join(os.tmpdir(),'pg-tools-'));
  fs.writeFileSync(path.join(bin,'pg_dump'),'#!/bin/sh\necho "-- PostgreSQL database dump"\n',{mode:0o755});
  fs.writeFileSync(path.join(bin,'psql'),'#!/bin/sh\nif grep -q BROKEN_SQL; then case "$*" in *VERBOSITY=sqlstate*) echo "ERROR:  23505" >&2;; *) echo "DETAIL:  Key (email)=(gizli@test.local)" >&2;; esac; exit 3; fi\nexit 0\n',{mode:0o755});
  process.env.PATH=bin+path.delimiter+process.env.PATH;
  await db.setup();
  t.after(async()=>{await db.teardown();fs.rmSync(bin,{recursive:true,force:true});});
  const base='../../src/providers/postgres/';
  const {query}=require(base+'pool');
  const backup=require(base+'backupService');
  const target=require(base+'backupTarget');
  const migration=require(base+'migrationService');
  const dir=backup.backupDir();
  fs.mkdirSync(dir,{recursive:true});
  const own=(at,ext)=>{const d=new Date(at);return path.join(dir,`itacm-${d.toISOString().replace('T','_').replace(/:/g,'-').slice(0,19)}-${+d}.${ext}`);};
  const docsOf=f=>f.replace('.sql.gz','.documents.tar.gz');
  const last=async()=>(await target.view()).last;
  const age=(f,minutes)=>{const d=new Date(Date.now()-minutes*60000);fs.utimesSync(f,d,d);};
  const min=60000;
  const minio={provider:'minio',endpoint:'https://minio.test',bucket:'yedek',region:'us-east-1',prefix:''};
  const policy={enabled:true,hour:0,keep:2,revision:3,target:minio};

  await t.test('M7: retention leaves pairs somebody placed by hand, and they do not stop the daily backup',async s=>{
    s.mock.method(target,'read',async()=>({...policy,target:null}));
    const hand=['itacm-2025-yilsonu-elle.sql.gz','itacm-2025-yilsonu-elle.documents.tar.gz'].map(f=>path.join(dir,f));
    for(const f of hand)fs.writeFileSync(f,'x');
    const old=[3,2,1].map(d=>own(Date.now()-d*86400000,'sql.gz'));
    old.forEach((f,i)=>{for(const g of [f,docsOf(f)]){fs.writeFileSync(g,'x');age(g,(3-i)*1440);}});
    const r=await backup.runIfDue();
    assert.equal(r?.ok,true);
    assert.deepEqual(old.map(f=>fs.existsSync(f)),[false,false,true]);
    assert.ok(hand.every(f=>fs.existsSync(f)));
  });

  await t.test('M8: document archives are private from the first byte',async()=>{
    const f=path.join(dir,'x.documents.tar.gz.partial'),mask=process.umask(0o022),modes=[];
    const w=setInterval(()=>{const s=fs.statSync(f,{throwIfNoEntry:false});if(s)modes.push(s.mode&0o777);},1);
    await migration.packDocuments(f);
    clearInterval(w);process.umask(mask);
    assert.equal(fs.statSync(f).mode&0o777,0o600);
    assert.ok(modes.every(m=>m===0o600));
    fs.rmSync(f);
  });

  await t.test('M8: leftovers of a killed backup go away, a running one is left alone, history says failed',async()=>{
    const dead=own(Date.now()-60*min,'sql.gz.partial'),deadDocs=dead.replace('.sql.gz.partial','.documents.tar.gz');
    const live=own(Date.now()-min,'sql.gz.partial'),foreign=path.join(dir,'itacm-elle.sql.gz.partial');
    for(const f of [dead,deadDocs,live,foreign])fs.writeFileSync(f,'x');
    age(dead,60);age(deadDocs,60);age(foreign,60);
    await target.record('running',{started:Date.now()});
    await backup.recoverInterrupted();
    assert.deepEqual([dead,deadDocs,live,foreign].map(f=>fs.existsSync(f)),[false,false,true,true]);
    assert.equal((await last()).outcome,'running');
    age(live,60);
    await query("UPDATE backup_status SET updated_at=now()-interval '1 hour'");
    await backup.recoverInterrupted();
    await backup.recoverInterrupted();
    assert.equal(fs.existsSync(live),false);
    const row=await last();
    assert.equal(row.outcome,'failed');
    assert.equal(row.history.filter(h=>h.reason==='backup.why.interrupted').length,1);
    fs.rmSync(foreign);
  });

  await t.test('RV: remains that cannot be deleted do not stop the scheduled backup',async s=>{
    s.mock.method(target,'read',async()=>({...policy,target:null}));
    for(const f of fs.readdirSync(dir))fs.rmSync(path.join(dir,f));
    const stuck=own(Date.now()-60*min,'sql.gz.partial'),other=own(Date.now()-50*min,'sql.gz.partial');
    for(const f of [stuck,other]){fs.writeFileSync(f,'x');age(f,50);}
    const rm=fs.rmSync;
    s.mock.method(fs,'rmSync',(f,o)=>{if(f===stuck)throw Object.assign(new Error('EPERM'),{code:'EPERM'});return rm(f,o);});
    assert.equal((await backup.runIfDue())?.ok,true);
    assert.equal(fs.existsSync(other),false,'the others still go');
    s.mock.restoreAll();rm(stuck);
  });

  await t.test('RV: a manual backup that starts during the retry check is not doubled',async s=>{
    s.mock.method(target,'read',async()=>policy);
    let release,active=0,most=0;
    const gate=new Promise(r=>{release=r;});
    s.mock.method(target,'uploadPair',async()=>{throw Object.assign(new Error('x'),{code:'ECONNREFUSED'});});
    await backup.runBackup(true);
    s.mock.method(target,'uploadPair',async()=>{active++;most=Math.max(most,active);await gate;active--;});
    const lastRun=target.lastRun;let manual;
    s.mock.method(target,'lastRun',async()=>{const r=await lastRun();manual??=backup.runBackup();return r;});
    const retry=backup.runIfDue(new Date(Date.now()+6*min));
    setTimeout(release,400);
    await retry;
    assert.equal((await backup.runBackup()).skipped,'in-progress','the manual run still holds the lock');
    await manual;
    assert.equal(most,1);
  });

  await t.test('RV: another live process is neither called interrupted nor doubled',async s=>{
    s.mock.method(target,'read',async()=>({...policy,target:null}));
    for(const f of fs.readdirSync(dir))fs.rmSync(path.join(dir,f));
    const count=async()=>(await last()).history.filter(h=>h.reason==='backup.why.interrupted').length;
    const before=await count();
    await target.record('running',{started:Date.now()});
    assert.equal(await backup.runIfDue(),null,'the other process is on it');
    await backup.runBackup();
    assert.equal(await count(),before);
  });

  await t.test('RV: a restored database does not report the source server\'s backup as interrupted',async()=>{
    for(const f of fs.readdirSync(dir))fs.rmSync(path.join(dir,f));
    const before=(await last()).history;
    await target.record('running',{started:Date.now()});
    await query("UPDATE backup_status SET updated_at=now()-interval '1 day'");
    const notes=async()=>(await query("SELECT count(*)::int n FROM notifications WHERE type='storage'")).rows[0].n;
    const n=await notes();
    await backup.recoverInterrupted();
    const now=await last();
    assert.equal(now.outcome,before[0].outcome);
    assert.deepEqual(now.history,before);
    assert.equal(await notes(),n);
  });

  await t.test('RV: a process killed during the upload is still reported',async()=>{
    for(const e of ['sql.gz','documents.tar.gz'])fs.writeFileSync(own(Date.now(),e),'x');
    await target.record('running',{started:Date.now()});
    await query("UPDATE backup_status SET updated_at=now()-interval '10 minutes'");
    await backup.recoverInterrupted();
    assert.equal((await last()).history[0].reason,'backup.why.interrupted');
  });

  await t.test('M10: a full disk is named',async s=>{
    s.mock.method(target,'read',async()=>({...policy,target:null}));
    s.mock.method(migration,'packDocuments',async()=>{throw Object.assign(new Error('write'),{code:'ENOSPC'});});
    await assert.rejects(backup.runBackup());
    assert.equal((await last()).history[0].reason,'backup.why.disk');
  });

  await t.test('M4: only the remote copy is retried, and the same entry turns green',async s=>{
    s.mock.method(target,'read',async()=>policy);
    let down=true;
    const up=s.mock.method(target,'uploadPair',async()=>{if(down)throw Object.assign(new Error('x'),{code:'ECONNREFUSED'});});
    await backup.runBackup(true);
    const {history}=await last(),files=fs.readdirSync(dir).length;
    assert.equal(history[0].outcome,'partial');
    assert.equal(history[0].reason,'backup.why.address');
    await backup.runIfDue();
    assert.equal(up.mock.callCount(),1,'not before its time');
    await backup.runIfDue(new Date(Date.now()+6*min));
    assert.equal(up.mock.callCount(),2);
    assert.equal((await last()).history[0].retries,1);
    await backup.runIfDue(new Date(Date.now()+6*min));
    assert.equal(up.mock.callCount(),2,'the wait grows');
    down=false;
    await backup.runIfDue(new Date(Date.now()+30*min));
    assert.equal(up.mock.callCount(),3);
    assert.deepEqual(up.mock.calls[2].arguments[1],up.mock.calls[0].arguments[1]);
    const row=await last();
    assert.equal(row.outcome,'remoteOk');
    assert.equal(row.history[0].outcome,'remoteOk');
    assert.equal(row.history.length,history.length);
    const {rows:[saved]}=await query('SELECT last_upload,upload_revision FROM backup_status');
    assert.ok(saved.last_upload);
    assert.equal(saved.upload_revision,3);
    assert.equal(fs.readdirSync(dir).length,files,'no second local backup');
  });

  await t.test('M2: a backup over the limit is marked, and the API says why',async()=>{
    const recovery=require(base+'recovery');
    await target.record('remoteOk',{started:Date.now(),revision:3,provider:'minio',bytes:Math.round(2.1*1024**3)});
    const {history}=await last();
    assert.equal(history[0].large,true);
    assert.ok(!history[1].large);
    const big=own(Date.now()-1000,'sql.gz');
    fs.writeFileSync(docsOf(big),'x');fs.writeFileSync(big,'x');
    fs.truncateSync(big,Math.round(2.1*1024**3));
    assert.equal(recovery.list().find(p=>p.name===path.basename(big)).large,true);
    await assert.rejects(recovery.prepare(path.basename(big)),/recovery\.large/);
    fs.rmSync(big);fs.rmSync(docsOf(big));
  });

  await t.test('M11: an unreadable destination says so and keeps its kind',async()=>{
    await query("INSERT INTO backup_policy(enabled,hour,keep,destination) VALUES (true,2,7,'enc:v1:broken')");
    await target.record('partial',{started:Date.now(),revision:1,provider:'minio'});
    const v=await target.view();
    assert.equal(v.locked,true);
    assert.equal(v.provider,'minio');
    await assert.rejects(target.configure({...v,endpoint:'https://1.1.1.1',bucket:'yedek',region:'us-east-1',prefix:''},true),/backup\.locked/);
    await query('DELETE FROM backup_policy');
    await query(`UPDATE app_settings SET ldap_json='{"url":"ldaps://dc.test","bindDn":"cn=x","baseDn":"dc=x","bindPassword":"enc:v1:broken"}' WHERE id=1`);
    await assert.rejects(require(base+'ldapService').testConnection({},{role:'Owner'}),/could not be decrypted/);
  });

  await t.test('M1/M9: packages',async s=>{
    s.mock.method(console,'warn',()=>{});
    await query("UPDATE app_settings SET onboarded=false,setup_token='tok' WHERE id=1");
    const work=fs.mkdtempSync(path.join(os.tmpdir(),'pkg-'));
    s.after(()=>fs.rmSync(work,{recursive:true,force:true}));
    const plain='-- PostgreSQL database dump\n';
    const withFiles=plain+'COPY public.handover_documents (id, storage_path) FROM stdin;\n1\tdocuments/a.pdf\n\\.\n';
    const noise=require('node:crypto').randomBytes(4000).toString('hex');
    let n=0;
    async function pack({sql=gzipSync(plain),docs='empty',edit}){
      const p=path.join(work,'p'+(++n));
      fs.mkdirSync(p+'/db',{recursive:true});fs.mkdirSync(p+'/files');
      fs.writeFileSync(p+'/MANIFEST.json','{"format":"itacm-migrate-v1"}');
      if(sql)fs.writeFileSync(p+'/db/itacm.sql.gz',sql);
      if(docs==='empty')await migration.packDocuments(p+'/files/documents.tar.gz');
      else if(docs)fs.writeFileSync(p+'/files/documents.tar.gz',docs);
      const f=p+'.tar.gz';
      execFileSync('tar',['czf',f,'-C',work,'p'+n]);
      if(edit)edit(f);
      return f;
    }
    const refused=async(opts,code)=>assert.rejects(migration.importFromArchive(await pack(opts),'tok'),e=>{
      assert.equal(e.status,400,code+': '+e.stack);
      assert.equal(e.details?.code,code,e.message);
      return true;
    });
    await refused({sql:gzipSync(withFiles),docs:null},'package_documents');
    await refused({edit:f=>fs.truncateSync(f,60)},'package_damaged');
    await refused({edit:f=>fs.writeFileSync(f,'not an archive at all, only text of some length')},'package_damaged');
    await refused({docs:'not a tar file'},'package_damaged');
    await refused({docs:gzipSync(noise).subarray(0,900)},'package_damaged');
    await refused({sql:gzipSync(plain+noise).subarray(0,900)},'package_damaged');
    await refused({sql:null},'package_damaged');
    const warn=s.mock.method(console,'warn',()=>{});
    await refused({sql:gzipSync(plain+'BROKEN_SQL')},'package_database');
    const logged=JSON.stringify(warn.mock.calls.map(c=>c.arguments));
    assert.match(logged,/23505/);
    assert.doesNotMatch(logged,/gizli/,'row values stay out of the log');
    warn.mock.restore();
    assert.equal((await query('SELECT onboarded FROM app_settings')).rows[0].onboarded,false);
    assert.equal((await migration.importFromArchive(await pack({docs:null}),'tok')).success,true,'no documents at all is fine');
    assert.equal((await migration.importFromArchive(await pack({sql:gzipSync(withFiles)}),'tok')).success,true);
  });
});
