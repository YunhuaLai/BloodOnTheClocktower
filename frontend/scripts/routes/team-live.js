import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../cloud-config.js";

const topic = "realtime:team-lobby-v1";

// Supabase Realtime v1 JSON protocol. No user credentials or records on the
// channel: a broadcast can only request a rate-limited, permission-checked read.
export function watchLobby(refresh, status) {
  let socket, retry, heartbeat, joining, poll, debounce, heartbeatRef;
  let connected = false, stopped = false, failures = 0, sequence = 0;
  let syncing = false, queued = false, lastStart = 0;
  const available = () => !stopped && !document.hidden && navigator.onLine !== false;
  function schedule() {
    if (!available()) return;
    if (syncing) { queued = true; return; }
    if (debounce) return;
    debounce = setTimeout(async () => {
      debounce = null;
      if (!available()) return;
      syncing = true;
      lastStart = Date.now();
      try {
        await refresh();
      } finally {
        syncing = false;
        if (queued) { queued = false; schedule(); }
      }
    }, Math.max(100, lastStart + 850 - Date.now()));
  }
  function setMode(online) {
    connected = online;
    clearInterval(poll);
    if (!available()) {
      if (!stopped) status("已暂停同步");
      return;
    }
    status(online ? "实时更新" : "自动同步中");
    // Periodic reconciliation covers scheduled reminders and missed packets.
    poll = setInterval(schedule,online ? 45000 : 4500);
  }
  function disconnect() {
    clearTimeout(joining);
    clearTimeout(retry);
    clearInterval(heartbeat);
    heartbeatRef = null;
    const old = socket;
    socket = null;
    old?.close();
    setMode(false);
  }
  function reconnect() {
    disconnect();
    if (available()) retry = setTimeout(connect, Math.min(30000,1000 * 2 ** Math.min(5,failures++)) + Math.random()*500);
  }
  function connect() {
    if (!available() || socket || !globalThis.WebSocket) return;
    const url = new URL("/realtime/v1/websocket", SUPABASE_URL);
    url.protocol = "wss:";
    url.searchParams.set("apikey",SUPABASE_PUBLISHABLE_KEY);
    url.searchParams.set("vsn","1.0.0");
    try { socket = new WebSocket(url.href); }
    catch { reconnect(); return; }
    const ws = socket;
    const joinRef = String(++sequence);
    joining = setTimeout(reconnect,10000);
    ws.onopen = () => {
      if (socket !== ws) return;
      ws.send(JSON.stringify({topic,event:"phx_join",ref:joinRef,join_ref:joinRef,payload:{
        config:{broadcast:{ack:false,self:false},presence:{enabled:false},postgres_changes:[],private:false}
      }}));
    };
    ws.onmessage = ({data}) => {
      if (socket !== ws) return;
      let packet;
      try { packet=JSON.parse(data); } catch { return; }
      if (!packet) return;
      if (packet.topic==="phoenix" && packet.event==="phx_reply" && packet.ref===heartbeatRef) {
        heartbeatRef=null;
        return;
      }
      if (packet.topic!==topic) return;
      if (packet.event==="phx_error" || packet.event==="phx_close" ||
          (packet.event==="system" && packet.payload?.status==="error")) return reconnect();
      if (packet.event==="phx_reply" && packet.ref===joinRef && !connected) {
        if (packet.payload?.status!=="ok") return reconnect();
        clearTimeout(joining);
        failures=0;
        setMode(true);
        schedule();
        heartbeat=setInterval(()=>{
          if (ws!==socket) return;
          if (heartbeatRef || ws.readyState!==1) return reconnect();
          heartbeatRef=String(++sequence);
          ws.send(JSON.stringify({topic:"phoenix",event:"heartbeat",payload:{},ref:heartbeatRef}));
        },20000);
      }
      if (connected && packet.event==="broadcast" && packet.payload?.event==="changed") schedule();
    };
    ws.onclose=ws.onerror=()=>{ if(socket===ws) reconnect(); };
  }
  function resume() {
    disconnect();
    if (available()) { schedule(); connect(); }
  }
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("online",resume);
  window.addEventListener("offline",resume);
  window.addEventListener("pageshow",resume);
  setMode(false);
  connect();
  return {
    request:schedule,
    stop() {
      stopped=true;
      clearTimeout(debounce);
      disconnect();
      document.removeEventListener("visibilitychange",resume);
      window.removeEventListener("online",resume);
      window.removeEventListener("offline",resume);
      window.removeEventListener("pageshow",resume);
    }
  };
}


// Match unchanged panels without moving them, including any active text editor.
// A changed panel can retain its draft only when the same form still exists.
export function patchDetail(root, html) {
  const template=document.createElement("template");
  template.innerHTML=html;
  const incoming=Array.from(template.content.children);
  const current=Array.from(root.children);
  const formKey=form=>(form.dataset.action || "join")+":"+(form.elements.namedItem("round")?.value||"");
  const forms=new Map(Array.from(root.querySelectorAll("form"),form=>[formKey(form),form]));
  const focused=root.ownerDocument.activeElement;
  const keep=new Set();
  const panels=incoming.map(panel=>{
    const existing=current.find(node=>!keep.has(node) && node.isEqualNode(panel));
    if(existing) { keep.add(existing); return existing; }
    if(panel.tagName==="DETAILS") panel.open=!!root.querySelector(":scope > details[open]");
    const friends=panel.querySelector("[data-friend-list]");
    const previous=root.querySelector("[data-friend-list]");
    if(friends && previous) friends.replaceWith(previous);
    for(const next of panel.querySelectorAll("form")) {
      const old=forms.get(formKey(next));
      if(!old) continue;
      if(old.closest("details")?.open && next.closest("details")) next.closest("details").open=true;
      for(const field of next.elements) {
        if(!field.name || field.type==="hidden") continue;
        const prior=old.elements.namedItem(field.name);
        if(!prior) continue;
        const changed=prior.tagName==="SELECT"
          ? Array.from(prior.options).some(option=>option.selected!==option.defaultSelected)
          : prior.defaultValue!==prior.value;
        if(changed || prior===focused) field.replaceWith(prior);
      }
    }
    return panel;
  });
  for(const node of Array.from(root.childNodes)) if(!keep.has(node)) node.remove();
  panels.forEach((panel,i)=>{
    if(root.children[i]!==panel) root.insertBefore(panel,root.children[i]||null);
  });
  if(focused && root.contains(focused) && focused!==root.ownerDocument.activeElement) {
    focused.focus({preventScroll:true});
  }
}
