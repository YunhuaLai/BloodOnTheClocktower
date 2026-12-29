const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { applyAbilityTermMetadata } = require("./lib/ability-term-metadata");
const { inferDeductionData } = require("./lib/deduction-profile-inference");
const { hasHandReviewedAbilityData } = require("./lib/ability-review");
const { inferSetupMeta } = require("./lib/setup-meta");
const {
  carryFieldAliases,
  hasOnlyGeneratedFields,
  makeAbilitySemantics,
  makeRoleAbilityData,
  makeSourceAbilityData,
} = require("./lib/ability-generator");
const {
  isJinxTeam,
  isSameJinxCharacters,
  jinxAppliesToRoleSet,
  makeJinxConflictKey,
  makeRoleLookup,
  normalizeJinxResolution,
  normalizeJinxRuleText,
  resolveJinxRoleNames,
  splitJinxRoleNames,
} = require("./lib/jinx-utils");
const {
  JINXES_DIR,
  ROLES_DIR,
  SCRIPTS_DIR,
  readYamlCollection,
  readYamlFile,
  relativeToRoot,
  writeYamlFile,
} = require("./lib/library-io");

const TEAM_TO_TYPE = {
  townsfolk: "townsfolk",
  outsider: "outsider",
  minion: "minion",
  demon: "demon",
  traveler: "traveller",
  traveller: "traveller",
  fabled: "fabled",
  token: "token",
};

const TYPE_TO_TEAM = {
  townsfolk: "townsfolk",
  outsider: "outsider",
  minion: "minion",
  demon: "demon",
  traveller: "traveler",
  traveler: "traveler",
  fabled: "fabled",
  token: "token",
};

const MERGED_FABLED_JINX_NAMES = new Set([
  "遗忘之门",
  "活跃",
  "受伤",
  "隐伤",
  "倒地",
  "濒死",
  "持有&获得",
  "造谣者※",
  "鎏金执事",
  "巫女",
  "暗莺※",
  "米-戈",
  "舞伴※",
  "盲从·运作",
  "死灵的复活祭典",
  "天使告诉恶魔",
  "帽匠可选规则",
  "精神病患者※",
  "舞狮人＆恶魔伪装",
  "*角色得知",
  "*角色选择",
  "*角色死亡",
  "*角色复活",
  "*状态：中毒醉酒",
  "*状态：暴露",
]);

const ROLE_ABILITY_REUSE_THRESHOLD = 0.92;
const SHORT_ROLE_ABILITY_REUSE_THRESHOLD = 0.96;
const ROLE_ABILITY_REVIEW_THRESHOLD = 0.75;
const SHORT_ROLE_ABILITY_LENGTH = 20;

function slugify(value) {
  return String(value || "item")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "item";
}

function safeFileName(value) {
  return String(value || "未命名").replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-");
}

function nextNumericId(items, prefix) {
  const max = items.reduce((result, item) => {
    const match = String(item.data?.id || "").match(new RegExp(`^${prefix}(\\d+)$`));
    return match ? Math.max(result, Number(match[1])) : result;
  }, 0);

  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

function findEntryById(entries, id) {
  return entries.find((entry) => entry.data?.id === id) || null;
}

function normalizeRoleType(type) {
  return TEAM_TO_TYPE[type] || type || "townsfolk";
}

function getOfficialRoleType(officialRole) {
  return normalizeRoleType(officialRole.team);
}

function normalizeAbilityForComparison(value) {
  return stripHtml(String(value || ""))
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[“”]/g, "\"")
    .replace(/[‘’]/g, "'")
    .replace(/[\p{P}\p{S}\s]+/gu, "");
}

function getAbilityReuseThreshold(leftAbility, rightAbility) {
  const shortestLength = Math.min(
    normalizeAbilityForComparison(leftAbility).length,
    normalizeAbilityForComparison(rightAbility).length,
  );

  return shortestLength > 0 && shortestLength < SHORT_ROLE_ABILITY_LENGTH
    ? SHORT_ROLE_ABILITY_REUSE_THRESHOLD
    : ROLE_ABILITY_REUSE_THRESHOLD;
}

function levenshteinDistance(left, right) {
  if (left === right) {
    return 0;
  }

  if (!left.length) {
    return right.length;
  }

  if (!right.length) {
    return left.length;
  }

  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  let current = new Array(right.length + 1);

  for (let leftIndex = 0; leftIndex < left.length; leftIndex += 1) {
    current[0] = leftIndex + 1;

    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      const substitutionCost = left[leftIndex] === right[rightIndex] ? 0 : 1;
      current[rightIndex + 1] = Math.min(
        current[rightIndex] + 1,
        previous[rightIndex + 1] + 1,
        previous[rightIndex] + substitutionCost,
      );
    }

    [previous, current] = [current, previous];
  }

  return previous[right.length];
}

function getAbilitySimilarity(leftAbility, rightAbility) {
  const left = normalizeAbilityForComparison(leftAbility);
  const right = normalizeAbilityForComparison(rightAbility);

  if (!left && !right) {
    return 1;
  }

  if (!left || !right) {
    return 0;
  }

  return 1 - (levenshteinDistance(left, right) / Math.max(left.length, right.length));
}

function summarizeRoleMatchCandidate(candidate) {
  if (!candidate?.entry?.data) {
    return null;
  }

  return {
    id: candidate.entry.data.id,
    name: candidate.entry.data.name,
    type: candidate.entry.data.type,
    similarity: candidate.similarity,
  };
}

