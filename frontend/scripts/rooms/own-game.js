// 用房间里的座位表建、打开、更新玩家自己的对局。手机页面（guest-own.js）把座位表放在 state.pendingRoomGame 里再打开 /notes，
// routes/notes.js 按需加载这个文件。
//
// 对局的 id 是 "seat-" 加上房间那一局的编号（小队对局是 seat-team-<场次>），玩家的 id 就是座位表里的 key：同一局、同一个人
// 每次都一样，所以再点一次能找到原来那一局，换座改名能对上人，换设备、导出再导入之后也一样。不用给对局加字段。
// 说书人自己那一局是另一个 id，两份互不影响。
import { flushNotesState, getNotesDeletedGameIds, getNotesSpaceId, getNotesSpaceToken, getNotesSyncMetadata, getNotesUnreadableIds, createGameFromSetup, isNotesOutdated, protectedGameIds, saveNotesState } from "../notes-state.js";
import { isRoleNamed } from "../deduction/role-names.js";
import { findCatalogRole, isTravellerRole } from "../notes-claims.js";
import { addClaim } from "../notes/notes-claim-history.js";
import { getCloudState, syncNow } from "../notes/notes-cloud.js";
import { getTravellerPlayers, isOwnSeat, isTravellerPlayer } from "../notes/notes-core.js";
import { moveSeats, openGameById, seatTraveller } from "../notes/notes-game-actions.js";
import { finishPlayerEdit } from "../notes/notes-player-actions.js";
import { renderNotesPage } from "../notes/notes-shell.js";
import { announceAchievements } from "../achievements/notify.js";
import { state } from "../state.js";
import { escapeHtml as html } from "../utils.js";
import { layoutOf } from "./guest-own.js";
import { readOwnGame, rememberOwnGame } from "./guest-store.js";

const SYNC_MS = 4000; // 新建之前最多等云同步这么久：另一台设备上可能已经建过
const IDENTITY = "我的身份：";
const OUT_OF_DATE = "本机笔记没有安全保存，或者在别的页面里改过。请先刷新对局页，再回到房间点一次。";
const NO_IDENTITY = "没有填上身份：说书人还没有发，或者你还没看过。在房间里看过以后，再点「打开我的对局」就能补上。";
const OTHER_ACCOUNT = "登录的账号变了，没有建对局。请回到房间再点一次。";

const seatName = ({ seat, name }) => seat + " 号" + (name ? " · " + name : "");
const isOnNotes = () => /^\/notes\/?$/.test(window.location.pathname);
const roleById = (id) => state.roles.find((role) => role.id === id) || null;
const travellerRole = (id) => [roleById(id)].find(isTravellerRole) || null;

/** 是不是用这间房建的对局的 id。后面的 -2、-3 是重新建的。 */
const isOwnId = (id, setup) => id.startsWith("seat-" + setup.game) && /^(-\d+)?$/.test(id.slice(5 + setup.game.length));
const selfOf = (game) => game.players.find((player) => isOwnSeat(player, game));

/** 用这间房建的那一局。id 是这个浏览器记着的，没有时先找「自己」和现在的座位是同一个人的。 */
export function findOwnGame(games, setup, id = "") {
  const own = games.filter((game) => game.mode !== "storyteller" && isOwnId(game.id, setup));
  return own.find((game) => game.id === id) || own.find((game) => selfOf(game)?.id === setup.mine) || own[0] || null;
}

/** 账号里删过的，本机的删除记录同步完就清掉了，云端还记着：用回那个 id 会变成一次冲突。 */
function unusedId(setup) {
  const { bases, conflicts } = getNotesSyncMetadata();
  const used = new Set([...state.notes.games.map((game) => game.id), ...protectedGameIds(), ...getNotesDeletedGameIds(), ...Object.keys(bases || {}), ...Object.keys(conflicts || {})]);
  const base = "seat-" + setup.game;
  let id = base;
  for (let count = 2; used.has(id); count += 1) id = `${base}-${count}`;
  return id;
}

