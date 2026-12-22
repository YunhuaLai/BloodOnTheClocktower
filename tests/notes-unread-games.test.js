// 有对局存着却读不到时：三个页面都要说明，「备份全部」要先说缺几局。不能让人以为对局没了，或以为备份是完整的。
const test = require("node:test");
const assert = require("node:assert/strict");
const { playLargeGame } = require("./fixtures/large-game.js");
const { createDevice, KEY } = require("./fixtures/notes-device.js");

// 三局：「丙」正在玩，另外两局在 IndexedDB 里。active 为 false 时三局都在 IndexedDB 里。
async function deviceWithColdGames(t, { active = true } = {}) {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙", "丙"]) page.games().push(playLargeGame(page, { title, rounds: 1 }));
  page.state.notes.activeGameId = active ? page.games()[2].id : "";
  page.save();
  await device.settle();
  return device;
}

// 打开页面，IndexedDB 一直不回应。screens() 依次画出 /notes、首页，返回它们的 HTML。
async function openSlowly(device) {
  device.cold.silent = true;
  const page = await device.open({ start: false });
  void page.notes.startNotesStorage();
  const { renderNotesPage } = await page.load("notes/notes-shell.js");
  const { renderHome } = await page.load("catalog-home.js");
  page.screens = () => [renderNotesPage, renderHome].map((render) => {
    render();
    return device.app.innerHTML;
  });
  page.actions = await page.load("notes/notes-game-actions.js");
  return page;
}

// 导出的文件不真的下载，内容放进 device.downloads。
function captureDownloads(t, device) {
  device.downloads = [];
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = (blob) => { device.downloads.push(blob); return "blob:test"; };
  URL.revokeObjectURL = () => {};
  global.document.createElement = () => ({ click() {}, remove() {} });
  global.document.body.append = () => {};
  t.after(() => Object.assign(URL, { createObjectURL, revokeObjectURL }));
}

test("the notes list and the home page say that games are being read, then that they cannot be read", async (t) => {
  const device = await deviceWithColdGames(t);
  const page = await openSlowly(device);
  for (const html of page.screens()) {
    assert.match(html, /正在读取本机的 2 局对局/);
    assert.match(html, /丙/);
  }
  await device.settle(3500);
  for (const html of page.screens()) {
    assert.match(html, /另有 2 局的内容暂时读不出来。记录还在，没有被删除/);
    assert.doesNotMatch(html, /正在读取/);
  }
});

test("with nothing readable, no page claims that there are no games", async (t) => {
  const device = await deviceWithColdGames(t, { active: false });
  const page = await openSlowly(device);
  for (const html of page.screens()) {
    assert.match(html, /正在读取本机的 3 局对局/);
    assert.doesNotMatch(html, />暂无保存对局|data-unread-games="[^"]*" hidden/);
  }
  await device.settle(3500);
  for (const html of page.screens()) assert.match(html, />有 3 局的内容暂时读不出来/);

  // 一局都没有存过的设备照旧。
  const empty = createDevice(t);
  const fresh = await openSlowly(empty);
  const [notes, home] = fresh.screens();
  assert.match(notes, />暂无保存对局。</);
  assert.doesNotMatch(home, /homeRecentTitle/);
});

test("a notice already on the page changes in place, and the list is redrawn when the games turn up", async (t) => {
  const device = await deviceWithColdGames(t);
  const page = await openSlowly(device);
  page.games();
  const slot = { dataset: { unreadGames: "" }, textContent: "", hidden: true };
  device.app.querySelectorAll = () => [slot];
  const changes = [];
  page.notes.onNotesUnreadChange(({ added }) => changes.push(added));
  await device.settle(3500);
  assert.match(slot.textContent, /另有 2 局的内容暂时读不出来/);
  assert.equal(slot.hidden, false);
  assert.deepEqual(changes, [0]);

  // 这次打开时 IndexedDB 只是慢：补进来之后，提示消失，首页的列表也跟着更新。
  device.cold.silent = false;
  device.cold.hang = () => true;
  const late = await device.open({ start: false });
  void late.notes.startNotesStorage();
  const { renderHome } = await late.load("catalog-home.js");
  late.state.currentPath = "/";
  renderHome();
  assert.doesNotMatch(device.app.innerHTML, /甲/);
  await device.settle(1000);
  device.cold.release();
  await device.settle(0);
  assert.match(device.app.innerHTML, /甲/);
  assert.equal(slot.hidden, true);
  assert.equal(slot.textContent, "");
});

