// 云同步按服务器 revision 和业务内容判定，设备时间只供界面展示。

const GAME_METADATA = new Set(["id", "schemaVersion", "schema_version", "revision", "deleted",
  "game_id", "user_id", "client_updated_at", "updated_at"]);
const DISPLAY_TIMESTAMPS = new Set(["createdAt", "updatedAt", "publicRecordSavedAt"]);
const FNV_128_OFFSET = [0x6c62272e, 0x07bb0142, 0x62b82175, 0x6295c58d];
const FNV_128_PRIME_LOW = 0x13b;
const WORD_BASE = 0x100000000;
const utf8 = new TextEncoder();

export function toTime(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : 0;
}

export function isNewerFormatRow(row, supportedVersion) {
  const version = row?.schema_version;
  if (version === undefined || version === null) {
    return false;
  }
  return !(Number.isSafeInteger(version) && version >= 1 && version <= supportedVersion);
}

export function getGameVersion(game) {
  const time = toTime(game?.updatedAt) || toTime(game?.createdAt);
  return time ? new Date(time).toISOString() : new Date(0).toISOString();
}

// The caller passes a normalized game. Sort object keys so a database JSON round-trip doesn't
// change the digest. Arrays retain their order, and recorded game phases retain their values.
export function getGameDigest(game) {
  if (!game) return null;
  const canonical = JSON.stringify(game, (key, value) => {
    if (DISPLAY_TIMESTAMPS.has(key)) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const keys = Object.keys(value).filter((field) => value !== game || !GAME_METADATA.has(field)).sort();
    return Object.fromEntries(keys.map((field) => [field, value[field]]));
  });
  // A compact synchronous FNV-1a 128-bit digest keeps the baseline small and allows comparison
  // and application without yielding to local edits. It serves content comparison, not authentication.
  let [high, upper, lower, low] = FNV_128_OFFSET;
  const bytes = utf8.encode(canonical);
  for (let index = 0; index < bytes.length; index += 1) {
    const start = (low ^ bytes[index]) >>> 0;
    // The FNV-128 prime is 2^88 + 0x13b. The shift contributes only to the upper
    // two 32-bit words. Multiplication by 0x13b and its carries are exact in a Number.
    const shiftUpper = (start << 24) >>> 0;
    const shiftHigh = ((lower << 24) | (start >>> 8)) >>> 0;
    let product = start * FNV_128_PRIME_LOW;
    low = product >>> 0;
    product = lower * FNV_128_PRIME_LOW + Math.floor(product / WORD_BASE);
    lower = product >>> 0;
    product = upper * FNV_128_PRIME_LOW + shiftUpper + Math.floor(product / WORD_BASE);
    upper = product >>> 0;
    product = high * FNV_128_PRIME_LOW + shiftHigh + Math.floor(product / WORD_BASE);
    high = product >>> 0;
  }
  return [high, upper, lower, low].map((word) => word.toString(16).padStart(8, "0")).join("");
}

/**
 * Decide one game's next sync action. The caller validates the row's schema and owns all writes.
 *
 * A baseline is { revision, digest }, with a null digest for a synced tombstone. Only an explicit
 * local deletion can delete an active remote row. An undefined remoteDigest means the manifest
 * was read but the required active game's body still has to be fetched.
 *
 * A "pull" needs the remote body; a "conflict" preserves the local and remote states for a user
 * decision. A "match" allows the caller to record the observed revision after persistence.
 */
export function planCloudGame({ localDigest = null, row, remoteDigest, base, locallyDeleted = false }) {
  if (locallyDeleted && localDigest !== null) return "skip";
  if (!row) {
    if (base) return "skip"; // A previously synced row should still exist as a tombstone.
    return localDigest === null ? "none" : "push";
  }
  if (!Number.isSafeInteger(row.revision) || row.revision < 1 ||
      (base && row.revision < base.revision)) {
    return "skip";
  }

  if (row.deleted) {
    if (localDigest === null) return "match";
    return base?.digest === localDigest ? "remove" : "conflict";
  }

  const remoteUnchanged = base && base.digest !== null && base.revision === row.revision;
  if (localDigest === null) {
    if (!locallyDeleted) return "pull";
    return remoteUnchanged ? "delete" : "conflict";
  }
  if (remoteUnchanged) {
    return localDigest === base.digest ? "match" : "push";
  }
  if (localDigest === base?.digest) return "pull";
  if (remoteDigest === undefined) return "read";
  return remoteDigest === localDigest ? "match" : "conflict";
}
