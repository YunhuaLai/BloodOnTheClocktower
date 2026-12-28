// 对局列表上的「导入备份」：首页的链接、分享面板和存储提示都把人带到这里，所以列表空着或有对局时都要有，
// 选完文件要立刻看到对局。导入规则本身在 notes-legacy-backup-import.test.js 等处测。
const test = require("node:test");
const assert = require("node:assert/strict");
const { playLargeGame } = require("./fixtures/large-game.js");
const { createDevice } = require("./fixtures/notes-device.js");

// 一台设备上打开着的 /notes。choose() 等于点「导入备份」再选好文件；手机的选文件界面开着时页面可能重画，
// 所以选文件用的输入框和页面分开放，onOpen 在它开着时调用。
async function openList(t, device = createDevice(t)) {
  const page = await device.open();
  window.location.pathname = "/notes";
  page.route = await page.load("routes/notes.js");
  page.shell = await page.load("notes/notes-shell.js");
  page.screen = () => page.state.notes.ui.screen;
  page.html = () => device.app.innerHTML;
  const { querySelector } = document;
  document.querySelector = (selector) => {
    if (selector !== "[data-notes-import]") return querySelector(selector);
    // 每次重画都是一个新的输入框。
    if (page.drawnFrom !== page.html()) {
      page.drawnFrom = page.html();
      page.picker = page.html().includes("data-notes-import") ? { files: [], value: "", clicks: 0, click() { this.clicks += 1; } } : null;
    }
    return page.picker;
  };
  page.choose = async (text, onOpen = () => {}) => {
    page.route.handleNotesAction({ dataset: { notesAction: "import-games" }, closest: () => null, matches: () => false });
    const { picker } = page;
    assert.equal(picker.clicks, 1, "the file chooser opens");
    onOpen();
    Object.assign(picker, { files: [{ size: text.length, text: async () => text }], value: "C:\\fakepath\\backup.json" });
    await picker.onchange();
    assert.equal(picker.value, "", "the same file can be chosen again");
  };
  page.shell.renderNotesPage();
  return { device, page };
}

// 另一台设备导出的一局。
async function exportedGame(t, title) {
  const page = await createDevice(t).open();
  const { createGameBackupEnvelope } = await page.load("notes/notes-backup.js");
  return JSON.stringify(createGameBackupEnvelope(playLargeGame(page, { title, rounds: 1 })));
}

const cards = (html) => [...html.matchAll(/<strong>([^<]*)<\/strong><small>/g)].map((match) => match[1]);
const importButton = /data-notes-action="import-games"[^>]*><svg[^]*?<\/svg>(?:<span>)?导入备份</;

test("新手机上：列表空着也能导入，选完文件立刻在列表里看到", async (t) => {
  const backup = await exportedGame(t, "旧手机上的局");
  const { device, page } = await openList(t);
  assert.match(page.html(), /暂无保存对局/);
  assert.match(page.html(), importButton);

  await page.choose(backup);
  assert.deepEqual(cards(page.html()), ["旧手机上的局"]);
  assert.equal(page.screen(), "home");
  assert.match(device.alerts.at(-1), /已恢复 1 个对局/);

  // 有对局以后按钮还在，规则和「我的」页是同一套：内容相同的跳过。
  await page.choose(backup);
  assert.deepEqual(cards(page.html()), ["旧手机上的局"]);
  assert.match(device.alerts.at(-1), /没有新的对局需要恢复：1 局和本机相同，已跳过/);
});

test("选文件的界面开着时列表重画了（刚好同步完）：选好的文件照样导入", async (t) => {
  const backup = await exportedGame(t, "同步时导入的局");
  const { page } = await openList(t);
  let before;
  await page.choose(backup, () => {
    before = page.picker;
    page.games().push(playLargeGame(page, { title: "刚同步下来的局", rounds: 1 }));
    page.shell.renderNotesPage();
    assert.notEqual(document.querySelector("[data-notes-import]"), before, "the field that was tapped is off the page");
  });
  assert.deepEqual(cards(page.html()).sort(), ["刚同步下来的局", "同步时导入的局"].sort());
});

