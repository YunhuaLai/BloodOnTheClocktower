import { getGameScript, isBaseRole, isFabledRole, isTravellerRole, normalizeMatchText } from "./notes-claims.js";
import { normalizeAutoExecutionApplied, normalizeAutoExileApplied, normalizeDayRecords, syncAutoExecutionStatuses } from "./notes/notes-day-records.js";
import { normalizeDeath, normalizeGhostVoteSource } from "./notes/notes-death.js";
import { createGameBackupEnvelope, createNotesBackupEnvelope, getImportableGames, supportsNotesVersion, NOTES_SCHEMA_VERSION } from "./notes/notes-backup.js";
import { getMaxSeatNumber, isTravellerPlayer } from "./notes/notes-core.js";
import { remapGameSeats } from "./notes/notes-seat-remap.js";
import { cloneRoleInfoRecords, createEmptyPhasedRoleInfo, isPhasedRoleInfo } from "./notes/notes-role-info-records.js";
import { CUSTOM_ROLE_SOURCE_NAME, FREE_ROLE_SOURCE_NAME, LEGACY_CUSTOM_ROLE_SOURCE_NAME, noteAlignmentOptions, noteConditionOptions, noteModeOptions, notePlayerViewOptions, noteStatusOptions, noteTagOptions, notesStorageKey, notesUiPrefsStorageKey, phaseTypeOptions, scriptModeOptions, state, timelineTypeOptions } from "./state.js";
import { createId, getOptionLabel } from "./utils.js";

const NOTES_SAVE_DELAY_MS = 250;
let notesSaveTimer = null;

// Why the notes are not reaching localStorage, for the page's banner (see notes-save-alert.js):
// "" = the last write worked; "write-failed" = setItem threw (storage full, private mode, storage
// disabled); "load-blocked" = the stored notes could not be read and could not be set aside either,
// so writing would overwrite them. Listeners hear only changes, so repeated failures (the debounced
// save runs on every edit) never repeat the banner.
let notesSaveProblem = "";
const notesSaveListeners = new Set();
// A stored blob that could not be read is copied to its own key (this prefix + a timestamp) before
// anything is written over it.
export const unreadableNotesKeyPrefix = `${notesStorageKey}-unreadable-`;
// Stored games that normalizeGame could not read, kept as they were and written back after the
// readable ones, so a load-time bug in one game never deletes it.
let unreadableStoredGames = [];
// Keep this container stable when a future release bumps individual game versions.
const storageFormat = 3;
const legacyKey = "botc-game-notes-v1";
const migrationKey = notesStorageKey + "-source";
// When the old key was copied: 「导出旧版数据」 offers only the games an old page changed after it.
const migrationTimeKey = notesStorageKey + "-migrated-at";
let loadedRaw;
let storageWarning = "";
// Set when the old key could not be copied to the new one (storage full): the notes are shown from the
// old key, read-only, and the copy is tried again on the next load.
let migrationCopyFailed = false;

function fingerprint(raw) {
  if (raw == null) return "absent";
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) hash = Math.imul(hash ^ raw.charCodeAt(i), 16777619);
  return raw.length + ":" + hash;
}

function readNotesStorage() {
  const storage = window.localStorage;
  let raw = storage.getItem(notesStorageKey);
  const source = storage.getItem(legacyKey);
  const marker = storage.getItem(migrationKey);
  if (raw == null && marker == null && source != null) {
    // Copy verbatim before normalizing. A failed copy can be retried on reload.
    try {
      storage.setItem(notesStorageKey, source);
    } catch (error) {
      console.warn("Could not copy the game notes to their new key; showing them read-only", error);
      migrationCopyFailed = true;
      return source;
    }
    raw = source;
  }
  // The page may have stopped after copying but before recording the source.
  if (marker == null && source != null && raw === source) {
    try {
      storage.setItem(migrationTimeKey, new Date().toISOString());
      storage.setItem(migrationKey, fingerprint(source));
    } catch (error) {
      // Without the record a save would look like an old page's change: stay read-only, retry next load.
      console.warn("Could not record the copy of the game notes; showing them read-only", error);
      migrationCopyFailed = true;
      return raw;
    }
  }
  if ((marker ?? "absent") !== fingerprint(source) && raw !== source) {
    storageWarning = "legacy-changed";
    setNotesSaveProblem(storageWarning);
  }
  return raw;
}

if (typeof window !== "undefined") {
  window.addEventListener?.("storage", (event) => {
    if (!state.notes.loaded || notesWritesBlocked || notesSaveProblem === "write-failed") return;
    if (event.key === legacyKey) {
      storageWarning = "legacy-changed";
      if (notesSaveProblem !== "other-tab") setNotesSaveProblem(storageWarning);
    } else if (event.key === notesStorageKey && event.newValue !== loadedRaw) {
      setNotesSaveProblem("other-tab");
    }
  });
}

export function protectedGameIds() {
  if (notesWritesBlocked || notesSaveProblem === "write-failed" ||
      state.notes.games.some((game) => !supportsNotesVersion(game)) ||
      window.localStorage.getItem(notesStorageKey) !== loadedRaw) {
    throw new Error("本机笔记未安全保存或已在其他页面修改，请先导出备份再刷新页面。");
  }
  return new Set(unreadableStoredGames.map((game) => game?.id).filter(Boolean));
}

/**
 * The games an old page (from before the notes moved to their new key) created or changed after the copy,
 * as an importable backup, or null. Used by the 「旧版页面修改了笔记」 banner: the old data is never merged
 * by itself, and games untouched since the copy are left out so importing does not duplicate them.
 */
export function getLegacyNotesBackup() {
  try {
    const storage = window.localStorage;
    const raw = storage.getItem(legacyKey);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray(parsed.games)) {
      return null;
    }
    const migratedAt = Date.parse(storage.getItem(migrationTimeKey) || "");
    const changedAt = (game) => Date.parse(game?.updatedAt || game?.createdAt || "");
    const here = new Map(state.notes.games.map((game) => [game.id, game]));
    const games = parsed.games.filter((game) => {
      const time = changedAt(game);
      // An old page that syncs also pulls in what this page changed: those are already here.
      const mine = here.get(game?.id);
      if (mine && Number.isFinite(time) && changedAt(mine) >= time) {
        return false;
      }
      return !Number.isFinite(migratedAt) || !Number.isFinite(time) || time > migratedAt;
    });
    return games.length ? createNotesBackupEnvelope(games, "") : null;
  } catch (error) {
    console.warn("Could not read the old game notes", error);
    return null;
  }
}

