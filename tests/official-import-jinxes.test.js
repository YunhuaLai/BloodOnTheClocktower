// 导入剧本 JSON 时怎么处理相克规则：库里已有的文字是核对过的，JSON 里常常是旧版，不能被冲掉。
// 和 official-import-run.test.js 一样，在子进程里对一份临时资料库真的导入一次，不碰仓库里的 YAML。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const yaml = require("js-yaml");
const { removeTempDirectory } = require("./fixtures/temp-directory");

const ROOT = path.resolve(__dirname, "..");
const TERMS_FILE = path.join(ROOT, "backend", "data", "library", "terms.yaml");

const ROLES = [
  { id: "r001", name: "帽匠", type: "outsider", ability: "如果你死亡，爪牙和恶魔玩家可以选择变成新的爪牙和恶魔角色。" },
  { id: "r002", name: "召唤师", type: "minion", ability: "你会得知三个伪装。在第三个夜晚，你要选择一名玩家变成恶魔。" },
  { id: "r003", name: "祖母", type: "townsfolk", ability: "在你的首个夜晚，你会得知一名善良玩家和他的角色。" },
  { id: "r004", name: "暴乱", type: "demon", ability: "在第三天，被提名的玩家立即死亡，并且要再次提名。" },
  { id: "r005", name: "私货商人", type: "fabled", ability: "这个剧本有自制的角色或规则。" },
];
const CURRENT_RULE = "如果帽匠死亡，召唤师可以重新选择伪装。";
const OLD_RULE = "召唤师和帽匠不能同时在场。";

const jinx = (fields) => ({
  kind: "jinx",
  unresolvedRoleNames: [],
  audience: "both",
  sourceScriptIds: [],
  source: { officialId: "28_meta", officialTeam: "a jinxed", edition: "custom", image: "" },
  ...fields,
});
const OFFICIAL_JINX = jinx({ id: "j001", name: "帽匠&召唤师", roleIds: ["r001", "r002"], roleNames: ["帽匠", "召唤师"], rule: CURRENT_RULE });

function makeWorkspace(t, jinxes = [OFFICIAL_JINX], roles = ROLES) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-import-jinxes-"));
  t.after(() => removeTempDirectory(directory));
  const library = path.join(directory, "library");
  const input = path.join(directory, "input");
  ["roles", "scripts", "jinxes"].forEach((kind) => fs.mkdirSync(path.join(library, kind), { recursive: true }));
  fs.mkdirSync(input);
  fs.copyFileSync(TERMS_FILE, path.join(library, "terms.yaml"));
  const write = (kind, item) => fs.writeFileSync(path.join(library, kind, `${item.id}-${item.name}.yaml`), yaml.dump(item));
  roles.forEach((role) => write("roles", role));
  jinxes.forEach((item) => write("jinxes", item));
  return { library, input };
}

function writeScript(input, name, jinxes, roles = ROLES) {
  const entries = [
    { id: "_meta", name, author: "青衫", logo: "", description: "" },
    ...roles.map((role) => ({ id: `x-${role.id}`, name: role.name, team: role.type, ability: role.ability })),
    ...jinxes.map((item) => ({ team: "a jinxed", edition: "custom", image: "", ...item })),
  ];
  fs.writeFileSync(path.join(input, `${name}.json`), JSON.stringify(entries));
}

function runImport({ library, input }) {
  const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "manage-official-json.js"), "import", input], {
    cwd: ROOT,
    env: { ...process.env, BOTC_LIBRARY_DIR: library },
    encoding: "utf8",
  });
  const output = `${result.stdout}${result.stderr}`;
  assert.equal(result.status, 0, output);
  return output;
}

const readJinxes = ({ library }) =>
  fs.readdirSync(path.join(library, "jinxes")).sort().map((fileName) => yaml.load(fs.readFileSync(path.join(library, "jinxes", fileName), "utf8")));

test("an old text in the file does not replace the library's jinx, and the import lists both texts", (t) => {
  const workspace = makeWorkspace(t);
  writeScript(workspace.input, "旧文字板", [{ id: "9_meta", name: "帽匠&召唤师", ability: OLD_RULE }]);
  const output = runImport(workspace);

  // 只多记一个来源剧本，别的（包括编号）都不动。
  assert.deepEqual(readJinxes(workspace), [{ ...OFFICIAL_JINX, sourceScriptIds: ["s001"] }]);
  assert.match(output, /新相克：0；已有相克：1；文字不同：1/);
  assert.ok(output.includes("j001 帽匠&召唤师"), output);
  assert.ok(output.includes(`本站：${CURRENT_RULE}`), output);
  assert.ok(output.includes(`JSON：${OLD_RULE}`), output);
  assert.ok(output.includes("剧本：旧文字板"), output);
});

