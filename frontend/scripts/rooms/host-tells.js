// 说书人端：把座位表交给服务器（玩家建自己的对局用），和把夜间向导里「实际告知」的那段话发到玩家手机上。
// 同步、面板和请求的收发在 host.js，这里是其中只和这份迁移（room_notes_tells）有关的部分。
//
// 发出去的就是说书人在那一步看到的文字，加上第几夜；是哪个角色的哪一步、有没有中毒醉酒、「是X」标记都不发，服务器看到的步骤编号
// 也是随机取的。被瞒着的人（酒鬼、提线木偶 …）「装样子」的那一步和真有这个能力的人走一样的路：一样先选好、一样的说法。
// 具体原因只写在核对框和向导里（那都是说书人自己看的）；多人房间的面板旁边有给玩家扫的二维码，不写谁收到了几条。
import { isRoleNamed } from "../deduction/role-names.js";
import { markNewScreen } from "../double-tap.js";
import { getGameScriptName } from "../game-script.js";
import { isCustomRoleGame } from "../notes-claims.js";
import { getTravellerPlayers } from "../notes/notes-core.js";
import { findOverlayRole } from "../notes/notes-overlay-role.js";
import { getStepKey } from "../notes/notes-storyteller-guide-steps.js";
import { getRoleByLooseName } from "../notes/notes-storyteller-actions.js";
import { isScreenSettling, markScreenChange } from "../notes/notes-storyteller-tap-guard.js";
import { state } from "../state.js";
import { escapeHtml as html } from "../utils.js";
import { claimedBy, isNewer, seatName } from "./host-letters.js";
import { refreshPhoneLine, setPhoneTool } from "./status.js";

const TEXT_MAX = 300; // 和迁移里一样
const LOOK_MS = 4000; // 有发出去还没看的，隔这么久看一次
const IDLE_MS = 15000;
const CHECK_MS = 30000; // 收到、看过会有通知时，隔这么久核对一次
const WAIT_MAX_MS = 60000;
const DAY_MS = 24 * 60 * 60 * 1000;

const isTraveller = (role) => ["traveller", "traveler"].includes(role?.type);
const seatNumbers = (seats) => seats.map(({ seat }) => seat + " 号").join("、");
const seatNames = (seats) => seats.map(seatName).join("、");

// ---------------------------------------------------------------------------------------------------
// 座位表

/** 玩家建自己的对局要用、圆桌上又没有的：剧本和旅行者的角色（公开的）。座位和名字由服务器按圆桌给。 */
export function describeSetup(game) {
  const visitors = getTravellerPlayers(game);
  const residents = game.players.length - visitors.length;
  const isCustom = isCustomRoleGame(game);
  // 自选的角色和人数差不多：几乎就是谁在场，加上三个伪装、一两个被瞒着的人以为的角色。只说有这么个剧本，不把名单发给玩家。
  const isShort = isCustom && game.customRoleIds.length <= residents + 5;
  // 只有旅行者的角色是公开的。「真实身份」可能已经改成别的（学徒得到了爪牙的能力），那是秘密。
  const publicRole = (player) => [player.trueRole, player.claim].map((name) => name &&
    [getRoleByLooseName(name, game), ...state.roles.filter((role) => isRoleNamed(role, name))].find(isTraveller)).find(Boolean)?.id || "";
  return {
    match: game.id, residents,
    script: { mode: game.scriptMode, id: game.scriptId || "", name: game.scriptMode === "free" ? "" : getGameScriptName(game, state.scripts),
      ...(isShort ? { short: true } : {}), roles: isCustom && !isShort ? game.customRoleIds : [], fabled: game.fabledRoleIds || [] },
    travellers: Object.fromEntries(visitors.map((player) => [player.id, publicRole(player)])),
  };
}

// ---------------------------------------------------------------------------------------------------
// 发给谁

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * 这一步的话可能不是给这名玩家看的：能力写着恶魔会知道他、他选的人会得知什么，或者夜间提醒还要叫醒、告知别人（「唤醒洗脑师的目标」
 * 「唤醒那名玩家，告知他……」），或者变成别的角色的是别人（「那名玩家变成……」；自己也跟着变的「交换角色」不算）。看的是他以为的角色，
 * 所以被瞒着的人和真有这个能力的人一样。认错了也只是多选一次人；漏认的，核对框里还有「发给别人」。
 */
