// 从角色资料读出「谁当晚会死、谁会中毒或醉酒、多久」（frontend/scripts/notes/night-effects.js），用真实资料、浏览器收到的那一份。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const { buildCatalogData, buildDetailsData } = require("../backend/data/catalog-payloads.js");

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-night-effects-"));
fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
test.after(() => {
  assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
  fs.rmSync(directory, { recursive: true, force: true });
});

const full = getEncyclopediaData();

async function setUp() {
  const { addDetails, readCollections } = await load("catalog-format.js");
  const sent = JSON.parse(JSON.stringify([buildCatalogData(full), buildDetailsData(full)]));
  const { roles } = addDetails(readCollections(sent[0]), sent[1]);
  return { ...(await load("notes/night-effects.js")), roles, role: (id) => roles.find((item) => item.id === id) };
}

test("who dies tonight, read from the ability text", async () => {
  const { getDeathFields, role } = await setUp();
  const expected = {
    r021: { seat: "tonight" }, // 小恶魔
    r046: { seat1: "tonight", seat2: "tonight" }, // 沙巴洛斯
    r042: { seat: "tonight" }, // 刺客
    r099: { seat: "tonight" }, // 军团: the storyteller's own field 当晚死亡
    r141: { seat: "tonight" }, // 痢蛭: not the host
    r722: { attack1: "tonight", attack2: "tonight" }, // 盟主: not those who join him
    r613: { seat: "tonight" }, // 枯木: 「将他杀害」
    r037: { seat: "maybe" }, // 月之子: only a good player
    r266: { seat1: "maybe", seat2: "maybe" }, // 别西卜
    r132: { seat: "maybe" }, // 流莺
    // Not tonight, or not the one chosen.
    r045: {}, // 普卡: the last one poisoned
    r074: {}, // 女巫: tomorrow, if he nominates
    r041: {}, // 魔鬼代言人
    r024: {}, // 水手
    r027: {}, // 旅店老板: 「不会死亡」
    r009: {}, // 守鸦人
    r538: {}, // 指点江山: the next night
    r331: {}, // 拉普拉斯: one after the other
    r475: {}, // 窥私者: 「如果他今晚死亡」 is only a condition
    // Said by the field itself (dies).
    r192: { seat1: "tonight" }, // 铠甲骑士
    r316: { seat: "tonight", second_seat: "maybe" }, // 浪劫
    r610: { seat: "maybe" }, // 画皮
  };
  Object.entries(expected).forEach(([id, fields]) => assert.deepEqual(getDeathFields(role(id)), fields, `${id} ${role(id).name}`));
  assert.deepEqual(getDeathFields(null), {});
  assert.deepEqual(getDeathFields({ ability: "每个夜晚*，选择一名玩家：他死亡。" }), {}, "nowhere to write whom");
});

test("who dies of their own choice, and who protects", async () => {
  const { mayDieOfChoice, isProtector, actsWhenDead, keepsMinionAbility, role } = await setUp();
  const names = (ids) => ids.map((id) => role(id).name);
  assert.deepEqual(["r028", "r132", "r109", "r021", "r024", "r546"].filter((id) => mayDieOfChoice(role(id))).map((id) => role(id).name), names(["r028", "r132", "r109"]));
  assert.deepEqual(["r008", "r027", "r041", "r021", "r009"].filter((id) => isProtector(role(id))).map((id) => role(id).name), names(["r008", "r027"]));
  assert.equal(actsWhenDead(role("r205")), true);
  assert.equal(actsWhenDead(role("r017")), false);
  assert.deepEqual(["r080", "r021", "r037"].map((id) => keepsMinionAbility(role(id))), [true, false, false]);
});

test("how long a poisoning lasts, and whether it ends with its source", async () => {
  const { getMalfunctions, hasUnknownMalfunction, hasWornOff, endsWithSource, isUsedOnce, role } = await setUp();
  const effect = (id) => getMalfunctions(role(id))[0];
  const last = (id) => [2, 3, 4, 5, 6, 60].filter((number) => !hasWornOff(effect(id), 2, { type: "night", number })).at(-1);
  assert.deepEqual(["r017", "r045", "r032", "r030", "r059", "r082", "r068"].map(last), [2, 3, 3, 4, 60, 60, 60]);
  assert.deepEqual(["r017", "r030", "r082", "r068"].map((id) => endsWithSource(effect(id))), [true, true, true, false]);
  assert.deepEqual(["r017", "r030", "r059"].map((id) => isUsedOnce(role(id))), [false, true, true]);
  // 普卡: the poison of night 2 is over when night 3 is, that of 吟游诗人 a day later.
  assert.deepEqual([2, 3].map((number) => hasWornOff(effect("r045"), 2, { type: "day", number })), [false, true]);
  assert.deepEqual([2, 3, 4].map((number) => hasWornOff(effect("r032"), 2, { type: "day", number })), [false, false, true]);
  assert.equal(hasUnknownMalfunction(role("r017")), false);
  assert.equal(hasUnknownMalfunction(role("r114")), true, "混沌: no malfunction_source in its data");
  assert.equal(hasUnknownMalfunction(role("r021")), false);
});

test("the browser gets everything this reads", async () => {
  const { getDeathFields, getMalfunctions, hasUnknownMalfunction, isProtector, mayDieOfChoice, roles } = await setUp();
  const read = (role) => [getDeathFields(role), getMalfunctions(role), hasUnknownMalfunction(role), isProtector(role), mayDieOfChoice(role)];
  full.roles.forEach((role, index) => assert.deepEqual(read(roles[index]), read(role), `${role.id} ${role.name}`));
});
