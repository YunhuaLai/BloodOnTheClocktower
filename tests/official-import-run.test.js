// 真的导入一次（scripts/manage-official-json.js import），在一份很小的临时资料库里：只有一个已有角色和术语表。
// 资料库的位置在加载时就定了，所以放在子进程里跑，仓库里的 YAML 不会被碰到。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const yaml = require("js-yaml");
const { makeSourceAbilityHash } = require("../scripts/lib/ability-review");
const { removeTempDirectory } = require("./fixtures/temp-directory");

const ROOT = path.resolve(__dirname, "..");
const LIBRARY_DIR = path.join(ROOT, "backend", "data", "library");
const EXISTING_ROLE_FILE = "r110-俑匠.yaml";
const existingRole = yaml.load(fs.readFileSync(path.join(LIBRARY_DIR, "roles", EXISTING_ROLE_FILE), "utf8"));

function makeWorkspace(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-import-"));
  t.after(() => removeTempDirectory(directory));
  const library = path.join(directory, "library");
  fs.mkdirSync(path.join(library, "roles"), { recursive: true });
  fs.mkdirSync(path.join(library, "scripts"));
  fs.copyFileSync(path.join(LIBRARY_DIR, "roles", EXISTING_ROLE_FILE), path.join(library, "roles", EXISTING_ROLE_FILE));
  fs.copyFileSync(path.join(LIBRARY_DIR, "terms.yaml"), path.join(library, "terms.yaml"));
  return { directory, library };
}

function writeOfficialJson(directory, meta = {}) {
  const role = (fields) => ({ edition: "custom", image: "", flavor: "", setup: 0, reminders: [], remindersGlobal: [], firstNightReminder: "", otherNightReminder: "", ...fields });
  const entries = [
    { id: "_meta", name: " 导入测试板 ", author: "青衫", logo: "", description: "", ...meta },
    // 集石旧文件里的写法：名字后面带一个空格。资料库里已经有这个角色（名字不带空格）。
    role({ id: "old-export-id", name: `${existingRole.name} `, team: existingRole.type, ability: existingRole.ability, firstNight: 2, otherNight: 1 }),
    role({ id: "newcomer", name: " 新来的人", team: "townsfolk", ability: "每个夜晚*，你要选择一名玩家：你得知他的阵营。", firstNight: 1, otherNight: 2 }),
  ];
  const filePath = path.join(directory, "official.json");
  fs.writeFileSync(filePath, JSON.stringify(entries));
  return filePath;
}

function runImport(library, filePath) {
  const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "manage-official-json.js"), "import", filePath], {
    cwd: ROOT,
    env: { ...process.env, BOTC_LIBRARY_DIR: library },
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const readAll = (library, kind) =>
  fs.readdirSync(path.join(library, kind)).sort().map((fileName) => ({ fileName, data: yaml.load(fs.readFileSync(path.join(library, kind, fileName), "utf8")) }));

test("an import writes the script, reuses a character whose name only differs by a space, and creates the new one", (t) => {
  const { directory, library } = makeWorkspace(t);
  const run = runImport(library, writeOfficialJson(directory));
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /导入成功：1/);
  assert.doesNotMatch(run.output, /导入失败/);

  const roles = readAll(library, "roles");
  assert.deepEqual(roles.map(({ fileName }) => fileName), [EXISTING_ROLE_FILE, "r111-新来的人.yaml"]);
  assert.deepEqual(roles.map(({ data }) => [data.id, data.name]), [["r110", existingRole.name], ["r111", "新来的人"]]);
  assert.ok(roles[1].data.abilityData, "the new character gets its note structure");

  const scripts = readAll(library, "scripts");
  assert.deepEqual(scripts.map(({ fileName }) => fileName), ["s001-导入测试板.yaml"]);
  const script = scripts[0].data;
  assert.equal(script.name, "导入测试板");
  assert.equal(script.status, "draft");
  assert.deepEqual(script.roleIds, ["r110", "r111"]);
  // The order comes from the file's firstNight / otherNight numbers.
  assert.deepEqual(script.nightOrder, { first: ["r111", "r110"], other: ["r110", "r111"] });
  assert.deepEqual([script.level, script.tags], ["民间自定义剧本", ["民间剧本"]]);
  assert.doesNotMatch(JSON.stringify([script.text, script.detail]), /这里填写/, "no introduction in the file: none is made up");

  // 仓库里的资料库没有被这次导入碰到。
  assert.equal(fs.existsSync(path.join(LIBRARY_DIR, "roles", "r111-新来的人.yaml")), false);
});

