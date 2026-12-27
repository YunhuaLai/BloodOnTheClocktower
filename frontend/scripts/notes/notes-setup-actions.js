import { prepareNotesSetup, saveNotesState } from "../notes-state.js";
import {
  addSetupCustomRole,
  addSetupFabledRole,
  addFilteredSetupCustomRoles,
  addFilteredSetupFabledRoles,
  clearLegacyCopies,
  clearSetupCustomRoles,
  copySetupRolesFromScript,
  dismissLegacyNotesWarning,
  exportAllGames,
  exportLegacyCopies,
  exportLegacyNotes,
  handleCreateGame,
  importSetupScriptJson,
  removeSetupCustomRole,
  removeSetupFabledRole,
  selectSetupScript,
  toggleSetupCustomRole,
  toggleSetupFabledRole,
  updateSetupDraftField,
} from "./notes-game-actions.js";
import { renderNotesPage } from "./notes-shell.js";
import { refreshCloudPanel } from "./notes-cloud-render.js";

export function handleSetupAction(action, button, notes) {
  if (action !== "create-game" && notes.ui.setupDraft?.setupError) {
    notes.ui.setupDraft = { ...notes.ui.setupDraft, setupError: "" };
  }
  // 导入结果只说明刚才那次导入：之后改了角色或模式，它就过时了。
  if (action !== "pick-script-json" && notes.ui.setupDraft?.scriptImportResult) {
    notes.ui.setupDraft = { ...notes.ui.setupDraft, scriptImportResult: null };
  }

  if (action === "export-all-games") {
    exportAllGames();
    return true;
  }

  if (action === "export-legacy-notes") {
    exportLegacyNotes();
    return true;
  }

  if (action === "dismiss-legacy-notes") {
    dismissLegacyNotesWarning();
    return true;
  }

  if (action === "export-legacy-copies") {
    exportLegacyCopies();
    return true;
  }

  if (action === "clear-legacy-copies") {
    if (clearLegacyCopies()) {
      refreshCloudPanel();
    }
    return true;
  }

  if (action === "select-setup-script") {
    if (selectSetupScript(button.dataset.scriptId || "")) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "set-setup-script-mode") {
    updateSetupDraftField("scriptMode", button.dataset.scriptMode || "script");
    renderNotesPage();
    return true;
  }

  if (action === "set-setup-mode") {
    updateSetupDraftField("mode", button.dataset.mode === "storyteller" ? "storyteller" : "player");
    renderNotesPage();
    return true;
  }

  if (action === "step-player-count") {
    updateSetupDraftField("playerCount", notes.ui.setupDraft.playerCount + Number(button.dataset.step));
    renderNotesPage();
    return true;
  }

  if (action === "set-self-seat") {
    updateSetupDraftField("selfSeat", button.dataset.seat);
    renderNotesPage();
    return true;
  }

  if (action === "create-game") {
    handleCreateGame();
    return true;
  }

  if (action === "add-custom-role") {
    if (addSetupCustomRole(document.querySelector("#customRoleInput")?.value || "")) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "refresh-custom-role-results") {
    renderNotesPage();
    return true;
  }

  if (action === "toggle-setup-custom-role") {
    if (toggleSetupCustomRole(button.dataset.roleId || "")) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "add-filtered-custom-roles") {
    if (addFilteredSetupCustomRoles()) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "clear-custom-roles") {
    if (clearSetupCustomRoles()) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "copy-script-roles") {
    if (copySetupRolesFromScript()) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "remove-custom-role") {
    if (removeSetupCustomRole(button.dataset.roleId || "")) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "pick-script-json") {
    document.querySelector("[data-notes-script-import]")?.click();
    return true;
  }

  if (action === "import-script-json") {
    importSetupScriptJson(document.querySelector("#scriptImportText")?.value || "");
    renderNotesPage();
    document.querySelector("#setupScriptImportResult")?.scrollIntoView?.({ block: "nearest" });
    return true;
  }

  if (action === "add-fabled-role") {
    if (addSetupFabledRole(document.querySelector("#fabledRoleInput")?.value || "")) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "refresh-fabled-role-results") {
    renderNotesPage();
    return true;
  }

  if (action === "toggle-setup-fabled-role") {
    if (toggleSetupFabledRole(button.dataset.roleId || "")) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "add-filtered-fabled-roles") {
    if (addFilteredSetupFabledRoles()) {
      renderNotesPage();
    }
    return true;
  }

  if (action === "remove-fabled-role") {
    if (removeSetupFabledRole(button.dataset.roleId || "")) {
      renderNotesPage();
    }
    return true;
  }

  // 清空重填: as if the form had just been opened for the first time.
  if (action === "reset-setup") {
    notes.ui.setupDraftDirty = false;
    prepareNotesSetup(notes);
    saveNotesState({ touch: false });
    renderNotesPage();
    return true;
  }

  if (action === "new-game") {
    notes.ui.creatingGame = true;
    notes.ui.screen = "setup";
    prepareNotesSetup(notes);
    renderNotesPage();
    return true;
  }

  // From the setup form as well: what is filled in is kept, as with the phone's back button.
  if (action === "go-home") {
    notes.ui.creatingGame = false;
    notes.ui.screen = "home";
    renderNotesPage();
    return true;
  }

  return false;
}
