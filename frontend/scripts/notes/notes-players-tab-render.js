import { notePlayerViewOptions, state } from "../state.js";
import { renderSegments } from "./notes-chrome.js";
import { getAliveCount, getTotalPlayerCount } from "./notes-core.js";
import { getDayExecutionThreshold } from "./notes-day-records.js";
import { renderPlayerSheet } from "./notes-player-render.js";
import { getRingPlayer, renderSeatList, renderSeatPanel, renderSeatRing } from "./notes-seats-render.js";

/** The player whose sheet is open. It belongs to an edit session: a stale open flag without one never shows it. */
function getOpenPlayer(game) {
  const { playerEditSession, playerSheetOpen, selectedPlayerId } = state.notes.ui;
  return playerSheetOpen && playerEditSession?.playerId === selectedPlayerId
    ? game.players.find((player) => player.id === selectedPlayerId) || null
    : null;
}

const renderCounts = (game) =>
  `<p class="notes-seat-counts"><strong>存活 ${getAliveCount(game)} / ${getTotalPlayerCount(game)}，</strong><span>${getDayExecutionThreshold(game, Number(game.phaseNumber) || 1)} 票处决</span></p>`;

const renderOpenSheet = (player, game) => (player ? renderPlayerSheet(player, game) : "");

/**
 * The 玩家 tab: a list (default) or ring of the seats. Both open the same sheet of a seat, and every edit there, in a row
 * or under the ring is saved straight away.
 */
export function renderPlayersTab(game) {
  const view = state.notes.ui.playerView === "table" ? "table" : "list";
  const player = getOpenPlayer(game);

  return `
    <div class="player-page">
      <div class="notes-seats-bar">
        ${renderCounts(game)}
        ${renderSegments({ label: "玩家视图", action: "set-player-view", attribute: "data-view", options: notePlayerViewOptions, value: view })}
      </div>
      ${view === "table" ? renderSeatRing(game) + renderSeatPanel(game) : renderSeatList(game, player?.id || "")}
      ${renderOpenSheet(player, game)}
    </div>
  `;
}

/** The same on a wide window: the list and the ring next to each other, `actions` under the seat picked on the ring. */
export function renderPlayerColumns(game, actions) {
  const player = getOpenPlayer(game);
  return `
    <section class="notes-column notes-column--list" data-scroll-key="column-list">
      <div class="notes-column-head"><h2>玩家</h2>${renderCounts(game)}</div>
      ${renderSeatList(game, player?.id || getRingPlayer(game)?.id || "")}
    </section>
    <section class="notes-column notes-column--ring" data-scroll-key="column-ring">
      <div class="notes-column-head"><h2>圆桌</h2></div>
      ${renderSeatRing(game)}
      ${renderSeatPanel(game)}
      ${actions}
    </section>
    ${renderOpenSheet(player, game)}
  `;
}
