import { markReview } from "./notes/notes-review.js";
import { announceAchievements } from "./achievements/notify.js";
import { saveConversation } from "./notes/notes-conversations.js";
import { commitClaim, editClaim, historyFor } from "./notes/notes-claim-history.js";
import { endTyping, getTypedName, holdTyping, isNameInput } from "./notes/notes-name-typing.js";
import { findTypedRole } from "./notes/notes-role-info-owner.js";
import { editFact } from "./notes/notes-fact-controls.js";
import { captureSummaries } from "./notes/notes-phase-summary.js";
import { savePhase } from "./notes/notes-replay.js";
import { timerAction, timerSetting } from "./notes/notes-timers.js";
import { kitAction } from "./notes/field-kit.js";
import { arrangeSeats, editRoster } from "./notes/notes-roster.js";
import { closeNotesSheets, dropMissingGames, flushNotesState, getMissingGames, getNotesSaveProblem, getNotesSpaceId } from "./notes-state.js";
import { saveNotesState, ensureNotesState, getActiveGame, getNotesSpaceToken, markNotesSetupDraftEdited } from "./notes-state.js";
import {
  moveHistory,
  swapSeats,
  updateDayAliveCount,
  updateDayExecutedSurvived,
  updateDayExecutionOverride,
  updateGameField,
  updateInferenceField,
  importNotesBackupFile,
  importSetupScriptFile,
  updateNominationRecordField,
  updateNominationVoter,
  updateSetupDraftField,
  updateStorytellerBluff,
  updateStorytellerField,
  updateSuspectedRole,
  updateTimelineDraft,
} from "./notes/notes-game-actions.js";
import {
  finishPlayerEdit,
  persistPlayerDraft,
  getPlayerDraftRoleInfoEntry,
  moveOnceRoleInfoPhase,
  updatePlayerDraftRoleInfo,
  updatePlayerField,
} from "./notes/notes-player-actions.js";
import { handlePlayerUiAction } from "./notes/notes-player-ui-actions.js";
import { finishBrief, handleRecordAction, openEmptySeatField, updateBriefDraft } from "./notes/notes-record-actions.js";
import { handleRoomAction } from "./notes/notes-room-actions.js";
import { handleCloudAction, handleCloudFieldChange } from "./notes/notes-cloud-actions.js";
import { handleShareAction } from "./notes/notes-share-actions.js";
import { handleSavedGameAction, setSavedQuery } from "./notes/notes-saved-actions.js";
import { refreshSavedGames } from "./notes/notes-home-render.js";
import { handleSetupAction } from "./notes/notes-setup-actions.js";
import { focusTapped, renderNotesPage } from "./notes/notes-shell.js";
import { refreshSetupScriptSelection } from "./notes/notes-setup-render.js";
import { handleStorytellerAction, handleStorytellerFieldChange, openNextGuideSeat, refreshNightGuide, showGameEnd } from "./notes/notes-storyteller-ui-actions.js";
import { isRepeatedTap } from "./notes/notes-storyteller-tap-guard.js";
import { handleTimelineAction } from "./notes/notes-timeline-actions.js";
import { applyAcquiredSuggestion, handleAcquiredAction, handleAcquiredFieldChange } from "./notes/notes-acquired-actions.js";
import { changesOverlayMarker } from "./notes/notes-overlay-role.js";
import { decodeTruthFill, encodeTruthBasis } from "./notes/notes-storyteller-truth-render.js";
import { getSteppedNumberValue, parsePhaseChoiceValue } from "./notes/notes-role-info-fields.js";
import { noteSheetTrigger } from "./notes/notes-sheet.js";
import { matchRoute } from "./page-routes.js";
import { setOpenSeatPickerKey } from "./notes/notes-role-info-seat-picker.js";

export async function handleNotesImportFile(target, onImported) {
  const file = target?.files?.[0];
  if (!file) {
    return;
  }

  await importNotesBackupFile(file, onImported);
  target.value = "";
}

