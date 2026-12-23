const test = require("node:test");
const assert = require("node:assert/strict");
const { abilityCausesMalfunction } = require("../scripts/lib/deduction-profile-inference");
const {
  carryFieldAliases,
  carryDeathMarks,
  carryToldMarks,
  hasOnlyGeneratedFields,
  inferUsagePattern,
  isOwnAction,
  makeRoleAbilityData,
} = require("../scripts/lib/ability-generator");

/** Generate abilityData for a role text; nights: "first", "other", "both" or "none". */
function generate(ability, nights = "both") {
  return makeRoleAbilityData(
    { id: "rx", name: "测试", type: "townsfolk", ability },
    {
      ability,
      firstNight: nights === "first" || nights === "both" ? 1 : 0,
      otherNight: nights === "other" || nights === "both" ? 1 : 0,
    },
  );
}

const fields = (data, section) =>
  data.interactionSchema[section].fields.map((field) => `${field.key}:${field.type}:${field.label}`);

test("classic information roles keep their structured fields", () => {
  const washer = generate("在你的首个夜晚，你会得知两名玩家和一个镇民角色：这两名玩家之一是该角色。", "first");
  assert.deepEqual(fields(washer, "result"), ["seat1:seat:候选1", "seat2:seat:候选2", "role:role:得知角色"]);
  assert.equal(washer.abilityMeta.phaseTiming, "first_night");

  const empath = generate("每个夜晚，你会得知与你邻近的两名存活的玩家中邪恶玩家的数量。");
  assert.deepEqual(fields(empath, "result"), ["count:number:数量"]);

  const teller = generate("每个夜晚，你要选择两名玩家：你会得知他们之中是否有恶魔。会有一名善良玩家始终被你的能力当作恶魔。");
  assert.deepEqual(fields(teller, "target"), ["seat1:seat:查验1", "seat2:seat:查验2"]);
  assert.deepEqual(fields(teller, "result"), ["answer:boolean:有恶魔"]);

  const ravenkeeper = generate("如果你在夜晚死亡，你会被唤醒，然后你要选择一名玩家：你会得知他的角色。", "other");
  assert.deepEqual(fields(ravenkeeper, "target"), ["seat:seat:查验对象"]);
  assert.deepEqual(fields(ravenkeeper, "result"), ["role:role:得知角色"]);
});

test("the learned object decides the field, not an earlier word of the text", () => {
  // 风水师: 顺时针方向 is where he looks, the answer is a character type.
  const geomancer = generate("在你的首个夜晚，你会得知一名玩家的角色类型。每个夜晚*，你会从他的顺时针方向得知下一名非旅行者玩家的角色类型。");
  assert.deepEqual(fields(geomancer, "result"), ["seat:seat:得知玩家", "character_type:character_type:角色类型"]);

  // 阎罗: 查看魔典 is not information to record.
  const yama = generate("在你的首个夜晚，你能查看魔典并选择一名玩家：他在第三个夜晚死亡，即使因为任何原因让他不会死亡。每个夜晚，你要选择一名玩家：上个夜晚被你选择的玩家死亡。");
  assert.deepEqual(fields(yama, "result"), []);
  assert.deepEqual(fields(yama, "target"), ["first_seat:seat:攻击对象（首夜）", "seat:seat:攻击对象"]);

  // 是否 beats the number / distance words around it.
  assert.deepEqual(fields(generate("每个夜晚，你得知你和武曲星邻近存活玩家中的邪恶数量是否相同。"), "result"), ["answer:boolean:相同"]);
  assert.deepEqual(fields(generate("在你的首个夜晚，你会得知恶魔与爪牙之间最近的距离。（邻座的玩家距离为1）", "first"), "result"), ["distance:number:距离"]);
  assert.deepEqual(fields(generate("每个夜晚*，你可以得知距离新的死亡玩家最远的邪恶玩家的角色类型。"), "result"), [
    "character_type:character_type:角色类型",
  ]);
  // The object runs past a comma when the first part names no answer.
  assert.deepEqual(
    fields(generate("每个夜晚*，你要选择一名与你距离大于1的存活玩家：你得知在顺时针方向上，你与该玩家之间有多少名邪恶玩家，如果你选择了邪恶玩家，你产生错误信息。"), "result"),
    ["count:number:数量"],
  );
  // 「当你得知你死亡时」 is a trigger; a parenthetical about other players is not the role's information.
  assert.deepEqual(fields(generate("当你得知你死亡时，你要公开选择一名存活的玩家。他死亡。", "none"), "result"), []);
  assert.deepEqual(fields(generate("每个夜晚*，你可以选择三名玩家（所有玩家都会得知前两名玩家是谁）：第三名玩家秘密决定他们中谁会被你杀死。"), "result"), []);
  // The head noun is 玩家.
  assert.deepEqual(fields(generate("每个夜晚，你会得知一名与上个夜晚得知的玩家角色类型不同的玩家。"), "result"), ["seat:seat:得知玩家"]);
  assert.deepEqual(fields(generate("每个夜晚*，你要选择一个角色：如果他在当晚死亡，你会得知他是谁。"), "result"), ["seat:seat:得知玩家"]);
});

