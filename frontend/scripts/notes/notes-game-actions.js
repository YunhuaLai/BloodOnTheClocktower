import { applyRoster } from "./notes-roster.js";
import { getNotesSpaceId } from "../notes-state.js";
import { acknowledgeLegacyNotesChange, clampNumber, clearLegacyNotesCopies, cloneSuspectedRoles, createActiveGameBackup, createAllGamesBackup, createDefaultPlayer, createDefaultSetupDraft, createDefaultStorytellerState, createGameFromSetup, createLegacyCopiesBackup, ensureNotesState, getActiveGame, getLegacyNotesBackup, getLegacyNotesCleanup, getDefaultTravellerJoinedDay, getNotesSpaceToken, importNotesBackup, markNotesSetupDraftEdited, normalizeJoinedDay, resolveScriptQuery, saveNotesState, validateSetupDraft } from "../notes-state.js";
import { filterRoleOptions, findCatalogRole, getAvailableTravellerOptions, getBaseRoleOptions, getGameScript, getSetupFabledRoleOptions, isFabledRole, isTravellerRole } from "../notes-claims.js";
import { remapGameSeats } from "./notes-seat-remap.js";
import { syncAbilityRecordsForPlayer } from "./notes-ability-records.js";
import { findAcquiredRole } from "./notes-acquired-abilities.js";
import { createNominationRecord, getDayRecord, normalizeAliveCount, normalizeSeatValue, syncAutoExecutionStatuses, syncAutoGhostVotes, touchDayPublicRecord } from "./notes-day-records.js";
import { isKnownDeadVoterOnDay } from "./notes-death.js";
import { newTimelineTypeOptions, phaseTypeOptions, scriptModeOptions, state } from "../state.js";
import { createId } from "../utils.js";
import { formatPhaseLabel, getMaxSeatNumber, isTravellerPlayer } from "./notes-core.js";
import { getShiftedPhase } from "./notes-phase.js";
import { renderNotesPage } from "./notes-shell.js";
import { getDeletedNomination, getNominationExpandedOverrides, getSeatSignature, revealTimelineGroup, setNominationExpanded } from "./notes-timeline-render.js";
import { finishPlayerEdit } from "./notes-player-actions.js";
import { formatUnknownScriptRole, importScriptJson, SCRIPT_IMPORT_MAX_BYTES } from "./notes-script-import.js";
import { createGameBackupEnvelope } from "./notes-backup.js";

export function getSelectedPlayerIdForGame(game) {
  return (
    game?.players.find((player) => player.seat === game.selfSeat)?.id ||
    game?.players[0]?.id ||
    ""
  );
}

export function updateSetupDraftField(field, value) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const nextDraft = { ...draft };

  if (field === "playerCount") {
    nextDraft.playerCount = clampNumber(Number(value) || draft.playerCount, 5, 15);
    nextDraft.selfSeat = clampNumber(nextDraft.selfSeat, 1, nextDraft.playerCount);
  } else if (field === "selfSeat") {
    nextDraft.selfSeat = clampNumber(
      Number(value) || draft.selfSeat,
      1,
      draft.playerCount,
    );
  } else if (field === "mode") {
    nextDraft.mode = value;
    if (value === "storyteller") {
      nextDraft.selfSeat = 1;
    }
  } else if (field === "scriptMode") {
    // scriptId survives a trip through the other modes (non-script games ignore it), and the custom
    // pool's name is parked in customScriptName, so switching back restores both.
    nextDraft.scriptMode = scriptModeOptions.some((option) => option.value === value) ? value : "script";
    if (draft.scriptMode === "custom" && nextDraft.scriptMode !== "custom") {
      nextDraft.customScriptName = draft.scriptName;
    }
    if (nextDraft.scriptMode === "script") {
      nextDraft.customRoleQuery = "";
      nextDraft.scriptName = state.scripts.find((script) => script.id === nextDraft.scriptId)?.name || "";
    } else {
      nextDraft.scriptQuery = "";
      // scriptName is shared with script mode: entering 自选角色 must not inherit a script's name.
      if (nextDraft.scriptMode === "custom" && draft.scriptMode !== "custom") {
        nextDraft.scriptName = String(draft.customScriptName || "");
      }
    }
  } else if (field === "scriptQuery") {
    // Typing in 更多剧本 picks whatever the text resolves to; the last choice (chip or search) wins.
    const query = String(value || "");
    const { script } = resolveScriptQuery(query);
    nextDraft.scriptQuery = query;
    nextDraft.scriptId = script?.id || "";
    nextDraft.scriptName = script?.name || query.trim();
    nextDraft.setupError = "";
  } else if (field === "customRoleQuery") {
    nextDraft.customRoleQuery = value;
  } else if (field === "fabledRoleQuery") {
    nextDraft.fabledRoleQuery = value;
  } else {
    nextDraft[field] = value;
  }

  const rerenders = ["playerCount", "mode", "scriptMode", "customRoleType"].includes(field);
  // Clear the error only where the page also updates; otherwise the draft and the screen disagree.
  if (rerenders || field === "scriptQuery") {
    nextDraft.setupError = "";
  }
  state.notes.ui.setupDraft = nextDraft;
  return rerenders;
}

export function selectSetupScript(scriptId) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const script = state.scripts.find((item) => item.id === scriptId);
  if (!script) {
    return false;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    scriptMode: "script",
    scriptId: script.id,
    scriptName: script.name,
    scriptQuery: "",
    setupError: "",
  };
  return true;
}

