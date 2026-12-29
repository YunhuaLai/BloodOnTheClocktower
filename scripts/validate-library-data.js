const { augmentEncyclopedia } = require("../backend/data/catalog");
const { TEMPLATE_IDS, loadLibraryWithTemplates } = require("../backend/data/library");
// Set in the entry point below: the deduction core is ESM (frontend/scripts/deduction).
let validateWorldEffect, validateWorldEffects;
const { isHouseRule, makeJinxConflictKey } = require("./lib/jinx-utils");
const { hasReviewedSourceDrift, isReviewedAbilityData } = require("./lib/ability-review");
const { findDemonsWithoutStep } = require("./lib/night-order");

const KNOWN_SCRIPT_STATUSES = new Set(["draft", "review", "published", "archived"]);

const KNOWN_ROLE_TYPES = new Set([
  "townsfolk",
  "outsider",
  "minion",
  "demon",
  "fabled",
  "traveller",
  "traveller2",
  "token",
]);

const KNOWN_DEDUCTION_STATUSES = new Set([
  "supported",
  "candidate",
  "world_effect",
  "manual",
  "record_only",
  "none",
]);

const KNOWN_ABILITY_PATTERNS = new Set([
  "no_input",
  "rule_modifier",
  "nomination_trigger",
  "execution_trigger",
  "death_trigger",
  "vote_trigger",
  "role_in_group_hint",
  "target_role_info",
  "target_demon_check",
  "target_boolean_check",
  "target_number_info",
  "choose_role_status_effect",
  "choose_player_death",
  "choose_player_protection",
  "choose_player_status_effect",
  "choose_player_effect",
  "number_info",
  "boolean_info",
  "team_info",
  "role_info",
  "player_info",
  "status_effect",
  "record_result_only",
  "manual_record",
]);

const KNOWN_DEDUCTION_TEMPLATE_TYPES = new Set([
  "adjacent_evil_pair_count",
  "evil_count_group",
  "clockwise_evil_count",
  "good_player",
  "role_in_group",
  "role_at_seat",
  "role_at_day_execution",
  "not_role_type_group",
  "demon_in_group",
  "not_demon_group",
  "team_relation",
  "either_role",
  "evil_dead_count",
  "demon_minion_distance",
  "role_guess",
  "role_guess_count",
  "nearest_evil_direction",
  "demon_voted_today",
  "minion_nominated_today",
]);

const KNOWN_DEDUCTION_EFFECT_TYPES = new Set([
  "poison_drunk",
  "death_protection",
  "alignment_role_change",
  "setup_rule_modifier",
  "action_history",
  "natural_language",
  "awake_malfunction",
]);

const KNOWN_SEMANTIC_REVIEW_STATUSES = new Set([
  "auto",
  "needs_review",
  "reviewed",
  "source_changed",
]);

const KNOWN_SEMANTIC_OPERATION_KINDS = new Set([
  "setup_modifier",
  "choose_player",
  "choose_role",
  "learn_role_in_group",
  "learn_role_at_target",
  "learn_role",
  "learn_character_type",
  "learn_boolean",
  "learn_number",
  "learn_team",
  "learn_player",
  "apply_status_effect",
  "protect_player",
  "death_or_execution_effect",
  "event_trigger",
  "passive_rule",
  "manual_record",
]);

const KNOWN_FIELD_TYPES = new Set([
  "seat",
  "player",
  "role",
  "team",
  "character_type",
  "boolean",
  "number",
  "status",
  "choice",
  "text",
]);

const KNOWN_REPEAT_MODES = new Set(["none", "once", "sequence", "variable"]);
const KNOWN_REVIEWER_KINDS = new Set(["ai", "human"]);
const KNOWN_ROLE_FIELD_TYPES = new Set(["townsfolk", "outsider", "minion", "demon", "traveller", "good", "evil"]);
// Game-dependent number bounds resolved by the notes page (resolveNumberBound in notes-role-info-fields.js).
const NUMBER_BOUND_TOKENS = new Set(["$players", "$alive", "$dead", "$evil"]);
const SEAT_FILTERS = new Set(["alive", "dead", "notSelf"]);
const EVIL_INFO_RULES = new Set(["strangers", "none", "decoy", "minions_get_bluffs"]);

const ARCHIVED_ORPHAN_ROLE_TYPES = new Set([
  "fabled",
  "traveller2",
]);

const errors = [];
const warnings = [];

function label(item, fallback = "unknown") {
  return `${item?.id || fallback}${item?.name ? ` (${item.name})` : ""}`;
}

