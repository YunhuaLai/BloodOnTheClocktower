const assert = require("node:assert/strict");
const test = require("node:test");

const { applyAbilityTermMetadata } = require("../scripts/lib/ability-term-metadata");
const {
  getGenericFieldLabels,
  hasReviewedSourceDrift,
  hasTextField,
  isRecordableWithoutFields,
  makeSourceAbilityHash,
} = require("../scripts/lib/ability-review");
const { syncRoleDeduction } = require("../scripts/sync-deduction-profiles");
const { syncRoleAbilitySemantics } = require("../scripts/sync-ability-semantics");
const { buildCoverage, describeRole } = require("../scripts/audit-ability-review");
const { clearReviewFlags, planReviewFlag } = require("../scripts/sync-review-flags");

const termsConfig = { terms: [], replacements: [] };

function seatField(key, label) {
  return { key, type: "seat", label, required: true, optionsSource: null, options: null, min: 1, max: 15, placeholder: null };
}

function roleField(key, label) {
  return { key, type: "role", label, required: true, optionsSource: "current_script_roles", options: null, min: null, max: null, placeholder: null };
}

// A "look at a player, learn their character" role the generators would profile as role_at_seat.
function makeRole(reviewStatus, overrides = {}) {
  const role = {
    id: "x900",
    name: "测试角色",
    englishName: "test-role",
    type: "townsfolk",
    ability: "每个夜晚，你要选择一名玩家：你会得知他的角色。",
    reminders: [],
    remindersGlobal: [],
    firstNightReminder: "",
    otherNightReminder: "",
  };
  role.abilityData = {
    schemaVersion: 2,
    generatedFromOfficial: true,
    sourceAbility: {
      source: "role-file",
      roleId: role.id,
      officialId: role.englishName,
      sourceHash: makeSourceAbilityHash(role),
      sourceHashFields: [],
    },
    tags: ["每晚"],
    termIds: ["night", "townsfolk"], // what its text and type give it
    abilityPattern: "manual_record",
    abilitySemantics: {
      schemaVersion: 1,
      reviewStatus,
      confidence: 0.9,
      timing: { phase: "each_night", event: null, frequency: "once_per_night" },
      actor: { drivenBy: "player" },
      operations: [{ kind: "choose_player", count: 1, source: "target" }],
    },
    abilityMeta: {
      pageType: "pick_and_record",
      phaseTiming: "each_night",
      eventTiming: null,
      usagePattern: "once_per_night",
      activationMode: "active",
      drivenBy: "player",
      recordable: true,
    },
    interactionSchema: {
      target: { repeatMode: "sequence", defaultRows: 3, fields: [seatField("seat", "查验对象")] },
      result: { repeatMode: "sequence", defaultRows: 3, fields: [roleField("role", "得知角色")] },
    },
    ...overrides,
  };
  return role;
}

test("term metadata keeps a reviewed abilityPattern but re-infers unreviewed ones", () => {
  const reviewed = makeRole("reviewed");
  const auto = makeRole("auto");

  assert.equal(applyAbilityTermMetadata(reviewed.abilityData, reviewed, termsConfig).abilityPattern, "manual_record");
  assert.equal(applyAbilityTermMetadata(auto.abilityData, auto, termsConfig).abilityPattern, "target_role_info");
});

test("deduction sync leaves reviewed roles alone, including a deliberately absent profile", () => {
  const reviewedWithout = makeRole("reviewed");
  const result = syncRoleDeduction(reviewedWithout);
  assert.equal(result.skipped, true);
  assert.equal(result.changed, false);
  assert.equal(result.abilityData.deduction, undefined);

  const handProfile = { status: "record_only", source: "manual", label: "只记录行动" };
  const reviewedWith = makeRole("reviewed", { deduction: handProfile });
  assert.deepEqual(syncRoleDeduction(reviewedWith).abilityData.deduction, handProfile);

  // A role that is not reviewed: an inferred profile is re-inferred...
  const inferredProfile = { status: "record_only", source: "inferred", label: "只记录行动" };
  const auto = makeRole("needs_review", { deduction: inferredProfile });
  const autoResult = syncRoleDeduction(auto);
  assert.equal(autoResult.skipped, false);
  assert.equal(autoResult.changed, true);
  assert.equal(autoResult.abilityData.deduction.status, "candidate");

  // ...but a hand-written one (source: manual, not from the script's explicit tables) is kept as written.
  const handWritten = { status: "world_effect", source: "manual", effectType: "action_history", note: "被提名者选择代言人" };
  const autoHand = makeRole("needs_review", { deduction: handWritten });
  const handResult = syncRoleDeduction(autoHand);
  assert.equal(handResult.changed, false);
  assert.deepEqual(handResult.abilityData.deduction, handWritten);
});

