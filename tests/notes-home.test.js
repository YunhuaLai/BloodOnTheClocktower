// 对局大厅：一行一局、搜索、右上角和每一行的「⋯」、批量删除。导入的规则在 notes-home-import.test.js 和 notes-legacy-backup-import.test.js。
const test = require("node:test");
const assert = require("node:assert/strict");
const { playLargeGame } = require("./fixtures/large-game.js");
const { createDevice } = require("./fixtures/notes-device.js");

const day = (number) => new Date(Date.UTC(2026, 10, number)).toISOString();

// 一台设备上打开着的 /notes，里面有这几局。
async function openLobby(t, ...games) {
  const device = createDevice(t);
  const page = await device.open();
  window.location.pathname = "/notes";
  page.actions = await page.load("notes-actions.js");
  page.home = await page.load("notes/notes-home-render.js");
  page.shell = await page.load("notes/notes-shell.js");
  page.games().push(...games.map(({ names = [], ...fields }) => {
    const game = Object.assign(playLargeGame(page, { rounds: 1 }), fields);
    names.forEach((name, index) => { game.players[index].name = name; });
    return game;
  }));
  page.ui = page.state.notes.ui;
  page.html = () => device.app.innerHTML;
  page.titles = (html = page.html()) => [...html.matchAll(/<strong>([^<]*)<\/strong><small>/g)].map((match) => match[1]);
  page.press = (notesAction, dataset = {}, more = {}) => page.actions.handleNotesAction({
    dataset: { notesAction, ...dataset }, isConnected: true, closest: () => null, matches: () => false, ...more,
  });
  page.game = (title) => page.games().find((game) => game.title === title);
  page.shell.renderNotesPage();
  return { device, page };
}

test("一行一局：加星的在前，再按时间；已归档的收在折叠里", async (t) => {
  const { page } = await openLobby(t,
    { title: "昨天", updatedAt: day(9), scriptName: "暗流涌动" },
    { title: "归档了", updatedAt: day(10), archived: true, endedAt: day(10) },
    { title: "今天", updatedAt: day(10) },
    { title: "很久以前加了星", updatedAt: day(1), favorite: true },
    { title: "结束了", updatedAt: day(2), endedAt: day(2), settlement: { winner: "evil", players: [] } },
  );
  const [shown, archived] = page.html().split('<details class="notes-archive"');
  assert.deepEqual(page.titles(shown), ["很久以前加了星", "今天", "昨天", "结束了"]);
  assert.deepEqual(page.titles(archived), ["归档了"]);
  assert.match(archived, /^ >\s*<summary>已归档（1）<\/summary>/, "folded");
  assert.match(shown, /昨天<\/strong><small>玩家<\/small><\/span>\s*<span class="notes-saved-line">暗流涌动，<b>白天 1，<span>存活 12 \/ 12<\/span><\/b>/);
  assert.match(shown, /结束了[^]*?，已结束，邪恶获胜</);
  assert.equal((shown.match(/data-notes-action="open-game"/g) || []).length, 4);
  assert.match(shown, /aria-label="取消星标「很久以前加了星」"[^>]*aria-pressed="true"/);
  assert.match(shown, /aria-label="加星「今天」"[^>]*aria-pressed="false"/);
});

test("搜索：局名、剧本、玩家名字都算，几个词都要对上，不分大小写和全角半角", async (t) => {
  const { page } = await openLobby(t);
  const game = { title: "周五第 2 桌", scriptName: "暗流涌动", players: [{ name: "Leo" }, { name: "小雨" }, { name: "" }, {}] };
  const finds = (query) => page.home.matchesSavedQuery(game, query);
  for (const query of ["", "  ", "周五", "暗流", "小雨", "leo", "ＬＥＯ", "２ 桌", "小雨 暗流 周五"]) assert.ok(finds(query), query);
  for (const query of ["周六", "小雨 梦殒", "玩家", "undefined"]) assert.ok(!finds(query), query);
});

