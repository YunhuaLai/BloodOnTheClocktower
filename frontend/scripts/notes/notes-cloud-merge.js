// 云同步按服务器 revision 和业务内容判定，设备时间只供界面展示。

const GAME_METADATA = new Set(["id", "schemaVersion", "schema_version", "revision", "deleted",
  "game_id", "user_id", "client_updated_at", "updated_at"]);
const DISPLAY_TIMESTAMPS = new Set(["createdAt", "updatedAt", "publicRecordSavedAt"]);
// These hold most of a game's volume: their entries are canonicalized one at a time.
const LARGE_FIELDS = new Set(["phaseSnapshots", "seatHistory"]);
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

// Sort object keys so a database JSON round-trip doesn't change the digest. Arrays retain their order, and
// recorded game phases retain their values. JSON.stringify writes integer keys first whatever order they were
// added in, so contentKeys lists them the same way.
function canonical(value) {
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonical);
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    if (DISPLAY_TIMESTAMPS.has(key)) continue;
    if (key === "__proto__") Object.defineProperty(sorted, key, { value: canonical(value[key]), enumerable: true });
    else sorted[key] = canonical(value[key]);
  }
  return sorted;
}

function contentKeys(object) {
  const keys = Object.keys(object).filter((key) => !DISPLAY_TIMESTAMPS.has(key)).sort();
  return Object.keys(Object.fromEntries(keys.map((key) => [key, true])));
}

/**
 * The canonical JSON of a normalized game as [{ before, part }]: `part` is a phase snapshot or seat record (its JSON
 * comes from partContent), `before` the text between it and the part before. The last one has the rest and no part.
 */
export function gameContentPieces(game) {
  const pieces = []; // texts, and the parts between them as { part }
  let open = "{";
  for (const field of contentKeys(game)) {
    if (GAME_METADATA.has(field)) continue;
    const value = game[field];
    const name = `${open}${JSON.stringify(field)}:`;
    if (!LARGE_FIELDS.has(field) || !value || typeof value !== "object") {
      const text = JSON.stringify(canonical(value));
      if (text === undefined) continue;
      pieces.push(name + text);
    } else {
      const isArray = Array.isArray(value);
      let before = name + (isArray ? "[" : "{");
      for (const key of isArray ? value.keys() : contentKeys(value)) {
        const part = value[key];
        const hasText = !["undefined", "function", "symbol"].includes(typeof part);
        if (!hasText && !isArray) continue;
        pieces.push(isArray ? before : `${before}${JSON.stringify(key)}:`, hasText ? { part } : "null");
        before = ",";
      }
      pieces.push((before === "," ? "" : before) + (isArray ? "]" : "}"));
    }
    open = ",";
  }
  pieces.push(open === "{" ? "{}" : "}");

  const joined = [{ before: "" }];
  for (const piece of pieces) {
    if (typeof piece === "string") joined.at(-1).before += piece;
    else {
      joined.at(-1).part = piece.part;
      joined.push({ before: "" });
    }
  }
  return joined;
}

export const partContent = (part) => JSON.stringify(canonical(part));

/**
 * The canonical JSON of a normalized game in chunks. Joined together they are what is digested. All but the parts is
 * read before the first chunk is returned; a part is read when its own chunk is asked for.
 */
export function* gameContentChunks(game) {
  for (const { before, part } of gameContentPieces(game)) yield part === undefined ? before : before + partContent(part);
}

// A compact FNV-1a 128-bit digest keeps the baseline small. It serves content comparison, not authentication.
// The hash is kept in six limbs of 22 bits (the last one 18): the FNV-128 prime is 2^88 + 315, so multiplying adds
// the first two limbs to the last two (88 = 4 × 22), and every product fits a 32-bit integer. Carries move up one
// limb per byte; the low byte that the next XOR changes is always exact.
const LIMB_BITS = 22;
const LIMB_MASK = 0x3fffff;
const TOP_MASK = 0x3ffff;
const PRIME_LOW = 315;

// state() is where the hash stands. A new one that starts from it goes on as if it had read the same text.
export function createContentHash(from) {
  // 0x6c62272e07bb014262b821756295c58d
  let limbs = from || [0x15c58d, 0x5d58a, 0x262b82, 0x2ec050, 0x272e07, 0x1b188];
  return {
    state: () => limbs,
    update(text) {
      const bytes = utf8.encode(text);
      let [a, b, c, d, e, f] = limbs;
      for (let index = 0; index < bytes.length; index += 1) {
        a ^= bytes[index];
        const pa = Math.imul(a, PRIME_LOW);
        const pb = Math.imul(b, PRIME_LOW);
        const pc = Math.imul(c, PRIME_LOW);
        const pd = Math.imul(d, PRIME_LOW);
        const pe = (Math.imul(e, PRIME_LOW) + a) | 0;
        const pf = (Math.imul(f, PRIME_LOW) + b) | 0;
        a = pa & LIMB_MASK;
        b = (pb & LIMB_MASK) + (pa >>> LIMB_BITS);
        c = (pc & LIMB_MASK) + (pb >>> LIMB_BITS);
        d = (pd & LIMB_MASK) + (pc >>> LIMB_BITS);
        e = (pe & LIMB_MASK) + (pd >>> LIMB_BITS);
        f = (pf & TOP_MASK) + (pe >>> LIMB_BITS);
      }
      limbs = [a, b, c, d, e, f];
    },
    digest() {
      const total = limbs.reduceRight((sum, limb) => (sum << BigInt(LIMB_BITS)) + BigInt(limb), 0n);
      return BigInt.asUintN(128, total).toString(16).padStart(32, "0");
    },
  };
}

// The caller passes a normalized game. The value is stored in every baseline, here and on other devices: changing
// it would make every synced game look edited.
export function getGameDigest(game) {
  if (!game) return null;
  const hash = createContentHash();
  for (const text of gameContentChunks(game)) hash.update(text);
  return hash.digest();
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
