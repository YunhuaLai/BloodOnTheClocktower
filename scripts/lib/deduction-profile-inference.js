const targetSeat = {
  source: "target",
  keys: ["seat", "player", "target", "target_seat"],
};

const resultSeat = {
  source: "result",
  keys: ["seat", "player", "target", "target_seat"],
};

const resultCount = {
  source: "result",
  keys: ["count", "evilCount", "number", "value"],
};

const resultRole = {
  source: "result",
  keys: ["role", "character", "claim"],
};

const explicitSupportedProfiles = {
  r001: {
    templates: [
      {
        type: "role_in_group",
        seats: { source: "result", keys: ["seat1", "seat2"] },
        role: resultRole,
      },
    ],
  },
  r002: {
    templates: [
      {
        type: "role_in_group",
        seats: { source: "result", keys: ["seat1", "seat2"] },
        role: resultRole,
      },
    ],
  },
  r003: {
    templates: [
      {
        type: "role_in_group",
        seats: { source: "result", keys: ["seat1", "seat2"] },
        role: resultRole,
      },
    ],
  },
  r004: {
    templates: [{ type: "adjacent_evil_pair_count", value: resultCount }],
  },
  r005: {
    templates: [
      {
        type: "evil_count_group",
        group: "source_alive_neighbors",
        value: resultCount,
      },
    ],
  },
  r006: {
    templates: [
      {
        type: "demon_in_group",
        seats: { source: "target", keys: ["seat1", "seat2"] },
        value: { source: "result", keys: ["has_demon", "answer", "value"] },
      },
    ],
  },
  r007: {
    templates: [
      {
        type: "role_at_day_execution",
        role: resultRole,
      },
    ],
  },
  r009: {
    templates: [
      {
        type: "role_at_seat",
        seat: targetSeat,
        role: resultRole,
      },
    ],
  },
  r022: {
    templates: [
      {
        type: "demon_in_group",
        seats: { source: "target", keys: ["seat"] },
        value: { source: "result", keys: ["hit_demon", "answer", "value"] },
        information: false,
      },
    ],
  },
  r023: {
    templates: [
      {
        type: "good_player",
        seat: resultSeat,
        role: resultRole,
      },
    ],
  },
  r028: {
    templates: [
      {
        type: "role_guess",
        seat: targetSeat,
        role: { source: "target", keys: ["role", "character", "claim"] },
        value: { source: "result", keys: ["correct", "answer", "value"] },
        information: false,
      },
    ],
  },
  r048: {
    templates: [
      {
        type: "demon_minion_distance",
        value: { source: "result", keys: ["distance", "count", "number", "value"] },
      },
    ],
  },
  r049: {
    templates: [
      {
        type: "evil_count_group",
        seats: { source: "result", keys: ["seat1", "seat2", "seat3"] },
        fixedValue: 1,
      },
    ],
  },
  r051: {
    templates: [
      {
        type: "either_role",
        seat: targetSeat,
        goodRole: { source: "result", keys: ["good_role", "goodRole", "good"] },
        evilRole: { source: "result", keys: ["evil_role", "evilRole", "evil"] },
      },
    ],
  },
  r054: {
    label: "已接入自动推理；需要对应白天的结构化投票记录",
    templates: [
      {
        type: "demon_voted_today",
        value: { source: "result", keys: ["voted", "answer", "value"] },
      },
    ],
  },
  r055: {
    label: "已接入自动推理；需要对应白天的结构化提名记录",
    templates: [
      {
        type: "minion_nominated_today",
        value: { source: "result", keys: ["nominated", "answer", "value"] },
      },
    ],
  },
  r056: {
    templates: [{ type: "evil_dead_count", value: resultCount }],
  },
  r058: {
    templates: [
      {
        type: "team_relation",
        seats: { source: "target", keys: ["seat1", "seat2"] },
        value: { source: "result", keys: ["same_team", "answer", "value"] },
      },
    ],
  },
  r062: {
    templates: [
      {
        type: "role_guess_count",
        rowMode: "all_targets",
        guesses: {
          seat: targetSeat,
          role: { source: "target", keys: ["role", "character", "claim"] },
        },
        value: { source: "result", keys: ["correct_count", "count", "number", "value"] },
      },
    ],
  },
  r063: {
    templates: [
      {
        type: "demon_in_group",
        seats: { source: "result", keys: ["seat1", "seat2"] },
        fixedValue: true,
      },
    ],
  },
  r084: {
    templates: [
      {
        type: "good_player",
        seat: resultSeat,
      },
    ],
  },
  r085: {
    templates: [
      {
        type: "not_demon_group",
        seats: { source: "result", keys: ["seat1", "seat2"] },
      },
    ],
  },
  r100: {
    templates: [
      {
        type: "nearest_evil_direction",
        value: { source: "result", keys: ["direction", "answer", "value"] },
      },
    ],
  },
  r197: {
    templates: [
      {
        type: "clockwise_evil_count",
        group: "clockwise_between_source_and_target",
        seat: targetSeat,
        value: resultCount,
        wrongIfTargetEvil: true,
      },
    ],
  },
  r198: {
    templates: [
      {
        type: "not_role_type_group",
        seats: { source: "target", keys: ["seat1", "seat2", "first", "second"] },
        roleType: { source: "result", keys: ["character_type"] },
      },
    ],
  },
  r367: {
    templates: [
      {
        type: "evil_count_group",
        group: "target_alive_neighbors",
        seat: targetSeat,
        value: resultCount,
      },
    ],
  },
  r445: {
    templates: [
      {
        type: "evil_count_group",
        group: "target_alive_neighbors",
        seat: targetSeat,
        value: resultCount,
      },
    ],
  },
};