test("文件还没读完就去了别的页面：照样存下，不把列表画到那一页上", async (t) => {
  const backup = await exportedGame(t, "读得很慢的局");
  const { device, page } = await openList(t);
  await page.choose(backup, () => {
    window.location.pathname = "/roles";
    device.app.innerHTML = "角色目录";
  });
  assert.equal(page.html(), "角色目录");
  assert.deepEqual(page.games().map((game) => game.title), ["读得很慢的局"]);
  assert.match(device.alerts.at(-1), /已恢复 1 个对局/);
});

test("不是备份的文件：说明原因，列表不变", async (t) => {
  const { device, page } = await openList(t);
  const html = page.html();
  await page.choose("{ 没下载完");
  assert.match(device.alerts.at(-1), /不是有效的对局备份/);
  assert.equal(page.html(), html);
});

test("「我的」页的输入框自己接着选好的文件（profile.js），点按钮不换掉它", async (t) => {
  const { page } = await openList(t);
  const own = () => {};
  const picker = document.querySelector("[data-notes-import]");
  picker.onchange = own;
  page.route.handleNotesAction({ dataset: { notesAction: "import-games" }, closest: () => null, matches: () => false });
  assert.equal(picker.clicks, 1);
  assert.equal(picker.onchange, own);
});

test("说「导入备份」在哪里的地方，和它实际在的地方一致", async (t) => {
  const { device, page } = await openList(t);
  assert.match(page.html(), /<h1>对局<\/h1>/);

  // 首页：本机没有对局时才有，打开的就是列表。
  const { renderHome } = await page.load("catalog-home.js");
  renderHome();
  assert.match(page.html(), /<a class="secondary-link" href="\/notes\?import=1" data-link><svg[^]*?<\/svg>导入备份<\/a>/);

  // 分享面板：对方拿到文件以后照着做。
  page.games().push(playLargeGame(page, { title: "要发出去的局", rounds: 1 }));
  const { openSharePanel } = await page.load("notes/notes-share.js");
  assert.ok(openSharePanel(page.games()[0].id));
  page.shell.renderNotesPage();
  assert.match(page.html(), /对方打开「对局」页，点右上角的「⋯」，再点「导入备份」选这个文件即可/);

  // 有对局以后它就在「⋯」里。
  const { closeSharePanel } = await page.load("notes/notes-share.js");
  closeSharePanel({ silent: true });
  page.shell.renderNotesPage();
  assert.match(page.html(), /<h1>对局<\/h1>\s*<div class="notes-page-bar-actions">[^]*?data-notes-action="open-home-more"/);
  assert.doesNotMatch(page.html(), importButton);
  page.state.notes.ui.menu = "home-more";
  page.shell.renderNotesPage();
  assert.match(page.html(), importButton);

  // 分享的文件真的能从这里导入（只含公开信息，不是完整备份）。
  const shared = JSON.stringify((await page.load("notes/notes-share.js")).createSharePayload(page.games()[0]));
  const { page: receiver } = await openList(t);
  await receiver.choose(shared);
  assert.deepEqual(cards(receiver.html()), ["要发出去的局"]);
});

test("旧版页面又改了笔记：提示里说的导入按钮就在列表上", async (t) => {
  const device = createDevice(t);
  const legacyKey = "botc-game-notes-v2";
  const legacy = (...ids) => JSON.stringify({ games: ids.map((id) => ({ id, title: id })) });
  device.write(legacyKey, legacy("old"));
  const { page } = await openList(t, device);
  device.write(legacyKey, legacy("old", "later"));
  page.emit({ key: legacyKey, newValue: device.storage.get(legacyKey) });
  assert.equal(page.notes.getNotesSaveProblem(), "legacy-changed");
  page.shell.renderNotesPage();
  assert.match(page.html(), /再到「对局」页点右上角的「⋯」，用「导入备份」恢复需要的对局/);
  assert.match(page.html(), /data-notes-action="open-home-more"/);
  // 微信里导出的是一段文字，选不了文件。
  window.navigator = { userAgent: "MicroMessenger/8.0.60" };
  page.shell.renderNotesPage();
  assert.match(page.html(), /点「导出旧版数据」复制出来，再到「我的 → 对局备份」里粘贴/);
  assert.doesNotMatch(page.html(), /「导入备份」/);
  delete window.navigator;
  page.state.notes.ui.menu = "home-more";
  page.shell.renderNotesPage();
  assert.match(page.html(), importButton);
});
