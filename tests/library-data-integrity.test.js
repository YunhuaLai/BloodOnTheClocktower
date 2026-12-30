// 资料库数据的几条底线（2026-12 全站审阅后定下的）。读的是 YAML，和构建走同一条路；不读 dist/，那可能是上一次构建留下的。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { augmentEncyclopedia } = require("../backend/data/catalog");
const { buildCatalogData, buildDetailsData, buildRelated } = require("../backend/data/catalog-payloads");
const { buildBootstrapData, buildHomeData } = require("../backend/data/catalog-summaries");
const { TEMPLATE_IDS, loadLibraryDataAsync, loadLibraryWithTemplates } = require("../backend/data/library");
const { findRepeatedJinxes, isHouseRule } = require("../scripts/lib/jinx-utils");
const { afterRename } = require("./fixtures/renamed-role.js");

const LIBRARY_DIR = path.resolve(__dirname, "../backend/data/library");
const countYamlFiles = (directory) =>
  fs.readdirSync(path.join(LIBRARY_DIR, directory)).filter((name) => [".yaml", ".yml"].includes(path.extname(name))).length;

const { data: source, templates } = loadLibraryWithTemplates();
// What `npm run build` compiles (scripts/build-library-data.js): the async loader, then augmentEncyclopedia.
let compiling;
const compile = () => (compiling ||= loadLibraryDataAsync().then(augmentEncyclopedia));
const isPublished = (script) => (script.status || "published") === "published";

test("the templates are files to copy: not entries, not counted, on no page", async () => {
  assert.deepEqual(templates.roles.map(({ id }) => id), [TEMPLATE_IDS.roles]);
  assert.deepEqual(templates.scripts.map(({ id }) => id), [TEMPLATE_IDS.scripts]);
  // The template is the only file each folder leaves out.
  assert.equal(source.roles.length, countYamlFiles("roles") - 1);
  assert.equal(source.scripts.length, countYamlFiles("scripts") - 1);

  const data = await compile();
  const templateIds = new Set(Object.values(TEMPLATE_IDS));
  for (const items of [source.roles, source.scripts, source.roleAbilities, data.roles, data.scripts]) {
    assert.deepEqual(items.filter(({ id }) => templateIds.has(id)), []);
  }

  // Every file the build writes: none of them names a template, as an entry or as a reference.
  const home = buildHomeData(data);
  const payloads = { home, catalog: buildCatalogData(data), details: buildDetailsData(data), bootstrap: buildBootstrapData(data), encyclopedia: data };
  for (const [name, payload] of Object.entries(payloads)) {
    assert.equal(/"(?:r000|s000)"/.test(JSON.stringify(payload)), false, `${name}.json mentions a template`);
  }

  assert.equal(home.counts.scripts, countYamlFiles("scripts") - 1);
  assert.equal(home.counts.roles, countYamlFiles("roles") - 1 - source.roles.filter((role) => role.quarantined).length);
});

test("a published script can be run: a night order for both kinds of night, and at least 5 characters", () => {
  const published = source.scripts.filter(isPublished);
  assert.ok(published.length > 50, "the published scripts are read");

  const unfinished = published
    .filter((script) => !((script.roleIds || []).length >= 5 && script.nightOrder?.first?.length && script.nightOrder?.other?.length))
    .map((script) => `${script.id} ${script.name}`);
  assert.deepEqual(unfinished, []);
});

test("travellers are 流放: that is the term's name, 放逐 only finds it", async () => {
  assert.deepEqual(source.terms.filter((term) => String(term.name).trim() === "放逐").map((term) => term.id), []);
  const exile = source.terms.find((term) => term.id === "exile");
  assert.equal(exile.name, "流放");
  assert.ok(exile.aliases.includes("放逐"));

  const data = await compile();
  assert.equal(data.terms.find((term) => term.id === "exile").name, "流放", "the build's replacements leave the name alone");
});