test("importing the same file again adds nothing and keeps the labels a person may have set", (t) => {
  const { directory, library } = makeWorkspace(t);
  assert.equal(runImport(library, writeOfficialJson(directory)).status, 0);
  const before = readAll(library, "roles").map(({ fileName }) => fileName);

  // 作者一栏换成像官方的名字：已有的分级和标签是人填的，不跟着变。
  const run = runImport(library, writeOfficialJson(directory, { author: "Steven Medway" }));
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /新角色：0；复用角色：2/);
  assert.deepEqual(readAll(library, "roles").map(({ fileName }) => fileName), before);

  const scripts = readAll(library, "scripts");
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].data.author, "Steven Medway");
  assert.deepEqual([scripts[0].data.level, scripts[0].data.tags], ["民间自定义剧本", ["民间剧本"]]);
});

test("a file that still has the name a character used to have reuses it, and does not give it back that name", (t) => {
  const { directory, library } = makeWorkspace(t);
  const rolePath = path.join(library, "roles", EXISTING_ROLE_FILE);
  fs.writeFileSync(rolePath, yaml.dump({ ...existingRole, name: "新俑匠", formerNames: [existingRole.name] }));

  const run = runImport(library, writeOfficialJson(directory));
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /新角色：1；复用角色：1/);
  const roles = readAll(library, "roles").map(({ data }) => data);
  assert.deepEqual(roles.map(({ id, name }) => [id, name]).sort(), [["r110", "新俑匠"], ["r111", "新来的人"]]);
  assert.deepEqual(roles.find(({ id }) => id === "r110").formerNames, [existingRole.name]);
});

// 库里已有的角色：能力是核对过的，提醒和标记有的是人写的，民间剧本的 JSON 里常常是旧文字，或者干脆没写。
const importEntries = (workspace, name, entries) => {
  const filePath = path.join(workspace.directory, `${name}.json`);
  fs.writeFileSync(filePath, JSON.stringify([{ id: "_meta", name, author: "青衫" }, ...entries]));
  const run = runImport(workspace.library, filePath);
  assert.equal(run.status, 0, run.output);
  return run.output;
};
const readRole = (library, name) => readAll(library, "roles").find(({ data }) => data.name === name)?.data;

test("a character the library has is left as it is, and a different ability text is listed", (t) => {
  const workspace = makeWorkspace(t);
  const rolePath = path.join(workspace.library, "roles", EXISTING_ROLE_FILE);
  const before = fs.readFileSync(rolePath, "utf8");
  const oldAbility = existingRole.ability.replace("只会死于处决", "只能死于处决");
  assert.notEqual(oldAbility, existingRole.ability);

  const output = importEntries(workspace, "旧文字板", [{
    id: "9_meta", name: existingRole.name, team: existingRole.type, ability: oldAbility, edition: "别的版本", image: "https://example.com/old.png",
    setup: 1, reminders: ["别的标记"], remindersGlobal: ["别的全局标记"], firstNightReminder: "别的首夜提醒。", otherNightReminder: "别的提醒。",
  }]);

  assert.equal(fs.readFileSync(rolePath, "utf8"), before, "the file is not even written again");
  assert.deepEqual(readAll(workspace.library, "scripts")[0].data.roleIds, ["r110"]);
  assert.match(output, /角色能力和本站不同，保留了本站的.*：1/);
  assert.ok(output.includes(`- r110 ${existingRole.name}\n  本站：${existingRole.ability}\n  JSON：${oldAbility}\n  剧本：旧文字板\n`), output);
});

