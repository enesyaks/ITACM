'use strict';
const PDFDocument=require('pdfkit');
const path=require('path');
const {query}=require('../providers/postgres/pool');
const {HttpError}=require('./httpError');
const {isUuid}=require('../providers/postgres/rowMapper');
const fonts=path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')),'ttf');

async function evidence(id,scope,lang){
  if(!isUuid(id))throw HttpError.notFound('Receipt not found');
  const {rows}=await query(`SELECT r.id,r.receipt_id,r.employee_name,r.ack_at,r.ack_name,coalesce(p.response_user,h.response_user) AS response_user,
    r.transaction_date,i->>'assetTag' AS tag,i->>'serialNumber' AS serial,i->>'phoneNumber' AS phone,
    i->>'model' AS model FROM receipt_units r JOIN handovers h ON h.id=r.receipt_id LEFT JOIN receipt_parts p ON p.id=r.id JOIN employees e ON e.id=r.employee_id
    CROSS JOIN LATERAL jsonb_array_elements(r.items) i
    WHERE r.receipt_id=$1 AND r.delivery_mode='digital' AND r.ack_at IS NOT NULL
    AND r.disputed_at IS NULL AND r.reclaimed_at IS NULL AND ($2::text[] IS NULL OR e.department=ANY($2))
    ORDER BY r.ack_at,r.id,tag`,[id,scope]);
  if(!rows.length)throw HttpError.notFound('No confirmed items');
  return require('./background').run('proof',[rows,lang]);
}
function render(rows,lang){
  const tr=lang==='tr',title=tr?'Dijital teslim onayı':'Digital receipt confirmation';
  const pdf=new PDFDocument({size:'A4',margin:0,autoFirstPage:false,info:{Title:title}});
  const chunks=[];
  const finished=new Promise((resolve,reject)=>{
    pdf.on('data',chunk=>chunks.push(chunk));pdf.on('error',reject);
    pdf.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  pdf.registerFont('base',path.join(fonts,'DejaVuSans.ttf'));
  pdf.registerFont('bold',path.join(fonts,'DejaVuSans-Bold.ttf'));
  const text=(value,x,y,size=10,bold=false,color='#182744',width=504)=>{
    pdf.font(bold?'bold':'base').fontSize(size).fillColor(color).text(String(value||'—'),x,y,{width,height:size*1.6,ellipsis:true});
  };
  const time=d=>new Date(d).toISOString().slice(0,19).replace('T',' ')+' UTC';
  const pages=Math.ceil(rows.length/6);
  for(let p=0;p<pages;p++){
    pdf.addPage();
    pdf.rect(0,0,596,135).fill('#142745');
    text('ITACM    /    HF-'+rows[0].receipt_id.slice(0,8).toUpperCase(),42,30,11,true,'#89e3d5');
    text(title,42,58,22,true,'white');
    text(rows[0].receipt_id,42,101,9,false,'#cbdaf5');
    text(rows[0].employee_name,42,157,15,true);
    text((tr?'Teslim kaydı':'Handover')+'   '+time(rows[0].transaction_date),42,184);
    text((tr?'YALNIZCA ONAYLANAN KALEMLER':'CONFIRMED ITEMS ONLY')+'   /   '+rows.length,42,218,10,true,'#087565');
    rows.slice(p*6,p*6+6).forEach((r,index)=>{
      const y=246+index*87;
      pdf.roundedRect(40,y,514,79,8).fill('#f1f5fa');
      text([r.phone||r.tag,r.model,r.serial].filter(Boolean).join('   ·   '),52,y+8,10,true);
      text((tr?'Onaylayan':'Confirmed by')+'   '+(r.ack_name||r.employee_name),52,y+26,9,false,'#182744',267);
      text(time(r.ack_at),326,y+26,9,true,'#087565',220);
      text((tr?'Doğrulama':'Verification')+'   '+r.id,52,y+44,8);
      text((r.response_user?'Portal':'Link')+'   '+(r.response_user||r.ack_name),52,y+59,8);
    });
    text(tr?'Uygulama kaydıdır. Nitelikli elektronik imza içermez.':'Application record. Does not contain a qualified electronic signature.',42,793,9,false,'#53617d',440);
    text((p+1)+' / '+pages,503,793,9,true,'#182744',65);
  }
  pdf.end();
  return finished;
}
module.exports={evidence,render};