test("a choice only counts inside its own clause", () => {
  // 狸猫: 交换角色 is not a role choice.
  const raccoon = generate("每个夜晚*，你要选择一名除你及旅行者以外的玩家：如果恶魔在今晚杀死了他，你和他交换角色，然后你醉酒。");
  assert.deepEqual(fields(raccoon, "target"), ["seat:seat:选择对象"]);
  assert.deepEqual(raccoon.interactionSchema.target.fields[0].seatFilter, ["notSelf"]);

  // 掮客: 两名存活玩家 is two seats; 选择他们之一 later in the text is someone else's choice.
  const broker = generate("每个夜晚，你要选择两名存活玩家：如果他们阵营相同，今晚任何玩家使用自身能力选择他们之一作为目标时，改为选中另一名玩家。");
  assert.deepEqual(fields(broker, "target"), ["seat1:seat:选择1", "seat2:seat:选择2"]);

  // 驿使: a public declaration is the target, the night answer the result.
  const courier = generate("每个白天，你可以公开声明一个角色。在当晚，你会得知该角色是否在场。如果你因此得知了否，你失去此能力。", "other");
  assert.deepEqual(fields(courier, "target"), ["role:role:声明角色"]);
  assert.deepEqual(fields(courier, "result"), ["answer:boolean:在场"]);

  // 打更人 guesses a distance.
  assert.deepEqual(fields(generate("每个夜晚*，你要猜测今晚首个死亡的玩家与你的距离。如果你猜测正确，则除你以外的所有玩家今晚不会死亡。"), "target"), [
    "guess:number:猜测距离",
  ]);

  // 巨怪: 你的阵营 is a possessive object, not someone choosing you.
  const troll = generate("每个夜晚，你要选择你的阵营。在最后一个夜晚，一名玩家会得知巨怪在场，即使你已死亡。");
  assert.deepEqual(fields(troll, "target"), ["team:team:选择阵营"]);
  assert.equal(troll.abilityMeta.recordable, true);
  // …but 「选择了你的善良玩家」「选择你的善良玩家」 are other players choosing you.
  assert.deepEqual(fields(generate("每个夜晚，首个使用其自身能力选择了你的善良玩家会在下一个夜晚死亡。"), "target"), []);
  assert.deepEqual(fields(generate("以你为中心，夜晚选择你的善良玩家改为选择他与你相同距离的另一侧玩家。", "none"), "target"), []);

  // 一名存活的爪牙 is a player.
  assert.deepEqual(fields(generate("在你的首个夜晚，你要选择一名存活的爪牙。只有他死亡时你才会一同死亡。", "first"), "target"), ["seat:seat:选择对象"]);
});

