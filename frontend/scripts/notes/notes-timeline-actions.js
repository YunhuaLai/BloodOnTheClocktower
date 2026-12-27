import { markNewScreen } from "../double-tap.js";
import { closeNotesSheets, saveNotesState } from "../notes-state.js";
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
import { isSplitLayout } from "./notes-layout.js";
import { renderNotesPage } from "./notes-shell.js";
import { finishNight } from "./notes-storyteller-guide.js";
import { getNominationDay, isNominationExpanded, revealTimelineGroup, setNominationExpanded } from "./notes-timeline-render.js";
import { refreshShares } from "./notes-worldline-analysis.js";
import { useVotes } from "../rooms/votes-state.js";
import { state } from "../state.js";
import { createId } from "../utils.js";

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

// The card just added comes after the others: it may be below what the screen shows.
function showNomination(id) {
  const card = [...(document.querySelectorAll?.("[data-nomination-card]") || [])].find((element) => element.dataset.nominationCard === id);
  card?.scrollIntoView?.({ block: "nearest", behavior: "instant" });
}

/** Goes on (or back) by `step` phases, with the snapshot of the one that has ended, and shows it. */
export function movePhase(game, step) {
  shiftGamePhase(game, step);
  state.notes.ui.timelineEditDay = 0;
  saveNotesState();
  renderNotesPage();
}

export function handleTimelineAction(action, button, game) {
  if (action === "set-share-view" || action === "select-share-seat") {
    if (action === "set-share-view") state.notes.ui.shareView = button.dataset.view;
    else state.notes.ui.shareSeat = Number(button.dataset.seat);
    refreshShares(game);
    return true;
  }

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
    const { ui } = state.notes;
    const dayNumber = Number(button.dataset.dayNumber || game.phaseNumber || 1);
    // Over to the nominations of that day, where it is filled in: the button is also on the 玩家 tab, and in a wide window
    // under the ring, whatever the column next to it shows. By day the storyteller's own column in a wide window has them
    // as well, next to the way into the night: it stays (renderStageColumn in notes-storyteller-render.js).
    const isInSight = isSplitLayout(game) && game.mode === "storyteller" && ui.activeTab === "storyteller"
      && !game.endedAt && game.phaseType === "day" && Number(game.phaseNumber) === dayNumber;
    if (!isInSight) ui.activeTab = "timeline";
    if (getNominationDay(game) !== dayNumber) ui.timelineEditDay = 0;
    // Starting the next nomination folds the filled-in ones back to their one-line summaries. One about the seat picked
    // on the ring has its nominee already, but not yet who nominated it and the votes: it stays open.
    const { nomineeSeat } = button.dataset;
    const id = createId("nomination");
    setNominationExpanded(game);
    if (nomineeSeat) setNominationExpanded(game, id, true);
    addNominationRecord(dayNumber, nomineeSeat ? { id, nomineeSeat } : { id });
    showNomination(id);
    markNewScreen(); // the button is still there: the second tap of a double tap would add an empty one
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

  if (action === "edit-day-record") {
    openDayRecordEditor(Number(button.dataset.dayNumber) || 0);
    return true;
  }

  if (action === "show-timeline-group") {
    revealTimelineGroup(game, button.dataset.phaseType, Number(button.dataset.phaseNumber));
    renderNotesPage();
    const key = `${game.id}:${button.dataset.phaseType}-${button.dataset.phaseNumber}`;
    const group = [...(document.querySelectorAll?.("details[data-timeline-group]") || [])].find((element) => element.dataset.timelineGroup === key);
    if (group) group.open = true;
    group?.scrollIntoView?.({ block: "start", behavior: "instant" });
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
    closeNotesSheets();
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

  // A phase picked in the sheet: the same as pressing ‹ / › until it is reached.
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