// A role with nothing to record (fields switched off by clean-up), as most passive roles are.
function makePassiveRole(ability, deduction) {
  const role = makeRole("needs_review");
  role.ability = ability;
  role.abilityData.abilityMeta = { ...role.abilityData.abilityMeta, pageType: "rule_modifier", recordable: false };
  role.abilityData.interactionSchema = {
    target: { repeatMode: "none", defaultRows: 0, fields: [] },
    result: { repeatMode: "none", defaultRows: 0, fields: [] },
  };
  if (deduction) role.abilityData.deduction = deduction;
  return role;
}

test("deduction sync keeps poison/drunk world effects of roles with nothing to record", () => {
  // A passive poisoner changes the possible worlds (generic malfunction) though the notes page records nothing.
  const poisoner = makePassiveRole("与你邻近的存活镇民之一中毒，即使你已死亡。");
  const result = syncRoleDeduction(poisoner);
  assert.equal(result.changed, true);
  assert.equal(result.abilityData.deduction.status, "world_effect");
  assert.equal(result.abilityData.deduction.effectType, "poison_drunk");

  // Labels that only explain unchecked records go away when there is nothing to record.
  const stale = { status: "world_effect", source: "inferred", effectType: "action_history", note: "" };
  const voter = makePassiveRole("当你提名时，所有玩家都会得知此事。", stale);
  const voterResult = syncRoleDeduction(voter);
  assert.equal(voterResult.removed, true);
  assert.equal(voterResult.abilityData.deduction, undefined);
});

test("a role with nothing to record is a poison source only when its ability text causes poisoning", () => {
  const effectOf = (role) => syncRoleDeduction(role).abilityData.deduction?.effectType || null;

  // Real sources: the role poisons / makes drunk / disables someone, or has someone get false information.
  [
    "每局游戏限一次，在夜晚时，你可以使所有镇民中毒并产生错误信息，直到下个黄昏。",
    "你不会醉酒或中毒。有一名恶魔中毒且与爪牙互相不认识。[+1恶魔，-1爪牙]",
    "其他善良玩家醉酒（旅行者除外），你们互相认识且无法转变阵营，对调胜负结果，即使你失去能力。",
    "与你邻近的存活的玩家（旅行者除外）醉酒且获得错误信息。",
  ].forEach((ability) => assert.equal(effectOf(makePassiveRole(ability)), "poison_drunk", ability));

  // Mentions that cause nothing: concessions, immunities, conditions on the holder's own state, asides.
  [
    "在你的首个白天，你可以拜访说书人获得一个剧本外角色的能力，即使你醉酒或中毒。",
    "你免疫中毒和醉酒。在你发起的提名中，你的投票算作4票。",
    "除首个夜晚，其他善良玩家不会醉酒、中毒或得知错误信息。",
    "当游戏结束时，善良阵营才会获胜，否则落败，即使你醉酒，中毒或者已死亡。",
    "如果你中毒，改为他同意且与你为同一阵营时，他立刻被处决。",
    "始终有一名存活的非恶魔玩家知道龙门镖局在场，直到你中毒或者醉酒。",
    "当戏法师进行（无论是否醉酒/中毒）猜测后，会转变为角色列表上未登场的镇民。",
  ].forEach((ability) => assert.equal(effectOf(makePassiveRole(ability)), null, ability));

  // Reminders and tags do not count: a one-shot ability's 「失去能力」 used-marker is not a poison source.
  const oneShot = makePassiveRole("每局游戏限一次，你可以在白天公开声称自己是栗子馒头，当晚恶魔不会造成死亡。");
  oneShot.reminders = ["失去能力"];
  oneShot.abilityData.tags = ["失去能力"];
  assert.equal(effectOf(oneShot), null);
});