// 「导入备份」: opens the file field of the page on screen. 「我的」 listens to its own field (routes/profile.js). The
// saved-games list may be drawn again while the phone's file chooser is open (a sync has just finished): that field is
// then off the page and its change no longer reaches the document, so it is listened to on the field itself.
function pickNotesBackup() {
  const picker = document.querySelector("[data-notes-import]");
  if (!picker) return;
  picker.onchange ||= () => handleNotesImportFile(picker, () => {
    // Reading a file from a cloud drive takes a while: another page may be on screen by now.
    if (matchRoute(window.location.pathname).page === "notes") renderNotesPage();
  });
  picker.click();
}

// 创建对局 · 自选角色：选择的剧本 JSON 文件。
export async function handleSetupScriptImportFile(target) {
  const file = target?.files?.[0];
  if (!file) {
    return;
  }

  const spaceToken = getNotesSpaceToken();
  await importSetupScriptFile(file);
  target.value = "";
  if (spaceToken !== getNotesSpaceToken()) return;
  renderNotesPage();
  document.querySelector("#setupScriptImportResult")?.scrollIntoView?.({ block: "nearest" });
}

const getPlayerOf = ({ dataset }, game = getActiveGame()) =>
  game?.players.find(({ id }) => id === (dataset.owner || dataset.playerId));

function writePlayerName(player, target, finished, name = target.value) {
  const { field } = target.dataset;
  if (field === "claim") {
    commitClaim(getActiveGame(), player, target, finished, name);
    updatePlayerField(player.id, "claim", player.claim);
  } else {
    updatePlayerField(player.id, field, name);
  }
  persistPlayerDraft(player.id);
}

function typeName(target) {
  const player = getPlayerOf(target);
  if (!player) return;
  const { claimField, field } = target.dataset;
  const isHeld = holdTyping(target, claimField || player[field] || player.roleInfo?.roleId);
  if (!isHeld) writePlayerName(player, target, false);
}

/**
 * The name typed into `target` is written into the game if it is final (notes-name-typing.js); the page is not drawn
 * again. `when` and the verdict returned are those of endTyping; "" for a seat that is no longer there.
 */
export function commitTypedName(target, when = "") {
  const game = getActiveGame();
  const player = getPlayerOf(target, game);
  if (!player) return "";
  const { claimField, claimKey, field } = target.dataset;
  const before = claimField ? historyFor(player).find(({ id }) => id === claimKey)?.role : player[field];
  const verdict = endTyping(target, before || "", (text) => Boolean(findTypedRole(text, game)), when);
  if (verdict !== "settled" && verdict !== "going") return verdict;
  if (claimField) writeClaimEdit(game, target, getTypedName(target));
  else writePlayerName(player, target, verdict === "settled", getTypedName(target));
  return verdict;
}

