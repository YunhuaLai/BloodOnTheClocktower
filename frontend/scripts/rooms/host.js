import { getActiveGame, getNotesSpaceId, getNotesSpaceToken, isNotesOutdated } from "../notes-state.js";
import { authedCloudRequest, getCloudState } from "../notes/notes-cloud.js";
import { profiles, saveProfiles } from "../notes/notes-roster.js";
import { projectBoard } from "../notes/notes-board.js";
import { publicDayTimer, rereadTimers } from "../notes/notes-timers.js";
import { state } from "../state.js";
import { createId, escapeHtml as html } from "../utils.js";
import { roomKey, setRoomStatus } from "./status.js";
import qr from "./qr.js";
import { bindInvite, refreshFriends } from "./friends.js";

const call = (name, body) => authedCloudRequest("/rest/v1/rpc/notes_" + name, { method: "POST", body });
let active; // 正在同步的那一局，同时只有一局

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

/** 数据库里还没有 notes_room_host / notes_room_guest（迁移还没执行，或者回滚了）。 */
const isMissing = (error) => error.code === "PGRST202" || error.status === 404;

const HEARTBEAT_MS = 15000;
const LIST_MS = 4000; // 面板开着时，隔这么久看一次谁认领了
const RETRY_MAX_MS = 16000;
const LIVE_MS = 35000; // 这么久没有动静，就当那个页面不在了；数据库里也是这个时间
const HIDDEN_LIVE_MS = 75000; // 在后台久了，浏览器大约一分钟才让页面跑一次：两个标签页都在后台时不能来回接手
const HANDOVER_MS = 5000; // 页面关掉后先等一会儿再接手：刷新也是先关再开
// 这个页面。服务器只收最后接手的那个页面发的圆桌，见迁移 room_seats。
const PAGE = createId("page");
let turn = 0;
// 迁移还没执行：退回旧接口，点「多人房间」才同步，座位名单和自动续上都没有。刷新页面再重新试。
let oldServer = false;

// The login form is on the profile page; its ?return= brings the storyteller back to this game (router.js listens to
// popstate). room=1: a game that is still in the guest space can be brought along (routes/notes.js).
function offerLogin() {
  if (!window.confirm("开多人房间要先登录，玩家加入不用登录。登录后会回到这一局；它还在游客空间的话，会问你要不要导入账号。现在去登录吗？")) return;
  const back = "/notes?game=" + encodeURIComponent(getActiveGame().id) + "&room=1";
  window.history.pushState({}, "", "/profile?return=" + encodeURIComponent(back) + "#account");
  window.dispatchEvent(new Event("popstate"));
}

const seatName = ({ seat, name }) => seat + " 号" + (name ? " · " + name : "");

function seatRow(item) {
  const state = !item.claim ? "未认领" : item.team ? "小队成员本人" : "匿名认领";
  return `<li><span class="room-seat-name">${html(seatName(item))}</span>
    <span class="room-seat-state${item.claim ? " is-claimed" : ""}">${state}</span>
    ${item.claim ? `<button type="button" data-release="${html(item.claim)}" aria-label="释放 ${html(seatName(item))}">释放</button>` : ""}</li>`;
}

const PANEL = `<h2>多人房间</h2><p role="status">连接中…</p>
  <button type="button" data-take-over hidden>改由本页同步</button>
  <img alt="加入房间二维码" hidden>
  <label>邀请链接（最后一段为邀请码）<input readonly></label>
  <button type="button" data-copy-room disabled>复制房间链接</button> <span role="status" data-copy-result></span>
  <section class="room-seats" data-seats hidden>
    <h3 tabindex="-1"></h3>
    <p></p>
    <button type="button" data-lock></button>
    <ul></ul>
    <p role="status" data-seats-result></p>
  </section>
  <p data-about></p>
  <button type="button" data-close-room disabled>关闭房间</button>
  <section hidden data-invite-panel><h3>邀请好友</h3>
    <select data-invite-friend aria-label="选择好友"></select>
    <button type="button" data-send-invite disabled>发送邀请</button>
    <p role="status" data-invite-status>好友可在「我的」查看邀请，10 分钟内有效。</p>
  </section>
  <div class="room-panel-end"><button type="button" data-hide-room>收起</button></div>`;

