import { roomLeaving } from "../account-leaving.js";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../cloud-config.js";
import { copyText } from "../copy-text.js";
import { icon } from "../icons.js";
import { renderBoard } from "../routes/board.js";
import { forgetRoom, identityKey, lastRoom, readDraft, rememberRoom, writeDraft } from "./guest-store.js";
import { renderLobby } from "./guest-lobby.js";
import { LETTER, TELLS, createLetters } from "./guest-letters.js";
import { OWN, createOwnGame } from "./guest-own.js";
import { VOTES, createVotes } from "./guest-votes.js";
import { createPush } from "./push.js";

async function post(path, body, token) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(SUPABASE_URL + path, {
      method: "POST", cache: "no-store", signal: controller.signal,
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) {
      throw Object.assign(Error(data.message || data.msg), { code: data.error_code || data.code, status: response.status });
    }
    return data;
  } finally { clearTimeout(timeout); }
}

const RPC = "/rest/v1/rpc/";
const POLL_MS = 2000;
const POLL_MAX_MS = 30000;
// 有通知时不用一直看，隔这么久核对一次：说书人离线不会响，通知也可能丢。
const CHECK_MS = 30000;
const CHECK_VOTING_MS = 5000;
const CHECK_LEAVING_MS = 60000;
const SEAT_TAKEN = "23505"; // unique_violation: notes_seats allows one person per seat

// A room identity never replaces the email account or activates notes sync. An error with `dead` means that the server
// does not know this identity any more: it is dropped, and so is its seat.
export async function identity(key, create) {
  const read = () => {
    try { return JSON.parse(localStorage.getItem(key)); } catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  };
  const saved = read();
  if (!saved && !create) return null;
  if (saved?.expires_at > Date.now() / 1000 + 60) return saved.access_token;
  let auth;
  try {
    auth = saved ? await post("/auth/v1/token?grant_type=refresh_token", { refresh_token: saved.refresh_token })
      : await post("/auth/v1/signup", { data: {} });
  } catch (error) {
    if (!saved || ![400, 401, 403, 404].includes(error.status)) throw error;
    // Another tab of this browser may have used the same refresh token a moment ago.
    const latest = read();
    if (latest && latest.refresh_token !== saved.refresh_token) return latest.access_token;
    localStorage.removeItem(key);
    if (create) return identity(key, create);
    throw Object.assign(error, { dead: true });
  }
  if (!auth.access_token || !auth.refresh_token || !auth.user?.is_anonymous ||
      (saved && saved.id !== auth.user.id)) throw Error("identity");
  const { access_token, refresh_token } = auth;
  // Counted on this phone's own clock, which may be wrong.
  const expires_at = auth.expires_in ? Math.floor(Date.now() / 1000) + auth.expires_in : auth.expires_at;
  localStorage.setItem(key, JSON.stringify({ access_token, refresh_token, expires_at, id: auth.user.id }));
  return access_token;
}

// The server no longer accepts this token: get a new one next time.
function expireIdentity(key, token) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved?.access_token === token) localStorage.setItem(key, JSON.stringify({ ...saved, expires_at: 0 }));
  } catch { /* identity() reports it */ }
}

// 本机现在登录着哪个账号，不联网。第一次用到账号之后才读得到。
let readLogin = () => undefined;

// The email account, if this browser is signed in to one: only its token is used, to find the seat of a member of the
// team. It is read and refreshed by notes-cloud.js; nothing here starts the sync or writes the login. Another tab may
// sign out, or in to another account, at any time: { id, request } is the account of this moment, or null.
async function signedInAccount() {
  // Most phones have no login: they need not load the notes at all.
  const { readStoredNotesSession } = await import("../notes/notes-spaces.js");
  readLogin = () => readStoredNotesSession(localStorage)?.user.id;
  if (!readStoredNotesSession(localStorage)) return null;
  const { adoptStoredSession, authedCloudRequest } = await import("../notes/notes-cloud.js");
  const id = adoptStoredSession();
  return id ? { id, request: (name, body) => authedCloudRequest(RPC + name, { method: "POST", body }) } : null;
}