export function addSetupCustomRole(value) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const role = findCatalogRole(value || draft.customRoleQuery, getBaseRoleOptions());

  if (!role) {
    window.alert("基础角色不存在。");
    return false;
  }

  const customRoleIds = Array.isArray(draft.customRoleIds)
    ? draft.customRoleIds
    : [];
  if (customRoleIds.includes(role.id)) {
    state.notes.ui.setupDraft = {
      ...draft,
      customRoleQuery: "",
    };
    return true;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    scriptMode: "custom",
    customRoleIds: [...customRoleIds, role.id],
    customRoleQuery: "",
  };
  return true;
}

export function removeSetupCustomRole(roleId) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const roleIdText = String(roleId || "").trim();
  if (!roleIdText) {
    return false;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    customRoleIds: (Array.isArray(draft.customRoleIds) ? draft.customRoleIds : []).filter(
      (id) => id !== roleIdText,
    ),
  };
  return true;
}

export function toggleSetupCustomRole(roleId) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const role = getBaseRoleOptions().find((item) => item.id === roleId);
  if (!role) {
    return false;
  }

  const selected = new Set(draft.customRoleIds || []);
  if (selected.has(role.id)) {
    selected.delete(role.id);
  } else {
    selected.add(role.id);
  }
  state.notes.ui.setupDraft = {
    ...draft,
    scriptMode: "custom",
    customRoleIds: [...selected],
  };
  return true;
}

export function addFilteredSetupCustomRoles() {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const matches = filterRoleOptions(
    getBaseRoleOptions(),
    draft.customRoleQuery,
    draft.customRoleType,
  ).slice(0, 60);
  if (!matches.length) {
    window.alert("当前筛选没有可添加的角色。");
    return false;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    scriptMode: "custom",
    customRoleIds: [
      ...new Set([...(draft.customRoleIds || []), ...matches.map((role) => role.id)]),
    ],
  };
  return true;
}

export function clearSetupCustomRoles() {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  if (!(draft.customRoleIds || []).length || !window.confirm("清空已选基础角色？")) {
    return false;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    customRoleIds: [],
  };
  return true;
}

export function copySetupRolesFromScript() {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const script = getGameScript({
    scriptMode: "script",
    scriptName: draft.sourceScriptName,
  });
  if (!script) {
    window.alert("没有找到要复制的剧本。");
    return false;
  }

  const baseRoleIds = new Set(getBaseRoleOptions().map((role) => role.id));
  const fabledRoleIds = new Set(
    getSetupFabledRoleOptions({ scriptMode: "script", scriptId: script.id }).map(
      (role) => role.id,
    ),
  );
  const customRoleIds = (script.roleIds || []).filter((roleId) =>
    baseRoleIds.has(roleId),
  );
  if (!customRoleIds.length) {
    window.alert("这个剧本没有可复制的基础角色。");
    return false;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    scriptMode: "custom",
    scriptName: draft.scriptName || `${script.name} 副本`,
    sourceScriptName: script.name,
    customRoleIds,
    fabledRoleIds: (script.fabledIds || []).filter((roleId) =>
      fabledRoleIds.has(roleId),
    ),
  };
  return true;
}

export function addSetupFabledRole(value) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const candidates = getSetupFabledRoleOptions(draft);
  const role = candidates.length
    ? findCatalogRole(value || draft.fabledRoleQuery, candidates)
    : null;

  if (!role || !isFabledRole(role)) {
    window.alert("传奇角色不存在。");
    return false;
  }

  const fabledRoleIds = Array.isArray(draft.fabledRoleIds)
    ? draft.fabledRoleIds
    : [];
  if (fabledRoleIds.includes(role.id)) {
    state.notes.ui.setupDraft = {
      ...draft,
      fabledRoleQuery: "",
    };
    return true;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    fabledRoleIds: [...fabledRoleIds, role.id],
    fabledRoleQuery: "",
  };
  return true;
}

export function removeSetupFabledRole(roleId) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const roleIdText = String(roleId || "").trim();
  if (!roleIdText) {
    return false;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    fabledRoleIds: (Array.isArray(draft.fabledRoleIds) ? draft.fabledRoleIds : []).filter(
      (id) => id !== roleIdText,
    ),
  };
  return true;
}

export function toggleSetupFabledRole(roleId) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const role = getSetupFabledRoleOptions(draft).find((item) => item.id === roleId);
  if (!role) {
    return false;
  }

  const selected = new Set(draft.fabledRoleIds || []);
  if (selected.has(role.id)) {
    selected.delete(role.id);
  } else {
    selected.add(role.id);
  }
  state.notes.ui.setupDraft = {
    ...draft,
    fabledRoleIds: [...selected],
  };
  return true;
}

export function addFilteredSetupFabledRoles() {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const matches = filterRoleOptions(
    getSetupFabledRoleOptions(draft),
    draft.fabledRoleQuery,
  ).slice(0, 40);
  if (!matches.length) {
    window.alert("当前筛选没有可添加的传奇角色。");
    return false;
  }

  state.notes.ui.setupDraft = {
    ...draft,
    fabledRoleIds: [
      ...new Set([...(draft.fabledRoleIds || []), ...matches.map((role) => role.id)]),
    ],
  };
  return true;
}