const explicitWorldEffects = {
  r017: { effectType: "poison_drunk" },
  r024: { effectType: "poison_drunk" },
  r025: { effectType: "awake_malfunction", note: "侍女需要夜晚唤醒/行动模型。" },
  r030: { effectType: "poison_drunk" },
  r053: { effectType: "awake_malfunction", note: "数学家需要异常来源模型。" },
  r060: { effectType: "natural_language" },
  r078: { effectType: "poison_drunk" },
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function getFields(abilityData, section) {
  return abilityData?.interactionSchema?.[section]?.fields || [];
}

function allFields(abilityData) {
  return [...getFields(abilityData, "target"), ...getFields(abilityData, "result")];
}

function hasField(abilityData, section, key, type = "") {
  return getFields(abilityData, section).some(
    (field) => field.key === key && (!type || field.type === type),
  );
}

/** Whether a target and a result field are asked for on the same nights (首夜得知角色 + 之后每晚杀人 are not one fact). */
function onSameNights(abilityData, targetKey, resultKey) {
  const scope = (section, key) => getFields(abilityData, section).find((field) => field.key === key)?.nightScope || null;
  return scope("target", targetKey) === scope("result", resultKey);
}

function hasAnyField(abilityData, type) {
  return allFields(abilityData).some((field) => field.type === type);
}

function hasTag(abilityData, tag) {
  return Array.isArray(abilityData?.tags) && abilityData.tags.includes(tag);
}

function textMatches(roleData, abilityData, pattern) {
  return pattern.test(
    [
      roleData?.name,
      roleData?.ability,
      roleData?.summary,
      ...(roleData?.reminders || []),
      ...(abilityData?.tags || []),
      ...allFields(abilityData).map((field) => field.label),
    ]
      .filter(Boolean)
      .join(" "),
  );
}

function roleTextMatches(roleData, abilityData, pattern) {
  return [
    roleData?.name,
    roleData?.ability,
    roleData?.summary,
    ...(roleData?.reminders || []),
    ...(abilityData?.tags || []),
  ]
    .filter(Boolean)
    .some((text) => pattern.test(text));
}

function isExecutionRoleResult(abilityData, roleData) {
  const roleLabels = getFields(abilityData, "result")
    .filter((field) => field.type === "role")
    .map((field) => field.label)
    .filter(Boolean)
    .join(" ");

  return (
    /处决.*(身份|角色)|被处决.*(身份|角色)/.test(roleLabels) ||
    roleTextMatches(
      roleData,
      abilityData,
      /处决玩家身份|被处决.*得知(他|该玩家|这名玩家).*?(角色|身份)|得知.*(死于|因|由于)?处决.*(角色|身份)/,
    )
  );
}

function supported(profile, source = "manual") {
  const result = {
    status: "supported",
    source,
    templates: clone(profile.templates),
  };
  if (profile.label) {
    result.label = profile.label;
  }
  return result;
}

function worldEffect(profile, source = "manual") {
  return {
    status: "world_effect",
    source,
    effectType: profile.effectType,
    note: profile.note || "",
  };
}

function candidate(label, templates = []) {
  return {
    status: "candidate",
    source: "inferred",
    label,
    templates: clone(templates),
  };
}

function inferBySchema(abilityData, roleData = {}) {
  if (!abilityData?.abilityMeta?.recordable) {
    return null;
  }

  if (
    hasField(abilityData, "result", "role", "role") &&
    !getFields(abilityData, "target").length &&
    isExecutionRoleResult(abilityData, roleData)
  ) {
    return supported(
      {
        templates: [
          {
            type: "role_at_day_execution",
            role: resultRole,
          },
        ],
      },
      "inferred",
    );
  }

  if (
    hasAnyField(abilityData, "boolean") &&
    textMatches(roleData, abilityData, /恶魔.*投票|投票.*恶魔/)
  ) {
    return supported(
      {
        label: "已接入自动推理；需要对应白天的结构化投票记录",
        templates: [
          {
            type: "demon_voted_today",
            value: { source: "result", keys: ["voted", "answer", "value"] },
          },
        ],
      },
      "inferred",
    );
  }

  if (
    hasAnyField(abilityData, "boolean") &&
    textMatches(roleData, abilityData, /爪牙.*提名|提名.*爪牙/)
  ) {
    return supported(
      {
        label: "已接入自动推理；需要对应白天的结构化提名记录",
        templates: [
          {
            type: "minion_nominated_today",
            value: { source: "result", keys: ["nominated", "answer", "value"] },
          },
        ],
      },
      "inferred",
    );
  }

  if (
    hasField(abilityData, "target", "seat", "seat") &&
    hasField(abilityData, "result", "role", "role") &&
    onSameNights(abilityData, "seat", "role")
  ) {
    return candidate("可模板化：目标身份信息", [
      {
        type: "role_at_seat",
        seat: targetSeat,
        role: resultRole,
      },
    ]);
  }

  if (hasField(abilityData, "target", "seat", "seat") && hasField(abilityData, "result", "hit_demon", "boolean")) {
    return candidate("可模板化：目标是否恶魔", [
      {
        type: "demon_in_group",
        seats: { source: "target", keys: ["seat"] },
        value: { source: "result", keys: ["hit_demon", "answer", "value"] },
        information: false,
      },
    ]);
  }

  if (
    hasField(abilityData, "target", "seat1", "seat") &&
    hasField(abilityData, "target", "seat2", "seat") &&
    hasField(abilityData, "result", "same_team", "boolean")
  ) {
    return candidate("可模板化：两目标阵营关系", [
      {
        type: "team_relation",
        seats: { source: "target", keys: ["seat1", "seat2"] },
        value: { source: "result", keys: ["same_team", "answer", "value"] },
      },
    ]);
  }

  if (
    hasField(abilityData, "target", "seat1", "seat") &&
    hasField(abilityData, "target", "seat2", "seat") &&
    hasField(abilityData, "result", "answer", "boolean") &&
    textMatches(roleData, abilityData, /同阵营|同一阵营|相同阵营/)
  ) {
    return candidate("可模板化：两目标阵营关系", [
      {
        type: "team_relation",
        seats: { source: "target", keys: ["seat1", "seat2"] },
        value: { source: "result", keys: ["same_team", "answer", "value"] },
      },
    ]);
  }

  if (hasAnyField(abilityData, "team")) {
    return candidate("可模板化：阵营信息");
  }

  if (hasAnyField(abilityData, "role")) {
    return candidate("可模板化：身份信息");
  }

  if (hasAnyField(abilityData, "number") && hasTag(abilityData, "信息型")) {
    return candidate("可模板化：数字信息");
  }

  if (hasTag(abilityData, "信息型")) {
    return {
      status: "manual",
      source: "inferred",
      label: "信息型角色，但需要人工语义归类",
    };
  }

  return null;
}

// effectType poison_drunk only turns on the generic "may malfunction" hypothesis (frontend/scripts/deduction/
// effects.js isDegradedMalfunctionRole): any good player's failed information may then be explained as a
// malfunction. So a role counts when it can make some player's information wrong: it poisons, makes drunk or
// disables a player who may hold an information role, or has a player get false information.
const POISON_WORDS = /中毒|醉酒|失去能力/;

// Another player gets false information (乌鸦嘴, 骗人精, 涡流-like rules, 两名说书人之一只给出错误信息).
const FALSE_INFO_WORDS =
  /(?:错误|虚假|[“"]有问题[”"]|有问题)的?(?:信息|情报|通知|效果)|(?:信息|情报)(?:都|会|必定|必然|始终|是)+(?:错误|虚假)|产生错误|正误对调/;

// A player thinks it is a character it is not, so the information it reports from that character is made up:
// the holder (酒鬼, 弃徒: 你会以为自己是一个在场的镇民角色; 假海龟: 你以为你是柴郡猫) or another player (星之彩:
// 他丧失理智，然后以为自己是该角色; 讨债人: 两名…玩家以为自己是盲目). Not when it does have that character's
// ability (双生子, 关羽: 且拥有该角色的能力), not a believed demon, minion or evil character (疯子, 恶魔会以为你是
// 爪牙): no information comes from it, and not an evil holder believing it, whose information is a lie anyway.
// Each alternative counts on its own (蘑菇: 一个镇民或一个邪恶的恶魔), and a following 你拥有…能力 sentence keeps
// the ability (少年勇者: 你以为你是勇者，但其实你不是。你拥有勇者相同的能力).
const BELIEVED_ROLE = /以为(你|自己)是([^，,。；;：:]{1,14})/g;
// A believed alignment (他们会仍然以为自己是初始的阵营) is not a believed character.
const BELIEVED_NOT_GOOD_ROLE = /恶魔|爪牙|邪恶|阵营$/;
const KEEPS_BELIEVED_ABILITY = /拥有(?:该|这个|那个|此|他的|其)?[^。；;，,]{0,6}能力|获得你以为的角色能力/;

// A player thinks it still has its ability but does not (死灵法师: 以为自己拥有能力，但其实没有).
const THINKS_IT_HAS_ABILITY = /以为自己(?:仍)?(?:拥有|具有)[^。；;，,]{0,6}能力[，,]?但(?:其实|实际上)?(?:没有|不是)/;

// "Only one of them is not drunk" (下克上: 相同角色在场，只有一人不会醉酒): everyone else is.
const ALL_BUT_ONE_POISONED = /只有一(?:人|名[^，,。；;]{0,6})不(?:会)?(?:醉酒|中毒)/;

// Parts of an ability text that mention poisoning or false information without causing it:
// - concessions (即使你醉酒…) to the end of the sentence, since they often list states with commas
//   (即使你醉酒，中毒或已死亡);
// - "whether or not" / "except" asides, and information about it (你会得知他是否中毒或醉酒);
// - a sentence whose condition is a poisoned state (如果你因此中毒…, 直到你中毒或者醉酒, 如果醉酒或中毒玩家的
//   角色能力会给他提供信息，说书人可能会给出错误信息): it says what poisoning does, not who causes it. Not a
//   condition that already holds the consequence (如果他是鹅会一直醉酒);
// - immunities and negations (不会醉酒或中毒, 免疫中毒, 不受…影响, 中毒或醉酒不会影响…, 不会得知错误信息,
//   只会因自身能力中毒);
// - the poisoned state as a description or a subject (醉酒的玩家获取的信息必然错误, 让所有中毒的善良玩家死亡,
//   中毒与醉酒状态只属于玩家, 在其首次中毒/醉酒期间) to the end of the clause;
// - the holder disabling only itself (你失去能力, 令自己失去能力): a role without ability gives no information at
//   all, it does not give wrong information, so no recorded information can fail because of it; likewise a
//   demon, minion or evil player losing its ability;
// - the holder's own information being wrong by its own rule (如果…，你会得知错误信息, 说书人会给你一条错误信息):
//   that is the role's own unreliable information, not a malfunction of other players;
// - the holder asking the storyteller for its own information (你要拜访说书人得知一条错误信息) or an implicit
//   "you" (如果你两侧的邻座玩家阵营不同，则会获得错误信息): also the role's own information;
// - a state that is only described or asked about (处于异常状态（中毒、醉酒）, 处于过醉酒或中毒的状态), and the
//   holder's own hallucinations (你时常会出现幻觉（黑猫来访/错误信息/恐惧）);
// - false information someone said (说出了错误的信息) or that comes true (他得知过的一条错误信息可能会成真);
// - quoted reminder names (“中毒”的提示标记), what a player sets out to prove (“疯狂”证明某条信息是错误的), and
//   false information caused by another role's ability (会因为涡流的能力产生错误信息).
const CLAUSE = "[^，,。；;：:！!？?]";
const STATE = "(?:中毒|醉酒)(?:(?:或|或者|与|和|、|/|／)?(?:中毒|醉酒))*";
const NON_CAUSING_PARTS = [
  new RegExp(`即使${CLAUSE}*(?:[，,、](?:或者?|你|已)*(?:中毒|醉酒|死亡|失去能力)(?:(?:或者?|、|和)(?:已)?(?:中毒|醉酒|死亡|失去能力))*)*`, "g"),
  /[（(][^）)]*(?:是否|无论|除外)[^）)]*[）)]/g,
  /(?:无论|不论)[^，,。；;：:！!？?]*/g,
  new RegExp(`(?:得知|知道)${CLAUSE}*?是否${CLAUSE}*`, "g"),
  /[“"「](?:中毒|醉酒)[”"」]/g,
  new RegExp(`证明${CLAUSE}*`, "g"),
  new RegExp(`(?:如果|假如|若|直到)[^，,。；;：:！!？?会则就]*?(?:醉酒|中毒)[^。；;！!？?]*`, "g"),
  new RegExp(
    `(?:不会|不受|不因|无法|不能|不再|免疫|免受|无视|只会因自身能力)${CLAUSE}*(?:中毒|醉酒|失去能力|错误的?信息|虚假的?信息)`,
    "g",
  ),
  new RegExp(`${STATE}(?:状态|期间|${CLAUSE}{0,2}?不会?影响|的?(?:善良|邪恶)?(?:玩家|镇民|外来者|爪牙|恶魔|角色))${CLAUSE}*`, "g"),
  /你(?:可以|要|会)?(?:选择)?(?:让|令|使)(?:你)?自己失去(?:你的)?能力/g,
  /(?:让|令|使)?你(?:会|将|就|也|立即|永久|暂时)*失去(?:你的)?能力/g,
  new RegExp(`(?:恶魔|爪牙|邪恶玩家)${CLAUSE}*?失去能力`, "g"),
  new RegExp(`你(?:的能力)?(?:会|可能会?|将|必定|只会|也|就)*(?:得知|获得|获取|得到|产生|知晓|收到)${CLAUSE}*?(?:错误|虚假|有问题)${CLAUSE}*`, "g"),
  new RegExp(`(?:给|告诉)你${CLAUSE}*?(?:错误|虚假)${CLAUSE}*`, "g"),
  new RegExp(`你(?:要|可以)?(?:拜访|私下询问|询问)说书人(?:以|并)?得知${CLAUSE}*`, "g"),
  /则(?:会)?(?:获得|得知|获取)(?:一条)?(?:错误|虚假)的?信息/g,
  new RegExp(`处于${CLAUSE}*`, "g"),
  new RegExp(`幻觉${CLAUSE}*`, "g"),
  new RegExp(`(?:说出|说了)${CLAUSE}*?(?:错误|虚假)${CLAUSE}*`, "g"),
  new RegExp(`(?:错误|虚假)的?信息${CLAUSE}*?成真`, "g"),
  new RegExp(`因(?:为)?${CLAUSE}*?的能力(?:而)?产生错误${CLAUSE}*`, "g"),
];