export function handleNotesFieldChange(target, refreshInterface = false) {
  if (timerSetting(target)) return;
  if (target.dataset?.savedQuery !== undefined) {
    const notes = ensureNotesState();
    // Leaving the box reports the same words again, under the finger that taps a row or 删除: drawn anew there, the tap is lost.
    if (target.value === notes.ui.savedQuery) return;
    setSavedQuery(notes, target.value);
    refreshSavedGames();
    return;
  }
  if (target.dataset?.rosterField) {
    editRoster(ensureNotesState().ui.setupDraft, target, getNotesSpaceId());
    markNotesSetupDraftEdited();
    return;
  }
  if (handleCloudFieldChange(target)) return;
  if (handleStorytellerFieldChange(target, refreshInterface)) return;
  if (handleAcquiredFieldChange(target, refreshInterface)) return;
  const setupField = target.closest("[data-setup-field]");
  if (setupField) {
    const shouldRerender = updateSetupDraftField(
      setupField.dataset.setupField,
      target.value,
    );
    markNotesSetupDraftEdited();
    if (shouldRerender) {
      renderNotesPage();
    } else if (["scriptQuery", "title"].includes(setupField.dataset.setupField)) {
      refreshSetupScriptSelection({ scriptChanged: setupField.dataset.setupField === "scriptQuery" });
    }
    return;
  }

  if (isNameInput(target)) {
    if (!refreshInterface) typeName(target);
    else if (["settled", "handled"].includes(commitTypedName(target))) {
      if (target.closest(".notes-record-seat")) openEmptySeatField();
      renderNotesPage();
    }
    return;
  }
  if (target.dataset?.claimField) {
    if (refreshInterface) applyClaimEdit(getActiveGame(),target);
    return;
  }
  if (target.dataset?.fact) {
    if (refreshInterface) {
      editFact(getActiveGame(),target);
      saveNotesState();
      renderNotesPage();
    }
    return;
  }
  const gameField = target.closest("[data-game-field]");
  if (gameField) {
    const shouldRerender = updateGameField(
      gameField.dataset.gameField,
      target.value,
    );
    if (shouldRerender || refreshInterface) {
      renderNotesPage();
    }
    return;
  }

  if (target.dataset?.recordDraft) {
    updateBriefDraft(target.dataset.recordDraft, target.value);
    return;
  }

  const timelineDraft = target.closest("[data-timeline-draft]");
  if (timelineDraft) {
    // Kept in ui state without a re-render, so typing never loses focus.
    if (target.type !== "radio" || target.checked) {
      updateTimelineDraft(timelineDraft.dataset.timelineDraft, target.value);
    }
    return;
  }

  const executionOverride = target.closest("[data-day-execution-override]");
  if (executionOverride) {
    updateDayExecutionOverride(
      Number(executionOverride.dataset.dayExecutionOverride || 1),
      target.value,
    );
    return;
  }

  const executedSurvived = target.closest("[data-day-executed-survived]");
  if (executedSurvived) {
    if (refreshInterface) {
      updateDayExecutedSurvived(
        Number(executedSurvived.dataset.dayExecutedSurvived || 1),
        target.checked,
      );
    }
    return;
  }

  const dayAliveCount = target.closest("[data-day-alive-count]");
  if (dayAliveCount) {
    if (refreshInterface) {
      updateDayAliveCount(
        Number(dayAliveCount.dataset.dayAliveCount || 1),
        target.value,
      );
    }
    return;
  }

  const nominationVoter = target.closest(
    "[data-day-number][data-nomination-id][data-voter-seat]",
  );
  if (nominationVoter && target.type === "checkbox") {
    if (!refreshInterface) {
      return;
    }

    updateNominationVoter(
      Number(nominationVoter.dataset.dayNumber || 1),
      nominationVoter.dataset.nominationId || "",
      nominationVoter.dataset.voterSeat || "",
      target.checked,
    );
    return;
  }

  const nominationField = target.closest(
    "[data-day-number][data-nomination-id][data-nomination-field]",
  );
  if (nominationField) {
    updateNominationRecordField(
      Number(nominationField.dataset.dayNumber || 1),
      nominationField.dataset.nominationId || "",
      nominationField.dataset.nominationField || "",
      target.value,
    );
    return;
  }

  const inferenceField = target.closest("[data-inference-field]");
  if (inferenceField) {
    updateInferenceField(inferenceField.dataset.inferenceField, target.value);
    return;
  }

  const storytellerField = target.closest("[data-storyteller-field]");
  if (storytellerField) {
    updateStorytellerField(storytellerField.dataset.storytellerField, target.value);
    return;
  }

  const storytellerBluff = target.closest("[data-storyteller-bluff]");
  if (storytellerBluff) {
    updateStorytellerBluff(
      Number(storytellerBluff.dataset.storytellerBluff || 0),
      target.value,
    );
    refreshNightGuide(target);
    return;
  }

  const suspectedRoleField = target.closest(
    "[data-suspected-role-row][data-suspected-role-field]",
  );
  if (suspectedRoleField) {
    updateSuspectedRole(
      Number(suspectedRoleField.dataset.suspectedRoleRow),
      suspectedRoleField.dataset.suspectedRoleField,
      target.value,
    );
    return;
  }

  const playerField = target.closest("[data-player-id][data-field]");
  if (playerField) {
    const playerId = playerField.dataset.playerId;
    const shouldRerender = updatePlayerField(
      playerId,
      playerField.dataset.field,
      target.type === "checkbox" ? target.checked : target.value,
      // Typed in by hand, a 「是X」 marker adds a step to the night and moves the alignment, as its button does.
    ) || (playerField.dataset.field === "storytellerNotes" && changesOverlayMarker(target.defaultValue, target.value));
    persistPlayerDraft(playerId);
    if (shouldRerender && refreshInterface) {
      renderNotesPage();
    }
    return;
  }

  const phasePicker = target.closest("[data-roleinfo-phase-picker]");
  const pickerCard = target.closest(".notes-player-detail");
  if (phasePicker && pickerCard) {
    const playerId = pickerCard.dataset.playerId;
    const changed = moveOnceRoleInfoPhase(
      playerId,
      readRoleInfoPhase(phasePicker.dataset, "roleinfoPhase"),
      parsePhaseChoiceValue(target.value),
    );
    if (changed) {
      persistPlayerDraft(playerId);
    }
    if (refreshInterface) {
      renderNotesPage();
    }
    return;
  }

  const roleInfoField = target.closest(
    "[data-roleinfo-section][data-roleinfo-row][data-roleinfo-field]",
  );
  const playerCard = target.closest(".notes-player-detail, .story-night-detail");
  if (roleInfoField && playerCard) {
    const playerId = playerCard.dataset.playerId;
    updatePlayerDraftRoleInfo(
      playerId,
      roleInfoField.dataset.roleinfoSection,
      Number(roleInfoField.dataset.roleinfoRow),
      roleInfoField.dataset.roleinfoField,
      target.value,
      readRoleInfoPhase(roleInfoField.dataset, "roleinfoPhase"),
      playerCard.dataset.roleId,
    );
    persistPlayerDraft(playerId);
    if (refreshInterface) {
      renderNotesPage();
    } else {
      refreshNightGuide(target);
    }
  }
}