// 导入剧本 JSON（剧本工具导出的格式）。成功时替换自选角色和传奇角色，_meta.name 预填"名称"；
// 失败时只记下提示，不动已选角色。结果放在 draft.scriptImportResult 里由页面显示。
export function importSetupScriptJson(text) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const result = importScriptJson(text, state.roles);
  const unknown = (result.unknown || []).map(formatUnknownScriptRole);

  if (!result.ok) {
    state.notes.ui.setupDraft = {
      ...draft,
      scriptImportText: String(text ?? ""),
      scriptImportResult: { ok: false, error: result.error, unknown, skipped: result.skipped || 0 },
    };
    return false;
  }

  const name = result.scriptName || "";
  state.notes.ui.setupDraft = {
    ...draft,
    scriptMode: "custom",
    scriptName: name || draft.scriptName || "",
    customRoleIds: result.customRoleIds,
    fabledRoleIds: result.fabledRoleIds,
    customRoleQuery: "",
    fabledRoleQuery: "",
    scriptImportText: "",
    scriptImportResult: {
      ok: true,
      name,
      author: result.meta?.author || "",
      baseCount: result.customRoleIds.length,
      fabledCount: result.fabledRoleIds.length,
      travellers: result.travellerRoles.map((role) => role.name || role.id),
      others: result.otherRoles.map((role) => role.name || role.id),
      unknown,
      skipped: result.skipped || 0,
    },
    setupError: "",
  };
  return true;
}

export async function importSetupScriptFile(file) {
  if (!file) {
    return false;
  }

  const spaceToken = getNotesSpaceToken();
  // 读文件是异步的，期间草稿可能变了：每次都从 state 取最新的。
  const currentDraft = () => state.notes.ui.setupDraft || createDefaultSetupDraft();
  const fail = (error) => {
    state.notes.ui.setupDraft = {
      ...currentDraft(),
      scriptImportResult: { ok: false, error, unknown: [], skipped: 0 },
    };
    return false;
  };
  if (file.size > SCRIPT_IMPORT_MAX_BYTES) {
    return fail("文件超过 2 MB，不像是剧本 JSON，没有导入。");
  }

  let text;
  try {
    text = await file.text();
  } catch (error) {
    if (spaceToken !== getNotesSpaceToken()) return false;
    console.warn("Failed to read script JSON", error);
    return fail("文件读取失败，请重新选择。");
  }
  if (spaceToken !== getNotesSpaceToken()) return false;

  const pastedText = currentDraft().scriptImportText || "";
  const imported = importSetupScriptJson(text);
  if (!imported) {
    // 文件内容不放进粘贴框，免得一大段乱码占满屏幕。
    state.notes.ui.setupDraft = { ...currentDraft(), scriptImportText: pastedText };
  }
  if (imported) markNotesSetupDraftEdited();
  return imported;
}

export function updateGameField(field, value) {
  const game = getActiveGame();
  if (!game || !(field in game)) {
    return false;
  }

  if (field === "phaseType") {
    game.phaseType = phaseTypeOptions.some((option) => option.value === value)
      ? value
      : "day";
  } else if (field === "phaseNumber") {
    game.phaseNumber = clampNumber(Number(value) || 1, 1, 99);
  } else {
    game[field] = value;
  }

  saveNotesState();
  return ["title", "phaseType", "phaseNumber", "mode", "scriptName"].includes(field);
}

export function updateInferenceField(field, value) {
  const game = getActiveGame();
  if (!game || !(field in game.inference)) {
    return;
  }

  game.inference[field] = value;
  saveNotesState();
}

export function updateStorytellerField(field, value) {
  const game = getActiveGame();
  if (!game) {
    return;
  }

  game.storyteller = {
    ...createDefaultStorytellerState(),
    ...(game.storyteller || {}),
  };

  if (field === "setupNotes" || field === "publicNotes") {
    game.storyteller[field] = value;
    saveNotesState();
  }
}

export function updateStorytellerBluff(index, value) {
  const game = getActiveGame();
  if (!game) {
    return;
  }

  game.storyteller = {
    ...createDefaultStorytellerState(),
    ...(game.storyteller || {}),
  };
  const bluffs = Array.isArray(game.storyteller.bluffs)
    ? [...game.storyteller.bluffs]
    : [];
  while (bluffs.length <= index) {
    bluffs.push("");
  }
  bluffs[index] = value;
  game.storyteller.bluffs = bluffs.slice(0, 3);
  saveNotesState();
}

export function updateSuspectedRole(index, field, value) {
  const game = getActiveGame();
  if (!game || !["role", "note"].includes(field)) {
    return;
  }

  const safeIndex = Math.max(Number(index) || 0, 0);
  game.suspectedRoles = cloneSuspectedRoles(game.suspectedRoles);
  while (game.suspectedRoles.length <= safeIndex) {
    game.suspectedRoles.push({ role: "", note: "" });
  }

  game.suspectedRoles[safeIndex] = {
    ...game.suspectedRoles[safeIndex],
    [field]: value,
  };
  saveNotesState();
}

export function adjustSuspectedRoles(step) {
  const game = getActiveGame();
  if (!game || !step) {
    return;
  }

  game.suspectedRoles = cloneSuspectedRoles(game.suspectedRoles);
  if (step > 0) {
    game.suspectedRoles.push({ role: "", note: "" });
  } else if (game.suspectedRoles.length) {
    game.suspectedRoles.pop();
  }

  saveNotesState();
}

export function updateTimelineDraft(field, value) {
  const { activeGameId, ui } = ensureNotesState();
  if (ui.timelineDraftGameId !== activeGameId) ui.timelineDraft = { type: "info", text: "" };
  ui.timelineDraft = { type: "info", text: "", ...(ui.timelineDraft || {}) };
  if (field === "type" || field === "text") {
    ui.timelineDraft[field] = String(value || "");
    ui.timelineDraftGameId = activeGameId;
    saveNotesState({ touch: false });
  }
}