const effectOfPassive = (ability, type = "townsfolk") => {
  const role = makePassiveRole(ability);
  role.type = type;
  return syncRoleDeduction(role).abilityData.deduction?.effectType || null;
};

test("rules, conditions and consequences of poisoning are not a poison source", () => {
  [
    // The poisoned state as a subject or a description.
    "醉酒或中毒的玩家会失去能力，但会认为自己仍具有能力。醉酒或中毒的玩家不会得知自己醉酒或中毒。",
    "1.中毒/醉酒的玩家信息必错（包括酒鬼）。2.间谍可以给魔典拍照。",
    "在游戏的前三天，旅行者不能被流放。可选规则：中毒的镇民必定产生错误信息。",
    "每局游戏限一次，在夜晚时*，你可以让所有中毒的善良玩家死亡。",
    "中毒与醉酒状态只属于玩家。只要玩家拥有此异常状态，就一定会同时影响假面能力和基础能力。",
    "中毒醉酒的玩家不会死亡，直到明天黎明。",
    "戏子可能会得知一个善良的伪装。戏子在其首次中毒/醉酒期间可能会得知这一信息。",
    // ...as something that does not matter, or the one who poisons you.
    "中毒或醉酒不会影响你和存活邪恶玩家的能力使用，直到下个黎明。",
    "从这个黄昏开始，直到下个黎明，让你中毒或醉酒的玩家会在当晚死亡。",
    // A sentence whose condition is a poisoned state says what poisoning does.
    "如果醉酒或中毒玩家的角色能力会给他提供信息，说书人可能会给出错误信息。",
    "每个夜晚*，你要选择一名玩家：如果当晚他醉酒或中毒，你死亡。",
    // A quoted reminder name.
    "即使莉莉丝重新入场，其“中毒”的提示标记仍然继承；如果巡山人的能力产生了互动，会发生一些有利的事情。",
  ].forEach((ability) => assert.equal(effectOfPassive(ability), null, ability));

  // A condition that already holds the consequence, a concession that only opens the sentence, and a poisoned
  // player who also cannot die are still sources.
  [
    "杀死你的玩家当天必须进行提名，否则如果他是鹅会一直醉酒，如果他是鸭会一直中毒，即使你已死亡。",
    "每个夜晚*，你要选择一名玩家：即使你已死亡，被你选择的外来者醉酒并转变为善良阵营。",
    "在你的首个夜晚，你要选择一名善良玩家：他中毒但不会死亡。",
    "每个夜晚*，你要选择一名玩家：如果他存活，那么他要选择让自己失去能力，或死亡并保留能力直到下个黄昏。",
  ].forEach((ability) => assert.equal(effectOfPassive(ability), "poison_drunk", ability));
});

test("a role that only loses its own ability, or only disables evil players, is not a poison source", () => {
  // A player without ability gets no information rather than wrong information, and evil players' abilities
  // give good players no information, so no recorded information can fail because of these.
  [
    "每个夜晚*，和你约会成功的玩家之一会得知你的角色，如果属性变为1，你失去能力。",
    "在你拥有能力时首个被处决的善良玩家不会死亡，随后你失去能力。每个夜晚，你可以选择让你失去能力，直到下个黄昏。",
    "你和恶魔被镇民的能力当做对方的角色，在夜晚时你可以令自己失去能力。",
    "每个白天，你可以拜访说书人以回答一个问题，如果你答对了，你失去能力直至下个黎明。",
    "每个白天，你可以编一个故事，当晚恶魔要猜测谁是落魄小说家。如果猜测错误，恶魔当晚失去能力。",
    "每个夜晚，你和存活恶魔共同决定你们谁失去能力直到下个黄昏。",
  ].forEach((ability) => assert.equal(effectOfPassive(ability), null, ability));

  // Making itself drunk still counts: a drunk information role gets wrong information.
  assert.equal(effectOfPassive("所有玩家在投票时闭眼。每个夜晚，你要选择自己是否醉酒直到下个黄昏。"), "poison_drunk");
});

