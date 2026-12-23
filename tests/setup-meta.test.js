const test = require("node:test");
const assert = require("node:assert/strict");

const { inferSetupMeta } = require("../scripts/lib/setup-meta");
const { ROLES_DIR, readYamlCollection } = require("../scripts/lib/library-io");

const roles = new Map(readYamlCollection(ROLES_DIR).filter(({ data }) => !data.quarantined).map(({ data }) => [data.id, data]));
const infer = (ability, name = "测试角色") => inferSetupMeta({ name, ability }, "minion");
const counts = (ability) =>
  infer(ability).configurationAdjustments.map(({ type, min, max }) => `${type.replace("_count", "")} ${min}..${max}`);
const shown = (ability) => {
  const { randomAssignable, identityOverlay } = infer(ability);
  assert.equal(randomAssignable, !identityOverlay.enabled, ability);
  return identityOverlay.enabled && identityOverlay.shownRoleTypes.join();
};

test("the numbers of outsiders are read however they are written", () => {
  for (const [text, ...expected] of [
    ["[+2外来者]", "outsider 2..2"],
    ["[+2 外来者]", "outsider 2..2"],
    ["【+1外来者】", "outsider 1..1"],
    ["［-1外来者］", "outsider -1..-1"],
    ["（+1外来者）", "outsider 1..1"],
    ["[+0~2外来者]", "outsider 0..2"],
    ["［+0～1外来者］", "outsider 0..1"],
    ["[+0-1外来者]", "outsider 0..1"],
    ["[-0~1外来者]", "outsider -1..0"],
    ["[-1或-0外来者]", "outsider -1..0"],
    ["[+1或2外来者]", "outsider 1..2"],
    ["[+1或-1外来者]", "outsider 1..-1"],
    ["[+1/-1外来者]", "outsider 1..-1"],
    ["[+0/1外来者，爪牙们决定你是谁]", "outsider 0..1"],
    ["【±1外来者，如果初始航天员在场，替换为邪恶的航线】", "outsider -1..1"],
    ["[外来者数量任意]", "outsider -15..15"],
    ["[你位于正中，-或+任意数量外来者]", "outsider -15..15"],
    ["［+任意数量外来者］", "outsider 0..15"],
    ["[固定2名外来者]", "outsider_total 2..2"],
    ["[有且仅有3名外来者]", "outsider_total 3..3"],
    ["[至少有两个外来者在场]", "outsider_total 2..15"],
    ["[无其他外来者在场]", "outsider_total 0..1"],
    ["[如果游戏初始设置无外来者，+1外来者]", "outsider 0..1"],
  ]) {
    assert.deepEqual(counts(`能力。${text}`), expected, text);
  }
});

test("a minion or demon number is not taken for the outsiders' in the same brackets", () => {
  assert.deepEqual(counts("[+1爪牙，-1外来者]"), ["minion 1..1", "outsider -1..-1"]);
  assert.deepEqual(counts("[-1理智，+1外来者]"), ["outsider 1..1"]);
  assert.deepEqual(counts("【-2爪牙】"), ["minion -2..-2"]);
  assert.deepEqual(counts("[-1恶魔，+1镇民]"), ["demon -1..-1"]);
  assert.deepEqual(counts("[无恶魔在场]"), ["demon_total 0..0"]);
  assert.deepEqual(counts("[无邪恶角色在场]"), ["minion_total 0..0", "demon_total 0..0"]);
  // A named character takes the minion's place: the counts stay, the storyteller is told.
  assert.deepEqual(counts("[-1爪牙，+1未知]"), []);
  assert.deepEqual(infer("[-1爪牙，+1未知]").setupNotes, ["开局配置：-1爪牙，+1未知，请手动调整。"]);
});

test("brackets that say nothing about numbers, and an ability that mentions them, change nothing", () => {
  for (const text of [
    "[提线木偶会与恶魔邻座]", "[3名赌徒在场]", "[+0~2村夫，复数村夫中有一人醉酒]", "[Wandering]",
    "你会得知两名玩家和一个外来者角色（或者你会得知没有外来者在场）。", "如果没有其他爪牙在场，你选择一名爪牙。",
    "【如果你抱起黑猫，你可以秘密猜测谁是恶魔，如果你猜测正确，你和他交换角色。】",
  ]) {
    assert.deepEqual(infer(text).setupNotes, [], text);
    assert.equal(infer(text).setupAlertLevel, "none", text);
  }
});

test("a role whose player believes to be something else is never dealt as itself", () => {
  assert.equal(shown("你不知道你是酒鬼。你以为你是一个镇民角色，但其实你不是。"), "townsfolk");
  assert.equal(shown("你以为你是一个善良角色。每个夜晚*，首个选择了你的玩家会转变为雕刻家。"), "townsfolk,outsider");
  assert.equal(shown("你以为你是个善良角色，其实你不是。"), "townsfolk,outsider");
  assert.equal(shown("你以为你是一个镇民角色且拥有该角色能力。"), "townsfolk");
  assert.equal(shown("你以为你是一个恶魔，但其实你不是。"), "demon");
  assert.equal(shown("你以为你是爪牙，但你不是。"), "minion");
  assert.equal(shown("你以为自己是一个镇民、爪牙或者恶魔角色。"), "townsfolk,minion,demon");
  assert.equal(shown("你以为你是机灵鬼，但其实你不是。"), "townsfolk,outsider");
  // What the others believe is not the player's own belief.
  assert.equal(shown("恶魔会以为你是爪牙。爪牙会以为你是恶魔。"), false);
  assert.equal(shown("你会得知哪些乐园游民以为你是恶魔。"), false);
  assert.equal(shown("你拥有所有你以为你是或你需要“疯狂”证明的角色的能力。"), false);
  assert.equal(
    infer("你以为你是一个史莱姆以外的外来者，但其实你不是。", "史莱姆").identityOverlay.note,
    "身份覆盖：不要把史莱姆标记直接加入随机直发池；玩家应拿到一个史莱姆以外的外来者标记，史莱姆本体由说书人记录。",
  );
});