test("other players' choices and information add no field", () => {
  const fortune = generate("任何在夜晚使用自身能力选择你的其他玩家，会改为选中另一名邪恶玩家作为替代。", "none");
  assert.deepEqual(fields(fortune, "target"), []);
  assert.equal(fortune.abilityMeta.recordable, false);

  assert.deepEqual(fields(generate("如果多于一名善良玩家被处决，邪恶阵营获胜。所有玩家都知道利维坦在场。", "none"), "result"), []);
  assert.deepEqual(fields(generate("每个夜晚，你要选择一名玩家。如果你选中了爪牙，落难少女会得知你选择的哪名玩家是爪牙。"), "result"), []);
  assert.deepEqual(fields(generate("每个夜晚*，你要选择一名玩家。从现在开始，他被告知不能提名或投票。"), "result"), []);
  assert.deepEqual(fields(generate("如果你死亡，在当晚恶魔可以选择一名其他邪恶玩家和一个不在场的爪牙角色。", "none"), "target"), []);

  assert.equal(isOwnAction("你要"), true);
  assert.equal(isOwnAction("你和恶魔会"), true);
  assert.equal(isOwnAction("你们都会"), true);
  assert.equal(isOwnAction("你可以私下拜访说书人以"), true);
  assert.equal(isOwnAction("你要选择一名玩家并"), true);
  assert.equal(isOwnAction("你可以选择三名玩家所有玩家都会"), false);
  assert.equal(isOwnAction("上个夜晚被你"), false);
  assert.equal(isOwnAction("所有玩家都"), false);
});

test("target labels follow the clause of the choice", () => {
  assert.deepEqual(fields(generate("每个夜晚*，你要选择一名玩家：如果他在下个黄昏前死亡，你代替他死亡。"), "target"), ["seat:seat:保护对象"]);
  assert.deepEqual(fields(generate("每个夜晚*，你要选择一名玩家：他死亡。"), "target"), ["seat:seat:攻击对象"]);
  assert.deepEqual(fields(generate("每个夜晚*，你要选择除你以外的一名玩家：当晚恶魔的负面能力对他无效。"), "target"), ["seat:seat:保护对象"]);
});

const shown = (data, section) =>
  data.interactionSchema[section].fields.map((field) => `${field.key}${field.required ? "" : "?"}${field.nightScope ? `@${field.nightScope}` : ""}`);
const timing = (data) => `${data.abilityMeta.phaseTiming}/${data.abilityMeta.usagePattern}`;

test("what happens on the first night and on the later nights stays apart", () => {
  // 勒西弗-like: information on night 1, a kill afterwards. The order of the two sentences does not matter.
  const demon = generate("每个夜晚*，你要选择一名玩家：他死亡。在你的首个夜晚，你会得知一名爪牙玩家。");
  assert.equal(timing(demon), "each_night/once_per_night");
  assert.deepEqual(shown(demon, "target"), ["seat@later"]);
  assert.deepEqual(shown(demon, "result"), ["seat@first"]);

  // Two different choices under one key: the first-night one gets its own key and label.
  const poisoner = generate("每个夜晚*，你要选择一名玩家：他死亡。在你的首个夜晚，你要选择一名玩家：他中毒。");
  assert.deepEqual(shown(poisoner, "target"), ["first_seat@first", "seat@later"]);
  assert.deepEqual(fields(poisoner, "target"), ["first_seat:seat:下毒对象", "seat:seat:攻击对象"]);
  assert.equal(hasOnlyGeneratedFields(poisoner, "x"), true);

  // The same question on the first and on the later nights is one field.
  const geomancer = generate("在你的首个夜晚，你会得知一名玩家的角色类型。每个夜晚*，你会从他的顺时针方向得知下一名非旅行者玩家的角色类型。");
  assert.equal(timing(geomancer), "each_night/once_per_night");
  assert.deepEqual(shown(geomancer, "result"), ["seat", "character_type"]);

  // An event after the first night: 如果他死亡…当晚. Nothing to record later -> a first-night record.
  const follower = generate("在你的首个夜晚，你会得知一个在场的爪牙角色。如果你在夜晚死亡，你会得知一名爪牙玩家。");
  assert.deepEqual(shown(follower, "result"), ["role@first", "seat@later"]);
  assert.equal(timing(generate("在你的首个夜晚，你会得知两名善良玩家。如果你死亡，他们会在当晚死亡。")), "first_night/once");
  assert.equal(timing(generate("在你的首个夜晚，你会得知一条关于恶魔的信息。每个夜晚*，如果这条信息是正确的，你死亡。")), "first_night/once");
  // 当晚 after the verb is what is learnt (黑猫); a sentence without a time follows the first night (糖画人).
  assert.equal(timing(generate("在你的首个夜晚，你会得知当晚有多少名除你以外的玩家因自身能力而被唤醒。")), "first_night/once");
  const candy = generate("在你的首个夜晚，你会得知三名玩家：只有一名是爪牙。如果该爪牙与你邻座，你会得知他的角色。", "first");
  assert.equal(timing(candy), "first_night/once");
  assert.deepEqual(shown(candy, "result"), ["seat1", "seat2", "seat3", "role"]);

  // Learnt on the first night, chosen by day or quoted from another ability: the plain reading.
  assert.deepEqual(shown(generate("首个夜晚，你要选择两名玩家，他们获得能力：“每个夜晚*，选择一名玩家，他死亡”。"), "target"), ["seat1", "seat2"]);
});

