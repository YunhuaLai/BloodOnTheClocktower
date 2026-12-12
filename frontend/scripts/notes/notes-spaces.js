import { notesAuthStorageKey, notesStorageKey } from "../state.js";

const legacyKeys = ["botc-game-notes-v2", "botc-game-notes-v1"];
export const legacyNotesAuthStorageKey = "botc-notes-cloud-v1";
const pendingKey = "botc-game-notes-v3:pending";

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

export function pendingNotesBelongHere(pending, userId) {
  return pending && (pending.owner == null || pending.owner === userId);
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
