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
    termIds: [],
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

  // Real sources: the role poisons / makes drunk / disables someone, itself included.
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