/** 座位表能不能用：普通玩家坐 1 到 N，后面是旅行者，和对局里的排法一样。 */
function isSound({ players, mine }) {
  const residents = players.filter(({ traveller }) => !traveller).length;
  return residents >= 5 && residents <= 15 && players.some(({ key }) => key === mine) &&
    players.every(({ seat, traveller }, index) => seat === index + 1 && Boolean(traveller) === index >= residents);
}

const hasIdentity = (player) => Boolean(player.extraInfo.includes(IDENTITY) ||
  (isTravellerPlayer(player) ? player.alignment !== "unknown" : player.claim));

/**
 * 把说书人发来的身份写在自己的座位上。善良的写成自称身份，能接着填它的技能记录；邪恶的不能这样写：那一栏是对大家说的，
 * 推理也按它算，所以记在补充信息里。也不替他标「坏」：圆桌图上远远就看得到。
 */
function writeIdentity(game, player, { name, type, alignment }) {
  const isPublic = type === "traveller";
  if (isPublic && player.claim !== name) addClaim(game, player, name);
  if (alignment === "good") player.alignment = alignment;
  if (alignment === "evil" || !["townsfolk", "outsider", "traveller"].includes(type)) {
    player.extraInfo = [`${IDENTITY}${name}${{ good: "（善良）", evil: "（邪恶）" }[alignment] || ""}`, player.extraInfo].filter(Boolean).join("\n");
  } else if (!isPublic) {
    addClaim(game, player, name);
  }
}

/** 建一局，还没有放进笔记里。missed：没能带过来的，要告诉玩家。 */
export function buildOwnGame({ setup, role, phase }) {
  const { script, players, mine } = setup;
  const residents = players.filter(({ traveller }) => !traveller);
  const known = state.scripts.find((item) => item.id === script.id);
  // 自定义名单短得几乎就是在场角色，说书人那边没有发：按不限剧本建。
  const scriptMode = script.short ? "free" : script.mode;
  const name = known?.name || script.name || "";
  const game = createGameFromSetup({
    title: `${name || "房间对局"} · ${new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}`,
    scriptMode, scriptId: known?.id || "", scriptName: name, mode: "player", playerCount: residents.length,
    customRoleIds: script.roles, fabledRoleIds: script.fabled,
  });
  // 建局会按名字找相近的剧本：没有这一个时，不能悄悄换成「…v8」。
  if (scriptMode === "script") Object.assign(game, { scriptId: known?.id || "", scriptName: name });
  if (phase) Object.assign(game, phase);
  game.players.forEach((player, index) => {
    player.id = residents[index].key;
    player.name = residents[index].name;
  });
  for (const { key, name: called, role: id } of players.slice(residents.length)) seatTraveller(game, travellerRole(id), { id: key, name: called });
  game.selfSeat = players.find(({ key }) => key === mine).seat;
  if (role) writeIdentity(game, game.players.find((player) => player.id === mine), role);

  const missed = [];
  if (scriptMode === "script" && !game.scriptId) missed.push(`这台设备的资料里没有「${name || "说书人用的剧本"}」，角色列表是空的。`);
  const lost = (scriptMode === "custom" ? script.roles.length - game.customRoleIds.length : 0) + script.fabled.length - game.fabledRoleIds.length;
  if (lost > 0) missed.push(`名单里有 ${lost} 个角色这台设备的资料里没有，没有带过来。`);
  if (missed.length) missed.push("刷新页面更新资料后，可以在对局里手动补上。");
  return { game, missed };
}

/**
 * 和现在的座位表差在哪里。problem：对不上，不能改。renamed：要不要看名字。role：要不要问身份。
 * 手动加的旅行者没有房间里的 key，按角色对上，不会加两次；离场的旅行者只提醒，不替玩家删。
 */
