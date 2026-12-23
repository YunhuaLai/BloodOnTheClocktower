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
  const drawn = [...roles];
  const size = Math.min(count, drawn.length);
  for (let index = 0; index < size; index += 1) {
    const swapIndex = index + Math.floor(Math.random() * (drawn.length - index));
    [drawn[index], drawn[swapIndex]] = [drawn[swapIndex], drawn[index]];
  }
  return drawn.slice(0, size);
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

/**
 * How many of each type a game of `count` seats may have with these roles in play: `{ type: [numbers, ascending] }`.
 * `counts` are the numbers there are now; once the others fit, townsfolk are exactly the seats left.
 *
 * Some characters have the storyteller change the dealt tokens by hand. The numbers after that change count only once every
 * type fits them: until then, a game with no demon yet is one that still needs its demon.
 * Where nobody holds the character's own token afterwards (小怪宝: a minion has its place), no player shows that it is in
 * play, so being on the script (`onScript`) is enough; any other (妄想乐园) has to be among `roles`.
 */
export function getAllowedSetup(roles, count, counts, onScript = []) {
  const changed = [...onScript.filter(leavesNoToken), ...roles.filter((role) => !leavesNoToken(role))]
    .filter((role) => role.setupMeta?.manualAdjustments)
    .map((role) => getSetupNumbers([
      ...roles.filter(({ id }) => id !== role.id),
      { setupMeta: { configurationAdjustments: [...getRoleSetupAdjustments(role), ...role.setupMeta.manualAdjustments] } },
    ], count, counts));
  const dealt = getSetupNumbers(roles, count, counts);
  const fits = (allowed) => Object.keys(allowed).every((type) => allowed[type].includes(counts[type]));
  return [dealt, ...changed].find(fits) || dealt;
}

/** By its `manualAdjustments` there is one less of its own type in the end. */
function leavesNoToken(role) {
  return Boolean(role.setupMeta?.manualAdjustments?.some(({ type, max }) => type === `${role.type}_count` && max < 0));
}

function getSetupNumbers(roles, count, counts) {
  const base = getStandardSetup(count);
  const ranges = COUNTED_TYPES.map((type) => [type, [...allowedCounts(roles, type, base[type])].sort((a, b) => a - b)]);
  const fewest = ranges.reduce((sum, [, numbers]) => sum + numbers[0], 0);
  const allowed = Object.fromEntries(ranges.map(([type, numbers]) =>
    [type, numbers.filter((number) => number + fewest - numbers[0] <= count)]));
  const settled = COUNTED_TYPES.every((type) => allowed[type].includes(counts[type]));
  const others = COUNTED_TYPES.map((type) => (settled ? [counts[type]] : allowed[type]))
    .reduce((sums, numbers) => sums.flatMap((sum) => numbers.map((number) => sum + number)), [0]);
  const townsfolk = [...new Set(others.map((number) => count - number))].filter((number) => number >= 0).sort((a, b) => a - b);
  return { ...allowed, townsfolk };
}

const ofType = (roles, type) => roles.filter((role) => role.type === type);
const groupByType = (roles) => Object.fromEntries([...COUNTED_TYPES, "townsfolk"].map((type) => [type, ofType(roles, type)]));

/** Characters handed out as a townsfolk (提线木偶, 酒鬼): an extra townsfolk token can stand for one of them. */
export function isCoveringRole(role) {
  return COUNTED_TYPES.includes(role?.type) && isIdentityOverlayRole(role) &&
    Boolean(role.setupMeta.identityOverlay.shownRoleTypes?.includes("townsfolk"));
}

/** The covered character that everyone of `type` has to be, by the text of a role in play (绮月: [你的爪牙都是凶星]). */
function onlyRoleOfType(inPlay, type, covering) {
  const names = inPlay.map((role) => role.setupMeta?.typeFilledBy).filter((rule) => rule?.type === type).map((rule) => rule.roleName);
  return covering.find((role) => role.type === type && names.includes(role.name));
}

