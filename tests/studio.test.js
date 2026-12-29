// 自制剧本（frontend/scripts/studio.js）：以前发出去的链接和本机存着的版本照样能打开，存着的版本不会丢，导出的文件导入回来还是原来的角色。
// 页面画在假 DOM 上（fixtures/mini-dom.mjs）；添加、拖动、恢复、打印另外在真的浏览器里试，见 scripts/check-studio-browser.js。
const test = require("node:test");
const assert = require("node:assert/strict");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");

const loading = import("../frontend/scripts/studio.js");

const roles = [
  { id: "r001", name: "占卜师", englishName: "fortune-teller", type: "townsfolk", ability: "能力甲。", hasIcon: true },
  { id: "r002", name: "小恶魔", englishName: "imp", type: "demon", ability: "能力乙。", hasIcon: true },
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

/**
 * 一个浏览器：stored 是 clock-studio-v1 的内容，asked 是确认框问过的话，answer 是怎么答。openTab() 在一个新的标签页里打开这一页：
 * 每个标签页一份自己的代码，正在拼的剧本各是各的，存着的版本共用。
 */
function createDevice(t, { stored = null, hash = "" } = {}) {
  const device = { stored, asked: [], answer: true, location: { hash } };
  const stubs = {
    localStorage: {
      getItem: (key) => (key === "clock-studio-v1" ? device.stored : null),
      setItem: (key, text) => {
        assert.equal(key, "clock-studio-v1");
        device.stored = text;
      },
    },
    location: device.location,
    window: { confirm: (text) => { device.asked.push(text); return device.answer; } },
  };
  for (const [name, value] of Object.entries(stubs)) {
    const previous = Object.getOwnPropertyDescriptor(global, name);
    t.after(() => (previous ? Object.defineProperty(global, name, previous) : delete global[name]));
    Object.defineProperty(global, name, { value, configurable: true, writable: true });
  }
  device.openTab = async () => {
    const [{ mountStudio }, { createPage }] = await Promise.all([import(`../frontend/scripts/studio.js?tab=${++tabs}`), import("./fixtures/mini-dom.mjs")]);
    const { app } = createPage();
    const find = (selector) => app.querySelector(selector);
    const tab = {
      find,
      open: () => mountStudio(app, { roles, jinxes: [], scripts: [] }),
      press: (selector) => find(selector).click(),
      pressMenu: (selector) => {
        tab.openMenu();
        tab.press(selector);
        assert.equal(find(".studio-menu").open, false, "点完菜单就收起");
      },
      openMenu: () => {
        find(".studio-menu").open = true;
        find(".studio-menu").dispatch("toggle");
      },
      type: (name) => {
        find("#studioName").value = name;
        find("#studioName").dispatch("input");
      },
      restore: (index) => {
        find("[data-studio-versions]").value = index;
        find("[data-studio-versions]").dispatch("change");
      },
      getNames: () => app.querySelectorAll(".studio-script [data-role-name]").map((name) => name.textContent),
      getVersions: () => find("[data-studio-versions]").querySelectorAll("option").slice(1).map((option) => option.textContent),
      getStatus: () => find('[role="status"]').textContent,
    };
    tab.open();
    return tab;
  };
  return device;
}
let tabs = 0;

test("相克核对和打印的内容不带别的剧本自己的房规", async () => {
  const { sheet } = await loading;
  const jinx = { name: "占卜师&小恶魔", roleIds: ["r001", "r002"], rule: "这两个角色的规则。" };
  assert.match(sheet(roles.slice(0, 2), [jinx], []), /这两个角色的规则。/);
  assert.doesNotMatch(sheet(roles.slice(0, 2), [{ ...jinx, appliesWhen: "source", sourceScriptIds: ["s039"] }], []), /这两个角色的规则。/);
});

test("本机存着的版本照样读得出；存坏了就当没有", async (t) => {
  const { checkScript, readVersions } = await loading;
  const device = createDevice(t, {
    stored: '[{"name":"第二版","ids":["r001","r002"],"time":"2026/8/1 20:00:00"},{"name":"第一版","ids":["r001"],"time":"2026/7/31 20:00:00"}]',
  });
  const versions = readVersions();
  assert.deepEqual(versions.map((version) => [version.name, version.time]), [["第二版", "2026/8/1 20:00:00"], ["第一版", "2026/7/31 20:00:00"]]);
  assert.deepEqual(checkScript(versions[0], known), { name: "第二版", ids: ["r001", "r002"] });

  for (const broken of [null, "", "{", '{"name":"x"}', "null", "[null]", '[3,"x",[],{},{"name":"没有角色"}]']) {
    device.stored = broken;
    assert.deepEqual(readVersions(), [], String(broken));
  }
});

test("存着的版本里有读不懂的：页面照样打开，读得懂的都在，再存一次也不丢", async (t) => {
  const good = { name: "周末 & 新手", ids: ["r001", "r002"], time: "2026/8/1 20:00:00" };
  const device = createDevice(t, { stored: JSON.stringify([null, good, "x", { name: "没有角色" }, { ids: ["r002"] }]) });
  const tab = await device.openTab();
  assert.deepEqual(tab.getVersions(), ["周末 & 新手 · 2026/8/1 20:00:00", "我的剧本"], "没有名字和时间的也认得");
  tab.restore(0);
  assert.deepEqual([tab.getNames(), tab.find("#studioName").value], [["占卜师", "小恶魔"], "周末 & 新手"]);
  assert.equal(tab.getStatus(), "已恢复「周末 & 新手 · 2026/8/1 20:00:00」");
  tab.restore(1);
  assert.deepEqual([tab.getNames(), tab.find("#studioName").value], [["小恶魔"], "我的剧本"]);

  tab.press('[data-studio="save"]');
  assert.deepEqual(JSON.parse(device.stored).slice(1), [good, { ids: ["r002"] }]);
});

test("两个标签页都开着：后保存的不盖掉先保存的，打开菜单时别的标签页刚存的也在", async (t) => {
  const device = createDevice(t);
  const [first, second] = [await device.openTab(), await device.openTab()];
  first.type("甲");
  first.press('[data-studio-pick="r001"]');
  first.press('[data-studio="save"]');
  second.type("乙");
  second.press('[data-studio-pick="r002"]');
  second.press('[data-studio="save"]');
  assert.deepEqual(JSON.parse(device.stored).map(({ name, ids }) => [name, ids]), [["乙", ["r002"]], ["甲", ["r001"]]]);

  first.openMenu();
  assert.deepEqual(first.getVersions().map((text) => text.split(" · ")[0]), ["乙", "甲"]);
  first.restore(0);
  assert.deepEqual(first.getNames(), ["小恶魔"], "选的是哪个，恢复的就是哪个");
});

test("最多留 50 版，丢掉的是最早的", async (t) => {
  const device = createDevice(t, { stored: JSON.stringify(Array.from({ length: 50 }, (_, index) => ({ name: `第 ${index}`, ids: [], time: "" }))) });
  const tab = await device.openTab();
  tab.press('[data-studio="save"]');
  assert.deepEqual([JSON.parse(device.stored).length, JSON.parse(device.stored).at(-1).name], [50, "第 48"]);
});

test("「清空」：别人链接里的角色一次拿掉；正在拼的没保存过就先问，取消就什么都不动", async (t) => {
  const device = createDevice(t, { hash: "#studio=name=%E5%88%AB%E4%BA%BA%E7%9A%84&ids=r001%2Cr002" });
  const tab = await device.openTab();
  // 返回目录，再从「自制剧本」进来：还是别人的角色。
  device.location.hash = "#studio";
  tab.open();
  assert.deepEqual([tab.getNames(), tab.find("#studioName").value], [["占卜师", "小恶魔"], "别人的"]);

  device.answer = false;
  tab.pressMenu('[data-studio="clear"]');
  assert.equal(device.asked.length, 1);
  assert.deepEqual([tab.getNames(), tab.find("#studioName").value, tab.getStatus()], [["占卜师", "小恶魔"], "别人的", ""]);

  device.answer = true;
  tab.pressMenu('[data-studio="clear"]');
  assert.equal(device.asked.length, 2);
  assert.deepEqual([tab.getNames(), tab.find("#studioName").value, tab.getStatus()], [[], "我的剧本", "已清空"]);
  assert.equal(tab.find('[data-studio-pick="r001"]').getAttribute("aria-pressed"), "false", "左边的勾也没了");
  tab.open();
  assert.deepEqual(tab.getNames(), [], "离开再回来还是空的");
});

test("「清空」：空的不问，和存着的某一版一样的不问，存过以后又改了的要问", async (t) => {
  const device = createDevice(t);
  const tab = await device.openTab();
  tab.pressMenu('[data-studio="clear"]');
  tab.press('[data-studio-pick="r001"]');
  tab.press('[data-studio="save"]');
  tab.pressMenu('[data-studio="clear"]');
  assert.deepEqual([device.asked, tab.getNames()], [[], []]);

  tab.openMenu();
  tab.restore(0);
  tab.press('[data-studio-pick="r002"]');
  tab.pressMenu('[data-studio="clear"]');
  assert.equal(device.asked.length, 1, "多了一个角色");
  tab.type("只起了名字");
  tab.pressMenu('[data-studio="clear"]');
  assert.equal(device.asked.length, 2);
});

test("说明里写着手机上怎么调整先后，不只是拖动", async (t) => {
  const tab = await createDevice(t).openTab();
  assert.match(tab.find(".studio-help").textContent, /点开剧本里的角色，用箭头调整/);
});

test("导出再导入，每个角色都还是自己，英文标识和别人一样的也是", async () => {
  const [{ getStudioRoles, toScriptJson }, { importScriptJson }] = await Promise.all([loading, import("../frontend/scripts/notes/notes-script-import.js")]);
  const { roles: library } = getEncyclopediaData();
  const all = getStudioRoles(library);
  const text = toScriptJson("全部", all, library);
  for (const known of [all, library]) { // 自制剧本导入时用的名单，和对局页的
    const result = importScriptJson(text, known);
    const ids = [...result.customRoleIds, ...result.fabledRoleIds, ...result.travellerRoles.map((role) => role.id)];
    assert.deepEqual([result.unknown, result.scriptName], [[], "全部"]);
    assert.deepEqual(ids.sort(), all.map((role) => role.id).sort());
  }

  // 官方格式：一个英文标识，或者一个自制角色（编号、名字、类型和能力都要有，编号只能是小写字母和数字）。
  const [meta, ...entries] = JSON.parse(text);
  assert.deepEqual(meta, { id: "_meta", name: "全部" });
  const custom = entries.filter((entry) => typeof entry !== "string");
  assert.ok(custom.length > 0 && custom.length < all.length / 10, `${custom.length} 个写成一项，其余的只写标识`);
  for (const entry of custom) {
    assert.deepEqual(Object.keys(entry), ["id", "name", "team", "ability"]);
    assert.match(entry.id, /^[a-z0-9]+$/);
    assert.ok(entry.name && entry.ability && ["townsfolk", "outsider", "minion", "demon", "traveller", "fabled"].includes(entry.team), entry.id);
  }
});

test("只有撞名的角色换写法；以前导出的和别的工具导出的照样认得", async () => {
  const [{ toScriptJson }, { importScriptJson }] = await Promise.all([loading, import("../frontend/scripts/notes/notes-script-import.js")]);
  const ghost = { id: "r1036", name: "鬼手", englishName: "Fortune_Teller", type: "minion", ability: "能力丙。" };
  const library = [...roles, ghost];
  assert.deepEqual(JSON.parse(toScriptJson("周末", [ghost, roles[0], roles[1]], library)), [
    { id: "_meta", name: "周末" }, { id: "r1036", name: "鬼手", team: "minion", ability: "能力丙。" }, "fortune-teller", "imp",
  ]);

  const read = (data) => importScriptJson(JSON.stringify(data), library).customRoleIds;
  assert.deepEqual(read([{ id: "_meta", name: "以前的" }, "fortune-teller", "imp"]), ["r001", "r002"]);
  assert.deepEqual(read([{ id: "fortuneteller" }, { id: "imp", name: "Imp", team: "demon", ability: "…" }]), ["r001", "r002"]);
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
