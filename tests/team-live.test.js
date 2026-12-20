const test = require("node:test");
const assert = require("node:assert/strict");

test("lobby broadcast coalesces invalidations, catches up after disconnect and releases its timers",async t=>{
  const {watchLobby}=await import("../frontend/scripts/routes/team-live.js");
  const sockets=[], timers=new Map(), modes=[];
  let time=100000, seq=0, reads=0, release;
  class Socket {
    constructor(url) {
      assert.equal(new URL(url).protocol,"wss:");
      this.readyState=1;
      sockets.push(this);
    }
    send(raw){this.sent=JSON.parse(raw);}
    close(){this.closed=true;}
    packet(event,payload){this.onmessage({data:JSON.stringify({topic:"realtime:team-lobby-v1",event,payload,ref:this.sent.ref})});}
    join(){
      this.onopen();
      assert.equal(this.sent.event,"phx_join");
      assert.equal(this.sent.payload.config.private,false);
      this.packet("phx_reply",{status:"ok"});
    }
    changed(){this.packet("broadcast",{event:"changed"});}
  }
  const doc=new EventTarget(), win=new EventTarget();
  doc.hidden=false;
  function stub(key,value) {
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(before) Object.defineProperty(globalThis,key,before);else delete globalThis[key];});
  }
  stub("WebSocket",Socket);
  stub("document",doc);
  stub("window",win);
  stub("navigator",{onLine:true});
  const add=repeat=>(fn,ms)=>{
    timers.set(++seq,{fn,ms,at:time+ms,repeat});
    return seq;
  };
  stub("setTimeout",add(false));stub("setInterval",add(true));
  stub("clearInterval",id=>timers.delete(id));stub("clearTimeout",id=>timers.delete(id));
  const original=Date.now;
  Date.now=()=>time;
  t.after(()=>{Date.now=original;});
  async function advance(ms) {
    const end=time+ms;
    for(;;){
      const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if(!next||next[1].at>end) break;
      const [id,job]=next;
      time=job.at;
      if(job.repeat) job.at+=job.ms;
      else timers.delete(id);
      job.fn();
      await Promise.resolve();
    }
    time=end;
  }
  const live=watchLobby(async()=>{
    reads++;
    if(reads===2) await new Promise(resolve=>{release=resolve;});
  },mode=>modes.push(mode));
  const first=sockets[0];
  first.join();
  await advance(200);
  assert.equal(reads,1);
  first.packet("broadcast",{event:"unexpected"});
  await advance(1000);
  assert.equal(reads,1);
  for(let i=0;i<30;i++)first.changed();
  await advance(150);
  assert.equal(reads,2);
  first.changed();
  await advance(2000);
  assert.equal(reads,2,"a slow read should not overlap another read");
  release();
  await Promise.resolve();
  await Promise.resolve();
  await advance(200);
  assert.equal(reads,3,"catch up on changes during the pending read");
  first.onclose();
  assert.equal(modes.at(-1),"自动同步中");
  await advance(5000);
  assert.equal(reads,4,"fallback while socket has not joined");
  sockets.at(-1).join();
  await advance(1000);
  assert.equal(reads,5);
  doc.hidden=true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(timers.size,0);
  doc.hidden=false;
  doc.dispatchEvent(new Event("visibilitychange"));
  sockets.at(-1).join();
  await advance(1000);
  assert.equal(reads,6);
  first.changed();
  await advance(1000);
  assert.equal(reads,6);
  live.stop();
  win.dispatchEvent(new Event("online"));
  assert.equal(timers.size,0);
  assert.ok(sockets.every(ws=>ws.closed));
});
