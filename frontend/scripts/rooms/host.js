import { getActiveGame, getNotesSpaceId, getNotesSpaceToken, isNotesOutdated } from "../notes-state.js";
import { roomLeaving } from "../account-leaving.js";
import { copyText } from "../copy-text.js";
import { authedCloudRequest, getCloudState } from "../notes/notes-cloud.js";
import { profiles, saveProfiles } from "../notes/notes-roster.js";
import { projectBoard } from "../notes/notes-board.js";
import { publicDayTimer, rereadTimers } from "../notes/notes-timers.js";
import { state } from "../state.js";
import { createId, escapeHtml as html } from "../utils.js";
import { markMovedPage, markNewScreen } from "../double-tap.js";
import { holdKeyboard } from "../keyboard-proxy.js";
import { roomKey, setRoomStatus } from "./status.js";
import qr from "./qr.js";
import { bindInvite, refreshFriends } from "./friends.js";
import { isStoryShielded } from "../notes/notes-story-shield.js";
import { icon } from "../icons.js";
import { isNewer, leftOut, letterState, openLetters, paintStates, planLetters, readRole, seatName, standing, whyLeftOut } from "./host-letters.js";
import { createLive, isUntouched } from "./host-live.js";
import { openSeat } from "./host-seat.js";
import { createTells, forgetTells } from "./host-tells.js";
import { createVotes } from "./host-votes.js";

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

/** 数据库里还没有这个函数（迁移还没执行，或者回滚了）。连不上、超时、服务器出错都不算。 */
const isMissing = (error) => error.code === "PGRST202" || error.status === 404;

/** 现在坐着的是哪几次认领。 */
const claimsOf = (seats) => seats.flatMap((item) => item.claim || []).sort().join();
const seatedAt = (seats) => seats.filter((item) => item.claim).map((item) => item.seat + ":" + item.claim).join();

/** 登录过期了，或者在别的标签页里退出、换了账号。 */
const isLoginLost = (error) => Boolean(error.signedOut) || error.code === "account_changed";

const HEARTBEAT_MS = 15000;
const LIST_MS = 4000; // 面板开着时，隔这么久看一次谁认领了
const CHECK_MS = 30000; // 有变化会有通知时，隔这么久核对一次
const RETRY_MAX_MS = 16000;
const LETTERS_MAX_MS = 60000; // 发身份的情况读不到时，放慢到这么久再试
const LIVE_MS = 35000; // 这么久没有动静，就当那个页面不在了；数据库里也是这个时间
const HIDDEN_LIVE_MS = 75000; // 在后台久了，浏览器大约一分钟才让页面跑一次：两个标签页都在后台时不能来回接手
const HANDOVER_MS = 5000; // 页面关掉后先等一会儿再接手：刷新也是先关再开
// 这个页面。服务器只收最后接手的那个页面发的圆桌，见迁移 room_seats。
const PAGE = createId("page");
let turn = 0;
// 迁移还没执行：退回旧接口，点「多人房间」才同步，座位名单和自动续上都没有。刷新页面再重新试。
let oldServer = false;
// 发身份的迁移（room_letters）还没执行：不显示发身份的入口，别的照常。刷新页面再重新试。
let noLetters = false;

// The login form is on the profile page; its ?return= brings the storyteller back to this game (router.js listens to
// popstate). room=1: a game that is still in the guest space can be brought along (routes/notes.js).
function offerLogin() {
  if (!window.confirm("开多人房间要先登录，玩家加入不用登录。登录后会回到这一局；它还在游客空间的话，会问你要不要导入账号。现在去登录吗？")) return;
  const back = "/notes?game=" + encodeURIComponent(getActiveGame().id) + "&room=1";
  holdKeyboard();
  window.history.pushState({ inside: true }, "", "/profile?return=" + encodeURIComponent(back) + "#account");
  window.dispatchEvent(new Event("popstate"));
}

