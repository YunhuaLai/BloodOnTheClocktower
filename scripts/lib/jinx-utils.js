const JINX_TEAM_PATTERN = /jinx/i;
const SCRIPT_RULE_TAGS = new Set(["能力修改"]);

function isJinxTeam(team) {
  return JINX_TEAM_PATTERN.test(String(team || ""));
}

function normalizeLookupText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

function uniqueValues(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function normalizeJinxRuleText(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[，。,.；;：:"“”'‘’（）()[\]【】]/g, "");
}

function getJinxConflictRoleIds(jinx) {
  return uniqueValues((jinx?.roleIds || []).map((roleId) => String(roleId || "").trim()))
    .sort((left, right) => left.localeCompare(right, "en"));
}

function makeJinxConflictKey(jinx) {
  const roleIds = getJinxConflictRoleIds(jinx);
  const rule = normalizeJinxRuleText(jinx?.rule || jinx?.ability || "");

  if (!roleIds.length || !rule) {
    return "";
  }

  return `${roleIds.join("&")}|${rule}`;
}

// 两条相克说的是不是同一组角色，不看先后和文字。有名字认不出时只比名字。
function isSameJinxCharacters(left, right) {
  const nameKey = makeJinxNameKey(left?.name);

  if (nameKey && nameKey === makeJinxNameKey(right?.name)) {
    return true;
  }

  if (left?.unresolvedRoleNames?.length || right?.unresolvedRoleNames?.length) {
    return false;
  }

  const [leftKey, rightKey] = [left, right].map((jinx) => [...getJinxConflictRoleIds(jinx), ...(jinx?.ruleTags || [])]);
  return leftKey.length > 0 && leftKey.join("&") === rightKey.join("&");
}

function makeJinxNameKey(name) {
  const names = splitJinxRoleNames(name).map(normalizeLookupText).sort();
  return names.length >= 2 ? names.join("&") : "";
}

function stripRoleNameHint(value) {
  return String(value || "")
    .trim()
    .replace(/^[^:：]+[:：]\s*/, "")
    .replace(/[（(][^）)]*[）)]\s*$/, "")
    .trim();
}

function stripPrivateJinxHint(value) {
  return String(value || "")
    .trim()
    .replace(/^私货相克[·.・:：\s]*/, "")
    .replace(/^私货(?=\S)/, "")
    .trim();
}

function splitJinxRoleNames(name) {
  return uniqueValues(
    String(name || "")
      .split(/\s*(?:&|\uFF06|与)\s*/)
      .flatMap((part) => stripRoleNameHint(part).split(/\s*(?:\/|\uFF0F)\s*/))
      .map((part) => stripRoleNameHint(part))
      .filter(Boolean),
  );
}

function isScriptRuleTag(name) {
  return SCRIPT_RULE_TAGS.has(stripRoleNameHint(name));
}

function makeRoleLookup(roles) {
  const lookup = new Map();
  const addNames = (role, names) => {
    names.forEach((value) => {
      const key = normalizeLookupText(value);
      if (key && !lookup.has(key)) {
        lookup.set(key, role);
      }
    });
  };
  const known = roles.map((entry) => entry?.data || entry).filter((role) => role?.id);

  known.forEach((role) => addNames(role, [role.name, role.en, role.englishName, role.id]));
  // 旧名字排在所有现名之后。
  known.forEach((role) => addNames(role, Array.isArray(role.formerNames) ? role.formerNames : []));

  return lookup;
}

function resolveJinxRoleNames(names, roleLookup) {
  const resolvedRoles = [];
  const unresolvedRoleNames = [];

  names.forEach((name) => {
    const strippedName = stripRoleNameHint(name);
    const candidates = uniqueValues([
      name,
      strippedName,
      stripPrivateJinxHint(name),
      stripPrivateJinxHint(strippedName),
      strippedName.replace(/^红唇$/, "红唇女郎"),
    ]);
    const role = candidates
      .map((candidate) => roleLookup.get(normalizeLookupText(candidate)))
      .find(Boolean);

    if (role) {
      resolvedRoles.push(role);
      return;
    }

    unresolvedRoleNames.push(name);
  });

  return {
    roleIds: uniqueValues(resolvedRoles.map((role) => role.id)),
    roleNames: uniqueValues(resolvedRoles.map((role) => role.name)),
    unresolvedRoleNames: uniqueValues(unresolvedRoleNames),
  };
}

function normalizeJinxResolution(resolved, existingJinx = {}) {
  const unresolvedRoleNames = Array.isArray(resolved?.unresolvedRoleNames)
    ? resolved.unresolvedRoleNames
    : [];
  const ruleTags = uniqueValues([
    ...(Array.isArray(existingJinx.ruleTags) ? existingJinx.ruleTags : []),
    ...unresolvedRoleNames.filter(isScriptRuleTag),
  ]);
  const appliesWhen =
    existingJinx.appliesWhen ||
    (ruleTags.length && (resolved?.roleIds || []).length ? "script" : "");

  return {
    roleIds: resolved?.roleIds || [],
    roleNames: resolved?.roleNames || [],
    unresolvedRoleNames: unresolvedRoleNames.filter((name) => !isScriptRuleTag(name)),
    ruleTags,
    appliesWhen,
  };
}

function isScriptScopedJinx(jinx) {
  return String(jinx?.appliesWhen || jinx?.scope || "").toLowerCase() === "script";
}

// 某个板子自己的房规：只在 sourceScriptIds 里的板子显示，各个板子可以有同名的。
function isHouseRule(jinx) {
  return jinx?.appliesWhen === "source";
}

// 角色和文字都一样、又会在同一个板子里一起显示的相克，两两一组。房规各个板子可以各有一条，不算重复。
function findRepeatedJinxes(jinxes) {
  const byKey = new Map();
  const repeated = [];

  jinxes.forEach((jinx) => {
    const key = makeJinxConflictKey(jinx);
    if (!key) {
      return;
    }

    const earlier = byKey.get(key) || [];
    const twin = earlier.find((other) =>
      !isHouseRule(jinx) || !isHouseRule(other) || (jinx.sourceScriptIds || []).some((id) => (other.sourceScriptIds || []).includes(id)));
    if (twin) {
      repeated.push([twin, jinx]);
    }
    byKey.set(key, [...earlier, jinx]);
  });

  return repeated;
}

function jinxAppliesToRoleSet(jinx, roleIdSet, { sourceScriptId = "" } = {}) {
  const jinxRoleIds = (jinx?.roleIds || []).filter(Boolean);
  const scriptId = String(sourceScriptId || "").trim();
  const hasResolvedMatch =
    jinxRoleIds.length >= 2 && jinxRoleIds.every((roleId) => roleIdSet.has(roleId));
  const hasScriptScopeMatch =
    isScriptScopedJinx(jinx) &&
    jinxRoleIds.length >= 1 &&
    jinxRoleIds.every((roleId) => roleIdSet.has(roleId));
  const hasSourceMatch =
    scriptId && (jinx?.sourceScriptIds || []).includes(scriptId);

  // 别的板子有同样的角色也不算。和 frontend/scripts/catalog-helpers.js 一致。
  if (isHouseRule(jinx)) {
    return Boolean(hasSourceMatch);
  }

  return hasResolvedMatch || hasScriptScopeMatch || hasSourceMatch;
}

module.exports = {
  findRepeatedJinxes,
  getJinxConflictRoleIds,
  isHouseRule,
  isJinxTeam,
  isSameJinxCharacters,
  isScriptScopedJinx,
  jinxAppliesToRoleSet,
  makeJinxConflictKey,
  makeRoleLookup,
  normalizeJinxResolution,
  normalizeJinxRuleText,
  resolveJinxRoleNames,
  splitJinxRoleNames,
};