test("the same two characters in the other order are the same jinx", (t) => {
  const workspace = makeWorkspace(t);
  writeScript(workspace.input, "倒着写的板", [{ id: "9_meta", name: "召唤师&帽匠", ability: OLD_RULE }]);
  const output = runImport(workspace);

  assert.deepEqual(readJinxes(workspace), [{ ...OFFICIAL_JINX, sourceScriptIds: ["s001"] }]);
  assert.ok(output.includes("j001 帽匠&召唤师（JSON 里叫「召唤师&帽匠」）"), output);
  assert.ok(output.includes(`JSON：${OLD_RULE}`), output);
});

test("a name the import cannot find still matches the jinx a person has linked by hand, in either order", (t) => {
  // 库里 j128、j302 就是这样：相克里写「半吸血鬼」，角色叫「半吸血鬼 ¶」，编号是人补上的。
  const linked = jinx({ id: "j001", name: "老奶奶&暴乱", roleIds: ["r003", "r004"], roleNames: ["祖母", "暴乱"], rule: CURRENT_RULE });

  for (const name of ["老奶奶&暴乱", "暴乱&老奶奶"]) {
    const workspace = makeWorkspace(t, [linked]);
    writeScript(workspace.input, "叫法不同的板", [{ id: "9_meta", name, ability: OLD_RULE }]);
    runImport(workspace);
    assert.deepEqual(readJinxes(workspace), [{ ...linked, sourceScriptIds: ["s001"] }], name);
  }
});

test("a jinx whose character was unknown gets the link once the character is found, and an empty text is filled in", (t) => {
  const unlinked = jinx({ id: "j001", name: "祖母&暴乱", roleIds: ["r003"], roleNames: ["祖母"], unresolvedRoleNames: ["暴乱"], rule: "" });
  const workspace = makeWorkspace(t, [unlinked]);
  writeScript(workspace.input, "补全的板", [{ id: "9_meta", name: "祖母&暴乱", ability: OLD_RULE }]);
  const output = runImport(workspace);

  assert.deepEqual(readJinxes(workspace), [
    { ...unlinked, roleIds: ["r003", "r004"], roleNames: ["祖母", "暴乱"], unresolvedRoleNames: [], rule: OLD_RULE, sourceScriptIds: ["s001"] },
  ]);
  assert.match(output, /已有相克：1；文字不同：0/);
});

test("a note about one character is matched by its id, not by the character alone", (t) => {
  const note = jinx({ id: "j001", name: "偏轨启示：祖母", roleIds: ["r003"], roleNames: ["祖母"], rule: CURRENT_RULE });
  const workspace = makeWorkspace(t, [note]);
  writeScript(workspace.input, "说明板", [
    { id: "28_meta", name: "偏轨启示:祖母", ability: OLD_RULE },
    { id: "9_meta", name: "另一条说明：祖母", ability: "孙子是说书人选的。" },
  ]);
  runImport(workspace);

  assert.deepEqual(readJinxes(workspace).map(({ id, name, rule }) => [id, name, rule]), [
    ["j001", "偏轨启示：祖母", CURRENT_RULE],
    ["j002", "另一条说明：祖母", "孙子是说书人选的。"],
  ]);
});

test("a text that only differs in punctuation and spaces is not listed, and neither is an empty one", (t) => {
  const workspace = makeWorkspace(t);
  writeScript(workspace.input, "标点不同的板", [
    { id: "9_meta", name: "帽匠&召唤师", ability: " 如果帽匠死亡,召唤师可以重新选择伪装" },
    { id: "8_meta", name: "召唤师&帽匠", ability: " " },
  ]);
  const output = runImport(workspace);

  assert.deepEqual(readJinxes(workspace).map(({ rule }) => rule), [CURRENT_RULE]);
  assert.match(output, /已有相克：2；文字不同：0/);
  assert.doesNotMatch(output, /JSON：/);
});

