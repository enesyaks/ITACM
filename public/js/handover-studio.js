/* One A4 drawing model for the editable browser preview and PDFKit.
 * All dimensions are CSS pixels. Only the adapters deal with fonts and images. */
const HandoverStudio = (() => {
  const designs = [
    ['navy','Kurumsal','Corporate','#173858','#edf3f8'],
    ['formal','Resmî evrak','Formal document','#593d28','#f6f2e9'],
    ['inventory','Envanter fişi','Inventory slip','#005756','#eaf6f2'],
    ['sidebar','Sol şerit','Side panel','#463493','#f0eefb'],
    ['cards','Cihaz kartları','Device cards','#1557ad','#edf5ff'],
    ['mono','Ekonomik baskı','Economy print','#202020','#ffffff'],
    ['steps','Teslim adımları','Handover steps','#096749','#edf8f3'],
    ['ledger','Kayıt defteri','Ledger','#922d34','#fcf1ef'],
    ['checklist','Kontrol listesi','Checklist','#223247','#fff5d9'],
    ['parties','İmza dosyası','Signature file','#125968','#e9f5f5'],
  ].map(([key,tr,name,color,pale],index)=>({id:'a4-'+key,tr,name,color,pale,num:index+1}));
  const find = id => designs.find(d=>d.id===id);

  function draw(ctx,t,L,pen) {
    const {num:v,color:c,pale}=find(t.design);
    const {box,text,logo,qr}=pen;
    const side=v===4, cards=v===5, mono=v===6, steps=v===7, formal=v===2, check=v===9;
    const dark='#162337',muted=mono?'#333333':'#49596e',rule=mono?'#353535':'#cbd4df',white='#ffffff';
    const x=side?220:steps?82:45, w=749-x, ref=ctx.formNo+(ctx.formSuffix||'');
    const line=(left,y,width,color=rule,h=1)=>box(left,y,width,h,color);
    const label=(a,y,width,value,color=muted)=>text(a,y,width,value,10,color,'bold');
    const field=(a,y,width,key,value,inverse=false)=>{
      label(a,y,width,key,inverse?'#e3eaff':muted);
      text(a,y+16,width,value||'—',14,inverse?white:c,'bold');
    };
    const serif=formal||v===8||v===10?'serif':'bold';
    const person=[[L.assignee,ctx.employeeName]];
    if(t.showEmployeeId)person.push([L.employeeId,ctx.employeeId]);
    if(t.showDepartment)person.push([L.department,ctx.department]);
    if(t.showTitle)person.push([L.position,ctx.title]);
    const meta=[[L.refId,ref],[L.date,ctx.dateStr]];
    const brand=(a,y,width,inverse=false)=>{
      if(t.showLogo){logo(a,y,34,ctx.companyLogo,ctx.companyName,c);a+=43;width-=43;}
      text(a,y,width,ctx.companyName||'ITACM',17,inverse?white:c,'bold');
      text(a,y+23,width,ctx.subtitle,10,inverse?white:muted);
      if(ctx.companyAddress)text(a,y+37,width,ctx.companyAddress,10,inverse?white:muted);
    };
    function fields(arr,a,y,width,grid=false){
      const cols=grid?3:arr.length,cell=width/cols;
      arr.forEach(([key,val],i)=>{
        const start=a+i%cols*cell,top=y+Math.floor(i/cols)*49;
        if(grid)box(start,top,cell,49,i<3?pale:white,0,mono?dark:rule);
        field(start+10,top+8,cell-18,key,val);
      });
    }
    const step=(y,n)=>{
      if(!steps)return;
      box(42,y-3,28,28,c,14);
      text(42,y+4,28,'0'+n,12,white,'bold','center');
    };
    if(formal){
      box(20,20,754,1082,null,0,c);
      box(24,24,746,1074,null,0,c);
    }
    if(side){
      box(0,0,188,1122,c);
      brand(17,49,156,true);
      [...meta,...person].forEach(([k,val],i)=>field(20,160+i*84,152,k,val,true));
      qr(18,974,80,ref);
      text(19,1065,150,ref,12,white,'bold');
      text(x,55,w,ctx.heading,35,c,'bold');
      line(x,112,w,c,2);
    }else{
      if(v===1)box(45,29,704,78,c);
      if(v===8)line(45,26,704,c,6);
      brand(v===1?61:45,44,mono||v===10?276:378,v===1);
      if([7,8].includes(v))fields(meta,437,38,302);
      if(v===1)box(429,40,305,53,white,5);
      if(v===1)fields(meta,436,40,296);
      if([2,3,6,9].includes(v))qr(694,33,55,ref);
      if(v!==1)line(45,99,704,check?'#e4aa18':c,check?4:1);
      if(formal)line(45,103,704,c);
      if(mono||v===10)text(330,46,mono?345:418,ctx.heading,29,c,serif,'right');
      else text(45,117,704,ctx.heading,formal?31:34,c,serif,formal?'center':'left');
      if(v===3||mono){
        fields([...meta,...person],x,mono?116:166,w,true);
      }else{
        if([2,5,9,10].includes(v))fields(meta,x,v===10?106:158,w);
        const top=[2,5,9].includes(v)?211:steps?197:174;
        if(v===10){
          [0,1].forEach(i=>{
            const start=x+i*(w+12)/2,cell=(w-12)/2;
            box(start,162,cell,87,i?c:pale,8);
            field(start+15,174,cell-30,i?ctx.received:ctx.issued,i?ctx.employeeName:ctx.deliveredByName,i);
            text(start+15,216,cell-30,i?person.slice(1).map(a=>a[1]).filter(Boolean).join(' · '):L.issuedByRole,12,i?white:c);
          });
        }else{
          if(steps){
            box(55,166,1,500,rule);
            step(165,1);text(x,165,w,L.assignee,15,c,'bold');
          }
          if(formal||check){line(x,top,w);line(x,top+51,w);}
          else box(x,top,w,54,pale,cards||steps?10:0);
          if(v===8)box(x,top,4,54,c);
          fields(person,x,top+2,w);
        }
      }
    }
    const startY=side?144:mono?233:[1,8].includes(v)?245:280;
    const endY=t.showReturnSection?622:778;
    const list=ctx.items||[], rows=cards?Math.ceil(list.length/2):list.length;
    const rowH=Math.min(cards?112:62,(endY-startY-(cards?32:61))/Math.max(rows,1));
    const count=ctx.itemTotal||list.length,offset=ctx.itemOffset||0;
    const mixed=list.some(a=>a.kind==='line')&&list.some(a=>a.kind!=='line');
    const onlyLines=list.length&&list.every(a=>a.kind==='line');
    step(startY,2);
    text(x,startY,w-145,mixed?L.assets+' / '+L.lines:onlyLines?L.lines:L.assets,17,c,serif);
    text(x+w-143,startY+3,143,(list.length?offset+1:0)+'–'+(offset+list.length)+' / '+count,12,muted,'bold','right');
    const head=startY+31, left=check?64:42, swap=v===3;

    const columns=onlyLines?[L.colOperator,L.colPhone,L.colSim,L.colPlan]:[L.model,L.assetTag,t.colSerial?L.serial:'',t.colCondition?L.condition:''];
    if (mixed) {
      columns[0]+=' / '+L.colOperator;
      columns[1]+=' / '+L.colPhone;
      columns[2]=[columns[2],L.colSim].filter(Boolean).join(' / ');
      columns[3]=[columns[3],L.colPlan].filter(Boolean).join(' / ');
    }
    const sizes=[w-left-(side?108:124)-(columns[2]?(side?126:162):0)-(columns[3]?85:0),side?108:124,columns[2]?(side?126:162):0,columns[3]?85:0];
    const order=swap?[1,0,2,3]:[0,1,2,3];
    const columnsAt=(fn)=>{
      let pos=x+left;
      order.forEach(i=>{if(sizes[i]){fn(i,pos,sizes[i]);pos+=sizes[i];}});
    };
    if(!cards){
      const filled=[1,3].includes(v);
      box(x,head,w,28,filled?c:pale,0,mono?dark:null);
      label(x+7,head+7,left-9,L.no,filled?white:c);
      columnsAt((i,a,width)=>{
        label(a+5,head+7,width-10,columns[i],filled?white:c);
        if(mono)box(a,head,1,28+rowH*rows,dark);
      });
      if(mono){box(x,head,1,28+rowH*rows,dark);box(x+w,head,1,28+rowH*rows,dark);}
    }
    list.forEach((item,i)=>{
      const mobile=item.kind==='line',num=String(i+offset+1).padStart(2,'0');
      const device=mobile?item.operator||item.brand:[item.brand,item.model].filter(Boolean).join(' ');
      const tag=mobile?item.phoneNumber||item.model:item.assetTag;
      const serial=mobile?item.simSerial||item.serialNumber:t.colSerial?item.serialNumber:'';
      const state=mobile?item.plan:t.colCondition?item.conditionNote:'';
      const category=mobile?L.lines:t.colCategory?item.category:'';
      const info=[!mobile&&t.colMac&&item.macAddress,ctx.showOwnerCol&&item.ownerCompanyName].filter(Boolean).join(' · ');
      if(cards){
        const width=(w-12)/2,a=x+i%2*(width+12),top=head+Math.floor(i/2)*rowH;
        box(a,top,width,rowH-7,white,10,rule);
        box(a+9,top+10,38,38,pale,9);
        pen.device(a+16,top+17,c,mobile,item.category);
        label(a+56,top+7,width-145,num+'  '+(category||''),c);
        text(a+width-90,top+7,80,state,10,c,'bold','right');
        text(a+56,top+22,width-67,device,13,dark,'bold');
        text(a+56,top+40,width-63,[tag,serial].filter(Boolean).join('  ·  '),11,muted,'mono');
        if(info)text(a+12,top+56,width-24,info,10,muted);
      }else{
        const y=head+28+i*rowH;
        if(v===1&&i%2)box(x,y,w,rowH,pale);
        if(check)box(x+7,y+rowH/2-8,16,16,null,2,c);
        text(x+(check?29:6),y+rowH/2-(v===8?13:8),32,num,v===8?21:12,c,v===8?'serif':'bold');
        const data=[device,tag,serial,state];
        columnsAt((k,a,width)=>{
          const split=k===0&&category;
          if(swap&&k===1)box(a,y+4,width-5,rowH-8,pale,2);
          const center=y+(rowH-(info?12:0))/2;
          text(a+5,center-(split?14:8),width-10,data[k]||'—',k?12:13,k===1?c:dark,k===0?'bold':k===3?'regular':'mono');
          if(split)text(a+5,center+2,width-10,category,10,muted);
        });
        if(info)text(x+left+5,y+rowH-14,w-left-16,info,10,muted);
        line(x,y+rowH,w,rule);
      }
    });
    const sigY=t.showReturnSection?762:923;
    if(t.showTerms){
      step(endY+13,3);
      text(x,endY+14,w,L.terms,14,c,'bold');
      pen.paragraph(x,endY+36,w,sigY-endY-42,ctx.terms,dark);
    }
    [ctx.issued,ctx.received].forEach((s,i)=>{
      const width=(w-14)/2,a=x+i*(width+14);
      if(!formal&&v!==8)box(a,sigY,width,95,side||steps?pale:white,steps||cards||v===10?9:0,rule);
      if(check)box(a,sigY,5,95,'#e4aa18');
      if(v===1)line(a,sigY,width,c,3);
      const align=formal||v===8?'center':'left';
      text(a+14,sigY+10,width-28,s,11,c,'bold',align);
      text(a+14,sigY+27,width-28,i?ctx.employeeName:ctx.deliveredByName,14,dark,'bold',align);
      text(a+14,sigY+66,width-28,L.signature,10,muted,'regular',align);
      line(a+14,sigY+81,width-28,muted);
    });
    if(t.showReturnSection){
      if(cards||v===10)box(x-8,868,w+16,175,pale,10);
      else line(x,870,w,c,1.6);
      text(x,879,w,L.returnSection,14,c,'bold');
      text(x,900,w,L.returnBody,10,muted);
      [L.returnDate,L.returnCondition,L.missingItems].forEach((s,i)=>{
        label(x+i*w/3,921,w/3-10,s); line(x+i*w/3,955,w/3-10,muted);
      });
      [L.returnedBy,L.receivedBackBy].forEach((s,i)=>{
        label(x+i*w/2,967,w/2-12,s);line(x+i*w/2,1031,w/2-12,muted);
      });
    }
    line(x,1052,w,rule);
    const withQr=[1,5,7,8,10].includes(v);
    if(withQr)qr(x,1058,40,ref);
    const fx=x+(withQr?49:0);
    text(fx,1070,147,ref,11,c,'bold');
    text(fx+149,1070,w-275,t.footerNote||L.generatedBy,10,muted);
    text(x+w-74,1070,74,(ctx.pageNum||1)+' / '+(ctx.pageTotal||1),11,c,'bold','right');
  }
  return {draw,designs,find};
})();
if(typeof module!=='undefined')module.exports=HandoverStudio;
