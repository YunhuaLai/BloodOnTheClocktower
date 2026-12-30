// 半兽人、炼金术士、巫师：2026-06 的一次批量导入按名字把它们改成了一个民间板子的改编版，用到它们的板子都跟着错了。
// 现在存的是官方现行版（按钟楼百科和官方百科核对）。这里只守规则：官方原文、跟着类型走的字段、记录栏的键、改编版不能同名。
// 板子上架下架、加减角色、调夜序、改提醒的措辞都是正常维护，不该让这里失败。
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadLibraryWithTemplates } = require("../backend/data/library");

const { data } = loadLibraryWithTemplates();
const roleById = new Map(data.roles.map((role) => [role.id, role]));

const OFFICIAL = {
  r150: {
    name: "半兽人", type: "townsfolk", keys: { target: ["seat"], result: [] },
    ability: "每个夜晚*，你要选择一名存活玩家：如果他是善良的，他死亡，并且当晚恶魔不会造成死亡。会有一名善良玩家始终被当作邪恶阵营。",
  },
  r155: {
    name: "炼金术士", type: "townsfolk", keys: { target: [], result: ["role"] },
    ability: "你拥有一个爪牙角色的能力。当你使用能力时，说书人可能会要求你更换选择。",
  },
  r840: {
    name: "巫师", type: "minion", keys: { target: ["wish"], result: ["answer", "price"] },
    ability: "每局游戏限一次，你可以向说书人许愿。如果愿望被实现，可能会伴随着代价和线索。",
  },
};

test("三个角色是官方现行版：名字、类型、能力原文，和跟着类型走的字段", () => {
  for (const [id, { name, type, ability }] of Object.entries(OFFICIAL)) {
    const role = roleById.get(id);
    assert.deepEqual([role.name, role.type, role.ability], [name, type, ability], id);
    assert.equal(role.setupMeta.identityOverlay.actualRoleType, type, `${id}：setupMeta 里的类型`);
    assert.ok(role.abilityData.termIds.includes(type), `${id}：abilityData 的术语里有自己的类型`);
  }
});

// 对局里的记录按栏的键存。改了键，旧记录就对不上那一栏；真要改名，把原来的键写进那一栏的 aliases，
// 再把 notes-official-roles.test.js 里的键一起改掉。
test("三个角色的记录栏：对局里存着的键都还有栏认得", () => {
  for (const [id, { keys }] of Object.entries(OFFICIAL)) {
    for (const [section, expected] of Object.entries(keys)) {
      const { fields } = roleById.get(id).abilityData.interactionSchema[section];
      const known = fields.flatMap(({ key, aliases }) => [key, ...(aliases || [])]);
      assert.deepEqual(expected.filter((key) => !known.includes(key)), [], `${id} ${section}`);
    }
  }
});

// 对局按名字找角色，找到的编号和记录旁边存的不一样，那名玩家每晚的记录一编辑就清空（notes-official-roles.test.js）。
test("草稿《逆天》的三个改编版不和官方版同名", () => {
  const names = Object.values(OFFICIAL).map(({ name }) => name);
  for (const id of ["r4161", "r4162", "r4163"]) assert.ok(!names.includes(roleById.get(id).name), id);
});

test("《蚀月之日》的镇民、外来者、爪牙、恶魔人数和官网的名单一致", () => {
  const { roleIds } = data.scripts.find(({ id }) => id === "s021");
  const count = (type) => roleIds.filter((id) => roleById.get(id).type === type).length;
  assert.deepEqual(["townsfolk", "outsider", "minion", "demon"].map(count), [13, 4, 5, 3]);
});

// 私货商人（r348）只说「有自制的东西」，各个剧本自己的房规写在相克规则里。原来存的是草稿《审判日》的房规，几十个剧本都跟着错。
test("私货商人是官方原文，《审判日》自己的那条另有一个角色", () => {
  const smuggler = roleById.get("r348");
  assert.deepEqual([smuggler.name, smuggler.type, smuggler.ability], ["私货商人", "fabled", "这个剧本包含有自制角色或自制规则。"]);
  assert.notEqual(roleById.get("r4164").name, smuggler.name);
  const users = data.scripts.filter(({ fabledIds }) => (fabledIds || []).includes("r4164")).map(({ id }) => id);
  assert.deepEqual(users.filter((id) => id !== "s857"), []);
});

test("《夜行者》照原版角色表的两条房规：爪牙不会得知落难少女，科学怪人只给守夜人的能力", () => {
  const { fabledIds, roleIds, nightOrder } = data.scripts.find(({ id }) => id === "s039");
  assert.ok(fabledIds.includes("r348"));
  for (const [id, words] of [["r071", "爪牙不会得知落难少女在场"], ["r336", "科学怪人只会赋予恶魔守夜人的能力"]]) {
    assert.ok(roleIds.includes(id), id);
    assert.ok(data.jinxes.some((jinx) => jinx.roleIds.includes(id) && jinx.roleIds.includes("r348") && jinx.rule.includes(words)), words);
  }
  // 和「私货商人」相克的都是某个板子自己的房规，不能跟着角色套到别的板子上。
  const houseRules = data.jinxes.filter((jinx) => jinx.roleIds.includes("r348"));
  assert.deepEqual(houseRules.filter((jinx) => jinx.appliesWhen !== "source" || !jinx.sourceScriptIds.length).map(({ id }) => id), []);
  // 夜序里有他，夜间向导就会叫说书人告诉爪牙。
  assert.equal([...nightOrder.first, ...nightOrder.other].includes("r071"), false);
});

test("《亡骸密院》《瓦路易基的胡须》《果帝登基》用自己的房规，《亡骸密院》第四夜有一步", () => {
  for (const [id, own, words] of [["s837", "r4165", "第四个夜晚"], ["s263", "r4166", "旅店老板和军团"], ["s402", "r1766", "龙椅是空的"]]) {
    const { fabledIds, nightOrder } = data.scripts.find((script) => script.id === id);
    assert.ok(fabledIds.includes(own) && !fabledIds.includes("r348"), id);
    assert.ok(roleById.get(own).ability.includes(words), own);
    assert.equal(nightOrder.other.includes(own), Boolean(roleById.get(own).otherNightReminder), own);
  }
});