test("a once-per-game extra does not squeeze a nightly ability into one row", () => {
  const demon = generate("每个夜晚*，你要选择一名玩家：他死亡。每局游戏限一次，你可以选择杀死所有爪牙。");
  assert.equal(timing(demon), "each_night_star/once_per_night");
  assert.equal(demon.interactionSchema.target.repeatMode, "sequence");
  assert.deepEqual(shown(demon, "target"), ["seat"]);

  const mammon = generate("每个夜晚*，你要选择一名玩家：他死亡。每局游戏限一次，在夜晚时*，你可以选择一名玩家：他变成邪恶阵营。");
  assert.deepEqual(fields(mammon, "target"), ["seat:seat:攻击对象", "once_seat:seat:选择对象（每局一次）"]);
  assert.deepEqual(shown(mammon, "target"), ["seat", "once_seat?"]);
  assert.equal(hasOnlyGeneratedFields(mammon, "x"), true);

  // The whole ability is limited.
  for (const text of [
    "每局游戏限一次，在夜晚时，你可以选择一名玩家：你会得知他的角色。",
    "每个夜晚*，你可以选择一名玩家：他死亡。该能力每局游戏限一次。",
    "每个夜晚*，你可以选择一名玩家：他死亡。（每局游戏限一次）",
  ]) {
    assert.equal(generate(text).abilityMeta.usagePattern, "once_per_game", text);
  }
});

test("group sizes: 至多, ranges, more than three, any number", () => {
  assert.deepEqual(shown(generate("每个夜晚，你可以选择至多四名玩家：你会得知他们有几种角色类型。"), "target"), ["seat1?", "seat2?", "seat3?", "seat4?"]);
  assert.deepEqual(shown(generate("每个夜晚*，你可以选择一名或三名玩家：他们死亡。"), "target"), ["seat1?", "seat2?", "seat3?"]);
  assert.deepEqual(shown(generate("在你的首个夜晚，你得知五个不在场角色。", "first"), "result"), ["role1", "role2", "role3", "role4", "role5"]);
  assert.equal(generate("每个夜晚，你可以选择任意名玩家：他们醉酒。").interactionSchema.target.repeatMode, "variable");
  // 「选择一名…镇民角色」 is a role, 「选择过的玩家」 and 「该玩家」 are not new choices.
  assert.deepEqual(shown(generate("每局游戏限一次，在夜晚时*，你可以选择一名镇民角色：如果他在场，你获得他的能力。"), "target"), ["role"]);
  assert.deepEqual(shown(generate("每个夜晚，你要选择两名玩家：当你累计选择过四个不同的镇民玩家后，你变成恶魔。"), "target"), ["seat1", "seat2"]);
});

test("asking whether someone is poisoned poisons nobody", () => {
  const asks = "每个夜晚*，你要选择一名玩家：你会得知他是否中毒或醉酒。";
  assert.equal(abilityCausesMalfunction({ ability: asks }), false);
  assert.equal(generate(asks).deduction?.effectType, undefined);
  assert.equal(abilityCausesMalfunction({ ability: `${asks}如果你得知否，他中毒。` }), true);
  assert.equal(abilityCausesMalfunction({ ability: "每个夜晚，你要选择自己是否醉酒直到下个黄昏。" }), true);
});

