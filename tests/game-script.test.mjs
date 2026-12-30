// 对局里存的是当时的板子名：显示、搜索和统计都用 game-script.js 取现在的名字。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getGameScriptName, getGameScriptNames } from "../frontend/scripts/game-script.js";

const scripts = [
  { id: "s1", name: "异数算略", en: "异数略算" },
  { id: "s2", name: "瞒天过海v8", en: "Boozling" },
  { id: "s3", name: "旧名", en: "旧名" },
  { id: "s4", name: "改了", en: "旧名" },
  { id: "s6", name: "奥法集会", en: "奥法集会", formerNames: ["奥法集会-Ember", "旧名"] },
];

test("现在的名字：先按编号，没有编号的按完整的名字，认不出的用存着的", () => {
  for (const [game, name] of [
    [{ scriptId: "s1", scriptName: "异数略算" }, "异数算略"],
    [{ scriptId: "s1", scriptName: "旧名" }, "异数算略"], // 编号先于名字
    [{ scriptName: " 异数略算 " }, "异数算略"],
    [{ scriptName: "奥法集会-Ember" }, "奥法集会"], // 资料里的 formerNames
    [{ scriptName: "旧名" }, "旧名"], // 别的板子现在就叫这个
    [{ scriptName: "瞒天过海" }, "瞒天过海"], // 名字相近的不算
    [{ scriptId: "s9", scriptName: "撤下的板子" }, "撤下的板子"],
    [{ scriptMode: "custom", scriptName: "异数略算" }, "异数略算"], // 自己起的名字
    [{ scriptMode: "free", scriptName: "全部角色" }, "全部角色"],
    [{ scriptId: "s9" }, ""],
    [{}, ""],
    [undefined, ""],
  ]) {
    assert.equal(getGameScriptName(game, scripts), name, JSON.stringify(game));
  }
  assert.equal(getGameScriptName({ scriptId: "s1", scriptName: "异数略算" }, []), "异数略算", "资料还没有时用存着的");
});

test("搜索：现名、存着的名字、旧名和英文名都算", () => {
  assert.deepEqual(getGameScriptNames({ scriptId: "s1", scriptName: "更早的名字" }, scripts), ["异数算略", "更早的名字", "异数略算"]);
  assert.deepEqual(getGameScriptNames({ scriptId: "s2", scriptName: "瞒天过海v8" }, scripts), ["瞒天过海v8", "Boozling"]);
  assert.deepEqual(getGameScriptNames({ scriptId: "s6", scriptName: "奥法集会" }, scripts), ["奥法集会", "奥法集会-Ember", "旧名"]);
  assert.deepEqual(getGameScriptNames({ scriptMode: "custom", scriptName: "异数略算" }, scripts), ["异数略算"]);
  assert.deepEqual(getGameScriptNames({}, scripts), []);
});

test("换了一份资料，不会还用上一份的", () => {
  const list = [...scripts];
  const game = { scriptId: "s5", scriptName: "以前" };
  assert.equal(getGameScriptName(game, list), "以前");
  list.push({ id: "s5", name: "以后" });
  assert.equal(getGameScriptName(game, list), "以后");
});

test("页面上不直接写存着的板子名", () => {
  const root = fileURLToPath(new URL("../frontend/scripts/", import.meta.url));
  // 每个文件里允许几处：存、读、认板子，和自选角色自己起的名字。draft 是建局时填的，result 是导入的，都不是存着的局。
  const allowed = { "achievements/catalog.js": 1, "game-script.js": 2, "notes-claims.js": 1, "notes/notes-roster.js": 1, "notes/notes-storyteller-actions.js": 1 };
  const found = {};
  for (const file of fs.readdirSync(root, { recursive: true }).map((name) => String(name).split(path.sep).join("/"))) {
    if (!file.endsWith(".js") || file.startsWith("deduction/") || file === "notes-state.js") continue;
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const count = [...text.matchAll(/(\w+|\))\??\.scriptName\b/g)].filter(([, owner]) => !["draft", "nextDraft", "result"].includes(owner)).length;
    if (count) found[file] = count;
  }
  assert.deepEqual(found, allowed, "显示用 getGameScriptName(game, state.scripts)");
});
