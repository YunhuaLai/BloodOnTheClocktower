import { getActiveGame, getNotesSpaceId } from "../notes-state.js";
import { state } from "../state.js";
import { isWeChat } from "../wechat.js";
import { actualPhase, phaseIndex, visible } from "./notes-replay.js";
import { getDayExecutionThreshold, isExileNomination, normalizeVoteSeats } from "./notes-day-records.js";
import { isDeadStatus, isDeadVoterOnDay, isGhostVoteUsed } from "./notes-death.js";
import { getMaxSeatNumber } from "./notes-core.js";
import { publicDayTimer } from "./notes-timers.js";

// The dead players as last shown: { game, spent: { player id: whether the dead vote was spent } }. The phase snapshots do
// not have the vote, and coming back to life clears it in the game: without this the board would turn from 无票 to 有票 in
// the night, which tells the table that somebody is alive again. Kept for this tab, so that a refresh does not forget it.
const SPENT_KEY = "notes-board-spent";
let shown = null;

function readShown() {
  if (shown === null) {
    try { shown = window.sessionStorage.getItem(SPENT_KEY) || "{}"; }
    catch { shown = "{}"; }
  }
  return shown;
}

/** Undefined when this tab has not shown the player dead. */
function shownSpent(game, id) {
  try {
    const last = JSON.parse(readShown());
    return last.game === game.id ? last.spent[id] : undefined;
  } catch { return undefined; }
}

function keepShown(game, players) {
  if (!game.id) return;
  const next = JSON.stringify({ game: game.id,
    spent: Object.fromEntries(players.flatMap((p, i) => p.dead ? [[game.players[i].id, !p.vote]] : [])) });
  if (next === readShown()) return;
  shown = next;
  try { window.sessionStorage.setItem(SPENT_KEY, next); }
  catch { /* Then only a refresh in the night forgets it. */ }
}

export function projectBoard(game, timer = {}) {
  const at = actualPhase(game);
  const day = at.phaseType === "day";
  const record = day && game.dayRecords?.find(r => r.dayNumber === at.phaseNumber);
  const nominations = (record?.nominations || []).filter(n => n.nomineeSeat &&
    visible({ ...n, occurredPhase: at }, at, "public") && !isExileNomination(game, n));
  const last = nominations.at(-1);
  const seats = getMaxSeatNumber(game);
  const votes = n => normalizeVoteSeats(n.voterSeats, seats).length;
  const dusk = !day && game.phaseSnapshots?.[phaseIndex(at) - 1];
  const players = game.players.map(p => {
    // Who died and who came back to life overnight is announced at dawn: until then the board stays as the day left it.
    const diedTonight = !day && ((!p.death && p.status === "night-dead") ||
      (p.death?.phaseType === "night" && Number(p.death.phaseNumber) === at.phaseNumber));
    const isDead = isDeadStatus(p.status);
    const before = !day && (diedTonight || !isDead) && dusk?.players?.find(q => q.id === p.id && isDeadStatus(q.status));
    const dead = Boolean(before) || (isDead && !diedTonight);
    const spent = before ? shownSpent(game, p.id) ?? isGhostVoteUsed(dusk, before) : p.ghostVoteUsed;
    return { seat: Number(p.seat), name: typeof p.name === "string" ? p.name : "", dead, vote: dead && !spent,
      // Executed or exiled today, as everybody has seen: until dusk they nominate and vote as the living do.
      ...(day && dead && !isDeadVoterOnDay(p, at.phaseNumber) ? { today: true } : {}) };
  });
  keepShown(game, players);
  return {
    day, number: at.phaseNumber, players,
    nomination: last ? { from: Number(last.nominatorSeat), to: Number(last.nomineeSeat), votes: votes(last) } : null,
    highest: Math.max(0, ...nominations.map(votes)),
    threshold: day ? getDayExecutionThreshold(game, at.phaseNumber, record) : null,
    end: day ? Number(timer.end) || 0 : 0, left: day ? Number(timer.left) || 0 : 0,
  };
}

let channel;
export function openBoard() {
  // 微信里只有一个窗口，对局和公共屏幕不能同时开着。
  if (isWeChat()) {
    return window.alert("微信里不能打开同设备公共屏幕。请在手机或电脑的浏览器里打开本站；微信里的对局不会自动跟过去，要先登录云同步，或在「我的 → 对局备份」里复制过去。\n\n只想让别的手机看公共圆桌，用「多人房间」就可以。");
  }
  if (!window.BroadcastChannel) return window.alert("此浏览器不支持同设备公共屏幕。");
  const gameId = getActiveGame().id;
  const space = getNotesSpaceId();
  const key = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  channel?.close();
  const sender = new BroadcastChannel("board-" + key);
  channel = sender;
  sender.onmessage = ({ data }) => {
    if (data !== "refresh") return;
    const game = getActiveGame();
    const active = /^\/notes\/?$/.test(location.pathname) && state.notes?.ui?.screen === "game" &&
      game?.mode === "storyteller" && game.id === gameId && getNotesSpaceId() === space;
    sender.postMessage(active ? projectBoard(game, publicDayTimer()) : null);
  };
  window.open("/board#" + key, "_blank", "noopener,noreferrer");
}
