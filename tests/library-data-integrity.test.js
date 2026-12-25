// 资料库数据的几条底线（2026-12 全站审阅后定下的）。读的是 YAML，和构建走同一条路；不读 dist/，那可能是上一次构建留下的。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { augmentEncyclopedia } = require("../backend/data/catalog");
const { buildCatalogData, buildDetailsData, buildRelated } = require("../backend/data/catalog-payloads");
const { buildBootstrapData, buildHomeData } = require("../backend/data/catalog-summaries");
const { TEMPLATE_IDS, loadLibraryDataAsync, loadLibraryWithTemplates } = require("../backend/data/library");
const { makeJinxConflictKey } = require("../scripts/lib/jinx-utils");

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
  source.scripts.forEach((script) =>
    ["name", "en", "englishName", "author"].forEach((field) => check("script", script, field, script[field])));
  source.terms.forEach((term) => [term.name, ...(term.aliases || [])].forEach((name) => check("term", term, "name", name)));
  // A jinx names its characters too: 「战车 」 there no longer equalled the character's name.
  source.jinxes.forEach((jinx) => [jinx.name, ...(jinx.roleNames || [])].forEach((name) => check("jinx", jinx, "name", name)));

  assert.deepEqual(padded, []);
});

test("the same characters have one jinx between them", () => {
  const keys = source.jinxes.map(makeJinxConflictKey).filter(Boolean);
  assert.ok(keys.length > 250, "the jinxes are read");
  assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), [], "the same rule twice");

  const byCharacters = new Map();
  for (const jinx of source.jinxes) {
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

// 推理按名字找角色时在整个资料库里找、取第一个（frontend/scripts/deduction/observations.js 的 getRoleByName：
// 名字、en、englishName、id 去掉首尾空格并转小写后相等）。两个角色同名时，排在后面的那个永远找不到：
// 说书人记下的「2、3 号里有共情者」会指向别的板子里的同名角色，玩家的真话就被当成假话。
// 所以已上架板子里的角色，按名字要能找回它自己；给角色改名（包括改错别字）前先跑这一条。
// 下面是在这条测试之前就已经找不回自己的，修好一个就从这里删掉一个。
const FOUND_UNDER_ANOTHER_ROLE = new Map([
  ["r280", "r1037"], // s033 三神谜题的「战车」和 r1037「战车」同名（两个不同的角色）
  ["r4131", "r110"], // s045 言出法随的「俑匠」和 r110「俑匠」同名（同一个角色的两份）
]);

test("a character on a published script is the one its name finds", async () => {
  const data = await compile();
  const normalize = (value) => String(value || "").trim().toLowerCase();
  const firstNamed = new Map();
  for (const role of data.roles) {
    for (const value of [role.name, role.en, role.englishName, role.id]) {
      const key = normalize(value);
      if (key && !firstNamed.has(key)) {
        firstNamed.set(key, role.id);
      }
    }
  }

  const rolesById = new Map(data.roles.map((role) => [role.id, role]));
  const lost = new Map();
  for (const script of data.scripts.filter(isPublished)) {
    for (const id of [...(script.roleIds || []), ...(script.travellerIds || []), ...(script.fabledIds || [])]) {
      const role = rolesById.get(id);
      assert.ok(role, `${script.id} lists ${id}, which is not a character`);
      const found = firstNamed.get(normalize(role.name));
      if (found !== id) {
        lost.set(id, found);
      }
    }
  }

  assert.ok(rolesById.size > 3000 && firstNamed.get("共情者") === "r005", "the whole library is searched");
  assert.deepEqual(
    [...lost].sort(),
    [...FOUND_UNDER_ANOTHER_ROLE].sort(),
    "新出现的：这个角色和排在它前面的角色同名了；少了的：已经修好，把它从 FOUND_UNDER_ANOTHER_ROLE 里删掉",
  );
});
