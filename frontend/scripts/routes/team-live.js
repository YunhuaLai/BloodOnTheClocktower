import { isAwake, openChannel } from "../live-channel.js";

const LOBBY = "team-lobby-v1";

// When to read the lobby again. No user credentials or records on the channel: a broadcast can only request a
// rate-limited, permission-checked read. The connection itself is live-channel.js. refresh() answers false when the read
// failed: with the connection up nothing else would ask again for a long time.
const RETRY_MS = 4500;
export function watchLobby(refresh, status) {
  let poll, debounce, retry;
  let isOnline = false;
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
        const isRead = await refresh();
        clearTimeout(retry);
        if (isRead === false && isOnline && available()) retry = setTimeout(schedule, RETRY_MS);
      } finally {
        syncing = false;
        if (queued) { queued = false; schedule(); }
      }
    }, Math.max(100, lastStart + 850 - Date.now()));
  }
  function setMode(online) {
    clearInterval(poll);
    clearTimeout(retry);
    isOnline = online;
    if (!available()) {
      if (!stopped) status("已暂停同步");
      return;
    }
    status(online ? "实时更新" : "自动同步中");
    // Periodic reconciliation covers scheduled reminders and missed packets.
    poll = setInterval(schedule,online ? 45000 : RETRY_MS);
    if (online) schedule();
  }
  const channel = openChannel([LOBBY], { state: setMode, changed: schedule, resumed: schedule });
  return {
    request:schedule,
    stop() {
      stopped=true;
      clearTimeout(debounce);
      clearTimeout(retry);
      channel.stop();
    }
  };
}

// 小队详情变了：没变的一块原样留着（正在用的输入框也在里面），变了的换成新的。带 data-column 的是一栏，里面再一块一块地比。
// 换掉的一块里，同一张表单没提交的草稿、展开的 <details data-keep>、好友名单和焦点都接过来。
export function patchDetail(root, html) {
  const template=document.createElement("template");
  template.innerHTML=html;
  const formKey=form=>(form.dataset.action || "join")+":"+(form.elements.namedItem("round")?.value||"");
  const forms=new Map(Array.from(root.querySelectorAll("form"),form=>[formKey(form),form]));
  const folds=new Map(Array.from(root.querySelectorAll("details[data-keep]"),fold=>[fold.dataset.keep,fold.open]));
  const focused=root.ownerDocument.activeElement;

  function keepDrafts(panel) {
    const friends=panel.querySelector("[data-friend-list]");
    const previous=root.querySelector("[data-friend-list]");
    if(friends && previous) friends.replaceWith(previous);
    for(const next of panel.querySelectorAll("form")) {
      const old=forms.get(formKey(next));
      if(!old) continue;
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
  }

  function patchPanels(parent, incoming) {
    const current=Array.from(parent.children);
    const keep=new Set();
    const panels=incoming.map(panel=>{
      const column=panel.dataset.column;
      const same=current.find(node=>!keep.has(node) && (column ? node.dataset.column===column : node.isEqualNode(panel)));
      if(same) {
        keep.add(same);
        if(column) patchPanels(same,Array.from(panel.children));
        return same;
      }
      if(!column) keepDrafts(panel);
      return panel;
    });
    for(const node of Array.from(parent.childNodes)) if(!keep.has(node)) node.remove();
    panels.forEach((panel,i)=>{
      if(parent.children[i]!==panel) parent.insertBefore(panel,parent.children[i]||null);
    });
  }

  for(const fold of template.content.querySelectorAll("details[data-keep]")) {
    if(folds.has(fold.dataset.keep)) fold.open=folds.get(fold.dataset.keep);
  }
  patchPanels(root,Array.from(template.content.children));
  if(focused && root.contains(focused) && focused!==root.ownerDocument.activeElement) {
    focused.focus({preventScroll:true});
  }
}
