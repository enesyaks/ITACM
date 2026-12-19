'use strict';
const {pool,query}=require('../src/providers/postgres/pool');
async function main(){
  const {rows:[row]}=await query('SELECT onboarded,setup_token FROM app_settings WHERE id=1');
  if(row?.onboarded)return console.log('Setup already completed.');
  if(!row?.setup_token)throw new Error('Setup is not ready.');
  console.log('Setup key (private, single use):');
  console.log(row.setup_token);
}
main().catch(()=>{console.error('Cannot read setup key. Check API and database health.');process.exitCode=1;}).finally(()=>pool.end());
