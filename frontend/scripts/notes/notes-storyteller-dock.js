import { getSettlementLabel } from "../replay/settlement-draft.js";
import { roomState } from "../rooms/status.js";
import { icon } from "../icons.js";
import { getDraftOrPlayer } from "../notes-state.js";
import { escapeHtml } from "../utils.js";
import { getResidentPlayers } from "./notes-core.js";
import { isDeadStatus } from "./notes-death.js";
import { getRingPlayer } from "./notes-seats-render.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { hasNightGuide } from "./notes-storyteller-guide.js";
import { renderDaybreakButton, renderNightfallButton } from "./notes-storyteller-phase-bar.js";
import { isRingView } from "./notes-storyteller-seats.js";
import { countAssigned, isSettingUp } from "./notes-storyteller-view.js";

// The two buttons at the foot of the storyteller's page, within reach of the thumb: what comes next, and what is used most
// before it. In a wide window they stand at the foot of the third column. The night's steps have buttons of their own.

const roomInner = (game) => `多人房间<small data-room-state>${escapeHtml(roomState(game.id))}</small>`;

/** 多人房间 with how it is doing, which rooms/status.js keeps up to date in every such button. */
export const renderRoomRow = (game) =>
  `<button type="button" class="notes-menu-row story-room-row" data-notes-action="host-room" data-game-id="${escapeHtml(game.id)}"><span>多人房间</span><small data-room-state>${escapeHtml(roomState(game.id))}</small>${icon("next")}</button>`;
const renderRoomButton = (game) =>
  `<button type="button" class="notes-dock-button" data-notes-action="host-room" data-game-id="${escapeHtml(game.id)}">${roomInner(game)}</button>`;
export const renderRoomBarButton = (game) =>
  `<button type="button" class="notes-icon-button has-text story-room-bar" data-notes-action="host-room" data-game-id="${escapeHtml(game.id)}">${icon("teams")}<span>${roomInner(game)}</span></button>`;

/** By day, the seat picked on the ring: the button on the left is about it. */
export const getDockSeat = (game) =>
  (game.phaseType === "day" && !game.endedAt && isRingView() && !isStoryShielded(game) ? getRingPlayer(game) : null);

function renderDeathButton(player) {
  const isDead = isDeadStatus(getDraftOrPlayer(player).status);
  return `<button type="button" class="notes-dock-button" data-notes-action="set-story-field" data-player-id="${escapeHtml(player.id)}" data-field="status" data-value="${isDead ? "alive" : "night-dead"}" data-focus-key="story-dock:death">${player.seat} 号${isDead ? "改回存活" : "记死亡"}</button>`;
}

// 随机分配 stays the first button whatever has been dealt: tapped again and again, it must not turn into 开始首夜, which
// has its place from the start.
function getSetupButtons(game) {
  const assigned = countAssigned(game);
  const isComplete = assigned === getResidentPlayers(game).length;
  return [
    `<button type="button" class="notes-dock-button${isComplete ? "" : " is-main"}" data-notes-action="random-assign-roles">${assigned ? "重新随机" : "随机分配"}</button>`,
    assigned
      ? `<button type="button" class="notes-dock-button${isComplete ? " is-main" : ""}" data-notes-action="start-first-night">开始首夜</button>`
      : `<button type="button" class="notes-dock-button" disabled>开始首夜</button>`,
  ];
}

function getButtons(game, isWide) {
  const room = isWide ? "" : renderRoomButton(game);
  if (isStoryShielded(game)) return [room];
  if (game.endedAt) {
    return [
      `<button type="button" class="notes-dock-button" data-notes-action="game-end">继续对局</button>`,
      `<button type="button" class="notes-dock-button is-main" data-notes-action="settlement">${getSettlementLabel(game)}</button>`,
    ];
  }
  if (isSettingUp(game)) return getSetupButtons(game);
  if (game.phaseType === "day") {
    const seat = isWide ? null : getDockSeat(game);
    return [seat ? renderDeathButton(seat) : room, renderNightfallButton(game)];
  }
  return hasNightGuide(game) ? [] : [room, renderDaybreakButton(game)];
}

export function renderStoryActions(game, { isWide = false } = {}) {
  const buttons = getButtons(game, isWide).filter(Boolean).join("");
  return buttons ? `<div class="notes-dock-actions story-dock">${buttons}</div>` : "";
}
