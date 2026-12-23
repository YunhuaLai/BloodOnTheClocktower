import { mainClaim } from "./notes-claim-history.js";
import { actualPhase, phase as recordPhase } from "./notes-replay.js";
import { clearPlayerDraft, clonePlayerForDraft, cloneRoleInfo, getActiveGame, getPlayerDraft, saveNotesState, setPlayerDraft } from "../notes-state.js";
import { noteAlignmentOptions, noteConditionOptions, noteStatusOptions, noteTagOptions, state } from "../state.js";
import { createId, getOptionLabel } from "../utils.js";
import { syncAbilityRecordsForPlayer } from "./notes-ability-records.js";
import { syncAutoGhostVotes } from "./notes-day-records.js";
import { formatPhaseLabel, getPlayerLabel } from "./notes-core.js";
import { confirmRoleChoice, ensureRoleInfoMatchesClaim, getClaimedRole, getRoleInfoNode, getRoleInfoSummary, isExclusiveField, isExclusiveValueOn } from "./notes-role-info.js";
import { buildRoleInfoForm } from "./notes-role-info-form.js";
import { asOverlayRole, findOverlayRole, getRoleBasedAlignment, getTrueAlignment, splitMarkers } from "./notes-overlay-role.js";
import { getOncePhaseChoice, setOncePhaseChoice } from "./notes-role-info-once-phase.js";
import { ensureRoleInfoRecord, findRoleInfoRecord, getGamePhase, getUpcomingNight, isPhased, isPhasedRoleInfo, isRoleInfoEntryFilled, normalizeRecordPhase, phaseOrderIndex, sortRoleInfoRecords, trimRoleInfoRecords } from "./notes-role-info-records.js";
import { getRoleAlignmentValue, getRoleByLooseName } from "./notes-storyteller-actions.js";
import { settleMarks } from "./notes-storyteller-guide-marks.js";
import { applyDeathCause, applyDeathPhase, applyStatusChange, getDeathBadge, isDeadStatus } from "./notes-death.js";

function getRoleInfoSubject(player, game = getActiveGame()) {
  if (game?.mode === "storyteller" && state.notes.ui.activeTab === "storyteller" && player?.trueRole) {
    return {
      ...player,
      claim: player.trueRole,
    };
  }

  return player;
}

function getAbilityRecordSource(game) {
  return game?.mode === "storyteller" && state.notes.ui.activeTab === "storyteller"
    ? "storyteller"
    : "player";
}

/**
 * Role info for the claimed role. Edits are saved as they are typed, so while a player-mode claim does not
 * name a role yet (cleared, half typed, IME pinyin) the recorded role info is kept rather than wiped; a claim
 * that names a different role still starts that role's records afresh.
 */
function matchRoleInfo(subject, game) {
  if (game?.mode !== "storyteller" && subject?.claim !== undefined && !getClaimedRole(subject, game)) {
    return cloneRoleInfo(subject.roleInfo);
  }
  return ensureRoleInfoMatchesClaim(subject, game);
}

export function ensurePlayerDraftForId(playerId) {
  const game = getActiveGame();
  const player = game?.players.find((item) => item.id === playerId);
  if (!player) {
    return null;
  }

  const existingDraft = getPlayerDraft(playerId);
  if (existingDraft) {
    return existingDraft;
  }

  const draft = clonePlayerForDraft(player);
  draft.roleInfo = matchRoleInfo(getRoleInfoSubject(draft, game), game);
  setPlayerDraft(playerId, draft);
  return draft;
}

// Old (v2) role info kept under an unresolved claim is left as it is: trimming would turn it into empty v3.
function trimRoleInfoEntries(roleInfo) {
  if (!isPhasedRoleInfo(roleInfo)) {
    return roleInfo;
  }

  return {
    version: 3,
    roleId: roleInfo?.roleId || "",
    records: trimRoleInfoRecords(roleInfo?.records),
  };
}