test("a role learnt on the first night is not the role of a player chosen later", () => {
  const demon = generate("每个夜晚*，你要选择一名玩家：他死亡。在你的首个夜晚，你会得知一个在场的镇民角色。");
  assert.equal(demon.deduction.status, "candidate");
  assert.deepEqual(demon.deduction.templates, []);
});

test("comparisons and directions are choices", () => {
  const xieting = generate("每个夜晚，你要选择其他两名玩家：你会得知他们角色名的字数之和相较于上一晚更少/相同/更多。");
  assert.deepEqual(fields(xieting, "result"), ["comparison:choice:比较结果"]);
  assert.deepEqual(xieting.interactionSchema.result.fields[0].options, ["更少", "相同", "更多"]);
  assert.deepEqual(fields(generate("每个夜晚，你要选择顺时针或逆时针：在该方向上离你最近的镇民会得知正确信息。"), "target"), ["direction:choice:方向"]);
});

test("timing: per-night and per-day limits are not once per game", () => {
  assert.equal(inferUsagePattern("每个夜晚*，你要选择一名玩家：他死亡。每个夜晚限一次，如果你以这种方式杀死了一名外来者，当晚你可以再次行动。", false, true), "once_per_night");
  assert.equal(inferUsagePattern("每个白天限一次，你可以杀死与你邻近的两名存活的玩家中的一名。", false, false), "once_per_day");
  assert.equal(inferUsagePattern("每局游戏限一次，在夜晚时，你可以选择一名玩家。", false, true), "once_per_game");
  assert.equal(inferUsagePattern("限一次，在白天时，你可以公开选择一名玩家。", false, false), "once_per_game");

  const prisoner = generate("你不能投票。在你的首个夜晚，你会得知一个不在场角色。如果多数玩家同意释放你，你会变成该角色。");
  assert.equal(prisoner.abilityMeta.phaseTiming, "first_night");
  assert.equal(prisoner.abilityMeta.usagePattern, "once");

  const princess = generate("如果你死于处决，所有玩家知道你是维齐尔。", "none");
  assert.equal(princess.abilityMeta.eventTiming, "on_execution");
});

test("renamed keys are kept as aliases so saved notes stay readable", () => {
  const schema = (target, result = []) => ({ interactionSchema: { target: { fields: target }, result: { fields: result } } });
  const before = schema(
    [{ key: "seat1", type: "seat" }, { key: "seat2", type: "seat" }],
    [{ key: "outsider_role", type: "role", aliases: ["very_old"] }, { key: "note", type: "text" }],
  );
  const after = carryFieldAliases(before, schema([{ key: "seat", type: "seat" }], [{ key: "role", type: "role" }, { key: "count", type: "number" }]));
  // One old key per new field; seat2 stays an unknown key rather than being folded into seat.
  assert.deepEqual(after.interactionSchema.target.fields[0].aliases, ["seat1"]);
  assert.deepEqual(after.interactionSchema.result.fields[0].aliases, ["outsider_role", "very_old"]);
  // A changed type (note text -> count number) is not an alias.
  assert.equal(after.interactionSchema.result.fields[1].aliases, undefined);
  // Existing aliases survive a regeneration that keeps the key.
  const again = carryFieldAliases(after, schema([{ key: "seat", type: "seat" }], [{ key: "role", type: "role" }]));
  assert.deepEqual(again.interactionSchema.result.fields[0].aliases, ["outsider_role", "very_old"]);
});