/** 一个座位。旁边有给玩家扫的二维码：只写有没有人，身份发得怎么样了在点开的框里（host-seat.js）。 */
function seatCell(item) {
  const inside = `<b>${item.seat}</b><span>${html(item.name || "")}</span><small>${item.claim ? "已到" : "未认领"}</small>`;
  const label = `aria-label="${html(seatName(item))}，${item.claim ? "已到" : "未认领"}"`;
  return item.claim
    ? `<li><button type="button" data-seat-open="${html(item.claim)}" aria-haspopup="dialog" ${label}>${inside}</button></li>`
    : `<li><span class="is-empty" role="img" ${label}>${inside}</span></li>`;
}

const PANEL = `<header class="room-panel-head">
    <button type="button" class="notes-icon-button" data-hide-room aria-label="收起">${icon("back")}</button>
    <h2>多人房间</h2></header>
  <div class="room-body">
    <p class="room-status" role="status">连接中…</p>
    <button type="button" data-take-over hidden>改由本页同步</button>
    <img alt="加入房间二维码" hidden>
    <div class="room-pair"><button type="button" data-copy-room disabled>复制房间链接</button>
      <button type="button" data-open-invite aria-expanded="false" disabled>邀请好友</button></div>
    <p role="status" data-copy-result></p>
    <section class="room-invite" hidden data-invite-panel><h3>邀请好友</h3>
      <div class="room-pair"><select data-invite-friend aria-label="选择好友"></select>
        <button type="button" data-send-invite disabled>发送邀请</button></div>
      <p role="status" data-invite-status>好友可在「我的」查看邀请，10 分钟内有效。</p>
    </section>
    <section class="room-lobby" data-lobby hidden><h3></h3><p role="status"></p>
      <button type="button" class="is-main" data-start>开始对局</button></section>
    <section class="room-seats" data-seats hidden>
      <h3 tabindex="-1"></h3>
      <ul></ul>
      <p></p>
      <p class="account-leaving" data-leaving hidden></p>
      <p role="status" data-seats-result></p>
      <button type="button" class="notes-text-button" data-lock></button>
    </section>
    <section class="room-about">
      <label>邀请链接（最后一段为邀请码）<input readonly></label>
      <p data-about></p>
      <button type="button" class="notes-text-button" data-close-room disabled>关闭房间</button>
    </section>
  </div>
  <div class="room-panel-end">
    <button type="button" class="is-main" data-letters-all hidden>给大家发身份</button>
    <button type="button" data-tells-all hidden>夜间信息</button></div>`;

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
  let running = false, again = false;
  let leaving = false; // 页面正在关掉（或进了后退缓存）
  let delay = 2000;
  let issued = 0, applied = 0, rang = 0; // rang：来过几次通知
  let letters = null; // 每次认领的发身份情况：claim → { sure, sent, known }（见 letterState）。读到过一次才显示发身份的入口
  let lettersAsked = 0, lettersIssued = 0, lettersApplied = 0, lettersWait = LIST_MS;
  let closeLetters = null; // 核对框开着时，关掉它的函数
  let seatBox = null; // 点开的那个座位（host-seat.js）
  let departing = {}, departingFor = null; // 坐着的人里谁的账号在冷静期里，{ 认领: 时间 }，和问的时候谁坐在哪里
  let outcome = null; // 上次发完写在面板上的话：{ full, short }。full 写着几号为什么没发，笔记遮着时换成 short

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
    forgetTells(invitation);
  }

  const room = {
    current, finish, show,
    invitation: () => invitation,
    kind: () => kind,
  };
  active = room;
  const tools = {
    page: PAGE, call, isMissing,
    write: (name, action, payload) => call(name, { action, invitation, payload: { page: PAGE, turn: ++turn, ...payload } }),
    invitation: () => invitation,
    isActive: () => room === active,
    live: () => holding && (kind === "live" || kind === "retry"),
    canSee: () => room === active && current() && !isStoryShielded(getActiveGame()) && state.notes.ui.hiddenGame !== id,
    seats: () => list?.seats || [],
    look: () => ask("seats"),
    game: getActiveGame,
    isHere: current,
    isOpen: () => room === active && current() && state.notes.ui.hiddenGame !== id,
    sync: () => void tick(),
    isOutdated: isNotesOutdated,
    isPushed: () => live.isPushed(),
    unheard: () => live.unheard(),
    hands: () => live.hands(),
    showHands: (isOpen) => live.showHands(isOpen),
    say: (text) => votes.say(text),
    lost(error) {
      if (error.message !== "unavailable" && !isLoginLost(error)) return false;
      if (isLoginLost(error)) signedOut();
      else end();
      return true;
    },
  };
  // 玩家建自己的对局用的座位表，和夜间向导里的「发到他手机」。
  const tells = createTells(tools, id);
  // 白天的手机提名和举手。
  const votes = createVotes(tools, id);
  // 手机上一有变化就通知。通知里没有说是什么，所以几样都看一眼，没开着、用不到的不会真的去问。
  const live = createLive(tools, { moved() {
    if (room !== active) return;
    paint();
    votes.refresh();
  }, look() {
    if (room !== active) return;
    rang += 1;
    listed = lettersAsked = 0;
    tells.look();
    votes.look();
    void tick();
  } });
  window.addEventListener("pagehide", hidePage);
  window.addEventListener("pageshow", showPage);

  function finish(isSilent = false) {
    clearTimeout(timer);
    closeLetters?.();
    seatBox?.close();
    tells.stop(isSilent);
    votes.stop();
    live.stop();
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
    // 别的页面可能已经处理过、重发过，这里记的不算数了。
    if (kind === "elsewhere") letters?.forEach((letter) => { letter.known = undefined; });
    if (kind === "elsewhere" || kind === "stale") live.pause();
    if (active === room) {
      const seats = list?.seats || [];
      setRoomStatus({ gameId: id, kind, claimed: seats.filter((item) => item.claim).length, total: seats.length });
    }
    paint();
    tells.refresh();
    votes.refresh();
  }

  // 房间没了（过期、在别处关掉）。
  function end() {
    forgetRoom();
    const shown = dialog?.open;
    finish(true);
    if (shown || !quiet) return alert("房间已失效，请重新创建。");
    setRoomStatus({ gameId: id, kind: "ended" });
  }

  // 这一局是那个账号的，面板跟着收起；写在面板里就看不到了，所以弹出来说。房间还在，登录回来会自动续上。
  function signedOut() {
    finish(true);
    alert("登录已经退出、过期或换了账号，刚才的操作没有确认成功。请重新登录，再打开这一局。");
  }

  // 两次请求的回答可能倒着到：只认后问的。
  async function ask(action, payload = {}) {
    const ticket = ++issued, heard = rang;
    const result = await call("room_host", { action, invitation, payload });
    if (room !== active || ticket < applied) return result;
    applied = ticket;
    if (result.seats) {
      if (list && claimsOf(list.seats) !== claimsOf(result.seats)) live.unheard(); // 加了、移除了没人认领的玩家不会响
      list = { open: result.open, seats: result.seats };
      listed = heard === rang ? Date.now() : 0; // 等回答的时候又响了：这份可能是之前的
    }
    return result;
  }

  /** 看发身份的情况（list）。发送和撤回走 writeLetters。 */
  async function askLetters(action, payload = {}) {
    const ticket = ++lettersIssued;
    try {
      const result = await call("room_send", { action, invitation, payload });
      if (room === active && result.claims && ticket > lettersApplied) {
        lettersApplied = ticket;
        lettersWait = LIST_MS;
        const before = letters;
        letters = new Map(result.claims.map(({ claim, sure, role }) =>
          [claim, { sure, sent: role, known: role ? before?.get(claim)?.known : undefined }]));
        if ([...letters].some(([claim, { sent }]) => isNewer(before?.get(claim)?.sent, sent))) live.unheard();
      }
      return result;
    } catch (error) {
      if (isMissing(error)) {
        noLetters = true;
        letters = null;
        error.isLettersMissing = true;
      }
      throw error;
    }
  }

  /**
   * 发送或撤回。每次的序号都比上一次大（和同步圆桌同一个计数）：没等到回答的那次晚到了，服务器也不会再理它。
   * 什么也没写进去时返回 { problem }，是给说书人看的原因。
   */
  async function writeLetters(action, payload) {
    const answer = await askLetters(action, { page: PAGE, turn: ++turn, ...payload });
    if (!answer.superseded && !answer.stale) return answer;
    lettersAsked = 0; // 名单上的情况可能是旧的，下一轮就再看一眼
    return { problem: (action === "send" ? "没有发：" : "没有撤回：") + (answer.superseded
      ? "这个房间已经由另一个页面同步，那边的魔典可能更新。请到那边操作，或者先选「改由本页同步」。"
      : "在这之后已经发过或撤回过别的。现在的情况写在座位里，需要的话再来一次。") };
  }

  // 顺带看一眼，读不到也不影响同步：上次看到的还留着，过一会儿再试。
  async function watchLetters() {
    if (noLetters || oldServer || !dialog?.open || Date.now() - lettersAsked < Math.max(lettersWait, live.isPushed() ? CHECK_MS : 0)) return;
    lettersAsked = Date.now();
    try { await askLetters("list"); }
    catch { lettersWait = Math.min(lettersWait * 2, LETTERS_MAX_MS); }
    if (room === active) paint();
  }

  // 笔记遮着的时候，名单上不写发身份的情况，也不能发。
  const canSeeLetters = () => room === active && Boolean(letters) && current() &&
    !isStoryShielded(getActiveGame()) && state.notes.ui.hiddenGame !== id;

  function letterOf(seat) {
    if (!seat.claim) return null;
    const letter = letters.get(seat.claim);
    const { sent } = letter || {};
    const player = getActiveGame().players.find((item) => item.id === seat.player);
    return { ...letterState(letter, readRole(player, getActiveGame())), sent: Boolean(sent), waiting: Boolean(sent && !sent.got) };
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
        if (!invitation && !id.startsWith("team-") && isUntouched(getActiveGame())) live.openLobby();
        invitation = result.room;
        if (!holding) {
          tells.reopened();
          votes.reopened(before);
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
    if (running || leaving) { // 正在发的那一次会接着排下一次
      again = true;
      return;
    }
    running = true;
    again = false;
    const more = await step();
    running = false;
    if (more && !leaving) timer = setTimeout(tick, again && delay === 2000 ? 0 : delay);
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
      } else if (!oldServer && dialog?.open && Date.now() - listed > (live.isPushed() ? CHECK_MS : LIST_MS)) {
        await ask("seats");
        if (room !== active || !current()) return finish();
      }
      delay = 2000;
      setKind("live");
      void watchLetters();
      void watchDepartures();
      if (!oldServer) {
        void live.synced();
        void tells.synced();
        votes.synced();
      }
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
    if (!dialog.open) {
      departingFor = null;
      dialog.showModal();
      markNewScreen();
    }
    if (kind === "live" && !oldServer) {
      listed = lettersAsked = 0; // 打开面板时马上看一眼谁认领了、谁看过了
      void tick();
    }
  }

  // 打开面板时问，开着时坐着的人变了再问。问不到（迁移还没执行，或者断网）就不写。回答是按几号说的，记成哪次认领：
  // 说书人随时会给人换座，不能写到别人头上。
  async function watchDepartures() {
    const seated = seatedAt(list?.seats || []);
    if (!dialog?.open || !seated || seated === departingFor) return;
    departingFor = seated;
    const { seats } = list;
    try {
      const { seats: due = {} } = await authedCloudRequest("/rest/v1/rpc/account_leaving", { method: "POST", body: { invitation } }) || {};
      if (seated !== departingFor) return;
      departing = Object.fromEntries(seats.filter((item) => item.claim && due[item.seat]).map((item) => [item.claim, due[item.seat]]));
      if (room === active) paint();
    } catch { /* 下次打开面板，或者有人坐下再问 */ }
  }

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "notes-room room-panel";
    dialog.innerHTML = PANEL;
    document.body.append(dialog);
    dialog.querySelector("[data-hide-room]").onclick = () => { dialog.close(); markNewScreen(); }; // 它下面就是对局页的返回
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
        dialog.querySelector("p").scrollIntoView?.({ block: "nearest" });
        close.disabled = false;
      }
    };
    dialog.querySelector("[data-open-invite]").onclick = ({ currentTarget }) => {
      const invite = dialog.querySelector("[data-invite-panel]");
      invite.hidden = !invite.hidden;
      currentTarget.setAttribute("aria-expanded", String(!invite.hidden));
      if (!invite.hidden) invite.querySelector("select").focus();
    };
    const seats = dialog.querySelector("[data-seats]");
    const result = dialog.querySelector("[data-seats-result]");
    let busy = false;
    // write：进展和结果写在哪里，默认写在面板的名单下面。
    const work = async (run, write = (text) => { result.textContent = text; }) => {
      if (busy) return;
      if (!getCloudState().signedIn) return signedOut();
      if (!current()) return;
      busy = true;
      write("正在处理…");
      try {
        write(await run() || "");
        if (room === active) setKind(kind);
      } catch (error) {
        if (error.message === "unavailable") return end();
        if (isLoginLost(error)) return signedOut();
        write(error.isLettersMissing ? "这个功能现在用不了。" : "没有成功，请检查网络后重试。");
        paint();
      } finally { busy = false; }
    };
    const manage = (action, payload, done) => work(async () => {
      await ask(action, payload);
      // 按下的座位马上就空了，焦点留在名单上。
      if (action === "release") seats.querySelector("h3").focus();
      return done;
    });
    // 先看一眼最新的名单再核对。真正发出去时服务器还会再对一遍：核对过的那个人已经不在那次认领上，就不发给他。
    const checkLetters = (only) => work(async () => {
      await Promise.all([ask("seats"), askLetters("list")]);
      if (!canSeeLetters() || !dialog.open) return "";
      if (kind !== "live") return "要等「正在同步公共圆桌」之后才能发。";
      if (isNotesOutdated()) return STATUS.stale;
      const plan = planLetters(list.seats, letters, getActiveGame(), only);
      closeLetters = openLetters(plan, {
        send: (items) => sendLetters(items, plan),
        tell,
        closed: () => {
          closeLetters = null;
          if (result.textContent) tell(result.textContent);
          // 名单重画过，原来按下的按钮可能已经不在了。
          if (!dialog.contains?.(document.activeElement)) seats.querySelector("h3").focus({ preventScroll: true });
        },
      });
      return "";
    });
    // 这句话在名单下面，名单一长就看不到：滚过去。
    const tell = (text) => {
      say(result, text);
      result.scrollIntoView?.({ block: "nearest" });
    };
    /** 返回空就是发完了，返回文字是没发成的原因，留在核对框里。 */
    const sendLetters = async (items, plan) => {
      if (!getCloudState().signedIn) {
        signedOut();
        return "";
      }
      if (!canSeeLetters()) {
        tell("没有发：笔记现在是遮着的。");
        return "";
      }
      if (isNotesOutdated()) return STATUS.stale;
      let answer;
      try {
        answer = await writeLetters("send", { items });
      } catch (error) {
        if (error.message === "unavailable" || isLoginLost(error)) {
          if (isLoginLost(error)) signedOut();
          else end();
          return "";
        }
        // 没等到回答，也可能其实已经发到了：再发一次没有坏处。
        return error.isLettersMissing ? "这个功能现在用不了，没有发出去。" : "没有确认发成，请检查网络后再发一次。";
      }
      if (answer.problem) return answer.problem;
      // 用核对时的号码和名字：那次认领可能已经不在现在的名单上了。
      const refused = plan.items.filter(({ seat }) => answer.refused.includes(seat.claim)).map(({ seat }) => seatName(seat));
      const sent = items.length - refused.length;
      // 说书人核对时看到的真实阵营。怎么告诉他是说书人定的，所以这样就算处理完了。
      for (const item of plan.items) {
        const letter = item.chosen && letters?.get(item.seat.claim);
        if (letter) letter.known = standing(item);
      }
      // 核对的时候才认领的：不能还说他没认领。
      const isLate = (seat) => list.seats.some((item) => item.claim && item.player === seat.player);
      const left = [...leftOut(plan), ...plan.unclaimed.filter(isLate).map((seat) => ({ seat, why: "核对的时候还没认领" }))];
      const unclaimed = plan.unclaimed.filter((seat) => !isLate(seat));
      const done = sent ? `已发给 ${sent} 个座位。` : "";
      const missed = left.length + refused.length;
      outcome = {
        full: [done, refused.length ? `${refused.join("、")} 没有发：刚才那个人已经不在这个座位上了，请核对后重发。` : "",
          left.length ? `已认领但没有发：${whyLeftOut(left)}。` : "",
          unclaimed.length ? `还没认领的请当面给他们看：${unclaimed.map(seatName).join("、")}。` : ""].join(""),
        short: done + (missed ? `还有 ${missed} 个已认领的没有发。` : ""),
      };
      result.textContent = outcome.full;
      listed = 0;
      paint(); // 笔记这时遮着的话，会换成短的那句
      tell(result.textContent);
      return "";
    };
    dialog.querySelector("[data-start]").onclick = () => {
      if (!current()) return;
      const absent = list?.seats.filter((item) => !item.claim) || [];
      if (absent.length && !confirm(`${absent.map(({ seat }) => seat + " 号").join("、")} 还没有认领座位。现在开始吗？开始以后他们照样可以扫码认领。`)) return;
      live.start();
      seats.querySelector("h3").focus();
    };
    dialog.querySelector("[data-letters-all]").onclick = () => checkLetters("");
    dialog.querySelector("[data-tells-all]").onclick = () => tells.openList();
    // 按钮还在原处，已经换成了反过来的那个：网络快的时候，连点的第二下不能又改回去。
    dialog.querySelector("[data-lock]").onclick = () => manage("lock", { open: !list.open }, "").then(markNewScreen);
    const recallLetter = (claim) => {
      const item = list.seats.find((seat) => seat.claim === claim);
      if (!item || !canSeeLetters()) return;
      const seen = letters.get(claim)?.sent?.seen;
      if (!confirm(`撤回发给「${seatName(item)}」的身份？他的手机上马上就看不到了。` + (seen
        ? "但他已经看过，记住的收不回来。" : "他要是刚好已经看过，记住的收不回来。"))) return;
      // 他看没看过只写在这个座位的框里；框已经关了，或者开着的是别的座位，面板上就只说撤回了：旁边有给玩家扫的二维码。
      const write = (text) => {
        const short = text.startsWith("已撤回") ? "已撤回。" : text.startsWith("「") ? "没有可以撤回的身份。" : text;
        if (seatBox?.claim === claim && seatBox.say(canSeeLetters() ? text : short, short)) return;
        result.textContent = short;
      };
      void work(async () => {
        const { recalled, problem } = await writeLetters("recall", { claim });
        if (problem) return problem;
        if (recalled === undefined) return `「${seatName(item)}」没有可以撤回的身份。`;
        return `已撤回发给「${seatName(item)}」的身份。` + (recalled ? "撤回之前他已经看过了。" : "撤回之前没有看过的记录。");
      }, write);
    };
    const releaseSeat = (claim) => {
      const item = list.seats.find((seat) => seat.claim === claim);
      if (!item || !confirm(`释放「${seatName(item)}」？那台手机会退出座位，之后看不到这个座位的内容。` +
        (list.open ? "拿到链接的人可以重新认领它；不想让人再认领，请先「停止认领」。" : ""))) return false;
      void manage("release", { claim }, `已释放「${seatName(item)}」。`);
      return true;
    };
    seats.querySelector("ul").onclick = (event) => {
      const claim = event.target.closest("[data-seat-open]")?.dataset.seatOpen;
      const item = claim && list.seats.find((seat) => seat.claim === claim);
      if (!item || seatBox) return;
      seatBox = openSeat(item, {
        send: () => checkLetters(claim),
        recall: () => recallLetter(claim),
        release: () => releaseSeat(claim),
        closed: () => {
          seatBox = null;
          // 名单可能重画过，按座位找回原来那一格。
          const cell = [...seats.querySelectorAll("[data-seat-open]")].find((button) => button.dataset.seatOpen === claim);
          (cell || seats.querySelector("h3")).focus({ preventScroll: true });
        },
      });
      paint();
    };
  }

  function paint() {
    if (!dialog) return;
    say(dialog.querySelector("p"), STATUS[kind] +
      (kind === "elsewhere" && holder() ? "那个标签页关掉后，本页会自动接着同步。" : ""));
    dialog.querySelector("[data-take-over]").hidden = kind !== "elsewhere";
    dialog.querySelector("[data-about]").textContent = "链接 24 小时有效，拿到链接的人可以看公共圆桌、认领座位。" + (oldServer
      ? "保持此局开启。" : "同步时请让这一局开着；刷新，或去查百科再回来，会自动接着同步。") + "关闭房间会删除所有房间笔记。" + live.describe();
    const lobby = dialog.querySelector("[data-lobby]");
    const { title, text, starting } = (list && live.describeLobby(list.seats)) || {};
    lobby.hidden = !title;
    if (title) {
      say(lobby.querySelector("h3"), title);
      say(lobby.querySelector("p"), text);
      lobby.querySelector("[data-start]").disabled = starting;
    }
    const seats = dialog.querySelector("[data-seats]");
    seats.hidden = !list;
    const withLetters = canSeeLetters();
    if (!withLetters) {
      closeLetters?.();
      const result = dialog.querySelector("[data-seats-result]");
      if (outcome && result.textContent === outcome.full) result.textContent = outcome.short;
    }
    dialog.querySelector("[data-letters-all]").hidden = !withLetters || !list?.seats.some((item) => item.claim);
    // 每桌都一样的一个按钮：旁边有给玩家扫的二维码，谁收到过几条只写在它打开的框里。
    dialog.querySelector("[data-tells-all]").hidden = !tells.canList();
    const rows = list && withLetters ? list.seats.map(letterOf) : [];
    const index = seatBox && list ? list.seats.findIndex((item) => item.claim === seatBox.claim) : -1;
    const isSeatGone = Boolean(seatBox && list) && index < 0;
    if (index < 0) seatBox?.close();
    else seatBox.paint(rows[index]);
    paintStates(list?.seats || [], rows);
    const version = JSON.stringify([list, withLetters]);
    if (list && seats.dataset.version !== version) {
      seats.dataset.version = version;
      seats.querySelector("h3").textContent = `座位 · 已认领 ${list.seats.filter((item) => item.claim).length}/${list.seats.length}`;
      seats.querySelector("p").textContent = (list.open
        ? "请当面核对每个人手机上显示的几号和名字。" : "已停止认领：拿到链接也不能认领或换座，已认领的不受影响。") +
        (withLetters ? "释放座位、重发身份，点对应的座位。" : "释放座位，点对应的座位。");
      seats.querySelector("[data-lock]").textContent = list.open ? "停止认领" : "重新开放认领";
      const ul = seats.querySelector("ul");
      const held = ul.contains?.(document.activeElement) && document.activeElement.dataset.seatOpen;
      ul.innerHTML = list.seats.map(seatCell).join("");
      // 名单每隔几秒会重画：用键盘的人还停在原来那个按钮上。
      if (held) ([...ul.querySelectorAll("button")].find((button) => button.dataset.seatOpen === held) || seats.querySelector("h3")).focus();
    }
    if (isSeatGone) {
      // 旁边有给玩家扫的二维码：只说框为什么关了，不说他收没收到、看没看过。
      const result = dialog.querySelector("[data-seats-result]");
      say(result, "刚才打开的座位，认领已经变了：他退出、换了座位，或者被释放了。");
      result.scrollIntoView?.({ block: "nearest" });
      markMovedPage(); // 框是自己关的，手指可能正要点里面的按钮
    }
    const going = list ? roomLeaving({ seats: Object.fromEntries(list.seats.filter((item) => departing[item.claim]).map((item) => [item.seat, departing[item.claim]])) }, list.seats).join("\n") : "";
    say(seats.querySelector("[data-leaving]"), going);
    seats.querySelector("[data-leaving]").hidden = !going;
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
      if (await copyText(url)) {
        result.textContent = "链接已复制";
      } else {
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