test("「每个夜晚*」 on a character is the term 其他夜晚; a night without the star is not", async () => {
  const otherNight = source.terms.find((term) => term.id === "other-night");
  assert.ok(otherNight.aliases.includes("每个夜晚*"));
  assert.deepEqual(otherNight.aliases.filter((alias) => ["每个夜晚", "每晚"].includes(alias)), [], "without its star it is every night");

  // The terms a character's page links, worked out the way GET /api/roles/<id> does.
  const data = await compile();
  const indexes = {
    rolesById: new Map(data.roles.map((role) => [role.id, role])),
    scriptsById: new Map(data.scripts.map((script) => [script.id, script])),
  };
  const termsOf = (roleId) => buildRelated("roles", indexes.rolesById.get(roleId), data, indexes).terms.map((term) => term.id);
  assert.match(indexes.rolesById.get("r021").ability, /^每个夜晚\*，/, "小恶魔");
  assert.ok(termsOf("r021").includes("other-night"));
  assert.match(indexes.rolesById.get("r1271").ability, /流放/, "禁咒巫女");
  assert.ok(termsOf("r1271").includes("exile"));
});

test("no name has a space before or after it", () => {
  const padded = [];
  const check = (kind, item, field, value) => {
    if (typeof value === "string" && value !== value.trim()) {
      padded.push(`${kind} ${item.id} ${field}「${value}」`);
    }
  };

  source.roles.forEach((role) => ["name", "en", "englishName"].forEach((field) => check("role", role, field, role[field])));
  source.roles.forEach((role) => (role.formerNames || []).forEach((name) => check("role", role, "formerNames", name)));
  source.scripts.forEach((script) =>
    ["name", "en", "englishName", "author"].forEach((field) => check("script", script, field, script[field])));
  source.terms.forEach((term) => [term.name, ...(term.aliases || [])].forEach((name) => check("term", term, "name", name)));
  // A jinx names its characters too: 「战车 」 there no longer equalled the character's name.
  source.jinxes.forEach((jinx) => [jinx.name, ...(jinx.roleNames || [])].forEach((name) => check("jinx", jinx, "name", name)));

  assert.deepEqual(padded, []);
});

test("the same characters have one jinx between them", () => {
  assert.deepEqual(findRepeatedJinxes(source.jinxes).map((pair) => pair.map(({ id }) => id)), [], "the same rule twice");

  // 房规只在自己的板子显示，不同的板子可以各有一条。
  const jinxes = source.jinxes.filter((jinx) => !isHouseRule(jinx));
  assert.ok(jinxes.length > 250, "the jinxes are read");

  const byCharacters = new Map();
  for (const jinx of jinxes) {
    const ids = [...new Set(jinx.roleIds || [])].sort();
    if (ids.length >= 2) {
      byCharacters.set(ids.join("&"), [...(byCharacters.get(ids.join("&")) || []), jinx.id]);
    }
  }

  assert.deepEqual([...byCharacters.values()].filter((ids) => ids.length > 1), []);

  // 驱魔人 & 暴乱以前有互相矛盾的两条（j119、j317），现在是官方现行的那一条。
  const exorcistAndRiot = source.jinxes.filter((jinx) => ["r026", "r929"].every((id) => (jinx.roleIds || []).includes(id)));
  assert.deepEqual(exorcistAndRiot.map(({ id, rule }) => [id, rule]), [["j317", "如果暴乱提名并处决了驱魔人上个夜晚选择的那名玩家，善良阵营获胜。"]]);
});

// 记录里写的是角色的名字，不是编号。认的时候先找本局能用的角色，再找全库；每一步都是现名优先，然后才是以前叫过的
// （formerNames）。规则在 frontend/scripts/deduction/role-names.js 和 observations.js 的 createRoleFinder，这里直接用它们。
// 所以不同的板子可以有同名的角色，同一个板子里不行：排在后面的那个永远找不到，说书人记下的「2、3 号里有战车」
// 会指向另一个角色，玩家的真话就被当成假话。给角色改名（包括改错别字）前先跑这一条。
async function searchOf(script, data) {
  const { createRoleFinder } = await import("../frontend/scripts/deduction/observations.js");
  return createRoleFinder({ scriptId: script.id, travellerRoleIds: script.travellerIds || [] }, data);
}

