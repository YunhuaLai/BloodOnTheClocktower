import { getStandardSetup } from "./notes-core.js";

// The types a setup can add to or take from; townsfolk are whoever is left.
const COUNTED_TYPES = ["demon", "minion", "outsider"];
const MAX_SEATS = 15;

export function shuffleItems(items) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

export function takeRandomRoles(roles, count) {
  return shuffleItems(roles).slice(0, count);
}

export function isRandomAssignableRole(role) {
  return role?.setupMeta?.randomAssignable !== false;
}

export function isIdentityOverlayRole(role) {
  return Boolean(role?.setupMeta?.identityOverlay?.enabled);
}

export function getRoleSetupAdjustments(role) {
  return Array.isArray(role?.setupMeta?.configurationAdjustments)
    ? role.setupMeta.configurationAdjustments
    : [];
}

/** How many of a type there may be with these roles in play: the standard number, changed, then held to any total. */
function allowedCounts(roles, type, standard) {
  const rules = roles.flatMap(getRoleSetupAdjustments).filter(({ min, max }) => Number.isInteger(min) && Number.isInteger(max));
  let counts = [standard];
  for (const { min, max, source } of rules.filter((rule) => rule.type === `${type}_count`)) {
    const choices = [min, max];
    // "-1或+1", "+1/-1" and "±1" are one end or the other; "0~2" and "任意" anything between as well.
    if (/任意/.test(source) || !/[或/±]/.test(source)) {
      for (let n = Math.max(-MAX_SEATS, min + 1); n < max && n <= MAX_SEATS; n += 1) choices.push(n);
    }
    counts = [...new Set(counts.flatMap((count) => choices.map((change) => count + change)))];
  }
  // With none to take away, "-1" takes none.
  counts = counts.some((count) => count >= 0) ? counts.filter((count) => count >= 0) : [0];
  for (const { min, max } of rules.filter((rule) => rule.type === `${type}_total`)) {
    counts = counts.map((count) => Math.min(Math.max(count, min), max));
  }
  return new Set(counts);
}

const coveringRoles = (roles, type) =>
  roles.filter((role) => role.type === type && isIdentityOverlayRole(role) &&
    role.setupMeta.identityOverlay.shownRoleTypes?.includes("townsfolk"));

/**
 * How many seats of each type the script can fill with a character that is handed out as a townsfolk (提线木偶, 酒鬼):
 * one each, or any number where the script has no other of that type (众星捧月: every minion is a 凶星).
 */
function coverableSeats(roles) {
  return Object.fromEntries(COUNTED_TYPES.map((type) => {
    const covering = coveringRoles(roles, type).length;
    const others = roles.some((role) => role.type === type && isRandomAssignableRole(role));
    return [type, covering && !others ? MAX_SEATS : covering];
  }));
}

const countType = (roles, type) => roles.filter((role) => role.type === type).length;
const countTypes = (roles) => Object.fromEntries(COUNTED_TYPES.map((type) => [type, countType(roles, type)]));

function coverShortage(sizes, available, coverable) {
  const tokens = { ...sizes };
  const cover = {};
  for (const type of COUNTED_TYPES) {
    const short = sizes[type] - available[type];
    if (short > 0 && short <= coverable[type]) {
      tokens[type] -= short;
      tokens.townsfolk += short;
      cover[type] = short;
    }
  }
  return { tokens, cover };
}

/**
 * The tokens to deal for these numbers of characters. Where the script is short of a type that a covered character can
 * make up, a townsfolk token is dealt instead, and `cover` says how many of that type the storyteller has to mark.
 */
export function planTokens(sizes, roles) {
  return coverShortage(sizes, countTypes(roles.filter(isRandomAssignableRole)), coverableSeats(roles));
}

/** What to tell the storyteller about seats that `planTokens` covered; empty when there are none. */
export function describeCover(cover, roles, typeLabels) {
  const parts = COUNTED_TYPES.filter((type) => cover?.[type] > 0).map((type) => ({
    count: Number(cover[type]),
    text: `${Number(cover[type])} 名${typeLabels[type]}（${coveringRoles(roles, type).map((role) => role.name).join("或")}）`,
  }));
  return parts.length
    ? `${parts.map(({ text }) => text).join("、")}拿的是镇民标记，已多发 ${parts.reduce((sum, { count }) => sum + count, 0)} 个镇民：请选好玩家，放上他们真实身份的标记。`
    : "";
}

/** Up to three setups of `count` seats; with `exact`, whether `required` is a whole one (an empty list if not). */
export function setupCandidates(pool, count, required, excluded, exact = false) {
  if (!Number.isInteger(count) || count < 5 || count > MAX_SEATS) return [];
  const base = getStandardSetup(count);
  const types = Object.keys(base);
  const available = pool.filter((role) => types.includes(role.type) && isRandomAssignableRole(role) && !excluded.includes(role.id));
  const pinned = available.filter((role) => required.includes(role.id));
  if (pinned.length !== required.length) return [];
  const coverable = coverableSeats(pool);

  if (exact) {
    const fits = COUNTED_TYPES.every((type) => {
      const dealt = countType(pinned, type);
      return [...allowedCounts(pinned, type, base[type])].some((wanted) => wanted >= dealt && wanted - dealt <= coverable[type]);
    });
    return pinned.length === count && fits ? [{ ids: pinned.map((role) => role.id), bluffs: [] }] : [];
  }

  const groups = types.map((type) => ({
    type,
    fixed: pinned.filter((role) => role.type === type),
    rest: available.filter((role) => role.type === type && !required.includes(role.id)),
  }));
  // Every number of minions and demons that some role in the pool allows, besides the standard one.
  const numbers = (type) => [...new Set([base[type], ...available.flatMap((role) => [...allowedCounts([role], type, base[type])])])];
  const evilTeams = numbers("minion").flatMap((minion) => numbers("demon").map((demon) => ({ minion, demon })))
    .filter(({ minion, demon }) => minion + demon <= count);
  const tokensAvailable = countTypes(available);
  const seen = new Set();
  const results = [];
  for (let i = 0; i < 300 * evilTeams.length && results.length < 3; i += 1) {
    const { minion, demon } = evilTeams[i % evilTeams.length];
    const good = count - minion - demon;
    const outsider = Math.floor(i / evilTeams.length) % (good + 1);
    const sizes = { townsfolk: good - outsider, outsider, minion, demon };
    const { tokens, cover } = coverShortage(sizes, tokensAvailable, coverable);
    if (groups.some(({ type, fixed, rest }) => fixed.length > tokens[type] || fixed.length + rest.length < tokens[type])) continue;
    const dealt = groups.flatMap(({ type, fixed, rest }) => fixed.concat(takeRandomRoles(rest, tokens[type] - fixed.length)));
    const ids = dealt.map((role) => role.id);
    const key = JSON.stringify([...ids].sort());
    if (seen.has(key) || COUNTED_TYPES.some((type) => !allowedCounts(dealt, type, base[type]).has(sizes[type]))) continue;
    seen.add(key);
    const bluffs = takeRandomRoles(
      available.filter((role) => ["townsfolk", "outsider"].includes(role.type) && !ids.includes(role.id)), 3);
    results.push({ ids, bluffs: bluffs.map((role) => role.id), ...(Object.keys(cover).length && { cover }) });
  }
  return results;
}
