'use strict';
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {HttpError}=require('./httpError');
const pending=[];
let running=0;
function run(task,args){
  if(pending.length>=32)throw new HttpError(503,'Export queue full');
  return new Promise((resolve,reject)=>{pending.push({task,args,resolve,reject});pump();});
}
function pump(){
  if(!pending.length||running>=2)return;
  const {task,args,resolve,reject}=pending.shift();
  let worker;
  try{worker=new Worker(__filename,{workerData:{task,args}});}
  catch(e){reject(e);pump();return;}
  running++;
  const timer=setTimeout(()=>worker.terminate(),120000);
  let answered=false;
  worker.once('error',reject);
  worker.once('message',({result,error})=>{
    answered=true;
    if(error)reject(new HttpError(error.status,error.message));
    else resolve(task==='pdf'||task==='proof'?Buffer.from(result):result);
  });
  worker.once('exit',()=>{
    clearTimeout(timer);
    if(!answered)reject(new Error('Export worker stopped'));
    running--;pump();
  });
}
async function execute({task,args}){
  if(task==='pdf')return require('./handoverPdf').renderHandoverPdfBuffer(args);
  if(task==='proof')return require('./receiptEvidence').render(...args);
  if(task==='report'||task==='slaDetail'){
    try{return await require('../providers/postgres/ticketService')[task](args);}
    finally{await require('../providers/postgres/pool').pool.end();}
  }
  throw new Error('Unknown task');
}
if(!isMainThread)execute(workerData).then(result=>parentPort.postMessage({result}),e=>{
  const status=e.status||500;
  parentPort.postMessage({error:{status,message:status<500?e.message:'Export failed'}});
});
module.exports={run};
