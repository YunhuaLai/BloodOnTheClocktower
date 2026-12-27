import { setPlayerView } from "../notes-state.js";
import { noteTagOptions } from "../state.js";
import {
  adjustPlayerDraftRoleInfoRows,
  beginPlayerEdit,
  cyclePlayerDraftRoleInfoField,
  cyclePlayerFieldValue,
  ensurePlayerDraftForId,
  finishPlayerEdit,
  persistPlayerDraft,
  setPlayerFieldStep,
} from "./notes-player-actions.js";
import { noteSheetTrigger } from "./notes-sheet.js";
import { renderNotesPage } from "./notes-shell.js";

function getButtonPhase(button) {
  const { phaseType, phaseNumber } = button.dataset;
  if (phaseType === undefined && phaseNumber === undefined) {
    return null;
  }

  return { phaseType: phaseType || "", phaseNumber: Number(phaseNumber) || 0 };
}

// Whose record the button's form shows: a 「是X」 player has two steps in the storyteller's night.
const getButtonRoleId = (button) => button.closest?.(".story-night-detail")?.dataset.roleId;

export function handlePlayerUiAction(action, button, notes) {
  // The list rows and the roundtable seats open the same sheet. Every edit in it is saved straight away.
  if (action === "open-player") {
    const playerId = button.dataset.playerId || "";
    if (notes.ui.playerEditSession?.playerId !== playerId) {
      finishPlayerEdit();
      beginPlayerEdit(playerId);
    }
    notes.ui.selectedPlayerId = playerId;
    notes.ui.ringPlayerId = playerId;
    notes.ui.activeTab = "players";
    notes.ui.playerSheetOpen = true;
    noteSheetTrigger("player", button);
    renderNotesPage();
    return true;
  }

  if (action === "close-player-sheet") {
    // Writes one timeline entry when the player changed while the sheet was open; nothing otherwise.
    finishPlayerEdit();
    notes.ui.playerSheetOpen = false;
    renderNotesPage();
    return true;
  }

  if (action === "set-player-view") {
    setPlayerView(button.dataset.view);
    renderNotesPage();
    return true;
  }

  // On the ring: the seat's own fields come under it.
  if (action === "select-seat") {
    notes.ui.ringPlayerId = button.dataset.playerId || "";
    renderNotesPage();
    return true;
  }

  if (action === "toggle-ability-text") {
    notes.ui.abilityTextExpanded = !notes.ui.abilityTextExpanded;
    renderNotesPage();
    return true;
  }

  if (action === "cycle-player-field") {
    cyclePlayerFieldValue(button.dataset.playerId, button.dataset.field);
    persistPlayerDraft(button.dataset.playerId);
    renderNotesPage();
    return true;
  }

  // The same field with all its values in sight: one tap sets it.
  if (action === "set-player-field") {
    const { playerId, field, value } = button.dataset;
    if (setPlayerFieldStep(playerId, field, value)) persistPlayerDraft(playerId);
    renderNotesPage();
    return true;
  }

  if (action === "cycle-roleinfo-field") {
    const playerId =
      button.dataset.playerId ||
      button.closest(".notes-player-detail, .story-night-detail")?.dataset.playerId ||
      "";
    cyclePlayerDraftRoleInfoField(
      playerId,
      button.dataset.section || "result",
      Number(button.dataset.row || 0),
      button.dataset.field || "",
      getButtonPhase(button),
      getButtonRoleId(button),
    );
    if (playerId) {
      persistPlayerDraft(playerId);
    }
    renderNotesPage();
    return true;
  }

  if (action === "toggle-tag") {
    const draft = ensurePlayerDraftForId(button.dataset.playerId);
    if (!draft) {
      return true;
    }

    const tag = button.dataset.tag;
    if (!noteTagOptions.some((option) => option.value === tag)) {
      return true;
    }
    draft.tags = draft.tags.includes(tag)
      ? draft.tags.filter((item) => item !== tag)
      : [...draft.tags, tag];
    persistPlayerDraft(button.dataset.playerId);
    renderNotesPage();
    return true;
  }

  if (action === "add-roleinfo-row" || action === "remove-roleinfo-row") {
    adjustPlayerDraftRoleInfoRows(
      button.dataset.playerId,
      button.dataset.section || "target",
      action === "add-roleinfo-row" ? 1 : -1,
      getButtonPhase(button),
      getButtonRoleId(button),
    );
    persistPlayerDraft(button.dataset.playerId);
    renderNotesPage();
    return true;
  }

  return false;
}