test("all but one drunk counts as making players drunk", () => {
  assert.equal(effectOfPassive("第三个夜晚结束时，存活的大名之一转变为邪恶。相同角色在场，只有一人不会醉酒。"), "poison_drunk");
  // An immunity alone still does not.
  assert.equal(effectOfPassive("所有玩家不会醉酒或中毒。"), null);
});

test("a role that has other players get false information is a malfunction source", () => {
  [
    "可能会有一名善良玩家得知一条虚假的信息，即使你已死亡。",
    "每局游戏限一次，一名善良玩家可能会得知“有问题”的信息。",
    "癫狂玩家的能力都会产生错误信息。",
    "每局游戏限一次：晚上，你可以使自己进入警戒状态，所有当晚因自身能力选择你的玩家会产生错误信息。如果你因此中毒或醉酒，此技能失效。",
    "所有玩家不会醉酒或中毒。如果你“疯狂”地证明你是“是酒鬼”，镇民玩家的能力会产生错误信息，即使你已死亡。",
    "在等同于初始外来者数量的当晚，所有善良玩家的信息必定错误，直到下个黄昏。",
    "本局游戏存在两名说书人，其中一位只会给出正确信息，另外一位只会给出错误信息。",
  ].forEach((ability) => assert.equal(effectOfPassive(ability, "fabled"), "poison_drunk", ability));

  // A good player who only thinks it is a good character (酒鬼-like) reports made-up information...
  assert.equal(effectOfPassive("你不知道你是无忧鬼。你以为你是一个镇民角色，但其实你不是。", "outsider"), "poison_drunk");
  // ...but not when it has that character's ability, nor when the holder is evil (its information is a lie).
  assert.equal(effectOfPassive("你以为你是一个在场的镇民角色，且拥有该角色的能力。", "outsider"), null);
  assert.equal(effectOfPassive("你以为你是一个善良角色，但其实你不是。恶魔会知道你是提线木偶。", "minion"), null);
  // A player who thinks it still has its ability but does not.
  assert.equal(effectOfPassive("每局游戏限一次，在夜晚时，你可以选择一名玩家：他会被当作存活且以为自己拥有能力，但其实没有。"), "poison_drunk");

  // Not the holder's own unreliable information, false information another role causes, or what a player proves.
  [
    "如果与你邻近的玩家中有邪恶阵营，你会得知错误信息。",
    "每个白天，你可以给说书人提供一条信息。如果信息正确，说书人会给你一条正确信息；如果信息错误，说书人会给你一条错误信息。",
    "如果有村夫在场，隐士可以认为自己是村夫。奇遇角色会因为涡流的能力产生错误信息。",
    "如果你死亡，当晚会有两名玩家死亡。如果你“疯狂”证明某条信息是错误的，可能会有更少的玩家因你的能力而死亡。",
    "除首个夜晚，其他善良玩家不会醉酒、中毒或得知错误信息。",
  ].forEach((ability) => assert.equal(effectOfPassive(ability), null, ability));
});

// A recordable role whose fields the schema rules do not template, so the text decides its profile.
function makeRecordableRole(ability, extra = {}) {
  const role = makeRole("needs_review");
  role.ability = ability;
  role.abilityData.interactionSchema = {
    target: { repeatMode: "sequence", defaultRows: 3, fields: [seatField("seat", "选择对象")] },
    result: { repeatMode: "none", defaultRows: 0, fields: [] },
  };
  Object.assign(role, extra);
  return role;
}

