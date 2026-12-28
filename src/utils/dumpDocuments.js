'use strict';
const fs=require('node:fs');
const readline=require('node:readline');
const {createGunzip}=require('node:zlib');

/**
 * Does this pg_dump refer to files kept on disk? Every *_documents table names
 * its file in storage_path; older rows hold the bytes in the database itself.
 */
async function dumpHasStoredFiles(sqlGz){
  const source=fs.createReadStream(sqlGz),input=source.pipe(createGunzip());
  source.on('error',e=>input.destroy(e));
  // latin1: only tabs and plain names matter here, and no byte is a line break by accident.
  const lines=readline.createInterface({input:input.setEncoding('latin1'),crlfDelay:Infinity});
  let column=-1;
  try{
    for await(const line of lines){
      if(column<0){
        const copy=/^COPY \S+ \((.*)\) FROM stdin;$/.exec(line);
        if(copy)column=copy[1].split(', ').indexOf('storage_path');
      }else if(line==='\\.')column=-1;
      else{
        const value=line.split('\t')[column];
        if(value&&value!=='\\N')return true;
      }
    }
    return false;
  }finally{lines.close();source.destroy();input.destroy();}
}
module.exports={dumpHasStoredFiles};