function addError(message) {
  errors.push(message);
}

function addWarning(message) {
  warnings.push(message);
}

function findDuplicates(items, field, collectionName) {
  const seen = new Map();

  items.forEach((item, index) => {
    const value = item?.[field];
    if (!value) {
      addError(`${collectionName}[${index}] is missing ${field}`);
      return;
    }

    if (seen.has(value)) {
      addError(
        `${collectionName} has duplicate ${field} "${value}" at indexes ${seen.get(value)} and ${index}`,
      );
      return;
    }

    seen.set(value, index);
  });
}

function warnDuplicateValues(items, field, collectionName) {
  const seen = new Map();
  const duplicates = [];

  items.forEach((item, index) => {
    const value = item?.[field];
    if (!value) {
      return;
    }

    if (seen.has(value)) {
      duplicates.push(`${value} (${seen.get(value)}, ${index})`);
      return;
    }

    seen.set(value, index);
  });

  if (duplicates.length) {
    addWarning(
      `${collectionName} has duplicate ${field} values: ${duplicates.slice(0, 12).join(", ")}${
        duplicates.length > 12 ? ", ..." : ""
      }`,
    );
  }
}

function requireString(item, field, collectionName) {
  if (!String(item?.[field] || "").trim()) {
    addError(`${collectionName} ${label(item)} is missing ${field}`);
  }
}

function recommendString(item, field, collectionName) {
  if (!String(item?.[field] || "").trim()) {
    addWarning(`${collectionName} ${label(item)} is missing ${field}`);
  }
}

function validateScripts(scripts, roleIds, roleById) {
  scripts.forEach((script) => {
    requireString(script, "id", "script");
    requireString(script, "name", "script");

    if (script?.status && !KNOWN_SCRIPT_STATUSES.has(script.status)) {
      addWarning(`script ${label(script)} has unknown status "${script.status}"`);
    }

    if (!Array.isArray(script.roleIds)) {
      addError(`script ${label(script)} must have a roleIds array`);
      return;
    }

    ["roleIds", "travellerIds", "travelerIds", "fabledIds", "tokenIds"].forEach((field) => {
      if (script[field] === undefined) {
        return;
      }

      if (!Array.isArray(script[field])) {
        addError(`script ${label(script)} ${field} must be an array`);
        return;
      }

      script[field].forEach((roleId) => {
        if (!roleIds.has(roleId)) {
          addError(`script ${label(script)} ${field} references missing role "${roleId}"`);
        }
      });
    });

    ["first", "other"].forEach((nightKey) => {
      const order = script.nightOrder?.[nightKey];
      if (!order) {
        return;
      }

      if (!Array.isArray(order)) {
        addError(`script ${label(script)} nightOrder.${nightKey} must be an array`);
        return;
      }

      order.forEach((roleId) => {
        if (!roleIds.has(roleId)) {
          addError(`script ${label(script)} nightOrder.${nightKey} references missing role "${roleId}"`);
        }
      });
    });

    // A script without a status is shown as published (frontend/scripts/catalog-indexes.js: isPublishedScript).
    if ((script.status || "published") === "published") {
      findDemonsWithoutStep(script, roleById).forEach(({ role, night }) => {
        addError(`script ${label(script)} nightOrder.${night} lacks ${label(role)}, who acts every night`);
      });
    }
  });
}

function validateRoles(roles) {
  roles.forEach((role) => {
    requireString(role, "id", "role");
    if (role.id === "r878" && role.quarantined === true) return;
    if (role.quarantined) addError(`Unexpected quarantine: ${role.id}`);
    requireString(role, "name", "role");

    if (!KNOWN_ROLE_TYPES.has(role?.type)) {
      addWarning(`role ${label(role)} has unknown type "${role?.type || ""}"`);
    }

    requireString(role, "ability", "role");
    validateFormerNames(role);
    validateEvilInfo(role);
  });
}

// Names the role had before, which saved games still hold (frontend/scripts/deduction/role-names.js).
function validateFormerNames(role) {
  const misspelt = Object.keys(role || {}).find((key) => /^former/i.test(key) && key !== "formerNames");
  if (misspelt) {
    addError(`role ${label(role)} has ${misspelt}, which nothing reads: the field is formerNames`);
  }

  const names = role?.formerNames;
  if (names === undefined) {
    return;
  }

  if (!Array.isArray(names) || !names.length || names.some((name) => typeof name !== "string" || !name.trim() || name !== name.trim())) {
    addError(`role ${label(role)} formerNames must be a list of names without spaces around them`);
    return;
  }

  if (names.includes(role.name) || new Set(names).size !== names.length) {
    addError(`role ${label(role)} formerNames repeats a name, or lists the name the role has now`);
  }
}