function updatePlayerDraftField(playerId, field, value) {
  const draft = ensurePlayerDraftForId(playerId);
  if (draft && field === "deathCause") {
    applyDeathCause(draft, value, getActiveGame());
    return true;
  }

  if (draft && field === "deathPhase") {
    applyDeathPhase(draft, value);
    return true;
  }

  if (draft && field === "ghostVoteUsed") {
    draft.ghostVoteUsed = isDeadStatus(draft.status) && Boolean(value);
    // Set by hand: the automatic dead-vote sync leaves it alone from now on.
    draft.ghostVoteSource = isDeadStatus(draft.status) ? "manual" : "";
    return true;
  }

  if (!draft || !(field in draft)) {
    return false;
  }

  if (field === "condition") {
    draft.condition = noteConditionOptions.some((option) => option.value === value)
      ? value
      : "unknown";
  } else if (field === "status") {
    applyStatusChange(
      draft,
      noteStatusOptions.some((option) => option.value === value) ? value : "alive",
      getActiveGame(),
    );
  } else if (field === "alignment" || field === "trueAlignment") {
    draft[field] = noteAlignmentOptions.some((option) => option.value === value)
      ? value
      : "unknown";
    if (field === "trueAlignment") {
      const byRole = getRoleBasedAlignment(draft, resolveRoleName);
      // undefined, not false: only a choice that differs from the characters is saved.
      draft.trueAlignmentManual = (["good", "evil"].includes(value) && Boolean(byRole) && value !== byRole) || undefined;
    }
  } else if (field === "trueRole") {
    const game = getActiveGame();
    const previousRole = getRoleByLooseName(draft.trueRole, game);
    const origin = getRoleOrigin(draft, previousRole, game);
    draft.trueRole = value;
    origin.value = value;
    const role = getRoleByLooseName(value, game);
    if (role && findOverlayRole(draft, resolveRoleName)) {
      // Only the role they believe they are has changed.
      followRoleAlignment(draft);
    } else if (role) {
      draft.trueAlignment = getRoleAlignmentValue(role);
      draft.trueAlignmentManual = undefined;
    }
    // After night 1; on day 1 only a role that replaces another one (the seats may still be filled in).
    const isMidGame = (game?.phaseNumber || 1) > 1 || (game?.phaseType === "day" && Boolean(origin.roleId));
    if (role && role.id === origin.roleId) {
      draft.newRoleFirstNight = origin.isNew;
      draft.newRoleNight = origin.night;
    } else if (!role || role.id !== previousRole?.id) {
      markNewRole(draft, Boolean(role) && isMidGame, game);
    }
  } else if (field === "newRoleFirstNight") {
    roleOrigins.delete(draft.id);
    markNewRole(draft, Boolean(value), getActiveGame());
  } else if (field === "storytellerNotes") {
    setStorytellerNotes(draft, value);
  } else {
    draft[field] = value;
  }

  if (field === "claim") {
    draft.roleInfo = matchRoleInfo(getRoleInfoSubject(draft, getActiveGame()), getActiveGame());
  }

  return [
    "claim",
    "name",
    "status",
    "alignment",
    "condition",
    "extraInfo",
    "trueRole",
    "trueAlignment",
    "newRoleFirstNight",
  ].includes(field);
}

const resolveRoleName = (name) => getRoleByLooseName(name, getActiveGame());

/** 真实阵营 as the characters say, unless the storyteller has chosen another one. */
function followRoleAlignment(draft) {
  const byRole = getRoleBasedAlignment(draft, resolveRoleName);
  if (byRole && !draft.trueAlignmentManual) {
    draft.trueAlignment = byRole;
  }
}

/** Writes the markers; a 「是X」 put on or taken off says who the player really is, so 真实阵营 goes along. */
function setStorytellerNotes(draft, value) {
  const byRole = getRoleBasedAlignment(draft, resolveRoleName);
  const chosen = getTrueAlignment(draft, resolveRoleName);
  const overlayId = findOverlayRole(draft, resolveRoleName)?.id;
  draft.storytellerNotes = value;
  if (findOverlayRole(draft, resolveRoleName)?.id === overlayId) {
    return;
  }
  // A game from before the flag: an alignment other than that of the characters was chosen.
  if (byRole && chosen !== byRole) {
    draft.trueAlignmentManual = true;
  }
  followRoleAlignment(draft);
}