export function planUpdate(game, setup, { renamed = false, role = null } = {}) {
  const residents = setup.players.filter(({ traveller }) => !traveller);
  const here = new Map(game.players.map((player) => [player.id, player]));
  if (residents.length !== game.playerCount || residents.some(({ key }) => !here.has(key) || isTravellerPlayer(here.get(key)))) {
    return { problem: "这一局的玩家和房间里的对不上，没有改动。" };
  }
  const keys = new Set(setup.players.map(({ key }) => key));
  const spare = getTravellerPlayers(game).filter((player) => !keys.has(player.id));
  const joined = [];
  const pairs = setup.players.map((seat) => {
    let player = here.get(seat.key);
    if (!player) {
      const role = travellerRole(seat.role);
      const index = spare.findIndex((item) => [item.claim, item.trueRole].some((name) => isRoleNamed(role, name)));
      if (index >= 0) [player] = spare.splice(index, 1);
      else joined.push(seat);
    }
    return { seat, player, id: player?.id || seat.key };
  });
  const seats = new Map(pairs.map(({ id, seat }) => [id, seat.seat]));
  spare.forEach((player, index) => seats.set(player.id, setup.players.length + index + 1));
  const me = pairs.find(({ seat }) => seat.key === setup.mine);
  const self = selfOf(game);
  return {
    seats, joined, self: me.id,
    moved: game.players.filter((player) => seats.get(player.id) !== player.seat).map((player) => ({ player, to: seats.get(player.id) })),
    isOther: me.id !== self?.id ? me.seat : null,
    left: me.id !== self?.id && self?.extraInfo.includes(IDENTITY) ? self : null, // 原来的座位上还写着「我的身份」
    names: renamed ? pairs.filter(({ player, seat }) => player && seat.name && seat.name !== player.name).map(({ player, seat }) => ({ id: player.id, from: player.name, to: seat.name, seat: seat.seat })) : [],
    role: role && !(me.player && hasIdentity(me.player)) ? role : null,
    gone: spare.filter(({ id }) => /^[0-9a-f]{32}$/.test(id)),
  };
}

export const isUpToDate = ({ joined, moved, isOther, names, role }) => !joined.length && !moved.length && !isOther && !names.length && !role;

/** names：要改名字的玩家 id。一次改完，页面上按一次撤销就全部退回。 */
export function applyUpdate(game, plan, { names, withRole }) {
  for (const { key, name, role, seat } of plan.joined) seatTraveller(game, travellerRole(role), { id: key, name, seat });
  moveSeats(game, plan.seats);
  game.selfSeat = plan.seats.get(plan.self);
  for (const { id, to } of plan.names) if (names.has(id)) game.players.find((player) => player.id === id).name = to;
  if (plan.role && withRole) writeIdentity(game, game.players.find((player) => player.id === plan.self), plan.role);
}

// ---------------------------------------------------------------------------------------------------
// 页面

let closeBox = () => {};

function openBox(content) {
  closeBox();
  const box = document.createElement("dialog");
  box.className = "notes-room room-own-box";
  box.innerHTML = content;
  document.body.append(box);
  const close = () => {
    closeBox = () => {};
    window.removeEventListener("popstate", close);
    box.onclose = null;
    box.close();
    box.remove();
  };
  closeBox = close;
  // 按了返回，或者浏览器自己关掉的。
  window.addEventListener("popstate", close);
  box.onclose = close;
  box.showModal();
  return box;
}