// How the role changes what the evil players learn on the first night (notes-storyteller-evil-info.js).
function validateEvilInfo(role) {
  const info = role.notesRules?.evilInfo;
  if (info === undefined) return;
  const { rule, note, gainsAbility, ...rest } = info || {};
  if (Object.keys(rest).length || (rule === undefined && note === undefined && gainsAbility === undefined)) {
    addError(`role ${label(role)} notesRules.evilInfo needs a rule, a note or gainsAbility, and nothing else`);
  }
  if (rule !== undefined && !EVIL_INFO_RULES.has(rule)) {
    addError(`role ${label(role)} notesRules.evilInfo.rule must be one of ${[...EVIL_INFO_RULES].join(", ")}`);
  }
  if (note !== undefined && !String(note || "").trim()) {
    addError(`role ${label(role)} notesRules.evilInfo.note is empty`);
  }
  if (gainsAbility !== undefined && gainsAbility !== true) {
    addError(`role ${label(role)} notesRules.evilInfo.gainsAbility must be true or left out`);
  }
}

const TERM_TEXT_LISTS = ["howItWorks", "commonMistakes", "examples"];

function validateTerms(terms) {
  const termIds = new Set(terms.map((term) => term?.id).filter(Boolean));
  const termByName = new Map();

  terms.forEach((term) => {
    ["id", "name", "englishName", "category", "summary"].forEach((field) => requireString(term, field, "term"));

    if (!Array.isArray(term?.aliases)) {
      addWarning(`term ${label(term)} should have an aliases array`);
    }

    // An ability text links each of these words to one term.
    [term?.name, ...(term?.aliases || [])].forEach((name) => {
      if (termByName.has(name)) {
        addError(`term ${label(term)} has the name or alias "${name}" of term ${label(termByName.get(name))}`);
      }
      termByName.set(name, term);
    });

    TERM_TEXT_LISTS.forEach((field) => {
      const texts = term?.detail?.[field] ?? [];
      if (!Array.isArray(texts) || texts.some((text) => typeof text !== "string" || !text.trim())) {
        addError(`term ${label(term)} detail.${field} must be a list of texts`);
      }
    });
    Object.keys(term?.detail || {}).filter((field) => !TERM_TEXT_LISTS.includes(field)).forEach((field) => {
      addError(`term ${label(term)} detail has an unknown field "${field}"`);
    });

    (term.relatedTermIds || []).forEach((termId) => {
      if (!termIds.has(termId)) {
        addError(`term ${label(term)} relatedTermIds references missing term "${termId}"`);
      }
    });
  });
}

// The rules page (renderRules in frontend/scripts/catalog-indexes.js). Pages of an older version only read title and text.
const RULE_FIELDS = new Set(["section", "title", "text", "termId", "table"]);
const RULE_TABLES = new Set(["player-counts"]);

function validateRules(rules, termIds) {
  // What is not a list is loaded as an empty one (backend/data/library.js), and the page would have only its title.
  if (!rules.length) {
    addError("rules.yaml must be a list of rules, with at least one");
  }

  rules.forEach((rule, index) => {
    const name = `rules.yaml item ${index + 1} (${rule?.title || "no title"})`;
    ["section", "title", "text"].forEach((field) => {
      if (typeof rule?.[field] !== "string" || !rule[field].trim()) {
        addError(`${name} is missing ${field}`);
      }
    });
    Object.keys(rule || {}).filter((field) => !RULE_FIELDS.has(field)).forEach((field) => addError(`${name} has an unknown field "${field}"`));
    if (rule?.termId !== undefined && !termIds.has(rule.termId)) {
      addError(`${name} references missing term "${rule.termId}"`);
    }
    if (rule?.table !== undefined && !RULE_TABLES.has(rule.table)) {
      addError(`${name} has unknown table "${rule.table}"`);
    }
    // The whole row is the link, and a link with a table in it is read out cell by cell.
    if (rule?.table !== undefined && rule?.termId !== undefined) {
      addError(`${name} has both a table and a termId`);
    }
  });
}