test("told marks survive a regeneration that keeps the field, and never move to another one", () => {
  const schema = (result) => ({ interactionSchema: { target: { fields: [] }, result: { fields: result } } });
  const before = schema([
    { key: "hit", type: "boolean", label: "是否", told: false }, { key: "note", type: "text", label: "记录" }, { key: "seat", type: "seat", label: "得知玩家", told: true },
  ]);
  const after = carryToldMarks(before, schema([
    { key: "hit", type: "boolean", label: "是否", required: true }, { key: "note", type: "text", label: "记录" }, { key: "seat1", type: "seat", label: "候选1" },
  ]));
  assert.equal(JSON.stringify(after.interactionSchema.result.fields[0]), '{"key":"hit","type":"boolean","label":"是否","told":false,"required":true}');
  assert.deepEqual(after.interactionSchema.result.fields.slice(1).map((field) => "told" in field), [false, false]);

  const typed = carryToldMarks(schema([{ key: "demon", type: "seat", label: "恶魔玩家", told: true, toldAs: "恶魔" }]),
    schema([{ key: "demon", type: "seat", label: "恶魔玩家", required: false }]));
  assert.deepEqual(typed.interactionSchema.result.fields[0], { key: "demon", type: "seat", label: "恶魔玩家", told: true, toldAs: "恶魔", required: false });
  // A new member of a numbered group is told like the first two, but what those are called is theirs.
  const group = (count, mark) => schema(Array.from({ length: count }, (_, index) => ({ key: `seat${index + 1}`, type: "seat", label: "玩家", ...mark })));
  assert.deepEqual(carryToldMarks(group(2, { told: true, toldAs: "镇民" }), group(3)).interactionSchema.result.fields.map((field) => field.toldAs), ["镇民", "镇民", undefined]);
});

test("who dies of the choice stays marked on a target seat that comes out the same", () => {
  const schema = (...fields) => ({ interactionSchema: { target: { fields }, result: { fields: [] } } });
  const after = carryDeathMarks(
    schema({ key: "seat", type: "seat", label: "选择对象", dies: "maybe" }, { key: "role", type: "role", label: "选择角色" }),
    schema({ key: "seat", type: "seat", label: "选择对象", required: true }, { key: "seat2", type: "seat", label: "选择2" }));
  assert.deepEqual(after.interactionSchema.target.fields, [
    { key: "seat", type: "seat", label: "选择对象", dies: "maybe", required: true }, { key: "seat2", type: "seat", label: "选择2" },
  ]);
});

test("a longer numbered group is told as a whole", () => {
  const schema = (count, told) => ({
    interactionSchema: { target: { fields: [] }, result: { fields: Array.from({ length: count }, (_, index) => ({ key: `role${index + 1}`, type: "role", label: `得知角色${index + 1}`, ...told })) } },
  });
  const after = carryToldMarks(schema(3, { told: true }), schema(5));
  assert.deepEqual(after.interactionSchema.result.fields.map((field) => field.told), [true, true, true, true, true]);
});

test("only untouched generator output counts as generated", () => {
  const tellerText = "每个夜晚，你要选择两名玩家：你会得知他们之中是否有恶魔。";
  assert.equal(hasOnlyGeneratedFields(generate(tellerText), tellerText), true);
  // A hand-written label (大人物 代言人号码) protects the role.
  assert.equal(
    hasOnlyGeneratedFields({
      interactionSchema: { target: { fields: [{ key: "seat", type: "seat", label: "代言人号码" }] }, result: { fields: [] } },
    }),
    false,
  );
  assert.equal(
    hasOnlyGeneratedFields({
      interactionSchema: {
        target: { fields: [{ key: "executed_seat", type: "seat" }] },
        result: { fields: [] },
      },
    }),
    false,
  );
  assert.equal(
    hasOnlyGeneratedFields({ interactionSchema: { target: { fields: [{ key: "seat", type: "role" }] }, result: { fields: [] } } }),
    false,
  );
});

test("the deduction profile is inferred from the cleaned-up data, as the deduction sync infers it", () => {
  // A passive poisoner has nothing to record but keeps its world effect for the possible-world analysis.
  const poisoner = generate("与你邻近的存活镇民之一中毒，即使你已死亡。", "none");
  assert.equal(poisoner.abilityMeta.recordable, false);
  assert.equal(poisoner.deduction?.effectType, "poison_drunk");

  // Whatever the generator stores, sync-deduction-profiles.js re-infers to the same profile.
  const { inferDeductionData } = require("../scripts/lib/deduction-profile-inference");
  for (const text of ["与你邻近的存活镇民之一中毒，即使你已死亡。", "当你被提名时，所有玩家都会得知此事。", "你不会死亡。"]) {
    const data = generate(text, "none");
    assert.deepEqual(inferDeductionData(data, { name: "测试", ability: text }) || undefined, data.deduction, text);
  }
});

