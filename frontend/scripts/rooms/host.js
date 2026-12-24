import { getActiveGame, getNotesSpaceId, getNotesSpaceToken } from "../notes-state.js";
import { authedCloudRequest, getCloudState } from "../notes/notes-cloud.js";
import { profiles, saveProfiles } from "../notes/notes-roster.js";
import { projectBoard } from "../notes/notes-board.js";
import { publicDayTimer } from "../notes/notes-timers.js";
import { state } from "../state.js";
import qr from "./qr.js";
import { bindInvite, refreshFriends } from "./friends.js";

const call = (name, body) => authedCloudRequest("/rest/v1/rpc/notes_" + name, { method: "POST", body });
let active;

export async function syncProfiles() {
  const account = getNotesSpaceId();
  const token = getNotesSpaceToken();
  try {
    const local = profiles(account);
    const remote = await call("profiles_sync", {});
    if (token !== getNotesSpaceToken()) return;
    const merged = new Map(remote.entries.map(p => [p.name, p]));
    for (const p of local) {
      const old = merged.get(p.name);
      if (old && (old.group !== p.group || old.script !== p.script) &&
          !confirm(p.name + " 的档案不一致。确定使用本机，取消使用云端。")) continue;
      merged.set(p.name, p);
    }
    const entries = [...merged.values()];
    if (JSON.stringify(local) !== JSON.stringify(profiles(account))) throw Error();
    await call("profiles_sync", { expected: remote.revision, entries });
    if (token !== getNotesSpaceToken()) return;
    if (JSON.stringify(local) !== JSON.stringify(profiles(account))) throw Error();
    saveProfiles(account, entries);
    alert("已合并常用玩家档案，共 " + entries.length + " 人。");
  } catch { alert("档案同步失败或内容已变化，请稍后重试。"); }
}

// The login form is on the profile page; its ?return= brings the storyteller back to this game (router.js listens to popstate).
function offerLogin() {
  if (!window.confirm("开多人房间要先登录，玩家加入不用登录。登录后选「导入并同步」，就能回到这一局。现在去登录吗？")) return;
  const back = "/notes?game=" + encodeURIComponent(getActiveGame().id);
  window.history.pushState({}, "", "/profile?return=" + encodeURIComponent(back) + "#account");
  window.dispatchEvent(new Event("popstate"));
}

export async function hostRoom() {
  if (!getCloudState().signedIn) return offerLogin();
  if (active?.current()) {
    void refreshFriends();
    return active.dialog.showModal();
  }
  active?.finish();
  const id = getActiveGame().id;
  const space = getNotesSpaceToken();
  const current = () => space === getNotesSpaceToken() && getActiveGame()?.id === id &&
    getActiveGame()?.mode === "storyteller" && state.notes.ui.screen === "game" && /^\/notes\/?$/.test(location.pathname);
  const key = "notes-room:" + getNotesSpaceId() + ":" + id;
  if (/^team-[a-f0-9-]{36}$/.test(id) && !localStorage.getItem(key)) {
    return alert("请从小队详情选择「继续主持」，以同步公共圆桌入口。");
  }
  const dialog = document.createElement("dialog");
  dialog.className = "notes-room";
  dialog.innerHTML = `<h2>多人房间</h2><p role="status">连接中…</p><img alt="加入房间二维码" hidden>
    <label>邀请链接（最后一段为邀请码）<input readonly></label>
    <button data-copy-room disabled>复制房间链接</button> <span role="status" data-copy-result></span>
    <p>链接 24 小时有效，持有者可看公共圆桌、认领座位。保持此局开启。关闭房间会删除所有房间笔记。</p>
    <button data-hide-room>收起</button> <button data-close-room disabled>关闭房间</button>
    <section hidden data-invite-panel><h3>邀请好友</h3>
      <select data-invite-friend aria-label="选择好友"></select>
      <button data-send-invite disabled>发送邀请</button>
      <p role="status" data-invite-status>好友可在「我的」查看邀请，10 分钟内有效。</p>
    </section>`;
  document.body.append(dialog);
  const hide = dialog.querySelector("[data-hide-room]");
  const close = dialog.querySelector("[data-close-room]");
  const status = dialog.querySelector("p");
  hide.onclick = () => dialog.close();
  dialog.showModal();
  const room = active = { dialog, current, finish };
  let invitation = localStorage.getItem(key);
  let last, sent = 0, timer;
  function finish() {
    clearTimeout(timer);
    dialog.remove();
    if (active === room) active = null;
  }
  close.onclick = async () => {
    if (!current() || !confirm("立即关闭并删除所有人的房间笔记？")) return;
    close.disabled = true;
    try {
      await call("room", { action: "close", invitation });
      localStorage.removeItem(key);
      finish();
    } catch { status.textContent = "关闭失败，请重试。"; close.disabled = false; }
  };
  async function publish() {
    if (room !== active || !current()) return finish();
    try {
      const snapshot = projectBoard(getActiveGame(), publicDayTimer());
      const json = JSON.stringify(snapshot);
      if (json !== last || Date.now() - sent > 15000) {
        const code = await call("room", { action: invitation ? "publish" : "create", invitation, snapshot });
        if (room !== active || !current()) return finish();
        if (!last) {
          invitation = code;
          localStorage.setItem(key, code);
          const url = location.origin + "/board#room-" + code;
          const input = dialog.querySelector("input");
          input.value = url;
          input.onclick = () => input.select();
          const copy = dialog.querySelector("[data-copy-room]");
          const result = dialog.querySelector("[data-copy-result]");
          copy.disabled = false;
          copy.onclick = async () => {
            try {
              await navigator.clipboard.writeText(url);
              result.textContent = "链接已复制";
            } catch {
              input.focus();
              input.select();
              result.textContent = "链接已选中，请手动复制";
            }
          };
          const image = dialog.querySelector("img");
          const q = qr(0, "M");
          q.addData(url);
          q.make();
          image.src = q.createDataURL(4);
          image.hidden = false;
          close.disabled = false;
          bindInvite(dialog, code, current);
        }
        last = json;
        sent = Date.now();
        status.textContent = "正在同步公共圆桌";
      }
    } catch (e) {
      if (e.message === "unavailable") {
        localStorage.removeItem(key);
        finish();
        return alert("房间已失效，请重新创建。");
      }
      status.textContent = "同步失败，正在重试。请检查网络和云端配置。";
    }
    timer = setTimeout(publish, 2000);
  }
  await publish();
}
