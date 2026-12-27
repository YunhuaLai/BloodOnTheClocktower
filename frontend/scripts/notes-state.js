import { historyFor } from "./notes/notes-claim-history.js";
import { phase, parsePhase } from "./notes/notes-replay.js";
import { profiles, saveProfiles } from "./notes/notes-roster.js";
import { history } from "./notes/notes-history.js";
import { findRoleByName } from "./deduction/role-names.js";
import { getGameScript, isBaseRole, isFabledRole, isTravellerRole, normalizeMatchText } from "./notes-claims.js";
import { normalizeAutoExecutionApplied, normalizeAutoExileApplied, normalizeDayRecords, syncAutoExecutionStatuses } from "./notes/notes-day-records.js";
import { normalizeMarks } from "./notes/night-marks.js";
import { normalizeDeath, normalizeGhostVoteSource } from "./notes/notes-death.js";
import { createGameBackupEnvelope, createNotesBackupEnvelope, getImportableGames, supportsNotesVersion, unsupportedVersionError, NOTES_SCHEMA_VERSION } from "./notes/notes-backup.js";
import { getGameDigest } from "./notes/notes-cloud-merge.js";
import { getMaxSeatNumber, isTravellerPlayer } from "./notes/notes-core.js";
import { copyStoryShield, takeOverStoryShield } from "./notes/notes-story-shield.js";
import { remapGameSeats } from "./notes/notes-seat-remap.js";
import { cloneRoleInfoRecords, createEmptyPhasedRoleInfo, isPhasedRoleInfo } from "./notes/notes-role-info-records.js";
import { acknowledgeLegacyNotes, changedLegacyGames, changedLegacyNotes, claimPendingNotes, clearLegacyNotes, isLegacyNotesKey, legacyNotesCopies, notesSpaceKey, pendingNotesBelongHere, readNotesRecord, readPendingNotes, readStoredNotesSession } from "./notes/notes-spaces.js";
import { commitSpace, hasSlotBody, hydrateNotesStorage, isStagedGame, NOTES_STORAGE_FORMAT, notesWriteFormat, readSlot, readSpace, settleNotesStorage, slotFor, spaceNeedsHydration, stageBodies, trackSlot } from "./notes/notes-storage.js";
import { hasColdStore } from "./notes/notes-cold-store.js";
import { normalizeNights } from "./notes/notes-storyteller-guide-steps.js";
import { CUSTOM_ROLE_SOURCE_NAME, FREE_ROLE_SOURCE_NAME, LEGACY_CUSTOM_ROLE_SOURCE_NAME, noteAlignmentOptions, noteConditionOptions, noteModeOptions, notePlayerViewOptions, noteStatusOptions, noteTagOptions, notesAuthStorageKey, notesStorageKey, notesUiPrefsStorageKey, phaseTypeOptions, scriptModeOptions, state, timelineTypeOptions } from "./state.js";
import { createId, getOptionLabel } from "./utils.js";

const NOTES_SAVE_DELAY_MS = 250;
let notesSaveTimer = null;
let notesDirty = false;

function guardUnsavedNotes(event) {
  if (flushNotesState()) return;
  event.preventDefault();
  event.returnValue = true;
}

// Keep clean pages eligible for the back/forward cache. pagehide still covers
// browsers that skip beforeunload, especially when backgrounded on mobile.
function setNotesDirty(dirty) {
  if (dirty === notesDirty) return;
  notesDirty = dirty;
  if (dirty) window.addEventListener?.("beforeunload", guardUnsavedNotes);
  else window.removeEventListener?.("beforeunload", guardUnsavedNotes);
}

// Why the notes are not reaching localStorage, for the page's banner (see notes-save-alert.js):
// "" = the last write worked; "write-failed" = setItem threw (storage full, private mode, storage
// disabled); "load-blocked" = the stored notes could not be read and could not be set aside either,
// so writing would overwrite them. Listeners hear only changes, so repeated failures (the debounced
// save runs on every edit) never repeat the banner.
let notesSaveProblem = "";
const notesSaveListeners = new Set();
export const unreadableNotesKeyPrefix = `${notesStorageKey}-unreadable-`;
// Where the games are stored (see notes-storage.js), as last read or written: every game of the space,
// in order. `keptSlots` are the ones that are not in state.notes.games, written back after the readable
// ones so that nothing here ever deletes them: a game normalizeGame could not read (a load-time bug in one
// game, a newer format), or one whose body could not be read just now (`missing`).
let storedSlots = [];
let keptSlots = [];
const slotOfGame = new WeakMap();
// The games opened or edited since the last write: compared in full, the others by their outline.
const touchedGameIds = new Set();
// False while the bodies that are missing may still turn up in IndexedDB.
let missingIsFinal = false;
// Whether IndexedDB has answered since the notes were loaded: only then is a missing body really gone.
let coldAnswered = false;
// A game stored in an earlier game format is about to be rewritten: the first write keeps the original record.
let upgradesGames = false;
// The space as a whole was saved by a newer version of the app: how many games it lists.
let newerSpaceGames = 0;
let loadedRaw;
let storageWarning = "";
let notesSpaceId;
let notesSpaceToken = 0;
let savedGameIds = new Set();
let notesWritesBlocked = false;
const notesSpaceListeners = new Set();

export function getNotesSpaceId() {
  if (notesSpaceId === undefined) {
    notesSpaceId = readCachedNotesUserId();
  }
  return notesSpaceId;
}

function readCachedNotesUserId() {
  try {
    return readStoredNotesSession(window.localStorage)?.user.id || "";
  } catch {
    return "";
  }
}

export function getNotesSpaceToken() {
  return notesSpaceToken;
}

export function onNotesSpaceChange(listener) {
  notesSpaceListeners.add(listener);
  return () => notesSpaceListeners.delete(listener);
}

// Runs before the notes of one space make way for another's: what is still being typed belongs to a game of this one.
let beforeSpaceChange = () => {};
export function onBeforeSpaceChange(listener) {
  beforeSpaceChange = listener;
}

export function switchNotesSpace(userId = "") {
  if (typeof userId !== "string") userId = "";
  if (getNotesSpaceId() === userId) return true;

  beforeSpaceChange();
  const saved = flushNotesState();
  notesSpaceId = userId;
  notesSpaceToken += 1;
  state.notes = loadNotesState();
  history.prune([]);
  notifyNotesSpaceListeners();
  return saved;
}

function notifyNotesSpaceListeners() {
  for (const listener of notesSpaceListeners) {
    try {
      listener(notesSpaceToken, getNotesSpaceId());
    } catch (error) {
      console.warn("Notes space change listener failed", error);
    }
  }
}

function refreshStorageWarning({ snapshot = false } = {}) {
  try {
    const storage = window.localStorage;
    const pending = readPendingNotes(storage, { snapshot });
    if (pendingNotesBelongHere(pending, getNotesSpaceId())) {
      if (changedLegacyNotes(storage, pending).length) return "legacy-changed";
      const source = readNotesRecord(pending.raw);
      if (source && (!supportsNotesVersion(source) || source.games?.some((game) => !supportsNotesVersion(game)))) return "upgrade";
    }
  } catch (error) {
    if (storageWarning !== "legacy-pending-blocked") console.warn("Could not copy the legacy game notes", error);
    return "legacy-pending-blocked";
  }
  if (keptSlots.some((slot) => !slot.missing && !supportsNotesVersion(slot.game))) return "upgrade";
  return missingIsFinal && keptSlots.some((slot) => slot.missing) ? "games-missing" : "";
}

