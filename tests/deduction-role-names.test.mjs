// The notes hold characters by name, and scripts share names: a name in a record is the character of the script being
// played (role-names.js, observations.js createRoleFinder). A character that was renamed is still found by the name
// older games hold (formerNames in the library).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { selectDeductionCatalog } from "../frontend/scripts/deduction/catalog-subset.js";
import { getClaimedRole } from "../frontend/scripts/deduction/claims.js";
import { extractObservations } from "../frontend/scripts/deduction/observations.js";
import { findRoleByName, indexRolesByName, isRoleNamed, roleNamesOf } from "../frontend/scripts/deduction/role-names.js";
import { analyzeWorlds } from "../frontend/scripts/deduction/scorer.js";
import renamedRole from "./fixtures/renamed-role.js";

const LIBRARY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../backend/data/library");
const loadYaml = (directory, accepts) =>
  fs.readdirSync(path.join(LIBRARY_DIR, directory)).filter(accepts)
    .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY_DIR, directory, name), "utf8")));

// The real characters, in the library's order: 暗流涌动 (it has the 洗衣妇 and the first 共情者), the script played, the
// characters of other scripts that share a name with one of its own, and those the games below claim.
const SHARED_NAMES = ["r1037", "r280", "r110", "r4131", "r005", "r4127"];
const CLAIMED = ["r025", "r049", "r058", "r100"]; // 侍女 贵族 女裁缝 修行者
const catalogs = new Map();
function catalogOf(scriptId) {
  if (!catalogs.has(scriptId)) {
    const scripts = loadYaml("scripts", (name) => name.startsWith(`${scriptId}-`));
    const wanted = new Set([...scripts[0].roleIds, ...SHARED_NAMES, ...CLAIMED]);
    const roles = loadYaml("roles", (name) => wanted.has(name.split("-")[0]) || /^r0(0[1-9]|1\d|2[0-2])-/.test(name));
    catalogs.set(scriptId, { roles: renamedRole.afterRename(roles), scripts });
  }
  return catalogs.get(scriptId);
}

const player = (seat, claim, ...records) => ({
  id: `p${seat}`, seat, claim, status: "alive", alignment: "unknown", condition: "unknown",
  ...(records.length ? { roleInfo: { version: 3, records } } : {}),
});
const night = (phaseNumber, target, result) => ({ phaseType: "night", phaseNumber, targetEntries: [target], resultEntries: [result] });
const gameOf = (scriptId, ...players) =>
  ({ mode: "player", scriptId, playerCount: players.length, timeline: [], dayRecords: [], players });

// 6 and 7 are evil. 1 is right about 3, who really is the character called `name`.
const truthful = (scriptId, name, first = player(1, "洗衣妇", night(1, {}, { seat1: "3", seat2: "4", role: name }))) => gameOf(scriptId,
  first,
  player(2, "占卜师",
    night(1, { seat1: "6", seat2: "7" }, { has_demon: "yes" }),
    night(2, { seat1: "1", seat2: "3" }, { has_demon: "no" }),
    night(3, { seat1: "4", seat2: "5" }, { has_demon: "no" })),
  player(3, name), player(4, "侍女"), player(5, "贵族"),
  player(6, "女裁缝", night(1, { seat1: "1", seat2: "3" }, { same_team: "no" })),
  player(7, "修行者"));

const named = (game, catalog) => extractObservations(game, catalog).observations.filter(({ role }) => role).map(({ role }) => role.id);
const bestCost = (game, catalog) => analyzeWorlds(game, catalog).results[0].cost;
const analyzesTheSame = (game, catalog) =>
  assert.deepEqual(analyzeWorlds(game, selectDeductionCatalog(game, catalog)), analyzeWorlds(game, catalog));