function validateJinxes(jinxes, roleIds, scriptIds) {
  const unresolved = [];
  const conflictKeyOwners = new Map();
  const duplicateConflictKeys = [];

  jinxes.forEach((jinx) => {
    requireString(jinx, "id", "jinx");
    requireString(jinx, "name", "jinx");

    if (jinx?.kind && jinx.kind !== "jinx") {
      addWarning(`jinx ${label(jinx)} has unknown kind "${jinx.kind}"`);
    }

    if (!String(jinx?.rule || "").trim()) {
      addWarning(`jinx ${label(jinx)} is missing rule`);
    }

    if (!Array.isArray(jinx?.roleIds)) {
      addError(`jinx ${label(jinx)} must have a roleIds array`);
    } else {
      jinx.roleIds.forEach((roleId) => {
        if (!roleIds.has(roleId)) {
          addError(`jinx ${label(jinx)} references missing role "${roleId}"`);
        }
      });
    }

    (jinx?.sourceScriptIds || []).forEach((scriptId) => {
      if (!scriptIds.has(scriptId)) {
        addWarning(`jinx ${label(jinx)} sourceScriptIds references missing script "${scriptId}"`);
      }
    });

    if (jinx?.appliesWhen && !["script", "source"].includes(jinx.appliesWhen)) {
      addError(`jinx ${label(jinx)} has unknown appliesWhen "${jinx.appliesWhen}"`);
    }
    if (jinx?.appliesWhen === "source" && !(jinx.sourceScriptIds || []).length) {
      addError(`jinx ${label(jinx)} appliesWhen "source" needs sourceScriptIds, or no script shows it`);
    }

    if ((jinx?.unresolvedRoleNames || []).length) {
      unresolved.push(label(jinx));
    }

    // 房规各个板子各算各的，文字一样也不算重复；同一个板子里的才算。
    const ownScripts = isHouseRule(jinx) ? `|${(jinx.sourceScriptIds || []).join("&")}` : "";
    const conflictKey = makeJinxConflictKey(jinx) && `${makeJinxConflictKey(jinx)}${ownScripts}`;
    if (conflictKey) {
      if (conflictKeyOwners.has(conflictKey)) {
        duplicateConflictKeys.push(`${label(conflictKeyOwners.get(conflictKey))} / ${label(jinx)}`);
      } else {
        conflictKeyOwners.set(conflictKey, jinx);
      }
    }
  });

  if (unresolved.length) {
    addWarning(
      `${unresolved.length} jinxes have unresolved role names: ${unresolved
        .slice(0, 12)
        .join(", ")}${unresolved.length > 12 ? ", ..." : ""}`,
    );
  }

  if (duplicateConflictKeys.length) {
    addWarning(
      `${duplicateConflictKeys.length} duplicate jinx conflict rules by roleIds+rule: ${duplicateConflictKeys
        .slice(0, 12)
        .join(", ")}${duplicateConflictKeys.length > 12 ? ", ..." : ""}`,
    );
  }
}

function validateRoleAbilities(roles, roleAbilities, termIds) {
  const roleIds = new Set(roles.map((role) => role.id));
  const roleById = new Map(roles.map((role) => [role.id, role]));
  const abilityIds = new Set(roleAbilities.map((ability) => ability?.id));
  const legacyGenerated = [];
  const reviewedDrift = [];

  roleAbilities.forEach((ability) => {
    requireString(ability, "id", "role.abilityData");
    const role = roleById.get(ability?.id);

    if (!roleIds.has(ability?.id)) {
      addError(`role.abilityData ${label(ability)} does not match any role by id`);
    }

    if (!ability?.abilityMeta || typeof ability.abilityMeta !== "object") {
      addError(`role.abilityData ${label(ability)} is missing abilityMeta`);
    }

    if (!ability?.interactionSchema || typeof ability.interactionSchema !== "object") {
      addError(`role.abilityData ${label(ability)} is missing interactionSchema`);
    }

    if (ability?.abilityPattern && !KNOWN_ABILITY_PATTERNS.has(ability.abilityPattern)) {
      addError(`role.abilityData ${label(ability)} has unknown abilityPattern "${ability.abilityPattern}"`);
    }

    if (ability?.termIds) {
      if (!Array.isArray(ability.termIds)) {
        addError(`role.abilityData ${label(ability)} termIds must be an array`);
      } else {
        ability.termIds.forEach((termId) => {
          if (!termIds.has(termId)) {
            addError(`role.abilityData ${label(ability)} termIds references missing term "${termId}"`);
          }
        });
      }
    }

    if (ability?.generatedFromOfficial && Number(ability?.schemaVersion || 1) < 2) {
      legacyGenerated.push(label(ability));
    }

    validateSourceAbility(ability, role);
    validateAbilitySemantics(ability);
    validateDeductionProfile(ability);
    if (isReviewedAbilityData(ability)) {
      validateReviewedAbility(ability, role, reviewedDrift);
    }
  });

  if (legacyGenerated.length) {
    addWarning(
      `${legacyGenerated.length} generated role abilityData entries still use v1 semantics: ${legacyGenerated
        .slice(0, 12)
        .join(", ")}${legacyGenerated.length > 12 ? ", ..." : ""}`,
    );
  }

  if (reviewedDrift.length) {
    addWarning(
      `${reviewedDrift.length} reviewed role abilityData entries changed source text after review: ${reviewedDrift
        .slice(0, 12)
        .join(", ")}${reviewedDrift.length > 12 ? ", ..." : ""}`,
    );
  }

  roles.forEach((role) => {
    if (!abilityIds.has(role.id)) {
      addError(`role ${label(role)} is missing abilityData`);
    }
  });
}

