'use strict';
// pg_dump 17+ emits a session setting that PostgreSQL 16 does not recognize.
// Stop inspecting at the end of the prologue; COPY data must stay byte-identical.
async function* portableHeader(source){
  let pending=Buffer.alloc(0);
  for await(const chunk of source){
    if(pending===null){yield chunk;continue;}
    pending=Buffer.concat([pending,chunk]);
    const end=pending.indexOf('SET client_encoding');
    if(end<0 && pending.length<8192)continue;
    if(end>=0 && end<8192){
      const header=pending.subarray(0,end).toString('latin1');
      yield Buffer.from(header.replace(/^SET transaction_timeout = 0;\r?\n/m,''),'latin1');
      yield pending.subarray(end);
    }else yield pending;
    pending=null;
  }
  if(pending?.length)yield pending;
}
module.exports={portableHeader};