export function isForOthers({ role, isReal }, reminder) {
  if (isReal || /恶魔会?知道你是|爪牙会?得知你|选择[^。；：:]*[：:，]他(?:会?得知(?!他们)|们加入邪恶)/.test(role.ability || "")) return true;
  const text = String(reminder || "").trim();
  const name = [role.name, role.name.split(/[·（(:：*]/)[0].replace(/[^\p{L}\p{N}]/gu, "")].filter(Boolean).map(escapeRegex).join("|");
  // 「告知该玩家的阵营」「告知邪恶玩家的数量」说的是告诉他自己什么，不是告诉那名玩家。
  const them = "(?:(?:那名|那位|这名|这些|该名?|该角色的|原|被选中的|邪恶|另一名[^，。；]{0,8})玩家(?!的|和|与|数|人)|[恶惡]魔|爪牙)";
  if ([
    `(?:告知|告诉|展示给)给?(?:${them}|目标|他们(?!之外)|对方|所有(?:人|[^，。；]{0,6}玩家))`,
    `(?:向|对)(?:[^，。；]{1,12}玩家|[恶惡]魔|爪牙)[^，。；]{0,2}(?:展示|示意)`,
    `(?:${them}|选择玩家|提名者|之一的[^，。；]{0,4}玩家)会?(?:变成|变为|转变为)|玩家的角色变化|[恶惡]魔获得(?!的)`,
    "通知(?!他|她|它|你|玩家)",
    `(?:告知|告诉)[^，。；]{0,4}被(?:${name})选`,
    "之一会得知|(?:他|她)会(?:得知(?:此事|自己)|被告知)",
    "将(?:其|[^，。；]{0,8}玩家)[^，。；]{0,4}(?:唤醒|叫醒)|玩家(?:唤醒|叫醒)",
  ].some((wording) => new RegExp(wording).test(text))) return true;
  const isHim = new RegExp(`^(?:并|再|得知|标有|该|当前|每名|所有|的)*(?:他|她|它|你|自己|玩家(?:并|，|。|$)|${name})(?!们|两|的|和|与|及|、|选择的|选中的)|^并|^得知`);
  return [...text.matchAll(/(?:唤醒|叫醒)(?!时|后|前|顺序|的|过|直到|，|。|、|”|」|\s)/g)].some(({ index }) => {
    const rest = text.slice(index + 2).replace(/^[“「"[]+/, "");
    // 「该玩家」指前面说到的那一位；一开头就是，才是他自己。
    return rest.startsWith("该玩家") ? index > 0 : !isHim.test(rest);
  });
}

/**
 * step：向导里现在这一步 { key, item, reminder, text, isRewritten, isChanged }。seats：名单。claims：每次认领的情况（见 createTells）。
 * sent：这一步发过的 { slot, to }。返回：
 *   rows 可以选的 [{ seat, isOther, isUnsure, before, chosen }]，isOther 是收在「发给别人」里的；unclaimed 该给他看、却还没认领的；
 *   ask 要说书人自己选人
 */
export function planTell({ item, reminder, text, isChanged }, seats, claims, sent) {
  const wake = item.info ? item.info.wake || [] : [item.player.id];
  const ask = item.info ? !wake.length || item.info.isUndecided || item.info.isGone || isChanged : isForOthers(item, reminder);
  const isWanted = (seat) => wake.includes(seat.player);
  // 爪牙、恶魔信息要自己选的时候也只从他们里面选；别的步骤可能要给任何人看。
  const pool = ask && !(item.info && wake.length) ? seats : seats.filter(isWanted);
  const describe = (isOther) => (seat) => {
    const { sure, known, tells } = claims.get(seat.claim) || {};
    const told = sent?.to[seat.claim]?.text;
    const before = !sent || !tells?.has(sent.slot) ? "" : typeof told !== "string" ? "unsure" : told === text ? "same" : "other";
    const isUnsure = sure !== true && !known;
    return { seat, isOther, before, isUnsure, chosen: !ask && !isOther && !isUnsure && before !== "same" };
  };
  const claimed = seats.filter((seat) => seat.claim);
  return {
    ask, unclaimed: pool.filter((seat) => !seat.claim && isWanted(seat)),
    rows: [...claimed.filter((seat) => pool.includes(seat)).map(describe(false)),
      ...claimed.filter((seat) => !pool.includes(seat)).map(describe(true))],
  };
}

/** 手写或手改过的话里有玩家通常不该知道的：中毒、醉酒，或者收的人自己不知道的真实角色。自动带出来的不查。 */
export function mentionsSecret({ text, isRewritten }, players, game) {
  if (!isRewritten) return false;
  const covers = players.map((player) => player && findOverlayRole(player, (name) => getRoleByLooseName(name, game))?.name).filter(Boolean);
  return /中毒|醉酒/.test(text) || covers.some((name) => text.includes(name));
}

// ---------------------------------------------------------------------------------------------------
// 本机记着每一步发过什么：步骤 → { slot, to: { 认领: { text, seat, player, other } } }。text 是 null：发了，没等到回答，不知道手机上是
// 哪一版。other：特意发给这一步之外的人。不写进对局：那样按一次撤销，就会忘掉已经发出去的。房间关掉就没用了。

const recordKey = (invitation) => "notes-room-tells:" + invitation;
const unsaved = new Map(); // 本机存储满了，至少在这个页面里还认得

function readRecord(invitation) {
  if (unsaved.has(invitation)) return unsaved.get(invitation);
  try {
    const { steps } = JSON.parse(localStorage.getItem(recordKey(invitation))) || {};
    return steps && typeof steps === "object" ? steps : {};
  } catch {
    return {};
  }
}

function writeRecord(invitation, steps) {
  try {
    localStorage.setItem(recordKey(invitation), JSON.stringify({ at: Date.now(), steps }));
    unsaved.delete(invitation);
  } catch {
    unsaved.set(invitation, steps);
  }
}

/** 房间关了：这一间的忘掉，顺便清掉早已过期的。 */
export function forgetTells(invitation) {
  unsaved.delete(invitation);
  try {
    localStorage.removeItem(recordKey(invitation));
    const keys = Array.from({ length: Number(localStorage.length) || 0 }, (_, index) => localStorage.key(index));
    for (const key of keys.filter((item) => item?.startsWith(recordKey("")))) {
      if (!(JSON.parse(localStorage.getItem(key))?.at > Date.now() - 2 * DAY_MS)) localStorage.removeItem(key);
    }
  } catch { /* 下次再清 */ }
}

const newSlot = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

// ---------------------------------------------------------------------------------------------------
// 核对框

function openBox(className, content, closed) {
  const box = document.createElement("dialog");
  box.className = "notes-room room-send " + className;
  box.innerHTML = content;
  document.body.append(box);
  let isOpen = true;
  // 关掉就整个拿走：内容不留在页面里。
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    box.close();
    box.innerHTML = "";
    box.remove();
    markScreenChange(); // 连点两下「取消」，第二下不能落到向导的按钮上
    markNewScreen(); // 也不能落到面板的按钮上
    closed();
  };
  // 浏览器自己也会关：连按两次 Esc（安卓是返回），第二次不理会 oncancel 里的 preventDefault。
  box.onclose = close;
  box.showModal();
  markScreenChange(); // 连点两下，第二下不能算在新开的框上
  markNewScreen();
  return { box, close, isOpen: () => isOpen };
}

const BEFORE = { same: " · 已经发过同样的内容", other: " · 发过，内容不一样，会换成新的", unsure: " · 上次没有确认发成，会换成现在这段" };

function renderTell({ text }, number, plan) {
  const lines = plan.rows.map(({ seat, isUnsure, before, chosen }, index) => `<li><label class="room-send-row">
      <input type="checkbox" data-tell-item="${index}"${chosen ? " checked" : ""}>
      <span><b>${html(seatName(seat))}</b> <span class="room-send-by">${claimedBy(seat)}${BEFORE[before] || ""}</span></span></label>
      ${isUnsure ? '<p class="room-send-warn">认领的时候对不上是哪位玩家。请先当面看他的手机，几号和名字都对，再选上。</p>' : ""}</li>`);
  const [rows, others] = [false, true].map((isOther) => lines.filter((_, index) => plan.rows[index].isOther === isOther));
  return `<h2 tabindex="-1" autofocus>核对要发的内容</h2>
    <p>别让玩家看到这一页。确认后，下面这段话会照原样发到选中的手机上，标着「第 ${Number(number)} 夜」。看过的收不回记忆。</p>
    <blockquote class="room-tell-text">${html(text)}</blockquote>
    ${text.length > TEXT_MAX ? `<p class="room-send-warn">太长了：最多 ${TEXT_MAX} 个字，现在有 ${text.length} 个。请先缩短，或者用「大字展示」。</p>` : ""}
    <h3>发给谁</h3>
    ${plan.ask ? '<p class="room-send-warn">这一步的话不一定是给他本人看的。请选要收到它的人。</p>' : ""}
    <ul>${rows.join("")}</ul>
    ${others.length ? `<details><summary>发给别人</summary><p>这一步通常不给他们看，选之前再看一遍上面的内容。</p><ul>${others.join("")}</ul></details>` : ""}
    ${plan.unclaimed.length ? `<p>还没认领，请当面给他们看：${html(seatNames(plan.unclaimed))}</p>` : ""}
    <p class="room-send-warn" data-tell-secret hidden><label class="room-send-row"><input type="checkbox" data-tell-checked>
      <span>这段话你改过，里面有玩家通常不该知道的内容。看过了，就这样发。</span></label></p>
    <p>他的手机不会响也不会亮，要自己打开房间页看；锁着屏的，打开之后才收到。夜里看手机会露出亮光，可以等天亮后请所有人一起看。</p>
    <p role="status" data-letters-result></p>
    <div class="room-panel-end"><p id="room-tell-left" data-letters-left></p>
      <button type="button" class="is-main" data-letters-send aria-describedby="room-tell-left"></button>
      <button type="button" data-letters-cancel>取消</button></div>`;
}

/** send(选中的) 返回空就关掉，返回文字就留着并显示出来。正在发的时候被关掉了，要说的话交给 tell。 */
function openTell(step, number, plan, hasSecret, { send, tell, closed }) {
  let sending = false;
  const { box, close, isOpen } = openBox("room-tell", renderTell(step, number, plan), () => {
    if (sending) tell("夜间信息还没有确认发成，请回到那一步看一眼。");
    closed();
  });
  const [button, result, left, secret, checked] = ["letters-send", "letters-result", "letters-left", "tell-secret", "tell-checked"]
    .map((name) => box.querySelector(`[data-${name}]`));
  const chosen = () => plan.rows.filter((row) => row.chosen);
  const paint = () => {
    const rows = chosen();
    const isSecret = hasSecret(rows);
    secret.hidden = !isSecret;
    const count = rows.length;
    left.textContent = count && isSecret && !checked.checked ? "请先看一眼上面的提醒，勾上之后才能发。" : "";
    button.textContent = sending ? "正在发…" : count ? `确认，发给 ${count} 个座位` : "还没有选要发给谁";
    button.disabled = sending || !count || step.text.length > TEXT_MAX || (isSecret && !checked.checked);
  };
  box.onchange = ({ target }) => {
    const row = plan.rows[target.dataset.tellItem];
    if (row) row.chosen = target.checked;
    paint();
  };
  button.onclick = async () => {
    if (sending || button.disabled || isScreenSettling()) return;
    sending = true;
    result.textContent = "";
    paint();
    const problem = await send(chosen());
    sending = false;
    if (!isOpen()) return problem && tell("夜间信息有没发成的，请回到那一步看一眼。");
    if (!problem) return close();
    result.textContent = problem;
    paint();
  };
  // 正在发的时候不能关：关了就看不到发没发成。
  const cancel = box.querySelector("[data-letters-cancel]");
  cancel.onclick = () => { if (!sending) close(); };
  box.oncancel = (event) => {
    event.preventDefault();
    cancel.onclick();
  };
  paint();
  return close;
}

const LIST = `<h2 tabindex="-1" autofocus>夜间信息</h2>
  <p>别让玩家看到这一页：谁在夜里收到过东西也是秘密。每一步发了什么，在夜间向导里看。重新分配身份以后，请在这里把上一副牌的撤回。</p>
  <ul></ul>
  <p role="status" data-letters-result></p>
  <div class="room-panel-end"><button type="button" data-letters-cancel>收起</button></div>`;

function renderListRow(seat, tells) {
  const seen = [...tells.values()].filter((tell) => tell.seen).length;
  const name = html(seatName(seat));
  return `<li><div class="room-send-row"><span><b>${name}</b> <span class="room-send-by">${tells.size ? `${tells.size} 条，看过 ${seen} 条` : "没有"}</span></span>
    ${tells.size ? `<button type="button" data-tells-recall="${html(seat.claim)}" aria-label="全部撤回 ${name}">全部撤回</button>` : ""}</div></li>`;
}

// ---------------------------------------------------------------------------------------------------

/**
 * 一间房的座位表和夜间信息。room 由 host.js 给：
 *   call(函数名, 请求) 发请求；isMissing(error)；write(函数名, action, payload) 带上页面和递增的序号；invitation()；
 *   isActive() 这间房还开着；live() 正由这个页面同步；canSee() 笔记没遮着、还在这一局；seats() 名单；look() 重新看一眼名单；
 *   game()；isOutdated()；isPushed() 有变化会有通知，通知来了叫 look()；
 *   lost(error) 房间没了、登录退出这类由面板处理的，处理了返回 true
 */
export function createTells(room, gameId) {
  let missing = false; // 迁移还没执行：不写座位表，也没有「发到他手机」。刷新页面再重新试
  let written = "", writing = false, writeAt = 0, writeWait = LOOK_MS;
  // 每次认领的情况：claim → { sure, known, tells: Map(slot → { got, seen }) }。座位表写成过一次才有入口。
  let claims = null;
  let isKnown = false;   // 读到过名单：之前不能说「不在他手机上了」
  let looked = 0, wait = 0, issued = 0, applied = 0, writes = 0;
  let rang = 0;          // 来过几次通知
  let at = "";           // 向导现在画着的是哪一步
  let muted = false;     // 房间没了、登录退出：面板会说，这里不再说
  let notice = null;   // 上次做完说的话 { id, text }，写在那一步下面
  let close = null;    // 开着的框
  let list = null;     // 「夜间信息」那个框
  let busy = false;

  const canUse = () => !missing && Boolean(claims) && room.canSee() && room.live();
  const stepId = (key) => `${room.game().phaseNumber}|${key}`;
  const record = () => readRecord(room.invitation());
  const isOnScreen = () => Boolean(document.querySelector?.("[data-guide-phone]"));

  function drop(error) {
    missing = true;
    claims = null;
    error.isTellsMissing = true;
  }

  /** 座位表变了就再写一次。没写成不影响同步，过一会儿再试。 */
  async function writeSetup() {
    if (missing || writing || Date.now() < writeAt) return;
    const setup = describeSetup(room.game());
    const json = JSON.stringify(setup);
    if (json === written) return;
    writing = true;
    const later = () => {
      writeAt = Date.now() + writeWait;
      writeWait = Math.min(writeWait * 2, WAIT_MAX_MS);
    };
    try {
      const answer = await room.write("room_setup", "write", setup);
      if (answer.saved) {
        written = json;
        writeWait = LOOK_MS;
        claims ||= new Map();
      } else later(); // 让给了别的页面，或者有更新的已经写进去了
    } catch (error) {
      if (room.isMissing(error)) drop(error);
      else later();
    } finally {
      writing = false;
      refresh();
    }
  }

  /** isWrite：发送和撤回。这时不顺带看名单（见 watch），晚回来的旧名单盖不掉它们的回答；之后马上再看一眼。 */
  async function ask(run, isWrite = false) {
    const ticket = ++issued, heard = rang;
    writes += Number(isWrite);
    try {
      const answer = await run();
      if (answer.claims && ticket > applied && room.isActive()) {
        applied = ticket;
        looked = isWrite || heard !== rang ? 0 : Date.now(); // 等回答的时候又响了：这份可能是之前的
        wait = 0;
        isKnown = true;
        const before = claims;
        claims = new Map(answer.claims.map(({ claim, sure, known, tells }) => [claim, { sure, known, tells: new Map(tells.map((tell) => [tell.slot, tell])) }]));
        if ([...claims].some(([claim, { tells }]) => [...tells].some(([slot, tell]) => isNewer(before?.get(claim)?.tells.get(slot), tell)))) room.unheard();
      }
      return answer;
    } catch (error) {
      if (room.isMissing(error)) drop(error);
      throw error;
    } finally {
      writes -= Number(isWrite);
    }
  }
  const look = () => ask(() => room.call("room_tell", { action: "list", invitation: room.invitation(), payload: {} }));

  /** 向导或那个框开着的时候顺带看一眼：手机收到没有、看了没有。 */
  async function watch() {
    if (!canUse() || writes || !(list || isOnScreen())) return;
    const isWaiting = [...claims.values()].some(({ tells }) => [...tells.values()].some((tell) => !tell.seen));
    if (Date.now() - looked < Math.max(wait, room.isPushed() ? CHECK_MS : isWaiting ? LOOK_MS : IDLE_MS)) return;
    looked = Date.now();
    try { await look(); }
    catch { wait = Math.min(Math.max(wait, LOOK_MS) * 2, WAIT_MAX_MS); }
    refresh();
  }

  function refresh() {
    if (!room.isActive()) return;
    if (!canUse()) close?.();
    list?.();
    refreshPhoneLine();
  }

  const isThere = (sent, claim) => Boolean(sent && claims.get(claim)?.tells.has(sent.slot));

  /** 这一步发过之后的情况，都从现在的名单推出来，不靠当时说过的话：走开再回来、刷新之后还在。 */
  function describeSent(sent, plan, seats, text) {
    const mine = plan.rows.filter((row) => !row.isOther).map(({ seat }) => seat);
    const there = seats.filter((seat) => isThere(sent, seat.claim));
    const told = (seat) => sent.to[seat.claim]?.text;
    const states = there.map((seat) => {
      const tell = claims.get(seat.claim).tells.get(sent.slot);
      return `${seat.seat} 号（${tell.seen ? "已看" : tell.got ? "已收到，还没看" : "手机还没收到"}${
        typeof told(seat) !== "string" ? "，上次没有确认发成，不确定是哪一版" : plan.ask && told(seat) !== text ? "，和现在写的不是同一段" : ""}）`;
    });
    // 要说书人自己选人的步骤，本来就可能对几个人说不同的话。
    const changed = plan.ask ? [] : there.filter((seat) => mine.includes(seat) && typeof told(seat) === "string" && told(seat) !== text);
    // 魔典改过，现在不该给他看了；特意选「发给别人」的不算。
    const stale = plan.ask ? [] : there.filter((seat) => !mine.includes(seat) && !sent.to[seat.claim]?.other);
    // 发过之后他退出、换了座位，或者说书人释放了：内容跟着没了。
    const holds = new Set(there.map(({ player }) => player));
    const gone = Object.entries(sent.to).filter(([claim, to]) => typeof to.text === "string" && !isThere(sent, claim) && !holds.has(to.player))
      .map(([, to]) => ({ ...to, seat: seats.find(({ player }) => player === to.player)?.seat ?? to.seat }));
    const missed = plan.ask ? [] : mine.filter((seat) => !there.includes(seat) && !gone.some(({ player }) => player === seat.player));
    return { there, stale, words: [
      states.length ? `已发给 ${states.join("、")}。` : "",
      changed.length ? `发出后改过，还没重发：${seatNumbers(changed)}。` : "",
      stale.length ? `${seatNumbers(stale)}现在不在这一步里，手机上还是之前发的。` : "",
      gone.length ? `${seatNumbers(gone)}发过，但已经不在他手机上了，需要的话再发一次。` : "",
      missed.length ? `${seatNumbers(missed)}已认领，还没发。` : "",
    ].join("") };
  }

  // 向导里「大字展示」下面的那一行。那是说书人自己看的，可以写几号。
  function line({ item, reminder, text, isChanged }) {
    const id = at = stepId(getStepKey(item));
    const seats = room.seats();
    if (!canUse() || !seats.some((seat) => seat.claim)) return "";
    const sent = record()[id];
    const plan = planTell({ item, reminder, text, isChanged }, seats, claims, sent);
    const hasOwn = plan.rows.some((row) => !row.isOther);
    const { there, stale, words } = !sent ? { there: [], stale: [], words: "" }
      : isKnown ? describeSent(sent, plan, seats, text) : { there: [], stale: [], words: "正在看手机收到没有…" };
    const said = [words, plan.unclaimed.length ? `${seatNumbers(plan.unclaimed)}还没认领座位，请当面给他看。` : "", notice?.id === id ? notice.text : ""].join("");
    const button = (action, label) => `<button type="button" class="secondary-link" data-notes-action="guide-${action}">${label}</button>`;
    return (hasOwn || there.length ? button("phone", there.length ? "再发到手机" : item.info || plan.ask ? "发到他们手机" : "发到他手机") : "") +
      (there.length ? button("phone-recall", there.length > 1 ? "全部撤回" : "撤回") : "") +
      (stale.length && stale.length < there.length ? button("phone-drop", `只撤回 ${seatNumbers(stale)}`) : "") +
      (said ? `<p role="status">${html(said)}</p>` : "");
  }

  const say = (id, text) => {
    notice = { id, text };
    refresh();
  };
  const FAILED = "没有成功，请检查网络后重试。";
  const refused = (answer) => (answer.superseded ? "这个房间已经由另一个页面同步，请到那边操作，或者在「多人房间」里先选「改由本页同步」。"
    : answer.stale ? "在这之后已经发过或撤回过别的，这一次没有写入。请看现在的情况，需要的话再来一次。" : "");

  /** 点了一个按钮：同时只做一件。id：说给哪一步听。 */
  async function work(id, run) {
    if (busy || !canUse()) return;
    busy = true;
    say(id, "正在处理…");
    try {
      say(id, await run() || "");
    } catch (error) {
      if (!room.lost(error)) say(id, error.isTellsMissing ? "这个功能现在用不了。" : FAILED);
    } finally { busy = false; }
  }

  // 先看一眼最新的名单再核对。真正发出去时服务器还会再对一遍：核对过的那个人已经不在那次认领上，就不发给他。
  const check = (step) => {
    const id = stepId(getStepKey(step.item));
    const number = room.game().phaseNumber;
    return work(id, async () => {
      await Promise.all([room.look(), look()]);
      if (!canUse()) return "";
      // 等的时候说书人已经走到下一步，或者正举着「大字展示」给别人看：不能这时弹出来。
      if (at !== id || !isOnScreen() || document.querySelector("dialog[open]")) return "刚才没有打开核对框，请再点一次。";
      if (room.isOutdated()) return "另一个页面改过这份笔记，本页不是最新的。请刷新页面再发。";
      const plan = planTell(step, room.seats(), claims, record()[id]);
      if (!plan.rows.length) return "";
      const players = new Map(room.game().players.map((player) => [player.id, player]));
      close = openTell(step, number, plan, (rows) => mentionsSecret(step, rows.map(({ seat }) => players.get(seat.player)), room.game()), {
        send: (rows) => send(id, step, number, rows, plan),
        tell: (text) => { if (room.isActive() && !muted) window.alert(text); },
        closed: () => { close = null; },
      });
      return "";
    });
  };

  async function send(id, step, number, rows, plan) {
    if (!canUse()) return "没有发：笔记现在是遮着的，或者已经不由这个页面同步。";
    if (room.isOutdated()) return "没有发：另一个页面改过这份笔记，本页不是最新的。请刷新页面再发。";
    // 每次都重新读、只改这一步的：等回答的时候，别的步骤可能也发过。
    const update = (change) => {
      const steps = record();
      if (steps[id]?.slot !== slot) return; // 已经撤回了
      change(steps[id].to);
      writeRecord(room.invitation(), steps);
    };
    const steps = record();
    const { slot, to } = steps[id] ||= { slot: newSlot(), to: {} };
    const before = { ...to };
    // 没等到回答也可能已经发到了：先记下编号和「不确定」，之后认得出来，重发也不会多出一条。
    for (const { seat, isOther } of rows) to[seat.claim] = { text: null, seat: seat.seat, player: seat.player, ...(isOther && { other: true }) };
    writeRecord(room.invitation(), steps);
    /** 肯定没写进去的，还是原来的样子。 */
    const undo = (seats) => update((now) => {
      for (const { claim } of seats) {
        if (before[claim]) now[claim] = before[claim];
        else delete now[claim];
      }
    });
    const all = rows.map(({ seat }) => seat);
    let answer;
    try {
      answer = await ask(() => room.write("room_tell", "send", { slot, day: false, number, text: step.text,
        to: all.map(({ claim, player }) => ({ claim, player })) }), true);
    } catch (error) {
      if (room.lost(error)) return "";
      if (!error.isTellsMissing) return "没有确认发成，请检查网络后再发一次。";
      undo(all);
      return "这个功能现在用不了，没有发出去。";
    }
    const problem = refused(answer);
    if (problem) {
      undo(all);
      return "没有发：" + problem;
    }
    const [left, full] = [answer.refused, answer.full].map((missed) => all.filter(({ claim }) => missed.includes(claim)));
    undo([...left, ...full]);
    const done = all.filter((seat) => !left.includes(seat) && !full.includes(seat));
    update((now) => {
      for (const { claim } of done) now[claim] = { ...now[claim], text: step.text };
      // 他之前那次认领已经不在了，现在这次收到了：旧的不用再记。
      for (const [claim, { player }] of Object.entries(now)) {
        if (!claims?.has(claim) && done.some((seat) => seat.player === player && seat.claim !== claim)) delete now[claim];
      }
    });
    // 已认领、该收到却没发成的，要让说书人知道是几号。没选的由 describeSent 一直写着。
    say(id, [
      left.length ? `${seatNumbers(left)}没有发成：刚才那个人已经不在这个座位上了，请核对后重发。` : "",
      full.length ? `${seatNumbers(full)}没有发成：他手机上已经有 30 条，请在「多人房间」的「夜间信息」里先撤回旧的。` : "",
    ].join(""));
    if ((left.length || full.length) && !(at === id && isOnScreen())) window.alert("夜间信息有没发成的，请回到那一步看一眼。");
    return "";
  }

  const describeRecalled = ({ recalled, watched }) => (!recalled ? "没有可以撤回的内容。"
    : "已撤回，手机上看不到了。" + (watched ? "撤回之前已经有人看过。" : "撤回之前没有看过的记录。"));

  /** onlyStale：只撤回现在不该看到这一步的人。 */
  function recallStep({ item, reminder, text, isChanged }, onlyStale) {
    const id = stepId(getStepKey(item));
    const sent = record()[id];
    if (!sent || busy || !canUse()) return;
    const { slot } = sent;
    const { stale } = describeSent(sent, planTell({ item, reminder, text, isChanged }, room.seats(), claims, sent), room.seats(), text);
    if (onlyStale && !stale.length) return;
    if (!window.confirm(`撤回${onlyStale ? `发给 ${seatNumbers(stale)}` : "这一步发到手机上"}的内容？手机上马上就看不到了，但已经看过的，记住的收不回来。`)) return;
    void work(id, async () => {
      const total = { recalled: 0, watched: 0 };
      for (const claim of onlyStale ? stale.map((seat) => seat.claim) : [""]) {
        const answer = await ask(() => room.write("room_tell", "recall", { slot, ...(claim && { claim }) }), true);
        if (refused(answer)) return "没有撤回：" + refused(answer);
        total.recalled += answer.recalled;
        total.watched += answer.watched;
        const steps = record();
        if (claim) delete steps[id]?.to[claim];
        else delete steps[id];
        writeRecord(room.invitation(), steps);
      }
      return describeRecalled(total);
    });
  }

  /** 面板上的「夜间信息」：按座位看几条、看没看，整座撤回。 */
  function openList() {
    if (!canUse() || close) return;
    const opened = openBox("room-tells", LIST, () => { close = list = null; });
    close = opened.close;
    const { box } = opened;
    const ul = box.querySelector("ul");
    const result = box.querySelector("[data-letters-result]");
    let shown = "";
    list = () => {
      const rows = room.seats().filter((seat) => seat.claim).map((seat) => renderListRow(seat, claims.get(seat.claim)?.tells || new Map())).join("");
      if (rows !== shown) ul.innerHTML = shown = rows;
    };
    box.querySelector("[data-letters-cancel]").onclick = opened.close;
    ul.onclick = async ({ target }) => {
      const claim = target.closest("[data-tells-recall]")?.dataset.tellsRecall;
      const seat = claim && room.seats().find((item) => item.claim === claim);
      if (!seat || busy || !window.confirm(`撤回发给「${seatName(seat)}」的全部夜间信息？身份不受影响。已经看过的，记住的收不回来。`)) return;
      busy = true;
      result.textContent = "正在处理…";
      try {
        const answer = await ask(() => room.write("room_tell", "recall", { claim }), true);
        const problem = refused(answer);
        if (!problem) {
          const steps = record();
          for (const step of Object.values(steps)) delete step.to[claim];
          writeRecord(room.invitation(), steps);
        }
        result.textContent = problem ? "没有撤回：" + problem : describeRecalled(answer);
      } catch (error) {
        if (!room.lost(error)) result.textContent = FAILED;
      } finally {
        busy = false;
        refresh();
      }
    };
    list();
    void look().then(refresh, () => {});
  }

  const tool = { gameId, line, act: (action, step) => (action === "send" ? void check(step) : recallStep(step, action === "drop")) };
  setPhoneTool(tool);

  return {
    openList,
    canList: () => canUse() && room.seats().some((seat) => seat.claim),
    /** 每次同步成功之后。 */
    async synced() {
      await writeSetup();
      await watch();
    },
    /** 换到这个页面来同步了：别的页面写过的可能不一样，再写一次。 */
    reopened() { written = ""; },
    refresh,
    /** 有变化了，下一轮就看一眼。没看成的照旧隔一会儿再试。 */
    look() {
      rang += 1;
      if (!wait) looked = 0;
    },
    /** isSilent：面板另外会说原因。 */
    stop(isSilent) {
      muted = Boolean(isSilent);
      close?.();
      setPhoneTool(null, tool);
    },
  };
}