/** 房间是不是确实没了（关闭或过期）。连不上时不下结论。 */
export async function isRoomGone(invitation) {
  try {
    await post(RPC + "notes_room", { invitation, action: "read" });
    return false;
  } catch (error) {
    return error.message === "unavailable";
  }
}

const seatName = ({ seat, name }) => seat + " 号" + (name ? " · " + name : "");
const isMissing = (error) => error.code === "PGRST202" || error.status === 404;

const ENDED = {
  left: "你已退出座位。",
  released: "说书人已把你移出座位。想继续的话，请当面和说书人确认后重新认领。",
  removed: "说书人已把这名玩家移出对局，座位失效了。",
  moved: "说书人调整了座位，这台手机对不上是哪一位了。请核对后重新认领。",
  dead: "这台手机的匿名身份已失效，座位也跟着失效了，请重新认领。",
};

// 座位是用账号坐下的，而这个浏览器现在没有登录那个账号：座位还在，不能让人以为要重新认领。
const AWAY = {
  out: "账号已退出登录，这里暂时看不到你的座位。座位还在，重新登录后会自动回来，不用重新认领。",
  other: "现在登录的是另一个账号。你的座位还在原来的账号里，换回去就会自动回来，不用重新认领。",
};
const CHANGED = "这份笔记在另一台设备上也改过，现在保存会盖掉那边的内容。";

const PAGE = `<div class="notes-room room-guest">
  <header class="room-head">
    <div>
      <h1 data-title>多人房间</h1>
      <h1 data-seat hidden><b></b>座位&ensp;<span></span></h1>
      <p role="status">正在连接…</p>
    </div>
    <details class="room-menu" data-manage hidden>
      <summary aria-label="换座、退出座位">${icon("more")}</summary>
      <div><button type="button" data-switch>换座位</button><button type="button" data-leave>退出座位</button></div>
    </details>
  </header>
  <p class="room-notice" data-notice aria-live="polite" hidden></p>
  <p class="account-leaving" data-leaving hidden></p>
  <div class="room-team" data-team hidden><a class="primary-link" href="/profile?return=%2Fboard#account" data-link data-login hidden></a>
    <button type="button" data-sit hidden>坐回我的座位</button>
    <button type="button" data-manual hidden>自己选座位</button></div>
  <div class="room-pick" data-pick hidden><select aria-label="座位"></select>
    <button type="button" data-claim disabled>匿名认领座位</button>
    <button type="button" data-cancel hidden>取消</button></div>
  <div data-board></div>
  ${LETTER}
  ${TELLS}
  ${OWN}
  <div class="room-memo" data-notes hidden><label>私人笔记<textarea maxlength="10000" placeholder="只有你看得到"></textarea></label>
    <button type="button" data-save>保存私人笔记</button>
    <button type="button" data-copy hidden>复制笔记</button></div>
  <p class="room-feedback" data-feedback aria-live="polite"></p>
  <footer><small>笔记只有你能看到<span data-scope>，仅限当前浏览器</span>。共用设备请使用独立浏览器配置。房间关闭或过期后无法找回笔记。</small>
    <a class="secondary-link" href="/" data-link>返回首页</a></footer>
</div>${VOTES}`;

