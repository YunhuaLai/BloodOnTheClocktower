// 真的导入一次（scripts/manage-official-json.js import），在一份很小的临时资料库里：只有一个已有角色和术语表。
// 资料库的位置在加载时就定了，所以放在子进程里跑，仓库里的 YAML 不会被碰到。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const yaml = require("js-yaml");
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