// Reviewed entries are hand-checked: hold them to the schema strictly.
function validateReviewedAbility(ability, role, reviewedDrift) {
  const review = ability.abilitySemantics?.review;

  if (!review || typeof review !== "object") {
    addWarning(`role.abilityData ${label(ability)} is reviewed but has no abilitySemantics.review record`);
  } else {
    if (!String(review.reviewer || "").trim()) {
      addError(`role.abilityData ${label(ability)} abilitySemantics.review is missing reviewer`);
    }
    if (!KNOWN_REVIEWER_KINDS.has(review.reviewerKind)) {
      addError(`role.abilityData ${label(ability)} has unknown abilitySemantics.review.reviewerKind "${review.reviewerKind || ""}"`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(review.reviewedAt || ""))) {
      addError(`role.abilityData ${label(ability)} abilitySemantics.review.reviewedAt must be YYYY-MM-DD`);
    }
  }

  if (ability.needsReview) {
    addWarning(
      `role.abilityData ${label(ability)} is reviewed but still has needsReview: true (stale after review: npm run review-flags:sync)`,
    );
  }

  if (hasReviewedSourceDrift(ability, role)) {
    reviewedDrift.push(label(ability));
  }

  ["target", "result"].forEach((section) => {
    const node = ability.interactionSchema?.[section];
    if (!node) {
      return;
    }

    if (!KNOWN_REPEAT_MODES.has(node.repeatMode)) {
      addError(`role.abilityData ${label(ability)} ${section}.repeatMode "${node.repeatMode || ""}" is unknown`);
    }

    const fields = Array.isArray(node.fields) ? node.fields : [];
    if ((node.repeatMode === "none") !== (fields.length === 0)) {
      addError(`role.abilityData ${label(ability)} ${section} repeatMode "${node.repeatMode}" does not match its ${fields.length} field(s)`);
    }

    const keys = new Set();
    fields.forEach((field) => {
      const where = `role.abilityData ${label(ability)} ${section}.${field?.key || "?"}`;
      if (!String(field?.key || "").trim() || keys.has(field.key)) {
        addError(`${where} needs a unique key`);
      }
      keys.add(field?.key);
      if (!KNOWN_FIELD_TYPES.has(field?.type)) {
        addError(`${where} has unknown type "${field?.type || ""}"`);
      }
      if (!String(field?.label || "").trim()) {
        addError(`${where} is missing label`);
      }
      const isToken = (value) => typeof value === "string" && value.startsWith("$");
      ["min", "max"].forEach((bound) => {
        if (isToken(field?.[bound]) && (field.type !== "number" || !NUMBER_BOUND_TOKENS.has(field[bound]))) {
          addError(`${where} ${bound} "${field[bound]}" must be one of ${[...NUMBER_BOUND_TOKENS].join(", ")} on a number field`);
        }
      });
      if (field?.type === "number" && field.min !== null && field.max !== null && !isToken(field.min) && !isToken(field.max) && Number(field.min) > Number(field.max)) {
        addError(`${where} has min > max`);
      }
      if (field?.seatFilter !== undefined && field.seatFilter !== null) {
        const filters = Array.isArray(field.seatFilter) ? field.seatFilter : [];
        if (!["seat", "player"].includes(field.type) || !filters.length || filters.some((value) => !SEAT_FILTERS.has(value)) || (filters.includes("alive") && filters.includes("dead"))) {
          addError(`${where} seatFilter must be a list of alive / dead / notSelf (not both alive and dead) on a seat field`);
        }
      }
      if (field?.type === "choice" && !(Array.isArray(field.options) && field.options.length)) {
        addError(`${where} choice field needs options`);
      }
      if (field?.exclusive !== undefined && field.exclusive !== null && (typeof field.exclusive !== "boolean" || (field.exclusive && field.type !== "boolean"))) {
        addError(`${where} exclusive must be true/false and only true on a boolean field`);
      }
      if (field?.tone !== undefined && field.tone !== null && (field.type !== "boolean" || !["evil", "good", "neutral"].includes(field.tone))) {
        addError(`${where} tone must be evil, good or neutral on a boolean field`);
      }
      if (field?.told !== undefined && (typeof field.told !== "boolean" || section !== "result")) {
        addError(`${where} told must be true/false on a result field (omit it when undecided)`);
      }
      if (field?.dies !== undefined && (section !== "target" || !["seat", "player"].includes(field.type) || !["tonight", "maybe", "never"].includes(field.dies))) {
        addError(`${where} dies must be tonight, maybe or never on a target seat field (omit it when the ability text says so itself)`);
      }
      if (field?.toldAs !== undefined && (typeof field.toldAs !== "string" || !field.toldAs.trim() || field.told !== true)) {
        addError(`${where} toldAs must be a text on a result field with told: true`);
      }
      if (field?.nightScope !== undefined && field.nightScope !== null) {
        // Shown on one night only: the phase plan needs that night, or the field never appears.
        const timing = ability.abilityMeta?.phaseTiming;
        const hidden = field.nightScope === "first" ? ["each_night_star", "night", "day", "each_day"] : ["first_night", "setup", "first_day"];
        if (!["first", "later"].includes(field.nightScope)) {
          addError(`${where} nightScope must be first or later`);
        } else if (hidden.includes(timing)) {
          addError(`${where} nightScope "${field.nightScope}" is never shown with phaseTiming ${timing}`);
        }
      }
      if (field?.legacyOnly !== undefined && field.legacyOnly !== null && typeof field.legacyOnly !== "boolean") {
        addError(`${where} legacyOnly must be true/false`);
      }
      if (field?.aliases !== undefined && field.aliases !== null) {
        const sectionKeys = new Set(fields.map((item) => item?.key));
        if (
          !Array.isArray(field.aliases) ||
          field.aliases.some((alias) => typeof alias !== "string" || !alias.trim() || sectionKeys.has(alias))
        ) {
          addError(`${where} aliases must be a list of old keys that no field of the section uses now`);
        }
      }
      if (field?.roleTypes !== undefined && field.roleTypes !== null) {
        if (field.type !== "role" || !Array.isArray(field.roleTypes) || field.roleTypes.some((type) => !KNOWN_ROLE_FIELD_TYPES.has(type))) {
          addError(`${where} roleTypes must be a list of character types on a role field`);
        }
      }
    });
  });

  // A template reference ({ source, keys }) must hit at least one real field, or the analyzer silently gets nothing.
  (Array.isArray(ability.deduction?.templates) ? ability.deduction.templates : []).forEach((template, index) => {
    Object.entries(template || {}).forEach(([property, reference]) => {
      if (!reference || typeof reference !== "object" || !reference.source || !Array.isArray(reference.keys)) {
        return;
      }
      const fieldKeys = (ability.interactionSchema?.[reference.source]?.fields || []).map((field) => field?.key);
      const nested = Object.values(reference).filter((value) => value && typeof value === "object" && value.source);
      if (!nested.length && !reference.keys.some((key) => fieldKeys.includes(key))) {
        addError(
          `role.abilityData ${label(ability)} deduction.templates[${index}].${property} references ${reference.source} keys [${reference.keys.join(", ")}] but no such field exists`,
        );
      }
    });
  });

  if (ability.abilityMeta?.recordable && !["target", "result"].some((section) => ability.interactionSchema?.[section]?.fields?.length)) {
    addWarning(`role.abilityData ${label(ability)} is reviewed and recordable but has no fields`);
  }
}