test("s033 三神谜题：记录里的「战车」是这个板子的战车，不是资料库里排在前面的那个", () => {
  const catalog = catalogOf("s033");
  assert.equal(findRoleByName("战车", catalog.roles).id, "r1037", "the other one comes first");
  const game = gameOf("s033",
    player(1, "调查员", night(1, {}, { seat1: "3", seat2: "4", role: "战车" })),
    player(2, "占卜师"), player(3, "战车"), player(4, "贵族"), player(5, "渔夫"), player(6, "侍女"), player(7, "女裁缝"));

  assert.deepEqual(named(game, catalog), ["r280"]);
  assert.equal(getClaimedRole(game.players[2], game, catalog).id, "r280");
  const subset = selectDeductionCatalog(game, catalog);
  assert.deepEqual(named(game, subset), ["r280"], "in the catalogue the Worker gets too");
  analyzesTheSame(game, catalog);
});

test("s045 言出法随：说中了「俑匠」的人说的是真话", () => {
  const catalog = catalogOf("s045");
  assert.equal(findRoleByName("俑匠", catalog.roles).id, "r110", "the other one comes first");
  const gambler = player(1, "赌徒", night(2, { seat: "3", role: "俑匠" }, { correct: "yes" }));

  for (const game of [truthful("s045", "俑匠", gambler), truthful("s045", "俑匠")]) {
    assert.deepEqual(named(game, catalog), ["r4131"]);
    assert.equal(getClaimedRole(game.players[2], game, catalog).id, "r4131");
    // As the first character of that name, 3 claimed one thing and 1 said another: one of the two had to be lying (16).
    assert.equal(bestCost(game, catalog), 8);
    analyzesTheSame(game, catalog);
  }
});

test("s037 未来之主：说中了「共情者」的人说的是真话，记的是旧名字「共情着」也一样", () => {
  const catalog = catalogOf("s037");
  assert.equal(findRoleByName("共情者", catalog.roles).id, "r005", "暗流涌动's comes first");
  const now = truthful("s037", "共情者");
  const old = truthful("s037", "共情着");
  const mixed = structuredClone(old);
  mixed.players[2].claim = "共情者";

  for (const game of [now, old, mixed]) {
    assert.deepEqual(named(game, catalog), ["r4127"]);
    assert.equal(getClaimedRole(game.players[2], game, catalog).id, "r4127");
    assert.equal(bestCost(game, catalog), 8, "16 when the name was taken for another script's character");
    analyzesTheSame(game, catalog);
  }
  // The answer quotes the claims and rows as they were written; everything else is the same.
  const answer = (game) => JSON.parse(JSON.stringify(analyzeWorlds(game, catalog)).replaceAll("共情着", "共情者"));
  assert.deepEqual(answer(old), answer(now), "the old name gives the same analysis");
});

test("记录存着别的板子里同名角色的编号时，按本局的角色算", () => {
  const catalog = catalogOf("s037");
  const count = (...values) => values.map((value, index) => night(index + 1, {}, { count: value }));
  const recorded = (roleId) => {
    const game = truthful("s037", "共情者");
    game.players[2] = player(3, "共情者", ...count("0", "0"));
    game.players[2].roleInfo.roleId = roleId;
    return game;
  };
  // 改名以前，板子里没有叫「共情者」的，手打的自称认成了 r005，记录就存着它。r9999：资料里已经没有的编号。
  for (const roleId of ["r005", "r9999", "r4127", ""]) {
    const game = recorded(roleId);
    assert.equal(getClaimedRole(game.players[2], game, catalog).id, "r4127", roleId);
    assert.equal(bestCost(game, catalog), 8, "16 when he counts as another script's character");
    assert.deepEqual(extractObservations(game, catalog).observations.filter(({ sourceSeat }) => sourceSeat === 3).map(({ value }) => value), [0, 0]);
    analyzesTheSame(game, catalog);
  }
  // 还用着旧资料的设备：板子里的「共情着」就是编号说的那个人。
  const old = { ...catalog, roles: renamedRole.beforeRename(catalog.roles) };
  assert.equal(getClaimedRole(recorded("r4127").players[2], recorded("r4127"), old).id, "r4127");

  // 编号说的是本局的角色时，照旧以编号为准；自选名单的对局只认名单里的，编号和名字都一样。
  const game = recorded("r006");
  assert.equal(getClaimedRole(game.players[2], game, catalog).id, "r006");
  const custom = { ...recorded("r005"), scriptId: "", scriptMode: "custom", customRoleIds: ["r001", "r006"] };
  assert.equal(getClaimedRole(custom.players[2], custom, catalog), null);
  assert.equal(getClaimedRole(custom.players[2], { ...custom, customRoleIds: ["r001", "r4127"] }, catalog).id, "r4127");
});