if (typeof window !== "undefined") {
  window.addEventListener?.("storage", (event) => {
    if (event.key === notesAuthStorageKey || event.key === null) {
      switchNotesSpace(readCachedNotesUserId());
    }
    if (!state.notes.loaded || notesWritesBlocked || notesSaveProblem === "write-failed") return;
    if (isLegacyNotesKey(event.key)) {
      storageWarning = refreshStorageWarning({ snapshot: true });
      if (notesSaveProblem !== "other-tab") setNotesSaveProblem(storageWarning);
    } else if (event.key === notesSpaceKey(getNotesSpaceId()) && event.newValue !== loadedRaw) {
      setNotesSaveProblem("other-tab");
    }
  });
}

/** The games kept on this device that this page could not read. */
export function getNotesUnreadableIds() {
  return new Set(keptSlots.map((slot) => slot.id).filter(Boolean));
}

export function protectedGameIds() {
  if (notesWritesBlocked || notesDirty ||
      state.notes.games.some((game) => !supportsNotesVersion(game)) ||
      window.localStorage.getItem(notesSpaceKey(getNotesSpaceId())) !== loadedRaw) {
    throw new Error("本机笔记未安全保存或已在其他页面修改，请先导出备份再刷新页面。");
  }
  return getNotesUnreadableIds();
}

/**
 * The games an old page (from before the notes moved to their new key) created or changed after the copy,
 * as an importable backup, or null. Used by the 「旧版页面修改了笔记」 banner: the old data is never merged
 * by itself, and games untouched since the copy are left out so importing does not duplicate them.
 */