/** The user has dealt with the old key's changes: stop warning until it changes again. */
export function acknowledgeLegacyNotesChange() {
  try {
    const storage = window.localStorage;
    storage.setItem(migrationKey, fingerprint(storage.getItem(legacyKey)));
  } catch (error) {
    console.warn("Could not record that the old game notes were handled", error);
    return false;
  }
  if (storageWarning === "legacy-changed") {
    // Games this version cannot read are still kept as they are: keep saying so.
    storageWarning = unreadableStoredGames.some((game) => !supportsNotesVersion(game)) ? "upgrade" : "";
  }
  if (notesSaveProblem === "legacy-changed") {
    setNotesSaveProblem(storageWarning);
  }
  return true;
}
let notesWritesBlocked = false;

export function getNotesSaveProblem() {
  return notesSaveProblem;
}

export function onNotesSaveProblemChange(listener) {
  notesSaveListeners.add(listener);
  return () => notesSaveListeners.delete(listener);
}

function setNotesSaveProblem(problem) {
  if (problem === notesSaveProblem) {
    return;
  }
  notesSaveProblem = problem;
  notesSaveListeners.forEach((listener) => {
    try {
      listener(problem);
    } catch (error) {
      console.warn("Notes save status listener failed", error);
    }
  });
}

export function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function createDefaultSetupDraft() {
  return {
    title: "",
    scriptMode: "script",
    scriptId: "",
    scriptName: "",
    scriptQuery: "",
    setupError: "",
    customRoleIds: [],
    customRoleQuery: "",
    customRoleType: "all",
    sourceScriptName: "",
    fabledRoleIds: [],
    fabledRoleQuery: "",
    scriptImportText: "",
    scriptImportResult: null,
    playerCount: 10,
    selfSeat: 1,
    mode: "player",
  };
}

// The draft a new game starts from: carries over the latest game's role source, script, player count
// and perspective (never its seat or title), so back-to-back games need no re-entry.
export function createSetupDraftFromGames(games) {
  const draft = createDefaultSetupDraft();
  const lastGame = Array.isArray(games) ? games[0] : null;
  if (!lastGame || typeof lastGame !== "object") {
    return draft;
  }

  draft.scriptMode = getValidScriptMode(lastGame.scriptMode);
  if (draft.scriptMode === "script") {
    const script = getGameScript(lastGame);
    draft.scriptId = script?.id || "";
    draft.scriptName = script?.name || "";
  } else if (draft.scriptMode === "custom") {
    // The default name stays out of the box (the placeholder shows it); a name the player typed carries over.
    const name = String(lastGame.scriptName || "").trim();
    draft.scriptName = name === CUSTOM_ROLE_SOURCE_NAME || name === LEGACY_CUSTOM_ROLE_SOURCE_NAME ? "" : name;
    draft.customRoleIds = normalizeCustomRoleIds(lastGame.customRoleIds);
  }
  if (draft.scriptMode !== "script") {
    draft.fabledRoleIds = normalizeFabledRoleIds(lastGame.fabledRoleIds);
  }
  draft.playerCount = clampNumber(Number(lastGame.playerCount) || 10, 5, 15);
  draft.mode = noteModeOptions.some((option) => option.value === lastGame.mode)
    ? lastGame.mode
    : "player";
  return draft;
}

function getScriptSearchFields(script) {
  return [script.name, script.en, script.id, script.englishName];
}

// Resolves the 更多剧本 search text: an exact name/id match wins, otherwise the first partial match.
// `alternatives` counts the other partial matches so the page can say the pick is ambiguous.
export function resolveScriptQuery(query) {
  const normalizedQuery = normalizeMatchText(query);
  if (!normalizedQuery) {
    return { script: null, exact: false, alternatives: 0 };
  }

  const exact = state.scripts.find((item) =>
    getScriptSearchFields(item).some((value) => normalizeMatchText(value) === normalizedQuery),
  );
  if (exact) {
    return { script: exact, exact: true, alternatives: 0 };
  }

  const matches = state.scripts.filter((item) =>
    getScriptSearchFields(item).some((value) => normalizeMatchText(value).includes(normalizedQuery)),
  );
  return { script: matches[0] || null, exact: false, alternatives: Math.max(matches.length - 1, 0) };
}

// The create page only lets a script-mode game through once it names a real script.
// Other create paths (import, tests) keep using createGameFromSetup's lenient matching.
export function validateSetupDraft(draft) {
  if (getValidScriptMode(draft?.scriptMode) !== "script") {
    return { ok: true, script: null, error: "" };
  }

  const script = state.scripts.find((item) => item.id === String(draft?.scriptId || ""));
  if (script) {
    return { ok: true, script, error: "" };
  }

  const query = String(draft?.scriptQuery || draft?.scriptName || "").trim();
  return {
    ok: false,
    script: null,
    error: query ? `找不到剧本“${query}”，请从列表中选择。` : "请先选择剧本。",
  };
}

function createNotesUiState() {
  return {
    screen: "home",
    activeTab: "players",
    playerView: "list",
    selectedPlayerId: "",
    selectedSavedGameIds: [],
    abilityTextExpanded: false,
    scriptSheetOpen: false,
    playerSheetOpen: false,
    // { playerId, signature } of the seat open in the player sheet; closing it writes one timeline entry
    // when the player changed (see finishPlayerEdit).
    playerEditSession: null,
    creatingGame: false,
    setupDraft: createDefaultSetupDraft(),
    playerDrafts: {},
    // 时间线 tab, this page session only: the "+ 记一条" sheet, what is typed in it, and the past day
    // whose nominations are being filled in (0 = none).
    timelineComposeOpen: false,
    timelineDraft: { type: "info", text: "" },
    timelineEditDay: 0,
    // Nomination cards of the day panel opened or folded by hand ({ [nominationId]: boolean }); without
    // an entry a card is open until someone is nominated, then folds to one line. Not saved. They
    // belong to the game nominationExpandedGameId (another game's are ignored, see
    // getNominationExpandedOverrides).
    nominationExpanded: {},
    nominationExpandedGameId: "",
    // The last deleted nomination, for 撤销: { gameId, dayNumber, index, nomination, announced }.
    // announced: its status line has been read out once. Not saved.
    deletedNomination: null,
    // The header's phase picker sheet, and how many rounds it lists beyond the usual (更多轮次).
    phasePickerOpen: false,
    phasePickerExtraRounds: 0,
  };
}