// 改过名字的角色，旧文件里写的是旧名字（formerNames）。
const wasNamed = (roleData, name) => Array.isArray(roleData?.formerNames) && roleData.formerNames.includes(name);

function findRoleEntry(roles, officialRole) {
  const type = getOfficialRoleType(officialRole);
  const namedNow = roles.filter((entry) => entry.data?.name === officialRole.name);
  const sameNameRoles = namedNow.length ? namedNow : roles.filter((entry) => wasNamed(entry.data, officialRole.name));
  const sameNameSameTypeRoles = sameNameRoles.filter((entry) => normalizeRoleType(entry.data?.type) === type);
  // Our own export includes the stable local id. Only trust it for an exact round trip.
  const exact = sameNameSameTypeRoles.find(({data}) =>
    data.id === officialRole.id && data.ability === officialRole.ability && !data.quarantined);
  if (exact) return { entry: exact, reason: "local_id", candidate: null, candidates: [] };
  const sameNameDifferentTypeRoles = sameNameRoles.filter((entry) => normalizeRoleType(entry.data?.type) !== type);

  if (!sameNameSameTypeRoles.length) {
    return {
      entry: null,
      reason: sameNameDifferentTypeRoles.length ? "same_name_different_type" : "new_role",
      candidate: null,
      candidates: sameNameDifferentTypeRoles.map((entry) => ({
        id: entry.data.id,
        name: entry.data.name,
        type: entry.data.type,
      })),
    };
  }

  const scoredCandidates = sameNameSameTypeRoles
    .map((entry) => ({
      entry,
      similarity: getAbilitySimilarity(entry.data?.ability, officialRole.ability),
      reuseThreshold: getAbilityReuseThreshold(entry.data?.ability, officialRole.ability),
    }))
    .sort((left, right) => right.similarity - left.similarity);
  const bestCandidate = scoredCandidates[0];

  if (bestCandidate.similarity >= bestCandidate.reuseThreshold) {
    return {
      entry: bestCandidate.entry,
      reason: "matched_name_type_ability",
      candidate: summarizeRoleMatchCandidate(bestCandidate),
      candidates: [],
    };
  }

  return {
    entry: null,
    reason:
      bestCandidate.similarity >= ROLE_ABILITY_REVIEW_THRESHOLD
        ? "same_name_type_similar_ability"
        : "same_name_type_different_ability",
    candidate: summarizeRoleMatchCandidate(bestCandidate),
    candidates: scoredCandidates.map(summarizeRoleMatchCandidate).filter(Boolean),
  };
}

function normalizeOfficialInput(filePath) {
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));

  if (!Array.isArray(parsed)) {
    throw new Error("官方 JSON 顶层必须是数组。");
  }

  // 名字首尾的空格不是名字的一部分：集石导出的文件里有「俑匠 」「 末日预言官」这样的条目，原样导入就对不上
  // 资料库里已有的同名角色，会再造出一个只差空格的重复角色。板子名同理。
  const trimName = (entry) => (typeof entry?.name === "string" ? { ...entry, name: entry.name.trim() } : entry);
  const meta = parsed.find((entry) => entry.id === "_meta");
  const roles = parsed.filter((entry) => entry.id !== "_meta").map(trimName);

  if (!meta) {
    throw new Error("官方 JSON 缺少 _meta 条目。");
  }

  return { meta: trimName(meta), roles };
}

function collectOfficialJsonFiles(inputPath) {
  const stat = fs.statSync(inputPath);

  if (stat.isFile()) {
    return inputPath.endsWith(".json") ? [inputPath] : [];
  }

  if (!stat.isDirectory()) {
    return [];
  }

  return fs
    .readdirSync(inputPath, { withFileTypes: true })
    .flatMap((entry) => {
      const entryPath = path.join(inputPath, entry.name);

      if (entry.isDirectory()) {
        return collectOfficialJsonFiles(entryPath);
      }

      return entry.isFile() && entry.name.endsWith(".json") ? [entryPath] : [];
    })
    .sort((left, right) => left.localeCompare(right, "zh-Hans-CN"));
}

function makeScriptId(existingScripts, scriptName) {
  const nextId = nextNumericId(existingScripts, "s");
  const existing = existingScripts.find((entry) => entry.data?.name === scriptName);
  return existing?.data?.id || nextId;
}

function makeJinxId(existingJinxes, jinxName) {
  const nextId = nextNumericId(existingJinxes, "j");
  const existing = existingJinxes.find((entry) => entry.data?.name === jinxName);
  return existing?.data?.id || nextId;
}

function makeOfficialJinxDraft(officialRole, roleLookup) {
  const resolved = normalizeJinxResolution(
    resolveJinxRoleNames(splitJinxRoleNames(officialRole.name), roleLookup),
  );

  return {
    ...resolved,
    name: officialRole.name,
    rule: String(officialRole.ability || "").trim(),
  };
}

function findJinxEntry(jinxes, officialRole, draft) {
  const conflictKey = makeJinxConflictKey(draft);
  const namesSeveralRoles = splitJinxRoleNames(draft.name).length >= 2;

  return (
    // 「28_meta」「2_jinxed」这种编号很多剧本文件都在用：编号一样，角色也一样，才是同一条。
    (officialRole.id
      ? jinxes.find((entry) =>
          entry.data?.source?.officialId === officialRole.id && isSameJinxCharacters(entry.data, draft))
      : null) ||
    (conflictKey
      ? jinxes.find((entry) => makeJinxConflictKey(entry.data) === conflictKey)
      : null) ||
    jinxes.find((entry) => entry.data?.name === officialRole.name) ||
    // 名字的先后不同、文字也不同，还是同一对角色。房规（appliesWhen）只给自己的板子用，不拿来顶替；
    // 只写了一个角色的多半是剧本自己的说明（「偏轨启示：占星师」），角色一样也可能是两条。
    (namesSeveralRoles
      ? jinxes.find((entry) => !entry.data?.appliesWhen && isSameJinxCharacters(entry.data, draft))
      : null) ||
    null
  );
}