// 读屏软件会把重写的文字再念一遍，哪怕一个字也没变。
function say(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

export function join(app, invitation) {
  const key = identityKey(invitation);
  app.innerHTML = PAGE;
  const [controls] = app.children;
  const find = (name) => controls.querySelector(`[data-${name}]`);
  const board = find("board");
  const status = controls.querySelector("p");
  const select = controls.querySelector("select");
  const memo = controls.querySelector("textarea");
  const feedback = find("feedback");
  const buttons = ["claim", "save", "leave", "sit"].map(find);

  // 先用最新的函数；数据库里还没有它（迁移还没执行）就换下一个，在这个页面里不再试。刷新页面再重新试。
  // notes_room_phone 是 notes_room_guest 加上说书人发来的身份，notes_room_play 再加上提名和举手，notes_room_visit 再加上通知。
  const functions = ["notes_room_visit", "notes_room_play", "notes_room_phone", "notes_room_guest"];
  // 两个都没有（room_seats 迁移也没执行）：用旧接口，没有退出、换座和小队入座。
  let oldServer = false;
  let oldSeat;        // 旧接口的座位只在打开时和认领后问一次
  let data = null;    // 最近一次看到的房间
  let mine = null;    // { claim, seat, name, team }
  let team = null;    // 小队成员还没坐下的原因
  const last = lastRoom();
  let heldBy = last?.code === invitation ? last.account : ""; // 座位是用哪个账号坐下的；匿名认领、没有座位时是空的
  let who = heldBy ? "account" : "guest"; // 用哪个身份看：这台手机的匿名身份，或者登录着的账号
  let away = "";      // 有座位，但现在没登录那个账号：AWAY 里的哪一种
  let settled = false;   // 已经知道自己有没有座位
  let notice = "", trouble = "";
  let switching = false, manual = false, notesOpen = false;
  let mark;              // 服务器上那份笔记的摘要
  let base;              // 框里的内容是在哪一份上改的
  let dirty = false;
  let stopped = false, gone = false, busy = false, polling = false;
  let again = false;     // 正在看的时候又有变化，或者看到的没用上：接着再看一次
  let shown = "";        // 上次看到的样子，见 outline()
  let timer, ticker, shownSeats;
  let login;             // 上次看到登录着谁
  let leaving = {};      // 说书人和同桌里谁的账号在冷静期里
  let leavingAsked = {}; // 上次问的时候：{ claim, layout, taken, at }，changed：之后有人坐下或离开过，missing：迁移还没执行，不再问
  let used = 0;          // 用上的最近一个回答，是第几次忘掉身份和夜间信息以后问的，见 isBehind()
  let round = 0;         // 每次认领、保存、退出加一：在那之前发出的轮询，回答已经过时
  let delay = POLL_MS;
  const letters = createLetters(find, () => {
    delay = POLL_MS;
    refresh();
  });
  const push = createPush({ look: refresh, moved: () => {
    paintStatus();
    schedule();
  } });

  const votes = createVotes((name) => app.querySelector(`[data-${name}]`), askVote);
  const own = createOwnGame(find, { invitation, ask: askSetup, act, role: letters.role, found: letters.offerTells });

  const draft = readDraft(invitation);
  if (draft) {
    memo.value = draft.text;
    base = draft.base;
    dirty = true;
  }

  // -------------------------------------------------------------------------------------------------
  // 接口。两种服务器都整理成同一种回答：{ board, taken, online, open, layout, mine, was, team, error }

  async function callOld(action, payload, token) {
    const rpc = (name, extra) => post(RPC + "notes_room", { invitation, action: name, ...extra }, token);
    let error;
    if (action === "claim") {
      try { oldSeat = (await rpc("claim", { chosen: payload.seat })) || {}; }
      catch (reason) {
        if (reason.code !== SEAT_TAKEN) throw reason;
        error = "taken";
      }
    } else if (action === "save") {
      await rpc("save", { message: payload.memo });
      oldSeat = { ...oldSeat, memo: payload.memo };
    }
    const seen = await post(RPC + "notes_room", { invitation, action: "read" });
    if (token && !oldSeat) {
      const found = (await rpc("mine")) || {};
      oldSeat ||= found; // 等回答时可能刚认领过
    }
    const { seat, memo: text } = oldSeat || {};
    const name = seen.board.players.find((player) => player.seat === seat)?.name || "";
    return { ...seen, error, mine: seat ? { claim: "seat", seat, name, memo: text } : undefined };
  }

  /** 回答里的 asked：是第几次忘掉身份和夜间信息以后问的，见 letters.take()。 */
  async function call(...args) {
    const asked = letters.drops();
    return { ...await ask(...args), asked };
  }
  async function ask(action, payload = {}, token = null, request = null) {
    const body = { action, invitation, payload: { ...payload, mark, ...letters.report() } };
    while (functions.length) {
      const [name] = functions;
      try {
        return await (request ? request(name, body) : post(RPC + name, body, token));
      } catch (error) {
        if (error.status === 401 && token) expireIdentity(key, token);
        if (!isMissing(error)) throw error;
        if (functions[0] === name) functions.shift(); // 同时发出的另一次请求可能已经换过了
      }
    }
    oldServer = true;
    return callOld(action, payload, token);
  }

  // 只有坐下的人读得到的，用坐下时的那个身份问。
  async function askSeated(name, body) {
    if (who === "account") return (await seatedAccount()).request(name, body);
    const token = await identity(key, false);
    if (!token) throw Error("identity");
    return post(RPC + name, body, token);
  }

  // 谁的账号哪天删除：坐下时问一次，之后有人坐下或离开，隔一会儿再问。问不到就不写。回答是按几号说的，说书人给人换了座
  // 就作废，马上重新问，不能写到别人头上。
  async function watchLeaving() {
    const taken = [...data.taken].sort().join();
    const { layout = 0 } = data;
    if (leavingAsked.layout !== layout) leaving = {};
    if (leavingAsked.taken !== taken) leavingAsked.changed = true;
    // 空出来的座位：下一个坐上去的是别人。
    leaving = { ...leaving, seats: Object.fromEntries(Object.entries(leaving.seats || {}).filter(([seat]) => data.taken.some((number) => String(number) === seat))) };
    if (!mine || leavingAsked.missing) return;
    if (leavingAsked.claim === mine.claim && leavingAsked.layout === layout && (!leavingAsked.changed || Date.now() - leavingAsked.at < CHECK_LEAVING_MS)) return;
    const asked = leavingAsked = { claim: mine.claim, layout, taken, at: Date.now() };
    try {
      const answer = await askSeated("account_leaving", { invitation }) || {};
      if (stopped || asked !== leavingAsked) return;
      leaving = answer;
      paint();
    } catch (error) {
      if (isMissing(error)) leavingAsked.missing = true;
    }
  }

  // 建自己的对局用的座位表：{ ready, … }。
  async function askSetup() {
    try {
      return await askSeated("notes_room_setup", { action: "read", invitation, payload: {} });
    } catch (error) {
      if (isMissing(error)) error.missing = true;
      throw error;
    }
  }

  // 提名和举手。同时在路上的轮询看到的可能是之前的样子，后回来的就不用了。
  async function askVote(action, payload) {
    try {
      const seen = await asMe(action, payload);
      if (!stopped) apply(seen);
      return seen;
    } catch (error) {
      if (error.message === "unavailable" && !stopped) close();
      throw error;
    } finally { round += 1; }
  }

  // 坐下时用的账号。换了账号也不行：那个账号在这间房里可能有它自己的座位。
  async function seatedAccount() {
    const account = await signedInAccount();
    if (account?.id !== heldBy) throw Object.assign(Error("signed out"), { signedOut: true });
    return account;
  }

  // 看一眼房间和自己的座位：先看这台手机认领过没有，没有再看账号在小队里的座位。
  async function look(again = false) {
    let seen = null, was;
    if (who === "guest" || oldServer) {
      let token;
      try { token = await identity(key, false); }
      catch (error) {
        // 身份已被清理：座位也跟着没了。别的原因（断网、存储被禁）说不准，先只看圆桌。
        if (!error.dead) return { ...await call("state"), unsure: true };
        was = { reason: "dead" };
      }
      seen = token ? await call("state", {}, token) : null;
      if (seen?.mine) return seen;
      was ||= seen?.was;
    }
    // 有账号就用账号看，之后不再每次问两遍。
    const account = oldServer ? null : await signedInAccount();
    login = readLogin();
    let own = null;
    if (account) {
      try { own = await call("state", { sit: true, again }, null, account.request); }
      catch (error) { if (!error.signedOut) throw error; }
    }
    if (!own) {
      const plain = seen || await call("state");
      return heldBy && !oldServer ? { ...plain, away: "out" } : { ...plain, was, who: "guest" };
    }
    if (heldBy && account.id !== heldBy && !own.mine) return { ...own, was: undefined, away: "other" };
    return { ...own, was: own.was || was, who: "account", account: account.id };
  }

  // -------------------------------------------------------------------------------------------------
  // 把回答用到页面上

  function takeMemo(text, isNew) {
    const before = [dirty, base];
    if (!dirty || text === memo.value) {
      dirty = isNew && !text && Boolean(memo.value); // 上一个座位留下的内容，还没存进这一次认领
      if (!dirty) memo.value = text;
    }
    // 草稿和它的底稿存在一起，刷新后也比得出来；保存之前底稿不变，每次刷新都会提醒。
    if (dirty && text !== base && (text || !isNew)) notice = CHANGED;
    if (!dirty || !text) base = text;
    if (dirty !== before[0] || base !== before[1]) writeDraft(invitation, dirty ? memo.value : null, base);
  }

  /** 每一样变了都会有通知的。没响就变了，说明通知没有真的送到。离线、笔记不会响，不算；taken 没有固定的顺序。 */
  const outline = ({ board, taken, open, layout, lobby, hands, floor, letters: sent, mine: own }) => JSON.stringify([board, [...taken].sort(), open, layout, lobby, hands,
    floor && [floor.open, floor.marks, floor.call, floor.ballot?.id, floor.ballot?.state], sent?.map(({ id }) => id), own?.claim, own?.seat]);

  function apply(seen) {
    used = Math.max(used, seen.asked);
    data = seen;
    const now = outline(seen);
    if (shown && shown !== now) push.unheard();
    shown = now;
    push.listen(seen.lines);
    trouble = seen.unsure ? "无法恢复匿名身份，请检查网络或浏览器存储。" : "";
    if (seen.unsure) return paint();
    who = seen.who || who;
    const before = mine;
    const wasAway = away;
    team = seen.team || null;
    mine = seen.mine || null;
    away = seen.away || (seen.error ? wasAway : ""); // 想另选座位没选上，原来的座位还是在的
    if (mine) {
      heldBy = who === "account" ? seen.account : "";
      const isNew = before?.claim !== mine.claim;
      if (isNew) {
        notice = "";
        switching = manual = false;
      } else if (seatName(before) !== seatName(mine)) {
        notice = `座位有调整：你现在是「${seatName(mine)}」。请和说书人当面核对。`;
      }
      if (mine.memo !== undefined) takeMemo(mine.memo, isNew);
      mark = mine.mark;
      if (!settled && dirty) say(feedback, "有未保存的更改");
    } else if (away) {
      mark = undefined; // 回来时重新要一份笔记
      switching = false;
      notice = AWAY[away];
    } else if (before || !settled || wasAway) {
      heldBy = "";
      mark = undefined;
      switching = false;
      // 自己写的笔记还在：刚被移出时就在框里，重新打开页面时从服务器取回来。
      if (!memo.value && seen.was?.memo) memo.value = base = seen.was.memo;
      if (before || wasAway || seen.was) notice = ENDED[seen.was?.reason] || "这个座位已经不是你的了，请重新认领。";
    }
    settled = true;
    letters.offerTells(seen.tells);
    letters.take(mine ? seen.letters : undefined, mine?.claim, seen.asked);
    if (!oldServer) own.take(mine, data);
    votes.take(mine, data);
    void watchLeaving();
    if (!away) rememberRoom(invitation, mine ? seatName(mine) : "", heldBy);
    paint();
  }

  function paintSeats() {
    // 有人换过位置，之前选中的就不算数了：同一个号可能已经是别人。
    const free = data.board.players.filter((player) => !data.taken.includes(player.seat));
    const seats = JSON.stringify([data.layout, free.map((player) => [player.seat, player.name])]);
    if (seats !== shownSeats) {
      const chosen = shownSeats && JSON.parse(shownSeats)[0] === data.layout && select.value;
      const [name] = chosen ? JSON.parse(shownSeats)[1].filter(([seat]) => seat === Number(chosen)).map((item) => item[1]) : [];
      shownSeats = seats;
      select.replaceChildren(new Option(free.length ? "选择你的座位" : "没有空座位了", ""),
        ...free.map((player) => new Option(seatName(player), player.seat)));
      select.value = free.some((player) => player.seat === Number(chosen) && player.name === name) ? chosen : "";
    }
    find("claim").disabled = busy || !select.value;
  }

  function describeTeam() {
    const seat = team.seat ? `「${seatName(team)}」` : "";
    return {
      waiting: "说书人的页面还没连上。连上后会自动对上你在小队里的座位，请稍等。",
      taken: `你在小队里的座位是${seat}，已经被别人认领了。请说书人在「多人房间」里释放，释放后会自动入座。`,
      closed: `你在小队里的座位是${seat}。说书人已停止认领，请他重新开放，开放后会自动入座。`,
      gone: "说书人这一局里已经没有你在小队里的座位了，请和说书人确认。",
    }[team.status] || "";
  }

  function paint() {
    const closed = data?.open === false;
    const [number, name] = find("seat").children;
    find("seat").hidden = !mine;
    find("title").hidden = Boolean(mine);
    if (mine) {
      number.textContent = mine.seat + " 号";
      name.textContent = (mine.name || "（还没填名字）") + (mine.team ? " · 小队座位" : "");
    }
    const going = mine && data ? roomLeaving(leaving, data.board.players).join("\n") : "";
    say(find("leaving"), going);
    find("leaving").hidden = !going;
    const waiting = !mine && (Boolean(away) || ["waiting", "taken", "closed"].includes(team?.status));
    const reasons = [trouble, notice, !mine && team ? describeTeam() : "", !mine && closed && !team && !away && settled && !gone
      ? "说书人已停止认领座位，需要的话请当面找说书人。" : ""].filter(Boolean);
    const text = reasons.join("");
    say(find("notice"), text);
    find("notice").hidden = !text;

    const canSit = !mine && team?.status === "left" && !closed;
    if (canSit) find("sit").textContent = `坐回「${seatName(team)}」`;
    find("sit").hidden = !canSit;
    find("manual").hidden = !waiting || closed || manual;
    find("login").textContent = away === "other" ? "去换账号" : "去登录";
    find("login").hidden = !away;
    find("team").hidden = ["login", "sit", "manual"].every((name) => find(name).hidden);
    find("pick").hidden = !data || gone || closed || !settled || (mine ? !switching : waiting && !manual);
    find("claim").textContent = mine ? "换到这个座位" : "匿名认领座位";
    find("cancel").hidden = !mine;
    find("scope").textContent = away || (mine && who === "account") ? "，登录同一账号的设备都能打开" : "，仅限当前浏览器";
    if (data) paintSeats();

    notesOpen ||= Boolean(memo.value); // 框里写过东西，座位没了也留着
    find("notes").hidden = !mine && !notesOpen;
    find("save").hidden = !mine || gone;
    find("copy").hidden = Boolean(mine) && !gone;
    find("manage").hidden = !mine || oldServer || switching || gone;
    find("switch").hidden = closed;
    find("own-open").disabled = busy;
    buttons.forEach((button) => { if (button !== find("claim")) button.disabled = busy; });
  }

  // -------------------------------------------------------------------------------------------------
  // 按钮

  async function act(run, failure) {
    if (busy || stopped) return;
    busy = true;
    round += 1;
    if (mine) notice = ""; // 「座位有调整」之类的，看过了
    feedback.textContent = "正在处理…";
    paint();
    try {
      feedback.textContent = await run() || "";
    } catch (error) {
      if (error.message === "unavailable") close();
      else if (error.signedOut) feedback.textContent = "没有成功：账号已退出登录。重新登录后座位还在。";
      else feedback.textContent = error.status === 429 ? "这个网络下认领的人太多，请过一会儿再试。" : failure;
    } finally {
      busy = false;
      paint();
      if (isBehind()) schedule();
    }
  }

  const refused = {
    taken: "这个座位刚被别人认领，请换一个座位。",
    changed: "座位刚调整过，请核对后重新选择。",
    closed: "说书人已停止认领座位。",
  };
  const asMe = async (action, payload, create = false) => {
    if (mine && who === "account") {
      const account = await seatedAccount();
      return { ...await call(action, payload, null, account.request), account: account.id };
    }
    const token = await identity(key, create);
    if (!token) throw Error("identity");
    return { ...await call(action, payload, token), who: "guest" };
  };

  find("claim").onclick = () => {
    const seat = Number(select.value);
    const player = data?.board.players.find((item) => item.seat === seat);
    if (!player) return;
    return act(async () => {
      const seen = await asMe("claim", { seat, name: player.name || "", layout: data.layout || 0 }, true);
      apply(seen);
      if (seen.error) return refused[seen.error] || "认领失败，请重试。";
      return dirty ? "有未保存的更改" : "";
    }, "认领失败，请检查网络后重试。");
  };
  // 笔记变了没有通知，可能很久没看过了：存之前先看一眼。另一台设备存过别的就先提醒，再按一次才盖掉。
  async function isMemoOld() {
    if (!push.isOn()) return false;
    apply(await look());
    return notice === CHANGED;
  }
  find("save").onclick = () => {
    return act(async () => {
      if (await isMemoOld()) return "还没有保存。";
      const message = memo.value;
      const seen = await asMe("save", { memo: message });
      if (!seen.error) {
        dirty = memo.value !== message;
        base = message;
        writeDraft(invitation, dirty ? memo.value : null, base);
      }
      apply(seen);
      if (seen.error) return "没有保存：你已经不在这个座位上。内容还在上面，可以复制。";
      return dirty ? "仍有未保存的更改" : "已保存";
    }, "保存失败，内容仍在编辑框，请重试。");
  };
  find("leave").onclick = () => {
    find("manage").open = false;
    if (!mine || !confirm(`退出「${seatName(mine)}」？座位会空出来，别人可以认领。你的笔记会留着，在这台手机上重新认领后会带回来。`)) return;
    return act(async () => {
      if (await isMemoOld()) return "还没有退出。";
      const message = memo.value;
      const seen = await asMe("leave", { memo: message });
      dirty = memo.value !== message;
      base = message; // 和保存一样，服务器上现在是这一份
      writeDraft(invitation, dirty ? memo.value : null, base);
      apply(seen);
    }, "没有退出成功，请检查网络后重试。");
  };
  find("sit").onclick = () => act(async () => { apply(await look(true)); }, "没有成功，请检查网络后重试。");
  find("switch").onclick = () => {
    find("manage").open = false;
    if (!dirty) feedback.textContent = ""; // 之前那次「已保存」会挨着选座位，像是在说换座位
    switching = true;
    paint();
    select.focus();
  };
  find("cancel").onclick = () => { switching = false; paint(); };
  find("manual").onclick = () => { manual = true; paint(); select.focus(); };
  find("copy").onclick = async () => {
    if (await copyText(memo.value)) {
      feedback.textContent = "笔记已复制";
    } else {
      memo.focus();
      memo.select();
      feedback.textContent = "已选中，请手动复制";
    }
  };
  select.onchange = () => { find("claim").disabled = busy || !select.value; };
  memo.oninput = () => {
    dirty = true;
    writeDraft(invitation, memo.value, base);
    say(feedback, mine ? "有未保存的更改" : "");
  };

  // 点别处会收起来（见 board.css），按 Esc 也收起来，焦点回到按钮上。
  find("manage").onkeydown = ({ key: pressed }) => {
    if (pressed !== "Escape" || !find("manage").open) return;
    find("manage").open = false;
    controls.querySelector("[data-manage] summary").focus();
  };

  // -------------------------------------------------------------------------------------------------
  // 轮询

  function stop() {
    stopped = true;
    letters.stop();
    own.stop();
    votes.stop();
    push.stop();
    clearTimeout(timer);
    clearInterval(ticker);
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
  }
  function close() {
    stop();
    gone = true;
    status.textContent = "房间不存在或已关闭";
    notice = memo.value ? "这台手机上还留着你的笔记，需要的话请复制走。" : "";
    feedback.textContent = "";
    mine = team = null;
    away = "";
    letters.take();
    votes.take(null, data || {});
    // 云端的已经删了：留一份在本机，刷新后还能复制。
    if (memo.value) writeDraft(invitation, memo.value);
    forgetRoom(invitation);
    // A plain link: only the part after # differs, so the page has to load again to show the form.
    board.innerHTML = '<a class="secondary-link" href="/board">重新输入邀请码</a>';
    paint();
  }
  // Back in front of the player, or back online: ask at once. Hidden pages do not poll at all.
  function wake() {
    clearTimeout(timer);
    if (document.hidden) return letters.drop();
    delay = POLL_MS;
    refresh();
  }
  const drawBoard = (seen) => { board.innerHTML = seen.lobby ? renderLobby(seen, seen.mine) : renderBoard(seen.board, Date.now(), seen.floor?.ballot, seen.hands, seen.mine?.seat); };
  function paintStatus() {
    // 等候室就在下面，这里也写一遍：读屏软件只会念这一句。
    if (data && !gone && delay === POLL_MS) say(status, (data.lobby ? "等说书人开始 · " : "") + (!data.online ? "说书人暂时离线，显示上次状态" : push.isOn() ? "已连接，实时更新" : "已连接"));
  }
  /**
   * 切到后台时忘掉了身份和夜间信息，回来以后还没有一个能用的回答：之前发出的作废了，要马上再问。只看切走过没有，不看有没有内容，
   * 每台手机一样快。
   */
  const isBehind = () => used !== letters.drops();
  /** 下一次什么时候看。有通知时只隔很久核对一次；没有、断了、没看成，照旧隔几秒看一次。 */
  function schedule() {
    clearTimeout(timer);
    if (stopped || polling || document.hidden) return;
    const isVoting = votes.isVoting();
    timer = setTimeout(refresh, isBehind() && !busy && delay === POLL_MS ? 0 : !push.isOn() || delay > POLL_MS ? isVoting ? delay / 2 : delay // 正在举手时看得勤一倍
      : again ? POLL_MS / 2 : letters.owes() ? POLL_MS : Math.min(isVoting ? CHECK_VOTING_MS : CHECK_MS, Math.max(own.due() - Date.now(), POLL_MS)));
  }
  async function refresh() {
    if (stopped) return;
    if (polling) {
      again = true;
      return;
    }
    clearTimeout(timer);
    polling = true;
    again = busy; // 正在做别的，这次不看：做完再看
    const asked = round, drops = letters.drops();
    try {
      if (!busy) {
        const seen = await look();
        if (stopped) return;
        delay = POLL_MS;
        drawBoard(seen);
        if (asked === round) apply(seen);
        else again = true;
        paintStatus();
      }
    } catch (error) {
      if (stopped) return;
      if (error.message === "unavailable") return close();
      // 切走之前发出的，断了不算现在连不上：马上再问。
      if (drops === letters.drops()) {
        say(status, "连接中断，自动重试中");
        delay = Math.min(delay * 2, POLL_MAX_MS);
      }
    } finally { polling = false; }
    if (!stopped) schedule();
  }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  ticker = setInterval(() => {
    if (data?.board.end) drawBoard(data);
    // 在另一个标签页里登录、退出、换了账号：不会有通知，马上看一眼，只看一次。
    const now = readLogin();
    if (now === login) return;
    login = now;
    shown = ""; // 座位跟着账号来去，不是漏了通知
    if (push.isOn()) refresh();
  }, 1000);
  paint();
  refresh();
  return stop;
}