const list = (items) => `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;

function describe(plan) {
  const { joined, moved, isOther, left, names, role, gone } = plan;
  const isNews = isUpToDate(plan); // 没有能替他改的，只是告诉一声
  const check = (name, text) => `<label class="room-send-row"><input type="checkbox" ${name} checked><span>${text}</span></label>`;
  return `<h2 tabindex="-1" autofocus>更新我的对局</h2>
    ${isNews ? "" : "<p>房间里和这一局不一样的地方。你记过的内容会跟着人走，更新后可以按「撤销」退回。</p>"}
    ${isOther ? `<p>你现在是<b>${html(seatName(isOther))}</b></p>` : ""}
    ${left ? `<p>原来的座位（${html(seatName(left))}）的补充信息里还写着「我的身份」，不是他的话，请在对局里自己删掉。</p>` : ""}
    ${moved.length ? `<h3>座位</h3>${list(moved.map(({ player, to }) => `${html(seatName(player))} → <b>${to} 号</b>`))}` : ""}
    ${joined.length ? `<h3>新来的旅行者</h3>${list(joined.map((seat) => html(seatName(seat) + (travellerRole(seat.role) ? " · " + travellerRole(seat.role).name : ""))))}` : ""}
    ${names.length ? `<h3>名字</h3>${list(names.map(({ id, from, to, seat }) => check(`data-own-name="${html(id)}"`, `${seat} 号：${html(from || "（没填）")} → <b>${html(to)}</b>`)))}` : ""}
    ${role ? `<h3>身份</h3>${check("data-own-role", "填上说书人发给我的身份（会直接写在对局页上，看的时候留意旁边的人）")}` : ""}
    ${gone.length ? `<p>${html(gone.map(seatName).join("、"))}已经不在房间里了。要从这一局移走的话，请在对局里自己移除。</p>` : ""}
    ${isNews ? '<button type="button" class="primary-link" data-own-cancel>知道了</button>' : `<button type="button" class="primary-link" data-own-update>更新</button>
    <button type="button" data-own-cancel>先不改</button>`}`;
}

function offerUpdate(game, pending) {
  const { invitation, space, setup } = pending;
  const found = readOwnGame(invitation);
  const own = found?.id === game.id && found.space === space ? found : null;
  const layout = layoutOf(setup);
  const asked = own?.role === setup.mine; // 换了一次认领，收到的是另一个身份，要重新问
  const given = pending.role && typeof pending.role === "object" ? pending.role : null;
  const options = { renamed: pending.renamed || !own, role: asked ? null : given };
  const remember = (more) => rememberOwnGame(invitation, { id: game.id, space, layout, role: asked || pending.role ? setup.mine : "", ...more });
  const plan = planUpdate(game, setup, options);
  if (plan.problem) return window.alert(plan.problem);
  const isSame = own?.layout === layout; // 座位表没有变过：有意记得和房间里不一样的，回绝过一次就不再问
  const isNews = isUpToDate(plan);
  if (isNews && (isSame || !plan.gone.length)) return remember({ kept: own?.kept });
  if (isSame && own.kept && !plan.role) return;

  const token = getNotesSpaceToken();
  const box = openBox(describe(plan));
  box.querySelector("[data-own-cancel]").onclick = () => {
    closeBox();
    remember(isNews ? {} : { layout: own?.layout || "", kept: isSame });
  };
  if (!isNews) box.querySelector("[data-own-update]").onclick = () => {
    const names = new Set([...box.querySelectorAll("[data-own-name]")].filter((input) => input.checked).map((input) => input.dataset.ownName));
    const withRole = Boolean(box.querySelector("[data-own-role]")?.checked);
    closeBox();
    // 开着框的时候云同步可能换掉了这一局：按现在的重新算一遍。
    const now = state.notes.games.find((item) => item.id === game.id);
    if (!now || token !== getNotesSpaceToken() || state.notes.activeGameId !== game.id) return window.alert("对局刚刚有变化，没有更新。请回到房间再点一次。");
    const latest = planUpdate(now, setup, options);
    if (latest.problem) return window.alert(latest.problem);
    if (isNotesOutdated()) return window.alert(OUT_OF_DATE);
    applyUpdate(now, latest, { names, withRole });
    const isSaved = saveNotesState({ immediate: true });
    if (isSaved) remember();
    renderNotesPage();
    if (!isSaved) window.alert("更新没有存下来：本机存储可能满了。请先按页面上的提示处理，再回到房间点一次。");
  };
}

/** 同一个账号里有没有说书人自己的那一局。编号是由它的 id 算出来的（迁移 room_notes_tells）。 */
async function isHosting(setup) {
  const hosted = state.notes.games.filter((game) => game.mode === "storyteller");
  if (hosted.some((game) => game.id === setup.game)) return true;
  if (!globalThis.crypto?.subtle) return false;
  for (const { id } of hosted) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id)));
    if (Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("") === setup.game) return true;
  }
  return false;
}

/** 返回账号里的对局是不是都在这里了。 */
async function waitForSync() {
  if (!getCloudState().signedIn) return true;
  openBox('<p role="status">正在同步账号里的对局…</p>');
  let timer;
  await Promise.race([syncNow(), new Promise((resolve) => { timer = setTimeout(resolve, SYNC_MS); })]);
  clearTimeout(timer);
  closeBox();
  return getCloudState().status === "idle";
}

export async function openOwnGame(pending) {
  const { invitation, space, setup } = pending;
  if (getNotesSpaceId() !== space) return window.alert(OTHER_ACCOUNT);
  if (!isSound(setup)) return window.alert("房间里的座位表暂时对不上，没有建对局。请过一会儿回到房间再点一次。");
  const token = getNotesSpaceToken();
  const isGone = () => {
    if (!isOnNotes()) return true;
    if (token !== getNotesSpaceToken()) window.alert(OTHER_ACCOUNT);
    return token !== getNotesSpaceToken();
  };
  const found = readOwnGame(invitation);
  const own = found?.space === space ? found : null;
  const find = () => findOwnGame(state.notes.games, setup, own?.id);

  let isSynced = true;
  if (!find()) {
    isSynced = await waitForSync();
    if (isGone()) return;
  }
  const game = find();
  const self = game && selfOf(game);
  // 同一间房里每个人的对局 id 都一样：导入过别人的，不能当成自己的打开。这个浏览器没有建过、「自己」又不是现在这个人时问一句。
  if (game && (game.id === own?.id || self?.id === setup.mine || window.confirm(`这里有一局是用这个房间建的，里面的自己是「${self ? seatName(self) : "未知"}」，不是你现在的座位。\n\n是你自己的（换过座位），按「确定」打开；是别人的，按「取消」，另建一局你自己的。`))) {
    openGameById(game.id);
    return offerUpdate(game, pending);
  }

  if ([...getNotesUnreadableIds()].some((id) => isOwnId(id, setup))) return window.alert("这一局已经在这台设备上，但现在读不出来。没有另建，请刷新页面再试。");
  const isDeleted = Object.entries(getNotesSyncMetadata().bases || {}).some(([id, base]) => isOwnId(id, setup) && base?.digest === null);
  if (!game && (own || isDeleted) && !window.confirm("之前用这个房间建的那一局不在了，可能已经删除。要重新建一局吗？")) return;
  const isHost = await isHosting(setup);
  if (isGone()) return;
  if (isHost && !window.confirm("这里已经有你主持的这一局。还要另建一份玩家视角的对局吗？两份分开记录，不会混在一起。")) return;
  finishPlayerEdit(); // 正开着的那一局，编辑框里的先收好
  let id;
  try {
    if (!flushNotesState()) throw Error("notes not saved");
    id = unusedId(setup);
  } catch {
    return window.alert(OUT_OF_DATE);
  }
  // 手机上记着「建过」时，那边没有再核对一次身份：建好之后回到房间再点，会问要不要填。
  const role = !own && pending.role && typeof pending.role === "object" ? pending.role : null;
  const { game: created, missed } = buildOwnGame({ setup, role, phase: pending.phase });
  created.id = id;
  if (pending.isRoleMissing) missed.push(NO_IDENTITY);
  if (!isSynced) missed.push("账号里的对局还没同步完。要是在另一台设备上已经建过，之后会看到两局，留一局就好。");
  const active = state.notes.activeGameId;
  state.notes.games.unshift(created);
  state.notes.activeGameId = id;
  if (!saveNotesState({ immediate: true, touch: false })) {
    state.notes.games = state.notes.games.filter((item) => item !== created);
    state.notes.activeGameId = active;
    return window.alert("没有建成：本机存储可能满了。请先在「我的」页清理或导出旧对局。");
  }
  rememberOwnGame(invitation, { id, space, layout: layoutOf(setup), role: !own && pending.role ? setup.mine : "" });
  openGameById(id);
  announceAchievements();
  if (missed.length) window.alert(missed.join("\n"));
}