test("旧名字下记的每一夜信息照样参与推理", () => {
  const catalog = catalogOf("s037");
  const game = truthful("s037", "共情着");
  game.players[2] = player(3, "共情着", night(1, {}, { count: "0" }), night(2, {}, { count: "1" }));
  const { observations } = extractObservations(game, catalog);
  assert.deepEqual(observations.filter(({ sourceSeat }) => sourceSeat === 3).map(({ value }) => value), [0, 1]);
  analyzesTheSame(game, catalog);
});

test("资料里没有 formerNames 的旧缓存照常分析，只是不认得旧名字", () => {
  const catalog = catalogOf("s037");
  const cached = { ...catalog, roles: catalog.roles.map(({ formerNames, ...role }) => role) };
  const game = truthful("s037", "共情者");
  assert.deepEqual(analyzeWorlds(game, cached), analyzeWorlds(game, catalog));
  assert.equal(getClaimedRole("共情着", game, cached), null);
  assert.ok(analyzeWorlds(truthful("s037", "共情着"), cached).results.length);
});

test("别的板子上，没有这个角色时仍在全库里找；自定义板子只认板子里的", () => {
  const catalog = catalogOf("s033");
  const game = gameOf("s033", player(1, "俑匠"));
  assert.equal(getClaimedRole(game.players[0], game, catalog).id, "r110");
  const custom = { ...game, scriptId: "", scriptMode: "custom", customRoleIds: ["r280", "r006"] };
  assert.equal(getClaimedRole("战车", custom, catalog).id, "r280");
  assert.equal(getClaimedRole("俑匠", custom, catalog), null);
});

test("role-names：现名优先于旧名字，空的和写错的旧名字不算", () => {
  const a = { id: "a", name: "甲", formerNames: ["乙", " Old "] };
  const b = { id: "b", name: "乙", en: "Beta" };
  assert.equal(findRoleByName("乙", [a, b]).id, "b", "b is called that now, wherever it stands");
  assert.equal(findRoleByName("乙", [a]).id, "a");
  assert.equal(findRoleByName("old", [b, a]).id, "a");
  assert.equal(findRoleByName(" BETA ", [a, b]).id, "b");
  for (const nothing of ["", "  ", null, undefined]) {
    assert.equal(findRoleByName(nothing, [a, { id: "", name: "" }]), null);
    assert.equal(isRoleNamed({ id: "c", name: "", formerNames: [""] }, nothing), false);
  }
  assert.equal(findRoleByName("甲", undefined), null);
  assert.equal(findRoleByName("乙", [{ id: "d", name: "丁", formerNames: "乙" }]), null, "not a list");

  assert.ok(isRoleNamed(a, "甲") && isRoleNamed(a, "乙") && !isRoleNamed(b, "甲"));
  assert.deepEqual(roleNamesOf(a), ["甲", "a", "乙", "old"]);

  const index = indexRolesByName([a, b, { id: "e", name: "甲" }]);
  assert.deepEqual(["甲", "乙", "a", "e"].map((name) => index.get(name)?.id), ["a", "b", "a", "e"]);
  assert.equal(indexRolesByName([a]).get("乙").id, "a");
  assert.equal(indexRolesByName(undefined).size, 0);
});