test("what a file leaves out is not cleared, and a missing star in 「每个夜晚*」 is a different text", (t) => {
  const workspace = makeWorkspace(t);
  const ability = "每个夜晚*，你要选择一名玩家：你得知他的阵营。";
  const complete = { id: "a", name: "新来的人", team: "townsfolk", ability, image: "https://example.com/a.png", flavor: "你好。", setup: 1, reminders: ["已得知"], otherNightReminder: "唤醒新来的人。" };
  const first = importEntries(workspace, "第一个板", [complete]);
  assert.doesNotMatch(first, /JSON：/, "a character this import made has nothing to differ from");
  const created = readRole(workspace.library, "新来的人");

  // 首夜提醒库里空着，但它是跟着另一种能力写的，不补。
  const output = importEntries(workspace, "第二个板", [{ id: "b", name: "新来的人", team: "townsfolk", ability: ability.replace("*", ""), firstNightReminder: "唤醒他。" }]);
  assert.deepEqual(readRole(workspace.library, "新来的人"), created);
  assert.match(output, /JSON：每个夜晚，你要选择一名玩家/);

  const punctuation = importEntries(workspace, "第三个板", [{ id: "c", name: "新来的人", team: "townsfolk", ability: "<b>每个夜晚＊</b>, 你要选择一名玩家: 你得知「他」的阵营" }]);
  assert.doesNotMatch(punctuation, /JSON：/, "only the punctuation differs");
});

test("numbers with a sign and names in angle brackets are part of the text", (t) => {
  const workspace = makeWorkspace(t);
  const entry = { id: "a", name: "新来的人", team: "townsfolk", ability: "在你的首个夜晚，你会得知一名玩家的角色与阵营，你拥有<吸盘触手>。[+1或-1外来者]" };
  importEntries(workspace, "第一个板", [entry]);

  for (const [from, to] of [["+1", "1"], ["-1", "1"], ["吸盘触手", "外附虫脑"]]) {
    const ability = entry.ability.replace(from, to);
    const output = importEntries(workspace, `${from}改了的板`, [{ ...entry, ability, remindersGlobal: ["别的标记"] }]);
    assert.ok(output.includes(`JSON：${ability}`), output);
  }
  assert.deepEqual([readRole(workspace.library, "新来的人").ability, readRole(workspace.library, "新来的人").remindersGlobal], [entry.ability, []]);
});

test("empty fields are filled in when the ability is the same, except the reminders of a reviewed character", (t) => {
  const workspace = makeWorkspace(t);
  const entry = { id: "a", name: "新来的人", team: "townsfolk", ability: "每个夜晚*，你要选择一名玩家：你得知他的阵营。", reminders: ["已得知"] };
  importEntries(workspace, "第一个板", [entry]);
  const created = readRole(workspace.library, "新来的人");
  created.abilityData.interactionSchema.result.fields[0].told = true;
  fs.writeFileSync(path.join(workspace.library, "roles", "r111-新来的人.yaml"), yaml.dump(created));
  const additions = { image: "https://example.com/a.png", flavor: "你好。", otherNightReminder: "唤醒他。" };

  importEntries(workspace, "第二个板", [
    // 同一个角色写了两遍，各多一样：都补上。
    { ...entry, image: additions.image, id: "b", reminders: ["别的标记"] },
    { ...entry, ...additions, image: "", id: "b", reminders: ["别的标记"] },
    { id: "c", name: existingRole.name, team: existingRole.type, ability: existingRole.ability, flavor: "泥土做的人。", firstNightReminder: "别的首夜提醒。" },
  ]);

  const { abilityData, ...filled } = readRole(workspace.library, "新来的人");
  const { abilityData: createdAbilityData, ...rest } = created;
  assert.deepEqual(filled, { ...rest, ...additions }, "the reminder token that was there stays");
  // 笔记结构原样留着（人工标的 told 也在），只有原文的校验值跟着提醒变。
  const { sourceHash, ...source } = abilityData.sourceAbility;
  const { sourceHash: createdHash, ...createdSource } = createdAbilityData.sourceAbility;
  assert.notEqual(sourceHash, createdHash);
  assert.equal(sourceHash, makeSourceAbilityHash(filled));
  assert.deepEqual({ ...abilityData, sourceAbility: source }, { ...createdAbilityData, sourceAbility: createdSource });
  assert.equal(abilityData.interactionSchema.result.fields[0].told, true);
  assert.deepEqual(readRole(workspace.library, existingRole.name), { ...existingRole, flavor: "泥土做的人。" });
});