async function findLost(data) {
  const rolesById = new Map(data.roles.map((role) => [role.id, role]));
  const lost = [];

  for (const script of data.scripts.filter(isPublished)) {
    const findRole = await searchOf(script, data);
    for (const id of [...(script.roleIds || []), ...(script.travellerIds || []), ...(script.fabledIds || [])]) {
      const role = rolesById.get(id);
      assert.ok(role, `${script.id} lists ${id}, which is not a character`);
      for (const name of [role.name, ...(role.formerNames || [])]) {
        const found = findRole(name);
        if (found?.id !== id) {
          lost.push(`${script.id} ${script.name}：「${name}」是 ${id}，认成了 ${found?.id}`);
        }
      }
    }
  }

  return lost;
}

test("a character on a published script is the one its name finds there, by the names it used to have too", async () => {
  const data = await compile();
  assert.deepEqual(await findLost(data), []);

  // A character may be given the name of one on another script, as long as the old name is kept.
  const renamed = { ...data, roles: afterRename(data.roles) };
  assert.deepEqual(renamed.roles.filter((role) => role.formerNames?.includes("共情着")).map(({ id }) => id), ["r4127"]);
  assert.deepEqual(await findLost(renamed), []);

  // On the same script it may not: whoever comes later is never found.
  const { roleIds } = data.scripts.find(({ id }) => id === "s033");
  const [first, second] = data.roles.filter(({ id }) => roleIds.includes(id));
  const twice = { ...data, roles: data.roles.map((role) => (role === second ? { ...role, name: first.name } : role)) };
  assert.ok((await findLost(twice)).includes(`s033 三神谜题：「${first.name}」是 ${second.id}，认成了 ${first.id}`));
});

test("characters that share a name are told apart by the script being played", async () => {
  const compiled = await compile();
  const data = { ...compiled, roles: afterRename(compiled.roles) };
  const scriptOf = (id) => data.scripts.find((script) => script.id === id);
  const found = async (scriptId, name) => (await searchOf(scriptOf(scriptId), data))(name)?.id;

  // Each of these used to find the character of the same name that comes first in the library.
  assert.equal(await found("s033", "战车"), "r280");
  assert.equal(await found("s045", "俑匠"), "r4131");
  assert.equal(await found("s037", "共情者"), "r4127");
  assert.equal(await found("s037", "共情着"), "r4127");
  // On a script without it, the name is still found, the first one in the library.
  assert.equal(await found("s001", "共情者"), "r005");
  assert.equal(await found("s001", "战车"), "r1037");
});

test("改过名的板子：旧名字都写进了 formerNames，首页也带着；没有和别的板子重的", () => {
  // en 里有汉字又不是现在的名字，就是改名时留下的旧名。
  const unlisted = source.scripts.filter(({ name, en, formerNames }) => /\p{Script=Han}/u.test(en || "") && en !== name && !formerNames?.includes(en));
  assert.deepEqual(unlisted.map(({ id, name, en }) => [id, name, en]), [], "写进 formerNames，不然首页还显示旧名字");

  const names = source.scripts.flatMap(({ name, formerNames = [] }) => [name, ...formerNames]);
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), []);

  const { renamedScripts } = buildHomeData(source);
  assert.deepEqual(renamedScripts.find(({ id }) => id === "s402"), { id: "s402", name: "果帝登基", formerNames: ["果皇登基-刘中奇", "果皇登基"] });
  assert.deepEqual(renamedScripts.find(({ id }) => id === "s353")?.formerNames, ["奥法集会-Ember"]);
});