export function normalizePlayerView(value) {
  return notePlayerViewOptions.some((option) => option.value === value) ? value : "list";
}

// 总览 and 玩家 became one 玩家 tab: older code paths and states that still say "overview" land on it.
export function normalizeNotesTab(tab) {
  return !tab || tab === "overview" ? "players" : tab;
}

function loadNotesUiPrefs() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(notesUiPrefsStorageKey) || "{}");
    return { playerView: normalizePlayerView(parsed?.playerView) };
  } catch (error) {
    return { playerView: "list" };
  }
}

export function setPlayerView(view) {
  ensureNotesState();
  state.notes.ui.playerView = normalizePlayerView(view);
  try {
    window.localStorage.setItem(
      notesUiPrefsStorageKey,
      JSON.stringify({ playerView: state.notes.ui.playerView }),
    );
  } catch (error) {
    console.warn("Failed to save notes view preference", error);
  }
}

function createDefaultInference() {
  return {
    summary: "",
    goodTeam: "",
    evilTeam: "",
    plan: "",
  };
}

export function createDefaultStorytellerState() {
  return {
    bluffs: [],
    setupNotes: "",
    publicNotes: "",
    privacyShield: false,
  };
}

// A traveller's joinedDay: the first day they are in play (1-99), or null when not known, which reads
// as "there from the start" (deduction/timeline.js getJoinedDay). Games saved before the field
// existed have none.
export function normalizeJoinedDay(value) {
  const day = Math.trunc(Number(value));
  return Number.isFinite(day) && day >= 1 ? Math.min(day, 99) : null;
}

// The day a traveller added now joins: the current day number (night N comes before day N, so a
// traveller added on night N joins for day N).
export function getDefaultTravellerJoinedDay(game) {
  return normalizeJoinedDay(game?.phaseNumber) || 1;
}

export function createDefaultPlayer(seat, options = {}) {
  const isTraveller = Boolean(options.isTraveller || options.seatType === "traveller");
  return {
    id: createId("player"),
    seat,
    isTraveller,
    seatType: isTraveller ? "traveller" : "player",
    name: "",
    claim: options.claim || "",
    alignment: "unknown",
    status: "alive",
    death: null,
    ghostVoteUsed: false,
    ghostVoteSource: "",
    condition: "unknown",
    tags: [],
    extraInfo: "",
    notes: "",
    roleInfo: createEmptyRoleInfo(),
    acquiredAbilities: [],
    trueRole: options.trueRole || "",
    trueAlignment: options.trueAlignment || "unknown",
    storytellerNotes: "",
    newRoleFirstNight: Boolean(options.newRoleFirstNight),
    joinedDay: isTraveller ? normalizeJoinedDay(options.joinedDay) : null,
  };
}

export function createEmptyRoleInfo(roleId = "") {
  return createEmptyPhasedRoleInfo(roleId);
}

// Unphased entry container ({ targetEntries, resultEntries }); used inside acquired-ability records,
// where the enclosing record already carries the phase.
export function createEmptyRoleInfoEntries(roleId = "") {
  return {
    version: 2,
    roleId,
    targetEntries: [],
    resultEntries: [],
  };
}

export function cloneRoleInfoEntries(entries) {
  return Array.isArray(entries)
    ? entries.map((entry) => ({ ...(entry || {}) }))
    : [];
}

// Keeps whichever format is stored: v3 phase records, v2 rows or the legacy profile/entries format.
// Older formats are migrated lazily by ensureRoleInfoMatchesClaim, which knows the role's timing.
export function cloneRoleInfo(roleInfo) {
  const info = roleInfo || {};
  if (isPhasedRoleInfo(info)) {
    return {
      version: 3,
      roleId: String(info.roleId || ""),
      records: cloneRoleInfoRecords(info.records),
    };
  }

  return {
    version: Number(info.version) === 2 ? 2 : info.version || 2,
    roleId: info.roleId || "",
    targetEntries: cloneRoleInfoEntries(info.targetEntries),
    resultEntries: cloneRoleInfoEntries(info.resultEntries),
    profile: info.profile || "",
    entries: cloneRoleInfoEntries(info.entries),
  };
}

export function cloneSuspectedRoles(records) {
  return Array.isArray(records)
    ? records.map((record) => ({
        role: String(record?.role ?? ""),
        note: String(record?.note ?? ""),
      }))
    : [];
}

export function clonePlayerForDraft(player) {
  return {
    ...player,
    death: player.death ? { ...player.death } : null,
    tags: [...(player.tags || [])],
    roleInfo: cloneRoleInfo(player.roleInfo),
    acquiredAbilities: cloneAcquiredAbilities(player.acquiredAbilities),
  };
}

export function cloneAcquiredAbilities(abilities) {
  const phaseNumber = (value) => clampNumber(Math.trunc(Number(value)) || 1, 1, 99);
  return (Array.isArray(abilities) ? abilities : []).filter((item) => item && typeof item === "object").map((item) => ({
    id: String(item.id || createId("acquired")),
    source: item.source === "storyteller" ? "storyteller" : "player",
    ownerRole: String(item.ownerRole || ""),
    role: String(item.role || ""),
    kind: item.kind === "replaceable" ? "replaceable" : "continuous",
    status: ["pending", "active", "ended"].includes(item.status) ? item.status : "pending",
    certainty: ["known", "suspected", "unknown"].includes(item.certainty) ? item.certainty : "unknown",
    startPhaseType: item.startPhaseType === "day" ? "day" : "night",
    startPhaseNumber: phaseNumber(item.startPhaseNumber),
    endPhaseType: item.endPhaseType === "day" ? "day" : "night",
    endPhaseNumber: item.endPhaseNumber ? phaseNumber(item.endPhaseNumber) : null,
    sourceSeat: String(item.sourceSeat || ""),
    note: String(item.note || ""),
    records: (Array.isArray(item.records) ? item.records : []).filter((record) => record && typeof record === "object").map((record) => ({
      phaseType: record.phaseType === "day" ? "day" : "night",
      phaseNumber: phaseNumber(record.phaseNumber),
      roleInfo: cloneRoleInfo(record.roleInfo),
    })),
  }));
}