test("板子改过名：列表写现在的名字，新旧名字都搜得到；存着的不改", async (t) => {
  const { page } = await openLobby(t, { title: "改名前的局" });
  const game = page.game("改名前的局");
  Object.assign(game, { scriptMode: "script", scriptId: "s402", scriptName: "果皇登基" });
  page.state.scripts = [...page.state.scripts, { id: "s402", name: "果帝登基", en: "果皇登基", roleIds: [] }];
  page.shell.renderNotesPage();
  assert.match(page.html(), /<span class="notes-saved-line">果帝登基，/);
  assert.doesNotMatch(page.html(), /果皇登基/);
  for (const query of ["果帝", "果皇登基"]) assert.ok(page.home.matchesSavedQuery(game, query), query);
  assert.equal(game.scriptName, "果皇登基");
});

test("搜索框打着字：只换掉下面的列表，输入框还是原来那个；归档的也找得到", async (t) => {
  const { page } = await openLobby(t,
    { title: "周五", updatedAt: day(3), names: ["阿哲"] },
    { title: "周六", updatedAt: day(2) },
    { title: "上个月", updatedAt: day(1), archived: true, names: ["阿哲"] },
  );
  assert.doesNotMatch(page.html(), /data-saved-query/);
  page.press("toggle-saved-search");
  assert.match(page.html(), /<input\s+type="search"\s+id="savedSearchInput"\s+data-saved-query/);
  const before = page.html();

  const slot = { innerHTML: "" };
  const { querySelector } = document;
  document.querySelector = (selector) => (selector === "[data-saved-results]" ? slot : querySelector(selector));
  const type = (value) => page.actions.handleNotesFieldChange({ dataset: { savedQuery: "" }, value, matches: () => false, closest: () => null });
  type("阿哲");
  assert.equal(page.html(), before, "the page is not drawn again");
  assert.deepEqual(page.titles(slot.innerHTML), ["周五", "上个月"]);
  assert.match(slot.innerHTML, /<details class="notes-archive" open>/);
  type("查<无>");
  assert.match(slot.innerHTML, /没有找到“查&lt;无&gt;”。可以搜局名、剧本或玩家名字。/);

  // 重画（比如刚同步完）以后打的字还在；收起搜索就是全部。
  page.shell.renderNotesPage();
  assert.match(page.html(), /value="查&lt;无&gt;"/);
  page.press("toggle-saved-search");
  assert.deepEqual(page.titles(), ["周五", "周六", "上个月"]);
});

test("右上角的「⋯」：导入、备份、批量删除、外观；选了一项它就关上", async (t) => {
  const { page } = await openLobby(t, { title: "一局" });
  assert.doesNotMatch(page.html(), /data-notes-sheet/);
  page.press("open-home-more");
  const sheet = page.html().split('data-notes-sheet="home-more"')[1];
  for (const label of ["导入备份", "备份全部", "批量删除", "外观"]) assert.ok(sheet.includes(label), label);
  assert.match(sheet, /data-theme-toggle/);
  page.press("start-saved-selection", { menuItem: "" });
  assert.doesNotMatch(page.html(), /data-notes-sheet/);
  assert.match(page.html(), /全选/);

  page.press("open-home-more");
  page.press("close-menu");
  assert.doesNotMatch(page.html(), /data-notes-sheet/);
  page.press("open-home-more");
  page.notes.closeNotesSheets(); // 换到别的页面，见 router.js
  assert.equal(page.ui.menu, "");
});

test("一局的「⋯」：分享和删除；删除问过才删，点取消还在", async (t) => {
  const { device, page } = await openLobby(t, { title: "要删的" }, { title: "留着的" });
  const { id } = page.game("要删的");
  page.press("open-saved-menu", { gameId: id });
  const sheet = page.html().split('data-notes-sheet="saved-menu"')[1];
  assert.match(sheet, new RegExp(`data-notes-action="share-game"[^>]*data-game-id="${id}"`));
  assert.match(sheet, new RegExp(`data-notes-action="delete-saved-game"[^>]*data-game-id="${id}"`));

  device.confirm = false;
  page.press("delete-saved-game", { gameId: id, menuItem: "" });
  assert.equal(page.games().length, 2);
  assert.doesNotMatch(page.html(), /data-notes-sheet/, "the menu is closed either way");
  device.confirm = true;
  page.press("open-saved-menu", { gameId: id });
  page.press("delete-saved-game", { gameId: id, menuItem: "" });
  assert.deepEqual(page.titles(), ["留着的"]);

  page.press("open-saved-menu", { gameId: page.game("留着的").id });
  page.press("share-game", { gameId: page.game("留着的").id, menuItem: "" });
  assert.match(page.html(), /data-notes-sheet="share"/);
});

