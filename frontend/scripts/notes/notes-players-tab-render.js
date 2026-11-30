import { notePlayerViewOptions, state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { renderPlayerList } from "./notes-overview-render.js";
import { renderPlayerRoundtable, renderPlayerSheet } from "./notes-player-render.js";

function renderPlayerViewSwitch(view) {
  return `
    <div class="notes-player-view-switch" role="group" aria-label="玩家视图">
      ${notePlayerViewOptions
        .map(
          (option) => `
            <button
              type="button"
              class="notes-player-view-option${option.value === view ? " active" : ""}"
              data-notes-action="set-player-view"
              data-view="${escapeHtml(option.value)}"
              aria-pressed="${option.value === view ? "true" : "false"}"
            >${escapeHtml(option.label)}</button>
          `,
        )
        .join("")}
    </div>
  `;
}

/**
 * The 玩家 tab: a list (default) or roundtable view of the seats. Both open the same player sheet, and
 * every edit there or in a list row is saved straight away.
 */
export function renderPlayersTab(game) {
  const view = state.notes.ui.playerView === "table" ? "table" : "list";
  // The sheet belongs to an edit session; a stale open flag without one never shows it.
  const sessionPlayerId = state.notes.ui.playerEditSession?.playerId;
  const selectedPlayer =
    state.notes.ui.playerSheetOpen && sessionPlayerId === state.notes.ui.selectedPlayerId
      ? game.players.find((player) => player.id === sessionPlayerId) || null
      : null;

  return `
    <div class="player-page">
      ${renderPlayerViewSwitch(view)}
      ${view === "table" ? renderPlayerRoundtable(game, selectedPlayer) : renderPlayerList(game, selectedPlayer?.id || "")}
      ${selectedPlayer ? renderPlayerSheet(selectedPlayer, game) : ""}
    </div>
  `;
}
