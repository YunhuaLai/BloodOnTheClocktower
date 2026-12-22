// 对局存储在意外情况下不丢数据：标签页被冻结、两个标签页同时保存、IndexedDB 不回应、写入失败、整理途中又保存。
const test = require("node:test");
const assert = require("node:assert/strict");
const { playLargeGame } = require("./fixtures/large-game.js");
const { bodyKeys, clone, createDevice, KEY, largeGames, oldRecord } = require("./fixtures/notes-device.js");
const { readStoredNotes } = require("./fixtures/stored-notes.js");

const titles = (page) => page.games().map((game) => game.title);

async function openWithGames(device, names) {
  const page = await device.open();
  for (const title of names) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.state.notes.activeGameId = page.games()[0].id;
  assert.equal(page.save(), true);
  await device.settle();
  return page;
}

test("a tab that was frozen after downloading a game does not rely on a body another tab has cleaned up since", async (t) => {
  const device = createDevice(t);
  const frozen = await openWithGames(device, ["甲", "乙"]);
  const cloud = frozen.notes.normalizeGame({ ...clone(frozen.games()[1]), title: "乙（云端版本）" }, 1);
  await frozen.notes.stageCloudGames([cloud]);
  const before = device.cold.bodies().length;

  await device.open();
  await device.settle(61000);
  await device.settle(61000);
  assert.equal(device.cold.bodies().length, before - 1, "the other tab saw a body nobody refers to");

  assert.equal(frozen.notes.commitNotesCloudChanges({
    spaceToken: frozen.notes.getNotesSpaceToken(), games: [frozen.games()[0], cloud], sync: {},
  }), true);
  const next = await device.open();
  assert.deepEqual(titles(next).sort(), ["乙（云端版本）", "甲"].sort());
  assert.deepEqual([...next.notes.protectedGameIds()], []);
});

test("a body that disappeared while the page still has the game is written back", async (t) => {
  for (const indexedDB of [true, false]) {
    await t.test(indexedDB ? "from IndexedDB" : "from localStorage", async (t) => {
      const device = createDevice(t, { indexedDB });
      const page = await openWithGames(device, ["甲", "乙"]);
      device.cold.stores.get("bodies")?.clear();
      for (const key of bodyKeys(device.storage)) device.storage.delete(key);
      page.games()[0].title = "甲（改）";
      assert.equal(page.save(), true);
      await device.settle();
      await device.settle(6000);
      const next = await device.open();
      assert.deepEqual(titles(next), ["甲（改）", "乙"]);
    });
  }
});

test("two tabs saving different games at the same moment never lose a whole game", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const first = await openWithGames(device, ["甲", "乙"]);
  const second = await device.open();
  second.games();
  const before = device.storage.get(KEY);

  first.games()[1].title = "乙（改）";
  assert.equal(first.save(), true);
  // 第二个标签页检查「索引没变」时，第一个的写入还没到。
  const { localStorage } = global.window;
  const read = localStorage.getItem;
  localStorage.getItem = (key) => (key === KEY ? before : read(key));
  second.games()[0].title = "甲（改）";
  assert.equal(second.save(), true);
  localStorage.getItem = read;
  await device.settle(6000);
  await device.settle(61000);
  await device.settle(61000);

  const next = await device.open();
  assert.deepEqual(titles(next), ["甲（改）", "乙"], "the later save wins, and the game it still names is whole");
  assert.deepEqual([...next.notes.protectedGameIds()], []);
});

