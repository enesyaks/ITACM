'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8');
const app = read('app.js');
const router = app.slice(0, app.indexOf('function hasAllIam')) +
  app.slice(app.indexOf('async function navigate()'), app.indexOf('function openNav()'));

for (const enabled of [true,false]) for (const role of ['HR', 'Portal']) {
  test(role + (enabled ? ' (desk on)' : ' (desk off)') + ' follows an approval notice to the requested pending item only', async () => {
    const view = { dataset:{}, querySelectorAll:()=>[] };
    const opened = [], messages = [];
    const requests = ['first','target'].map(id => ({id, type:'license_assign', summary:id, resourceRef:'private-id'}));
    const location = {hash:'#/approvals?open=target'};
    const noop = () => {};
    const ctx = vm.createContext({
      location, URLSearchParams, Auth:{profile:{role}}, Views:{}, moduleOn:()=>enabled,
      closeNav:noop, bumpNavGen:()=>1, movedAddress:noop, Workspace:{visit:noop}, markActiveNav:noop,
      renderPageTip:noop, isStaleView:()=>false, renderErrorState:(_,state)=>assert.fail(state.message),
      $:s=>s==='#view'?view:{addEventListener:noop}, t:String, esc:String, TK_STATUS:[],
      fetchInventoryPages:async()=>{assert.ok(enabled);return [];}, api:async url=>url==='/me/approvals/pending'?requests:[],
      pageHead:noop, requestAmount:noop, purchaseBalance:noop,
      openModal:m=>opened.push(m), toast:text=>messages.push(text),
    });
    const ui = read('ui.js');
    vm.runInContext(ui.slice(ui.indexOf('function approvalSummary'),ui.indexOf('function toast(')) + router + '\n' + read('views/my-tickets.js'),ctx);
    await ctx.navigate();
    assert.equal(location.hash,'#/my-tickets?approval=target');
    await ctx.navigate();
    assert.equal(opened.length,1);
    assert.equal(opened[0].title,'target');
    assert.doesNotMatch(opened[0].body,/private-id/);
    requests.pop();
    await ctx.navigate();
    assert.equal(opened.length,1);
    assert.deepEqual(messages,['mtk.apNotPending']);
    location.hash='#/approvals';
    await ctx.navigate();
    assert.equal(location.hash,enabled ? '#/my-tickets' : role === 'HR' ? '#/hr' : '#/zimmetlerim');
  });
}
