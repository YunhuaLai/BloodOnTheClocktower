import { state } from "../state.js";
import { getResidentPlayers } from "./notes-core.js";
import { hasDealtSteps } from "./notes-storyteller-guide-steps.js";

// What the storyteller's page puts first, and where a seat is edited. Both belong to this visit of the page
// (state.notes.ui): nothing here is stored with the game.

// From this width the seat's fields stand beside the seats (.story-grimoire-layout in styles/notes/responsive.css);
// below it they would come after all of them, so they open as a sheet.
const SEAT_EDITOR_QUERY = "(min-width: 1081px)";

const getSeatEditorMedia = () => (typeof window === "undefined" ? null : window.matchMedia?.(SEAT_EDITOR_QUERY)) || null;

export function isSeatEditorBeside() {
  return getSeatEditorMedia()?.matches ?? true;
}

export function onSeatEditorMove(redraw) {
  getSeatEditorMedia()?.addEventListener?.("change", redraw);
}

/** How many residents have a 真实身份. */
export function countAssigned(game) {
  return getResidentPlayers(game).filter((player) => String(player.trueRole || "").trim()).length;
}

/**
 * Whether the page is still about the setup: 分配身份 first, then the seats, then the night. Only on the first night. It
 * begins while there are seats without a character and lasts until 开始首夜, a step of the guide or the next phase, not
 * until the last seat is filled: the page must not change places while the setup is being looked over or dealt again.
 */
export function isSettingUp(game) {
  const { ui } = state.notes;
  const isKnown = ui.storySetup?.gameId === game.id;
  if (game.phaseType !== "night" || Number(game.phaseNumber) > 1) {
    if (isKnown) finishSettingUp(game);
    return false;
  }
  const assigned = countAssigned(game);
  if (isKnown && assigned) return ui.storySetup.open;
  const open = !assigned || (assigned < getResidentPlayers(game).length && !hasDealtSteps(game));
  if (open) ui.storySetup = { gameId: game.id, open };
  return open;
}

export function finishSettingUp(game) {
  state.notes.ui.storySetup = { gameId: game.id, open: false };
}