export function getLegacyNotesBackup() {
  try {
    const storage = window.localStorage;
    const pending = readPendingNotes(storage);
    if (!pendingNotesBelongHere(pending, getNotesSpaceId())) return null;
    const here = new Map(state.notes.games.map((game) => [game.id, normalizeGame(game, 0)]));
    const games = changedLegacyGames(storage, pending).filter((game) => {
      // An old page that syncs also pulls in what this page changed: those are already here.
      const mine = here.get(game?.id);
      return !mine || !supportsNotesVersion(game) || getGameDigest(mine) !== getGameDigest(normalizeGame(game, 0));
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
    const pending = readPendingNotes(storage);
    if (!pendingNotesBelongHere(pending, getNotesSpaceId())) return false;
    acknowledgeLegacyNotes(storage, pending);
  } catch (error) {
    console.warn("Could not record that the old game notes were handled", error);
    return false;
  }
  storageWarning = refreshStorageWarning();
  if (notesSaveProblem === "legacy-changed") {
    setNotesSaveProblem(storageWarning);
  }
  return true;
}

// The games an old copy holds that this space has no record of at all: not among its games, not among
// the ids it knows were deleted, not among the games it set aside unread. Deleting the copy would be
// the end of them, so it is kept. A game whose body is missing here is not here either: the copy may be
// all that is left of it. A copy that cannot be read at all counts too: there is no telling what is in it.
function legacyGamesNotHere(copies) {
  const notes = ensureNotesState();
  const here = new Set([
    ...notes.games.map((game) => game.id),
    ...getNotesDeletedGameIds(),
    ...keptSlots.filter((slot) => !slot.missing).map((slot) => slot.id),
  ]);
  const games = new Map();
  let unreadable = 0;
  for (const { key, raw } of copies) {
    const record = readNotesRecord(raw);
    if (!record) {
      unreadable += 1;
      continue;
    }
    (record.games || []).forEach((game, index) => {
      const id = game?.id;
      if (isUsableGameId(id) && here.has(id)) return;
      games.set(isUsableGameId(id) ? id : `${key}:${index}`, game);
    });
  }
  return { games: [...games.values()], unreadable };
}

/**
 * The copies of the notes left over from before the account spaces (the snapshot of the old key, and the
 * old keys themselves), as something the user can delete — or null when there is nothing to offer them:
 * no copies left, the copies belong to another account space, or they have not been claimed into a space
 * yet. `ready` is false while any game in those copies is not in this space; nothing is deleted then.
 */
export function getLegacyNotesCleanup() {
  try {
    const storage = window.localStorage;
    const pending = readPendingNotes(storage);
    // An unclaimed snapshot is still the only record of its games: 认领 comes first.
    if (!pending || pending.owner == null || !pendingNotesBelongHere(pending, getNotesSpaceId())) return null;
    const copies = legacyNotesCopies(storage, pending);
    if (!copies.length) return null;
    const { games: absent, unreadable } = legacyGamesNotHere(copies);
    const ids = new Set();
    for (const { raw } of copies) {
      for (const game of readNotesRecord(raw)?.games || []) if (isUsableGameId(game?.id)) ids.add(game.id);
    }
    return {
      keys: copies.map((copy) => copy.key),
      games: ids.size,
      missing: absent.length + unreadable,
      exportable: absent.length,
      ready: !absent.length && !unreadable && !notesWritesBlocked &&
        !["other-tab", "write-failed", "apply-failed", "load-blocked"].includes(notesSaveProblem),
    };
  } catch (error) {
    console.warn("Could not look at the old copies of the game notes", error);
    return null;
  }
}

/** The games only the old copies still hold, as an importable backup, or null. */
export function createLegacyCopiesBackup() {
  try {
    const storage = window.localStorage;
    const pending = readPendingNotes(storage);
    if (!pending || !pendingNotesBelongHere(pending, getNotesSpaceId())) return null;
    const { games } = legacyGamesNotHere(legacyNotesCopies(storage, pending));
    return games.length ? createNotesBackupEnvelope(games, "") : null;
  } catch (error) {
    console.warn("Could not read the old copies of the game notes", error);
    return null;
  }
}

/**
 * Deletes the old copies, once every game in them is also in this space. Returns what was deleted, or
 * null when nothing was: the caller tells the user either way. The notes of this space are written out
 * first, so a copy is never the last thing holding an edit.
 */
export function clearLegacyNotesCopies() {
  const plan = getLegacyNotesCleanup();
  if (!plan?.ready || !flushNotesState()) return null;
  try {
    protectedGameIds();
    clearLegacyNotes(window.localStorage);
  } catch (error) {
    console.warn("Could not delete the old copies of the game notes", error);
    return null;
  }
  storageWarning = refreshStorageWarning();
  setNotesSaveProblem(storageWarning);
  return plan;
}

export function getNotesSaveProblem() {
  return notesSaveProblem;
}

export function onNotesSaveProblemChange(listener) {
  notesSaveListeners.add(listener);
  return () => notesSaveListeners.delete(listener);
}

/**
 * Whether another page of this browser has saved these notes since this page last read or wrote them: what this page
 * shows is then not the latest. Read from the storage itself, a page that was asleep has not heard of it.
 */
export function isNotesOutdated() {
  if (notesSaveProblem === "other-tab") return true;
  if (!state.notes.loaded || notesWritesBlocked) return false;
  try {
    return window.localStorage.getItem(notesSpaceKey(getNotesSpaceId())) !== loadedRaw;
  } catch {
    return false;
  }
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

export function prepareNotesSetup(notes) {
  if (!notes.ui.setupDraftDirty) notes.ui.setupDraft = createSetupDraftFromGames(notes.games);
}

export function markNotesSetupDraftEdited() {
  ensureNotesState().ui.setupDraftDirty = true;
  saveNotesState({ touch: false });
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
    // The seat picked on the ring, whose fields are shown under it.
    ringPlayerId: "",
    // The list of games, this page session only: the search box and what is typed in it, and whether games are being
    // picked for 批量删除.
    savedSearchOpen: false,
    savedQuery: "",
    savedSelecting: false,
    selectedSavedGameIds: [],
    // The menu sheet that is open ("" = none), and the saved game it is about.
    menu: "",
    menuGameId: "",
    // 「记一条信息」: who said it, the phase picked for it ("night:2"), the quick line being typed ({ gameId, text, type }),
    // and whether that line was used the last time: then it has the focus as the sheet opens.
    recordPlayerId: "",
    recordPhase: "",
    recordDraft: null,
    recordByLine: false,
    abilityTextExpanded: false,
    playerSheetOpen: false,
    // { playerId, signature } of the seat open in the player sheet; closing it writes one timeline entry
    // when the player changed (see finishPlayerEdit).
    playerEditSession: null,
    creatingGame: false,
    setupDraft: createDefaultSetupDraft(),
    setupDraftDirty: false,
    playerDrafts: {},
    playerDraftGameId: "",
    // 时间线 tab: the note being typed in 「记一条信息」, and, this page session only, the past day whose nominations are
    // being filled in (0 = none).
    timelineDraft: { type: "info", text: "" },
    timelineDraftGameId: "",
    timelineEditDay: 0,
    // The ring of the 推理 tab: which share it shows, and the seat picked on it (0 = the one with the largest share).
    shareView: "demon",
    shareSeat: 0,
    // Nomination cards of the day panel opened or folded by hand ({ [nominationId]: boolean }); without
    // an entry a card is open until someone is nominated, then folds to one line. Not saved. They
    // belong to the game nominationExpandedGameId (another game's are ignored, see
    // getNominationExpandedOverrides).
    nominationExpanded: {},
    nominationExpandedGameId: "",
    // Where the last deleted nomination was, so the day panel can offer 撤销 in its place:
    // { gameId, dayNumber, index, text, changes, announced }. It keeps no copy of the nomination —
    // that 撤销 is the page's own one-step undo (notes-history.js) — and `changes` is what the history
    // had seen when the card went, so the offer goes away as soon as anything else changes.
    // announced: its status line has been read out once. Not saved.
    nominationUndo: null,
    // The header's phase picker sheet, and how many rounds it lists beyond the usual (更多轮次).
    phasePickerOpen: false,
    phasePickerExtraRounds: 0,
    // { gameId, open }: whether the storyteller's page of that game still puts 分配身份 first
    // (notes-storyteller-view.js). Not saved.
    storySetup: null,
    // The 「可能获胜」 hint of the storyteller's page that was put away: its `key` (notes-storyteller-ending.js).
    // Another state of the grimoire has another key and is hinted at again. Not saved.
    ignoredEnding: "",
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
    // Kept on the device since (notes-story-shield.js). It stays false in every game, as the sync compares digests
    // with those of games that have it.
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
    id: options.id || createId("player"),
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
    ...(player.overlayRoleInfo ? { overlayRoleInfo: cloneRoleInfo(player.overlayRoleInfo) } : {}),
    acquiredAbilities: cloneAcquiredAbilities(player.acquiredAbilities),
  };
}

export function cloneAcquiredAbilities(abilities, legacyPrefix = "") {
  const phaseNumber = (value) => clampNumber(Math.trunc(Number(value)) || 1, 1, 99);
  const records = (Array.isArray(abilities) ? abilities : []).filter((item) => item && typeof item === "object");
  const allocateId = legacyPrefix && createLegacyIdAllocator(records, legacyPrefix);
  return records.map((item, index) => ({
    id: String(item.id || (allocateId ? allocateId(index + 1) : createId("acquired"))),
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

// A compatible legacy game can be normalized independently in two spaces. Assign stable ids to
// its unnamed entries so generated identities don't look like edits to the sync planner.
function createLegacyIdAllocator(records, prefix) {
  const used = new Set(records.filter((item) => item?.id).map((item) => String(item.id)));
  return (position) => {
    const base = `legacy-${prefix}-${position}`;
    let id = base;
    for (let suffix = 2; used.has(id); suffix += 1) {
      id = `${base}-${suffix}`;
    }
    used.add(id);
    return id;
  };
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
    id: options.id,
    ...(phase(player?.joinedPhase) ? { joinedPhase: phase(player.joinedPhase) } : {}),
    seat,
    isTraveller,
    seatType: isTraveller ? "traveller" : "player",
    name: player?.name || "",
    claim: player?.claim || "",
    ...(player?.claim || Array.isArray(player?.claimHistory) ? {
      claimHistory: structuredClone(historyFor({...player,id:options.id}).filter(c => c && typeof c.role === "string")),
    } : {}),
    ...(player?.guessedRole ? { guessedRole:String(player.guessedRole) } : {}),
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
    acquiredAbilities: cloneAcquiredAbilities(player?.acquiredAbilities, `${options.id}-acquired`),
    trueRole: player?.trueRole || "",
    trueAlignment,
    // Set by hand to something else than the characters say (missing otherwise, and in older saves).
    ...(player?.trueAlignmentManual === true ? { trueAlignmentManual: true } : {}),
    // What was recorded for the real character of a 「是X」 player (notes-overlay-role.js); missing until then.
    ...(player?.overlayRoleInfo?.records?.length ? { overlayRoleInfo: cloneRoleInfo(player.overlayRoleInfo) } : {}),
    storytellerNotes: player?.storytellerNotes || "",
    newRoleFirstNight: Boolean(player?.newRoleFirstNight),
    // The night a role that came in later had its 首个夜晚 (missing in older saves).
    ...(Number(player?.newRoleNight) > 0 ? { newRoleNight: clampNumber(Math.trunc(Number(player.newRoleNight)), 1, 99) } : {}),
    joinedDay: isTraveller ? normalizeJoinedDay(player?.joinedDay) : null,
  };
}

function normalizeTimelineEntry(entry, game, id) {
  const type = timelineTypeOptions.some((option) => option.value === entry?.type)
    ? entry.type
    : "info";
  const phaseState = parseLegacyPhase(game);

  return {
    id,
    type,
    ...(phase(entry) || (entry?.phaseType !== 'unknown' && parsePhase(entry?.phase)) || { phaseType:'unknown', phaseNumber:0 }),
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
  const { marks, ...rest } = storyteller || {};
  return {
    ...createDefaultStorytellerState(),
    ...rest,
    ...normalizeMarks(marks),
    ...normalizeNights(rest.nights),
    bluffs: Array.isArray(storyteller?.bluffs)
      ? storyteller.bluffs.slice(0, 3).map((value) => String(value || ""))
      : [],
    privacyShield: false,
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

// `share`: the result keeps the phase snapshots and seat records of `game` instead of copying them, which is most of
// the work for a long game. Only for a result that is read and dropped, or when nothing else uses `game`.
export function normalizeGame(game, index, { share = false } = {}) {
  if (!supportsNotesVersion(game)) throw unsupportedVersionError("请升级后再打开此对局。");
  const own = share ? (value) => value : structuredClone;
  const id = game?.id || createId("game");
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
  const rawPlayers = Array.isArray(game?.players) ? game.players : [];
  const allocatePlayerId = createLegacyIdAllocator(rawPlayers, `${id}-player`);
  const players = rawPlayers.map((player, playerIndex) =>
    normalizePlayer(player, playerIndex, {
      id: player?.id || allocatePlayerId(playerIndex + 1),
      isTraveller: isTravellerPlayer(player) || playerIndex >= playerCount,
    }),
  );

  const residentPlayers = players.filter((player) => !isTravellerPlayer(player));
  const travellerPlayers = players.filter(isTravellerPlayer);

  while (residentPlayers.length < playerCount) {
    const seat = residentPlayers.length + 1;
    residentPlayers.push(createDefaultPlayer(seat, { id: allocatePlayerId(`seat-${seat}`) }));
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
          const role = findRoleByName(player.trueRole || player.claim, state.roles);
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
  const timeline = Array.isArray(game?.timeline) ? game.timeline : [];
  const allocateTimelineId = createLegacyIdAllocator(timeline, `${id}-note`);
  const normalizedGame = {
    ...(game?.reviews && typeof game.reviews === "object" ? { reviews:structuredClone(game.reviews) } : {}),
    ...(Array.isArray(game?.conversations) ? { conversations:structuredClone(game.conversations.filter(c =>
      c && typeof c.playerId === "string" && typeof c.sourceId === "string" && phase(c.occurredPhase))) } : {}),
    ...(phase(game?.furthestPhase) ? { furthestPhase: phase(game.furthestPhase) } : {}),
    ...(Array.isArray(game?.settlement?.players) ? { settlement:structuredClone(game.settlement) } : {}),
    ...(game?.phaseSnapshots && typeof game.phaseSnapshots === "object" ? { phaseSnapshots: own(game.phaseSnapshots) } : {}),
    ...(Array.isArray(game?.seatHistory) ? { seatHistory: own(game.seatHistory) } : {}),
    ...(Array.isArray(game?.departures) ? { departures: structuredClone(game.departures) } : {}),
    id,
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
    ...(typeof game?.endedAt === "string" && Number.isFinite(Date.parse(game.endedAt))
      ? { endedAt: game.endedAt } : {}),
    ...(game?.archived === true ? { archived: true } : {}),
    phaseType: fallbackPhase.phaseType,
    phaseNumber: fallbackPhase.phaseNumber,
    createdAt,
    updatedAt: game?.updatedAt || createdAt,
    players: normalizedPlayers,
    ...(Array.isArray(game.checklist) ? {
      checklist: game.checklist.filter(item => typeof item?.text === "string" && item.text.trim())
        .map(item => ({ text:item.text.slice(0,240), playerId:String(item.playerId || ""), done:item.done === true })),
    } : {}),
    timeline: timeline.map((entry, entryIndex) =>
      normalizeTimelineEntry(entry, game, entry?.id || allocateTimelineId(entryIndex + 1)),
    ).filter((entry) => entry.text),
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

// A game stored on this device while its shield was still part of it: the shield goes on here, and what the sync remembers
// of the game goes on without it, or it would look edited.
function readStoredGame(stored, index, sync) {
  const game = normalizeGame(stored, index);
  if (stored?.storyteller?.privacyShield === true) {
    takeOverStoryShield(game.id);
    const base = sync.bases?.[game.id];
    if (base?.digest && base.digest === getGameDigest({ ...game, storyteller: { ...game.storyteller, privacyShield: true } })) {
      sync.bases = { ...sync.bases, [game.id]: { ...base, digest: getGameDigest(game) } };
    }
  }
  return game;
}

function loadNotesState() {
  const fallback = {
    activeGameId: "",
    games: [],
    loaded: true,
    deletedGameIds: [],
    imports: {},
    sync: {},
    ui: { ...createNotesUiState(), ...loadNotesUiPrefs() },
  };

  storedSlots = [];
  keptSlots = [];
  touchedGameIds.clear();
  missingIsFinal = false;
  coldAnswered = false;
  upgradesGames = false;
  newerSpaceGames = 0;
  savedGameIds = new Set();
  notesWritesBlocked = false;
  setNotesDirty(false);

  loadedRaw = null;
  try {
    loadedRaw = window.localStorage.getItem(notesSpaceKey(getNotesSpaceId()));
    storageWarning = refreshStorageWarning({ snapshot: true });
    setNotesSaveProblem(storageWarning);
  } catch (error) {
    notesWritesBlocked = true;
    setNotesSaveProblem("load-blocked");
    console.warn("Failed to load game notes", error);
    return fallback;
  }
  if (loadedRaw == null) {
    return fallback;
  }

  const space = readSpace(window.localStorage, notesSpaceKey(getNotesSpaceId()), loadedRaw);
  if (!space) {
    // Starting empty here would write the empty state over the stored notes at the next save:
    // set them aside first, or refuse to save if that is not possible.
    setAsideUnreadableNotes(loadedRaw);
    return fallback;
  }

  const parsed = space.record;
  if (!supportsNotesVersion(parsed) || parsed.schemaVersion > NOTES_STORAGE_FORMAT) {
    notesWritesBlocked = true;
    newerSpaceGames = Array.isArray(parsed.games) ? parsed.games.length : 0;
    setNotesSaveProblem("upgrade");
    return fallback;
  }
  const games = [];
  const sync = objectRecord(parsed.sync);
  storedSlots = space.slots;
  storedSlots.forEach((slot, index) => {
    if (slot.missing) {
      keptSlots.push(slot);
      return;
    }
    try {
      const game = readStoredGame(slot.game, index, sync);
      upgradesGames ||= (slot.game.schemaVersion ?? 3) < NOTES_SCHEMA_VERSION;
      slotOfGame.set(game, trackSlot(slot, game, NOTES_SCHEMA_VERSION));
      games.push(game);
    } catch (error) {
      console.warn("Failed to load a saved game; it is kept as stored", error);
      keptSlots.push(slot);
      if (!supportsNotesVersion(slot.game) && !storageWarning) {
        storageWarning = "upgrade";
        setNotesSaveProblem(storageWarning);
      }
    }
  });
  if (keptSlots.some((slot) => slot.missing)) void recoverMissingGames();
  savedGameIds = new Set(games.map((game) => game.id));
  const activeGameId = savedGameIds.has(parsed.activeGameId) ? parsed.activeGameId : games[0]?.id || "";
  const hasTimelineDraft = activeGameId && parsed.drafts?.timelineDraftGameId === activeGameId;
  const hasPlayerDrafts = activeGameId && parsed.drafts?.playerDraftGameId === activeGameId;

  return {
    ...fallback,
    activeGameId,
    games,
    deletedGameIds: Array.isArray(parsed.deletedGameIds) ? parsed.deletedGameIds.filter(isUsableGameId) : [],
    imports: objectRecord(parsed.imports),
    sync,
    ui: {
      ...fallback.ui,
      setupDraft: { ...fallback.ui.setupDraft, ...objectRecord(parsed.drafts?.setupDraft) },
      setupDraftDirty: Boolean(parsed.drafts?.setupDraft),
      timelineDraft: hasTimelineDraft ? { ...fallback.ui.timelineDraft, ...objectRecord(parsed.drafts.timelineDraft) } : fallback.ui.timelineDraft,
      timelineDraftGameId: hasTimelineDraft ? activeGameId : "",
      playerDrafts: hasPlayerDrafts ? objectRecord(parsed.drafts.playerDrafts) : {},
      playerDraftGameId: hasPlayerDrafts ? activeGameId : "",
    },
  };
}

function objectRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function wait(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

/**
 * Reads the games that are kept in IndexedDB before the first page is drawn, so that everything after it can
 * read the notes synchronously. Waits only when this space has games there, and not for long: until they turn up
 * the pages say that they are being read (notes-unread-notice.js), and then they are added (recoverMissingGames).
 */
export async function startNotesStorage({ timeout = 800 } = {}) {
  storageStarted = true;
  scheduleSettle();
  try {
    // Asks the service worker early, so that the answer is usually there by the first save.
    notesWriteFormat(window.localStorage.getItem(notesSpaceKey(getNotesSpaceId())));
    if (!hasColdStore()) return;
    const reading = hydrateNotesStorage();
    reading.catch((error) => console.warn("Could not read the game notes from IndexedDB", error));
    if (spaceNeedsHydration(window.localStorage, notesSpaceKey(getNotesSpaceId()))) {
      await Promise.race([reading.catch(() => {}), wait(timeout)]);
    }
  } catch (error) {
    console.warn("Could not prepare the stored game notes", error);
  }
}

// Tidying up after a write (moving games to IndexedDB, dropping replaced ones) waits for a quiet moment.
const SETTLE_DELAY_MS = 1000;
let settleTimer = null;
let settleAt = 0;
let storageStarted = false;

function scheduleSettle(delay = SETTLE_DELAY_MS) {
  if (!storageStarted) return;
  const at = Date.now() + delay;
  if (settleTimer !== null) {
    if (settleAt <= at) return;
    window.clearTimeout(settleTimer);
  }
  settleAt = at;
  settleTimer = window.setTimeout(async () => {
    settleTimer = null;
    const again = await settleNotesStorage(window.localStorage, () => ({
      spaceKey: notesSpaceKey(getNotesSpaceId()), slots: storedSlots,
    })).catch(() => 0);
    if (again) scheduleSettle(again);
  }, delay);
}

// Some bodies were not in localStorage (another tab moved them, or the page started before IndexedDB
// answered): look again, and only call them missing once IndexedDB has answered or taken too long.
async function recoverMissingGames() {
  const token = notesSpaceToken;
  const current = () => token === notesSpaceToken && state.notes.loaded;
  const reading = hasColdStore() ? hydrateNotesStorage() : Promise.reject(new Error("IndexedDB is not available"));
  const recovered = reading.then(() => {
    if (!current()) return;
    coldAnswered = true;
    addRecoveredGames();
  }, (error) => console.warn("Could not read the game notes from IndexedDB", error));
  await Promise.race([recovered, wait(3000)]);
  if (!current()) return;
  missingIsFinal = true;
  updateStorageWarning();
  notifyUnreadListeners();
}

function updateStorageWarning() {
  const before = storageWarning;
  storageWarning = refreshStorageWarning();
  if (!notesSaveProblem || notesSaveProblem === before) setNotesSaveProblem(storageWarning);
}

function addRecoveredGames() {
  const storage = window.localStorage;
  const spaceKey = notesSpaceKey(getNotesSpaceId());
  const position = new Map(storedSlots.map((slot, index) => [slot.rev, index]));
  const positionOf = (game) => position.get(slotOfGame.get(game)?.rev) ?? -1;
  let added = 0;
  keptSlots = keptSlots.map((slot) => {
    if (!slot.missing) return slot;
    const found = readSlot(storage, spaceKey, slot);
    if (found.missing) return found;
    try {
      const at = position.get(slot.rev);
      const game = readStoredGame(found.game, at, state.notes.sync);
      slotOfGame.set(game, trackSlot(found, game, NOTES_SCHEMA_VERSION));
      const before = state.notes.games.findIndex((item) => positionOf(item) > at);
      state.notes.games.splice(before < 0 ? state.notes.games.length : before, 0, game);
      savedGameIds.add(game.id);
      added += 1;
      return null;
    } catch (error) {
      console.warn("Failed to load a saved game; it is kept as stored", error);
      return found;
    }
  }).filter(Boolean);
  if (!added) return;
  updateStorageWarning();
  notifyUnreadListeners({ added });
}

/**
 * How many games of this space are stored here but not in the list: still being `reading` from IndexedDB, `missing`
 * (their content could not be read), saved by a `newer` version of the app, or `broken`. `blocked`: the notes as a
 * whole could not be read, so there is no telling how many. Nobody should take these for deleted.
 */
export function getUnreadGames() {
  ensureNotesState();
  const missing = keptSlots.filter((slot) => slot.missing).length;
  const newer = keptSlots.filter((slot) => !slot.missing && !supportsNotesVersion(slot.game)).length;
  const counts = {
    reading: missingIsFinal ? 0 : missing,
    missing: missingIsFinal ? missing : 0,
    newer: newer + newerSpaceGames,
    broken: keptSlots.length - missing - newer,
  };
  return {
    ...counts,
    total: counts.reading + counts.missing + counts.newer + counts.broken,
    blocked: notesWritesBlocked && !newerSpaceGames,
  };
}

const unreadListeners = new Set();

/**
 * Called with { added } when the unread games changed: `added` of them turned up and are in the list now (redraw it),
 * or, with 0, it is settled that they will not. Not a change of space: open dialogs and links stay as they are.
 */
export function onNotesUnreadChange(listener) {
  unreadListeners.add(listener);
  return () => unreadListeners.delete(listener);
}

function notifyUnreadListeners({ added = 0 } = {}) {
  for (const listener of unreadListeners) {
    try {
      listener({ added });
    } catch (error) {
      console.warn("Unread games listener failed", error);
    }
  }
}

/** The games of this space whose bodies could not be read, and whether they can be let go (see dropMissingGames). */
export function getMissingGames() {
  ensureNotesState();
  return {
    count: missingIsFinal ? keptSlots.filter((slot) => slot.missing).length : 0,
    // While IndexedDB itself does not answer they are most likely still there.
    droppable: missingIsFinal && coldAnswered,
  };
}

/**
 * Forgets the games whose bodies are gone. They are not recorded as deleted, so the next cloud sync brings back
 * the ones the account still has.
 */
export function dropMissingGames() {
  if (!getMissingGames().droppable || !flushNotesState()) return false;
  const kept = keptSlots;
  keptSlots = kept.filter((slot) => !slot.missing);
  if (writeNotesState()) {
    notifyUnreadListeners();
    return true;
  }
  keptSlots = kept;
  return false;
}

/**
 * Packs downloaded games and puts them into IndexedDB ahead of the commit that saves them (see stageBodies). They come
 * from normalizeGame, and commitNotesCloudChanges takes over the same objects: nothing may change them in between.
 */
export async function stageCloudGames(games, pause = async () => {}) {
  if (notesWriteFormat(loadedRaw) === 4) await stageBodies(notesSpaceKey(getNotesSpaceId()), games, NOTES_SCHEMA_VERSION, pause);
}

/** What this space takes up on this device: its game count and stored size in characters. */
export function getNotesStorageSize() {
  ensureNotesState();
  return {
    games: storedSlots.length,
    size: (loadedRaw?.length || 0) + storedSlots.reduce((sum, slot) => sum + (slot.inline ? 0 : slot.text?.length || 0), 0),
  };
}

// The key of an earlier copy of exactly this unreadable blob, if any: reloading a page whose notes
// cannot be read (and that saves nothing) must not add a full copy each time and fill the quota.
function findUnreadableNotesCopy(raw, prefix) {
  try {
    const storage = window.localStorage;
    const count = Number(storage.length) || 0;
    for (let index = 0; index < count; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(prefix) && storage.getItem(key) === raw) {
        return key;
      }
    }
  } catch (error) {
    console.warn("Could not look for earlier copies of unreadable game notes", error);
  }
  return "";
}

function setAsideUnreadableNotes(raw) {
  const prefix = `${notesSpaceKey(getNotesSpaceId())}-unreadable-`;
  const existingCopy = findUnreadableNotesCopy(raw, prefix);
  if (existingCopy) {
    console.warn(`Stored game notes could not be read; a copy is already kept under ${existingCopy}`);
    return;
  }

  try {
    window.localStorage.setItem(`${prefix}${new Date().toISOString()}`, raw);
    console.warn(`Stored game notes could not be read; a copy was kept under ${prefix}*`);
  } catch (error) {
    console.warn("Stored game notes could not be read or copied; saving is off for this page", error);
    notesWritesBlocked = true;
    setNotesSaveProblem("load-blocked");
  }
}

export function getNotesGameCount() {
  if (!state.notes.loaded) {
    state.notes = loadNotesState();
    history.prune([]);
  }

  return state.notes.games.length;
}

export function getNotesDeletedGameIds() {
  return getDeletedGameIds(ensureNotesState());
}

function getDeletedGameIds(notes) {
  const deleted = new Set(notes.deletedGameIds);
  const currentIds = new Set(notes.games.map((game) => game.id));
  for (const id of savedGameIds) {
    if (!currentIds.has(id)) deleted.add(id);
  }
  return deleted;
}

/**
 * The space's sync records: { bases, conflicts }, by game id. Read-only: to change them, hand commitNotesCloudChanges
 * new lists with new entries in the place of the old ones. A conflict holds two whole games, so nothing is copied here.
 */
export function getNotesSyncMetadata() {
  return { ...ensureNotesState().sync };
}

// Never throws: the notes in memory stay as they are whether or not they reach localStorage.
function writeNotesState(next = state.notes, { trackDeletes = true } = {}) {
  if (notesWritesBlocked) {
    setNotesSaveProblem(storageWarning || notesSaveProblem || "load-blocked");
    return false;
  }

  try {
    const storage = window.localStorage;
    const key = notesSpaceKey(getNotesSpaceId());
    if (storage.getItem(key) !== loadedRaw) {
      // Another page (another tab of this version) saved since this one loaded: neither overwrites the other.
      setNotesSaveProblem("other-tab");
      return false;
    }
    if (next.games.some((game) => !supportsNotesVersion(game))) {
      setNotesSaveProblem("upgrade");
      return false;
    }
    const deletedGameIds = trackDeletes ? [...getDeletedGameIds(state.notes)] : next.deletedGameIds;
    const format = notesWriteFormat(loadedRaw);
    const slots = [
      ...next.games.map((game) => slotFor(game, slotOfGame.get(game), {
        touched: touchedGameIds.has(game.id), schemaVersion: NOTES_SCHEMA_VERSION, format,
      })),
      ...keptSlots,
    ];
    const result = commitSpace({
      storage, spaceKey: key, loadedRaw, slots, previous: storedSlots, format,
      originalAs: upgradesGames ? `before-game-v${NOTES_SCHEMA_VERSION}` : "",
      meta: {
        activeGameId: next.activeGameId,
        deletedGameIds,
        imports: next.imports,
        sync: next.sync,
        drafts: {
          setupDraft: next.ui.setupDraftDirty ? next.ui.setupDraft : undefined,
          timelineDraft: next.ui.timelineDraftGameId ? next.ui.timelineDraft : undefined,
          timelineDraftGameId: next.ui.timelineDraftGameId || undefined,
          playerDrafts: next.ui.playerDraftGameId ? next.ui.playerDrafts : undefined,
          playerDraftGameId: next.ui.playerDraftGameId || undefined,
        },
      },
    });
    storedSlots = result.slots;
    next.games.forEach((game, index) => slotOfGame.set(game, result.slots[index]));
    keptSlots = result.slots.slice(next.games.length);
    touchedGameIds.clear();
    setNotesDirty(false);
    if (result.raw === loadedRaw) {
      setNotesSaveProblem(storageWarning);
      return true;
    }
    loadedRaw = result.raw;
    upgradesGames = false;
    savedGameIds = new Set(next.games.map((game) => game.id));
    Object.assign(state.notes, next, { deletedGameIds });
    history.prune(next.games);
    storageWarning = refreshStorageWarning({ snapshot: true });
    scheduleSettle();
  } catch (error) {
    // A staged import, settlement or sync is discarded on failure. Only
    // edits retained in memory can be retried by flushing the current state.
    const problem = notesDirty ? "write-failed" : "apply-failed";
    if (notesSaveProblem !== problem) {
      console.warn("Failed to save game notes", error);
    }
    setNotesSaveProblem(problem);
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

/** Writes the downloaded content and its per-account sync metadata in the same localStorage operation. */
export function commitNotesCloudChanges({
  spaceToken,
  games = [],
  removeIds = [],
  clearDeletedIds = [],
  sync,
} = {}) {
  if (spaceToken !== getNotesSpaceToken() || !flushNotesState()) return false;
  const notes = ensureNotesState();
  const remove = new Set(removeIds);
  const next = { ...notes, games: notes.games.filter((game) => !remove.has(game.id)), ui: { ...notes.ui } };
  const deleted = getNotesDeletedGameIds();
  for (const id of clearDeletedIds) deleted.delete(id);
  next.deletedGameIds = [...deleted];
  next.sync = sync ?? notes.sync;
  const added = [];
  try {
    const protectedIds = protectedGameIds();
    for (const id of remove) {
      if (protectedIds.has(id)) return false;
    }
    for (const game of games) {
      const normalized = isStagedGame(game) ? game : normalizeGame(game, next.games.length + added.length);
      if (protectedIds.has(normalized.id)) return false;
      const existingIndex = next.games.findIndex((item) => item.id === normalized.id);
      if (existingIndex >= 0) next.games[existingIndex] = normalized;
      else added.push(normalized);
    }
  } catch (error) {
    console.warn("Could not safely apply cloud changes", error);
    return false;
  }
  next.games = [...added, ...next.games];
  next.ui.selectedSavedGameIds = (next.ui.selectedSavedGameIds || []).filter((id) =>
    next.games.some((game) => game.id === id),
  );
  if (!next.games.some((game) => game.id === next.activeGameId)) {
    next.activeGameId = next.games[0]?.id || "";
    next.ui.selectedPlayerId = "";
    if (next.ui.screen === "game") next.ui.screen = "home";
  }
  return writeNotesState(next, { trackDeletes: false });
}

function touchActiveGame() {
  const game = state.notes.games.find(
    (item) => item.id === state.notes.activeGameId,
  );
  if (game) {
    game.updatedAt = new Date().toISOString();
  }
}

export function saveNotesState({ immediate = false, touch = true, historyGroup } = {}) {
  if (!state.notes.loaded) ensureNotesState();
  window.clearTimeout(notesSaveTimer);
  notesSaveTimer = null;
  setNotesDirty(true);
  touchedGameIds.add(state.notes.activeGameId);

  if (touch) {
    const game = state.notes.games.find((item) => item.id === state.notes.activeGameId);
    const field = globalThis.document?.activeElement;
    const typing = field?.matches?.('textarea, input:not([type]), input[type="text"], input[type="number"]');
    if (game) history.record(game, historyGroup || state.notes.ui.playerEditSession ||
      (typing ? JSON.stringify(field.dataset) : null));
    touchActiveGame();
  }

  if (immediate) {
    return writeNotesState();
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
  const backup = createNotesBackupEnvelope(notes.games, notes.activeGameId);
  try {
    const roster = profiles(getNotesSpaceId());
    if (roster.length) backup.profiles = roster;
  } catch {
    window.alert("档案无法读取，本次只备份对局。");
  }
  return backup;
}

function getSpaceImportGames(record) {
  if (!record || !supportsNotesVersion(record)) return [];
  return (record.games || []).filter((game) => game && Array.isArray(game.players) && supportsNotesVersion(game));
}

function readSpaceImportSource(source) {
  const storage = window.localStorage;
  if (source === "guest" && getNotesSpaceId()) {
    const space = readSpace(storage, notesStorageKey, storage.getItem(notesStorageKey));
    if (!space) return { games: [] };
    // Part of the guest games would look like all of them: read IndexedDB first, the caller can try again.
    if (space.slots.some((slot) => slot.missing)) {
      if (hasColdStore()) hydrateNotesStorage().catch(() => {});
      throw new Error("Some guest games could not be read yet");
    }
    return { games: getSpaceImportGames({ ...space.record, games: space.slots.map((slot) => slot.game) }), slots: space.slots };
  }
  if (source === "pending") {
    const pending = readPendingNotes(storage);
    if (pendingNotesBelongHere(pending, getNotesSpaceId())) {
      return { games: getSpaceImportGames(readNotesRecord(pending.raw)), pending };
    }
  }
  return { games: [] };
}

// How many guest games there are, the stored index that was counted, and where its games were. A stored game never
// changes under the same index entry, so the count holds for as long as the index does and the games are at hand.
// When they are not (another tab moved them to IndexedDB), reading them again here is what gets them back in time
// for the import.
let guestGames = { raw: null, count: 0, slots: [] };

function countGuestGames() {
  const storage = window.localStorage;
  const raw = storage.getItem(notesStorageKey);
  if (raw !== guestGames.raw || !guestGames.slots.every((slot) => hasSlotBody(storage, notesStorageKey, slot))) {
    const { games, slots = [] } = readSpaceImportSource("guest");
    guestGames = { raw, count: games.length, slots: slots.map(({ rev, inline }) => ({ rev, inline })) };
  }
  return guestGames.count;
}

export function getNotesImportOptions() {
  const notes = ensureNotesState();
  const counts = { guest: 0, pending: 0 };
  try {
    if (!notes.imports?.guest && getNotesSpaceId()) counts.guest = countGuestGames();
    if (!notes.imports?.pending) counts.pending = readSpaceImportSource("pending").games.length;
  } catch (error) {
    console.warn("Could not read games from another notes space", error);
  }
  return counts;
}

function newUnusedGameId(usedIds) {
  let id;
  do {
    id = createId("game");
  } while (usedIds.has(id));
  return id;
}

// Makes a normalized copy of another space's game ready to be saved here: under a new id if this space has, or had,
// another game with its id.
function adoptGame(game, sourceGame, usedIds) {
  if (!isUsableGameId(game.id) || usedIds.has(game.id)) game.id = newUnusedGameId(usedIds);
  if (sourceGame.storyteller?.privacyShield === true) takeOverStoryShield(game.id);
  copyStoryShield(sourceGame.id, game.id);
  usedIds.add(game.id);
  return game;
}

/** The guest space's game with this id as stored, or null; also when that cannot be read just now. */
export function getGuestGame(id) {
  try {
    return readSpaceImportSource("guest").games.find((game) => game.id === id) || null;
  } catch (error) {
    console.warn("Could not read the guest game", error);
    return null;
  }
}

/** The game here that is a copy of this guest game under another id (see adoptGame), or "". */
export function findGuestCopy(id) {
  const source = getGuestGame(id);
  if (!source) return "";
  const digest = getGameDigest(normalizeGame(source, 0));
  return ensureNotesState().games.find((game) => game.title === source.title && game.players.length === source.players.length &&
    getGameDigest(normalizeGame(game, 0)) === digest)?.id || "";
}

/**
 * Copies one guest game into this account, whatever was answered about importing them all. Returns the id it has here,
 * or "" if it was not saved.
 */
export function importGuestGame(id) {
  const source = flushNotesState() && getGuestGame(id);
  if (!source) return "";
  const notes = ensureNotesState();
  try {
    const usedIds = new Set([...notes.games.map((game) => game.id), ...protectedGameIds(), ...getNotesDeletedGameIds()]);
    const game = adoptGame(normalizeGame(source, notes.games.length), source, usedIds);
    return writeNotesState({ ...notes, games: [game, ...notes.games], activeGameId: notes.activeGameId || game.id }) ? game.id : "";
  } catch (error) {
    console.warn("Could not import the guest game", error);
    return "";
  }
}

// Another space's games as copies ready to be saved here, without those that are here already.
function adoptGames(notes, games) {
  const adopted = [];
  const seen = new Map(notes.games.map((game, index) => [game.id, getGameDigest(normalizeGame(game, index))]));
  const usedIds = new Set([...seen.keys(), ...protectedGameIds(), ...getNotesDeletedGameIds()]);
  for (const sourceGame of games) {
    const game = normalizeGame(sourceGame, notes.games.length + adopted.length);
    const digest = getGameDigest(game);
    if (seen.get(game.id) === digest) continue;
    adopted.push(adoptGame(game, sourceGame, usedIds));
    seen.set(game.id, digest);
  }
  return adopted;
}

// The cloud's versions in the conflicts nobody had settled. The account is gone and so is the cloud's copy: these are the
// last ones. The same id each time, so that moving twice does not double them.
function conflictingVersions(record, games) {
  const digests = new Map(games.map((game) => [game.id, getGameDigest(normalizeGame(game, 0))]));
  return Object.entries(record.sync?.conflicts || {}).flatMap(([id, { remote } = {}]) =>
    getSpaceImportGames({ ...record, games: [remote] }).filter((game) => getGameDigest(normalizeGame(game, 0)) !== digests.get(id))
      .map((game) => ({ ...game, id: `${id}-cloud`, title: `${game.title}（冲突副本）` })));
}

/**
 * Copies the games of an account that is gone (see notes-deleted-accounts.js) into this space. Returns { added, left }:
 * `left` of them cannot be read here, or not by this version. null when nothing was saved. The originals are not touched.
 */
export async function importSpaceGames(userId) {
  if (!userId || userId === getNotesSpaceId() || !flushNotesState()) return null;
  try {
    const storage = window.localStorage;
    const spaceKey = notesSpaceKey(userId);
    const token = getNotesSpaceToken();
    if (spaceNeedsHydration(storage, spaceKey)) await hydrateNotesStorage();
    const space = readSpace(storage, spaceKey, storage.getItem(spaceKey));
    if (token !== getNotesSpaceToken()) return null;
    if (!space) return { added: 0, left: 1 };
    const games = getSpaceImportGames({ ...space.record, games: space.slots.filter((slot) => !slot.missing).map((slot) => slot.game) });
    const left = (space.record.games?.length || 0) - games.length;
    const adopted = adoptGames(ensureNotesState(), [...games, ...conflictingVersions(space.record, games)]);
    // Straight into IndexedDB: a whole account's games may not fit into localStorage next to the originals.
    if (adopted.length) await stageCloudGames(adopted);
    if (token !== getNotesSpaceToken() || !flushNotesState()) return null;
    const notes = ensureNotesState();
    const usedIds = new Set([...notes.games.map((game) => game.id), ...protectedGameIds(), ...getNotesDeletedGameIds()]);
    if (adopted.some((game) => usedIds.has(game.id))) return null;
    // What the account had answered about the old notes comes along: they are handed over to this space too.
    const pending = notes.imports?.pending || space.record.imports?.pending;
    const saved = writeNotesState({
      ...notes, games: [...adopted, ...notes.games], activeGameId: notes.activeGameId || adopted[0]?.id || "",
      imports: { ...notes.imports, ...(pending ? { pending } : {}) },
    });
    return saved ? { added: adopted.length, left } : null;
  } catch (error) {
    console.warn("Could not take over the games of a deleted account", error);
    return null;
  }
}

export function resolveNotesImport(source, importGames) {
  if (!["guest", "pending"].includes(source) || !flushNotesState()) return false;
  const notes = ensureNotesState();
  if (notes.imports?.[source]) return false;
  try {
    const { games, pending } = readSpaceImportSource(source);
    if (!games.length) return false;
    const imported = importGames ? adoptGames(notes, games) : [];
    // A failed account save still leaves the original intact. The owner can retry safely.
    if (importGames && pending) claimPendingNotes(window.localStorage, pending, getNotesSpaceId());
    return writeNotesState({
      ...notes,
      games: [...imported, ...notes.games],
      activeGameId: notes.activeGameId || imported[0]?.id || "",
      imports: { ...notes.imports, [source]: importGames ? "imported" : "declined" },
    });
  } catch (error) {
    console.warn("Could not import games from another notes space", error);
    return false;
  }
}

// Sorts the games of a backup against this space. The digest leaves out the id and the save times, so a game that
// an earlier restore brought in under a new id is recognized too.
function sortBackupGames(payload) {
  const notes = ensureNotesState();
  const digests = new Set(notes.games.map((game, index) => getGameDigest(normalizeGame(game, index))));
  const localIds = new Set(notes.games.map((game) => game.id));
  const sorted = { fresh: [], changed: [], same: 0 };
  getImportableGames(payload).forEach((source, index) => {
    const game = normalizeGame(source, notes.games.length + index);
    const digest = getGameDigest(game);
    if (digests.has(digest)) {
      sorted.same += 1;
      return;
    }
    digests.add(digest);
    (localIds.has(game.id) ? sorted.changed : sorted.fresh).push(game);
  });
  return sorted;
}

/**
 * What restoring this backup would do: { fresh, changed, same } counts. `changed` games are here already, with
 * different content. Throws, like importNotesBackup, when there is nothing to restore in it.
 */
export function previewNotesImport(payload) {
  const { fresh, changed, same } = sortBackupGames(payload);
  return { fresh: fresh.length, changed: changed.length, same };
}

/**
 * Adds the games of a backup and returns how many were added. Games that are here already with the same content are
 * skipped; one whose content differs comes in as a new game next to the local one, or is skipped too with
 * `keepBoth: false`. Nothing local is overwritten. Throws, having changed nothing, when it cannot be saved.
 */
export function importNotesBackup(payload, { keepBoth = true } = {}) {
  const notes = ensureNotesState();
  const { fresh, changed } = sortBackupGames(payload);
  if (!flushNotesState()) throw new Error("本机笔记还有修改没有保存，请先处理页面上的存储提示，再恢复备份。");

  const usedIds = new Set([...notes.games, ...keptSlots].map((item) => item.id));
  for (const id of getNotesDeletedGameIds()) usedIds.add(id);
  const importedGames = [...fresh, ...(keepBoth ? changed : [])];
  for (const game of importedGames) {
    if (!isUsableGameId(game.id) || usedIds.has(game.id)) game.id = newUnusedGameId(usedIds);
    usedIds.add(game.id);
    game.updatedAt = new Date().toISOString();
  }

  if (importedGames.length && !writeNotesState({
    ...notes,
    games: [...importedGames, ...notes.games],
    activeGameId: importedGames[0].id,
    ui: {
      ...notes.ui,
      selectedPlayerId: "",
      selectedSavedGameIds: [],
      playerSheetOpen: false,
      playerEditSession: null,
      playerDrafts: {},
      activeTab: importedGames[0].mode === "storyteller" ? "storyteller" : "players",
      creatingGame: false,
      screen: "home",
    },
  })) {
    throw new Error("备份没有恢复：本机存储写不下或不可用，原有对局没有变化。请腾出浏览器存储空间后重试。");
  }
  try {
    if (Array.isArray(payload.profiles)) saveProfiles(getNotesSpaceId(), payload.profiles, true);
  } catch (error) {
    console.warn("Could not restore the player profiles of a backup", error);
    window.alert("备份里的常用玩家档案没能保存，请检查本机存储。对局不受影响。");
  }
  return importedGames.length;
}

// Ids of shared games come from someone else: they go into attributes and the 云同步 table (1..200 characters).
function isUsableGameId(id) {
  return typeof id === "string" && id.length >= 1 && id.length <= 200;
}

/**
 * Reads a shared game (对局分享: the same envelope as 导出, or a bare game) the way an import would, without
 * saving anything: throws when it holds no importable game. Used for the preview before importing.
 *
 * A player's game made from a room (`seat-…`, see rooms/own-game.js) has the same id for everyone at that table: what
 * someone else shares is their game, not a newer version of ours, so it gets an id of its own.
 */
export function readSharedGame(payload) {
  const [source] = getImportableGames(payload);
  const game = normalizeGame(source, 0);
  if (!isUsableGameId(game.id) || (game.id.startsWith("seat-") && game.mode !== "storyteller")) {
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
  if (!flushNotesState()) throw new Error("本机笔记未安全保存，请先处理存储提示。");
  const game = readSharedGame(payload);
  const existingIndex = notes.games.findIndex((item) => item.id === game.id);

  const deletedIds = getNotesDeletedGameIds();
  if (mode === "copy" || (mode !== "replace" && existingIndex >= 0) || deletedIds.has(game.id) || keptSlots.some((slot) => slot.id === game.id)) {
    const usedIds = new Set([...notes.games, ...keptSlots].map((item) => item.id));
    for (const id of deletedIds) usedIds.add(id);
    game.id = newUnusedGameId(usedIds);
    if (mode === "copy") {
      game.title = `${game.title}（副本）`;
    }
  }

  const replaceIndex = notes.games.findIndex((item) => item.id === game.id);
  game.favorite = replaceIndex >= 0 ? Boolean(notes.games[replaceIndex].favorite) : false;
  game.updatedAt = new Date().toISOString();

  const games = [...notes.games];
  if (replaceIndex >= 0) games[replaceIndex] = game;
  else games.unshift(game);

  const ui = {
    ...notes.ui,
    selectedPlayerId: "",
    selectedSavedGameIds: (notes.ui.selectedSavedGameIds || []).filter((id) => games.some((item) => item.id === id)),
    playerSheetOpen: false,
    playerEditSession: null,
    playerDrafts: {},
    playerDraftGameId: "",
    timelineDraft: { type: "info", text: "" },
    timelineDraftGameId: "",
    activeTab: game.mode === "storyteller" ? "storyteller" : "players",
    creatingGame: false,
  };
  if (!writeNotesState({ ...notes, activeGameId: game.id, games, ui })) {
    throw new Error("无法保存分享的对局，请检查本机存储后重试。");
  }
  return game;
}

// Commit only the reviewed settlement. Do not re-normalize private local fields.
export function importSharedSettlement(local, settlement) {
  const notes = ensureNotesState();
  if (!notes.games.includes(local) || !flushNotesState()) throw Error("对局已变化，请重新预览。");
  const game = { ...local, settlement, updatedAt:new Date().toISOString() };
  const games = notes.games.map(item => item === local ? game : item);
  if (!writeNotesState({ ...notes, games })) throw Error("保存结算失败，请检查本机存储。");
  return game;
}

export function flushNotesState() {
  if (notesSaveTimer === null) {
    return !notesDirty || writeNotesState();
  }

  window.clearTimeout(notesSaveTimer);
  notesSaveTimer = null;
  return writeNotesState();
}

/** An open sheet belongs to the screen it was opened on: leaving that closes it. */
export function closeNotesSheets() {
  if (!state.notes?.ui) return;
  Object.assign(state.notes.ui, { menu: "", menuGameId: "", phasePickerOpen: false });
}

export function ensureNotesState() {
  if (!state.notes.loaded) {
    state.notes = loadNotesState();
    history.prune([]);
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

  history.open(state.notes.games.find((item) => item.id === state.notes.activeGameId));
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
  if (state.notes.ui.playerDraftGameId !== state.notes.activeGameId) return null;
  return state.notes.ui.playerDrafts[playerId] || null;
}

export function setPlayerDraft(playerId, draft) {
  ensureNotesState();
  const { activeGameId, ui } = state.notes;
  if (ui.playerDraftGameId !== activeGameId) ui.playerDrafts = {};
  ui.playerDraftGameId = activeGameId;
  ui.playerDrafts[playerId] = draft;
  saveNotesState({ touch: false });
}

export function clearPlayerDraft(playerId) {
  ensureNotesState();
  if (!getPlayerDraft(playerId)) return;
  delete state.notes.ui.playerDrafts[playerId];
  saveNotesState({ touch: false });
}

export function getDraftOrPlayer(player) {
  return getPlayerDraft(player.id) || player;
}