function causingText(roleData = {}) {
  let text = String(roleData?.ability || "");
  NON_CAUSING_PARTS.forEach((pattern) => {
    text = text.replace(pattern, "");
  });
  return text;
}

// Whether the "以为…是" at index in a sentence is about the holder: 以为你是, or 以为自己是 after a 你 subject.
function believerIsHolder(sentence, match) {
  if (match[1] === "你") {
    return true;
  }

  const before = sentence.slice(0, match.index);
  return before.lastIndexOf("你") > Math.max(before.lastIndexOf("他"), before.lastIndexOf("她"), before.lastIndexOf("玩家"));
}

function believesRoleWithoutIt(roleData = {}) {
  const evilHolder = ["minion", "demon"].includes(roleData?.type);
  const sentences = String(roleData?.ability || "").split(/[。；;]/);
  return sentences.some((sentence, index) => {
    const next = sentences[index + 1] || "";
    if (KEEPS_BELIEVED_ABILITY.test(sentence) || (/^\s*你(?:也)?拥有/.test(next) && KEEPS_BELIEVED_ABILITY.test(next))) {
      return false;
    }

    return [...sentence.matchAll(BELIEVED_ROLE)].some(
      (match) =>
        !/^或/.test(match[2]) &&
        match[2].split(/或者?/).some((believed) => !BELIEVED_NOT_GOOD_ROLE.test(believed)) &&
        !(evilHolder && believerIsHolder(sentence, match)),
    );
  });
}

