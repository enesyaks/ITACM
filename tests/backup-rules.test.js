'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {gzipSync}=require('node:zlib');
const base='../src/providers/postgres/';
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');

test('M7: only names the app itself writes count as its own backups',()=>{
  const {isOwn}=require(base+'backupService');
  const ms=Date.parse('2026-12-20T11:00:01.123Z');
  assert.equal(isOwn(`itacm-2026-12-20_11-00-01-${ms}.sql.gz`),true);
  for(const name of ['itacm-2025-yilsonu-elle.sql.gz','itacm-20260707-120000.sql.gz','itacm-2026-12-20_11-00-01.sql.gz',
    `itacm-2025-12-20_11-00-01-${ms}.sql.gz`,`itacm-2026-12-20_11-00-01-${ms}-kopya.sql.gz`,'baska.txt'])
    assert.equal(isOwn(name),false,name);
});

test('M4: a failed upload is retried later and later, and not for ever',()=>{
  const {retryDue,RETRY_MINUTES}=require(base+'backupService');
  const at=Date.parse('2026-12-20T03:00:00Z'),min=60000;
  const entry={outcome:'partial',file:'x',at:new Date(at).toISOString()};
  assert.ok(RETRY_MINUTES.every((m,i,a)=>!i||m>a[i-1]));
  assert.ok(RETRY_MINUTES.reduce((a,b)=>a+b)<24*60);
  assert.equal(retryDue(entry,at+RETRY_MINUTES[0]*min-1),false);
  assert.equal(retryDue(entry,at+RETRY_MINUTES[0]*min),true);
  const second={...entry,retries:1,triedAt:new Date(at+min).toISOString()};
  assert.equal(retryDue(second,at+min+RETRY_MINUTES[0]*min),false);
  assert.equal(retryDue(second,at+min+RETRY_MINUTES[1]*min),true);
  assert.equal(retryDue({...entry,retries:RETRY_MINUTES.length},at+1e12),false);
  assert.equal(retryDue({...entry,outcome:'remoteOk'},at+1e12),false);
  assert.equal(retryDue({outcome:'partial',at:entry.at},at+1e12),false);
  assert.equal(retryDue(undefined,at),false);
});

test('M5/M10: the cause of a failure is told apart',()=>{
  const {reasonOf}=require(base+'backupTarget');
  const e=(name,extra={})=>Object.assign(new Error('secret-host 10.0.0.5'),{name},extra);
  const http=(name,httpStatusCode)=>e(name,{$metadata:{httpStatusCode}});
  const code=c=>e('Error',{code:c});
  const cases=[
    ['backup.why.keys',http('403',403),e('InvalidAccessKeyId'),e('SignatureDoesNotMatch'),e('AccessDenied')],
    ['backup.why.bucket',http('NotFound',404),e('NoSuchBucket'),http('PermanentRedirect',301),http('400',400)],
    ['backup.why.certificate',code('UNABLE_TO_VERIFY_LEAF_SIGNATURE'),code('ERR_TLS_CERT_ALTNAME_INVALID'),code('SELF_SIGNED_CERT_IN_CHAIN'),code('CERT_HAS_EXPIRED')],
    ['backup.why.address',code('ECONNREFUSED'),code('ENOTFOUND'),e('TimeoutError'),e('AbortError'),code('EPROTO'),code('ETIMEDOUT')],
    ['backup.why.full',http('XMinioAdminBucketQuotaExceeded',400),http('XMinioStorageFull',507)],
    ['backup.why.disk',code('ENOSPC'),new Error('tar exited 2: write error: No space left on device')],
    [null,e('Error'),undefined],
  ];
  for(const [want,...errors] of cases)for(const err of errors)assert.equal(reasonOf(err),want,err&&err.name+' '+err.code);
});

test('M1: a dump tells whether stored files belong to it',async t=>{
  const {dumpHasStoredFiles}=require('../src/utils/dumpDocuments');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dump-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const dump=async(...lines)=>{
    const f=path.join(dir,'d.gz');
    fs.writeFileSync(f,gzipSync(['-- PostgreSQL database dump',...lines,''].join('\n')));
    return dumpHasStoredFiles(f);
  };
  const head='COPY public.handover_documents (id, file_name, storage_path, bytes) FROM stdin;';
  assert.equal(await dump(head,'1\ta.pdf\tdocuments/handover/a.pdf\t3','\\.'),true);
  assert.equal(await dump(head,'1\ta.pdf\t\\N\t3','\\.'),false);
  assert.equal(await dump(head,'\\.','COPY public.employees (id, note) FROM stdin;','1\tstorage_path documents/x','\\.'),false);
});

test('M2: a pair close to the limit does not fit in a package',()=>{
  const {maxPackageBytes,fitsPackage}=require('../src/utils/packageLimit');
  assert.equal(maxPackageBytes,2*1024**3);
  assert.equal(fitsPackage(700*1024**2),true);
  assert.equal(fitsPackage(maxPackageBytes-1000),false);
  assert.equal(fitsPackage(maxPackageBytes*1.05),false);
});

test('M6: a private certificate authority is documented and reaches the container',()=>{
  assert.match(read('docker-compose.yml'),/NODE_EXTRA_CA_CERTS:/);
  for(const f of ['docs/storage.tr.md','docs/operations.en.md','.env.example'])assert.match(read(f),/NODE_EXTRA_CA_CERTS/,f);
});

test('every message these paths can send has a text',()=>{
  const have=new Set([...read('public/js/i18n.js').matchAll(/'((?:backup|recovery|srv)\.[\w.]+)'\s*:\s*L\(/g)].map(m=>m[1]));
  const missing=new Set();
  for(const f of ['backupTarget','backupService','recovery'])
    for(const [,key] of read('src/providers/postgres/'+f+'.js').matchAll(/'((?:backup\.why|recovery)\.\w+|backup\.(?:locked|large|failed|blocked|invalid|reenter|changed|wait))'/g))
      if(!have.has(key))missing.add(key);
  for(const [,code] of read('src/providers/postgres/migrationService.js').matchAll(/\bcode: ?'([a-z_]+)'/g))
    if(!have.has('srv.'+code))missing.add('srv.'+code);
  for(const k of ['keys','bucket','certificate','address','full','disk','interrupted'])if(!have.has('backup.why.'+k))missing.add('backup.why.'+k);
  for(const k of ['srv.package_damaged','srv.package_documents'])if(!have.has(k))missing.add(k);
  assert.deepEqual([...missing],[]);
});