/** 新入场首夜: the mark goes at dawn, newRoleNight stays so that the ability record still knows which night it was. */
function markNewRole(draft, isNew, game) {
  draft.newRoleFirstNight = isNew;
  // undefined, not null: it is not saved, so the game reads back as it was written (cloud sync compares the two).
  draft.newRoleNight = isNew ? getUpcomingNight(game) : undefined;
}

// Per seat, the true role it had before it was changed in this phase. A name typed letter by letter passes through
// text that is no role, and a slip is put back: neither is judged by the step before it.
const roleOrigins = new Map();

function getRoleOrigin(draft, role, game) {
  const phase = `${game?.phaseType}:${game?.phaseNumber}`;
  const known = roleOrigins.get(draft.id);
  // Another value than the last one written here: dealt, undone or cleared elsewhere since.
  if (known?.phase === phase && known.value === draft.trueRole) {
    return known;
  }
  const origin = { phase, roleId: role?.id, isNew: draft.newRoleFirstNight, night: draft.newRoleNight };
  roleOrigins.set(draft.id, origin);
  return origin;
}

function getRoleInfoSectionKey(section) {
  return section === "result" ? "resultEntries" : "targetEntries";
}

function resolveRoleInfoPhase(phase, game) {
  if (phase && (phase.phaseType !== undefined || phase.phaseNumber !== undefined)) {
    return normalizeRecordPhase(phase.phaseType, phase.phaseNumber);
  }

  return getGamePhase(game);
}

// Records can be written for any phase that has started (or an existing record, e.g. a migrated
// record whose phase is unknown). Future phases are rejected.
function getWritableRoleInfoRecord(roleInfo, phase, game) {
  const existing = findRoleInfoRecord(roleInfo, phase.phaseType, phase.phaseNumber);
  if (existing) {
    return existing;
  }

  const current = getGamePhase(game);
  if (
    !isPhased(phase.phaseType) ||
    phaseOrderIndex(phase.phaseType, phase.phaseNumber) > phaseOrderIndex(current.phaseType, current.phaseNumber)
  ) {
    return null;
  }

  return ensureRoleInfoRecord(roleInfo, phase.phaseType, phase.phaseNumber);
}

/**
 * roleId: whose record the form on the page shows. A 「是X」 player has two in the storyteller's night (the role they
 * believe they are, and X); without it, the player's own. A form of a role the player no longer has writes nothing.
 */
function prepareRoleInfoDraft(playerId, roleId = "") {
  const draft = ensurePlayerDraftForId(playerId);
  const game = getActiveGame();
  if (!draft || !game) {
    return null;
  }

  if (roleId && roleId !== resolveRoleName(draft.trueRole)?.id) {
    const overlayRole = findOverlayRole(draft, resolveRoleName);
    if (overlayRole?.id !== roleId || !overlayRole.abilityData?.abilityMeta?.recordable) {
      return null;
    }
    const subject = asOverlayRole(draft, overlayRole);
    draft.overlayRoleInfo = ensureRoleInfoMatchesClaim(subject, game);
    return { draft, game, subject, role: overlayRole, abilityData: overlayRole.abilityData, roleInfo: draft.overlayRoleInfo };
  }

  const subject = getRoleInfoSubject(draft, game);
  draft.roleInfo = matchRoleInfo(subject, game);
  const role = getClaimedRole(subject, game);
  const abilityData = role?.abilityData;
  if (!abilityData?.abilityMeta?.recordable) {
    return null;
  }

  return { draft, game, subject, role, abilityData, roleInfo: draft.roleInfo };
}

// Current stored entry of one role-info row (read-only; {} when absent).
export function getPlayerDraftRoleInfoEntry(playerId, section, index, phase = null, roleId = "") {
  const context = prepareRoleInfoDraft(playerId, roleId);
  if (!context || !["target", "result"].includes(section)) {
    return {};
  }

  const resolvedPhase = resolveRoleInfoPhase(phase, context.game);
  const record = findRoleInfoRecord(context.roleInfo, resolvedPhase.phaseType, resolvedPhase.phaseNumber);
  return record?.[getRoleInfoSectionKey(section)]?.[Number(index) || 0] || {};
}

