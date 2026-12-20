const test=require('node:test');
const assert=require('node:assert/strict');
const db=require('./helpers/db');
test('Recovery only packages selected server pairs and rejects changed or broken files',db.skipReason?{skip:db.skipReason}:{},async t=>{
  await db.setup();
  t.after(()=>db.teardown());
  const base='../../src/providers/postgres/';
  const recovery=require(base+'recovery');
  const migration=require(base+'migrationService');
  const fs=require('node:fs');
  const {gzipSync}=require('node:zlib');
  const path=require('node:path');
  const dir=require(base+'backupService').backupDir();
  fs.mkdirSync(dir,{recursive:true});
  const name='itacm-2026-12-20_11-00-01-123.sql.gz';
  const sql=path.join(dir,name);
  const docs=sql.replace('.sql.gz','.documents.tar.gz');
  fs.writeFileSync(sql,gzipSync('-- PostgreSQL database dump\n'));
  assert.equal(recovery.list().length,0);
  await migration.packDocuments(docs);
  assert.equal(recovery.list().length,1);
  await assert.rejects(recovery.prepare('../'+name));
  const {digest}=await recovery.prepare(name);
  const pkg=await recovery.prepare(name,digest,null);
  assert.ok(fs.statSync(pkg.archivePath).size);
  migration.cleanupExportArtifacts(pkg);
  const targets=require(base+'backupTarget');
  const {Readable}=require('node:stream');
  const files=new Map([['team/'+name,fs.readFileSync(sql)],['team/'+path.basename(docs),fs.readFileSync(docs)]]);
  let provider='minio';
  t.mock.method(targets,'read',async()=>({revision:9,target:{provider,bucket:'team-backup',prefix:'team'}}));
  const commands=[];
  t.mock.method(targets,'clientFor',async target=>({
    destroy(){},
    async send({input}){
      commands.push([target.provider,input]);
      if(input.Key){
        const buf=files.get(input.Key);
        return {Body:Readable.from([buf]),ContentLength:buf.length};
      }
      const page=Number(input.ContinuationToken||0);
      const [Key,buf]=[...files.entries()][page];
      return {Contents:[{Key,Size:buf.length,LastModified:new Date()},{Key:'team/itacm-123.sql.gz',Size:3}],
        NextContinuationToken:page?undefined:'1'};
    }
  }));
  for(provider of ['s3','minio']){
    const points=await recovery.listRemote();
    assert.equal(points.length,1);
    assert.equal(points[0].name,name);
    assert.equal(points[0].revision,9);
    assert.equal((await recovery.prepare(name,undefined,undefined,9)).digest,digest);
    const remotePkg=await recovery.prepare(name,digest,null,9);
    assert.ok(fs.statSync(remotePkg.archivePath).size);
    migration.cleanupExportArtifacts(remotePkg);
  }
  assert.ok(commands.every(([,x])=>x.Bucket==='team-backup'&&(x.Prefix==='team/itacm-'||files.has(x.Key))));
  await assert.rejects(recovery.prepare(name,undefined,null,8),/changed/);
  await assert.rejects(recovery.prepare('../'+name,undefined,null,9),/invalid/);
  files.set('team/'+name,gzipSync('-- PostgreSQL database dump\nSELECT 2;'));
  await assert.rejects(recovery.prepare(name,digest,null,9),/changed/);
  fs.writeFileSync(sql,gzipSync('-- PostgreSQL database dump\nSELECT 1;'));
  await assert.rejects(recovery.prepare(name,digest,null),/changed/);
  fs.writeFileSync(docs,'corrupt');
  await assert.rejects(recovery.prepare(name),/invalid/);
  fs.unlinkSync(docs);
  fs.symlinkSync(sql,docs);
  assert.equal(recovery.list().length,0);
});