/**
 * Whether the ability text itself has the role make some player's information unreliable: it poisons, makes
 * drunk or disables a player, has a player get false information, or has a player think it is a character it is
 * not. Only the ability text counts, not reminders (一次性能力的「失去能力」标记), tags or labels.
 */
function abilityCausesMalfunction(roleData = {}) {
  const ability = String(roleData?.ability || "");
  if (
    ALL_BUT_ONE_POISONED.test(ability) ||
    THINKS_IT_HAS_ABILITY.test(ability) ||
    believesRoleWithoutIt(roleData)
  ) {
    return true;
  }

  const text = causingText(roleData);
  return POISON_WORDS.test(text) || FALSE_INFO_WORDS.test(text);
}

function inferByText(abilityData, roleData = {}) {
  // Poisoning / drunkenness / false information changes the possible worlds whether or not the notes page has
  // anything to record: a passive poisoner (邻座镇民中毒) is not recordable but still a world effect. The same
  // test holds for recordable roles (abilityCausesMalfunction).
  if (abilityCausesMalfunction(roleData)) {
    return worldEffect({ effectType: "poison_drunk" }, "inferred");
  }

  // The other labels only explain why recorded rows are not checked; a role with nothing to record has none.
  if (!abilityData?.abilityMeta?.recordable) {
    return null;
  }

  if (textMatches(roleData, abilityData, /投票|提名/)) {
    return worldEffect({ effectType: "action_history" }, "inferred");
  }

  if (textMatches(roleData, abilityData, /声明|问题|陈述/)) {
    return worldEffect({ effectType: "natural_language" }, "inferred");
  }

  return null;
}