function readRoleInfoPhase(dataset, prefix) {
  const phaseType = dataset[`${prefix}Type`];
  const phaseNumber = dataset[`${prefix}Number`];
  if (phaseType === undefined && phaseNumber === undefined) {
    return null;
  }

  return { phaseType: phaseType || "", phaseNumber: Number(phaseNumber) || 0 };
}

// Storyteller "应给" chip: writes the suggested result values of one row (only on tap, never automatically).
function applyRoleInfoSuggestion(button) {
  const fill = decodeTruthFill(button.dataset.truthFill);
  if (!Object.keys(fill).length) {
    return;
  }

  if (button.closest(".notes-acquired-panel")) {
    applyAcquiredSuggestion(button, fill, encodeTruthBasis);
    return;
  }

  const { playerId, roleId } = button.closest(".story-night-detail")?.dataset || {};
  if (!playerId) {
    return;
  }

  const phase = readRoleInfoPhase(button.dataset, "roleinfoPhase");
  const index = Number(button.dataset.roleinfoRow) || 0;
  const target = getPlayerDraftRoleInfoEntry(playerId, "target", index, phase, roleId);
  if (encodeTruthBasis(target) !== (button.dataset.truthBasis || "")) {
    renderNotesPage(); // the target changed since the chip was drawn: show the fresh suggestion instead
    return;
  }
  Object.entries(fill).forEach(([key, value]) => {
    updatePlayerDraftRoleInfo(playerId, "result", index, key, value, phase, roleId);
  });
  persistPlayerDraft(playerId);
  if (button.closest("[data-guide]")) openNextGuideSeat();
  renderNotesPage();
}

// Segment and stepper buttons write through the same path as the role-info inputs and selects,
// so the player sheet, storyteller night and acquired-ability forms all share it.
function handleRoleInfoButtonAction(action, button) {
  if (action === "set-roleinfo-field") {
    handleNotesFieldChange(button, true);
    return true;
  }

  // Seat picker: open / close, then pick (writes like a segment button and opens the next seat field).
  if (action === "toggle-seat-picker") {
    setOpenSeatPickerKey(button.dataset.seatPickerKey || "");
    renderNotesPage();
    return true;
  }

  if (action === "pick-seat") {
    handleNotesFieldChange(button, false);
    setOpenSeatPickerKey(button.dataset.nextPickerKey || "");
    renderNotesPage();
    return true;
  }

  if (action === "apply-roleinfo-suggestion") {
    applyRoleInfoSuggestion(button);
    return true;
  }

  if (action === "step-roleinfo-field") {
    const input = button.closest(".notes-roleinfo-stepper")?.querySelector("input[data-roleinfo-field]");
    if (input) {
      input.value = getSteppedNumberValue(input.value, Number(button.dataset.step) || 0, {
        min: input.getAttribute("min"),
        max: input.getAttribute("max"),
      });
      handleNotesFieldChange(input, true);
    }
    return true;
  }

  return false;
}