function createPlayersForCount(playerCount) {
  return Array.from({ length: playerCount }, (_, index) =>
    createDefaultPlayer(index + 1),
  );
}

function findScriptFromSetup(setup) {
  const query = normalizeMatchText(setup?.scriptName);
  if (query) {
    const script =
      state.scripts.find((item) =>
        [item.name, item.en, item.id, item.englishName].some(
          (value) => normalizeMatchText(value) === query,
        ),
      ) ||
      state.scripts.find((item) =>
        [item.name, item.en, item.id, item.englishName].some((value) =>
          normalizeMatchText(value).includes(query),
        ),
      );

    if (script) {
      return script;
    }
  }

  const scriptId = String(setup?.scriptId || "").trim();
  return state.scripts.find((item) => item.id === scriptId) || null;
}

function getValidScriptMode(value) {
  return scriptModeOptions.some((option) => option.value === value)
    ? value
    : "script";
}

function normalizeRoleIds(roleIds, predicate = () => true) {
  const rolesById = new Map(state.roles.map((role) => [role.id, role]));
  return [
    ...new Set(
      (Array.isArray(roleIds) ? roleIds : [])
        .map((roleId) => String(roleId || "").trim())
        .filter(Boolean),
    ),
  ].filter((roleId) => {
    const role = rolesById.get(roleId);
    return !rolesById.size || (role && predicate(role));
  });
}

function normalizeCustomRoleIds(roleIds) {
  return normalizeRoleIds(roleIds, isBaseRole);
}

function normalizeFabledRoleIds(roleIds) {
  return normalizeRoleIds(roleIds, isFabledRole);
}

function normalizeTravellerRoleIds(roleIds) {
  return normalizeRoleIds(roleIds, isTravellerRole);
}

// A custom game keeps the name its player typed; only the old built-in default is renamed.
function getCustomRoleSourceName(value) {
  const name = String(value || "").trim();
  return !name || name === LEGACY_CUSTOM_ROLE_SOURCE_NAME ? CUSTOM_ROLE_SOURCE_NAME : name;
}

export function createGameFromSetup(setup, nextIndex = 1) {
  const scriptMode = getValidScriptMode(setup.scriptMode);
  const customRoleIds =
    scriptMode === "custom" ? normalizeCustomRoleIds(setup.customRoleIds) : [];
  const fabledRoleIds = normalizeFabledRoleIds(setup.fabledRoleIds);
  const travellerRoleIds = normalizeTravellerRoleIds(setup.travellerRoleIds);
  const script = scriptMode === "script" ? findScriptFromSetup(setup) : null;
  const playerCount = clampNumber(Number(setup.playerCount) || 10, 5, 15);
  const mode = noteModeOptions.some((option) => option.value === setup.mode)
    ? setup.mode
    : "player";
  const selfSeat =
    mode === "storyteller"
      ? 1
      : clampNumber(Number(setup.selfSeat) || 1, 1, playerCount);
  const title = String(setup.title || "").trim() || `第 ${nextIndex} 局`;
  const scriptName = String(setup.scriptName || "").trim();
  const customScriptName = scriptName || CUSTOM_ROLE_SOURCE_NAME;

  const now = new Date().toISOString();

  return {
    id: createId("game"),
    title,
    scriptMode,
    scriptId: scriptMode === "script" ? script?.id || "" : "",
    scriptName: scriptMode === "free" ? FREE_ROLE_SOURCE_NAME : scriptMode === "custom" ? customScriptName : script?.name || scriptName,
    customRoleIds,
    fabledRoleIds,
    travellerRoleIds,
    playerCount,
    selfSeat,
    mode,
    favorite: false,
    phaseType: "night",
    phaseNumber: 1,
    createdAt: now,
    updatedAt: now,
    players: createPlayersForCount(playerCount),
    timeline: [],
    suspectedRoles: [],
    dayRecords: [],
    autoExecutionApplied: [],
    autoExileApplied: [],
    inference: createDefaultInference(),
    storyteller: createDefaultStorytellerState(),
  };
}

function parseLegacyPhase(game) {
  const storedType = phaseTypeOptions.some(
    (option) => option.value === game?.phaseType,
  )
    ? game.phaseType
    : "";
  const storedNumber = Number.parseInt(game?.phaseNumber, 10);

  if (storedType && Number.isFinite(storedNumber) && storedNumber > 0) {
    return {
      phaseType: storedType,
      phaseNumber: clampNumber(storedNumber, 1, 99),
    };
  }

  const rawPhase = String(game?.phase || "").trim();
  const parsedNumber = Number.parseInt(rawPhase.match(/\d+/)?.[0] || "1", 10);
  const phaseNumber = clampNumber(
    Number.isFinite(parsedNumber) && parsedNumber > 0 ? parsedNumber : 1,
    1,
    99,
  );

  if (/夜/.test(rawPhase)) {
    return { phaseType: "night", phaseNumber };
  }

  if (/白|昼|天/.test(rawPhase)) {
    return { phaseType: "day", phaseNumber };
  }

  return { phaseType: "day", phaseNumber: 1 };
}

// Retired quick tags. 可信 / 可疑 duplicated the 判断 field, so they become a judgement when none was
// recorded yet; 信息位 and 已确认死亡 are dropped (the claim and the status field already hold them, and
// how the player died is unknown, so the status is not changed).
const legacyTagJudgements = { trusted: "good", suspicious: "suspect" };

function migrateLegacyTagJudgement(rawTags, alignment) {
  if (alignment !== "unknown") {
    return alignment;
  }
  const judgements = [...new Set(rawTags.map((tag) => legacyTagJudgements[tag]).filter(Boolean))];
  if (judgements.length === 1) {
    return judgements[0];
  }
  // Tagged both 可信 and 可疑: the only honest reading is 疑.
  return judgements.length > 1 ? "suspect" : alignment;
}