// 库里已有的相克是核对过的，剧本 JSON 里常常是旧版：只记下这个剧本也列了它，补上库里空着的，别的都不改。
function keepLibraryJinx(existingJinx, officialRole, draft, scriptId) {
  const resolvesMore = (existingJinx.unresolvedRoleNames || []).length > draft.unresolvedRoleNames.length;
  const source = existingJinx.source || {};

  return {
    ...existingJinx,
    ...(resolvesMore
      ? { roleIds: draft.roleIds, roleNames: draft.roleNames, unresolvedRoleNames: draft.unresolvedRoleNames }
      : {}),
    rule: existingJinx.rule || draft.rule,
    sourceScriptIds: [...new Set([...(existingJinx.sourceScriptIds || []), scriptId])],
    source: {
      ...source,
      officialId: source.officialId || officialRole.id || "",
      officialTeam: source.officialTeam || officialRole.team || "",
      edition: source.edition || officialRole.edition || "",
      image: source.image || officialRole.image || "",
    },
  };
}

function makeJinxData(existingJinx, officialRole, roleLookup, scriptId) {
  const rawNames = splitJinxRoleNames(officialRole.name);
  const resolved = normalizeJinxResolution(
    resolveJinxRoleNames(rawNames, roleLookup),
    existingJinx,
  );
  const sourceScriptIds = [
    ...new Set([
      ...(Array.isArray(existingJinx?.sourceScriptIds) ? existingJinx.sourceScriptIds : []),
      scriptId,
    ].filter(Boolean)),
  ];

  return {
    ...(existingJinx || {}),
    id: existingJinx?.id,
    kind: "jinx",
    name: officialRole.name,
    roleIds: resolved.roleIds,
    roleNames: resolved.roleNames,
    unresolvedRoleNames: resolved.unresolvedRoleNames,
    ...(resolved.ruleTags.length ? { ruleTags: resolved.ruleTags } : {}),
    ...(resolved.appliesWhen ? { appliesWhen: resolved.appliesWhen } : {}),
    rule: officialRole.ability || existingJinx?.rule || "",
    audience: existingJinx?.audience || "both",
    sourceScriptIds,
    source: {
      ...(existingJinx?.source || {}),
      officialId: officialRole.id || existingJinx?.source?.officialId || "",
      officialTeam: officialRole.team || existingJinx?.source?.officialTeam || "",
      edition: officialRole.edition || existingJinx?.source?.edition || "",
      image: officialRole.image || existingJinx?.source?.image || "",
    },
  };
}

function shouldMergeJinxIntoFabled(officialRole) {
  return MERGED_FABLED_JINX_NAMES.has(officialRole.name);
}

function mergeJinxAbilityIntoFabledRole(roles, officialRole, createdRoles) {
  const entry = roles.find(
    (roleEntry) =>
      roleEntry.data?.name === officialRole.name &&
      roleEntry.data?.type === "fabled",
  );

  if (!entry?.data) {
    return null;
  }

  const roleData = entry.data;
  const jinxAbility = String(officialRole.ability || "").trim();
  // 只补这次导入刚建的角色；库里原来就有的不改，文字不同由导入结果列出来。
  if (!jinxAbility || String(roleData.ability || "").includes(jinxAbility) || !createdRoles.some(({ id }) => id === roleData.id)) {
    return entry;
  }

  roleData.ability = `${String(roleData.ability || "").trim()}${jinxAbility}`;
  const mergedOfficialRole = {
    ...officialRole,
    id: roleData.abilityData?.sourceAbility?.officialId || roleData.englishName || roleData.id,
    team: TYPE_TO_TEAM[roleData.type] || roleData.type,
    ability: roleData.ability,
  };
  roleData.abilityData = stripEmbeddedAbilityFields(makeRoleAbilityData(roleData, mergedOfficialRole));
  writeYamlFile(entry.filePath, roleData);
  return entry;
}

const DISPLAY_FIELDS = ["edition", "image", "flavor"];
const REMINDER_FIELDS = ["reminders", "remindersGlobal", "firstNightReminder", "otherNightReminder"];

// 只差标点和空格的不算不同；「*」要算，「每个夜晚*」和「每个夜晚」不是一回事。
function isSameRuleText(left, right) {
  return normalizeJinxRuleText(left) === normalizeJinxRuleText(right);
}

// 库里已有的角色是核对过的，剧本 JSON 里常常是旧文字，或者没写提醒：只补库里空着的，别的都不改。
// 提醒是跟着能力写的，能力文字一样才补；审核过的角色，空着也是核对过的结果，不补。
function keepLibraryRole(existingRole, officialRole) {
  const isEmpty = (value) => !value || (Array.isArray(value) && !value.length);
  const fillable = isSameRuleText(existingRole.ability, officialRole.ability) && !hasHandReviewedAbilityData(existingRole.abilityData)
    ? [...DISPLAY_FIELDS, ...REMINDER_FIELDS]
    : DISPLAY_FIELDS;
  const filled = fillable.filter((field) => isEmpty(existingRole[field]) && !isEmpty(officialRole[field]));

  return { ...existingRole, ...Object.fromEntries(filled.map((field) => [field, officialRole[field]])) };
}