function writeClaimEdit(game,target,name) {
  const player = editClaim(game,target,name);
  if (!player) return false;
  updatePlayerField(player.id,"claim",player.claim);
  persistPlayerDraft(player.id);
  return true;
}

function applyClaimEdit(game,target) {
  if (writeClaimEdit(game,target)) renderNotesPage();
}

// Leaving the 玩家 tab or the game closes the sheet that is open: end the player's edit session first. What was typed in
// 「记一条信息」 is kept for when it is opened again.
function closeGameSheets() {
  finishPlayerEdit();
  closeNotesSheets();
}

/** 返回列表 for the back button: also from the setup form, whose draft is kept, and from a game under 防窥. */
export function goToGameList() {
  const notes = ensureNotesState();
  closeGameSheets();
  setOpenSeatPickerKey("");
  handleSetupAction("go-home", null, notes);
}

export function handleNotesAction(button) {
  if (isRepeatedTap(button)) return;
  // What a menu offers opens something else or changes the page behind it: the menu is done.
  const isMenuItem = button.dataset.menuItem !== undefined;
  const isTypingElsewhere = document.activeElement?.matches?.("input, textarea, select");
  if (isMenuItem) closeNotesSheets();
  runNotesAction(button);
  if (isTypingElsewhere) focusTapped(button);
  // Nothing was drawn again (a question answered with 取消, a file saved): the menu is still on the page.
  if (isMenuItem && button.isConnected) renderNotesPage();
}

