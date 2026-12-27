// 自制剧本（frontend/scripts/studio.js）：以前发出去的链接和本机存着的版本照样能打开。
// 页面上的操作（添加、拖动、恢复、打印）要真的浏览器，见 scripts/check-studio-browser.js。
const test = require("node:test");
const assert = require("node:assert/strict");

const loading = import("../frontend/scripts/studio.js");

const roles = [
  { id: "r001", name: "占卜师", englishName: "fortune-teller", type: "townsfolk", ability: "能力甲。" },
  { id: "r002", name: "小恶魔", englishName: "imp", type: "demon", ability: "能力乙。" },
  { id: "r003", name: "没有英文名", englishName: "", type: "minion", ability: "" },
  { id: "r004", name: "标记", englishName: "token", type: "token", ability: "" },
];
const known = new Map(roles.slice(0, 2).map((role) => [role.id, role]));

test("以前复制的分享链接照样读得出，现在复制的和以前一样", async () => {
  const { checkScript, readStudioHash, toStudioHash } = await loading;
  // 照这一页改版以前的写法："#studio=" + new URLSearchParams({ name, ids: ids.join(",") })
  const link = "#studio=name=%E5%91%A8%E6%9C%AB+%26+%E6%96%B0%E6%89%8B&ids=r001%2Cr002";
  assert.deepEqual(readStudioHash(link), { name: "周末 & 新手", ids: ["r001", "r002"] });
  assert.equal(toStudioHash({ name: "周末 & 新手", ids: ["r001", "r002"] }), link);
  assert.deepEqual(checkScript(readStudioHash(link), known), { name: "周末 & 新手", ids: ["r001", "r002"] });

  assert.equal(readStudioHash("#studio"), null, "只是打开这一页");
  assert.equal(readStudioHash(""), null);
  assert.deepEqual(checkScript(readStudioHash("#studio="), known), { name: "我的剧本", ids: [] });
});

test("换进来的剧本：重复的角色只留一个，名字最多 60 个字，有不认识的角色就不换", async () => {
  const { checkScript } = await loading;
  assert.deepEqual(checkScript({ name: "", ids: ["r002", "r001", "r002"] }, known), { name: "我的剧本", ids: ["r002", "r001"] });
  assert.equal(checkScript({ name: "长".repeat(80), ids: [] }, known).name.length, 60);
  assert.equal(checkScript({ name: "剧本", ids: ["r001", "r999"] }, known), null);
  assert.equal(checkScript({ name: "剧本" }, known), null);
});

test("本机存着的版本照样读得出；存坏了就当没有", async (t) => {
  const { checkScript, readVersions } = await loading;
  const previous = Object.getOwnPropertyDescriptor(global, "localStorage");
  t.after(() => (previous ? Object.defineProperty(global, "localStorage", previous) : delete global.localStorage));
  const store = (text) => Object.defineProperty(global, "localStorage", {
    value: { getItem: (key) => (key === "clock-studio-v1" ? text : null) }, configurable: true, writable: true,
  });

  store('[{"name":"第二版","ids":["r001","r002"],"time":"2026/8/1 20:00:00"},{"name":"第一版","ids":["r001"],"time":"2026/7/31 20:00:00"}]');
  const versions = readVersions();
  assert.deepEqual(versions.map((version) => [version.name, version.time]), [["第二版", "2026/8/1 20:00:00"], ["第一版", "2026/7/31 20:00:00"]]);
  assert.deepEqual(checkScript(versions[0], known), { name: "第二版", ids: ["r001", "r002"] });

  for (const broken of [null, "", "{", '{"name":"x"}', "null"]) {
    store(broken);
    assert.deepEqual(readVersions(), [], String(broken));
  }
});

test("找角色：写类型列出这一类；中文名和英文名正好对得上的在前，再是开头对得上的、里面有的", async () => {
  const { findRoles } = await loading;
  const library = [
    ["御史", "imperial-censor", "townsfolk"],
    ["杀死恶魔的人", "chimp", "townsfolk"],
    ["占卜师", "fortune-teller", "townsfolk"],
    ["大占卜师", "grand-seer", "outsider"],
    ["小恶魔", "imp", "demon"],
    ["占卜", "seer", "minion"],
  ].map(([name, englishName, type]) => ({ name, englishName, type }));
  const find = (query) => findRoles(library, query).map((role) => role.name);
  assert.deepEqual(find("Imp"), ["小恶魔", "御史", "杀死恶魔的人"]);
  assert.deepEqual(find("fortune teller"), ["占卜师"]);
  assert.deepEqual(find("占卜"), ["占卜", "占卜师", "大占卜师"]);
  assert.deepEqual(find("恶魔"), ["小恶魔", "杀死恶魔的人"]);
  assert.deepEqual(find("恶"), ["杀死恶魔的人", "小恶魔"], "一个字还说不上是类型，只按名字找");
  assert.deepEqual(find("没有"), []);
});

test("能放进去的角色：有英文标识（导出和导入靠它）的六种类型", async () => {
  const { getStudioRoles } = await loading;
  assert.deepEqual(getStudioRoles(roles).map((role) => role.id), ["r001", "r002"]);
});