test("批量删除：全选只选看得到的，搜掉的不会还勾着；删完就退出选择", async (t) => {
  const { device, page } = await openLobby(t, { title: "周五" }, { title: "周六" }, { title: "上个月", archived: true });
  page.press("start-saved-selection");
  assert.equal((page.html().match(/type="checkbox"/g) || []).length, 3);
  assert.doesNotMatch(page.html(), /data-notes-action="(open-game|open-saved-menu|toggle-game-favorite)"/, "a tap on a row only ticks it");
  assert.match(page.html(), /data-notes-action="delete-selected-games" disabled/);

  page.press("toggle-saved-selection", { gameId: page.game("上个月").id }, { checked: true });
  assert.match(page.html(), /aria-label="删除已选择的 1 个对局">删除 1</);
  page.press("toggle-saved-search");
  page.actions.handleNotesFieldChange({ dataset: { savedQuery: "" }, value: "周", matches: () => false, closest: () => null });
  assert.deepEqual(page.ui.selectedSavedGameIds, []);
  page.press("select-all-saved-games");
  assert.deepEqual(page.ui.selectedSavedGameIds.sort(), [page.game("周五").id, page.game("周六").id].sort());

  page.press("delete-selected-games");
  assert.equal(device.confirms.at(-1), "删除所选的 2 局？");
  assert.deepEqual(page.games().map((game) => game.title), ["上个月"]);

  page.press("toggle-saved-search");
  page.press("select-all-saved-games");
  page.press("delete-selected-games");
  assert.equal(page.games().length, 0);
  assert.equal(page.ui.savedSelecting, false);
  assert.match(page.html(), /暂无保存对局/);
});

test("批量删除：全选以后再搜索，按钮上的数目跟着变，和真正要删的、确认框里写的一样", async (t) => {
  const { device, page } = await openLobby(t, { title: "周五" }, { title: "周六" }, { title: "聚会" });
  page.press("start-saved-selection");
  page.press("toggle-saved-search");
  page.press("select-all-saved-games");
  assert.match(page.html(), /data-saved-bulk>[^]*?aria-label="删除已选择的 3 个对局">删除 3</);

  // 打字时只换这两块，搜索框还是原来那个。
  const slots = { "[data-saved-results]": { innerHTML: "" }, "[data-saved-bulk]": { innerHTML: "" } };
  const { querySelector } = document;
  document.querySelector = (selector) => slots[selector] || querySelector.call(document, selector);
  const type = (value) => page.actions.handleNotesFieldChange({ dataset: { savedQuery: "" }, value, matches: () => false, closest: () => null });
  const bar = () => slots["[data-saved-bulk]"].innerHTML;
  const before = page.html();
  type("周");
  assert.match(bar(), /aria-label="删除已选择的 2 个对局">删除 2</);
  type("周五");
  assert.match(bar(), /aria-label="删除已选择的 1 个对局">删除 1</);
  assert.equal(page.html(), before);
  // 点「删除」时输入框离开，又报一次同样的字：那一条不能在手指底下换掉，不然就点空了。
  slots["[data-saved-bulk]"] = Object.freeze({ innerHTML: bar() });
  type("周五");
  slots["[data-saved-bulk]"] = { innerHTML: bar() };

  device.confirm = false;
  page.press("delete-selected-games");
  assert.equal(device.confirms.at(-1), "删除所选的 1 局？");
  assert.equal(page.games().length, 3, "取消");
  type("没有这一局");
  assert.match(bar(), /data-notes-action="clear-saved-selection" disabled[^]*data-notes-action="delete-selected-games" disabled>删除</);
  assert.match(slots["[data-saved-results]"].innerHTML, /没有找到/);
});

test("存不下的提示里的「删除旧对局」：直接进到选择", async (t) => {
  const { page } = await openLobby(t, { title: "一局" });
  page.press("view-saved");
  assert.match(page.html(), /data-notes-action="delete-selected-games"/);
  page.press("end-saved-selection");
  assert.doesNotMatch(page.html(), /data-notes-action="delete-selected-games"/);
});
