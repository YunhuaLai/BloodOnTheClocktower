import { findRoleByName, normalizeMatchText } from "./role-names.js";

function matchesExact(item, query, fields) {
  return fields.some((field) => normalizeMatchText(item?.[field]) === query);
}

function matchesPartial(item, query, fields) {
  return fields.some((field) => normalizeMatchText(item?.[field]).includes(query));
}

function getGameScript(game, catalog) {
  if (game?.scriptMode === "custom" || game?.scriptMode === "free") {
    return null;
  }

  const scripts = catalog?.scripts || [];

  if (game?.scriptId) {
    const exactById = scripts.find(
      (script) => script.id === game.scriptId || script.englishName === game.scriptId,
    );
    if (exactById) {
      return exactById;
    }
  }

  const query = normalizeMatchText(game?.scriptName);
  if (!query) {
    return null;
  }

  return (
    scripts.find((script) => matchesExact(script, query, ["name", "en", "id", "englishName"])) ||
    scripts.find((script) => matchesPartial(script, query, ["name", "en", "id", "englishName"])) ||
    null
  );
}

function roleBelongsToScript(role, scriptId) {
  return (role?.scriptIds || [role?.scriptId]).filter(Boolean).includes(scriptId);
}

function isFabledRole(role) {
  return role?.type === "fabled";
}

function isTravellerRole(role) {
  return role?.type === "traveller" || role?.type === "traveler";
}

function uniqueRoles(roles) {
  const seen = new Set();
  return roles.filter((role) => {
    if (!role?.id || seen.has(role.id)) {
      return false;
    }

    seen.add(role.id);
    return true;
  });
}

function getRolesFromIds(roles, roleIds, predicate = () => true) {
  const idSet = new Set(
    (Array.isArray(roleIds) ? roleIds : [])
      .map((roleId) => String(roleId || "").trim())
      .filter(Boolean),
  );
  return idSet.size ? roles.filter((role) => idSet.has(role.id) && predicate(role)) : [];
}

function getClaimRoleOptions(game, catalog) {
  const roles = catalog?.roles || [];
  if (game?.scriptMode === "free") {
    return uniqueRoles([
      ...roles.filter((role) => ["townsfolk", "outsider", "minion", "demon"].includes(role.type)),
      ...getRolesFromIds(roles, game?.travellerRoleIds, isTravellerRole),
    ]);
  }
  if (game?.scriptMode === "custom") {
    return uniqueRoles([
      ...getRolesFromIds(
        roles,
        game?.customRoleIds,
        (role) => !isFabledRole(role) && !isTravellerRole(role),
      ),
      ...getRolesFromIds(roles, game?.travellerRoleIds, isTravellerRole),
    ]);
  }

  const script = getGameScript(game, catalog);
  if (!script) {
    return roles.filter((role) => !isFabledRole(role) && !isTravellerRole(role));
  }

  const scriptRoles = getRolesFromIds(
    script?.roleIds?.length ? roles : [],
    script?.roleIds,
    (role) => !isFabledRole(role) && !isTravellerRole(role),
  );
  return uniqueRoles([
    ...(scriptRoles.length
      ? scriptRoles
      : roles.filter(
          (role) =>
            roleBelongsToScript(role, script.id) &&
            !isFabledRole(role) &&
            !isTravellerRole(role),
        )),
    ...getRolesFromIds(roles, game?.travellerRoleIds, isTravellerRole),
  ]);
}

function getClaimedRole(playerOrClaim, game, catalog) {
  const [claim, storedId] =
    typeof playerOrClaim === "string"
      ? [playerOrClaim, ""]
      : [playerOrClaim?.claim, String(playerOrClaim?.roleInfo?.roleId || "").trim()];
  const findById = (roles) =>
    storedId ? roles.find((role) => role.id === storedId || role.englishName === storedId) : null;

  // The characters of this game first, by the id their records were kept under or by name. An id from outside the game may
  // date from when this name still meant a character of another script.
  const roleOptions = getClaimRoleOptions(game, catalog);
  const own = findById(roleOptions) || findRoleByName(claim, roleOptions);
  if (own || game?.scriptMode === "custom") {
    return own;
  }

  const others = (catalog?.roles || []).filter((role) => !isFabledRole(role) && !isTravellerRole(role));
  return findById(others) || findRoleByName(claim, others);
}

export {
  getClaimRoleOptions,
  getClaimedRole,
  getGameScript,
  normalizeMatchText,
};
