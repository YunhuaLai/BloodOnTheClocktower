const { findCachedImage, findScriptArt, readBannerSize, withResolvedImage } = require("./image-assets");

const ROLE_TYPES = {
  townsfolk: "镇民",
  outsider: "外来者",
  minion: "爪牙",
  demon: "恶魔",
  traveller: "旅行者",
  traveler: "旅行者",
  fabled: "传奇角色",
  token: "\u6807\u8bb0",
};

function uniqueValues(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function normalizeTermReplacements(replacements) {
  return (Array.isArray(replacements) ? replacements : [])
    .map((replacement) => {
      if (Array.isArray(replacement)) {
        return { from: replacement[0], to: replacement[1] };
      }

      return replacement;
    })
    .filter((replacement) => replacement?.from && replacement?.to);
}

function replaceTerms(value, replacements) {
  if (typeof value === "string") {
    return replacements.reduce(
      (result, { from, to }) => result.replaceAll(from, to),
      value,
    );
  }

  if (Array.isArray(value)) {
    return value.map((nestedValue) => replaceTerms(nestedValue, replacements));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        replaceTerms(nestedValue, replacements),
      ]),
    );
  }

  return value;
}

function mapRoleReference(roleReference, roleIdByEnglishName, roleIds) {
  return roleIds.has(roleReference) ? roleReference : roleIdByEnglishName.get(roleReference) || roleReference;
}

function getTypeLabel(roleData) {
  return ROLE_TYPES[roleData.type] || "角色";
}

// "占卜师是《暗流涌动》《抢凳游戏》等 326 个板子中的镇民。": a role in hundreds of scripts names two of them,
// not all. The ability text has its own block on the page, so it is not repeated here.
// getRoleOverview in frontend/scripts/catalog-helpers.js writes the same sentence.
function makeRoleOverview(roleData) {
  const typeLabel = getTypeLabel(roleData);
  const scriptNames = (roleData.scriptNames || []).filter(Boolean);
  if (!scriptNames.length) {
    return `${roleData.name}是${typeLabel}。`;
  }

  const shown = scriptNames.slice(0, 2).map((name) => `《${name}》`).join("");
  const more = scriptNames.length > 2 ? `等 ${scriptNames.length} 个板子` : "";
  return `${roleData.name}是${shown}${more}中的${typeLabel}。`;
}

function normalizeRole(rawRole, context) {
  const corrected = replaceTerms({ ...rawRole }, context.termReplacements);
  const scriptIds = context.roleScriptIdsById.get(corrected.id) || [];
  const scriptNames = scriptIds.map((scriptId) => context.scriptNamesById.get(scriptId) || scriptId);
  const roleEnglishName = corrected.englishName || corrected.id;
  const normalized = withResolvedImage({
    ...corrected,
    scriptId: scriptIds[0] || "",
    scriptIds,
    scriptNames,
    script: scriptNames.join(" / "),
    ability: corrected.ability || corrected.summary,
  }, "roles");
  // The pages show the icon of a role only when it is stored here (scripts/generate-role-icons.py). The addresses of the big
  // one and the small one follow from the id, so this is all the browser is sent. Asked of the files, not of `image`: some
  // roles have no address there, or a photo that stands in for one.
  if (findCachedImage("roles", corrected.id)) normalized.hasIcon = true;
  const detail = corrected.detail ? replaceTerms(corrected.detail, context.termReplacements) : null;

  // Only the overview and the ability are filled in. playTips, storytellerTips and commonMistakes are there when the
  // role's own YAML has them; the page leaves out what is missing.
  normalized.detail = {
    overview: makeRoleOverview(normalized),
    ...(detail || {}),
    abilitySummary: detail?.abilitySummary || normalized.ability,
    relatedRoleIds: (detail?.relatedRoleIds || []).map((roleReference) =>
      mapRoleReference(roleReference, context.roleIdByEnglishName, context.roleIds),
    ),
  };
  normalized.abilityData =
    corrected.abilityData ||
    context.roleAbilityById.get(corrected.id) ||
    context.roleAbilityByEnglishName.get(roleEnglishName) ||
    null;

  return normalized;
}

function normalizeScript(script, roleIds, termReplacements, roleIdByEnglishName = new Map()) {
  const corrected = replaceTerms(script, termReplacements);
  const travellerIds = uniqueValues(corrected.travellerIds || corrected.travelerIds || [])
    .map((roleReference) => mapRoleReference(roleReference, roleIdByEnglishName, roleIds))
    .filter((roleId) => roleIds.has(roleId));
  const fabledIds = uniqueValues(corrected.fabledIds || [])
    .map((roleReference) => mapRoleReference(roleReference, roleIdByEnglishName, roleIds))
    .filter((roleId) => roleIds.has(roleId));
  const tokenIds = uniqueValues(corrected.tokenIds || [])
    .map((roleReference) => mapRoleReference(roleReference, roleIdByEnglishName, roleIds))
    .filter((roleId) => roleIds.has(roleId));

  // The addresses follow from the id and the kind, so the kinds are all the browser is sent.
  const art = findScriptArt(corrected.id);
  const bannerSize = readBannerSize(corrected.id);

  return withResolvedImage({
    ...corrected,
    ...(art.length ? { art } : {}),
    ...(bannerSize ? { bannerSize } : {}),
    status: corrected.status || "published",
    tags: Array.isArray(corrected.tags) ? corrected.tags : [],
    roleIds: uniqueValues(corrected.roleIds || [])
      .map((roleReference) => mapRoleReference(roleReference, roleIdByEnglishName, roleIds))
      .filter((roleId) => roleIds.has(roleId)),
    travellerIds,
    fabledIds,
    tokenIds,
  }, "scripts");
}

