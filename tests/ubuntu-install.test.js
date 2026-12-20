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
  stub('ip',`echo '2: docker0 inet 172.17.0.1/16'
    echo '3: br-0123456789ab inet 172.18.0.1/16'
    echo '4: eno1 inet 10.1.0.5/24'
    echo '5: eno2 inet 10.42.0.12/24'
    echo '6: eno3 inet 203.0.113.25/24'`);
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

test('LAN access is opt-in, uses the selected server address and preserves secrets on mode changes',t=>{
  const {run,read}=fixture(t);
  const initial=run(['--port','8181'],{SSH_CONNECTION:'10.42.0.8 51515 10.42.0.12 22'});
  assert.equal(initial.status,0,initial.stderr);
  assert.match(initial.stdout,/@10\.42\.0\.12/);
  assert.doesNotMatch(initial.stdout,/LAN URL|172\.17|172\.18|203\.0/);
  const original=read('.env');
  const lan=run(['--lan','10.42.0.12']);
  assert.equal(lan.status,0,lan.stderr);
  assert.match(lan.stdout,/LAN URL: http:\/\/10\.42\.0\.12:8181/);
  assert.equal(read('.env'),original.replace('127.0.0.1','10.42.0.12'));
  assert.match(run().stdout,/LAN URL/);
  assert.equal(run(['--local']).status,0);
  assert.equal(read('.env'),original);
});

test('LAN address must be an assigned private address outside Docker networks',t=>{
  const {run,file}=fixture(t);
  for(const ip of ['0.0.0.0','192.168.1.20','172.17.0.1','172.18.0.1','203.0.113.25','*']){
    assert.notEqual(run(['--lan',ip]).status,0);
    assert.equal(fs.existsSync(file('.env')),false);
  }
  const result=run(['--lan','10.42.0.12','--port','8080']);
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/http:\/\/10\.42\.0\.12:8080/);
});