function normalizePlayer(player, index, options = {}) {
  const validTags = new Set(noteTagOptions.map((tag) => tag.value));
  const rawTags = Array.isArray(player?.tags) ? player.tags : [];
  const tags = [...new Set(rawTags.filter((tag) => validTags.has(tag)))];
  const rawStatus = player?.status === "dead" ? "night-dead" : player?.status;
  const status = noteStatusOptions.some((option) => option.value === rawStatus)
    ? rawStatus
    : "alive";
  // 醉酒 is kept as stored: the storyteller view sets it apart from 中毒, and the player view already
  // shows and cycles it as 中毒/醉酒 (notes-player-render.js / notes-player-actions.js).
  const condition = noteConditionOptions.some(
    (option) => option.value === player?.condition,
  )
    ? player.condition
    : "unknown";
  const alignment = migrateLegacyTagJudgement(
    rawTags,
    noteAlignmentOptions.some((option) => option.value === player?.alignment)
      ? player.alignment
      : "unknown",
  );
  const trueAlignment = noteAlignmentOptions.some(
    (option) => option.value === player?.trueAlignment,
  )
    ? player.trueAlignment
    : "unknown";
  const isTraveller = Boolean(
    options.isTraveller ||
      player?.isTraveller ||
      player?.seatType === "traveller",
  );
  const seat = clampNumber(Number(player?.seat) || index + 1, 1, 25);
  const notesParts = [String(player?.notes || "").trim()];

  if (player?.votes) {
    notesParts.push(`投票/提名：${String(player.votes).trim()}`);
  }

  return {
    id: player?.id || createId("player"),
    seat,
    isTraveller,
    seatType: isTraveller ? "traveller" : "player",
    name: player?.name || "",
    claim: player?.claim || "",
    alignment,
    status,
    death: normalizeDeath(player?.death, status),
    ghostVoteUsed: status !== "alive" && Boolean(player?.ghostVoteUsed),
    // Older saves have no source: a ghost vote marked there counts as marked by hand.
    ghostVoteSource: status !== "alive" ? normalizeGhostVoteSource({ ...player, status }) : "",
    condition,
    tags,
    extraInfo: player?.extraInfo || player?.summary || "",
    notes: notesParts.filter(Boolean).join("\n"),
    roleInfo: cloneRoleInfo(player?.roleInfo),
    acquiredAbilities: cloneAcquiredAbilities(player?.acquiredAbilities),
    trueRole: player?.trueRole || "",
    trueAlignment,
    storytellerNotes: player?.storytellerNotes || "",
    newRoleFirstNight: Boolean(player?.newRoleFirstNight),
    joinedDay: isTraveller ? normalizeJoinedDay(player?.joinedDay) : null,
  };
}

function normalizeTimelineEntry(entry, game) {
  const type = timelineTypeOptions.some((option) => option.value === entry?.type)
    ? entry.type
    : "info";
  const phaseState = parseLegacyPhase(game);

  return {
    id: entry?.id || createId("note"),
    type,
    phase: entry?.phase || `${getOptionLabel(phaseTypeOptions, phaseState.phaseType)} ${phaseState.phaseNumber}`,
    text: entry?.text || "",
    createdAt: entry?.createdAt || new Date().toISOString(),
  };
}

function normalizeInference(inference) {
  return {
    summary: inference?.summary || "",
    goodTeam: inference?.goodTeam || "",
    evilTeam: inference?.evilTeam || "",
    plan: inference?.plan || "",
  };
}

function normalizeStorytellerState(storyteller) {
  return {
    ...createDefaultStorytellerState(),
    ...(storyteller || {}),
    bluffs: Array.isArray(storyteller?.bluffs)
      ? storyteller.bluffs.slice(0, 3).map((value) => String(value || ""))
      : [],
  };
}

// The stored game's seat records (day records, auto executions and exiles), moved from the stored
// seat numbers to the ones normalizeGame gave the same players, and the players' role info likewise
// (in place: `normalizedPlayers` are already copies). A seat two stored players shared is left alone.
// The stored game is not changed; with no seat renumbered its records come back as they are.
function remapLoadedSeats(game, players, normalizedPlayers) {
  const records = {
    dayRecords: game?.dayRecords,
    autoExecutionApplied: game?.autoExecutionApplied,
    autoExileApplied: game?.autoExileApplied,
  };
  const oldSeatCounts = new Map();
  players.forEach((player) => oldSeatCounts.set(player.seat, (oldSeatCounts.get(player.seat) || 0) + 1));
  const seatMap = new Map();
  players.forEach((player) => {
    const next = normalizedPlayers.find((item) => item.id === player.id);
    if (next && next.seat !== player.seat && oldSeatCounts.get(player.seat) === 1) {
      seatMap.set(player.seat, next.seat);
    }
  });
  if (!seatMap.size) {
    return records;
  }

  const target = {
    mode: game?.mode,
    players: normalizedPlayers,
    ...JSON.parse(JSON.stringify({
      dayRecords: Array.isArray(records.dayRecords) ? records.dayRecords : [],
      autoExecutionApplied: Array.isArray(records.autoExecutionApplied) ? records.autoExecutionApplied : [],
      autoExileApplied: Array.isArray(records.autoExileApplied) ? records.autoExileApplied : [],
    })),
  };
  remapGameSeats(target, seatMap, { roles: state.roles });
  return target;
}