// Writes the "+ 记一条" draft as a free entry of the current phase, then closes the sheet.
export function addTimelineEntry() {
  const game = getActiveGame();
  const ui = ensureNotesState().ui;
  const textInput = document.querySelector("#timelineText");
  const checkedType = document.querySelector('[data-timeline-draft="type"]:checked');
  const draft = ui.timelineDraft || {};
  const text = String(textInput?.value ?? draft.text ?? "").trim();
  const requestedType = checkedType?.value || draft.type;
  const type = newTimelineTypeOptions.some((option) => option.value === requestedType)
    ? requestedType
    : "info";

  if (!game || !text) {
    textInput?.focus();
    return false;
  }

  game.timeline.unshift({
    id: createId("note"),
    type,
    phase: formatPhaseLabel(game.phaseType, game.phaseNumber),
    text,
    createdAt: new Date().toISOString(),
  });
  ui.timelineDraft = { type: "info", text: "" };
  ui.timelineDraftGameId = "";
  ui.timelineComposeOpen = false;
  revealTimelineGroup(game, game.phaseType, game.phaseNumber);
  saveNotesState();
  renderNotesPage();
  return true;
}

// Every edit of a day's nominations, votes or execution saves straight away: the day's 投票与处决
// summary on the timeline and the executed player's status follow it, with no save button.
function commitDayRecordEdit(game, record) {
  touchDayPublicRecord(record);
  syncAutoExecutionStatuses(game);
  saveNotesState();
  renderNotesPage();
}

function findNomination(game, dayNumber, nominationId) {
  const record = getDayRecord(game, dayNumber);
  return (
    record?.nominations.find((nomination) => nomination.id === nominationId) ||
    null
  );
}

export function addNominationRecord(dayNumber) {
  const game = getActiveGame();
  if (!game) {
    return;
  }

  const record = getDayRecord(game, dayNumber, true);
  record.nominations.push(createNominationRecord());
  commitDayRecordEdit(game, record);
}

function isBlankNomination(nomination) {
  return !nomination.nominatorSeat && !nomination.nomineeSeat && !(nomination.voterSeats || []).length;
}

// The player fields a nomination's deletion can move through the execution sync.
const SYNCED_PLAYER_FIELDS = ["status", "death", "ghostVoteUsed", "ghostVoteSource"];

function snapshotPlayer(player) {
  return JSON.parse(JSON.stringify(Object.fromEntries(SYNCED_PLAYER_FIELDS.map((field) => [field, player[field] ?? null]))));
}

