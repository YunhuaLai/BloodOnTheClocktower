import { getActiveGame, getNotesSpaceId } from "../notes-state.js";
import { state } from "../state.js";
import { actualPhase, visible } from "./notes-replay.js";
import { getDayExecutionThreshold, isExileNomination, normalizeVoteSeats } from "./notes-day-records.js";
import { isDeadStatus } from "./notes-death.js";
import { getMaxSeatNumber } from "./notes-core.js";
import { publicDayTimer } from "./notes-timers.js";

export function projectBoard(game, timer = {}) {
  const at = actualPhase(game);
  const day = at.phaseType === "day";
  const record = day && game.dayRecords?.find(r => r.dayNumber === at.phaseNumber);
  const nominations = (record?.nominations || []).filter(n => n.nomineeSeat &&
    visible({ ...n, occurredPhase: at }, at, "public") && !isExileNomination(game, n));
  const last = nominations.at(-1);
  const seats = getMaxSeatNumber(game);
  const votes = n => normalizeVoteSeats(n.voterSeats, seats).length;
  const players = game.players.map(p => {
    // An overnight death is announced at dawn.
    const hidden = !day && ((!p.death && p.status === "night-dead") ||
      (p.death?.phaseType === "night" && Number(p.death.phaseNumber) === at.phaseNumber));
    const dead = !hidden && isDeadStatus(p.status);
    return { seat: Number(p.seat), name: typeof p.name === "string" ? p.name : "",
      dead, vote: dead && !p.ghostVoteUsed };
  });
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