test("a role that starts out of play is never dealt", () => {
  const dealt = (ability, name) => infer(ability, name).randomAssignable;
  assert.equal(dealt("他变成邪恶的佞舌。[无佞舌在场，+2外来者]", "佞舌"), false);
  assert.equal(dealt("【无其他爪牙角色在场，仅可通过航天员转化入场，+任意数量外来者】", "航线"), false);
  assert.equal(dealt("[只能因怀疑论者而添加到游戏中]", "[未知]"), false);
  assert.equal(dealt("你的能力由祭品玩家的能力词语构成。[初始配置不在场]", "枯木"), false);
  assert.equal(dealt("非角色牌；技能卡在这个夜间结算顺位结算。", "技能卡结算"), false);
  // Somebody else is out of play, or it is a condition of the ability.
  assert.equal(dealt("[无恶魔在场]", "召唤师"), true);
  assert.equal(dealt("如果该角色不在场，他变成该角色。", "麻脸巫婆"), true);
});

test("a text that makes everyone of a type the same character is read", () => {
  assert.deepEqual(infer("…[你的爪牙都是凶星]").typeFilledBy, { type: "minion", roleName: "凶星" });
  assert.deepEqual(infer("…［所有外来者都是欢梦]").typeFilledBy, { type: "outsider", roleName: "欢梦" });
  assert.equal("typeFilledBy" in infer("…[外来者都是同一种角色，+1或+2外来者]"), false);
  assert.equal("typeFilledBy" in infer("…[爪牙可能都是蛹]"), false);
  assert.deepEqual(roles.get("r364").setupMeta.typeFilledBy, { type: "minion", roleName: roles.get("r365").name });
  // Said in words too: an ordinary character (白骨军团) is not dealt more than once.
  assert.deepEqual(infer("…[+1爪牙，所有爪牙都是走私者]").setupNotes, ["开局配置：爪牙都是走私者，请核对标记。", "配置调整：爪牙数量 +1。"]);
  assert.equal(roles.get("r4069").setupMeta.typeFilledBy.roleName, roles.get("r4069").name, "the text leaves out the ¶ of the name");
});

test("minions that are made on the first night: the storyteller is told to keep their tokens out of the bag", () => {
  const told = [...roles.values()].filter((role) => role.setupMeta?.setupNotes.some((note) => note.includes("爪牙标记不放进袋子")));
  assert.deepEqual(told.map((role) => role.name), ["卡扎力", "堤丰之首"]);
});

test("a covered player who does have the ability they believe in", () => {
  const keeps = (ability) => infer(ability).identityOverlay.keepsAbility;
  assert.equal(keeps("你以为你是一个镇民角色且拥有该角色能力。"), true);
  assert.equal(keeps("你以为你是一个在场的镇民角色。你拥有他的能力。"), true);
  for (const text of [
    "你以为你是一个镇民角色，但其实你不是。", "你以为你是狩猎并拥有他的能力。你拥有的狩猎能力会产生错误信息。",
    "你以为你是一个剧本外的善良角色并可能拥有该角色的能力。", "你以为你是一个镇民，但你不是。当你死亡时，恶魔会获得一个不在场恶魔能力。",
  ]) assert.equal(keeps(text), undefined, text);
});

// Written by hand: the text gives a number, but the token itself goes to nobody, or it says more than numbers.
// `npm run setup-meta:refresh` overwrites these; put them back after it.
const HAND_WRITTEN = { r103: "小怪宝", r379: "心魔", r547: "妄想乐园" };

test("every role's setupMeta says what its ability text says", () => {
  const different = [...roles.values()]
    .filter((role) => JSON.stringify(role.setupMeta) !== JSON.stringify(inferSetupMeta(role, role.type || "")))
    .map((role) => role.id);
  assert.deepEqual(different.sort(), Object.keys(HAND_WRITTEN).sort());
  for (const [id, name] of Object.entries(HAND_WRITTEN)) {
    assert.equal(roles.get(id).name, name);
    assert.equal(roles.get(id).setupMeta.setupAlertLevel, "danger");
    // What 开局检查 expects once the storyteller has changed the tokens.
    assert.ok(roles.get(id).setupMeta.manualAdjustments.every(({ type }) => /^(outsider|minion|demon)_count$/.test(type)), name);
  }
  // Counting one more minion would leave 小怪宝's own seat in the game too.
  assert.deepEqual(roles.get("r103").setupMeta.configurationAdjustments, []);
});

test("the ability's own copy of the adjustments is the same", () => {
  for (const { id, setup, setupMeta, abilityData } of roles.values()) {
    const operation = abilityData?.abilitySemantics?.operations?.find(({ kind }) => kind === "setup_modifier");
    const { configurationAdjustments } = setupMeta;
    if (operation) assert.deepEqual(operation.adjustments, configurationAdjustments, id);
    else assert.ok(!abilityData || !configurationAdjustments.length, `${id} ${setup}`);
  }
});