export function updatePlayerDraftRoleInfo(playerId, section, index, field, value, phase = null, roleId = "") {
  const context = prepareRoleInfoDraft(playerId, roleId);
  if (!context || !["target", "result"].includes(section) || !field) {
    return false;
  }

  const { draft, game, roleInfo } = context;
  const safeIndex = Math.min(Math.max(Number(index) || 0, 0), 98);
  const record = getWritableRoleInfoRecord(roleInfo, resolveRoleInfoPhase(phase, game), game);
  if (!record) {
    return false;
  }
  const schemaField = getRoleInfoNode(context.abilityData, section).fields.find((item) => item.key === field);
  if (!confirmRoleChoice(record, schemaField, value)) return false;

  if (getAbilityRecordSource(game) === "player" && mainClaim(draft)) record.claimId ||= mainClaim(draft).id;
  record.occurredPhase ||= recordPhase(record);
  record.learnedPhase ||= recordIsFilled(record) ? recordPhase(record) : actualPhase(game);
  record.visibility ||= game.mode === "storyteller" ? "storyteller" : "private";
  record.createdAt ||= new Date().toISOString();
  const entries = record[getRoleInfoSectionKey(section)];
  while (entries.length <= safeIndex) {
    entries.push({});
  }

  // Turning on an exclusive switch (无爪牙) clears the fields it replaces.
  entries[safeIndex] =
    isExclusiveField(schemaField) && isExclusiveValueOn(value)
      ? { [field]: value }
      : { ...entries[safeIndex], [field]: value };
  return true;
}

function recordIsFilled(record) {
  return [...(record?.targetEntries || []), ...(record?.resultEntries || [])].some(isRoleInfoEntryFilled);
}

/**
 * Phase picker of a once-per-game row. An unused row only remembers the choice; a used record moves to the
 * picked phase. Never moves onto a phase that already holds other recorded information, nor into the future.
 * Returns true when something changed.
 */
export function moveOnceRoleInfoPhase(playerId, fromPhase, toPhase) {
  const context = prepareRoleInfoDraft(playerId);
  if (!context) {
    return false;
  }

  const { draft, game } = context;
  const to = normalizeRecordPhase(toPhase?.phaseType, toPhase?.phaseNumber);
  const current = getGamePhase(game);
  if (!isPhased(to.phaseType) || phaseOrderIndex(to.phaseType, to.phaseNumber) > phaseOrderIndex(current.phaseType, current.phaseNumber)) {
    return false;
  }

  const roleId = draft.roleInfo.roleId;
  const from = normalizeRecordPhase(fromPhase?.phaseType, fromPhase?.phaseNumber);
  const record = findRoleInfoRecord(draft.roleInfo, from.phaseType, from.phaseNumber);
  if (!recordIsFilled(record)) {
    const previous = getOncePhaseChoice(playerId, roleId);
    setOncePhaseChoice(playerId, roleId, to);
    return previous?.phaseType !== to.phaseType || previous?.phaseNumber !== to.phaseNumber;
  }

  const occupant = findRoleInfoRecord(draft.roleInfo, to.phaseType, to.phaseNumber);
  if (occupant === record) {
    return false;
  }
  if (recordIsFilled(occupant)) {
    return false;
  }

  draft.roleInfo.records = sortRoleInfoRecords(
    draft.roleInfo.records
      .filter((item) => item !== occupant)
      .map((item) => (item === record ? { ...item, ...to, occurredPhase: to } : item)),
  );
  setOncePhaseChoice(playerId, roleId, to);
  return true;
}

function getRoleInfoFieldCycleValues(field) {
  if (field?.type === "boolean") {
    return ["", "yes", "no"];
  }

  return [];
}

