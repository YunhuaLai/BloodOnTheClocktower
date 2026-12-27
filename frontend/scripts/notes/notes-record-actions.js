import { closeNotesSheets, getActiveGame, getDraftOrPlayer } from "../notes-state.js";
import { state } from "../state.js";
import { beginPlayerEdit, finishPlayerEdit } from "./notes-player-actions.js";
import { getRecordPhase, getRecordPlayer } from "./notes-record-render.js";
import { getEmptySeatField } from "./notes-role-info-panel.js";
import { setOpenSeatPickerKey } from "./notes-role-info-seat-picker.js";
import { getRingPlayer } from "./notes-seats-render.js";
import { isSplitLayout } from "./notes-layout.js";
import { renderNotesPage } from "./notes-shell.js";
import { noteSheetTrigger } from "./notes-sheet.js";

// 「记一条信息」 (notes-record-render.js): who said it and for which phase. What is filled in there goes the way of the seat's
// own sheet (notes-actions.js, notes-player-actions.js).

/** Opens the grid of the first seat the record still asks for, so that it takes no tap of its own. */
export function openEmptySeatField() {
  const game = getActiveGame();
  const player = getRecordPlayer(game);
  const draft = player && getDraftOrPlayer(player);
  setOpenSeatPickerKey(draft ? getEmptySeatField(draft, game, getRecordPhase(draft, game)) : "");
}

// The seat before it is done with: what changed there goes to the timeline, as when its sheet closes.
function pickPlayer(playerId) {
  finishPlayerEdit();
  if (playerId) beginPlayerEdit(playerId);
  Object.assign(state.notes.ui, { recordPlayerId: playerId, recordPhase: "" });
  openEmptySeatField();
}

function closeRecord({ byLine = false } = {}) {
  pickPlayer("");
  closeNotesSheets();
  // Round the table with the quick line: the next time it is ready to be typed in at once.
  state.notes.ui.recordByLine = byLine;
}

/** The quick line being typed; the sheet is not drawn again for it. */
export function updateBriefDraft(field, value) {
  const { ui, activeGameId } = state.notes;
  ui.recordDraft = { ...ui.recordDraft, gameId: activeGameId, [field]: value };
}

/**
 * The quick line has been written into the game: it is empty the next time, and the sheet closes, as after its other buttons.
 * The field itself is emptied too, or it would report its text again while it is taken off the page (see addTimelineEntry).
 */
export function finishBrief(button) {
  const field = button.closest(".notes-brief")?.querySelector("input");
  if (field) field.value = "";
  updateBriefDraft("text", "");
  closeRecord({ byLine: true });
}

export function handleRecordAction(action, button, notes, game) {
  if (action === "open-record") {
    noteSheetTrigger("record", button);
    closeNotesSheets();
    notes.ui.menu = "record";
    if (notes.ui.recordDraft?.gameId !== game.id) notes.ui.recordDraft = null;
    // From the ring it is about the seat picked there.
    const isRing = notes.ui.activeTab === "players" && notes.ui.playerView === "table";
    const player = game.mode !== "storyteller" && (isRing || isSplitLayout(game)) ? getRingPlayer(game) : null;
    pickPlayer(player?.id || "");
    renderNotesPage();
    return true;
  }

  if (action === "record-seat") {
    const { playerId } = button.dataset;
    pickPlayer(getRecordPlayer(game)?.id === playerId ? "" : playerId);
    renderNotesPage();
    return true;
  }

  if (action === "record-phase") {
    notes.ui.recordPhase = button.dataset.phase;
    openEmptySeatField();
    renderNotesPage();
    return true;
  }

  if (action === "close-record") {
    closeRecord();
    renderNotesPage();
    return true;
  }

  return false;
}
