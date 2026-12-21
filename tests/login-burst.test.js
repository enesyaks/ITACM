const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function client(verify) {
  const calls = [];
  const ctx = vm.createContext({
    setTimeout: fn => fn(), t: k => k, localStorage:{}, sessionStorage:{},
    fetch: async (path, opts) => {
      calls.push(path);
      if (path === '/api/auth/login') return { ok: true, json: async () => ({data:{token:'demo'}}) };
      assert.equal(path, '/api/auth/verify-token');
      assert.equal(opts.headers.Authorization, 'Bearer demo');
      return verify(calls.length);
    },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../public/js/api.js'), 'utf8'),ctx);
  return {calls, login: () => ctx.loginWithPassword('demo@example.com','sample'), token: () => vm.runInContext('Auth.token',ctx)};
}

test('a dropped profile connection retries the read once without replaying login',async()=>{
  const c = client(n=>{
    if (n === 2) throw new TypeError('connection reset');
    return {ok:true,json:async()=>({data:{uid:'test'}})};
  });
  assert.equal((await c.login()).uid,'test');
  assert.equal(c.token(),'demo');
  assert.deepEqual(c.calls,['/api/auth/login','/api/auth/verify-token','/api/auth/verify-token']);
});

test('a throttled profile does not leave a partially signed-in session',async()=>{
  const c = client(()=>({ok:false,status:429,headers:{get:()=> '15'},json:async()=>({})}));
  await assert.rejects(c.login(),{status:429});
  assert.equal(c.token(),null);
  assert.equal(c.calls.length,2);
});