test("old copies are given up only when space runs out, not for other write errors", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const page = await openWithGames(device, ["甲"]);
  device.storage.set(`${KEY}:before-game-v5`, "旧的原文");
  for (const failName of ["SecurityError", "UnknownError"]) {
    device.failName = failName;
    device.failKeys = () => true;
    page.games()[0].title += "改";
    assert.equal(page.save(), false);
    assert.equal(page.notes.getNotesSaveProblem(), "write-failed");
    assert.ok(device.storage.has(`${KEY}:before-game-v5`), failName);
  }
  // Firefox 的名字不一样，也是空间不足。
  device.failName = "NS_ERROR_DOM_QUOTA_REACHED";
  device.failKeys = () => device.storage.has(`${KEY}:before-game-v5`);
  assert.equal(page.notes.flushNotesState(), true);
  assert.equal(device.storage.has(`${KEY}:before-game-v5`), false);
  assert.equal(readStoredNotes(device.storage).games[0].title, "甲改改");
});

test("an IndexedDB transaction that never ends fails after a while instead of holding up the cloud sync", async (t) => {
  const device = createDevice(t);
  const page = await openWithGames(device, ["甲"]);
  const [pulled] = (await largeGames(device, 1)).map((game) => page.notes.normalizeGame(game, 1));
  device.cold.hang = (kind) => kind === "put";
  let done = false;
  const staging = page.notes.stageCloudGames([pulled]).then(() => { done = true; });
  await device.settle(5000);
  assert.equal(done, false);
  await device.settle(6000);
  assert.equal(done, true, "the sync goes on without IndexedDB");
  await staging;
  assert.equal(page.notes.commitNotesCloudChanges({
    spaceToken: page.notes.getNotesSpaceToken(), games: [...page.games(), pulled], sync: {},
  }), true);
  assert.ok(bodyKeys(device.storage).length >= 1, "the downloaded game is in localStorage");

  // 迟到的写入终于完成：多出来的正文没人引用，过后收走。
  device.cold.release();
  const next = await device.open();
  await device.settle();
  await device.settle(61000);
  await device.settle(61000);
  assert.equal(next.games().length, 2);
  assert.equal(device.cold.bodies().length, 1);
  assert.equal((await device.open()).games().length, 2);
});

test("a move to IndexedDB that never finishes leaves the game in localStorage, and is tried again", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.state.notes.activeGameId = page.games()[0].id;
  page.save();
  device.cold.hang = (kind) => kind === "put";
  await device.settle();
  await device.settle(11000);
  assert.equal(bodyKeys(device.storage).length, 2);
  // 那个事务始终没有结束；重新连接之后照常。它最后迟到完成也不碍事。
  device.cold.hang = null;
  await device.settle(61000);
  assert.equal(bodyKeys(device.storage).length, 1);
  device.cold.release();
  assert.deepEqual(titles(await device.open()), ["甲", "乙"]);
});

test("saving while the notes are being tidied up runs the tidying once more", async (t) => {
  const device = createDevice(t);
  const games = await largeGames(device, 3);
  const raw = oldRecord(games);
  device.storage.set(KEY, raw);
  // 打开页面后的第一次整理还没结束，就保存了第一次改动（也就是迁移）。
  device.cold.hang = () => true;
  const opening = device.open();
  const page = await opening;
  await device.settle(1100);
  page.games()[0].title = "整理途中的修改";
  assert.equal(page.save(), true);
  await device.settle(1100);
  assert.equal(device.storage.get(`${KEY}:before-storage-v4`), raw, "a refresh right now keeps the original");
  assert.equal(bodyKeys(device.storage).length, 3);

  device.cold.release();
  await device.settle(0);
  assert.equal(bodyKeys(device.storage).length, 1);
  assert.equal(device.cold.bodies().length, 2);
  assert.deepEqual(device.cold.backups().map(({ value }) => value), [raw]);
  assert.equal(device.storage.has(`${KEY}:before-storage-v4`), false);
});

test("a refresh right after the first save still finds the record from before the move", async (t) => {
  const device = createDevice(t);
  const raw = oldRecord(await largeGames(device, 2));
  device.storage.set(KEY, raw);
  const page = await device.open();
  page.games()[0].title = "改了就刷新";
  assert.equal(page.save(), true);
  await device.open();
  await device.settle();
  assert.deepEqual(device.cold.backups().map(({ value }) => value), [raw]);
});