function validateSourceAbility(ability, role) {
  const sourceAbility = ability?.sourceAbility;

  if (!sourceAbility) {
    if (ability?.generatedFromOfficial && Number(ability?.schemaVersion || 1) >= 2) {
      addError(`role.abilityData ${label(ability)} schemaVersion>=2 is missing sourceAbility`);
    }
    return;
  }

  if (typeof sourceAbility !== "object" || Array.isArray(sourceAbility)) {
    addError(`role.abilityData ${label(ability)} sourceAbility must be an object`);
    return;
  }

  if (!String(sourceAbility.source || "").trim()) {
    addError(`role.abilityData ${label(ability)} sourceAbility is missing source`);
  }

  if (sourceAbility.source === "role-file" && sourceAbility.roleId && sourceAbility.roleId !== ability?.id) {
    addError(`role.abilityData ${label(ability)} sourceAbility.roleId must match role.abilityData id`);
  }

  if (sourceAbility.source === "role-file" && !Array.isArray(sourceAbility.sourceHashFields)) {
    addError(`role.abilityData ${label(ability)} sourceAbility.sourceHashFields must be an array`);
  }

  if (!String(sourceAbility.sourceHash || "").trim()) {
    addWarning(`role.abilityData ${label(ability)} sourceAbility is missing sourceHash`);
  }
}