test("recordable roles use the same poison test: ability text only, without concessions or rules", () => {
  const effectOf = (role) => syncRoleDeduction(role).abilityData.deduction?.effectType || null;

  assert.equal(effectOf(makeRecordableRole("每个夜晚，你要选择一名玩家：他中毒直到下个黄昏。")), "poison_drunk");
  assert.equal(
    effectOf(makeRecordableRole("每个夜晚，你要选择一名玩家：如果他是镇民，他的能力会产生错误信息，直到下个黄昏。")),
    "poison_drunk",
  );

  // A reminder or tag alone is not a source, and the role falls through to its other labels.
  const oneShot = makeRecordableRole("每局游戏限一次，在夜晚时*，你可以选择一名玩家：他死亡。", { reminders: ["失去能力"] });
  oneShot.abilityData.tags = ["失去能力"];
  assert.equal(effectOf(oneShot), null);
  const nominator = makeRecordableRole("每局游戏限一次，你可以选择一名被提名过的玩家：你会得知他是否提名过邪恶玩家。", {
    reminders: ["失去能力"],
  });
  assert.equal(effectOf(nominator), "action_history");

  // Concessions, protections, conditions and the holder's own information are not sources either.
  [
    "每个夜晚，选择两名其他玩家，如果他们角色类型彼此不同，得知“成功”，即使你中毒或醉酒。",
    "每个夜晚*，你要选择一名玩家，他不会中毒或醉酒直到下个黄昏，且在当晚不会死亡。",
    "每个夜晚，你要选择一名玩家：他当晚只会因自身能力中毒、醉酒、疯狂或获得错误信息。",
    "在你的首个夜晚，你要选择一名玩家：如果他中毒、醉酒或死亡，你可能会得知错误信息。",
    "每个夜晚，你要选择一名玩家：如果你选中了爪牙，他会得知此事。所有被你选中的爪牙失去能力。",
  ].forEach((ability) => assert.equal(effectOf(makeRecordableRole(ability)), null, ability));

  // A reviewed role keeps whatever it has.
  const reviewed = makeRecordableRole("每个夜晚，你要选择一名玩家：他中毒直到下个黄昏。");
  reviewed.abilityData.abilitySemantics.reviewStatus = "reviewed";
  assert.equal(syncRoleDeduction(reviewed).abilityData.deduction, undefined);
});

test("a templated information role that also poisons keeps its candidate profile and turns on malfunction", () => {
  // makeRole has a target seat and a result role field, so the schema rules make it a role_at_seat candidate.
  const poisoner = makeRole("needs_review");
  poisoner.ability = "每个夜晚，你要选择一名玩家：你会得知他的角色，随后他中毒直到下个黄昏。";
  const deduction = syncRoleDeduction(poisoner).abilityData.deduction;
  assert.equal(deduction.status, "candidate");
  assert.equal(deduction.label, "可模板化：目标身份信息");
  assert.equal(deduction.templates[0].type, "role_at_seat");
  assert.equal(deduction.effectType, "poison_drunk");

  // The plain information role stays as it was, without effectType.
  assert.equal(syncRoleDeduction(makeRole("needs_review")).abilityData.deduction.effectType, undefined);

  // Another player made to think it is some other character (星之彩) reports made-up information.
  const madness = makeRole("needs_review");
  madness.type = "minion";
  madness.ability = "每个夜晚，你要选择除你以外的一名玩家和一个角色：他丧失理智，然后以为自己是该角色。";
  assert.equal(syncRoleDeduction(madness).abilityData.deduction.effectType, "poison_drunk");

  // The role's own information asked of the storyteller, a state it asks about, false information somebody said
  // or that comes true are not sources; information a killed player learnt turning false is.
  [
    "每个白天，你要拜访说书人得知一条错误信息。每局游戏限一次，你得知正确信息。",
    "在你的首个夜晚，你要选择一个角色类型，然后得知一个相关的信息。如果你两侧的邻座玩家阵营不同，则会获得错误信息。",
    "每个白天，私信说书人选择三名其他玩家，你得知他们之中是否有人处于异常状态（中毒、醉酒、诅咒）。",
    "每个夜晚，你可以得知有几名玩家今晚处于或处于过醉酒或中毒的状态。",
    "每个夜晚*，你会得知一名玩家，他在今天白天说出了错误的信息或自身角色。",
    "在你死于处决的当晚你会得知一名玩家：他得知过的一条错误信息可能会成真。",
  ].forEach((ability) => assert.equal(effectOfPassive(ability), null, ability));
  assert.equal(
    effectOfPassive("每个夜晚*，你要选择一名玩家：他死亡且他得知过的正确信息可能转变为错误信息。", "demon"),
    "poison_drunk",
  );
});