test("backing up everything says how many games it will lack, and asks first", async (t) => {
  const device = await deviceWithColdGames(t);
  const page = await openSlowly(device);
  captureDownloads(t, device);
  page.games();
  await device.settle(3500);

  device.confirm = false;
  page.actions.exportAllGames();
  assert.match(device.confirms.at(-1), /会缺 2 局，只包含现在读得到的 1 局/);
  assert.match(device.confirms.at(-1), /暂时读不出来/);
  assert.equal(device.downloads.length, 0);
  device.confirm = true;
  page.actions.exportAllGames();
  assert.deepEqual(JSON.parse(await device.downloads[0].text()).games.map((game) => game.title), ["丙"]);

  // 放弃记录之前也要说清楚：备份里没有它们。
  const { handleNotesAction } = await page.load("notes-actions.js");
  device.confirm = false;
  handleNotesAction({ dataset: { notesAction: "drop-missing-games" } });
  assert.match(device.confirms.at(-1), /「导出备份」里没有这几局/);
  const { renderNotesSaveAlert } = await page.load("notes/notes-save-alert.js");
  assert.match(renderNotesSaveAlert("home"), /导出的备份里没有这几局/);
  assert.equal(page.notes.getUnreadGames().missing, 2, "declining keeps the records");
});

test("a backup without any readable game explains why instead of saying there is nothing", async (t) => {
  const device = await deviceWithColdGames(t, { active: false });
  const page = await openSlowly(device);
  captureDownloads(t, device);
  page.actions.exportAllGames();
  assert.match(device.alerts.at(-1), /现在没有能备份的对局。正在读取本机的 3 局对局/);
  assert.equal(device.downloads.length, 0);
});

test("games saved by a newer version, or broken, are missing from the backup too, and it says so", async (t) => {
  const device = await deviceWithColdGames(t);
  const page = await device.open();
  const record = { schemaVersion: 3, activeGameId: "", games: [
    { ...page.games()[2], schemaVersion: 9 }, { id: "future", schemaVersion: 9000, players: [] },
  ], deletedGameIds: [], imports: {}, sync: {}, drafts: {} };
  device.storage.set(KEY, JSON.stringify(record));
  device.cold.silent = false;
  const next = await openSlowly(device);
  captureDownloads(t, device);
  device.confirm = false;
  next.actions.exportAllGames();
  assert.match(device.confirms.at(-1), /会缺 1 局/);
  assert.match(device.confirms.at(-1), /由更新版本的应用保存/);
  for (const html of next.screens()) assert.match(html, /另有 1 局由更新版本的应用保存/);

  // 整个空间都是更新的外层格式：一局都读不了，但仍说得出有几局。
  device.storage.set(KEY, JSON.stringify({ ...record, schemaVersion: 99 }));
  const blocked = await openSlowly(device);
  for (const html of blocked.screens()) assert.match(html, />有 2 局由更新版本的应用保存/);
  blocked.actions.exportAllGames();
  assert.match(device.alerts.at(-1), /有 2 局由更新版本的应用保存/);
});

test("a complete backup is exported without questions", async (t) => {
  const device = await deviceWithColdGames(t);
  const page = await device.open();
  captureDownloads(t, device);
  (await page.load("notes/notes-game-actions.js")).exportAllGames();
  assert.deepEqual(device.confirms, []);
  assert.equal(JSON.parse(await device.downloads[0].text()).games.length, 3);
});