function makeRoleData(roleId, officialRole) {
  const type = TEAM_TO_TYPE[officialRole.team] || officialRole.team || "townsfolk";
  const ability = officialRole.ability || "";

  return {
    id: roleId,
    englishName: slugify(officialRole.id || officialRole.name),
    name: officialRole.name,
    type,
    edition: officialRole.edition || "custom",
    image: officialRole.image || "",
    flavor: officialRole.flavor || "",
    setup: Boolean(officialRole.setup),
    setupMeta: inferSetupMeta({ ...officialRole, ability }, type),
    reminders: officialRole.reminders || [],
    remindersGlobal: officialRole.remindersGlobal || [],
    firstNightReminder: officialRole.firstNightReminder || "",
    otherNightReminder: officialRole.otherNightReminder || "",
    ability,
  };
}

function stripEmbeddedAbilityFields(abilityData) {
  const { id, englishName, name, ...rest } = abilityData;
  return rest;
}

function makeExistingRoleAbilityData(existingAbilityData, roleData, officialRole) {
  const ability = officialRole.ability || roleData.ability || "";
  const generatedAbilityData = makeRoleAbilityData(roleData, officialRole);
  const sourceAbility = makeSourceAbilityData(roleData, officialRole);
  const sourceChanged =
    existingAbilityData.sourceAbility?.source === sourceAbility.source &&
    existingAbilityData.sourceAbility?.sourceHash &&
    existingAbilityData.sourceAbility.sourceHash !== sourceAbility.sourceHash;

  // Untouched generator output for the old text: generate again from the new text instead of keeping stale fields.
  if (
    sourceChanged &&
    !hasHandReviewedAbilityData(existingAbilityData) &&
    existingAbilityData.generatedFromOfficial === true &&
    hasOnlyGeneratedFields(existingAbilityData, ability)
  ) {
    // Saved notes use the old keys: renamed fields keep them as aliases.
    return carryFieldAliases(existingAbilityData, generatedAbilityData);
  }

  const nextData = {
    ...existingAbilityData,
    schemaVersion: Math.max(Number(existingAbilityData.schemaVersion) || 1, 2),
    generatedFromOfficial: true,
    sourceAbility,
  };

  if (sourceChanged && hasHandReviewedAbilityData(existingAbilityData)) {
    // Keep the hand-checked semantics, fields and review record; only flag the role for re-review.
    nextData.abilitySemantics = {
      ...existingAbilityData.abilitySemantics,
      reviewStatus: "source_changed",
    };
    nextData.needsReview = true;
    nextData.reviewReason = "Official ability text changed after review; re-check semantics and note fields.";
  } else if (!existingAbilityData.abilitySemantics || sourceChanged) {
    const abilityMeta = existingAbilityData.abilityMeta || generatedAbilityData.abilityMeta || {};
    const interactionSchema = existingAbilityData.interactionSchema || generatedAbilityData.interactionSchema || {};
    const target = interactionSchema.target || generatedAbilityData.interactionSchema.target;
    const result = interactionSchema.result || generatedAbilityData.interactionSchema.result;

    nextData.abilitySemantics = makeAbilitySemantics({
      ability,
      officialRole,
      roleData,
      target,
      result,
      pageType: abilityMeta.pageType || generatedAbilityData.abilityMeta.pageType,
      phaseTiming:
        Object.prototype.hasOwnProperty.call(abilityMeta, "phaseTiming")
          ? abilityMeta.phaseTiming
          : generatedAbilityData.abilityMeta.phaseTiming,
      eventTiming:
        Object.prototype.hasOwnProperty.call(abilityMeta, "eventTiming")
          ? abilityMeta.eventTiming
          : generatedAbilityData.abilityMeta.eventTiming,
      usagePattern: abilityMeta.usagePattern || generatedAbilityData.abilityMeta.usagePattern,
      needsReview: sourceChanged || Boolean(existingAbilityData.needsReview ?? generatedAbilityData.needsReview),
    });

    if (sourceChanged) {
      nextData.abilitySemantics.reviewStatus = "source_changed";
      nextData.needsReview = true;
      nextData.reviewReason =
        nextData.reviewReason || "Official ability text changed; review semantics and note fields.";
    }
  }

  return applyAbilityTermMetadata(nextData, { ...roleData, ability });
}

function orderRoleIds(officialRoles, roleIdByOfficialRole, fieldName) {
  return officialRoles
    .filter((role) => Number(role[fieldName]) > 0)
    .sort((left, right) => Number(left[fieldName]) - Number(right[fieldName]))
    .map((role) => roleIdByOfficialRole.get(role))
    .filter(Boolean);
}

function formatSimilarity(value) {
  return Number.isFinite(value) ? value.toFixed(2) : "未知";
}

function makeRoleMatchReviewReason(roleMatch) {
  if (roleMatch.reason === "same_name_different_type") {
    const types = roleMatch.candidates.map((candidate) => `${candidate.id}(${candidate.type})`).join("、");
    return `导入检测到同名但类型不同的已有角色：${types}。已创建独立角色，请人工确认阵营/类型是否正确。`;
  }

  if (roleMatch.reason === "same_name_type_similar_ability") {
    return `导入检测到同名同类型角色，但能力相似度 ${formatSimilarity(roleMatch.candidate?.similarity)} 低于自动复用阈值。已创建独立角色，请人工确认是否应合并。`;
  }

  if (roleMatch.reason === "same_name_type_different_ability") {
    return `导入检测到同名同类型角色，但能力相似度 ${formatSimilarity(roleMatch.candidate?.similarity)} 较低。已创建独立角色，请人工确认是否为新变体。`;
  }

  return "";
}

