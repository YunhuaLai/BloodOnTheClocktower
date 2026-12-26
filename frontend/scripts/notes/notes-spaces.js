import { notesAuthStorageKey, notesStorageKey } from "../state.js";

const legacyKeys = ["botc-game-notes-v2", "botc-game-notes-v1"];
export const legacyNotesAuthStorageKey = "botc-notes-cloud-v1";
const pendingKey = "botc-game-notes-v3:pending";
// What the one-time copy out of a legacy key wrote beside it; they only describe that key.
const legacySideKeys = (key) => [`${key}-migrated-at`, `${key}-source`];

export function notesSpaceKey(userId) {
  return userId ? `botc-game-notes-v3:account:${encodeURIComponent(userId)}` : notesStorageKey;
}

export function readStoredNotesSession(storage) {
  try {
    const raw = storage.getItem(notesAuthStorageKey) ?? storage.getItem(legacyNotesAuthStorageKey);
    const session = JSON.parse(raw)?.session;
    const id = session?.user?.id;
    return typeof session?.access_token === "string" && session.access_token &&
      typeof session?.refresh_token === "string" && session.refresh_token &&
      typeof id === "string" && id.length >= 1 && id.length <= 200 ? session : null;
  } catch {
    return null;
  }
}

function fingerprint(raw) {
  if (raw == null) return "absent";
  let hash = 2166136261;
  for (let index = 0; index < raw.length; index += 1) {
    hash = Math.imul(hash ^ raw.charCodeAt(index), 16777619);
  }
  return raw.length + ":" + hash;
}

export function isLegacyNotesKey(key) {
  return legacyKeys.includes(key);
}

export function readNotesRecord(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
        (parsed.games == null || Array.isArray(parsed.games))) {
      return parsed;
    }
  } catch {
    // Invalid raw storage is kept for recovery by the caller.
  }
  return null;
}

export function readPendingNotes(storage, { snapshot = false } = {}) {
  const stored = storage.getItem(pendingKey);
  if (stored != null) {
    const pending = JSON.parse(stored);
    // The user cleaned the old copies up: there is nothing set aside, and nothing to snapshot again.
    if (pending?.cleared === true) return null;
    if (!pending || typeof pending.raw !== "string" || !legacyKeys.includes(pending.source)) {
      throw new Error("The pending game notes could not be read");
    }
    return pending;
  }
  if (!snapshot) return null;

  const [latest, original] = legacyKeys;
  const latestRaw = storage.getItem(latest);
  const originalRaw = storage.getItem(original);
  if (latestRaw == null && originalRaw == null) return null;

  const pending = {
    source: latestRaw == null ? original : latest,
    raw: latestRaw ?? originalRaw,
    versions: {
      [latest]: fingerprint(latestRaw),
      [original]: (latestRaw != null ? storage.getItem(`${latest}-source`) : null) ?? fingerprint(originalRaw),
    },
    owner: null,
  };
  // The original blob and its fingerprints reach disk together. Both legacy keys stay read-only.
  storage.setItem(pendingKey, JSON.stringify(pending));
  return pending;
}

export function claimPendingNotes(storage, pending, owner) {
  if (pending.owner === owner) return;
  if (pending.owner != null) throw new Error("The pending game notes already have an owner");
  storage.setItem(pendingKey, JSON.stringify({ ...pending, owner }));
}

/** The account that claimed the old notes is gone: they belong to the space its games went to. */
export function handOverPendingNotes(storage, from, to) {
  const pending = readPendingNotes(storage);
  if (pending?.owner === from) storage.setItem(pendingKey, JSON.stringify({ ...pending, owner: to }));
}

/** Deletes the old notes along with the account that claimed them. */
export function dropPendingNotesOf(storage, owner) {
  if (readPendingNotes(storage)?.owner === owner) clearLegacyNotes(storage);
}

export function pendingNotesBelongHere(pending, userId) {
  return pending && (pending.owner == null || pending.owner === userId);
}

/**
 * Every copy of the notes this device still keeps from before they moved to the account spaces: the
 * snapshot taken at the copy, then each old key that is still there. Empty once they are cleaned up.
 */
export function legacyNotesCopies(storage, pending) {
  const copies = pending ? [{ key: pendingKey, raw: pending.raw }] : [];
  for (const key of legacyKeys) {
    const raw = storage.getItem(key);
    if (raw != null) copies.push({ key, raw });
  }
  return copies;
}

/**
 * Deletes every old copy and records that the one-time copy out of the old keys is over, so an old key
 * written again later is never snapshotted (nor offered for claiming) a second time. The marker replaces
 * the snapshot before anything is deleted: it is smaller than what it overwrites, so it cannot run out
 * of space halfway and leave the copies behind without it.
 */
export function clearLegacyNotes(storage) {
  storage.setItem(pendingKey, JSON.stringify({ cleared: true, clearedAt: new Date().toISOString() }));
  for (const key of legacyKeys) {
    for (const stored of [key, ...legacySideKeys(key)]) storage.removeItem(stored);
  }
}

export function changedLegacyNotes(storage, pending) {
  if (!pending) return [];
  return legacyKeys.flatMap((key) => {
    const raw = storage.getItem(key);
    return pending.versions?.[key] !== fingerprint(raw) ? [{ key, raw }] : [];
  });
}

export function acknowledgeLegacyNotes(storage, pending) {
  const versions = Object.fromEntries(legacyKeys.map((key) => [key, fingerprint(storage.getItem(key))]));
  storage.setItem(pendingKey, JSON.stringify({ ...pending, versions }));
}

export function changedLegacyGames(storage, pending) {
  const originalGames = new Map((readNotesRecord(pending.raw)?.games || []).map((game) => [game?.id, game]));
  const oldMigrationTime = Date.parse(storage.getItem(`${legacyKeys[0]}-migrated-at`) || "");
  return changedLegacyNotes(storage, pending).flatMap(({ key, raw }) =>
    (readNotesRecord(raw)?.games || []).filter((game) => {
      const original = originalGames.get(game?.id);
      if (original && JSON.stringify(original) === JSON.stringify(game)) return false;
      if (key === pending.source) return true;
      const time = Date.parse(game?.updatedAt || game?.createdAt || "");
      return !Number.isFinite(oldMigrationTime) || !Number.isFinite(time) || time > oldMigrationTime;
    }),
  );
}