const shape = (data) => {
  const list = (section) =>
    data.interactionSchema[section].fields.map((field) => field.key + (field.nightScope ? "@" + field.nightScope : ""));
  return [`${data.abilityMeta.phaseTiming}/${data.abilityMeta.usagePattern}`, list("target"), list("result")];
};

test("information that comes again after a later trigger keeps its rows on the other nights", () => {
  // 友军: the trigger is 「且你在夜晚死亡」, and 「不会死亡并会再次得知」 is not a negated 得知.
  assert.deepEqual(
    shape(generate("在你的首个夜晚，你得知一名与你同阵营的玩家，如果他存活，且你在夜晚死亡，你不会死亡并会再次得知一名玩家。")),
    ["each_night/once_per_night", [], ["seat"]],
  );
  // 甲板水手: 「不同阵营的在场角色」 is a role, so both nights ask the same question.
  const sailor = generate("在你的首个夜晚，你会得知一个在场角色。如果你得知的角色死于处决，当晚你会得知一个与之前不同阵营的在场角色。");
  assert.deepEqual(shape(sailor), ["each_night/once_per_night", [], ["role"]]);
  assert.deepEqual(fields(generate("每个夜晚，你会得知一名玩家的阵营。"), "result"), ["team:team:阵营"]);
  // 观察员, 梅林
  assert.deepEqual(shape(generate("在你的首个夜晚，你要选择一名玩家。他们之中有人被同化的当晚，你会得知这一消息。")), [
    "each_night/once_per_night", ["seat@first"], ["note@later"],
  ]);
  assert.equal(shape(generate("在你的首个夜晚，你得知一条信息。你的剧幕被宣布的当晚你获得一条信息。"))[0], "each_night/once_per_night");
});

test("an own later action that gives no field does not shrink the role to its first night", () => {
  const piper = generate("在你的首个夜晚，你要选择一名玩家：他中毒。每局游戏限一次，在夜晚时*，你可以选择杀死该玩家，或使中毒目标改变。");
  assert.deepEqual(shape(piper), ["each_night/once_per_night", ["seat"], []]);
  // By day, by someone else, or about yourself: nothing to record on a later night.
  for (const text of [
    "在你的首个夜晚，你会得知两个镇民角色。每局游戏限一次，你可以在黄昏时公开猜测该镇民是谁。",
    "首个夜晚，你与兔弟分别得知一名不同爪牙，如果你得知的爪牙死亡，你加入邪恶阵营，并且兔弟得知此事。",
    "在你的首个夜晚，你要选择一名玩家成为你的恋人。如果他被处决，你可以主动选择自己被流放。",
  ]) {
    assert.equal(shape(generate(text))[0], "first_night/once", text);
  }
});

test("choices without a plain 玩家 or 角色 after the verb", () => {
  assert.deepEqual(shape(generate("在你的首个夜晚，你会得知一个在场的镇民角色。每个夜晚*，选择是或否：如果你选择了是，你死亡。")), [
    "each_night/once_per_night", ["answer@later"], ["role@first"],
  ]);
  assert.deepEqual(shape(generate("在你的首个夜晚，你会得知两名善良玩家。如果恶魔在夜晚死亡，你要选择他们之一变成恶魔。"))[1], ["seat@later"]);
  // 其中之一 can be a role.
  assert.deepEqual(shape(generate("每个夜晚*，你会得知当晚被恶魔杀死的角色，你可以选择其中之一。"))[1], []);
  assert.deepEqual(fields(generate("在你的首个夜晚，你会得知三个伪装。", "first"), "result").length, 3);
});