test("a player who thinks it is a character it is not is a malfunction source", () => {
  // The holder (酒鬼-like), in any wording, or other players.
  [
    ["你不知道你是弃徒，你会以为自己是一个在场的镇民角色,但其实你不是。", "outsider"],
    ["你以为你是一名具有假面的镇民角色，但其实你不是。", "outsider"],
    ["你以为你是一个其他角色，但其实你不是。如果在白天外来者都参与过提名，邪恶玩家会得知此信息。", "outsider"],
    ["你以为你是柴郡猫，但你可能获取错误信息。", "outsider"],
    ["你以为你是一个镇民或一个邪恶的恶魔，但其实你不是。", "outsider"],
    ["你以为你是一个不在场的善良阵营身份，但其实你不是。", "outsider"],
    ["两名互为对立阵营的玩家以为自己是盲目，但其实他们不是。", "townsfolk"],
  ].forEach(([ability, type]) => assert.equal(effectOfPassive(ability, type), "poison_drunk", ability));

  // Not a believed demon/minion or alignment, not when it keeps the ability (also in the next sentence), and not
  // an evil holder.
  [
    ["你以为你是一个恶魔，但其实你不是。恶魔知道你是疯子。", "outsider"],
    ["你以为你是勇者，但其实你不是。你拥有勇者相同的能力，但被你杀死的爪牙保留他的能力。", "outsider"],
    ["非王的玩家都会转变为邪恶阵营，但他们会仍然以为自己是初始的阵营。", "demon"],
    ["你以为你是巡山人，但其实你不是，你不会得知恶魔信息。", "demon"],
    ["你拥有所有你以为你是或你需要“疯狂”证明的角色的能力。", "fabled"],
  ].forEach(([ability, type]) => assert.equal(effectOfPassive(ability, type), null, ability));

  // The holder's own hallucinations are its own information.
  assert.equal(effectOfPassive("你无法复活。【当你抱起黑猫，你时常会出现幻觉（黑猫来访/错误信息/恐惧）】", "outsider"), null);
});

test("semantics sync neither adds a deduction to nor re-patterns a reviewed role", () => {
  const reviewed = makeRole("reviewed");
  const reviewedResult = syncRoleAbilitySemantics(reviewed, termsConfig);
  assert.equal(reviewedResult.abilityData.deduction, undefined);
  assert.equal(reviewedResult.abilityData.abilityPattern, "manual_record");
  assert.equal(reviewedResult.changed, false);

  const auto = makeRole("auto");
  const autoResult = syncRoleAbilitySemantics(auto, termsConfig);
  assert.equal(autoResult.abilityData.deduction.status, "candidate");
  assert.equal(autoResult.abilityData.abilityPattern, "target_role_info");
  assert.equal(autoResult.changed, true);
});

test("source drift is reported only for reviewed roles whose text changed", () => {
  const reviewed = makeRole("reviewed");
  assert.equal(hasReviewedSourceDrift(reviewed.abilityData, reviewed), false);

  const edited = { ...reviewed, ability: `${reviewed.ability}（改）` };
  assert.equal(hasReviewedSourceDrift(reviewed.abilityData, edited), true);

  const auto = makeRole("auto");
  assert.equal(hasReviewedSourceDrift(auto.abilityData, { ...auto, ability: "别的文本" }), false);
});

test("audit flags recordable roles without fields, free text and generic labels", () => {
  const empty = makeRole("auto");
  empty.abilityData.interactionSchema = {
    target: { repeatMode: "none", defaultRows: 0, fields: [] },
    result: { repeatMode: "none", defaultRows: 0, fields: [] },
  };
  assert.equal(isRecordableWithoutFields(empty.abilityData), true);

  const generic = makeRole("auto");
  generic.abilityData.interactionSchema.target.fields = [seatField("seat", "目标号码")];
  generic.abilityData.interactionSchema.result.fields = [{ key: "note", type: "text", label: "记录" }];
  assert.equal(hasTextField(generic.abilityData), true);
  assert.deepEqual(getGenericFieldLabels(generic.abilityData), ["目标号码", "记录"]);

  const scripts = [
    { id: "s001", roleIds: ["x900", "x901"], travellerIds: ["x902"] },
    { id: "s002", roleIds: ["x900"], fabledIds: [] },
  ];
  const coverage = buildCoverage(scripts);
  assert.deepEqual(coverage.get("x900"), ["s001", "s002"]);
  assert.deepEqual(coverage.get("x902"), ["s001"]);

  const row = describeRole(generic, coverage.get("x900"));
  assert.equal(row.scriptCount, 2);
  assert.equal(row.reviewStatus, "auto");
  assert.equal(row.hasTextField, true);
  assert.equal(row.recordableWithoutFields, false);
  assert.equal(row.deductionStatus, "none");
});