export function cyclePlayerDraftRoleInfoField(playerId, section, index, fieldKey, phase = null, roleId = "") {
  const context = prepareRoleInfoDraft(playerId, roleId);
  if (!context) {
    return false;
  }

  const { game, abilityData, roleInfo } = context;
  const node = getRoleInfoNode(abilityData, section);
  const field = node.fields.find((item) => item.key === fieldKey);
  const values = getRoleInfoFieldCycleValues(field);
  if (!field || !values.length) {
    return false;
  }

  const resolvedPhase = resolveRoleInfoPhase(phase, game);
  const record = findRoleInfoRecord(roleInfo, resolvedPhase.phaseType, resolvedPhase.phaseNumber);
  const currentValue = String(record?.[getRoleInfoSectionKey(section)]?.[Number(index) || 0]?.[fieldKey] ?? "");
  const currentIndex = values.indexOf(currentValue);
  const nextValue = values[(currentIndex + 1 + values.length) % values.length];
  return updatePlayerDraftRoleInfo(playerId, section, index, fieldKey, nextValue, resolvedPhase, roleId);
}

export function adjustPlayerDraftRoleInfoRows(playerId, section, step, phase = null, roleId = "") {
  const context = prepareRoleInfoDraft(playerId, roleId);
  if (!context || !step) {
    return false;
  }

  const { game, subject, role, abilityData, roleInfo } = context;
  const resolvedPhase = resolveRoleInfoPhase(phase, game);
  const scope = game.mode === "storyteller" && state.notes.ui.activeTab === "storyteller" ? "current" : "all";
  const form = buildRoleInfoForm({ abilityData, roleInfo, player: subject, game, scope, afterDeath: Boolean(role.notesRules?.afterDeath) });
  const actions = form.actions;
  if (
    !actions ||
    actions.phaseType !== resolvedPhase.phaseType ||
    actions.phaseNumber !== resolvedPhase.phaseNumber ||
    (step > 0 && !actions.canAdd) ||
    (step < 0 && !actions.canRemove)
  ) {
    return false;
  }

  const record = getWritableRoleInfoRecord(roleInfo, resolvedPhase, game);
  if (!record) {
    return false;
  }

  const displayed = form.rows.filter(
    (row) => row.phaseType === resolvedPhase.phaseType && row.phaseNumber === resolvedPhase.phaseNumber,
  ).length;
  const linkedSections = form.sections
    .filter((item) => ["sequence", "variable"].includes(item.repeatMode))
    .map((item) => item.key);
  const sections = linkedSections.length > 1 ? linkedSections : [section];
  sections.forEach((sectionKey) => {
    const entries = record[getRoleInfoSectionKey(sectionKey)];
    while (entries.length < displayed) {
      entries.push({});
    }
    if (step > 0) {
      entries.push({});
    } else {
      entries.length = Math.max(displayed - 1, 0);
    }
  });
  return true;
}

function getStatusText(player) {
  return getDeathBadge(player) || getOptionLabel(noteStatusOptions, player.status);
}

function getTagsText(player) {
  return (player.tags || []).map((tag) => getOptionLabel(noteTagOptions, tag)).join("、");
}

/**
 * The update line is a snapshot of what is recorded about the player. A field still at its default is left
 * out unless this edit changed it (`before` is the player as the edit found them), so tagging a seat reads
 * "标签 恶魔?" rather than a row of untouched defaults, and setting a judgement back to 未知 is still recorded.
 */
function buildPlayerSaveSummary(player, game = getActiveGame(), before = null) {
  const parts = [];
  if (player.claim) {
    parts.push(`自称 ${player.claim}`);
  } else if (before?.claim) {
    parts.push("自称 已清除");
  }

  // The saved update keeps every record (the overview shows only the latest few).
  const roleInfoSummary = getRoleInfoSummary(player, game, { limit: 0 });
  if (roleInfoSummary && roleInfoSummary !== "--") {
    parts.push(`信息 ${roleInfoSummary}`);
  }

  if (player.extraInfo) {
    parts.push(player.extraInfo);
  } else if (before?.extraInfo) {
    parts.push("额外信息 已清除");
  }

  const tagsText = getTagsText(player);
  if (tagsText) {
    parts.push(`标签 ${tagsText}`);
  } else if (before && getTagsText(before)) {
    parts.push("标签 无");
  }

  if (player.alignment !== "unknown" || (before && before.alignment !== player.alignment)) {
    parts.push(`判断 ${getOptionLabel(noteAlignmentOptions, player.alignment)}`);
  }
  if (player.status !== "alive" || (before && getStatusText(before) !== getStatusText(player))) {
    parts.push(`状态 ${getStatusText(player)}`);
  }
  if (player.condition !== "unknown" || (before && before.condition !== player.condition)) {
    parts.push(`状态词 ${getOptionLabel(noteConditionOptions, player.condition)}`);
  }

  if (!parts.length && before && String(before.name || "") !== String(player.name || "")) {
    parts.push(player.name ? `称呼 ${player.name}` : "称呼 已清除");
  }
  // Anything else that changed (an acquired ability, say) still gets a line rather than an empty one.
  return parts.join("；") || "记录已修改";
}

