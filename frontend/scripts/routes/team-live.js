import { isAwake, openChannel } from "../live-channel.js";

const LOBBY = "team-lobby-v1";

// When to read the lobby again. No user credentials or records on the channel: a broadcast can only request a
// rate-limited, permission-checked read. The connection itself is live-channel.js.
export function watchLobby(refresh, status) {
  let poll, debounce;
  let stopped = false, syncing = false, queued = false, lastStart = 0;
  const available = () => !stopped && isAwake();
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
    clearInterval(poll);
    if (!available()) {
      if (!stopped) status("已暂停同步");
      return;
    }
    status(online ? "实时更新" : "自动同步中");
    // Periodic reconciliation covers scheduled reminders and missed packets.
    poll = setInterval(schedule,online ? 45000 : 4500);
    if (online) schedule();
  }
  const channel = openChannel([LOBBY], { state: setMode, changed: schedule, resumed: schedule });
  return {
    request:schedule,
    stop() {
      stopped=true;
      clearTimeout(debounce);
      channel.stop();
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