export function normalizeGame(game, index) {
  if (!supportsNotesVersion(game)) throw new Error("请升级后再打开此对局。");
  const fallbackSetup = createDefaultSetupDraft();
  const fallbackPhase = parseLegacyPhase(game);
  const scriptMode = getValidScriptMode(
    game?.scriptMode ||
      (Array.isArray(game?.customRoleIds) && game.customRoleIds.length
        ? "custom"
        : "script"),
  );
  const customRoleIds =
    scriptMode === "custom" ? normalizeCustomRoleIds(game?.customRoleIds) : [];
  const fabledRoleIds = normalizeFabledRoleIds([
    ...(Array.isArray(game?.fabledRoleIds) ? game.fabledRoleIds : []),
    ...(Array.isArray(game?.customRoleIds) ? game.customRoleIds : []),
  ]);
  const storedTravellerRoleIds = normalizeTravellerRoleIds(game?.travellerRoleIds);
  const rawPlayerCount =
    Number(game?.playerCount) ||
    (Array.isArray(game?.players) ? game.players.length : 0) ||
    fallbackSetup.playerCount;
  const playerCount = clampNumber(rawPlayerCount, 5, 15);
  const players = Array.isArray(game?.players)
    ? game.players.map((player, playerIndex) =>
        normalizePlayer(player, playerIndex, {
          isTraveller: isTravellerPlayer(player) || playerIndex >= playerCount,
        }),
      )
    : createPlayersForCount(playerCount);

  const residentPlayers = players.filter((player) => !isTravellerPlayer(player));
  const travellerPlayers = players.filter(isTravellerPlayer);

  while (residentPlayers.length < playerCount) {
    residentPlayers.push(createDefaultPlayer(residentPlayers.length + 1));
  }

  const normalizedResidents = residentPlayers
    .slice(0, playerCount)
    .map((player, playerIndex) => ({
      ...player,
      seat: playerIndex + 1,
      isTraveller: false,
      seatType: "player",
    }));
  const normalizedTravellers = travellerPlayers.map((player, travellerIndex) => ({
    ...player,
    seat: playerCount + travellerIndex + 1,
    isTraveller: true,
    seatType: "traveller",
  }));
  const normalizedPlayers = [...normalizedResidents, ...normalizedTravellers];
  // Loading numbers the seats 1..N again (residents, then travellers). A save with a gap in its seats
  // (a traveller at 12 with 11 players) has records that point at the old numbers: they follow their
  // players here, and are then read against the same seat count as at run time (getMaxSeatNumber).
  const seatRecords = remapLoadedSeats(game, players, normalizedPlayers);
  const seatCount = getMaxSeatNumber({ playerCount, players: normalizedPlayers }) || playerCount;
  const travellerRoleIds = [
    ...new Set([
      ...storedTravellerRoleIds,
      ...normalizedTravellers
        .map((player) => {
          const role = state.roles.find((item) =>
            [item.name, item.en, item.id, item.englishName].some(
              (value) => normalizeMatchText(value) === normalizeMatchText(player.trueRole || player.claim),
            ),
          );
          return isTravellerRole(role) ? role.id : "";
        })
        .filter(Boolean),
    ]),
  ];

  const selfSeat = clampNumber(Number(game?.selfSeat) || 1, 1, normalizedPlayers.length || playerCount);
  const mode = noteModeOptions.some((option) => option.value === game?.mode)
    ? game.mode
    : "player";

  const createdAt = game?.createdAt || new Date().toISOString();
  const normalizedGame = {
    id: game?.id || createId("game"),
    title: game?.title || `第 ${index + 1} 局`,
    scriptMode,
    scriptId: scriptMode !== "script" ? "" : game?.scriptId || "",
    scriptName:
      scriptMode === "free"
        ? FREE_ROLE_SOURCE_NAME
        : scriptMode === "custom"
        ? getCustomRoleSourceName(game?.scriptName)
        : game?.scriptName || "",
    customRoleIds,
    fabledRoleIds,
    travellerRoleIds,
    playerCount,
    selfSeat,
    mode,
    favorite: Boolean(game?.favorite),
    phaseType: fallbackPhase.phaseType,
    phaseNumber: fallbackPhase.phaseNumber,
    createdAt,
    updatedAt: game?.updatedAt || createdAt,
    players: normalizedPlayers,
    timeline: Array.isArray(game?.timeline)
      ? game.timeline
          .map((entry) => normalizeTimelineEntry(entry, game))
          .filter((entry) => entry.text)
      : [],
    suspectedRoles: cloneSuspectedRoles(game?.suspectedRoles),
    // Travellers sit after the residents: their seats count too, or their votes and nominations
    // would be dropped on every load.
    dayRecords: normalizeDayRecords(seatRecords.dayRecords, seatCount),
    autoExecutionApplied: normalizeAutoExecutionApplied(seatRecords.autoExecutionApplied, seatCount),
    // The exiles the sync marked a traveller dead for (syncAutoExecutionStatuses); [] when missing.
    autoExileApplied: normalizeAutoExileApplied(seatRecords.autoExileApplied, seatCount),
    inference: normalizeInference(game?.inference),
    storyteller: normalizeStorytellerState(game?.storyteller),
  };

  syncAutoExecutionStatuses(normalizedGame);
  return normalizedGame;
}

function loadNotesState() {
  const fallback = {
    activeGameId: "",
    games: [],
    loaded: true,
    ui: { ...createNotesUiState(), ...loadNotesUiPrefs() },
  };

  unreadableStoredGames = [];
  notesWritesBlocked = false;
  migrationCopyFailed = false;

  let raw = null;
  try {
    storageWarning = "";
    setNotesSaveProblem("");
    loadedRaw = raw = readNotesStorage();
    if (migrationCopyFailed) {
      // Nothing may be written until the copy exists: the next save would be the only copy.
      notesWritesBlocked = true;
      storageWarning = "migrate-blocked";
      setNotesSaveProblem(storageWarning);
    }
  } catch (error) {
    notesWritesBlocked = true;
    setNotesSaveProblem("load-blocked");
    console.warn("Failed to load game notes", error);
    return fallback;
  }
  if (!raw) {
    return fallback;
  }

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.warn("Failed to load game notes", error);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || (parsed.games != null && !Array.isArray(parsed.games))) {
    // Starting empty here would write the empty state over the stored notes at the next save:
    // set them aside first, or refuse to save if that is not possible.
    setAsideUnreadableNotes(raw);
    return fallback;
  }

  if (!supportsNotesVersion(parsed) || parsed.schemaVersion > storageFormat) {
    notesWritesBlocked = true;
    setNotesSaveProblem("upgrade");
    return fallback;
  }
  const games = [];
  (parsed.games || []).forEach((game, index) => {
    try {
      games.push(normalizeGame(game, index));
    } catch (error) {
      console.warn("Failed to load a saved game; it is kept as stored", error);
      unreadableStoredGames.push(game);
      // Saving being off (copy to the new key failed) is the more urgent message, and the old page's changes
      // come first because they can be dealt with (「已处理」 then brings this one back).
      if (!supportsNotesVersion(game) && !notesWritesBlocked && storageWarning !== "legacy-changed") {
        storageWarning = "upgrade";
        setNotesSaveProblem(storageWarning);
      }
    }
  });

  return {
    activeGameId: parsed.activeGameId || "",
    games,
    loaded: true,
    ui: {
      ...createNotesUiState(),
      ...loadNotesUiPrefs(),
    },
  };
}

