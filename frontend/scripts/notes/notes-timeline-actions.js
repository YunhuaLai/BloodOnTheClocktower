import { saveNotesState } from "../notes-state.js";
import {
  addNominationRecord,
  addTimelineEntry,
  adjustSuspectedRoles,
  deleteNominationRecord,
  undoNominationDelete,
  setGamePhase,
  shiftGamePhase,
} from "./notes-game-actions.js";
import { noteSheetTrigger } from "./notes-sheet.js";
import { renderNotesPage } from "./notes-shell.js";
import { finishNight } from "./notes-storyteller-guide.js";
import { isNominationExpanded, setNominationExpanded } from "./notes-timeline-render.js";
import { useVotes } from "../rooms/votes-state.js";
import { state } from "../state.js";

// Shows a past day's nomination / vote / execution panel at the top of the 时间线 tab (the day of the
// current phase is edited there anyway, so picking it just closes the past-day editor).
export function openDayRecordEditor(dayNumber) {
  const game = state.notes.games.find((item) => item.id === state.notes.activeGameId);
  const isCurrentDay = game?.phaseType === "day" && Number(game.phaseNumber) === dayNumber;
  state.notes.ui.timelineEditDay = dayNumber > 0 && !isCurrentDay ? dayNumber : 0;
  renderNotesPage();
  document.querySelector("#notesDayRecordPanel")?.scrollIntoView?.({ block: "start" });
}

// Moves focus to the re-rendered control with this data-focus-key, without scrolling the page.
function focusByKey(key) {
  const app = document.querySelector?.("#app");
  const target = [...(app?.querySelectorAll?.("[data-focus-key]") || [])].find(
    (element) => element.dataset.focusKey === key,
  );
  target?.focus?.({ preventScroll: true });
  return Boolean(target);
}

/** Goes on (or back) by `step` phases, with the snapshot of the one that has ended, and shows it. */
export function movePhase(game, step) {
  shiftGamePhase(game, step);
  state.notes.ui.timelineEditDay = 0;
  saveNotesState();
  renderNotesPage();
}

export function handleTimelineAction(action, button, game) {
  if (action === "add-suspected-role" || action === "remove-suspected-role") {
    adjustSuspectedRoles(action === "add-suspected-role" ? 1 : -1);
    renderNotesPage();
    return true;
  }

  if (action === "toggle-nomination") {
    const nominationId = button.dataset.nominationId || "";
    const nomination = (game?.dayRecords || [])
      .flatMap((record) => record.nominations || [])
      .find((item) => item.id === nominationId);
    if (nomination) {
      setNominationExpanded(game, nominationId, !isNominationExpanded(nomination, game));
      renderNotesPage();
    }
    return true;
  }

  if (action === "add-nomination") {
    // Starting the next nomination folds the filled-in ones back to their one-line summaries.
    setNominationExpanded(game);
    addNominationRecord(Number(button.dataset.dayNumber || game.phaseNumber || 1));
    return true;
  }

  if (action === "delete-nomination") {
    const dayNumber = Number(button.dataset.dayNumber || game.phaseNumber || 1);
    const undoable = deleteNominationRecord(dayNumber, button.dataset.nominationId || "");
    // The delete button is gone: land on 撤销 (or 新增提名 when there is nothing to undo).
    focusByKey(undoable ? `nomination-undo:${dayNumber}` : `nomination-add:${dayNumber}`);
    return true;
  }

  if (action.startsWith("votes-")) {
    useVotes(game, action, button.dataset);
    return true;
  }

  if (action === "undo-delete-nomination") {
    const dayNumber = Number(button.dataset.dayNumber || game.phaseNumber || 1);
    const restoredId = undoNominationDelete(dayNumber);
    if (restoredId) {
      focusByKey(`nomination-toggle:${restoredId}`) || focusByKey(`nominator:${restoredId}`);
    } else {
      focusByKey(`nomination-add:${dayNumber}`);
    }
    return true;
  }

  if (action === "add-timeline") {
    addTimelineEntry();
    return true;
  }

  if (action === "open-timeline-compose") {
    noteSheetTrigger("timeline-compose", button);
    state.notes.ui.phasePickerOpen = false;
    state.notes.ui.timelineComposeOpen = true;
    renderNotesPage();
    return true;
  }

  if (action === "close-timeline-compose") {
    state.notes.ui.timelineComposeOpen = false;
    renderNotesPage();
    return true;
  }

  if (action === "edit-day-record") {
    openDayRecordEditor(Number(button.dataset.dayNumber) || 0);
    return true;
  }

  if (action === "close-day-record-editor") {
    state.notes.ui.timelineEditDay = 0;
    renderNotesPage();
    return true;
  }

  if (action === "delete-timeline") {
    game.timeline = game.timeline.filter(
      (entry) => entry.id !== button.dataset.entryId,
    );
    saveNotesState();
    renderNotesPage();
    return true;
  }

  if (action === "advance-phase") {
    const step = Number(button.dataset.step) || 1;
    // A storyteller's night ends as with 提前天亮 of the guide.
    if (step < 0 || finishNight(game)) movePhase(game, step);
    return true;
  }

  if (action === "open-phase-picker") {
    noteSheetTrigger("phase-picker", button);
    state.notes.ui.timelineComposeOpen = false;
    state.notes.ui.phasePickerOpen = true;
    state.notes.ui.phasePickerExtraRounds = 0;
    renderNotesPage();
    return true;
  }

  if (action === "close-phase-picker") {
    state.notes.ui.phasePickerOpen = false;
    renderNotesPage();
    return true;
  }

  if (action === "more-phase-rounds") {
    state.notes.ui.phasePickerExtraRounds = (Number(state.notes.ui.phasePickerExtraRounds) || 0) + 6;
    renderNotesPage();
    return true;
  }

  // A phase picked in the sheet: the same as pressing − / + until it is reached.
  if (action === "set-phase") {
    setGamePhase(game, button.dataset.phaseType, Number(button.dataset.phaseNumber));
    state.notes.ui.timelineEditDay = 0;
    state.notes.ui.phasePickerOpen = false;
    saveNotesState();
    renderNotesPage();
    return true;
  }

  return false;
}