test("a new pair is added, even when its id in the file is one the library already has", (t) => {
  const workspace = makeWorkspace(t);
  // 「28_meta」这种编号每个剧本文件都可能用，编号一样不等于是同一条。
  writeScript(workspace.input, "新相克板", [{ id: "28_meta", name: "祖母&暴乱", ability: "如果孙子死于处决，邪恶阵营获胜。" }]);
  const output = runImport(workspace);

  const [existing, added, ...rest] = readJinxes(workspace);
  assert.deepEqual(existing, OFFICIAL_JINX);
  assert.deepEqual([added.id, added.name, added.roleIds, added.rule, added.sourceScriptIds], ["j002", "祖母&暴乱", ["r003", "r004"], "如果孙子死于处决，邪恶阵营获胜。", ["s001"]]);
  assert.deepEqual(rest, []);
  assert.match(output, /新相克：1；已有相克：0；文字不同：0/);
  assert.match(output, /新建的相克：j002 祖母&暴乱\n/);
});

test("a jinx with a name nobody knows is added and pointed out", (t) => {
  const workspace = makeWorkspace(t);
  writeScript(workspace.input, "错字板", [
    { id: "9_meta", name: "帽匠&召唤狮", ability: OLD_RULE },
    // 认得出的两个正好是库里那一对，但它说的是三个角色。
    { id: "8_meta", name: "帽匠&召唤师&祖母母", ability: "三个角色的规则。" },
  ]);
  const output = runImport(workspace);

  assert.deepEqual(readJinxes(workspace).map(({ id, rule }) => [id, rule]), [["j001", CURRENT_RULE], ["j002", OLD_RULE], ["j003", "三个角色的规则。"]]);
  assert.match(output, /认不出角色名的相克：j002 帽匠&召唤狮（召唤狮）、j003 帽匠&召唤师&祖母母（祖母母）/);
});

test("a folder of scripts with the same old text lists it once, with every script", (t) => {
  const workspace = makeWorkspace(t);
  writeScript(workspace.input, "板甲", [{ id: "9_meta", name: "帽匠&召唤师", ability: OLD_RULE }]);
  writeScript(workspace.input, "板乙", [{ id: "7_meta", name: "帽匠&召唤师", ability: OLD_RULE }]);
  writeScript(workspace.input, "板丙", [{ id: "7_meta", name: "帽匠&召唤师", ability: "另一版旧文字。" }]);
  const output = runImport(workspace);

  const [kept, ...others] = readJinxes(workspace);
  assert.deepEqual([{ ...kept, sourceScriptIds: [...kept.sourceScriptIds].sort() }, ...others], [{ ...OFFICIAL_JINX, sourceScriptIds: ["s001", "s002", "s003"] }]);
  assert.match(output, /手动处理：2/);
  assert.match(output, /JSON：另一版旧文字。\n {2}剧本：板丙\n/);
  assert.equal(output.split(`JSON：${OLD_RULE}`).length - 1, 1, output);
  assert.match(output, /剧本：(板甲、板乙|板乙、板甲)\n/);
});

test("a script's own house rules still follow its file", (t) => {
  const houseRule = jinx({
    id: "j001", name: "召唤师&私货商人", roleIds: ["r002", "r005"], roleNames: ["召唤师", "私货商人"],
    appliesWhen: "source", rule: "旧的房规。", sourceScriptIds: ["s001"],
    source: { officialId: "2_jinxed", officialTeam: "a jinxed", edition: "custom", image: "" },
  });
  const abilityChange = jinx({
    id: "j002", name: "祖母&能力修改", roleIds: ["r003"], roleNames: ["祖母"], ruleTags: ["能力修改"],
    appliesWhen: "script", rule: "旧的改动。", sourceScriptIds: [],
    source: { officialId: "3_jinxed", officialTeam: "a jinxed", edition: "custom", image: "" },
  });
  const workspace = makeWorkspace(t, [houseRule, abilityChange]);
  writeScript(workspace.input, "房规板", [
    { id: "2_jinxed", name: "召唤师&私货商人", ability: "新的房规。" },
    { id: "3_jinxed", name: "祖母&能力修改", ability: "新的改动。" },
    // 同一对角色的另一条：不能改掉上面那条，新建的也是这个板子的房规。
    { id: "4_jinxed", name: "私货商人&召唤师", ability: "另一条规则。" },
  ]);
  const output = runImport(workspace);

  const [house, change, added] = readJinxes(workspace);
  assert.deepEqual(house, { ...houseRule, rule: "新的房规。" });
  assert.deepEqual(change, { ...abilityChange, rule: "新的改动。", sourceScriptIds: ["s001"] });
  assert.deepEqual([added.id, added.rule, added.appliesWhen], ["j003", "另一条规则。", "source"]);
  assert.doesNotMatch(output, /JSON：/);
});

