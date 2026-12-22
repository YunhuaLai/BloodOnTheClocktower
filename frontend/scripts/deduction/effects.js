// World effects of the roles that may be in play (design doc 5). Roles describe them in YAML:
//
//   abilityData.deduction.worldEffects:
//     - type: malfunction_source     # another player can be poisoned: poisoned(seat, night)
//       scope: one_player_per_night
//     - type: self_malfunction       # a good player may hold this role unknowingly: drunk(seat)
//       believesRoleType: townsfolk
//     - type: setup_modifier         # changes the outsider count
//       outsiderDelta: [2]
//     - type: misregistration        # the holder may register as another alignment/type
//       registersAs: [evil, minion, demon]
//     - type: demon_succession       # a minion can become the demon
//       trigger: self_kill_at_night | demon_death
//       successor: any_minion | self
//       minAlive: 5
//     - type: global_info_rule       # a demon rule over all information
//       rule: townsfolk_info_false
//     - type: red_herring            # one good player always registers as this to the holder's ability
//       registersAs: demon
//
// Fallback: a role with the coarse effectType poison_drunk but no worldEffects allows a generic,
// dearer "may malfunction" hypothesis, so custom scripts are no worse off than before.
// scripts/validate-library-data.js checks the YAML against WORLD_EFFECT_SPEC.

const REGISTRATIONS = ["good", "evil", "townsfolk", "outsider", "minion", "demon"];

const WORLD_EFFECT_SPEC = {
  malfunction_source: {
    scope: { enum: ["one_player_per_night"] },
  },
  self_malfunction: {
    believesRoleType: { enum: ["townsfolk"] },
  },
  setup_modifier: {
    outsiderDelta: { integers: true, required: true },
  },
  misregistration: {
    registersAs: { subsetOf: REGISTRATIONS, required: true },
  },
  demon_succession: {
    trigger: { enum: ["self_kill_at_night", "demon_death"], required: true },
    successor: { enum: ["any_minion", "self"], required: true },
    minAlive: { integer: true },
  },
  global_info_rule: {
    rule: { enum: ["townsfolk_info_false"], required: true },
  },
  red_herring: {
    registersAs: { enum: ["evil", "minion", "demon"], required: true },
  },
};

const WORLD_EFFECT_TYPES = Object.keys(WORLD_EFFECT_SPEC);

/** Problems with one worldEffects entry, as strings (empty when valid). */
function validateWorldEffect(effect) {
  if (!effect || typeof effect !== "object" || Array.isArray(effect)) {
    return ["must be an object"];
  }

  const spec = WORLD_EFFECT_SPEC[effect.type];
  if (!spec) {
    return [`has unknown type "${effect.type || ""}"`];
  }

  const errors = [];
  Object.keys(effect).forEach((key) => {
    if (key !== "type" && !spec[key]) {
      errors.push(`(${effect.type}) has unknown field "${key}"`);
    }
  });

  Object.entries(spec).forEach(([key, rule]) => {
    const value = effect[key];
    if (value === undefined || value === null) {
      if (rule.required) {
        errors.push(`(${effect.type}) requires ${key}`);
      }
      return;
    }

    if (rule.enum && !rule.enum.includes(value)) {
      errors.push(`(${effect.type}) ${key} must be one of ${rule.enum.join(", ")}`);
    }

    if (rule.integer && !Number.isInteger(value)) {
      errors.push(`(${effect.type}) ${key} must be an integer`);
    }

    if (
      rule.integers &&
      (!Array.isArray(value) || !value.length || !value.every((item) => Number.isInteger(item) && item !== 0))
    ) {
      errors.push(`(${effect.type}) ${key} must be a non-empty list of non-zero integers`);
    }

    if (
      rule.subsetOf &&
      (!Array.isArray(value) || !value.length || !value.every((item) => rule.subsetOf.includes(item)))
    ) {
      errors.push(`(${effect.type}) ${key} must be a non-empty list of ${rule.subsetOf.join(", ")}`);
    }
  });

  return errors;
}

function worldEffectsOf(role) {
  const effects = role?.abilityData?.deduction?.worldEffects;
  return Array.isArray(effects)
    ? effects.filter((effect) => WORLD_EFFECT_TYPES.includes(effect?.type) && !validateWorldEffect(effect).length)
    : [];
}

