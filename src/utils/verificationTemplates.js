'use strict';
const locales = require('./verificationMail.json');
const flows = {
  handover_reminder: ['receiptReminder','receive','#a05a0b'],
  handover_confirm: ['receipt','receive','#4841bf'],
  handover_accepted: ['accepted',null,'#087865'],
  handover_disputed: ['dispute','issue','#b54530'],
  license_employee: ['licenses','myInfo','#146a99'],
  license_manager: ['licenses','teamInfo','#5544aa'],
  equipment_manager: ['check','teamCheck','#5544aa'],
  verification_start: ['check','verify','#146a99'],
  verification_reminder: ['remind','reminder','#a05a0b'],
  verification_overdue: ['late','escalate','#a13d54']
};

function verificationTemplate(key, language) {
  if (!Object.hasOwn(flows,key)) return null;
  const lang = String(language || 'en').split('-')[0];
  const w = locales[lang] || locales.en;
  const [title,text,color] = flows[key];
  const receipt = key.startsWith('handover_');
  const staff = ['handover_accepted','handover_disputed'].includes(key);
  const manager = key === 'verification_overdue';
  const fields = [[receipt?w.record:w.due,receipt?'handoverId':'dueAt'],[w.items,'itemCount']];
  const greeting = staff?'{{employeeName}}':w.hello+' {{employeeName}}';
  const message = text?w[text]:'';
  const action = staff?w.desk:w.portal;
  const bodyHtml = `<div dir="${lang==='ar'?'rtl':'ltr'}" style="background:#f1f4f9;padding:22px 10px;font:15px/1.6 Arial,sans-serif;color:#18243d">
  <div style="max-width:540px;margin:auto;border:1px solid #dce3ee;border-top:5px solid ${color};border-radius:16px;background:white;padding:24px">
    <strong style="color:${color};letter-spacing:1px">{{companyName}}</strong>
    <h1 style="font-size:24px;line-height:1.3;margin:18px 0">${w[title]}</h1>
    <strong>${greeting}</strong>
    ${message?'<p style="margin:6px 0 16px">'+message+'</p>':''}
    <div style="background:#f3f6fb;border-radius:12px;padding:14px 18px;margin:16px 0">
      ${fields.map(([name,k])=>`<div style="color:#52627b">${name} &nbsp; <strong style="color:#17233b">{{${k}}}</strong></div>`).join('')}
      ${manager?'<div style="white-space:pre-line">{{itemList}}</div>':''}
    </div>
    ${manager?'':`<a href="{{appUrl}}" style="display:inline-block;background:${color};padding:11px 20px;color:white;text-decoration:none;border-radius:9px;font-weight:bold">${action}</a>`}
  </div>
</div>`;
  const bodyText = [w[title],greeting,message,...fields.map(([n,k])=>n+' · {{'+k+'}}'),manager?'{{itemList}}':action+' · {{appUrl}}'].filter(Boolean).join('\n');
  return { label:w[title],subject:'[{{companyName}}] '+w[title]+(receipt?' · {{handoverId}}':' · {{dueAt}}'),bodyHtml,bodyText,
    placeholders:['companyName','employeeName',...fields.map(f=>f[1]),manager?'itemList':'appUrl'] };
}
module.exports = {verificationTemplate,keys:Object.keys(flows)};
