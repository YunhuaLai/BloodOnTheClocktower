// 半兽人、炼金术士、巫师：2026-06 的一次批量导入按名字把它们改成了一个民间板子的改编版，用到它们的板子都跟着错了。
// 现在存的是官方现行版（按钟楼百科和官方百科核对）；草稿《逆天》自己的那三个另存成带「（逆天）」的角色，名字不能和官方版一样：
// 对局按名字找角色，找到的编号和记录旁边存的不一样，那名玩家每晚的记录一编辑就清空（notes-official-roles.test.js）。
// 这里守着类型、能力原文，和用到它们的每个已上架板子的各类人数、夜序位置。
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadLibraryWithTemplates } = require("../backend/data/library");
const { makeSourceAbilityHash } = require("../scripts/lib/ability-review");
const { openGuide } = require("./fixtures/guide-page.js");

const { data } = loadLibraryWithTemplates();
const roleById = new Map(data.roles.map((role) => [role.id, role]));
const scriptById = new Map(data.scripts.map((script) => [script.id, script]));
const nameOf = (id) => roleById.get(id)?.name;

const OFFICIAL = {
  r150: ["半兽人", "townsfolk", "每个夜晚*，你要选择一名存活玩家：如果他是善良的，他死亡，并且当晚恶魔不会造成死亡。会有一名善良玩家始终被当作邪恶阵营。"],
  r155: ["炼金术士", "townsfolk", "你拥有一个爪牙角色的能力。当你使用能力时，说书人可能会要求你更换选择。"],
  r840: ["巫师", "minion", "每局游戏限一次，你可以向说书人许愿。如果愿望被实现，可能会伴随着代价和线索。"],
};
const ADAPTED = {
  r4161: ["半兽人（逆天）", "demon", "每个夜晚*，你要选择一名玩家：他死亡。会有一名善良玩家被镇民当作邪恶的半兽人，你知道他是谁。"],
  r4162: ["炼金术士（逆天）", "minion", "你拥有一个不在场的恶魔角色的能力，但你不能杀死玩家。"],
  r4163: ["巫师（逆天）", "outsider", "说书人会向你许一个愿望并留下一个代价。如果愿望没有被实现，需要付出这个代价。即使你已死亡。"],
};

test("三个角色是官方现行版：类型、能力原文，和跟着类型走的字段", () => {
  for (const [id, [name, type, ability]] of [...Object.entries(OFFICIAL), ...Object.entries(ADAPTED)]) {
    const role = roleById.get(id);
    assert.deepEqual([role.name, role.type, role.ability], [name, type, ability], id);
    assert.equal(role.setupMeta.identityOverlay.actualRoleType, type, id);
    assert.equal(role.abilityData.sourceAbility.roleId, id);
    assert.equal(role.abilityData.sourceAbility.sourceHash, makeSourceAbilityHash(role), `${id}：表单是照现在的原文核对的`);
  }
  // 夜里谁有事做：半兽人只在其他夜晚，炼金术士只在首夜，巫师两边都有。
  const reminders = (id) => [roleById.get(id).firstNightReminder, roleById.get(id).otherNightReminder].map((text) => text.length > 1);
  assert.deepEqual(["r150", "r155", "r840"].map(reminders), [[false, true], [true, false], [true, true]]);
});

test("这三个名字各只有一个角色，改编版只有《逆天》用", () => {
  for (const [id, [name]] of Object.entries(OFFICIAL)) {
    assert.deepEqual(data.roles.filter((role) => role.name === name).map((role) => role.id), [id]);
  }
  for (const id of Object.keys(ADAPTED)) {
    assert.deepEqual(data.scripts.filter(({ roleIds }) => roleIds.includes(id)).map((script) => script.id), ["s873"], id);
  }
  const { roleIds, nightOrder } = scriptById.get("s873");
  assert.deepEqual([...roleIds, ...nightOrder.first, ...nightOrder.other].filter((id) => id in OFFICIAL), []);
});

