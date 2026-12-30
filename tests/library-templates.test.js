// 模板（r000 / s000）不进资料库，但 validate:data 仍然检查它们的格式。这里拿一个很小的临时资料库来试：两个模板，加上照
// TEMPLATES.md 说的「复制、改 id」做出来的一个角色和一个剧本。资料库的位置在加载时就定了，所以放在子进程里跑。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { removeTempDirectory } = require("./fixtures/temp-directory");

const ROOT = path.resolve(__dirname, "..");
const LIBRARY_DIR = path.join(ROOT, "backend", "data", "library");
const ROLE_TEMPLATE = fs.readFileSync(path.join(LIBRARY_DIR, "roles", "r000-角色模板.yaml"), "utf8");
const SCRIPT_TEMPLATE = fs.readFileSync(path.join(LIBRARY_DIR, "scripts", "s000-剧本模板.yaml"), "utf8");

const TERM = "  - { id: townsfolk, name: 镇民, englishName: Townsfolk, aliases: [], category: 身份, summary: 善良的角色。 }\n";

const rename = (text, names) => Object.entries(names).reduce((result, [from, to]) => result.replaceAll(from, to), text);

function makeLibrary(t, files = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-library-"));
  t.after(() => removeTempDirectory(directory));

  const all = {
    "roles/r000-角色模板.yaml": ROLE_TEMPLATE,
    "scripts/s000-剧本模板.yaml": SCRIPT_TEMPLATE,
    "roles/r001-新角色.yaml": rename(ROLE_TEMPLATE, { r000: "r001", 角色模板: "新角色", "role-template": "new-role" }),
    "scripts/s001-新剧本.yaml": rename(SCRIPT_TEMPLATE, { s000: "s001", r000: "r001", 剧本模板: "新剧本", "script-template": "new-script" }),
    // The role template's termIds name this term.
    "terms.yaml": `terms:\n${TERM}`,
    "rules.yaml": "- { section: 胜负, title: 善良获胜, text: 恶魔死亡。 }\n",
    ...files,
  };

  for (const [name, content] of Object.entries(all)) {
    if (content !== null) {
      fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
      fs.writeFileSync(path.join(directory, name), content);
    }
  }

  return directory;
}

function runNode(directory, args) {
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, BOTC_LIBRARY_DIR: directory },
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const validate = (directory) => runNode(directory, [path.join("scripts", "validate-library-data.js")]);

test("both loaders skip the templates and keep the entries copied from them", (t) => {
  const print = `
    const library = require("./backend/data/library");
    const ids = (data) => ({ roles: data.roles.map((x) => x.id), scripts: data.scripts.map((x) => x.id), abilities: data.roleAbilities.map((x) => x.id) });
    library.loadLibraryDataAsync().then((data) => console.log(JSON.stringify({
      sync: ids(library.loadLibraryData()), async: ids(data), templates: ids(library.loadLibraryWithTemplates().templates),
    })));`;
  const { status, output } = runNode(makeLibrary(t), ["-e", print]);
  assert.equal(status, 0, output);

  const entries = { roles: ["r001"], scripts: ["s001"], abilities: ["r001"] };
  assert.deepEqual(JSON.parse(output), {
    sync: entries,
    async: entries,
    templates: { roles: ["r000"], scripts: ["s000"], abilities: ["r000"] },
  });
});

test("validate:data passes the templates as they are, and does not count them", (t) => {
  const { status, output } = validate(makeLibrary(t));
  assert.equal(status, 0, output);
  assert.match(output, /Data validation passed: 1 scripts, 1 roles, 0 jinxes, 1 role abilityData entries\./);
});

test("validate:data still checks what is in a template", (t) => {
  const broken = (files) => {
    const { status, output } = validate(makeLibrary(t, files));
    assert.equal(status, 1, output);
    return output;
  };

  assert.match(
    broken({ "roles/r000-角色模板.yaml": ROLE_TEMPLATE.replace(/^ability: .*$/m, "") }),
    /Error: role r000 \(角色模板\) is missing ability/,
  );
  assert.match(
    broken({ "roles/r000-角色模板.yaml": ROLE_TEMPLATE.replace("abilityPattern: record_result_only", "abilityPattern: no_such_pattern") }),
    /Error: role\.abilityData r000 \(角色模板\) has unknown abilityPattern "no_such_pattern"/,
  );
  assert.match(
    broken({ "scripts/s000-剧本模板.yaml": SCRIPT_TEMPLATE.replaceAll("r000", "r404") }),
    /Error: script s000 \(剧本模板\) roleIds references missing role "r404"/,
  );
});