/**
 * Draws characters for a game with the `base` numbers of each type out of the script's `roles`, in the numbers that their
 * texts and those of `fabled` ask for; see `drawSetup`. Where no such setup turns up, the `base` numbers are dealt as they
 * are, for the storyteller to look over.
 */
export function castSetup(base, roles, fabled = []) {
  const available = groupByType(roles.filter(isRandomAssignableRole));
  const covering = roles.filter(isCoveringRole);
  for (let i = 0; i < 200; i += 1) {
    const queues = Object.fromEntries(Object.entries(available).map(([type, members]) => [type, shuffleItems(members)]));
    const setup = settleSetup(base, queues, shuffleItems(covering), fabled);
    if (setup) return setup;
  }
  return drawSetup(base, available, covering, []);
}

/**
 * Deals from the front of the shuffled `queues`: the `base` numbers first, then the numbers that those characters allow, until
 * the characters dealt are ones that allow their own numbers. So a character comes into play by its place in the queue, as
 * often as any other of its type, and brings its numbers along (男爵: two outsiders, for the last two townsfolk).
 * Nothing if they never agree: when the townsfolk that asks for one outsider more is the one who makes way for it.
 */
function settleSetup(base, queues, covering, fabled) {
  const count = Object.values(base).reduce((sum, number) => sum + number, 0);
  const takeFirst = (roles, number) => roles.slice(0, number);
  let sizes = base;
  let inPlay = null;
  for (let round = 0; round < 12; round += 1) {
    const { dealt, cover } = drawSetup(sizes, queues, covering, [], takeFirst);
    if (dealt) {
      // The first round only asks: "+0~1" allows the standard number, and should not always leave it at that.
      if (round && isAllowedSetup([...dealt, ...fabled], cover, base, covering)) return { dealt, cover };
      inPlay = [...dealt, ...cover, ...fabled];
    }
    if (!inPlay) return null;
    sizes = {};
    let left = count;
    for (const type of COUNTED_TYPES) {
      const [number] = takeRandomRoles([...allowedCounts(inPlay, type, base[type])].filter((size) => size <= left), 1);
      if (number === undefined) return null;
      sizes[type] = number;
      left -= number;
    }
    sizes.townsfolk = left;
  }
  return null;
}

/**
 * `dealt` are the tokens to hand out, `pinned` ones first and the rest from `available`. Where a type falls short, or a
 * role in play says who fills it, `cover` holds the covered characters that make it up: a townsfolk token more is dealt
 * for each, and the storyteller marks who it is. `missing` is a type that cannot be filled.
 */
function drawSetup(sizes, available, covering, pinned, take = takeRandomRoles) {
  const dealt = [];
  const cover = [];
  for (const type of [...COUNTED_TYPES, "townsfolk"]) {
    const fixed = ofType(pinned, type);
    const seats = sizes[type] + (type === "townsfolk" ? cover.length : 0) - fixed.length;
    if (seats < 0) return { missing: type };
    const only = onlyRoleOfType([...dealt, ...cover], type, covering);
    if (only) {
      if (fixed.length) return { missing: type };
      cover.push(...Array(seats).fill(only));
      continue;
    }
    const drawn = take(available[type], seats);
    const hidden = take(ofType(covering, type), seats - drawn.length);
    if (drawn.length + hidden.length < seats) return { missing: type };
    dealt.push(...fixed, ...drawn);
    cover.push(...hidden);
  }
  return { dealt, cover };
}

/** Whether these characters may start together: the numbers their texts ask for, and nobody twice unless a text says so. */
function isAllowedSetup(dealt, cover, base, covering) {
  const inPlay = [...dealt, ...cover];
  return COUNTED_TYPES.every((type) => {
    const members = ofType(inPlay, type);
    if (!allowedCounts(inPlay, type, base[type]).has(members.length)) return false;
    const only = onlyRoleOfType(inPlay, type, covering);
    return only ? members.every((role) => role === only) : new Set(members).size === members.length;
  });
}