function samePlayerSnapshot(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

// Deletes a nomination and keeps a copy in the page-session UI state (never saved) so 撤销 can put it
// back. Only the latest deletion can be undone; an untouched blank nomination goes without one.
// The players the deletion changed (the executed player brought back, a ghost vote unmarked) are
// remembered before and after, so 撤销 can give back what the sync alone cannot (a ghost vote or
// death marked by hand). Returns whether an undo was offered.
export function deleteNominationRecord(dayNumber, nominationId) {
  const game = getActiveGame();
  const record = getDayRecord(game, dayNumber);
  if (!game || !record) {
    return false;
  }

  const index = record.nominations.findIndex((nomination) => nomination.id === nominationId);
  if (index < 0) {
    return false;
  }

  const before = new Map(game.players.map((player) => [player.id, snapshotPlayer(player)]));
  const [removed] = record.nominations.splice(index, 1);
  touchDayPublicRecord(record);
  syncAutoExecutionStatuses(game);

  const undoable = !isBlankNomination(removed);
  if (undoable) {
    const players = game.players
      .map((player) => ({ playerId: player.id, before: before.get(player.id), after: snapshotPlayer(player) }))
      .filter((entry) => entry.before && !samePlayerSnapshot(entry.before, entry.after));
    ensureNotesState().ui.deletedNomination = {
      gameId: game.id,
      dayNumber: record.dayNumber,
      index,
      seatSignature: getSeatSignature(game),
      nomination: JSON.parse(JSON.stringify(removed)),
      players,
    };
  }
  saveNotesState();
  renderNotesPage();
  // Its status line has been read out once (role="status" on that render): later renders show it
  // without, so editing something else does not announce the deletion again.
  const shown = ensureNotesState().ui.deletedNomination;
  if (undoable && shown) {
    shown.announced = true;
  }
  return undoable;
}

// Puts the last deleted nomination back where it was (same id, order, seats, votes and createdAt);
// the day's execution, statuses and ghost votes follow through the usual sync. A player executed (or
// a traveller exiled) again is given back exactly what they had before the deletion, unless they were
// changed by hand while the undo was waiting. Refuses a copy taken from another game or day, or from before the
// seats changed. Returns the restored nomination's id, or "".
export function restoreDeletedNomination(dayNumber) {
  const game = getActiveGame();
  const deleted = getDeletedNomination(game, dayNumber);
  const ui = ensureNotesState().ui;
  if (!deleted) {
    return "";
  }

  ui.deletedNomination = null;
  const record = getDayRecord(game, deleted.dayNumber, true);
  if (record.nominations.some((nomination) => nomination.id === deleted.nomination.id)) {
    renderNotesPage();
    return "";
  }

  const untouched = (deleted.players || []).filter((entry) => {
    const player = game.players.find((item) => item.id === entry.playerId);
    return player && samePlayerSnapshot(snapshotPlayer(player), entry.after);
  });
  const index = Math.min(Math.max(Number(deleted.index) || 0, 0), record.nominations.length);
  record.nominations.splice(index, 0, deleted.nomination);
  touchDayPublicRecord(record);
  const applied = syncAutoExecutionStatuses(game);
  untouched.forEach((entry) => {
    const player = game.players.find((item) => item.id === entry.playerId);
    const reExecuted = applied.some((item) => item.changedStatus && String(item.seat) === String(player.seat));
    const reExiled = (game.autoExileApplied || []).some((item) => item.changedStatus && String(item.seat) === String(player.seat));
    const executedBack = player.status === "executed" && entry.before.status === "executed" && reExecuted;
    const exiledBack = player.death?.cause === "exile" && entry.before.death?.cause === "exile" && reExiled;
    if (executedBack || exiledBack) {
      Object.assign(player, JSON.parse(JSON.stringify(entry.before)));
    }
  });
  // The snapshot's ghost vote mark is from before the deletion; votes may have changed since. Only a
  // hand-set mark is given back as it was: an automatic one follows the votes as they are now.
  syncAutoGhostVotes(game);
  saveNotesState();
  renderNotesPage();
  return deleted.nomination.id;
}

export function updateNominationRecordField(dayNumber, nominationId, field, value) {
  const game = getActiveGame();
  const nomination = findNomination(game, dayNumber, nominationId);
  if (!game || !nomination) {
    return;
  }

  if (field === "nominatorSeat" || field === "nomineeSeat") {
    nomination[field] = normalizeSeatValue(value, getMaxSeatNumber(game));
    // A filled-in nomination folds to one line by default; the one being edited stays open until
    // the user folds it (or adds the next nomination).
    ensureNotesState();
    if (!(nomination.id in getNominationExpandedOverrides(game))) {
      setNominationExpanded(game, nomination.id, true);
    }
  } else if (field === "note") {
    nomination.note = value;
  }

  commitDayRecordEdit(game, getDayRecord(game, dayNumber));
}

export function updateNominationVoter(dayNumber, nominationId, seat, checked) {
  const game = getActiveGame();
  const nomination = findNomination(game, dayNumber, nominationId);
  const voterSeat = normalizeSeatValue(seat, getMaxSeatNumber(game) || 15);
  if (!game || !nomination || !voterSeat) {
    return;
  }

  const voters = new Set((nomination.voterSeats || []).map(String));
  if (checked) {
    voters.add(voterSeat);
    // A dead vote ticked here marks the ghost vote, even if the player page had it switched off.
    const voter = game.players.find((player) => String(player.seat) === voterSeat);
    if (voter && isKnownDeadVoterOnDay(voter, dayNumber) && voter.ghostVoteSource === "manual" && !voter.ghostVoteUsed) {
      voter.ghostVoteSource = "";
    }
  } else {
    voters.delete(voterSeat);
  }

  nomination.voterSeats = [...voters].sort((left, right) => Number(left) - Number(right));
  commitDayRecordEdit(game, getDayRecord(game, dayNumber));
}

export function updateDayExecutionOverride(dayNumber, value) {
  const game = getActiveGame();
  if (!game) {
    return;
  }

  const record = getDayRecord(game, dayNumber, true);
  const seat = value === "none" ? "none" : normalizeSeatValue(value, getMaxSeatNumber(game));
  // Travellers are exiled, never executed: a traveller's seat is not a manual execution.
  const traveller = seat && seat !== "none" && game.players.some((player) => String(player.seat) === seat && isTravellerPlayer(player));
  record.executionOverride = traveller ? "" : seat;
  commitDayRecordEdit(game, record);
}

export function updateDayAliveCount(dayNumber, value) {
  const game = getActiveGame();
  if (!game) {
    return;
  }

  const record = getDayRecord(game, dayNumber, true);
  record.aliveCount = normalizeAliveCount(value);
  commitDayRecordEdit(game, record);
}

export function updateDayExecutedSurvived(dayNumber, survived) {
  const game = getActiveGame();
  if (!game) {
    return;
  }

  const record = getDayRecord(game, dayNumber, true);
  record.executedSurvived = Boolean(survived);
  commitDayRecordEdit(game, record);
}

function normalizeTravellerSeats(game) {
  const residentCount = game.players.filter((player) => !isTravellerPlayer(player)).length;
  game.players.filter(isTravellerPlayer).forEach((player, index) => {
    player.seat = residentCount + index + 1;
    player.isTraveller = true;
    player.seatType = "traveller";
  });
}

function syncTravellerRoleIds(game) {
  const roleIds = new Set();
  game.players.filter(isTravellerPlayer).forEach((player) => {
    const role = findCatalogRole(player.trueRole || player.claim);
    if (isTravellerRole(role)) {
      roleIds.add(role.id);
    }
  });
  game.travellerRoleIds = [...roleIds];
}

// joinedDay: the first day the traveller is in play (their seat counts towards that day's alive count
// and exile threshold, not the days before); the current day when not given.
export function addTravellerToGame(value, joinedDay = null) {
  const game = getActiveGame();
  if (!game) {
    return false;
  }

  const role = findCatalogRole(value, getAvailableTravellerOptions(game));
  if (!role || !isTravellerRole(role)) {
    window.alert("旅行者不存在。");
    return false;
  }

  const nextSeat = getMaxSeatNumber(game) + 1;
  const traveller = createDefaultPlayer(nextSeat, {
    isTraveller: true,
    claim: role.name,
    trueRole: role.name,
    trueAlignment: "unknown",
    newRoleFirstNight: true,
    joinedDay: normalizeJoinedDay(joinedDay) || getDefaultTravellerJoinedDay(game),
  });
  game.players.push(traveller);
  // Seats changed: a deleted nomination waiting for 撤销 no longer matches them.
  state.notes.ui.deletedNomination = null;
  game.travellerRoleIds = [...new Set([...(game.travellerRoleIds || []), role.id])];
  // One more player raises the support an exile needs (half of everyone): the exiles follow.
  syncAutoExecutionStatuses(game);
  state.notes.ui.selectedPlayerId = traveller.id;
  state.notes.ui.activeTab = game.mode === "storyteller" ? "storyteller" : "players";
  game.timeline.unshift({
    id: createId("note"),
    type: "info",
    phase: formatPhaseLabel(game.phaseType, game.phaseNumber),
    text: `旅行者加入：${nextSeat}号 ${role.name}`,
    createdAt: new Date().toISOString(),
  });
  saveNotesState();
  return true;
}

// Removes a traveller from `game` in place. The travellers after them move up a seat, and every record
// that points at a seat follows its player; records pointing at the traveller who left are dropped.
// Returns how many references were dropped.
function applyTravellerRemoval(game, player) {
  const remaining = game.players.filter((item) => item.id !== player.id);
  const residentCount = remaining.filter((item) => !isTravellerPlayer(item)).length;
  const seatMap = new Map([[Number(player.seat), 0]]);
  remaining.filter(isTravellerPlayer).forEach((item, index) => {
    const nextSeat = residentCount + index + 1;
    if (Number(item.seat) !== nextSeat) {
      seatMap.set(Number(item.seat), nextSeat);
    }
  });

  const { dropped } = remapGameSeats(game, seatMap, { roles: state.roles, resolveRole: findAcquiredRole });
  game.players = remaining;
  normalizeTravellerSeats(game);
  syncTravellerRoleIds(game);
  refreshSeatRecords(game);
  return dropped;
}

export function swapSeats(game, a, b) {
  const first = game.players.find(p => p.seat === a);
  const second = game.players.find(p => p.seat === b);
  if (!first || !second || first === second) return false;
  if (isTravellerPlayer(first) !== isTravellerPlayer(second)) {
    window.alert("旅行者只能与旅行者换座。");
    return false;
  }
  finishPlayerEdit();
  remapGameSeats(game, new Map([[a, b], [b, a]]), { roles: state.roles, resolveRole: findAcquiredRole });
  first.seat = b;
  second.seat = a;
  game.players.sort((x, y) => x.seat - y.seat);
  state.notes.ui.deletedNomination = null;
  state.notes.ui.playerDrafts = {};
  refreshSeatRecords(game);
  saveNotesState();
  return true;
}

function refreshSeatRecords(game) {
  // The day's ability items carry text written from the old seats ("目标 10"): write them again.
  const sources = new Map();
  (game.dayRecords || []).forEach((record) =>
    (record.abilityRecords || []).forEach((item) => {
      if (!sources.has(item.playerId)) {
        sources.set(item.playerId, new Set());
      }
      sources.get(item.playerId).add(item.source === "storyteller" ? "storyteller" : "player");
    }),
  );
  game.players.forEach((item) => {
    (sources.get(item.id) || []).forEach((source) => syncAbilityRecordsForPlayer(game, item, source));
  });
  syncAutoExecutionStatuses(game);
}

// Status changes the removal would cause (a past day's threshold depends on how many were alive):
// "2号 变为被处决", "6号 恢复存活".
function describeStatusChanges(before, after) {
  return after.players
    .map((player) => {
      const old = before.players.find((item) => item.id === player.id);
      if (!old || old.status === player.status) {
        return "";
      }
      if (player.status === "executed") {
        return `${player.seat}号 变为被处决`;
      }
      if (player.death?.cause === "exile") {
        return `${player.seat}号 变为被流放`;
      }
      return player.status === "alive" ? `${player.seat}号 恢复存活` : "";
    })
    .filter(Boolean);
}

export function removeTravellerFromGame(playerId) {
  const game = getActiveGame();
  const player = game?.players.find((item) => item.id === playerId);
  if (!game || !player || !isTravellerPlayer(player)) {
    return false;
  }

  // Try it on a copy first, so the confirmation can say what goes and what changes.
  const preview = JSON.parse(JSON.stringify(game));
  const dropped = applyTravellerRemoval(preview, preview.players.find((item) => item.id === playerId));
  const changes = describeStatusChanges(game, preview);
  const notes = [
    dropped ? `记录里有 ${dropped} 处涉及这名旅行者（提名、投票、技能等），移除后会一并删去。` : "",
    changes.length ? `按剩下的票重新结算：${changes.join("，")}。` : "",
  ].filter(Boolean);
  if (!window.confirm([`移除 ${player.seat}号旅行者？`, ...notes].join("\n"))) {
    return false;
  }

  applyTravellerRemoval(game, player);
  // Seats moved up: a deleted nomination waiting for 撤销 still has the old ones, so it goes.
  state.notes.ui.deletedNomination = null;
  if (state.notes.ui.selectedPlayerId === playerId) {
    state.notes.ui.selectedPlayerId = getSelectedPlayerIdForGame(game);
  }
  game.timeline.unshift({
    id: createId("note"),
    type: "info",
    phase: formatPhaseLabel(game.phaseType, game.phaseNumber),
    text: `旅行者离场：${player.seat}号 ${player.claim || player.trueRole || ""}`.trim(),
    createdAt: new Date().toISOString(),
  });
  saveNotesState();
  return true;
}

export function exportActiveGame() {
  const backup = createActiveGameBackup();
  if (!backup) {
    return;
  }

  downloadJson(backup, getGameBackupFilename(backup.game));
}

// The file name 导出 gives a game (also used by 对局分享's 发送文件).
export function getGameBackupFilename(game) {
  const safeTitle = (game?.title || "botc-notes")
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${safeTitle || "botc-notes"}.json`;
}

// 导出 for any saved game (the 分享 panel can also be opened from the saved-games list).
export function exportGameById(gameId) {
  const game = ensureNotesState().games.find((item) => item.id === gameId);
  if (!game) {
    return false;
  }
  downloadJson(createGameBackupEnvelope(game), getGameBackupFilename(game));
  return true;
}

function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function exportAllGames() {
  const backup = createAllGamesBackup();
  if (!backup.games.length) {
    window.alert("暂无可备份的对局。");
    return;
  }

  const date = new Date().toISOString().slice(0, 10);
  downloadJson(backup, `血染钟楼-对局备份-${date}.json`);
}

// The 「旧版页面修改了笔记」 banner: the games an old page created or changed under the old key after the
// copy, as a backup file that 导入 can restore from (games whose id is taken come in as new games).
export function exportLegacyNotes() {
  const backup = getLegacyNotesBackup();
  if (!backup?.games.length) {
    window.alert("旧版页面在升级后没有新建或修改过对局，不需要导出。");
    return false;
  }
  const date = new Date().toISOString().slice(0, 10);
  downloadJson(backup, `血染钟楼-旧版页面数据-${date}.json`);
  return true;
}

// 「清理旧版副本」: the games only the old copies still hold, so they can be imported back into this
// space and the copies then cleaned up.
export function exportLegacyCopies() {
  const backup = createLegacyCopiesBackup();
  if (!backup?.games.length) {
    window.alert("旧版副本里的对局都已经在当前空间，不需要导出。");
    return false;
  }
  const date = new Date().toISOString().slice(0, 10);
  downloadJson(backup, `血染钟楼-旧版副本-${date}.json`);
  return true;
}

/**
 * 「清理旧版副本」: deletes the copies left over from before the account spaces, once every game in them
 * is also in this space. Says exactly what goes and that it cannot be undone before deleting anything.
 */
export function clearLegacyCopies() {
  const plan = getLegacyNotesCleanup();
  if (!plan?.ready) {
    window.alert("现在还不能清理旧版副本，请按卡片上的提示处理后再试。");
    return false;
  }
  if (!window.confirm(
    `将删除本机的 ${plan.keys.length} 份旧版笔记副本：${plan.keys.join("、")}。\n\n` +
    `这 ${plan.games} 局对局都已经在当前空间，当前空间的对局和档案不受影响；` +
    "但副本删除后无法恢复，这台设备上还没更新的旧版页面也将看不到它们。\n\n确定清理吗？",
  )) {
    return false;
  }
  if (!clearLegacyNotesCopies()) {
    window.alert("清理没有完成，旧版副本仍保留在本机。请先处理本机存储提示再试。");
    return false;
  }
  window.alert(`已清理 ${plan.keys.length} 份旧版副本。`);
  return true;
}

export function dismissLegacyNotesWarning() {
  if (!window.confirm("确定已经导出并处理好旧版页面的修改了吗？之后旧版数据再变化时还会提示。")) {
    return false;
  }
  return acknowledgeLegacyNotesChange();
}

export async function importNotesBackupFile(file) {
  if (!file) {
    return false;
  }

  if (file.size > 20 * 1024 * 1024) {
    window.alert("备份文件超过 20 MB，无法导入。");
    return false;
  }

  const spaceToken = getNotesSpaceToken();
  try {
    const text = await file.text();
    if (spaceToken !== getNotesSpaceToken()) return false;
    const payload = JSON.parse(text);
    const importedCount = importNotesBackup(payload);
    renderNotesPage();
    window.alert(`已恢复 ${importedCount} 个对局。原有对局未被覆盖。`);
    return true;
  } catch (error) {
    if (spaceToken !== getNotesSpaceToken()) return false;
    console.warn("Failed to import game notes", error);
    window.alert(error instanceof Error ? error.message : "备份导入失败。");
    return false;
  }
}

export function shiftGamePhase(game, step) {
  if (!game || !step) {
    return;
  }

  const previousPhaseType = game.phaseType;
  const { phaseType, phaseNumber } = getShiftedPhase(
    game.phaseType,
    game.phaseNumber,
    step,
  );

  game.phaseType = phaseType;
  game.phaseNumber = phaseNumber;
  if (previousPhaseType === "night" && phaseType === "day") {
    game.players.forEach((player) => {
      player.newRoleFirstNight = false;
    });
  }
}

/**
 * Jump straight to a phase (the header's phase picker). Walks there one phase at a time through
 * shiftGamePhase, so the game ends up exactly as if − / + had been pressed that many times. Nothing
 * recorded is touched: the timeline, day records and deaths are kept whichever way it goes.
 */
export function setGamePhase(game, phaseType, phaseNumber) {
  if (!game) {
    return false;
  }

  const target = getShiftedPhase(phaseType === "night" ? "night" : "day", phaseNumber, 0);
  const toIndex = getPhaseOrder(target.phaseType, target.phaseNumber);
  let guard = 0;
  while (guard < 200) {
    const fromIndex = getPhaseOrder(game.phaseType, game.phaseNumber);
    if (fromIndex === toIndex) {
      break;
    }
    shiftGamePhase(game, toIndex > fromIndex ? 1 : -1);
    guard += 1;
  }
  return true;
}

// Night 1 = 0, day 1 = 1, night 2 = 2 ...
function getPhaseOrder(phaseType, phaseNumber) {
  const { phaseType: type, phaseNumber: number } = getShiftedPhase(phaseType, phaseNumber, 0);
  return (number - 1) * 2 + (type === "night" ? 0 : 1);
}

export function openGameById(gameId) {
  // Also reached straight from a /notes?game= link: close a player sheet left open in the previous game.
  finishPlayerEdit();
  const notes = ensureNotesState();
  const nextGame =
    notes.games.find((item) => item.id === gameId) ||
    notes.games.find((item) => item.id === notes.activeGameId) ||
    notes.games[0] ||
    null;

  if (!nextGame) {
    notes.ui.screen = "home";
    renderNotesPage();
    return;
  }

  notes.activeGameId = nextGame.id;
  notes.ui.selectedPlayerId = getSelectedPlayerIdForGame(nextGame);
  // The 时间线 sheet, its draft and the past-day editor belong to the game they were opened in.
  notes.ui.timelineComposeOpen = false;
  notes.ui.phasePickerOpen = false;
  if (notes.ui.timelineDraftGameId !== nextGame.id) {
    notes.ui.timelineDraft = { type: "info", text: "" };
    notes.ui.timelineDraftGameId = "";
  }
  if (notes.ui.playerDraftGameId !== nextGame.id) {
    notes.ui.playerDrafts = {};
    notes.ui.playerDraftGameId = "";
  }
  notes.ui.timelineEditDay = 0;
  // Cards opened or folded by hand were the previous game's.
  notes.ui.nominationExpanded = {};
  notes.ui.nominationExpandedGameId = nextGame.id;
  notes.ui.activeTab = "players";
  notes.ui.creatingGame = false;
  notes.ui.screen = "game";
  saveNotesState({ touch: false });
  renderNotesPage();
}

export function toggleGameFavorite(notes, gameId) {
  const game = notes.games.find((item) => item.id === gameId);
  if (!game) {
    return;
  }

  game.favorite = !game.favorite;
  game.updatedAt = new Date().toISOString();
  saveNotesState({ touch: false });
  renderNotesPage();
}

export function toggleSavedGameSelection(notes, gameId, checked) {
  const selected = new Set(notes.ui.selectedSavedGameIds || []);
  if (checked) {
    selected.add(gameId);
  } else {
    selected.delete(gameId);
  }

  notes.ui.selectedSavedGameIds = [...selected].filter((id) =>
    notes.games.some((game) => game.id === id),
  );
  renderNotesPage();
}

export function selectAllSavedGames(notes) {
  notes.ui.selectedSavedGameIds = notes.games.map((game) => game.id);
  renderNotesPage();
}

export function clearSavedGameSelection(notes) {
  notes.ui.selectedSavedGameIds = [];
  renderNotesPage();
}

export function deleteSavedGames(notes, gameIds, confirmMessage = "删除所选对局？") {
  const ids = new Set(gameIds.filter(Boolean));
  if (!ids.size || !window.confirm(confirmMessage)) {
    return;
  }
  finishPlayerEdit();

  notes.games = notes.games.filter((item) => !ids.has(item.id));
  notes.ui.selectedSavedGameIds = (notes.ui.selectedSavedGameIds || []).filter(
    (id) => !ids.has(id),
  );

  if (!notes.games.length) {
    notes.activeGameId = "";
    notes.ui.selectedPlayerId = "";
    notes.ui.screen = "home";
  } else if (!notes.games.some((item) => item.id === notes.activeGameId)) {
    notes.activeGameId = notes.games[0].id;
    notes.ui.selectedPlayerId = getSelectedPlayerIdForGame(notes.games[0]);
    notes.ui.activeTab = "players";
    notes.ui.screen = "home";
  } else {
    notes.ui.screen = "home";
  }

  saveNotesState({ touch: false });
  renderNotesPage();
}

export function handleCreateGame() {
  finishPlayerEdit();
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const scriptMode = scriptModeOptions.some((option) => option.value === draft.scriptMode)
    ? draft.scriptMode
    : "script";
  const validation = validateSetupDraft({ ...draft, scriptMode });
  if (!validation.ok) {
    state.notes.ui.setupDraft = { ...draft, setupError: validation.error };
    renderNotesPage();
    document.querySelector?.("#setupScriptQuery")?.focus?.();
    return false;
  }
  if (scriptMode === "custom" && !(draft.customRoleIds || []).length) {
    state.notes.ui.setupDraft = { ...draft, setupError: "还没有选任何角色，请先添加。" };
    renderNotesPage();
    return false;
  }

  const mode = draft.mode === "storyteller" ? "storyteller" : "player";
  const setup = {
    title: String(draft.title || ""),
    scriptMode,
    scriptId: validation.script?.id || "",
    scriptName: validation.script?.name || String(draft.scriptName || ""),
    playerCount: Number(draft.playerCount) || 10,
    mode,
    selfSeat: mode === "storyteller" ? 1 : Number(draft.selfSeat) || 1,
    customRoleIds: scriptMode === "custom" ? [...(draft.customRoleIds || [])] : [],
    fabledRoleIds: scriptMode !== "script" ? [...(draft.fabledRoleIds || [])] : [],
  };
  const game = createGameFromSetup(setup, state.notes.games.length + 1);

  try {
    applyRoster(game, draft, getNotesSpaceId());
  } catch {
    window.alert("无法保存常用玩家，请检查本机存储，或取消勾选保存档案后重试。");
    return false;
  }
  state.notes.games.unshift(game);
  state.notes.activeGameId = game.id;
  state.notes.ui.activeTab = game.mode === "storyteller" ? "storyteller" : "players";
  state.notes.ui.selectedPlayerId = getSelectedPlayerIdForGame(game);
  state.notes.ui.creatingGame = false;
  state.notes.ui.screen = "game";
  state.notes.ui.setupDraft = createDefaultSetupDraft();
  state.notes.ui.setupDraftDirty = false;
  saveNotesState({ touch: false });
  renderNotesPage();
  return true;
}

export function handleDeleteGame(notes, game) {
  if (!window.confirm("删除当前对局？")) {
    return;
  }
  finishPlayerEdit();

  notes.games = notes.games.filter((item) => item.id !== game.id);
  if (!notes.games.length) {
    notes.activeGameId = "";
    notes.ui.selectedPlayerId = "";
    notes.ui.screen = "home";
  } else {
    notes.activeGameId = notes.games[0].id;
    notes.ui.selectedPlayerId = getSelectedPlayerIdForGame(notes.games[0]);
    notes.ui.activeTab = "players";
    notes.ui.screen = "home";
  }
  saveNotesState({ touch: false });
  renderNotesPage();
}