// Comparable snapshot of everything a player edit can change; empty role-info rows do not count.
function getPlayerEditSignature(player, game) {
  const copy = clonePlayerForDraft(player);
  copy.roleInfo = trimRoleInfoEntries(matchRoleInfo(getRoleInfoSubject(copy, game), game));
  return JSON.stringify(copy);
}

/**
 * Edits are saved as they happen (persistPlayerDraft), so the timeline is not written per change. Opening a
 * seat in the player sheet starts an edit session; finishPlayerEdit closes it and writes one "更新" entry
 * when the player ended up different from how the session found them.
 */
export function beginPlayerEdit(playerId) {
  const game = getActiveGame();
  const player = game?.players.find((item) => item.id === playerId);
  state.notes.ui.playerEditSession = player
    ? { playerId, signature: getPlayerEditSignature(player, game) }
    : null;
}

export function finishPlayerEdit() {
  const session = state.notes.ui.playerEditSession;
  state.notes.ui.playerEditSession = null;
  state.notes.ui.playerSheetOpen = false;
  const game = getActiveGame();
  const player = session && game?.players.find((item) => item.id === session.playerId);
  if (!player) {
    return false;
  }

  if (getPlayerDraft(player.id)) {
    persistPlayerDraft(player.id, session);
  }
  if (getPlayerEditSignature(player, game) === session.signature) {
    // Untouched, or changed and changed back: nothing for the timeline.
    return false;
  }

  player.roleInfo = trimRoleInfoEntries(matchRoleInfo(getRoleInfoSubject(player, game), game));
  syncAbilityRecordsForPlayer(game, player, getAbilityRecordSource(game));

  game.timeline.unshift({
    id: createId("note"),
    type: "info",
    phaseType: game.phaseType, phaseNumber: game.phaseNumber,
    phase: formatPhaseLabel(game.phaseType, game.phaseNumber),
    text: `${getPlayerLabel(player, game)} 更新：${buildPlayerSaveSummary(player, game, JSON.parse(session.signature))}`,
    createdAt: new Date().toISOString(),
  });
  saveNotesState({ historyGroup: session });
  return true;
}

/** Puts the draft of the player into the game, without saving the game. Returns whether there was one. */
function commitPlayerDraft(playerId) {
  const game = getActiveGame();
  const player = game?.players.find((item) => item.id === playerId);
  const draft = getPlayerDraft(playerId);
  if (!player || !draft) {
    return false;
  }

  const savedDraft = clonePlayerForDraft(draft);
  savedDraft.roleInfo = matchRoleInfo(getRoleInfoSubject(savedDraft, game), game);
  if (savedDraft.overlayRoleInfo && !savedDraft.overlayRoleInfo.records.length) {
    savedDraft.overlayRoleInfo = undefined;
  }
  Object.assign(player, savedDraft);
  syncAbilityRecordsForPlayer(game, player, getAbilityRecordSource(game));
  // A changed death decides whether the player's votes were dead votes.
  syncAutoGhostVotes(game);
  settleMarks(game);
  // Saved, so the draft is done: a draft left behind would later write stale values (seat, status set from
  // the timeline) back over the player.
  clearPlayerDraft(playerId);
  return true;
}

export function persistPlayerDraft(playerId, historyGroup) {
  if (commitPlayerDraft(playerId)) saveNotesState({ historyGroup });
}

