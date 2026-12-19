'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'itacm-install-'));
  t.after(() => fs.rmSync(cwd, {recursive:true,force:true}));
  const file = name => path.join(cwd,name);
  fs.mkdirSync(file('scripts'));
  fs.copyFileSync(path.join(__dirname,'../scripts/install-ubuntu.sh'),file('scripts/install-ubuntu.sh'));
  for (const f of ['docker-compose.yml','Dockerfile']) fs.writeFileSync(file(f),'');
  function stub(name,body) {
    fs.writeFileSync(file(name),'#!/bin/bash\n'+body,{mode:0o700});
  }
  stub('sudo','exit 90');
  stub('apt-get','exit 91');
  stub('ss','if [[ -n "$BUSY" ]]; then echo LISTEN; fi');
  stub('docker',`
    echo "$*" >> calls
    case "$1 $2" in
      "volume ls") echo "$VOLUMES";;
      "compose up") test -z "$FAIL";;
      "compose config") test -z "$API_PORT$POSTGRES_PASSWORD$JWT_SECRET";;
    esac
  `);
  const run = (args=[], extra={}) => spawnSync('bash',['scripts/install-ubuntu.sh',...args],{
    cwd,encoding:'utf8',timeout:10000,
    env:{PATH:cwd+path.delimiter+process.env.PATH,API_PORT:'8000',JWT_SECRET:'foreign',POSTGRES_PASSWORD:'foreign',...extra}
  });
  return {file,run,read:name=>fs.readFileSync(file(name),'utf8')};
}

test('Ubuntu installer preserves secrets and local port across failed startup',t=>{
  const {file,run,read}=fixture(t);
  const first=run(['--port','8181'],{FAIL:'yes'});
  assert.notEqual(first.status,0);
  assert.match(first.stderr,/Startup incomplete/);
  const env=read('.env');
  assert.match(env,/API_PORT=127\.0\.0\.1:8181/);
  assert.equal(fs.statSync(file('.env')).mode & 0o777,0o600);
  const retry=run();
  assert.equal(retry.status,0,retry.stderr);
  assert.match(retry.stdout,/8181:127\.0\.0\.1:8181/);
  assert.equal(read('.env'),env);
  assert.doesNotMatch(retry.stdout+retry.stderr,/[a-f0-9]{48}/);
  assert.notEqual(run(['--port','8182']).status,0);
  assert.equal(read('.env'),env);
});

test('Ubuntu installer stops before provisioning on port conflicts and existing volumes',t=>{
  const {file,run}=fixture(t);
  for(const port of ['0','80','65536','08000','8000:8001'])assert.notEqual(run(['--port',port]).status,0);
  assert.match(run([],{BUSY:'yes'}).stderr,/in use/);
  for(const vol of ['itacm_db-data','itacm_app-data'])assert.match(run([],{VOLUMES:vol}).stderr,/volumes found/);
  assert.equal(fs.existsSync(file('.env')),false);
});

test('Ubuntu installer rejects a partial, duplicate or unrelated environment',t=>{
  const {file,run,read}=fixture(t);
  assert.equal(run().status,0);
  const original=read('.env');
  const calls=read('calls');
  for(const bad of ['OTHER=1',original.replace(/^JWT_SECRET=.*$/m,''),original+'API_PORT=8000\n']){
    fs.writeFileSync(file('.env'),bad);
    assert.notEqual(run().status,0);
    assert.equal(read('.env'),bad);
    assert.equal(read('calls'),calls);
  }
});
