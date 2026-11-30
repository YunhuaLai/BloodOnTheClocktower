import { saveNotesState } from "../notes-state.js";
import {
  addNominationRecord,
  addTimelineEntry,
  adjustSuspectedRoles,
  deleteNominationRecord,
  saveDayPublicRecord,
  shiftGamePhase,
} from "./notes-game-actions.js";
import { renderNotesPage } from "./notes-shell.js";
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

export function handleTimelineAction(action, button, game) {
  if (action === "add-suspected-role" || action === "remove-suspected-role") {
    adjustSuspectedRoles(action === "add-suspected-role" ? 1 : -1);
    renderNotesPage();
    return true;
  }

  if (action === "add-nomination") {
    addNominationRecord(Number(button.dataset.dayNumber || game.phaseNumber || 1));
    return true;
  }

  if (action === "delete-nomination") {
    deleteNominationRecord(
      Number(button.dataset.dayNumber || game.phaseNumber || 1),
      button.dataset.nominationId || "",
    );
    return true;
  }

  if (action === "save-day-public-record") {
    saveDayPublicRecord(Number(button.dataset.dayNumber || game.phaseNumber || 1));
    return true;
  }

  if (action === "add-timeline") {
    addTimelineEntry();
    return true;
  }

  if (action === "open-timeline-compose") {
    state.notes.ui.timelineComposeOpen = true;
    renderNotesPage();
    document.querySelector("#timelineText")?.focus?.();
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
    shiftGamePhase(game, Number(button.dataset.step) || 1);
    state.notes.ui.timelineEditDay = 0;
    saveNotesState();
    renderNotesPage();
    return true;
  }

  return false;
}