function appendReviewReason(existingReason, nextReason) {
  if (!nextReason) {
    return existingReason || "";
  }

  return existingReason ? `${existingReason} ${nextReason}` : nextReason;
}

function importOfficialJson(inputPath) {
  const { meta, roles: officialEntries } = normalizeOfficialInput(inputPath);
  const officialRoles = officialEntries.filter((role) => !isJinxTeam(role.team));
  const officialJinxes = officialEntries.filter((role) => isJinxTeam(role.team));
  const scripts = readYamlCollection(SCRIPTS_DIR);
  const roles = readYamlCollection(ROLES_DIR);
  const jinxes = readYamlCollection(JINXES_DIR);
  const scriptId = makeScriptId(scripts, meta.name);
  const existingScript = findEntryById(scripts, scriptId);
  const roleIdByOfficialRole = new Map();
  const changed = [];
  const createdRoles = [];
  const reusedRoles = [];
  const createdJinxes = [];
  const reusedJinxes = [];
  const unresolvedJinxes = [];
  const jinxTextDifferences = [];
  const mergedFabledJinxRoleIds = [];
  const createdRoleAbilities = [];
  const reviewRoles = [];
  const roleMatchReviews = [];
  const roleTextDifferences = [];

  officialRoles.forEach((officialRole) => {
    const roleMatch = findRoleEntry(roles, officialRole);
    const existingRole = roleMatch.entry;
    const roleId = existingRole?.data?.id || nextNumericId(roles, "r");
    const roleData = existingRole ? keepLibraryRole(existingRole.data, officialRole) : makeRoleData(roleId, officialRole);
    const filePath = existingRole?.filePath || path.join(ROLES_DIR, `${roleId}-${safeFileName(officialRole.name)}.yaml`);
    const importReviewReason = existingRole ? "" : makeRoleMatchReviewReason(roleMatch);

    if (!existingRole) {
      roles.push({ fileName: path.basename(filePath), filePath, data: roleData });
      createdRoles.push({ id: roleId, name: officialRole.name });
      if (importReviewReason) {
        roleMatchReviews.push({
          id: roleId,
          name: officialRole.name,
          type: roleData.type,
          reason: roleMatch.reason,
          candidate: roleMatch.candidate,
          candidates: roleMatch.candidates,
        });
      }
    } else {
      reusedRoles.push({ id: roleId, name: officialRole.name });
      if (officialRole.ability && !isSameRuleText(roleData.ability, officialRole.ability)) {
        roleTextDifferences.push(makeTextDifference(roleData, officialRole, meta.name));
      }
    }

    roleIdByOfficialRole.set(officialRole, roleId);

    const remindersFilled = existingRole && REMINDER_FIELDS.some((field) => roleData[field] !== existingRole.data[field]);
    if (roleData.abilityData && !remindersFilled) {
      if (!isDeepStrictEqual(roleData, existingRole.data)) {
        writeYamlFile(filePath, roleData);
        changed.push(relativeToRoot(filePath));
      }
      if (roleData.abilityData.needsReview) {
        reviewRoles.push({ id: roleId, name: officialRole.name });
      }
      return;
    }

    const existingAbility = roleData.abilityData
      ? { id: roleData.id, englishName: roleData.englishName, name: roleData.name, ...roleData.abilityData }
      : null;
    const abilityData = existingAbility
      ? makeExistingRoleAbilityData(existingAbility, roleData, {
          ...officialRole,
          id: existingAbility.sourceAbility?.officialId || officialRole.id,
          ability: roleData.ability,
          setup: roleData.setup,
        })
      : makeRoleAbilityData(roleData, { ...officialRole, ability: roleData.ability });

    if (!abilityData.deduction && !hasHandReviewedAbilityData(abilityData)) {
      const deduction = inferDeductionData(abilityData, roleData);
      if (deduction) {
        abilityData.deduction = deduction;
      }
    }

    if (importReviewReason) {
      abilityData.needsReview = true;
      abilityData.reviewReason = appendReviewReason(abilityData.reviewReason, importReviewReason);
      if (abilityData.abilitySemantics) {
        abilityData.abilitySemantics.reviewStatus =
          abilityData.abilitySemantics.reviewStatus === "auto"
            ? "import_review"
            : abilityData.abilitySemantics.reviewStatus || "import_review";
      }
    }

    roleData.abilityData = stripEmbeddedAbilityFields(abilityData);
    writeYamlFile(filePath, roleData);
    changed.push(relativeToRoot(filePath));

    if (!existingAbility) {
      createdRoleAbilities.push({ id: roleId, name: officialRole.name });
    }

    if (abilityData.needsReview) {
      reviewRoles.push({ id: roleId, name: officialRole.name });
    }
  });

  const roleLookup = makeRoleLookup(roles);

  if (officialJinxes.length) {
    fs.mkdirSync(JINXES_DIR, { recursive: true });
  }

  officialJinxes.forEach((officialRole) => {
    if (shouldMergeJinxIntoFabled(officialRole)) {
      const mergedEntry = mergeJinxAbilityIntoFabledRole(roles, officialRole, createdRoles);
      if (mergedEntry?.filePath) {
        mergedFabledJinxRoleIds.push(mergedEntry.data.id);
        if (!normalizeJinxRuleText(mergedEntry.data.ability).includes(normalizeJinxRuleText(officialRole.ability))) {
          roleTextDifferences.push(makeTextDifference(mergedEntry.data, officialRole, meta.name));
        }
        return;
      }
    }

    const draft = makeOfficialJinxDraft(officialRole, roleLookup);
    const existingJinx = findJinxEntry(jinxes, officialRole, draft);
    const jinxId = existingJinx?.data?.id || makeJinxId(jinxes, officialRole.name);
    // 写了 appliesWhen 的是剧本自己的房规，跟着剧本的文件走。
    const keepsLibraryText = Boolean(existingJinx?.data) && !existingJinx.data.appliesWhen;
    const jinxData = keepsLibraryText
      ? keepLibraryJinx(existingJinx.data, officialRole, draft, scriptId)
      : makeJinxData(
          existingJinx?.data ? { ...existingJinx.data, id: jinxId } : { id: jinxId },
          officialRole,
          roleLookup,
          scriptId,
        );
    const filePath = existingJinx?.filePath || path.join(JINXES_DIR, `${jinxId}-${safeFileName(officialRole.name)}.yaml`);

    if (!existingJinx) {
      jinxes.push({ fileName: path.basename(filePath), filePath, data: jinxData });
      createdJinxes.push({ id: jinxId, name: officialRole.name });
    } else {
      reusedJinxes.push({ id: jinxId, name: officialRole.name });
    }

    if (keepsLibraryText && draft.rule && !isSameRuleText(draft.rule, jinxData.rule)) {
      jinxTextDifferences.push(makeTextDifference(jinxData, officialRole, meta.name));
    }

    if (jinxData.unresolvedRoleNames?.length) {
      unresolvedJinxes.push({
        id: jinxId,
        name: officialRole.name,
        unresolvedRoleNames: jinxData.unresolvedRoleNames,
      });
    }

    writeYamlFile(filePath, jinxData);
    changed.push(relativeToRoot(filePath));
  });

  const roleIds = officialRoles
    .filter((role) => isCoreScriptRole(TEAM_TO_TYPE[role.team]))
    .map((role) => roleIdByOfficialRole.get(role))
    .filter(Boolean);
  const travellerIds = officialRoles
    .filter((role) => TEAM_TO_TYPE[role.team] === "traveller")
    .map((role) => roleIdByOfficialRole.get(role))
    .filter(Boolean);
  const fabledIds = officialRoles
    .filter((role) => TEAM_TO_TYPE[role.team] === "fabled")
    .map((role) => roleIdByOfficialRole.get(role))
    .concat(mergedFabledJinxRoleIds)
    .filter(Boolean)
    .filter((roleId, index, roleIds) => roleIds.indexOf(roleId) === index);
  const tokenIds = officialRoles
    .filter((role) => TEAM_TO_TYPE[role.team] === "token")
    .map((role) => roleIdByOfficialRole.get(role))
    .filter(Boolean);
  // 已有剧本带着分级或标签的原样保留（人填的）；都没有的，和新剧本一样看作者一栏。
  const existingLabels = existingScript?.data || {};
  const labels = existingLabels.level || existingLabels.tags?.length
    ? { level: existingLabels.level || "", tags: existingLabels.tags || [] }
    : getImportedScriptLabels(meta.author);
  const scriptData = {
    ...(existingScript?.data || {}),
    id: scriptId,
    englishName: existingScript?.data?.englishName || slugify(meta.name),
    name: meta.name,
    status: existingScript?.data?.status || (existingScript ? "published" : "draft"),
    en: existingScript?.data?.en || meta.name,
    author: meta.author || "",
    logo: meta.logo || "",
    description: meta.description || "",
    townsfolkName: meta.townsfolkName || "镇民",
    additional: meta.additional || [],
    level: labels.level,
    mood: existingScript?.data?.mood || "",
    text: existingScript?.data?.text || stripHtml(meta.description || "").slice(0, 120),
    image: existingScript?.data?.image || meta.logo || "/assets/clock-tower-night.jpg",
    tags: labels.tags,
    sourceUrl: existingScript?.data?.sourceUrl || "",
    detail: existingScript?.data?.detail || makeScriptDetail(meta),
    roleIds,
    travellerIds,
    fabledIds,
    tokenIds,
    nightOrder: {
      first: orderRoleIds(officialRoles, roleIdByOfficialRole, "firstNight"),
      other: orderRoleIds(officialRoles, roleIdByOfficialRole, "otherNight"),
    },
  };
  const scriptPath = existingScript?.filePath || path.join(SCRIPTS_DIR, `${scriptId}-${safeFileName(meta.name)}.yaml`);

  writeYamlFile(scriptPath, scriptData);
  changed.push(relativeToRoot(scriptPath));

  return {
    scriptId,
    status: scriptData.status,
    changed,
    createdRoles,
    reusedRoles,
    createdJinxes,
    reusedJinxes,
    unresolvedJinxes,
    jinxTextDifferences,
    createdRoleAbilities,
    reviewRoles,
    roleMatchReviews,
    roleTextDifferences,
  };
}

