const path = require('path');
const qr = require('qrcode');
const { draw } = require('../../public/js/handover-studio');

function studioPdf(doc, ctx, template, labels) {
  doc.save().scale(doc.page.width / 794);
  const dir = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
  doc.registerFont('serif', path.join(dir, 'DejaVuSerif.ttf'));
  doc.registerFont('mono', path.join(dir, 'DejaVuSansMono.ttf'));
  function box(x,y,w,h,fill,r=0,border) {
    doc.roundedRect(x,y,w,h,r);
    if (border && fill) doc.lineWidth(1).fillAndStroke(fill,border);
    else if (border) doc.lineWidth(1).stroke(border);
    else doc.fill(fill);
  }
  function text(x,y,w,value,size,color,font,align='left') {
    if (!value) return;
    const str = String(value).replace(/\s+/g,' ').trim();
    const type = ({bold:'b',mono:'mono',serif:'serif'})[font] || 'r';
    doc.font(type).fontSize(size);
    const unit = doc.widthOfString(str);
    const actual = Math.min(size,Math.max(8,size*w/(unit||1)));
    doc.fontSize(actual).fillColor(color).text(str,x,y+(size-actual)/2,{
      width:w,align,lineBreak:false,ellipsis:true,height:size*1.3,
    });
  }
  const pen = {
    box,text,
    paragraph(x,y,w,h,value,color) {
      doc.font('r').fillColor(color);
      let size=12;
      while (size>8 && doc.fontSize(size).heightOfString(value,{width:w,lineGap:1})>h) size-=0.25;
      doc.fontSize(size).text(value,x,y,{width:w,height:h,ellipsis:true,lineGap:1});
    },
    logo(x,y,size,logo,name,color) {
      if (/^data:image\/(png|jpe?g);base64,/.test(logo)) {
        try {
          doc.image(Buffer.from(logo.split(',')[1],'base64'),x,y,{fit:[size,size],align:'center',valign:'center'});
          return;
        } catch { /* malformed logo: use the monogram */ }
      }
      box(x,y,size,size,color,6,'#ffffff');
      text(x,y+5,size,(name||'I')[0],18,'#ffffff','bold','center');
    },
    qr(x,y,size,ref) {
      const matrix=qr.create(ref).modules;
      const unit=size/(matrix.size+4);
      box(x,y,size,size,'#ffffff');
      for(let row=0;row<matrix.size;row++)for(let col=0;col<matrix.size;col++){
        if(matrix.get(row,col)) doc.rect(x+(col+2)*unit,y+(row+2)*unit,unit+0.03,unit+0.03);
      }
      doc.fill('#000000');
    },
    device(x,y,c,mobile,category) {
      doc.lineWidth(1.7).strokeColor(c);
      if(mobile || /phone|tablet/i.test(category))doc.roundedRect(x+5,y+1,14,22,2).stroke();
      else doc.roundedRect(x+1,y+2,22,15,2).stroke().moveTo(x+4,y+21).lineTo(x+20,y+21).stroke();
    },
  };
  draw(ctx,template,labels,pen);
  doc.restore();
}
module.exports = studioPdf;