/** What to tell the storyteller about the characters that extra townsfolk tokens stand for; empty when there are none. */
export function describeCover(cover, typeLabels) {
  const parts = COUNTED_TYPES.map((type) => ({ type, members: ofType(cover, type) })).filter(({ members }) => members.length)
    .map(({ type, members }) =>
      `${members.length} 名${typeLabels[type]}（${[...new Set(members.map((role) => role.name))].join("、")}）`);
  return parts.length
    ? `${parts.join("、")}拿的是镇民标记，已多发 ${cover.length} 个镇民：请选好玩家，放上他们真实身份的标记。`
    : "";
}

/** Recognises a line of describeCover, whatever characters and numbers it names. */
export const COVER_NOTE_PATTERN = /拿的是镇民标记，已多发 \d+ 个镇民：请选好玩家，放上他们真实身份的标记。$/;

/**
 * Up to three setups of `count` seats; `cover` lists the ids of the characters that extra townsfolk tokens stand for.
 * With `exact`, whether the `required` tokens with `requiredCover` are a whole one (an empty list if not).
 */
export function setupCandidates(pool, count, required, excluded, exact = false, requiredCover = []) {
  if (!Number.isInteger(count) || count < 5 || count > MAX_SEATS) return [];
  const base = getStandardSetup(count);
  const allCovering = pool.filter(isCoveringRole);
  const covering = allCovering.filter((role) => !excluded.includes(role.id));
  const available = pool.filter((role) =>
    role.type in base && isRandomAssignableRole(role) && !excluded.includes(role.id));
  const pinned = available.filter((role) => required.includes(role.id));
  if (pinned.length !== required.length) return [];

  if (exact) {
    const cover = requiredCover.map((id) => allCovering.find((role) => role.id === id));
    const whole = pinned.length === count && cover.every(Boolean) && isAllowedSetup(pinned, cover, base, allCovering);
    return whole ? [{ ids: pinned.map((role) => role.id), bluffs: [], ...(cover.length && { cover: requiredCover }) }] : [];
  }

  // Every number of minions and demons that the pinned roles allow together, alone or with one more role.
  const changing = [...available, ...covering].filter((role) => getRoleSetupAdjustments(role).length && !pinned.includes(role));
  const numbers = (type) =>
    [...new Set([pinned, ...changing.map((role) => [...pinned, role])].flatMap((roles) => [...allowedCounts(roles, type, base[type])]))];
  const evilTeams = numbers("minion").flatMap((minion) => numbers("demon").map((demon) => ({ minion, demon })))
    .filter(({ minion, demon }) => minion + demon <= count);
  const rest = groupByType(available.filter((role) => !pinned.includes(role)));
  const seen = new Set();
  const results = [];
  for (let i = 0; i < 300 * evilTeams.length && results.length < 3; i += 1) {
    const { minion, demon } = evilTeams[i % evilTeams.length];
    const good = count - minion - demon;
    const outsider = Math.floor(i / evilTeams.length) % (good + 1);
    const { dealt, cover } = drawSetup({ townsfolk: good - outsider, outsider, minion, demon }, rest, covering, pinned);
    if (!dealt || !isAllowedSetup(dealt, cover, base, allCovering)) continue;
    const ids = dealt.map((role) => role.id);
    const coverIds = cover.map((role) => role.id);
    const key = JSON.stringify([[...ids].sort(), [...coverIds].sort()]);
    if (seen.has(key)) continue;
    seen.add(key);
    const bluffs = takeRandomRoles(
      available.filter((role) => ["townsfolk", "outsider"].includes(role.type) && !ids.includes(role.id)), 3);
    results.push({ ids, bluffs: bluffs.map((role) => role.id), ...(coverIds.length && { cover: coverIds }) });
  }
  return results;
}