function importOfficialJsonPath(inputPath) {
  const files = collectOfficialJsonFiles(inputPath);
  const imported = [];
  const failed = [];

  files.forEach((filePath) => {
    try {
      const result = importOfficialJson(filePath);
      imported.push({ filePath, ...result });
    } catch (error) {
      failed.push({ filePath, error: error.message });
    }
  });

  return { files, imported, failed };
}

function stripHtml(value) {
  return String(value || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "").trim();
}

// 「官方 JSON」说的是文件格式，不是出处：集石上的板子绝大多数是玩家自己写的。以前导入时一律标成「官方剧本」，
// 八百多个民间板子因此标错。现在只看作者一栏：写着具体的人或社团的，按民间剧本标；没写作者的，或者作者一栏
// 像官方的（官方机构，或游戏作者、TPI 成员署名——后者算不算官方由站长定），不替人判断，留空，
// 等核对过出处的人填。人名要写全：单独一个「Ben」可能是任何人（Ben & Jams、Ben Jammin 都是玩家）。
const OFFICIAL_AUTHOR_PATTERN = /官方|\bTP[IX]\b|Pandemonium|clocktower con|Steven Medway|Ben Burns|Evin Donohoe/i;

function getImportedScriptLabels(author) {
  const name = String(author || "").trim();

  if (!name || OFFICIAL_AUTHOR_PATTERN.test(name)) {
    return { level: "", tags: [] };
  }

  return { level: "民间自定义剧本", tags: ["民间剧本"] };
}