test("what is done on some nights, or can come again, may stay blank on the others", () => {
  const optional = (data, section) =>
    data.interactionSchema[section].fields.filter((field) => !field.required).map((field) => field.key);
  // 枯木教徒: three nights of choices are not a first night, and only the third one names a player.
  const cultist = generate("在你的首个夜晚，你得知三个伪装。前三个夜晚，你要选择一名玩家：他成为祭品。第三天夜晚结束时，祭品之一成为邪恶的枯木，你得知谁是枯木。");
  assert.deepEqual(shape(cultist), ["each_night/once_per_night", ["seat"], ["role1@first", "role2@first", "role3@first", "seat@later"]]);
  assert.deepEqual([optional(cultist, "target"), optional(cultist, "result")], [["seat"], ["seat"]]);
  assert.equal(shape(generate("前三个夜晚，你要选择一名玩家：他成为祭品。"))[0], "each_night/once_per_night");
  // 无名, 沙魇
  const again = generate("每个夜晚*，选择一名玩家：他死亡。在你的首个夜晚，你要选择一名玩家和一个善良角色，如果该角色不在场，他会拥有该角色的能力，否则你会在下个夜晚被唤醒再次进行选择。");
  assert.deepEqual(shape(again), ["each_night/once_per_night", ["first_seat", "role", "seat@later"], []]);
  assert.deepEqual(optional(again, "target"), ["first_seat", "role"]);
  const regained = generate("在你的首个夜晚，你要选择一名玩家：他中毒。当因你中毒的玩家死亡，你重获能力。");
  assert.deepEqual([shape(regained)[0], optional(regained, "target")], ["each_night/once_per_night", ["seat"]]);
  // Someone else's ability that comes back is no second choice.
  for (const text of ["如果你死亡，他重获能力。", "如果你被处决，一名玩家重获他的能力。"]) {
    const other = generate("在你的首个夜晚，你要选择一名玩家：他中毒。" + text);
    assert.deepEqual([shape(other), optional(other, "target")], [["first_night/once", ["seat"], []], []], text);
  }
});

test("a reminder that tells the role itself something on a later night keeps a row there", () => {
  const ability = "在你的首个夜晚，你得知一个残缺的秘密。每个夜晚*，如果你在白天提名并处决了存活善良玩家，这个秘密就会愈发完整。";
  const make = (otherNightReminder) => shape(makeRoleAbilityData(
    { id: "rx", name: "峨眉", type: "townsfolk", ability, otherNightReminder }, { ability, firstNight: 1, otherNight: 1 }))[0];
  assert.equal(make("唤醒峨眉再告知其一条信息。"), "each_night/once_per_night");
  assert.equal(make("唤醒恶魔，告知他一条信息。"), "first_night/once");
});

test("choices among players already named, and limits in the middle of a sentence", () => {
  // 戈尔贡
  const gorgon = generate("每个夜晚*，你会得知从今天黎明开始选择过你的玩家。你可以选择他们之中的一名：他死亡。");
  assert.deepEqual(shape(gorgon), ["each_night_star/once_per_night", ["seat"], ["seat"]]);
  // 荆棘: 「得知过的玩家」 describes who may be chosen.
  assert.deepEqual(shape(generate("每个夜晚*，你要选择一名之前你得知过的玩家：他死亡。"))[2], []);
  // 残念: poisoned on the first night, killed on the others.
  const remnant = generate("在你的首个夜晚，你要选择一名玩家，他中毒且“是恶魔”，每个夜晚*，你要选择一名玩家，他死亡。");
  assert.deepEqual(fields(remnant, "target"), ["first_seat:seat:下毒对象", "seat:seat:攻击对象"]);
  // 值夜者: only what follows 每局游戏限一次 is limited.
  const watchman = generate("每个夜晚*，你会得知当晚死亡的玩家，每局游戏限一次，你可以选择其中一名，你得知他死于哪个角色类型。");
  assert.equal(shape(watchman)[0], "each_night_star/once_per_night");
  assert.deepEqual(watchman.interactionSchema.result.fields.map((field) => [field.type, field.required]), [["seat", true], ["character_type", false]]);
});