const fabled = (id, ability) => ({ id, name: "活跃", team: "fabled", ability });
const fabledRule = (id, ability) => ({ id, name: "活跃", team: "a jinxed", ability });
const fabledRoles = (library) => readAll(library, "roles").map(({ data }) => data).filter(({ name }) => name === "活跃");

test("a fabled character's rule that is written as a jinx is joined to his ability, and the next import finds him", (t) => {
  const workspace = makeWorkspace(t);
  // 文件里把他写了两遍，还是一个角色。
  const entries = [fabled("a", "活跃的玩家可以提名。"), fabled("a2", "活跃的玩家可以提名。"), fabledRule("b", "死亡的玩家不算活跃。")];
  importEntries(workspace, "第一个板", entries);
  const [role, ...others] = fabledRoles(workspace.library);
  assert.deepEqual(others, []);
  assert.equal(role.ability, "活跃的玩家可以提名。死亡的玩家不算活跃。");
  assert.equal(fs.existsSync(path.join(workspace.library, "jinxes", "j001-活跃.yaml")), false);

  const output = importEntries(workspace, "第二个板", entries);
  assert.deepEqual(fabledRoles(workspace.library), [role]);
  assert.deepEqual(readAll(workspace.library, "scripts")[1].data.fabledIds, [role.id]);
  assert.doesNotMatch(output, /JSON：/);
});

test("the rule goes to the character in its own file, not to one the library has by the same name", (t) => {
  const workspace = makeWorkspace(t);
  importEntries(workspace, "第一个板", [fabled("a", "活跃的玩家可以提名。")]);
  const [library] = fabledRoles(workspace.library);

  importEntries(workspace, "第二个板", [fabled("c", "存活的玩家，以及还没有用掉投票标记的死亡玩家，都算。"), fabledRule("d", "旅行者始终活跃。")]);
  const [kept, added, ...others] = fabledRoles(workspace.library);
  assert.deepEqual(kept, library);
  assert.equal(added.ability, "存活的玩家，以及还没有用掉投票标记的死亡玩家，都算。旅行者始终活跃。");
  assert.match(added.abilityData.reviewReason, /同名同类型角色/, "a person still has to look at the two");
  assert.deepEqual(others, []);
  assert.deepEqual(readAll(workspace.library, "scripts")[1].data.fabledIds, [added.id]);

  // 文件里只有相克、没有这个角色：用库里的，不往他的能力后面接。
  const output = importEntries(workspace, "第三个板", [fabledRule("e", "死亡的玩家不算活跃。")]);
  assert.deepEqual(fabledRoles(workspace.library), [library, added]);
  assert.deepEqual(readAll(workspace.library, "scripts")[2].data.fabledIds, [library.id]);
  assert.match(output, /JSON：死亡的玩家不算活跃。/);
});

test("a rule is not joined to a character by the same name who is not fabled", (t) => {
  const workspace = makeWorkspace(t);
  const ability = "每个夜晚，你会得知一名玩家的阵营。";
  importEntries(workspace, "镇民板", [{ id: "a", name: "巫女", team: "townsfolk", ability }, { id: "b", name: "巫女", team: "a jinxed", ability: "仪式每局一次。" }]);

  assert.equal(readRole(workspace.library, "巫女").ability, ability);
  assert.deepEqual(readAll(workspace.library, "jinxes").map(({ data }) => [data.name, data.rule]), [["巫女", "仪式每局一次。"]]);
});