function inferDeductionData(abilityData, roleData = {}) {
  const explicitProfile = explicitSupportedProfiles[abilityData?.id];
  if (explicitProfile) {
    return supported(explicitProfile);
  }

  const explicitEffect = explicitWorldEffects[abilityData?.id];
  if (explicitEffect) {
    return worldEffect(explicitEffect);
  }

  // A recordable information role can poison or give false information too (狐狸手套, 档案官). Its schema profile
  // (candidate / manual / inferred supported) keeps its status, label and templates and also carries
  // effectType poison_drunk: effects.js reads effectType whatever the status, observations.js only status
  // supported, so the role both turns on the generic "may malfunction" hypothesis and keeps its template.
  const schemaProfile = inferBySchema(abilityData, roleData);
  if (schemaProfile) {
    return abilityCausesMalfunction(roleData) ? { ...schemaProfile, effectType: "poison_drunk" } : schemaProfile;
  }

  return inferByText(abilityData, roleData);
}

/**
 * Hand-written deduction.worldEffects (frontend/scripts/deduction/effects.js) are never inferred: a re-inferred
 * profile keeps them, and a role whose profile would be dropped keeps its old one.
 */
function keepWorldEffects(previous, next) {
  const worldEffects = previous?.worldEffects;
  if (!Array.isArray(worldEffects) || !worldEffects.length) {
    return next;
  }

  return next ? { ...next, worldEffects } : previous;
}

/**
 * Whether a stored profile was written by hand: source "manual" but not from the explicit tables above
 * (those are re-applied on every sync). Syncs keep such a profile as written, as they keep reviewed roles.
 */
function isHandWrittenProfile(deduction, abilityData) {
  const id = abilityData?.id;
  return deduction?.source === "manual" && !explicitSupportedProfiles[id] && !explicitWorldEffects[id];
}

module.exports = {
  abilityCausesMalfunction,
  inferDeductionData,
  isHandWrittenProfile,
  keepWorldEffects,
};
