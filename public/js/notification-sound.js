'use strict';
const NotificationSound = (() => {
  let key,ctx,choice,latest,ready=false;
  const Audio=window.AudioContext || window.webkitAudioContext;
  function read(k){try{return localStorage.getItem(k);}catch{return null;}}
  function save(k,v){try{localStorage.setItem(k,v);}catch{/* session only */}}
  function reset(){
    key=null;choice=null;ready=false;latest=null;
    document.getElementById('sound-request')?.remove();
    if(ctx)ctx.close().catch(()=>{});
    ctx=null;
  }
  function paint(){
    document.querySelectorAll('[data-sound-toggle]').forEach(b=>{
      const on=choice==='on';
      b.setAttribute('aria-pressed',String(on));
      b.innerHTML=`<span class="ms">${on?'volume_up':'volume_off'}</span>${esc(t(on?'sound.off':'sound.on'))}`;
    });
  }
  function start(profile){
    const uid=profile.uid||profile.id||profile.email;
    if(!Audio||!uid)return;
    const next='itacm:sound:'+uid;
    if(key===next)return;
    reset();key=next;choice=read(key);
    if(!choice){
      const el=document.createElement('aside');
      el.id='sound-request';
      el.innerHTML=`<span class="ms">notifications_active</span><strong>${esc(t('sound.ask'))}</strong>
        <button class="btn btn-outline" data-sound-no>${esc(t('common.no'))}</button>
        <button class="btn btn-primary" data-sound-toggle></button>`;
      document.getElementById('view').before(el);
    }
    paint();
  }
  async function unlock(){
    if(!ctx||ctx.state==='closed')ctx=new Audio();
    if(ctx.state!=='running')await ctx.resume();
    return ctx?.state==='running';
  }
  function chime(){
    if(ctx?.state!=='running')return;
    for(const [pitch,delay] of [[660,0],[880,0.105]]){
      const tone=ctx.createOscillator(),volume=ctx.createGain(),at=ctx.currentTime+delay;
      tone.frequency.value=pitch;
      volume.gain.setValueAtTime(0,at);
      volume.gain.linearRampToValueAtTime(0.075,at+0.014);
      volume.gain.exponentialRampToValueAtTime(0.0001,at+0.33);
      tone.connect(volume).connect(ctx.destination);
      tone.start(at);tone.stop(at+0.34);
    }
  }
  document.addEventListener('click',async e=>{
    if(!key || !Auth.profile)return;
    const b=e.target.closest('[data-sound-toggle],[data-sound-no]');
    if(!b){
      if(choice==='on'&&ctx?.state!=='running')unlock().catch(()=>{});
      return;
    }
    const owner=key;
    if(choice==='on'||b.hasAttribute('data-sound-no')){
      choice='off';
      if(ctx)ctx.close().catch(()=>{});
      ctx=null;
    }else{
      try{
        if(!await unlock()||key!==owner)return;
        choice='on';chime();
      }catch{toast(t('sound.error'),'error');return;}
    }
    save(key,choice);
    document.getElementById('sound-request')?.remove();
    paint();
  });
  window.addEventListener('storage',e=>{
    if(key&&e.key===key){choice=e.newValue;paint();document.getElementById('sound-request')?.remove();}
  });
  function observe(item){
    if(!key)return;
    const fresh=ready && item && !item.readAt && item.id!==latest?.id &&
      (!latest || Date.parse(item.createdAt)>=Date.parse(latest.createdAt));
    ready=true;
    if(item)latest=item;
    if(!fresh || choice!=='on' || ctx?.state!=='running')return;
    const seen=key+':last';
    if(read(seen)===item.id)return;
    save(seen,item.id);
    chime();
  }
  function button(){
    return key?`<button type="button" class="btn btn-outline btn-sm" data-sound-toggle></button>`:'';
  }
  return {start,reset,observe,button,paint};
})();