// 读屏软件会把重写的文字再念一遍，哪怕一个字也没变。
function say(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

const STATUS = {
  connecting: "连接中…",
  live: "正在同步公共圆桌",
  retry: "同步失败，正在重试。请检查网络和云端配置。",
  elsewhere: "这个房间正由另一个页面同步，本页的改动不会发给玩家。",
  stale: "另一个页面改过这份笔记，本页不是最新的，所以不再同步。刷新页面后会自动接着同步。",
};

/** 开始同步现在打开的这一局。quiet：自动续上的，不弹窗，也不会新开房间。 */
function startRoom({ quiet = false } = {}) {
  const id = getActiveGame().id;
  const space = getNotesSpaceToken();
  const key = roomKey(id);
  const current = () => space === getNotesSpaceToken() && getActiveGame()?.id === id &&
    getActiveGame()?.mode === "storyteller" && state.notes.ui.screen === "game" && /^\/notes\/?$/.test(location.pathname);
  let invitation = localStorage.getItem(key);
  let kind = "connecting";
  let list = null; // { open, seats }
  let opened = false; // 这个页面开过这间房，邀请链接是有效的
  let holding = false; // 现在由这个页面在发
  let waiting = false; // 让给了另一个页面
  let force = false;
  let last, sent = 0, listed = 0, timer, dialog;
  let running = false;
  let leaving = false; // 页面正在关掉（或进了后退缓存）
  let delay = 2000;
  let issued = 0, applied = 0;

  // 同一个浏览器的标签页靠本机的两条记录互相知道：最后接手的是哪个页面，以及那个页面自己写的「到这个时间为止都算我在发」。
  // 每个页面只续自己的时间，不会互相盖掉。
  const pageKey = () => "notes-room-page:" + invitation;
  const liveKey = (page) => pageKey() + ":" + page;
  const holder = () => localStorage.getItem(pageKey());
  const holdOn = () => localStorage.setItem(liveKey(PAGE), String(Date.now() + (leaving ? HANDOVER_MS : document.hidden ? HIDDEN_LIVE_MS : LIVE_MS)));
  const isLive = (page) => {
    const left = Number(localStorage.getItem(liveKey(page))) - Date.now();
    return left > 0 && left <= HIDDEN_LIVE_MS; // 更久的是改过系统时间
  };
  // 这个页面不再发了（关掉、离开这一局、内容旧了）：很快就能由别的标签页接手。
  function letGo() {
    if (holding && holder() === PAGE) localStorage.setItem(liveKey(PAGE), String(Date.now() + HANDOVER_MS));
  }
  // 关掉之前还会再跑几毫秒，到点的轮询不能又写成「还在发」。
  function hidePage() {
    leaving = true;
    clearTimeout(timer);
    letGo();
  }
  function showPage() {
    if (!leaving) return;
    leaving = false;
    void tick();
  }
  function forgetRoom() {
    localStorage.removeItem(liveKey(PAGE));
    localStorage.removeItem(pageKey());
    localStorage.removeItem(key);
  }

  const room = {
    current, finish, show,
    invitation: () => invitation,
    kind: () => kind,
  };
  active = room;
  window.addEventListener("pagehide", hidePage);
  window.addEventListener("pageshow", showPage);

  function finish() {
    clearTimeout(timer);
    dialog?.remove();
    window.removeEventListener("pagehide", hidePage);
    window.removeEventListener("pageshow", showPage);
    if (active !== room) return;
    letGo();
    active = null;
    setRoomStatus(null);
  }

  function setKind(next) {
    kind = next;
    if (active === room) {
      const seats = list?.seats || [];
      setRoomStatus({ gameId: id, kind, claimed: seats.filter((item) => item.claim).length, total: seats.length });
    }
    paint();
  }

  // 房间没了（过期、在别处关掉）。
  function end() {
    forgetRoom();
    const shown = dialog?.open;
    finish();
    if (shown || !quiet) return alert("房间已失效，请重新创建。");
    setRoomStatus({ gameId: id, kind: "ended" });
  }

  // 两次请求的回答可能倒着到：只认后问的。
  async function ask(action, payload = {}) {
    const ticket = ++issued;
    const result = await call("room_host", { action, invitation, payload });
    if (room !== active || ticket < applied) return result;
    applied = ticket;
    if (result.seats) {
      list = { open: result.open, seats: result.seats };
      listed = Date.now();
    }
    return result;
  }

  async function publish(snapshot) {
    if (!oldServer) {
      const { players } = getActiveGame();
      const board = { ...snapshot, players: snapshot.players.map((player, index) => ({ ...player, id: players[index].id })) };
      const before = invitation ? holder() : null;
      try {
        const result = await ask(!invitation ? "create" : holding ? "publish" : "open",
          { page: PAGE, turn: ++turn, board, force, last: before });
        if (result.superseded) {
          // 本机记着的那个页面，服务器已经不认了：同步换到了别的设备上。那里的笔记可能更新，不能自动抢回来。
          if (holder() === before) localStorage.removeItem(pageKey());
          return false;
        }
        if (room !== active) return false;
        invitation = result.room;
        if (!holding) {
          if (before && before !== PAGE) localStorage.removeItem(liveKey(before));
          holdOn();
          localStorage.setItem(pageKey(), PAGE);
        }
        opened = holding = true;
        waiting = force = false;
        return invitation;
      } catch (error) {
        if (!isMissing(error)) throw error;
        oldServer = true;
        list = null;
        if (quiet && !dialog) {
          finish();
          return false;
        }
      }
    }
    return call("room", { action: invitation ? "publish" : "create", invitation, snapshot });
  }

  async function tick() {
    clearTimeout(timer);
    if (running || leaving) return; // 正在发的那一次会接着排下一次
    running = true;
    const more = await step();
    running = false;
    if (more && !leaving) timer = setTimeout(tick, delay);
  }

  /** 发一次（或看一次名单）。返回 false 就不再继续。 */
  async function step() {
    if (room !== active || !current()) return finish();
    if (!oldServer && isNotesOutdated()) {
      letGo();
      holding = false;
      return setKind("stale");
    }
    const page = holder();
    if (!oldServer && (waiting || (holding && page && page !== PAGE))) {
      // 让给了另一个页面，不用等服务器来说。它是这个浏览器的标签页，而且已经不发了，才接回来；换到了别的设备上（没有记录），
      // 就等说书人自己点。
      waiting = true;
      holding = false;
      if (!page || page === PAGE || isLive(page)) {
        delay = 2000;
        setKind("elsewhere");
        return true;
      }
      last = null;
    }
    try {
      if (holding) {
        holdOn();
        if (!page) localStorage.setItem(pageKey(), PAGE);
      }
      if (!holding) rereadTimers(); // 接手之前，计时可能是在另一个标签页里改的
      const snapshot = projectBoard(getActiveGame(), publicDayTimer());
      const json = JSON.stringify([snapshot, getActiveGame().players.map((player) => player.id)]);
      if (json !== last || Date.now() - sent > HEARTBEAT_MS) {
        const code = await publish(snapshot);
        if (room !== active || !current()) return finish();
        if (!code) {
          waiting = true;
          holding = false;
          delay = 2000;
          setKind("elsewhere");
          return true;
        }
        invitation = code;
        localStorage.setItem(key, code);
        last = json;
        sent = Date.now();
      } else if (!oldServer && dialog?.open && Date.now() - listed > LIST_MS) {
        await ask("seats");
        if (room !== active || !current()) return finish();
      }
      delay = 2000;
      setKind("live");
    } catch (error) {
      if (room !== active) return;
      if (error.message === "unavailable") return end();
      if (error.signedOut) return finish();
      setKind("retry");
      delay = Math.min(delay * 2, RETRY_MAX_MS);
    }
    return true;
  }

  // -------------------------------------------------------------------------------------------------
  // 面板

  function show() {
    if (!dialog) build();
    paint();
    if (!dialog.open) dialog.showModal();
    if (kind === "live" && !oldServer) {
      listed = 0; // 打开面板时马上看一眼谁认领了
      void tick();
    }
  }

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "notes-room";
    dialog.innerHTML = PANEL;
    document.body.append(dialog);
    dialog.querySelector("[data-hide-room]").onclick = () => dialog.close();
    dialog.querySelector("[data-take-over]").onclick = () => {
      if (!current()) return;
      force = true;
      waiting = holding = false;
      last = null;
      setKind("connecting");
      void tick();
    };
    const close = dialog.querySelector("[data-close-room]");
    close.onclick = async () => {
      if (!current() || !confirm("立即关闭并删除所有人的房间笔记？")) return;
      close.disabled = true;
      try {
        await call("room", { action: "close", invitation });
        forgetRoom();
        finish();
      } catch {
        dialog.querySelector("p").textContent = "关闭失败，请重试。";
        close.disabled = false;
      }
    };
    const seats = dialog.querySelector("[data-seats]");
    const result = dialog.querySelector("[data-seats-result]");
    let busy = false;
    const manage = async (action, payload, done) => {
      if (busy || !current()) return;
      busy = true;
      result.textContent = "正在处理…";
      try {
        await ask(action, payload);
        result.textContent = done;
        setKind(kind);
        // 按下的按钮已经不在了，焦点留在名单上。
        if (action === "release") seats.querySelector("h3").focus();
      } catch (error) {
        if (error.message === "unavailable") return end();
        result.textContent = "没有成功，请检查网络后重试。";
      } finally { busy = false; }
    };
    dialog.querySelector("[data-lock]").onclick = () => manage("lock", { open: !list.open }, "");
    seats.querySelector("ul").onclick = (event) => {
      const claim = event.target.closest("[data-release]")?.dataset.release;
      const item = claim && list.seats.find((seat) => seat.claim === claim);
      if (!item) return;
      if (confirm(`释放「${seatName(item)}」？那台手机会退出座位，之后看不到这个座位的内容。` +
        (list.open ? "拿到链接的人可以重新认领它；不想让人再认领，请先「停止认领」。" : ""))) {
        void manage("release", { claim }, `已释放「${seatName(item)}」。`);
      }
    };
  }

  function paint() {
    if (!dialog) return;
    say(dialog.querySelector("p"), STATUS[kind] +
      (kind === "elsewhere" && holder() ? "那个标签页关掉后，本页会自动接着同步。" : ""));
    dialog.querySelector("[data-take-over]").hidden = kind !== "elsewhere";
    dialog.querySelector("[data-about]").textContent = "链接 24 小时有效，拿到链接的人可以看公共圆桌、认领座位。" + (oldServer
      ? "保持此局开启。" : "同步时请让这一局开着；刷新，或去查百科再回来，会自动接着同步。") + "关闭房间会删除所有房间笔记。";
    const seats = dialog.querySelector("[data-seats]");
    seats.hidden = !list;
    const version = JSON.stringify(list);
    if (list && seats.dataset.version !== version) {
      seats.dataset.version = version;
      seats.querySelector("h3").textContent = `座位 · 已认领 ${list.seats.filter((item) => item.claim).length}/${list.seats.length}`;
      seats.querySelector("p").textContent = list.open
        ? "请当面核对每个人手机上显示的几号和名字。" : "已停止认领：拿到链接也不能认领或换座，已认领的不受影响。";
      seats.querySelector("[data-lock]").textContent = list.open ? "停止认领" : "重新开放认领";
      seats.querySelector("ul").innerHTML = list.seats.map(seatRow).join("");
    }
    if (invitation && (opened || oldServer) && dialog.dataset.room !== invitation) showInvitation();
  }

  function showInvitation() {
    dialog.dataset.room = invitation;
    const url = location.origin + "/board#room-" + invitation;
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
    dialog.querySelector("[data-close-room]").disabled = false;
    bindInvite(dialog, invitation, current);
  }

  setKind("connecting");
  return { room, ready: tick() };
}

/** 「多人房间」按钮。 */
export async function hostRoom() {
  if (!getCloudState().signedIn) return offerLogin();
  const { id } = getActiveGame();
  const saved = localStorage.getItem(roomKey(id));
  // 小队「继续主持」可能换了一间新房间。
  if (active?.current() && (!active.invitation() || active.invitation() === saved)) {
    void refreshFriends();
    return active.show();
  }
  active?.finish();
  if (/^team-[a-f0-9-]{36}$/.test(id) && !saved) {
    setRoomStatus(null);
    return alert("请从小队详情选择「继续主持」，以同步公共圆桌入口。");
  }
  const { room, ready } = startRoom();
  room.show();
  await ready;
}

/** 打开一局有房间的对局：接着同步，不弹窗（status.js 的 keepRoom）。 */
export async function resumeRoom() {
  if (oldServer || !getCloudState().signedIn) return;
  const game = getActiveGame();
  if (game?.mode !== "storyteller" || !localStorage.getItem(roomKey(game.id))) return;
  if (active?.current() && active.kind() !== "elsewhere") return;
  active?.finish();
  await startRoom({ quiet: true }).ready;
}