function validateAbilitySemantics(ability) {
  const semantics = ability?.abilitySemantics;

  if (!semantics) {
    if (Number(ability?.schemaVersion || 1) >= 2) {
      addError(`role.abilityData ${label(ability)} schemaVersion>=2 is missing abilitySemantics`);
    }
    return;
  }

  if (typeof semantics !== "object" || Array.isArray(semantics)) {
    addError(`role.abilityData ${label(ability)} abilitySemantics must be an object`);
    return;
  }

  if (!KNOWN_SEMANTIC_REVIEW_STATUSES.has(semantics.reviewStatus)) {
    addError(
      `role.abilityData ${label(ability)} has unknown abilitySemantics.reviewStatus "${semantics.reviewStatus || ""}"`,
    );
  }

  if (!semantics.timing || typeof semantics.timing !== "object") {
    addWarning(`role.abilityData ${label(ability)} abilitySemantics is missing timing`);
  }

  if (!Array.isArray(semantics.operations) || !semantics.operations.length) {
    addError(`role.abilityData ${label(ability)} abilitySemantics.operations must be a non-empty array`);
    return;
  }

  semantics.operations.forEach((operation, index) => {
    if (!KNOWN_SEMANTIC_OPERATION_KINDS.has(operation?.kind)) {
      addError(
        `role.abilityData ${label(ability)} abilitySemantics.operations[${index}] has unknown kind "${operation?.kind || ""}"`,
      );
    }
  });
}

function validateDeductionProfile(ability) {
  const deduction = ability?.deduction;
  if (!deduction) {
    return;
  }

  if (!KNOWN_DEDUCTION_STATUSES.has(deduction.status)) {
    addError(`role.abilityData ${label(ability)} has unknown deduction.status "${deduction.status || ""}"`);
  }

  if (Array.isArray(deduction.templates)) {
    deduction.templates.forEach((template, index) => {
      if (!KNOWN_DEDUCTION_TEMPLATE_TYPES.has(template?.type)) {
        addError(
          `role.abilityData ${label(ability)} deduction.templates[${index}] has unknown type "${template?.type || ""}"`,
        );
      }
      if (template?.information !== undefined && template.information !== false) {
        addError(
          `role.abilityData ${label(ability)} deduction.templates[${index}].information may only be false (omit it for information)`,
        );
      }
      // An effect is not something the storyteller tells: the two marks must not contradict each other.
      if (template?.information === false) {
        const keys = Object.values(template).flatMap((reference) => (reference?.source === "result" ? reference.keys || [] : []));
        (ability.interactionSchema?.result?.fields || [])
          .filter((field) => field?.told === true && keys.includes(field.key))
          .forEach((field) => addError(
            `role.abilityData ${label(ability)} result.${field.key} is told: true but deduction.templates[${index}] says information: false`,
          ));
      }
    });
  }

  if (
    deduction.effectType &&
    !KNOWN_DEDUCTION_EFFECT_TYPES.has(deduction.effectType)
  ) {
    addError(
      `role.abilityData ${label(ability)} has unknown deduction.effectType "${deduction.effectType}"`,
    );
  }

  if (
    deduction.status === "supported" &&
    (!Array.isArray(deduction.templates) || !deduction.templates.length)
  ) {
    addError(`role.abilityData ${label(ability)} deduction.status=supported requires templates`);
  }

  // The analysis shows it to the players (profiles.js): who confirmed it belongs in abilitySemantics.review.scope.
  if (/维护者/.test(deduction.note || "")) {
    addError(`role.abilityData ${label(ability)} deduction.note is shown to the players and must not mention 维护者`);
  }

  if (deduction.worldEffects !== undefined) {
    if (!Array.isArray(deduction.worldEffects)) {
      addError(`role.abilityData ${label(ability)} deduction.worldEffects must be a list`);
    } else {
      deduction.worldEffects.forEach((effect, index) => {
        validateWorldEffect(effect).forEach((problem) => {
          addError(`role.abilityData ${label(ability)} deduction.worldEffects[${index}] ${problem}`);
        });
      });
      validateWorldEffects(deduction.worldEffects).forEach((problem) => {
        addError(`role.abilityData ${label(ability)} deduction.worldEffects ${problem}`);
      });
    }
  }
}

