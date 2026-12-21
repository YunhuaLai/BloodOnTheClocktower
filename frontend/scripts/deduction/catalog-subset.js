// The smallest catalogue that gives analyzeWorlds the same answer as the full one, so the browser
// can hand a Web Worker a few dozen roles instead of the whole library.
//
// analyzeWorlds reads the catalogue in three ways:
//   - getGameScript: the script the game names (one script);
//   - getClaimRoleOptions: the role pool (script roles, the custom list, travellers; every role
//     in free mode or when the script is unknown). collectEffects reads the pool, but only roles
//     with world effects change its lists; degraded poison_drunk roles and unmodelled count
//     changers only flip a flag, so one of each is enough; of the minions and demons the checks
//     only ask whether there is a single one, so two of each are enough;
//   - exact name/id lookups (getClaimedRole, getRoleByName) for claims and recorded rows.
// So the subset is the named script, the pool when it is a short list (or only what collectEffects
// needs from it when it is the whole library), and every role whose name, English name or id
// equals some string recorded in the game. Roles keep their catalogue order, so "first match" lookups agree.

import { getClaimRoleOptions, getGameScript, normalizeMatchText } from "./claims.js";
import { changesCountsUnmodelled, isDegradedMalfunctionRole, worldEffectsOf } from "./effects.js";

function collectGameStrings(value, strings, depth = 0) {
  if (depth > 12 || value === null || value === undefined) {
    return strings;
  }

  if (typeof value === "string" || typeof value === "number") {
    const text = normalizeMatchText(value);
    if (text) {
      strings.add(text);
    }
    return strings;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectGameStrings(item, strings, depth + 1));
    return strings;
  }

  if (typeof value === "object") {
    Object.values(value).forEach((item) => collectGameStrings(item, strings, depth + 1));
  }

  return strings;
}

// Whole-library pool: every role with world effects, plus the first role that sets each flag and
// the first two minions and demons.
function effectRolesOf(roles) {
  const picked = new Set();
  let degraded = false;
  let countChanger = false;
  const evil = { minion: 0, demon: 0 };
  roles.forEach((role) => {
    if (evil[role.type] < 2) {
      evil[role.type] += 1;
      picked.add(role);
    }
    if (worldEffectsOf(role).length) {
      picked.add(role);
    } else if (!degraded && isDegradedMalfunctionRole(role)) {
      degraded = true;
      picked.add(role);
    }
    if (!countChanger && changesCountsUnmodelled(role)) {
      countChanger = true;
      picked.add(role);
    }
  });
  return picked;
}

function isNamedIn(role, strings) {
  return [role?.name, role?.en, role?.englishName, role?.id].some(
    (value) => value !== undefined && value !== null && strings.has(normalizeMatchText(value)),
  );
}

/** Returns { scripts, roles }: a catalogue analyzeWorlds treats exactly like `catalog` for `game`. */
function selectDeductionCatalog(game, catalog) {
  const roles = Array.isArray(catalog?.roles) ? catalog.roles : [];
  const script = getGameScript(game, catalog);
  const wholeLibraryPool = game?.scriptMode === "free" || (game?.scriptMode !== "custom" && !script);
  const fullPool = getClaimRoleOptions(game, catalog);
  const pool = new Set(wholeLibraryPool ? effectRolesOf(fullPool) : fullPool);
  const strings = collectGameStrings(game, new Set());

  return {
    coverage: roleCoverage(fullPool),
    scripts: script ? [script] : [],
    roles: roles.filter((role) => pool.has(role) || isNamedIn(role, strings)),
  };
}

export function roleCoverage(roles) {
  return {
    roles: roles.length,
    supported: roles.filter(role => role.abilityData?.deduction?.status === "supported").length,
    effects: roles.filter(role => role.abilityData?.deduction?.worldEffects?.length).map(role => role.name),
  };
}

export { selectDeductionCatalog };