function makeScriptDetail(meta) {
  const overview = stripHtml(meta.additional?.[0]?.["剧本介绍"] || meta.description);

  return {
    overview,
    bestFor: [],
    playStyle: [],
    storytellerNotes: [],
    commonPitfalls: [],
  };
}

function exportOfficialJson(scriptId, outputPath) {
  const scripts = readYamlCollection(SCRIPTS_DIR).map((entry) => entry.data);
  const roles = readYamlCollection(ROLES_DIR).map((entry) => entry.data);
  const jinxes = readYamlCollection(JINXES_DIR).map((entry) => entry.data);
  const script = scripts.find((entry) => entry.id === scriptId || entry.englishName === scriptId || entry.name === scriptId);

  if (!script) {
    throw new Error(`找不到剧本：${scriptId}`);
  }

  const roleById = new Map(roles.map((role) => [role.id, role]));
  const firstNightOrder = new Map((script.nightOrder?.first || []).map((roleId, index) => [roleId, index + 1]));
  const otherNightOrder = new Map((script.nightOrder?.other || []).map((roleId, index) => [roleId, index + 1]));
  const meta = {
    description: script.description || script.detail?.overview || script.text || "",
    author: script.author || "",
    name: script.name,
    logo: script.logo || script.image || "",
    id: "_meta",
    townsfolkName: script.townsfolkName || "镇民",
    additional: script.additional || [],
  };
  const orderedScriptRoleIds = [
    ...(script.travellerIds || []),
    ...(script.roleIds || []),
    ...(script.fabledIds || []),
    ...(script.tokenIds || []),
  ];
  const scriptRoleIdSet = new Set(orderedScriptRoleIds);
  const officialRoles = orderedScriptRoleIds
    .map((roleId) => roleById.get(roleId))
    .filter(Boolean)
    .map((role) => ({
      ability: role.ability || "",
      image: role.image || "",
      edition: role.edition || "custom",
      flavor: role.flavor || "",
      id: role.id,
      firstNightReminder: role.firstNightReminder || "",
      otherNightReminder: role.otherNightReminder || "",
      name: role.name,
      otherNight: otherNightOrder.get(role.id) || 0,
      setup: role.setup ? 1 : 0,
      reminders: role.reminders || [],
      remindersGlobal: role.remindersGlobal || [],
      team: TYPE_TO_TEAM[role.type] || role.type,
      firstNight: firstNightOrder.get(role.id) || 0,
    }));
  const officialJinxes = jinxes
    .filter((jinx) => jinxAppliesToRoleSet(jinx, scriptRoleIdSet, { sourceScriptId: script.id }))
    .map((jinx) => ({
      ability: jinx.rule || "",
      image: jinx.source?.image || "",
      edition: jinx.source?.edition || "custom",
      flavor: "",
      id: jinx.source?.officialId || jinx.id,
      firstNightReminder: "",
      otherNightReminder: "",
      name: jinx.name,
      otherNight: 0,
      setup: 0,
      reminders: [],
      remindersGlobal: [],
      team: jinx.source?.officialTeam || "jinxes",
      firstNight: 0,
    }));
  const output = [meta, ...officialRoles, ...officialJinxes];

  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(output, null, "\t")}\n`, "utf8");

  return { outputPath, roles: officialRoles.length, jinxes: officialJinxes.length };
}

function isCoreScriptRole(type) {
  return ["townsfolk", "outsider", "minion", "demon"].includes(type);
}

function formatRoleList(items, limit = 8) {
  if (!items.length) {
    return "无";
  }

  const names = items.slice(0, limit).map((item) => `${item.id} ${item.name}`);
  return `${names.join("、")}${items.length > limit ? ` 等 ${items.length} 个` : ""}`;
}

function formatRoleMatchReason(reason) {
  const labels = {
    same_name_different_type: "同名不同类型",
    same_name_type_similar_ability: "同名同类型能力相近",
    same_name_type_different_ability: "同名同类型能力不同",
  };

  return labels[reason] || reason || "待检查";
}

function formatRoleMatchReviewList(items, limit = 6) {
  if (!items.length) {
    return "无";
  }

  const names = items.slice(0, limit).map((item) => {
    const candidate = item.candidate
      ? `；候选 ${item.candidate.id} ${formatSimilarity(item.candidate.similarity)}`
      : "";
    return `${item.id} ${item.name}（${formatRoleMatchReason(item.reason)}${candidate}）`;
  });
  return `${names.join("、")}${items.length > limit ? ` 等 ${items.length} 个` : ""}`;
}

// 角色的能力或相克的规则，库里的和 JSON 里的不同。
function makeTextDifference(data, officialRole, scriptName) {
  return {
    id: data.id,
    name: data.name,
    importedName: officialRole.name,
    libraryText: data.rule || data.ability,
    importedText: String(officialRole.ability).trim(),
    scriptName,
  };
}

// 一次导入很多剧本时，同一条旧文字会出现很多遍：合成一条，后面写上有哪些剧本。
function groupTextDifferences(items) {
  const groups = new Map();

  items.forEach(({ scriptName, ...item }) => {
    const key = `${item.id}|${item.importedName}|${normalizeJinxRuleText(item.importedText)}`;
    const group = groups.get(key) || { ...item, scriptNames: [] };
    if (!group.scriptNames.includes(scriptName)) {
      group.scriptNames.push(scriptName);
    }
    groups.set(key, group);
  });

  return [...groups.values()].sort((left, right) => left.id.localeCompare(right.id, "en", { numeric: true }));
}

function printTextDifferences(label, items) {
  const differences = groupTextDifferences(items);
  if (!differences.length) {
    return;
  }

  console.log(`${label}和本站不同，保留了本站的，要不要改请对照后手动处理：${differences.length}`);
  differences.forEach((item) => {
    // 「疯子（改）」会当成「疯子」认：写出原名，才看得出 JSON 说的可能是另一个角色。
    const importedName = item.importedName === item.name ? "" : `（JSON 里叫「${item.importedName}」）`;
    console.log(`- ${item.id} ${item.name}${importedName}`);
    console.log(`  本站：${item.libraryText}`);
    console.log(`  JSON：${item.importedText}`);
    console.log(`  剧本：${item.scriptNames.join("、")}`);
  });
}

function printUsage() {
  console.log(`用法:
  node scripts/manage-official-json.js import <official.json|folder>
  node scripts/manage-official-json.js export <scriptId|scriptName> <output.json>