// 镇民 / 外来者 / 爪牙 / 恶魔，和夜序里的前后各一个。
const BOARDS = {
  s021: { counts: [13, 4, 5, 3], other: ["疯子 半兽人 僵怖"] },
  s024: { counts: [6, 3, 3, 2], first: ["炼金术士 舞蛇人"], other: ["红唇女郎 半兽人 小恶魔"] },
  s036: { counts: [16, 6, 4, 2], other: ["鹰身女妖 半兽人 珀"] },
  s038: { counts: [13, 4, 7, 1], first: ["天才 炼金术士 议", "侍臣 巫师 街头风琴手"], other: ["侍臣 巫师 街头风琴手"] },
  s045: { counts: [13, 4, 5, 1], first: ["妖猫 巫师 女巫"], other: ["妖猫 巫师 赌徒"] },
  s051: { counts: [14, 5, 5, 4], first: ["哲学家 炼金术士 罂粟种植者"] },
  s056: { counts: [14, 4, 4, 4], other: ["入殓师 半兽人 巡察"] },
  s057: { counts: [13, 4, 5, 3], first: ["科学怪人 炼金术士 弗兰肯斯坦"] },
};

test("用到它们的已上架板子：各类人数和夜序位置", () => {
  const names = Object.values(OFFICIAL).map(([name]) => name);
  const users = data.scripts.filter((script) => script.status === "published" && script.roleIds.some((id) => names.includes(nameOf(id))));
  assert.deepEqual(users.map(({ id }) => id).sort(), Object.keys(BOARDS));

  for (const { id, roleIds, nightOrder } of users) {
    const types = ["townsfolk", "outsider", "minion", "demon"];
    assert.deepEqual(types.map((type) => roleIds.filter((roleId) => roleById.get(roleId).type === type).length), BOARDS[id].counts, id);
    const places = (order) => order.flatMap((roleId, index) =>
      names.includes(nameOf(roleId)) ? [order.slice(Math.max(index - 1, 0), index + 2).map(nameOf).join(" ")] : []);
    assert.deepEqual([places(nightOrder.first), places(nightOrder.other)], [BOARDS[id].first || [], BOARDS[id].other || []], id);
  }
});

// 首夜、第二夜各有没有他的一步，步骤上写什么。
const STEPS = {
  半兽人: [null, /唤醒半兽人/],
  炼金术士: [/对他展示他获得的能力所对应的爪牙角色标记/, null],
  巫师: [/如果有必要，让巫师的能力生效/, /如果有必要，让巫师的能力生效/],
};

test("用到它们的已上架板子：夜间向导里有他那一步，首夜和其他夜晚各归各的", async (t) => {
  for (const id of Object.keys(BOARDS)) {
    const script = scriptById.get(id);
    const roles = script.roleIds.map((roleId) => roleById.get(roleId));
    const present = roles.filter(({ name }) => STEPS[name]);
    const demon = roles.find(({ type }) => type === "demon");
    const page = await openGuide(t, {
      roles, scripts: [script], phase: { phaseType: "night", phaseNumber: 1 },
      setup: { scriptMode: "script", scriptId: id, scriptName: script.name, playerCount: 7 },
      seats: Object.fromEntries([...present, demon].map(({ name }, index) => [index + 1, name])),
    });
    const { getNightOrderRoles } = await page.load("notes/notes-storyteller-night-order.js");
    for (const [index, phaseNumber] of [1, 2].entries()) {
      Object.assign(page.current(), { phaseNumber });
      page.render();
      const steps = getNightOrderRoles(page.current()).map((item) => item.role);
      for (const role of present) {
        const text = STEPS[role.name][index];
        assert.equal(steps.includes(page.state.roles.find((item) => item.id === role.id)), Boolean(text), `${id} 第 ${phaseNumber} 夜 ${role.name}`);
        if (!text) continue;
        page.goTo(role.name);
        assert.match(page.step(), text, `${id} 第 ${phaseNumber} 夜 ${role.name}`);
      }
    }
  }
});