test("official re-import keeps a reviewed role's hand-checked data and only flags changed text", () => {
  const { makeExistingRoleAbilityData } = require("../scripts/manage-official-json");
  const reviewed = makeRole("reviewed", { deduction: { status: "record_only", source: "manual", label: "只记录行动" } });
  reviewed.abilityData.abilitySemantics.review = { reviewer: "tester", reviewerKind: "human", reviewedAt: "2026-01-01" };
  const existing = { id: reviewed.id, englishName: reviewed.englishName, name: reviewed.name, ...reviewed.abilityData };

  const same = makeExistingRoleAbilityData(existing, reviewed, { id: "test-role", ability: reviewed.ability });
  assert.equal(same.abilitySemantics.reviewStatus, "reviewed");
  assert.equal(same.abilityPattern, "manual_record");

  const changedRole = { ...reviewed, ability: `${reviewed.ability}（新版）` };
  const changed = makeExistingRoleAbilityData(existing, changedRole, { id: "test-role", ability: changedRole.ability });
  assert.equal(changed.abilitySemantics.reviewStatus, "source_changed");
  assert.deepEqual(changed.abilitySemantics.review, reviewed.abilityData.abilitySemantics.review);
  assert.deepEqual(changed.abilitySemantics.operations, reviewed.abilityData.abilitySemantics.operations);
  assert.deepEqual(changed.interactionSchema, reviewed.abilityData.interactionSchema);
  assert.equal(changed.abilityPattern, "manual_record");
  assert.equal(changed.needsReview, true);

  // The sync scripts keep treating it as hand-reviewed until someone re-reviews it.
  const { id, englishName, name, ...embedded } = changed;
  const flagged = { ...changedRole, abilityData: embedded };
  assert.equal(syncRoleDeduction(flagged).skipped, true);
  assert.deepEqual(syncRoleAbilitySemantics(flagged, termsConfig).abilityData.deduction, reviewed.abilityData.deduction);
});

test("review-flags sync clears a stale needsReview only on reviewed roles whose text is unchanged", () => {
  const review = { reviewer: "someone", reviewerKind: "human", reviewedAt: "2026-11-23" };
  const flagged = (reviewStatus, extra = {}) => {
    const role = makeRole(reviewStatus, { needsReview: true, reviewReason: "官方能力文本包含复杂结算，需人工确认笔记页记录字段。" });
    role.abilityData.abilitySemantics.review = review;
    Object.assign(role.abilityData, extra);
    return role;
  };

  const stale = flagged("reviewed");
  const before = JSON.parse(JSON.stringify(stale.abilityData));
  assert.equal(planReviewFlag(stale).action, "clear");
  clearReviewFlags(stale.abilityData);
  // Only the two flag keys go; everything else is as it was.
  const { needsReview, reviewReason, ...rest } = before;
  assert.deepEqual(stale.abilityData, rest);
  assert.equal(planReviewFlag(stale), null);

  // Not reviewed: the flag is the generator's real request for a review.
  assert.equal(planReviewFlag(flagged("needs_review")), null);
  assert.equal(planReviewFlag(flagged("auto")), null);

  // Reviewed, but the role text changed afterwards: keep the flag for a re-review.
  const drifted = flagged("reviewed");
  drifted.ability = "每个夜晚，你要选择两名玩家：你会得知他们的角色。";
  assert.equal(planReviewFlag(drifted).action, "keep");

  // Reviewed without a usable review record or source hash: keep it, a person has to look.
  const noRecord = flagged("reviewed");
  delete noRecord.abilityData.abilitySemantics.review;
  assert.equal(planReviewFlag(noRecord).action, "keep");
  const noHash = flagged("reviewed");
  delete noHash.abilityData.sourceAbility.sourceHash;
  assert.equal(planReviewFlag(noHash).action, "keep");
});