test("validate:data checks formerNames, the names a character or a script had before", (t) => {
  const role = rename(ROLE_TEMPLATE, { r000: "r001", 角色模板: "新角色", "role-template": "new-role" });
  const withNames = (names) => validate(makeLibrary(t, { "roles/r001-新角色.yaml": `${role.trimEnd()}\nformerNames: ${JSON.stringify(names)}\n` }));
  assert.equal(withNames(["旧角色", "更旧的"]).status, 0);
  for (const wrong of ["旧角色", [], [""], [" 旧角色"], [1]]) {
    assert.match(withNames(wrong).output, /Error: role r001 \(新角色\) formerNames must be a list of names/, JSON.stringify(wrong));
  }
  for (const wrong of [["新角色"], ["旧角色", "旧角色"]]) {
    assert.match(withNames(wrong).output, /Error: role r001 \(新角色\) formerNames repeats a name/, JSON.stringify(wrong));
  }
  const misspelt = validate(makeLibrary(t, { "roles/r001-新角色.yaml": `${role.trimEnd()}\nformerName: [旧角色]\n` }));
  assert.equal(misspelt.status, 1, misspelt.output);
  assert.match(misspelt.output, /Error: role r001 \(新角色\) has formerName, which nothing reads/);

  const script = rename(SCRIPT_TEMPLATE, { s000: "s001", r000: "r001", 剧本模板: "新剧本", "script-template": "new-script" });
  const scriptWith = (line) => validate(makeLibrary(t, { "scripts/s001-新剧本.yaml": `${script.trimEnd()}\n${line}\n` }));
  assert.equal(scriptWith("formerNames: [旧剧本]").status, 0);
  assert.match(scriptWith("formerNames: 旧剧本").output, /Error: script s001 \(新剧本\) formerNames must be a list of names/);
  assert.match(scriptWith("formerNames: [新剧本]").output, /Error: script s001 \(新剧本\) formerNames repeats a name, or lists the name the script has now/);
});

test("validate:data checks the glossary: what a term needs, and no word that two terms share", (t) => {
  const withTerms = (more, own = TERM) => validate(makeLibrary(t, { "terms.yaml": `terms:\n${own}${more}` }));
  const outsider = (fields) => `  - { id: outsider, name: 外来者, englishName: Outsider, category: 身份, summary: 也是善良的角色。, ${fields} }\n`;
  assert.equal(withTerms(outsider("aliases: [外人], detail: { howItWorks: [人数看一局有几人。] }")).status, 0);
  for (const [output, message] of [
    [withTerms("", "  - { id: townsfolk, name: 镇民, aliases: [] }\n").output, /Error: term townsfolk \(镇民\) is missing englishName[\s\S]*is missing category[\s\S]*is missing summary/],
    [withTerms(outsider("aliases: [镇民]")).output, /Error: term outsider \(外来者\) has the name or alias "镇民" of term townsfolk \(镇民\)/],
    [withTerms(outsider("aliases: [], detail: { examples: 一句话 }")).output, /Error: term outsider \(外来者\) detail\.examples must be a list of texts/],
    [withTerms(outsider("aliases: [], detail: { example: [一句话] }")).output, /Error: term outsider \(外来者\) detail has an unknown field "example"/],
  ]) {
    assert.match(output, message);
  }
});

test("validate:data checks the rules page: every rule has a section, and leads to a term that exists or holds the table", (t) => {
  const withRule = (rule) => validate(makeLibrary(t, { "rules.yaml": `- ${JSON.stringify(rule)}\n` }));
  const rule = { section: "胜负", title: "善良获胜", text: "恶魔死亡。" };
  assert.equal(withRule({ ...rule, termId: "townsfolk" }).status, 0);
  assert.equal(withRule({ ...rule, table: "player-counts" }).status, 0);
  for (const [wrong, message] of [
    [{ ...rule, section: " " }, "is missing section"],
    [{ ...rule, text: undefined }, "is missing text"],
    [{ ...rule, termId: "townfolk" }, 'references missing term "townfolk"'],
    [{ ...rule, table: "roles" }, 'has unknown table "roles"'],
    [{ ...rule, table: "player-counts", termId: "townsfolk" }, "has both a table and a termId"],
    [{ ...rule, term: "townsfolk" }, 'has an unknown field "term"'],
  ]) {
    const { status, output } = withRule(wrong);
    assert.equal(status, 1, output);
    assert.ok(output.includes(`Error: rules.yaml item 1 (善良获胜) ${message}`), output);
  }
  // Wrapped the way terms.yaml is, or empty: nothing of it would be on the page.
  for (const content of [`rules:\n  - ${JSON.stringify(rule)}\n`, "", null]) {
    const { status, output } = validate(makeLibrary(t, { "rules.yaml": content }));
    assert.equal(status, 1, output);
    assert.match(output, /Error: rules\.yaml must be a list of rules, with at least one/);
  }
});

test("validate:data reports a copy that kept the template's id, and a missing template", (t) => {
  const copied = validate(makeLibrary(t, { "roles/r002-忘了改编号.yaml": ROLE_TEMPLATE.replace("角色模板", "忘了改编号") }));
  assert.equal(copied.status, 1, copied.output);
  assert.match(copied.output, /Error: template id r000 is used by 2 files in roles\//);

  const missing = validate(makeLibrary(t, { "scripts/s000-剧本模板.yaml": null }));
  assert.equal(missing.status, 1, missing.output);
  assert.match(missing.output, /Error: template s000 is missing from scripts\//);
});

test("an entry cannot use a template: a script that lists r000 lists a character that does not exist", (t) => {
  const { status, output } = validate(makeLibrary(t, { "scripts/s001-新剧本.yaml": rename(SCRIPT_TEMPLATE, { s000: "s001", 剧本模板: "新剧本" }) }));
  assert.equal(status, 1, output);
  assert.match(output, /Error: script s001 \(新剧本\) roleIds references missing role "r000"/);
});