// The key of an earlier copy of exactly this unreadable blob, if any: reloading a page whose notes
// cannot be read (and that saves nothing) must not add a full copy each time and fill the quota.
function findUnreadableNotesCopy(raw) {
  try {
    const storage = window.localStorage;
    const count = Number(storage.length) || 0;
    for (let index = 0; index < count; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(unreadableNotesKeyPrefix) && storage.getItem(key) === raw) {
        return key;
      }
    }
  } catch (error) {
    console.warn("Could not look for earlier copies of unreadable game notes", error);
  }
  return "";
}

function setAsideUnreadableNotes(raw) {
  const existingCopy = findUnreadableNotesCopy(raw);
  if (existingCopy) {
    console.warn(`Stored game notes could not be read; a copy is already kept under ${existingCopy}`);
    return;
  }

  try {
    window.localStorage.setItem(`${unreadableNotesKeyPrefix}${new Date().toISOString()}`, raw);
    console.warn(`Stored game notes could not be read; a copy was kept under ${unreadableNotesKeyPrefix}*`);
  } catch (error) {
    console.warn("Stored game notes could not be read or copied; saving is off for this page", error);
    notesWritesBlocked = true;
    setNotesSaveProblem("load-blocked");
  }
}

export function getNotesGameCount() {
  if (!state.notes.loaded) {
    state.notes = loadNotesState();
  }

  return state.notes.games.length;
}

// Never throws: the notes in memory stay as they are whether or not they reach localStorage.
function writeNotesState() {
  if (notesWritesBlocked) {
    setNotesSaveProblem(storageWarning || notesSaveProblem || "load-blocked");
    return false;
  }

  try {
    const storage = window.localStorage;
    if (storage.getItem(notesStorageKey) !== loadedRaw) {
      // Another page (another tab of this version) saved since this one loaded: neither overwrites the other.
      setNotesSaveProblem("other-tab");
      return false;
    }
    if (state.notes.games.some((game) => !supportsNotesVersion(game))) {
      setNotesSaveProblem("upgrade");
      return false;
    }
    if ((storage.getItem(migrationKey) ?? "absent") !== fingerprint(storage.getItem(legacyKey))) {
      storageWarning = "legacy-changed";
    }
    const raw = JSON.stringify({
      schemaVersion: storageFormat,
      activeGameId: state.notes.activeGameId,
      games: [...state.notes.games.map((game) => ({ ...game, schemaVersion: NOTES_SCHEMA_VERSION })), ...unreadableStoredGames],
    });
    storage.setItem(notesStorageKey, raw);
    loadedRaw = raw;
  } catch (error) {
    // Warn once per run of failures, not on every debounced save.
    if (notesSaveProblem !== "write-failed") {
      console.warn("Failed to save game notes", error);
    }
    setNotesSaveProblem("write-failed");
    return false;
  }

  setNotesSaveProblem(storageWarning);
  notesSavedListeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.warn("Notes saved listener failed", error);
    }
  });
  return true;
}

// Called after every successful write of the notes to localStorage (云同步 schedules an upload).
const notesSavedListeners = new Set();

export function onNotesSaved(listener) {
  notesSavedListeners.add(listener);
  return () => notesSavedListeners.delete(listener);
}

/**
 * Applies games downloaded by 云同步: `games` (raw game objects) replace the local games with the same id
 * or are added; `removeIds` are deleted. Saves at once. Returns true if anything changed.
 */
export function applyCloudChanges({ games = [], removeIds = [] } = {}) {
  const notes = ensureNotesState();
  const remove = new Set(removeIds);
  const before = notes.games.length;
  let changed = false;

  if (remove.size) {
    notes.games = notes.games.filter((game) => !remove.has(game.id));
    changed = notes.games.length !== before;
  }

  const added = [];
  games.forEach((raw, index) => {
    let normalized;
    try {
      normalized = normalizeGame(raw, notes.games.length + index);
    } catch (error) {
      console.warn("A game from the cloud could not be read; it is left out", error);
      return;
    }
    const existingIndex = notes.games.findIndex((game) => game.id === normalized.id);
    if (existingIndex >= 0) {
      notes.games[existingIndex] = normalized;
    } else {
      added.push(normalized);
    }
    changed = true;
  });
  if (added.length) {
    notes.games = [...added, ...notes.games];
  }

  if (!changed) {
    return false;
  }

  notes.ui.selectedSavedGameIds = (notes.ui.selectedSavedGameIds || []).filter((id) =>
    notes.games.some((game) => game.id === id),
  );
  if (!notes.games.some((game) => game.id === notes.activeGameId)) {
    notes.activeGameId = notes.games[0]?.id || "";
    notes.ui.selectedPlayerId = "";
    if (notes.ui.screen === "game") {
      notes.ui.screen = "home";
    }
  }
  saveNotesState({ immediate: true, touch: false });
  return true;
}

function touchActiveGame() {
  const game = state.notes.games.find(
    (item) => item.id === state.notes.activeGameId,
  );
  if (game) {
    game.updatedAt = new Date().toISOString();
  }
}

export function saveNotesState({ immediate = false, touch = true } = {}) {
  window.clearTimeout(notesSaveTimer);
  notesSaveTimer = null;

  if (touch) {
    touchActiveGame();
  }

  if (immediate) {
    writeNotesState();
    return;
  }

  notesSaveTimer = window.setTimeout(() => {
    notesSaveTimer = null;
    writeNotesState();
  }, NOTES_SAVE_DELAY_MS);
}

export function createActiveGameBackup() {
  const game = getActiveGame();
  if (!game) {
    return null;
  }

  return createGameBackupEnvelope(game);
}

export function createAllGamesBackup() {
  const notes = ensureNotesState();
  return createNotesBackupEnvelope(notes.games, notes.activeGameId);
}

export function importNotesBackup(payload) {
  const notes = ensureNotesState();
  const sourceGames = getImportableGames(payload);

  const usedIds = new Set([...notes.games, ...unreadableStoredGames].map((game) => game?.id));
  const importedGames = sourceGames.map((sourceGame, index) => {
    const normalized = normalizeGame(sourceGame, notes.games.length + index);
    if (usedIds.has(normalized.id)) {
      normalized.id = createId("game");
    }
    usedIds.add(normalized.id);
    normalized.updatedAt = new Date().toISOString();
    return normalized;
  });

  notes.games = [...importedGames, ...notes.games];
  notes.activeGameId = importedGames[0].id;
  notes.ui.selectedPlayerId = "";
  notes.ui.selectedSavedGameIds = [];
  notes.ui.playerSheetOpen = false;
  notes.ui.playerEditSession = null;
  notes.ui.playerDrafts = {};
  notes.ui.activeTab =
    importedGames[0].mode === "storyteller" ? "storyteller" : "players";
  notes.ui.creatingGame = false;
  notes.ui.screen = "home";
  saveNotesState({ immediate: true, touch: false });
  return importedGames.length;
}