function normalizeJinx(jinx, context) {
  const corrected = replaceTerms({ ...jinx }, context.termReplacements);
  const roleIds = uniqueValues(corrected.roleIds || [])
    .map((roleReference) => mapRoleReference(roleReference, context.roleIdByEnglishName, context.roleIds))
    .filter((roleId) => context.roleIds.has(roleId));
  const resolvedRoleNames = roleIds.map((roleId) => context.roleNamesById.get(roleId) || roleId);
  const storedRoleNames = Array.isArray(corrected.roleNames) ? corrected.roleNames.filter(Boolean) : [];

  return {
    ...corrected,
    kind: corrected.kind || "jinx",
    roleIds,
    roleNames: resolvedRoleNames.length ? resolvedRoleNames : storedRoleNames,
    unresolvedRoleNames: Array.isArray(corrected.unresolvedRoleNames)
      ? corrected.unresolvedRoleNames.filter(Boolean)
      : [],
    ruleTags: Array.isArray(corrected.ruleTags)
      ? corrected.ruleTags.filter(Boolean)
      : [],
    appliesWhen: corrected.appliesWhen || "",
    rule: corrected.rule || corrected.ability || "",
    audience: corrected.audience || "both",
    sourceScriptIds: uniqueValues(corrected.sourceScriptIds || []),
  };
}

function normalizeTerms(rawTerms, roleIdByEnglishName, roleIds, termReplacements) {
  return replaceTerms(rawTerms, termReplacements).map((term) => ({
    ...term,
    relatedRoleIds: (term.relatedRoleIds || []).map((roleReference) =>
      mapRoleReference(roleReference, roleIdByEnglishName, roleIds),
    ),
  }));
}

function augmentEncyclopedia(data) {
  const baseData = { ...data };
  delete baseData.termReplacements;
  // roleAbilities is only an input here: normalizeRole copies each entry onto roles[].abilityData, so
  // keeping the list doubled the payload (~5 MB) for nobody. roleAbilitySchema (meta/role-ability-schema.yaml)
  // documents the YAML for maintainers; no code reads it. Neither reaches dist/data or the browser.
  delete baseData.roleAbilities;
  delete baseData.roleAbilitySchema;
  const rawScripts = data.scripts || [];
  const rawRoles = (data.roles || []).filter(role => !role.quarantined);
  const rawJinxes = data.jinxes || [];
  const quarantined = new Set((data.roles || []).filter(role => role.quarantined).map(role => role.id));
  const rawRoleAbilities = (data.roleAbilities || []).filter(ability => !quarantined.has(ability.id));
  const rawTerms = Array.isArray(data.terms) ? data.terms : [];
  const termReplacements = normalizeTermReplacements(data.termReplacements);
  const roleIds = new Set(rawRoles.map(role => role.id));
  const roleIdByEnglishName = new Map(
    rawRoles.map((role) => [role.englishName || role.id, role.id]),
  );
  const roleNamesById = new Map(rawRoles.map((role) => [role.id, role.name || role.id]));
  const scriptNamesById = new Map(rawScripts.map((script) => [script.id, script.name]));
  const roleAbilityByEnglishName = new Map(
    rawRoleAbilities
      .filter((ability) => ability.englishName || ability.id)
      .map((ability) => [ability.englishName || ability.id, ability]),
  );
  const roleAbilityById = new Map(
    rawRoleAbilities.filter((ability) => ability.id).map((ability) => [ability.id, ability]),
  );
  const scripts = rawScripts.map((script) =>
    normalizeScript(script, roleIds, termReplacements, roleIdByEnglishName),
  );
  const roleScriptIdsById = new Map(rawRoles.map((role) => [role.id, []]));

  scripts.forEach((script) => {
    [
      ...(script.roleIds || []),
      ...(script.travellerIds || []),
      ...(script.fabledIds || []),
      ...(script.tokenIds || []),
    ].forEach((roleId) => {
      const scriptIds = roleScriptIdsById.get(roleId);

      if (scriptIds) {
        scriptIds.push(script.id);
      }
    });
  });

  return {
    ...baseData,
    scripts,
    roles: rawRoles.map((role) =>
      normalizeRole(role, {
        scriptNamesById,
        roleScriptIdsById,
        roleIdByEnglishName,
        roleIds,
        roleAbilityById,
        roleAbilityByEnglishName,
        termReplacements,
      }),
    ),
    jinxes: rawJinxes.map((jinx) =>
      normalizeJinx(jinx, {
        roleIdByEnglishName,
        roleIds,
        roleNamesById,
        termReplacements,
      }),
    ),
    terms: normalizeTerms(rawTerms, roleIdByEnglishName, roleIds, termReplacements),
  };
}

module.exports = {
  augmentEncyclopedia,
  makeRoleOverview,
};
