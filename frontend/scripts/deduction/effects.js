// World effects of the roles that may be in play (design doc 5). Roles describe them in YAML:
//
//   abilityData.deduction.worldEffects:
//     - type: malfunction_source     # makes others drunk/poisoned (malfunction-sources.js); the first
//       scope: one_player_per_night  # value of every field is its default
//         | one_player_per_game | one_player_per_trigger | every_victim
//       victims: anyone | townsfolk_neighbours | choosers_of_source
//         | recorded | source      # whoever the step's record names, by a rule nothing here models, or the
//                                  # source himself: for the night guide alone, inference keeps to the
//                                  # fallback below
//       when: chosen_demon | chosen_evil | chosen_not_townsfolk | all_in_play   # what the choice has to be
//                                  # for it to happen; only with those two. source needs one of the first three
//       trigger: source_death | minion_executed | minion_killed_at_night   # none: at will
//       lasts: until_dusk | until_next_night | until_changed | until_tomorrow_dusk | three_nights
//         | while_source_alive | rest_of_game     # all but rest_of_game end when the source dies
//         | permanent              # whatever becomes of the source; only with recorded or source
//       fromNight: 2                 # it cannot act before this night
//       victimDies: next_night       # the victim dies of it, unless something saves them
//       state: poisoned | drunk      # wording only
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
// Fallback: a role with the coarse effectType poison_drunk but no worldEffects (or only guide-only ones)
// allows a generic, dearer "may malfunction" hypothesis, so custom scripts are no worse off than before.
// scripts/validate-library-data.js checks the YAML against WORLD_EFFECT_SPEC.

const REGISTRATIONS = ["good", "evil", "townsfolk", "outsider", "minion", "demon"];

const WORLD_EFFECT_SPEC = {
  malfunction_source: {
    scope: { enum: ["one_player_per_night", "one_player_per_game", "one_player_per_trigger", "every_victim"] },
    victims: { enum: ["anyone", "townsfolk_neighbours", "choosers_of_source", "recorded", "source"] },
    when: { enum: ["chosen_demon", "chosen_evil", "chosen_not_townsfolk", "all_in_play"] },
    trigger: { enum: ["source_death", "minion_executed", "minion_killed_at_night"] },
    lasts: {
      enum: ["until_dusk", "until_next_night", "until_changed", "until_tomorrow_dusk", "three_nights", "while_source_alive", "rest_of_game", "permanent"],
    },
    fromNight: { integer: true },
    victimDies: { enum: ["next_night"] },
    state: { enum: ["poisoned", "drunk"] },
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

/** Whether only the night guide can do anything with the poisoning: inference has no way to tell whom it hits, or when. */
const isGuideOnly = ({ victims }) => ["recorded", "source"].includes(victims);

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

  if (effect.type === "malfunction_source" && effect.scope === "one_player_per_trigger" && !effect.trigger) {
    errors.push("(malfunction_source) scope one_player_per_trigger requires trigger");
  }

  if (effect.type === "malfunction_source" && effect.lasts === "until_changed" && (effect.scope || "one_player_per_night") !== "one_player_per_night") {
    errors.push("(malfunction_source) lasts until_changed requires scope one_player_per_night");
  }

  if (effect.type === "malfunction_source" && isGuideOnly(effect) && effect.trigger) {
    errors.push(`(malfunction_source) victims ${effect.victims} cannot have a trigger`);
  }

  if (effect.type === "malfunction_source" && !isGuideOnly(effect) && (effect.when || effect.lasts === "permanent")) {
    errors.push(`(malfunction_source) ${effect.when ? "when" : "lasts permanent"} requires victims recorded or source`);
  }

  if (effect.type === "malfunction_source" && effect.victims === "source" && !String(effect.when).startsWith("chosen_")) {
    errors.push("(malfunction_source) victims source requires when: chosen_demon, chosen_evil or chosen_not_townsfolk");
  }

  return errors;
}

/**
 * Problems between the worldEffects entries of one role. The night guide tells its poisonings apart by whom they hit, so
 * there is one of others at most, and one of the source himself (堇菜 has both).
 */
function validateWorldEffects(effects) {
  const sources = effects.filter((effect) => effect?.type === "malfunction_source");
  const own = sources.filter((effect) => effect.victims === "source").length;
  return own > 1 || sources.length - own > 1
    ? ["may have only one malfunction_source with victims source, and one without"]
    : [];
}

function worldEffectsOf(role) {
  const effects = role?.abilityData?.deduction?.worldEffects;
  return Array.isArray(effects)
    ? effects.filter((effect) => WORLD_EFFECT_TYPES.includes(effect?.type) && !validateWorldEffect(effect).length)
    : [];
}

/** The world effects that inference can reason with. */
function modelledEffectsOf(role) {
  return worldEffectsOf(role).filter((effect) => !isGuideOnly(effect));
}

function isDegradedMalfunctionRole(role) {
  return role?.abilityData?.deduction?.effectType === "poison_drunk" && !modelledEffectsOf(role).length;
}

/**
 * A role that can change how many townsfolk/outsiders are in play, or who holds which character,
 * without a world effect saying how: a setup role (`setup: true` or configurationAdjustments)
 * with no setup_modifier/self_malfunction effect (Godfather, Fang Gu...), or an
 * alignment/role-changing role with no worldEffects (Pit-Hag...). With one in the pool the
 * claim counts prove nothing, so constraints.js skips the count rules.
 */
function changesCountsUnmodelled(role) {
  const effects = modelledEffectsOf(role);
  const setupRole = role?.setup === true || (role?.setupMeta?.configurationAdjustments || []).length > 0;
  if (setupRole && !effects.some((effect) => effect.type === "setup_modifier" || effect.type === "self_malfunction")) {
    return true;
  }

  return role?.abilityData?.deduction?.effectType === "alignment_role_change" && !effects.length;
}

// A malfunction_source effect with its defaults filled in.
function malfunctionSource(role, effect) {
  return {
    role,
    scope: effect.scope || "one_player_per_night",
    victims: effect.victims || "anyone",
    trigger: effect.trigger || null,
    lasts: effect.lasts || "until_dusk",
    fromNight: effect.fromNight || 1,
    victimDies: effect.victimDies || null,
    state: effect.state || "poisoned",
  };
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
 *   malfunctionSources: [{ role, scope, victims, trigger, lasts, fromNight, victimDies, state }],
 *   selfMalfunction: [{ role }],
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
    modelledEffectsOf(role).forEach((effect) => {
      if (effect.type === "malfunction_source") {
        effects.malfunctionSources.push(malfunctionSource(role, effect));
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
  modelledEffectsOf,
  redHerringOf,
  validateWorldEffect,
  validateWorldEffects,
  worldEffectsOf,
};