// Ids of shared games come from someone else: they go into attributes and the 云同步 table (1..200 characters).
function isUsableGameId(id) {
  return typeof id === "string" && id.length >= 1 && id.length <= 200;
}

/**
 * Reads a shared game (对局分享: the same envelope as 导出, or a bare game) the way an import would, without
 * saving anything: throws when it holds no importable game. Used for the preview before importing.
 */
export function readSharedGame(payload) {
  const [source] = getImportableGames(payload);
  const game = normalizeGame(source, 0);
  if (!isUsableGameId(game.id)) {
    game.id = createId("game");
  }
  return game;
}

/**
 * Saves a shared game (对局分享) on this device and makes it the active game. Goes through the same checks
 * as importing a backup (getImportableGames + normalizeGame). `mode`:
 * - "replace": replaces the local game with the same id (kept in its place, keeps its local star); added
 *   if there is none.
 * - "copy": always a new game with a new id (title marked 副本).
 * - "auto" (default): keeps the shared id unless a local game already has it, then like "copy" without
 *   renaming.
 * The game is marked as changed now, so 云同步 uploads it like any other save. Returns the saved game.
 */
export function importSharedGame(payload, { mode = "auto" } = {}) {
  const notes = ensureNotesState();
  const game = readSharedGame(payload);
  const existingIndex = notes.games.findIndex((item) => item.id === game.id);

  if (mode === "copy" || (mode !== "replace" && existingIndex >= 0) || unreadableStoredGames.some((item) => item?.id === game.id)) {
    const usedIds = new Set([...notes.games, ...unreadableStoredGames].map((item) => item?.id));
    do {
      game.id = createId("game");
    } while (usedIds.has(game.id));
    if (mode === "copy") {
      game.title = `${game.title}（副本）`;
    }
  }

  const replaceIndex = notes.games.findIndex((item) => item.id === game.id);
  game.favorite = replaceIndex >= 0 ? Boolean(notes.games[replaceIndex].favorite) : false;
  game.updatedAt = new Date().toISOString();

  if (replaceIndex >= 0) {
    notes.games[replaceIndex] = game;
  } else {
    notes.games = [game, ...notes.games];
  }

  notes.activeGameId = game.id;
  notes.ui.selectedPlayerId = "";
  notes.ui.selectedSavedGameIds = (notes.ui.selectedSavedGameIds || []).filter((id) =>
    notes.games.some((item) => item.id === id),
  );
  notes.ui.playerSheetOpen = false;
  notes.ui.playerEditSession = null;
  notes.ui.playerDrafts = {};
  notes.ui.activeTab = game.mode === "storyteller" ? "storyteller" : "players";
  notes.ui.creatingGame = false;
  saveNotesState({ immediate: true, touch: false });
  return game;
}

export function flushNotesState() {
  if (notesSaveTimer === null) {
    return;
  }

  window.clearTimeout(notesSaveTimer);
  notesSaveTimer = null;
  writeNotesState();
}

export function ensureNotesState() {
  if (!state.notes.loaded) {
    state.notes = loadNotesState();
  }

  if (!state.notes.ui) {
    state.notes.ui = createNotesUiState();
  }

  if (!state.notes.ui.setupDraft) {
    state.notes.ui.setupDraft = createDefaultSetupDraft();
  } else {
    state.notes.ui.setupDraft = {
      ...createDefaultSetupDraft(),
      ...state.notes.ui.setupDraft,
      customRoleIds: Array.isArray(state.notes.ui.setupDraft.customRoleIds)
        ? state.notes.ui.setupDraft.customRoleIds
        : [],
      fabledRoleIds: Array.isArray(state.notes.ui.setupDraft.fabledRoleIds)
        ? state.notes.ui.setupDraft.fabledRoleIds
        : [],
    };
  }

  if (!state.notes.ui.playerDrafts) {
    state.notes.ui.playerDrafts = {};
  }

  if (!Array.isArray(state.notes.ui.selectedSavedGameIds)) {
    state.notes.ui.selectedSavedGameIds = [];
  }

  if (typeof state.notes.ui.abilityTextExpanded !== "boolean") {
    state.notes.ui.abilityTextExpanded = false;
  }

  state.notes.ui.activeTab = normalizeNotesTab(state.notes.ui.activeTab);
  state.notes.ui.playerView = normalizePlayerView(state.notes.ui.playerView);

  if (!state.notes.games.length) {
    state.notes.activeGameId = "";
    state.notes.ui.screen = state.notes.ui.creatingGame ? "setup" : "home";
    return state.notes;
  }

  const activeGame = state.notes.games.find(
    (game) => game.id === state.notes.activeGameId,
  );

  if (!activeGame) {
    state.notes.activeGameId = state.notes.games[0].id;
  }

  if (!state.notes.ui.selectedPlayerId) {
    const game = state.notes.games.find((item) => item.id === state.notes.activeGameId);
    const selectedSeat = clampNumber(
      Number(game?.selfSeat) || 1,
      1,
      game?.players?.length || game?.playerCount || 1,
    );
    state.notes.ui.selectedPlayerId =
      game?.players.find((player) => player.seat === selectedSeat)?.id ||
      game?.players[0]?.id ||
      "";
  }

  return state.notes;
}

export function getActiveGame() {
  const notes = ensureNotesState();
  if (!notes.activeGameId) {
    return null;
  }

  return notes.games.find((game) => game.id === notes.activeGameId) || null;
}

export function getPlayerDraft(playerId) {
  ensureNotesState();
  return state.notes.ui.playerDrafts[playerId] || null;
}

export function setPlayerDraft(playerId, draft) {
  ensureNotesState();
  state.notes.ui.playerDrafts[playerId] = draft;
}

export function clearPlayerDraft(playerId) {
  ensureNotesState();
  delete state.notes.ui.playerDrafts[playerId];
}

export function getDraftOrPlayer(player) {
  return getPlayerDraft(player.id) || player;
}
