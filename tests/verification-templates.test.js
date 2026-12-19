const test=require('node:test');
const assert=require('node:assert/strict');
const {mergeTemplates,renderTemplate}=require('../src/utils/emailTemplates');
const {keys}=require('../src/utils/verificationTemplates');
test('all equipment mail defaults render with their advertised fields',()=>{
  for(const lang of 'en tr de fr es it pt nl pl ru ar ja'.split(' ')){
    const templates=mergeTemplates({},lang);
    for(const key of keys){
      const tpl=templates[key];
      const vars=Object.fromEntries(tpl.placeholders.map(k=>[k,'<demo>']));
      const msg=renderTemplate(tpl,vars);
      assert.doesNotMatch(JSON.stringify(msg),/\{\{|undefined/);
      assert.doesNotMatch(msg.bodyHtml,/<demo>/);
      assert.ok(msg.subject && msg.bodyText && msg.bodyHtml);
    }
  }
});