function isDegradedMalfunctionRole(role) {
  return role?.abilityData?.deduction?.effectType === "poison_drunk" && !worldEffectsOf(role).length;
}

/**
 * A role that can change how many townsfolk/outsiders are in play, or who holds which character,
 * without a world effect saying how: a setup role (`setup: true` or configurationAdjustments)
 * with no setup_modifier/self_malfunction effect (Godfather, Fang Gu...), or an
 * alignment/role-changing role with no worldEffects (Pit-Hag...). With one in the pool the
 * claim counts prove nothing, so constraints.js skips the count rules.
 */
function changesCountsUnmodelled(role) {
  const effects = worldEffectsOf(role);
  const setupRole = role?.setup === true || (role?.setupMeta?.configurationAdjustments || []).length > 0;
  if (setupRole && !effects.some((effect) => effect.type === "setup_modifier" || effect.type === "self_malfunction")) {
    return true;
  }

  return role?.abilityData?.deduction?.effectType === "alignment_role_change" && !effects.length;
}

/** How a registration list maps to world views (worlds.js registrationView). */
function registrationModes(registersAs) {
  const modes = [];
  if (registersAs.includes("minion")) {
    modes.push("minion");
  }
  if (registersAs.includes("demon")) {
    modes.push("demon");
  }
  if (registersAs.includes("evil") && !modes.length) {
    modes.push("evil");
  }
  if (["good", "townsfolk", "outsider"].some((item) => registersAs.includes(item))) {
    modes.push("good");
  }
  return modes;
}

/**
 * Effects available in a role pool (the script's roles, or every role when it is unknown):
 * {
 *   malfunctionSources: [{ role }], selfMalfunction: [{ role }],
 *   setupModifiers: [{ role, outsiderDelta }], misregistration: [{ role, modes }],
 *   succession: [{ role, trigger, successor, minAlive }], globalInfoRules: [{ role, rule }],
 *   evilRoles: { minion: [role], demon: [role] },
 *   genericMalfunction: boolean, countsReliable: boolean
 * }
 * A red_herring only matters to a seat that claims its role: see redHerringOf.
 */
function collectEffects(rolePool) {
  const effects = {
    malfunctionSources: [],
    selfMalfunction: [],
    setupModifiers: [],
    misregistration: [],
    succession: [],
    globalInfoRules: [],
    evilRoles: { minion: [], demon: [] },
    genericMalfunction: false,
    countsReliable: true,
  };

  (rolePool || []).forEach((role) => {
    if (isDegradedMalfunctionRole(role)) {
      effects.genericMalfunction = true;
    }

    if (changesCountsUnmodelled(role)) {
      effects.countsReliable = false;
    }

    effects.evilRoles[role?.type]?.push(role);
    worldEffectsOf(role).forEach((effect) => {
      if (effect.type === "malfunction_source") {
        effects.malfunctionSources.push({ role });
      } else if (effect.type === "self_malfunction") {
        effects.selfMalfunction.push({ role });
      } else if (effect.type === "setup_modifier") {
        effects.setupModifiers.push({ role, outsiderDelta: effect.outsiderDelta });
      } else if (effect.type === "misregistration") {
        effects.misregistration.push({ role, modes: registrationModes(effect.registersAs) });
      } else if (effect.type === "demon_succession") {
        effects.succession.push({
          role,
          trigger: effect.trigger,
          successor: effect.successor,
          minAlive: effect.minAlive || 0,
        });
      } else if (effect.type === "global_info_rule") {
        effects.globalInfoRules.push({ role, rule: effect.rule });
      }
    });
  });

  return effects;
}

/** The misregistration effect of a role, if any: { role, modes }. */
function misregistrationOf(role) {
  const effect = worldEffectsOf(role).find((item) => item.type === "misregistration");
  return effect ? { role, modes: registrationModes(effect.registersAs) } : null;
}

/** What a role's red herring registers as to its ability (a registrationView mode), or null. */
function redHerringOf(role) {
  return worldEffectsOf(role).find((item) => item.type === "red_herring")?.registersAs || null;
}

export {
  WORLD_EFFECT_SPEC,
  WORLD_EFFECT_TYPES,
  changesCountsUnmodelled,
  collectEffects,
  isDegradedMalfunctionRole,
  misregistrationOf,
  redHerringOf,
  validateWorldEffect,
  worldEffectsOf,
};