// 真实的一条：j147「落难少女&私货商人」是 s039 自己的房规。
const LIBRARY = path.dirname(TERMS_FILE);
const HOUSE_RULE_FILE = "j147-落难少女&私货商人.yaml";
const HOUSE_RULE = yaml.load(fs.readFileSync(path.join(LIBRARY, "jinxes", HOUSE_RULE_FILE), "utf8"));
const HOUSE_RULE_ROLES = ["r071", "r348"].map((id) => {
  const fileName = fs.readdirSync(path.join(LIBRARY, "roles")).find((name) => name.startsWith(`${id}-`));
  return yaml.load(fs.readFileSync(path.join(LIBRARY, "roles", fileName), "utf8"));
});

function makeHouseRuleWorkspace(t, jinxes = [HOUSE_RULE]) {
  const workspace = makeWorkspace(t, jinxes, HOUSE_RULE_ROLES);
  fs.writeFileSync(path.join(workspace.library, "scripts", "s039.yaml"), yaml.dump({ id: "s039", name: "自己的板", status: "published", roleIds: [] }));
  return workspace;
}

// 导入一个剧本（只放这一个文件），返回打印出来的结果。
function importScript(workspace, name, jinxes) {
  fs.readdirSync(workspace.input).forEach((fileName) => fs.unlinkSync(path.join(workspace.input, fileName)));
  writeScript(workspace.input, name, jinxes, HOUSE_RULE_ROLES);
  return runImport(workspace);
}

const rulesOf = (workspace) => readJinxes(workspace).map(({ id, rule, appliesWhen, sourceScriptIds }) => [id, rule, appliesWhen, sourceScriptIds.join()]);

test("another script's house rule by the same name is a rule of its own, and the import says so", (t) => {
  // 编号一样、文字一样、只有名字一样，都不是同一条。
  for (const [id, ability] of [["11_yexingzhe", "乙板自己的规则。"], ["9_meta", "乙板自己的规则。"], ["9_meta", HOUSE_RULE.rule]]) {
    const workspace = makeHouseRuleWorkspace(t);
    const output = importScript(workspace, "乙板", [{ id, name: HOUSE_RULE.name, ability }]);

    const [own, other, ...rest] = readJinxes(workspace);
    assert.deepEqual(own, HOUSE_RULE);
    assert.deepEqual([other.id, other.name, other.roleIds, other.rule, other.appliesWhen, other.sourceScriptIds], ["j148", HOUSE_RULE.name, ["r071", "r348"], ability, "source", ["s040"]]);
    assert.deepEqual(rest, []);
    assert.match(output, /同样的角色已有房规，没有改，另建了只给这个板子用的：j148 落难少女&私货商人（已有 j147，s039 的）/);
  }
});

test("each script's import updates its own house rule and adds no more", (t) => {
  const workspace = makeHouseRuleWorkspace(t);
  importScript(workspace, "乙板", [{ id: "9_meta", name: HOUSE_RULE.name, ability: "乙板自己的规则。" }]);

  // 改了文字、换了编号、名字倒过来写，都还是自己那一条。
  const again = importScript(workspace, "乙板", [{ id: "5_meta", name: "私货商人&落难少女", ability: "乙板改过的规则。" }]);
  assert.deepEqual(rulesOf(workspace), [["j147", HOUSE_RULE.rule, "source", "s039"], ["j148", "乙板改过的规则。", "source", "s040"]]);
  assert.doesNotMatch(again, /另建了/);
  assert.match(again, /改了这个板子的房规：j148 私货商人&落难少女\n {4}原来：乙板自己的规则。\n {4}现在：乙板改过的规则。\n/);

  importScript(workspace, "自己的板", [{ id: "5_meta", name: HOUSE_RULE.name, ability: "自己的板改过的规则。" }]);
  assert.deepEqual(rulesOf(workspace), [["j147", "自己的板改过的规则。", "source", "s039"], ["j148", "乙板改过的规则。", "source", "s040"]]);
});

test("two house rules of one script for the same characters are both kept, a repeated one is not added twice", (t) => {
  const workspace = makeHouseRuleWorkspace(t);
  const rule = (ability) => ({ name: HOUSE_RULE.name, ability });
  const expected = [["j147", HOUSE_RULE.rule, "source", "s039"], ["j148", "第一条。", "source", "s040"], ["j149", "第二条。", "source", "s040"]];

  for (const round of ["第一次", "再导入一次"]) {
    importScript(workspace, "乙板", [rule("第一条。"), rule("第二条。"), rule("第一条。")]);
    assert.deepEqual(rulesOf(workspace), expected, round);
  }
});