// What changing 真实身份 changes along with it.
const CHARACTER_FIELDS = ["trueRole", "trueAlignment", "trueAlignmentManual", "newRoleFirstNight", "newRoleNight", "roleInfo"];

/** The player's character as it is now, to put it back later. */
export const copyCharacter = (player) => structuredClone(Object.fromEntries(CHARACTER_FIELDS.map((field) => [field, player[field]])));

/**
 * Another character in the course of the game (接任恶魔), as if chosen in the player's sheet, but that the alignment does
 * not change with it. The caller saves the game.
 */
export function changeCharacter(playerId, roleName) {
  const draft = ensurePlayerDraftForId(playerId);
  if (!draft) return;
  const alignment = getTrueAlignment(draft, resolveRoleName);
  updatePlayerDraftField(playerId, "trueRole", roleName);
  if (alignment && alignment !== draft.trueAlignment) updatePlayerDraftField(playerId, "trueAlignment", alignment);
  commitPlayerDraft(playerId);
}

/** Puts back a character copied by copyCharacter. The caller saves the game. */
export function putBackCharacter(playerId, character) {
  const draft = ensurePlayerDraftForId(playerId);
  if (!draft) return;
  Object.assign(draft, structuredClone(character));
  commitPlayerDraft(playerId);
  // As it was to the letter: writing it into the game fills in what an empty ability record had left out.
  Object.assign(getActiveGame().players.find((player) => player.id === playerId), structuredClone(character));
}

export function updatePlayerField(playerId, field, value) {
  return updatePlayerDraftField(playerId, field, value);
}

export function togglePlayerStoryMarker(playerId, marker) {
  const draft = ensurePlayerDraftForId(playerId);
  const token = String(marker || "").trim();
  if (!draft || !token) {
    return false;
  }

  const markers = splitMarkers(draft.storytellerNotes);
  const nextMarkers = markers.includes(token)
    ? markers.filter((item) => item !== token)
    : [...markers, token];

  setStorytellerNotes(draft, nextMarkers.join("、"));
  return true;
}

function getPlayerFieldCycleValues(field) {
  if (field === "alignment") {
    return ["unknown", "good", "evil", "suspect"];
  }

  if (field === "condition") {
    return ["unknown", "sober", "poisoned"];
  }

  return [];
}

// 状态 cycles 存 → 夜 → 处 → 白 → ? → 存. 白 (died during the day to an ability: Psychopath, Golem, Slayer ...)
// is not a stored status: it is the non-execution dead status with death cause "day", the same record
// the death editor's 死因 select writes, so saves, backups and the deduction need no new value. An
// exiled traveller (death cause "exile", same dead status) stands on the 白 step.
const statusCycleSteps = ["alive", "night", "executed", "day", "unclear"];

function getStatusCycleStep(player) {
  if (player.status === "night-dead") {
    return ["day", "exile"].includes(player.death?.cause) ? "day" : "night";
  }

  return statusCycleSteps.includes(player.status) ? player.status : "alive";
}

function cyclePlayerStatus(draft) {
  const game = getActiveGame();
  const next = statusCycleSteps[(statusCycleSteps.indexOf(getStatusCycleStep(draft)) + 1) % statusCycleSteps.length];
  if (next === "day") {
    applyDeathCause(draft, "day", game);
  } else {
    applyStatusChange(draft, next === "night" ? "night-dead" : next, game);
  }
  return true;
}

export function cyclePlayerFieldValue(playerId, field) {
  const draft = ensurePlayerDraftForId(playerId);
  if (!draft) {
    return false;
  }

  if (field === "status") {
    return cyclePlayerStatus(draft);
  }

  const values = getPlayerFieldCycleValues(field);
  if (!values.length) {
    return false;
  }

  const currentValue =
    field === "condition" && draft[field] === "drunk" ? "poisoned" : draft[field];
  const currentIndex = values.indexOf(currentValue);
  const nextValue = values[(currentIndex + 1 + values.length) % values.length];
  return updatePlayerDraftField(playerId, field, nextValue);
}
