const test = require('node:test');
const assert = require('node:assert/strict');
const {portableHeader} = require('../src/utils/dumpHeader');
test('Postgres 16 compatibility leaves COPY payload intact across chunk boundaries',async()=>{
  const statement='SET transaction_timeout = 0;\n';
  const sql=Buffer.from("-- PostgreSQL database dump\n"+statement+"SET client_encoding = 'UTF8';\nCOPY x FROM stdin;\n"+statement);
  const parts=[];
  for await(const part of portableHeader([sql.slice(0,12),sql.slice(12,41),sql.slice(41)]))parts.push(part);
  assert.equal(Buffer.concat(parts).toString(),sql.toString().replace(statement,''));
});