test("two house rules under one name that is no character are both kept", (t) => {
  const named = (id, rule) => ({ ...HOUSE_RULE, id, name: "特殊规则", roleIds: [], roleNames: [], unresolvedRoleNames: ["特殊规则"], rule });
  const workspace = makeHouseRuleWorkspace(t, [named("j147", "一。"), named("j148", "二。")]);
  const entry = (ability) => ({ name: "特殊规则", ability });

  const own = importScript(workspace, "自己的板", [entry("一。"), entry("二。")]);
  assert.doesNotMatch(own, /改了这个板子的房规/);
  importScript(workspace, "乙板", [entry("三。"), entry("四。")]);
  assert.deepEqual(rulesOf(workspace), [["j147", "一。", "source", "s039"], ["j148", "二。", "source", "s039"], ["j149", "三。", "source", "s040"], ["j150", "四。", "source", "s040"]]);
});

test("an official jinx for the same characters is left alone, and so is a house rule that scripts share", (t) => {
  const official = { ...HOUSE_RULE, id: "j010", rule: "官方的规则。", appliesWhen: undefined, sourceScriptIds: [] };
  delete official.appliesWhen;
  const withOfficial = makeHouseRuleWorkspace(t, [official, HOUSE_RULE]);
  importScript(withOfficial, "自己的板", [{ id: "5_meta", name: HOUSE_RULE.name, ability: "自己的板改过的规则。" }]);
  assert.deepEqual(rulesOf(withOfficial), [["j010", "官方的规则。", undefined, ""], ["j147", "自己的板改过的规则。", "source", "s039"]]);

  // 文件里官方的旧文字写在前面，也不能把后面那条房规冲掉；和官方文字一样的，不算改过的房规。
  for (const ability of ["官方的旧规则。", official.rule]) {
    const both = makeHouseRuleWorkspace(t, [official, HOUSE_RULE]);
    const result = importScript(both, "自己的板", [{ id: "28_meta", name: HOUSE_RULE.name, ability }, { id: "5_meta", name: HOUSE_RULE.name, ability: HOUSE_RULE.rule }]);
    assert.deepEqual(rulesOf(both), [["j010", official.rule, undefined, "s039"], ["j147", HOUSE_RULE.rule, "source", "s039"]]);
    assert.equal(result.includes(`JSON：${ability}`), ability !== official.rule);
  }

  // 文件里只写了官方那条，编号还和房规一样：房规也不会变成官方的文字。
  const onlyOfficial = makeHouseRuleWorkspace(t, [official, HOUSE_RULE]);
  importScript(onlyOfficial, "自己的板", [{ id: HOUSE_RULE.source.officialId, name: HOUSE_RULE.name, ability: official.rule }]);
  assert.deepEqual(rulesOf(onlyOfficial).map(([id, rule]) => [id, rule]), [["j010", official.rule], ["j147", HOUSE_RULE.rule]]);

  // 人手动写成两个板子共用的：一个板子的文件不能替另一个板子改。
  const shared = makeHouseRuleWorkspace(t, [{ ...HOUSE_RULE, sourceScriptIds: ["s039", "s500"] }]);
  const output = importScript(shared, "自己的板", [{ id: "5_meta", name: HOUSE_RULE.name, ability: "自己的板改过的规则。" }]);
  assert.deepEqual(rulesOf(shared), [["j147", HOUSE_RULE.rule, "source", "s039,s500"]]);
  assert.match(output, /JSON：自己的板改过的规则。/);
});

test("the same text twice is a repeat when one script would show both", () => {
  const { findRepeatedJinxes } = require("../scripts/lib/jinx-utils");
  const rule = (id, sourceScriptIds, appliesWhen = "source") => ({ ...HOUSE_RULE, id, sourceScriptIds, appliesWhen });
  const repeats = (...jinxes) => findRepeatedJinxes(jinxes).map((pair) => pair.map(({ id }) => id).join());

  assert.deepEqual(repeats(rule("a", ["s039"]), rule("b", ["s040"])), []);
  assert.deepEqual(repeats(rule("a", ["s039"]), { ...rule("b", ["s039"]), rule: "另一条。" }), []);
  assert.deepEqual(repeats(rule("a", ["s039"]), rule("b", ["s040"]), rule("c", ["s041", "s040"])), ["b,c"]);
  assert.deepEqual(repeats(rule("a", ["s039"]), rule("b", [], "")), ["a,b"]);
  assert.deepEqual(repeats(rule("a", [], ""), rule("b", [], "")), ["a,b"]);
});