示例:
  node scripts/manage-official-json.js import "C:\\path\\#暗流涌动.json"
  node scripts/manage-official-json.js import "C:\\path\\官方剧本文件夹"
  node scripts/manage-official-json.js export s001 ".\\dist\\暗流涌动.json"`);
}

function main() {
  const [, , command, firstArg, secondArg] = process.argv;

  if (command === "--help" || command === "-h") {
    printUsage();
    return;
  }

  if (command === "import" && firstArg) {
    const result = importOfficialJsonPath(path.resolve(firstArg));

    console.log(`扫描 JSON 文件：${result.files.length}`);
    console.log(`导入成功：${result.imported.length}`);
    result.imported.forEach((item) => {
      console.log(`- ${item.scriptId} [${item.status}]: ${relativeToRoot(item.filePath)}`);
      console.log(`  新角色：${item.createdRoles.length}；复用角色：${item.reusedRoles.length}；新建笔记结构：${item.createdRoleAbilities.length}；待复查：${item.reviewRoles.length}；同名检查：${item.roleMatchReviews.length}`);
      if (item.reviewRoles.length) {
        console.log(`  待复查角色：${formatRoleList(item.reviewRoles)}`);
      }
      if (item.roleMatchReviews.length) {
        console.log(`  同名角色检查：${formatRoleMatchReviewList(item.roleMatchReviews)}`);
      }
      if (item.createdJinxes.length || item.reusedJinxes.length) {
        console.log(`  新相克：${item.createdJinxes.length}；已有相克：${item.reusedJinxes.length}；文字不同：${item.jinxTextDifferences.length}`);
      }
      if (item.createdJinxes.length) {
        // 逐条写全：旧 JSON 里官方已经删掉的规则，也会当成新的建回来，要人看一眼。
        console.log(`  新建的相克：${formatRoleList(item.createdJinxes, Infinity)}`);
      }
      if (item.unresolvedJinxes.length) {
        const names = item.unresolvedJinxes.map((jinx) => `${jinx.id} ${jinx.name}（${jinx.unresolvedRoleNames.join("、")}）`);
        console.log(`  认不出角色名的相克：${names.join("、")}`);
      }
    });

    printTextDifferences("角色能力", result.imported.flatMap((item) => item.roleTextDifferences));
    printTextDifferences("相克文字", result.imported.flatMap((item) => item.jinxTextDifferences));

    if (result.failed.length) {
      console.log(`导入失败：${result.failed.length}`);
      result.failed.forEach((item) => {
        console.log(`- ${relativeToRoot(item.filePath)}: ${item.error}`);
      });
      process.exitCode = 1;
    }
    return;
  }

  if (command === "export" && firstArg && secondArg) {
    const result = exportOfficialJson(firstArg, path.resolve(secondArg));
    console.log(`导出完成：${result.outputPath}`);
    console.log(`角色数：${result.roles}`);
    console.log(`相克规则数：${result.jinxes}`);
    return;
  }

  printUsage();
  process.exitCode = 1;
}

if (require.main === module) {
  main();
}

module.exports = {
  findRoleEntry,
  getImportedScriptLabels,
  importOfficialJson,
  importOfficialJsonPath,
  exportOfficialJson,
  makeExistingRoleAbilityData,
};