function runNotesAction(button) {
  const action = button.dataset.notesAction;
  if (action === "retry-save") {
    if (getNotesSaveProblem() !== "write-failed") return;
    if (!flushNotesState() && getNotesSaveProblem() === "write-failed") {
      window.alert("仍无法保存到本机，请先导出备份。");
    }
    return;
  }
  if (action === "drop-missing-games") {
    if (window.confirm(`放弃本机读不出来的 ${getMissingGames().count} 局的记录？\n\n` +
      "「导出备份」里没有这几局，放弃前导出也留不住它们。登录过云同步的话，云端还有的对局会在下次同步时取回；" +
      "只存在这台设备上的就找不回来了。建议先刷新页面再试一次。") && !dropMissingGames()) {
      window.alert("没有完成，请先处理页面上的存储提示。");
    }
    renderNotesPage();
    return;
  }
  const notes = ensureNotesState();
  if (action === "close-menu") {
    closeNotesSheets();
    renderNotesPage();
    return;
  }
  if (action === "open-menu") {
    noteSheetTrigger(button.dataset.menu, button);
    closeNotesSheets();
    notes.ui.menu = button.dataset.menu;
    renderNotesPage();
    return;
  }
  if (action === "import-games") {
    // Out of the menu first: drawing the page replaces the file field.
    if (button.dataset.menuItem !== undefined) renderNotesPage();
    pickNotesBackup();
    return;
  }
  const game = getActiveGame();

  if (game && (action === "brief" || action?.startsWith("task-"))) {
    if (!kitAction(game, button)) return;
    if (action === "brief") finishBrief(button);
    renderNotesPage();
    return;
  }
  if (action === "statistics") {
    const token = getNotesSpaceToken();
    import("./statistics/dialog.js").then(module => {
      if (token === getNotesSpaceToken()) module.openStatistics();
    }).catch(() => window.alert("统计加载失败，请刷新重试。"));
    return;
  }
  if (action?.startsWith("timer-")) {
    timerAction(button);
    return;
  }
  if (game && action === "privacy") {
    notes.ui.hiddenGame = notes.ui.hiddenGame === game.id ? "" : game.id;
    renderNotesPage();
    return;
  }
  if (game && action === "review-mark") {
    markReview(game,button.dataset.review,button.dataset.status);
    saveNotesState();
    renderNotesPage();
    return;
  }
  if (game && action === "save-conversation") {
    const error = saveConversation(game,button);
    if (error) window.alert(error);
    else {
      saveNotesState({ immediate:true });
      renderNotesPage();
    }
    return;
  }
  if (game && action === "claim-edit") {
    applyClaimEdit(game,button);
    return;
  }
  if (game?.endedAt && action === "post-report") {
    import("./replay/report.js").then(module => module.openReport(game))
      .catch(() => window.alert("无法打开复盘报告，请刷新后重试。"));
    return;
  }
  if (game && action === "phase-replay") {
    import("./replay/history.js").then(module => module.openHistory(game))
      .catch(() => window.alert("无法打开回放，请刷新后重试。"));
    return;
  }
  if (game?.endedAt && action === "settlement") {
    import("./replay/settlement.js").then(module => module.openSettlement(game))
      .catch(() => window.alert("无法打开结算，请刷新后重试。"));
    return;
  }
  if (game && action === "correct-history") {
    if (window.confirm("将以当前判断、标签和备注修正此阶段，保留存活状态和原分析摘要。确定修正？") && savePhase(game, null, true)) saveNotesState({ immediate:true });
    renderNotesPage();
    return;
  }
  if (game && ["game-end", "game-archive"].includes(action)) {
    if (!game.endedAt) savePhase(game, captureSummaries(game));
    if (action === "game-archive") {
      if (game.archived) delete game.archived;
      else {
        game.endedAt ||= new Date().toISOString();
        game.archived = true;
      }
    } else if (game.endedAt) {
      delete game.endedAt;
      delete game.archived;
    } else game.endedAt = new Date().toISOString();
    const saved = saveNotesState({ immediate: true });
    if (game.mode === "storyteller" && action === "game-end") showGameEnd(game, button, notes);
    else renderNotesPage();
    if (saved && game.endedAt) announceAchievements();
    return;
  }
  if (action?.startsWith("roster-")) {
    arrangeSeats(notes.ui.setupDraft, action, Number(button.dataset.index), notes.games[0], getNotesSpaceId());
    markNotesSetupDraftEdited();
    renderNotesPage();
    return;
  }
  if (game && action === "swap-seats") {
    const [a, b] = button.closest(".notes-swap").querySelectorAll("select");
    if (swapSeats(game, Number(a.value), Number(b.value))) {
      closeNotesSheets();
      renderNotesPage();
    }
    return;
  }
  if (game && (action === "undo" || action === "redo")) {
    if (!moveHistory(game, action)) {
      window.alert(action === "undo" ? "没有可撤销的操作" : "没有可重做的操作");
      return;
    }
    renderNotesPage();
    return;
  }

  if (["switch-tab", "go-home"].includes(action)) {
    closeGameSheets();
  }

  if (handleCloudAction(action, button)) {
    return;
  }

  if (handleShareAction(action, button, notes)) {
    return;
  }

  const previousSetupDraft = notes.ui.setupDraft;
  if (handleSetupAction(action, button, notes)) {
    if (!["new-game", "reset-setup"].includes(action) && notes.ui.screen === "setup" && notes.ui.setupDraft !== previousSetupDraft) {
      markNotesSetupDraftEdited();
    }
    return;
  }

  if (handleSavedGameAction(action, button, notes)) {
    return;
  }

  if (!game) {
    return;
  }

  if (handleRoleInfoButtonAction(action, button)) return;

  // A picker left open would reappear when the same player is opened again.
  if (["switch-tab", "open-player", "go-home"].includes(action)) {
    setOpenSeatPickerKey("");
  }

  if (handleAcquiredAction(action, button)) return;

  if (handleRecordAction(action, button, notes, game)) return;

  if (handleRoomAction(action, button, notes, game)) {
    return;
  }

  if (handleStorytellerAction(action, button, notes)) {
    return;
  }

  if (handlePlayerUiAction(action, button, notes)) {
    return;
  }

  handleTimelineAction(action, button, game);
}