function validateRelatedRoles(data, roleIds) {
  data.roles.forEach((role) => {
    (role.detail?.relatedRoleIds || []).forEach((roleId) => {
      if (!roleIds.has(roleId)) {
        addError(`role ${label(role)} detail.relatedRoleIds references missing role "${roleId}"`);
      }
    });
  });

  data.terms.forEach((term) => {
    (term.relatedRoleIds || []).forEach((roleId) => {
      if (!roleIds.has(roleId)) {
        addError(`term ${label(term)} relatedRoleIds references missing role "${roleId}"`);
      }
    });
  });
}

function validateOrphans(data) {
  const orphanRoles = data.roles.filter((role) => !(role.scriptIds || []).length);
  const actionableOrphans = orphanRoles.filter(
    (role) => !ARCHIVED_ORPHAN_ROLE_TYPES.has(role?.type),
  );

  if (actionableOrphans.length) {
    addWarning(
      `${actionableOrphans.length} roles are not included in any script: ${actionableOrphans
        .slice(0, 12)
        .map(label)
        .join(", ")}${actionableOrphans.length > 12 ? ", ..." : ""}`,
    );
  }
}

// 模板不进资料库（backend/data/library.js 跳过 r000 / s000），上面的检查看不到它们。这里按同样的规则单独查模板自己的格式，
// 复制出来的新条目才不会带着错。同一个模板编号出现两次，多半是复制后忘了改 id：那个新条目会被当成模板跳过，不进数据。
function validateTemplates(templates, roles, termIds) {
  Object.entries(TEMPLATE_IDS).forEach(([kind, id]) => {
    const count = templates[kind].length;

    if (count === 0) {
      addError(`template ${id} is missing from ${kind}/ (library/TEMPLATES.md tells people to copy it)`);
    } else if (count > 1) {
      addError(`template id ${id} is used by ${count} files in ${kind}/; a copy of the template needs its own id`);
    }
  });

  const knownRoles = [...roles.filter((role) => !role.quarantined), ...templates.roles];
  validateScripts(
    templates.scripts,
    new Set(knownRoles.map((role) => role.id)),
    new Map(knownRoles.map((role) => [role.id, role])),
  );
  validateRoles(templates.roles);
  validateRoleAbilities(templates.roles, templates.roleAbilities, termIds);
}

function main() {
  const { data: rawData, templates } = loadLibraryWithTemplates();
  const data = augmentEncyclopedia(rawData);
  const roleIds = new Set(rawData.roles.filter(role => !role.quarantined).map(role => role.id));
  const scriptIds = new Set(rawData.scripts.map((script) => script.id));

  findDuplicates(rawData.scripts, "id", "scripts");
  findDuplicates(rawData.roles, "id", "roles");
  findDuplicates(rawData.jinxes, "id", "jinxes");
  findDuplicates(rawData.roleAbilities, "id", "role abilityData");
  findDuplicates(rawData.terms, "id", "terms");
  warnDuplicateValues(rawData.roles, "englishName", "roles");
  warnDuplicateValues(rawData.roleAbilities, "englishName", "role abilityData");

  validateScripts(rawData.scripts, roleIds, new Map(rawData.roles.map((role) => [role.id, role])));
  validateRoles(rawData.roles);
  validateJinxes(rawData.jinxes, roleIds, scriptIds);
  validateTerms(rawData.terms);
  const termIds = new Set(rawData.terms.map((term) => term.id));
  validateRules(rawData.rules, termIds);
  validateRoleAbilities(rawData.roles, rawData.roleAbilities, termIds);
  validateRelatedRoles(data, new Set(data.roles.map((role) => role.id)));
  validateOrphans(data);
  validateTemplates(templates, rawData.roles, termIds);

  warnings.forEach((warning) => console.warn(`Warning: ${warning}`));

  if (errors.length) {
    errors.forEach((error) => console.error(`Error: ${error}`));
    console.error(`Data validation failed with ${errors.length} error(s).`);
    process.exit(1);
  }

  console.log(
    `Data validation passed: ${rawData.scripts.length} scripts, ${rawData.roles.length} roles, ${rawData.jinxes.length} jinxes, ${rawData.roleAbilities.length} role abilityData entries.`,
  );
}

import("../frontend/scripts/deduction/effects.js")
  .then((effects) => {
    ({ validateWorldEffect, validateWorldEffects } = effects);
    main();
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
