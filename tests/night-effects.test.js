// 从角色资料读出「谁当晚会死、谁会中毒或醉酒、多久」（frontend/scripts/notes/night-effects.js），用真实资料、浏览器收到的那一份。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const { buildCatalogData, buildDetailsData } = require("../backend/data/catalog-payloads.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-night-effects-"));
fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
test.after(async () => {
  assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
  await removeTempDirectory(directory);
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
    r192: { seat1: "tonight", minion_seat: "tonight" }, // 铠甲骑士: 「他死亡」 is the minion next to the second player
    r316: { seat: "tonight", second_seat: "maybe" }, // 浪劫
    r610: {}, // 画皮: dead, but nobody is to see it
    r511: { seat: "maybe" }, // 军医: the other way round for whoever was to die
    r518: { guess_seat: "maybe" }, // 狂戮: only when every guess is right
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

// Every role of a published script whose ability speaks of winning, losing or the end of the game, read one by one.
test("which abilities may turn who has won, once the demon is dead or two are left", async () => {
  const { mayChangeEnding, role } = await setUp();
  const names = (ids, test) => ids.map(role).filter(test).map(({ name }) => name);
  const changing = ["r043", "r073", "r116", "r169", "r174", "r189", "r201", "r281", "r312", "r343", "r390", "r404", "r501", "r544", "r547", "r560", "r626", "r627", "r687", "r688"];
  assert.deepEqual(names(changing, (item) => !mayChangeEnding(item)), []);
  // 戏子, 乩童 and others of scripts still in draft.
  const drafts = ["r1191", "r1222", "r1357", "r1507", "r1900", "r2277", "r2539", "r2690", "r2776", "r2779", "r3932", "r3954"];
  assert.deepEqual(names(drafts, (item) => !mayChangeEnding(item)), []);

  // Another way to win or lose, what one player alone wins, and advice.
  const others = ["r012", "r014", "r065", "r071", "r072", "r083", "r089", "r117", "r135", "r142", "r185", "r190", "r226", "r236", "r318", "r331", "r334", "r366", "r382", "r384", "r409", "r410", "r466", "r506", "r516", "r522", "r582", "r583", "r641", "r670"];
  assert.deepEqual(names(others, mayChangeEnding), []);
  // 暗流涌动.
  assert.deepEqual(names(Array.from({ length: 22 }, (_, index) => `r${String(index + 1).padStart(3, "0")}`), mayChangeEnding), []);
  assert.equal(mayChangeEnding(null), false);
});

test("which demons make somebody else the demon when they die, and by what death", async () => {
  const { getHandover, role, roles } = await setUp();
  const read = (id) => Object.values(getHandover(role(id)) || {});
  assert.deepEqual(["r021", "r079", "r364", "r431", "r505", "r669"].map(read), [
    ["night-dead", "minion", false], // 小恶魔
    ["night-dead", "outsider", true], // 方古
    ["night-dead", "", true], // 绮月
    ["executed", "", false], // 海德拉
    ["night-dead", "minion", false], // 碾骨魔
    ["night-dead", "", false], // 荆棘
  ]);
  // 红唇女郎 is no demon; 亚瑟王 and 窃皮者 do not die of it; 哈米吉多顿 comes in for another demon.
  assert.deepEqual(["r020", "r557", "r170", "r735", "r044", "r080", "r083"].map(read), Array(7).fill([]));
  assert.ok(roles.every((item) => !getHandover(item) || item.type === "demon"));
});

test("with whom in play the grimoire may be wrong about who is alive", async () => {
  const { isMistakenDeath, role } = await setUp();
  const mistaken = ["r044", "r212", "r519", "r610", "r633", "r634", "r636", "r638", "r690", "r695"];
  assert.deepEqual([...mistaken, "r021", "r035", "r116", "r080", "r720"].filter((id) => isMistakenDeath(role(id))), mistaken);
});

test("a death that nobody sees, and one that somebody else dies instead", async () => {
  const { isHiddenDeath, diesByProxy, roles, role } = await setUp();
  assert.deepEqual(["r610", "r021", "r079"].map((id) => isHiddenDeath(role(id))), [true, false, false]);
  assert.deepEqual([["r079", "外来者"], ["r079", "镇民"], ["r557", "爪牙"], ["r557", "外来者"], ["r021", "外来者"], ["r079", undefined]]
    .map(([id, type]) => diesByProxy(role(id), type)), [true, false, true, false, false, false]);
  assert.ok(roles.length > 0);
});

test("what a player's own ability has against being killed or poisoned, read from the ability text", async () => {
  const { getDefences, role } = await setUp();
  const imp = role("r021");
  const [demonOnly, always] = [{ demon: true, death: false }, { demon: true, death: true }];
  const expected = {
    r011: demonOnly, // 士兵
    r659: demonOnly, // 树翁: 「不会受到恶魔技能效果的影响」
    r485: demonOnly, // 邪教徒: 「将要被恶魔杀死时…让他代替你死亡」
    r012: always, // 镇长
    r512: always, // 银匠
    r500: always, // 大小姐
    r024: always, // 水手
    r035: always, // 弄臣
    r251: always, // 马车邮差: 「不会因除自身能力以外的原因而死亡」
    r499: always, // 司机
    r604: always, // 上帝信徒
    r640: always, // 复仇者
    r649: always, // 竹子
  };
  const minion = { type: "minion", ability: "每个夜晚*，你要选择一名玩家：他死亡。" };
  Object.entries(expected).forEach(([id, { demon, death }]) => {
    const name = `${id} ${role(id).name}`;
    assert.equal(getDefences(role(id), imp, true).length, Number(demon), `${name}, killed by a demon`);
    assert.equal(getDefences(role(id), minion, true).length, Number(death), `${name}, killed by a minion`);
    // Poisoned: only an ability against demons as such says anything of that.
    assert.equal(getDefences(role(id), imp, false).length, Number(["r011", "r659"].includes(id)), `${name}, poisoned by a demon`);
    assert.deepEqual(getDefences(role(id), minion, false), [], `${name}, poisoned by a minion`);
    // 「他死亡，即使因为任何原因让他不会死亡」.
    ["r042", "r4123", "r560", "r615"].forEach((killer) => assert.deepEqual(getDefences(role(id), role(killer), true), [], `${name}, killed by ${killer}`));
  });
  assert.deepEqual(getDefences(role("r011"), imp, true), ["恶魔的负面能力对你无效"]);
  assert.deepEqual(getDefences(role("r499"), imp, true), ["每个夜晚*，你要选择除你以外的一名存活玩家：如果他是镇民，今晚你不会死亡"]);
  assert.equal(getDefences(role("r011"), role("r642"), true).length, 1, "阎罗 kills whatever protects him, but on the third night, not whom he chooses tonight");
  // Only an execution, only somebody else, only a poison; dead and taken for alive; and none at all.
  ["r428", "r655", "r030", "r130", "r212", "r044", "r377", "r005", "r021"].forEach((id) =>
    assert.deepEqual(getDefences(role(id), imp, true), [], `${id} ${role(id).name}`));
  assert.deepEqual([getDefences(null, imp, true), getDefences(role("r011"), null, true)], [[], []]);
});

test("who poisons or intoxicates without the data saying how long, read from the ability text", async () => {
  const { hasUnknownMalfunction, getUnknownVictimCells, role } = await setUp();
  const found = (ids) => ids.filter((id) => hasUnknownMalfunction(role(id)));
  const causing = ["r652", "r109", "r329", "r087", "r114", "r250", "r720"];
  assert.deepEqual(found(causing), causing);
  // Nothing of the kind in the text (灵言师, 塞壬, 敲诈犯, 指点江山, 酒鬼), or only what happens to those who are already
  // (杂技演员, 修女, 食人魔, 雅典娜, 常青树).
  assert.deepEqual(found(["r107", "r559", "r502", "r538", "r015", "r214", "r543", "r092", "r389", "r655"]), []);

  const cell = (section, type, label, key = "seat") => ({ section, field: { type, label, key }, value: "1" });
  const labels = (id, cells) => getUnknownVictimCells(role(id), cells)?.map(({ field }) => field.label) ?? null;
  // Named for it, the field wins over whom he chose; a chosen character counts as well.
  assert.deepEqual(labels("r652", [cell("target", "seat", "下毒对象"), cell("result", "seat", "得知的玩家", "told_seat")]), ["下毒对象"]);
  assert.deepEqual(labels("r652", [cell("target", "seat", "选择对象"), cell("result", "seat", "中毒的镇民", "poison_seat")]), ["中毒的镇民"]);
  assert.deepEqual(labels("r652", [cell("target", "role", "选择镇民", "role")]), ["选择镇民"]);
  assert.equal(labels("r114", [cell("target", "seat", "攻击对象")]), null, "混沌: any of the good players");
  // Not whom he chose, but himself (狸猫, 忍者, 天才, 树翁, 顶上之果, 英雄), one of the 村夫, whoever it is that 解谜大师 has to
  // guess; 温实初 only learns of it.
  for (const id of ["r329", "r616", "r333", "r659", "r679", "r2209", "r087", "r119", "r2561"]) {
    assert.deepEqual(labels(id, [cell("target", "seat", id === "r119" ? "猜测醉酒者" : "选择对象")]), [], id);
  }
  // Nobody but himself: 食人族, 雕刻家 (「你死亡并醉酒」), 街头风琴手 (「选择自己是否醉酒」).
  for (const id of ["r091", "r335", "r337"]) assert.deepEqual(labels(id, []), [], id);
  // A neighbour of the chosen (天龙教, 九尾), the demon (管理员): nothing says who that is.
  for (const id of ["r541", "r1308", "r163"]) assert.equal(labels(id, [cell("target", "seat", "选择对象")]), null, id);
  // 舞蛇人, 米·戈, 堇菜 and 曹丕 (him, then possibly himself), 爱丽丝 (「被你选择的玩家醉酒」).
  for (const id of ["r052", "r1132", "r653", "r2848", "r2428"]) {
    assert.deepEqual(labels(id, [cell("target", "seat", "选择对象")]), ["选择对象"], id);
  }
});

test("how long a poisoning lasts, and whether it ends with its source", async () => {
  const { getMalfunctions, hasUnknownMalfunction, hasWornOff, outlivesSource, outlastsAbility, isUsedOnce, role } = await setUp();
  const effect = (id) => getMalfunctions(role(id))[0];
  const last = (id) => [2, 3, 4, 5, 6, 60].filter((number) => !hasWornOff(effect(id), 2, { type: "night", number })).at(-1);
  assert.deepEqual(["r017", "r045", "r032", "r030", "r059", "r082", "r068"].map(last), [2, 3, 3, 4, 60, 60, 60]);
  assert.deepEqual(["r017", "r030", "r082", "r068"].map((id) => outlivesSource(effect(id))), [false, false, false, true]);
  // 寡妇, 痢蛭, 麻醉师 (until he picks somebody else), 飞头蛮, 妖猫, 毒涎虫, 店小二, 戏子（改）
  assert.deepEqual(["r078", "r141", "r426", "r381", "r451", "r503", "r227", "r544"].map(last), [60, 60, 60, 60, 2, 2, 60, 60]);
  assert.deepEqual(["r078", "r141", "r426", "r381", "r451", "r503", "r227", "r544"].map((id) => outlivesSource(effect(id))),
    [false, false, false, false, false, false, true, true]);
  // Without the ability only 戏子（改）'s goes on, 「即使你失去能力」: not 心上人's, 店小二's, 解谜大师's, 史莱姆's.
  assert.deepEqual(["r068", "r227", "r119", "r253", "r544"].map((id) => outlastsAbility(role(id))), [false, false, false, false, true]);
  assert.deepEqual(["r017", "r030", "r059"].map((id) => isUsedOnce(role(id))), [false, true, true]);
  // 普卡: the poison of night 2 is over when night 3 is, that of 吟游诗人 a day later.
  assert.deepEqual([2, 3].map((number) => hasWornOff(effect("r045"), 2, { type: "day", number })), [false, true]);
  assert.deepEqual([2, 3, 4].map((number) => hasWornOff(effect("r032"), 2, { type: "day", number })), [false, false, true]);
  assert.equal(hasUnknownMalfunction(role("r017")), false);
  assert.equal(hasUnknownMalfunction(role("r114")), true, "混沌: no malfunction_source in its data");
  assert.equal(hasUnknownMalfunction(role("r021")), false);
});

test("a poisoning that asks for somebody in particular: who is it, who is not, and who may be taken for it", async () => {
  const { getMalfunctions, isMarkedByHand, isPermanent, judgeChoice, hasEnd, hasWornOff, swapsCharacters, roles, role } = await setUp();
  // 小恶魔, 投毒者, 厨师, 管家 ; 陌客 (evil, minion, demon), 间谍 (good, townsfolk, outsider), 代理人 (demon); nobody known.
  const ids = ["r021", "r017", "r004", "r014", "r016", "r018", "r682"];
  const judge = (when, alignment) => [...ids.map(role), null].map((item) => judgeChoice(when, item, alignment)).join(" ");
  assert.equal(judge("chosen_demon"), "yes no no no maybe no maybe maybe");
  assert.equal(judge("chosen_not_townsfolk"), "yes yes no yes yes maybe yes maybe");
  assert.equal(judge("chosen_evil", "evil"), "yes yes yes yes yes maybe yes yes", "by the alignment, whatever the character");
  assert.equal(judge("chosen_evil", "good"), "no no no no maybe no no no");
  assert.equal(judge("chosen_evil", ""), Array(8).fill("maybe").join(" "));

  const of = (id) => getMalfunctions(role(id)).map(({ victims, when, lasts, state }) => [victims, when, lasts, state].join(" "));
  assert.deepEqual(["r052", "r653", "r616", "r200", "r604"].map(of), [
    ["recorded chosen_demon permanent poisoned"],
    ["recorded  until_dusk drunk", "source chosen_evil until_dusk poisoned"],
    ["source chosen_not_townsfolk until_dusk poisoned"],
    ["recorded all_in_play while_source_alive drunk"],
    ["recorded  while_source_alive drunk"],
  ]);
  assert.ok(["r052", "r653", "r616", "r200", "r604"].every((id) => !isMarkedByHand(role(id))));
  const [forGood] = getMalfunctions(role("r052"));
  assert.deepEqual([isPermanent(forGood), hasEnd(forGood), hasWornOff(forGood, 1, { type: "night", number: 60 })], [true, false, false]);
  assert.ok(["r017", "r227", "r544"].every((id) => !isPermanent(getMalfunctions(role(id))[0])));
  // Whoever has data and changes characters with whom he chose.
  assert.deepEqual(roles.filter((item) => getMalfunctions(item).length && swapsCharacters(item)).map(({ id }) => id), ["r052"]);
});

test("whom an effect in the data hits: by the fields of the step, and by hand where none says who", async () => {
  const { getMalfunctions, getVictimCells, isMarkedByHand, roles, role } = await setUp();
  const cellsOf = (item) => ["target", "result"].flatMap((section) =>
    (item.abilityData?.interactionSchema?.[section]?.fields || []).map((field) => ({ section, field, value: "1" })));
  const labels = (id) => getVictimCells(role(id), getMalfunctions(role(id))[0], cellsOf(role(id))).map(({ field }) => field.label);
  assert.deepEqual(labels("r017"), ["下毒对象"]);
  assert.deepEqual(labels("r141"), ["宿主（首夜）"], "痢蛭: not whom he attacks");
  assert.deepEqual(labels("r736"), ["醉酒对象"], "六六六");
  assert.deepEqual(labels("r227"), ["善良1", "善良2"], "店小二: nobody chosen, so whom he learns");
  assert.deepEqual(labels("r411"), ["被当作的善良角色", "该角色的玩家（在场时）"], "小迷雾: the same player twice");
  assert.deepEqual(labels("r119"), [], "解谜大师: a guess and the demon he is told, neither of them the drunk one");
  // recorded: the field named for it, whoever was attacked.
  assert.deepEqual(["r259", "r403", "r503"].map(labels), [["中毒的镇民"], ["中毒的镇民（杀死外来者时）"], ["中毒的善良邻座"]]);
  assert.deepEqual(["r609", "r381", "r606"].map(labels), [["得知角色"], ["头颅所在的玩家"], ["选择镇民"]]);
  assert.deepEqual(labels("r667"), ["下毒对象", "也中毒的善良玩家（生长后）"], "玫瑰");

  const known = roles.filter((item) => getMalfunctions(item).length);
  assert.deepEqual(known.filter(isMarkedByHand).map(({ id }) => id), ["r119"], "every other role with data can be marked in the guide");
  assert.deepEqual(["r652", "r017", "r021"].map((id) => isMarkedByHand(role(id))), [true, false, false]);
});

test("the browser gets everything this reads", async () => {
  const { getDeathFields, getMalfunctions, hasUnknownMalfunction, isProtector, mayDieOfChoice, roles } = await setUp();
  const read = (role) => [getDeathFields(role), getMalfunctions(role), hasUnknownMalfunction(role), isProtector(role), mayDieOfChoice(role)];
  full.roles.forEach((role, index) => assert.deepEqual(read(roles[index]), read(role), `${role.id} ${role.name}`));
});
