'use strict';
// A single listener per process. Clients receive invalidations, never message content.
const {pool}=require('./pool');
const clients=new Map();
let listener;
async function connect(){
  const db=await pool.connect();
  const emit=({payload})=>clients.get(payload)?.forEach(res=>res.write('data: refresh\n\n'));
  function lost(){
    clients.forEach(set=>set.forEach(res=>res.end()));
  }
  db.on('notification',emit);
  db.once('error',lost);
  try{await db.query('LISTEN itacm_inbox');}
  catch(e){db.release(true);throw e;}
  return ()=>{db.removeListener('notification',emit);db.removeListener('error',lost);db.release(true);};
}
async function open(req,res){
  const key=req.user.uid;
  const set=clients.get(key)||new Set();
  if(set.size>=8)return res.sendStatus(429);
  clients.set(key,set);
  set.add(res);
  let heartbeat,expire;
  res.once('close',()=>{
    clearInterval(heartbeat);clearTimeout(expire);
    set.delete(res);
    if(!set.size)clients.delete(key);
    if(!clients.size && listener){
      listener.then(stop=>stop()).catch(()=>{});
      listener=null;
    }
  });
  listener ||= connect();
  try{await listener;}catch{listener=null;return res.sendStatus(503);}
  if(res.destroyed)return;
  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
  res.write('data: ready\n\n');
  heartbeat=setInterval(()=>res.write(': keepalive\n\n'),20000);
  expire=setTimeout(()=>res.end(),300000);
}
module.exports={open};
