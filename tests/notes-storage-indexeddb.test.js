// 对局正文搬进 IndexedDB 和读回来：什么时候搬、什么时候删、读不到时的保护、迁移前原文的保留期、回滚到旧格式。
const test = require("node:test");
const assert = require("node:assert/strict");
const { playLargeGame } = require("./fixtures/large-game.js");
const { bodyKeys, clone, createDevice, DAY_MS, KEY, largeGames, oldRecord, size } = require("./fixtures/notes-device.js");

test("games not being played move to IndexedDB, and dozens of them no longer fill localStorage", async (t) => {
  const device = createDevice(t, { quota: 400000 });
  const page = await device.open();
  for (let index = 0; index < 20; index += 1) {
    const game = playLargeGame(page, { title: `第 ${index + 1} 场` });
    page.games().unshift(game);
    page.state.notes.activeGameId = game.id;
    assert.equal(page.save(), true, `game ${index + 1}`);
    await device.settle();
  }
  assert.equal(bodyKeys(device.storage).length, 1, "only the active game stays");
  assert.ok(size(device.storage) < 100000);

  const next = await device.open();
  assert.equal(next.games().length, 20);
  assert.equal(next.games()[19].title, "第 1 场");
  assert.deepEqual(clone(next.games()[19].phaseSnapshots), clone(page.games()[19].phaseSnapshots));
  assert.deepEqual([...next.notes.protectedGameIds()], []);
  assert.deepEqual([...next.notes.getNotesDeletedGameIds()], []);
});

test("a body leaves localStorage only once IndexedDB has it", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.state.notes.activeGameId = page.games()[0].id;
  page.save();
  device.cold.fail = (kind) => kind === "put";
  await device.settle();
  assert.equal(bodyKeys(device.storage).length, 2);
  device.cold.fail = null;
  page.games()[0].title = "甲（改）";
  page.save();
  await device.settle();
  await device.settle(6000);
  assert.equal(bodyKeys(device.storage).length, 1);
  assert.deepEqual((await device.open()).games().map((game) => game.title), ["甲（改）", "乙"]);
});

test("replaced bodies are cleared from IndexedDB after a minute, and never while an index names them", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.state.notes.activeGameId = page.games()[0].id;
  page.save();
  await device.settle();
  const [old] = device.cold.bodies();
  page.games()[1].title = "乙（改）";
  page.save();
  await device.settle();
  assert.ok(device.cold.bodies().includes(old), "a crash could still bring the old index back");
  await device.settle(61000);
  await device.settle(61000);
  assert.ok(!device.cold.bodies().includes(old));
  assert.equal(device.cold.bodies().length, 1);

  // 索引读不出来时一份都不删。
  device.storage.set(KEY, "not json");
  await (await device.open()).notes.startNotesStorage();
  await device.settle(61000);
  await device.settle(61000);
  assert.equal(device.cold.bodies().length, 1);
});

test("another tab moving bodies to IndexedDB does not disturb this one", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.state.notes.activeGameId = page.games()[0].id;
  page.save();
  const { settleNotesStorage } = await page.load("notes/notes-storage.js");
  const index = device.storage.get(KEY);
  await settleNotesStorage(global.window.localStorage);
  assert.equal(device.storage.get(KEY), index);
  page.games()[0].title = "继续编辑";
  assert.equal(page.save(), true);
  assert.equal(page.notes.getNotesSaveProblem(), "");
});

test("games whose bodies cannot be read yet are neither lost, nor deleted, nor synced, and come back by themselves", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙", "丙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.state.notes.activeGameId = page.games()[2].id;
  page.save();
  await device.settle();
  const ids = page.games().map((game) => game.id);

  // IndexedDB 一直不回应：页面照常打开，只是先少两局。
  device.cold.silent = true;
  const slow = await device.open({ start: false });
  void slow.notes.startNotesStorage();
  assert.deepEqual(slow.games().map((game) => game.title), ["丙"]);
  await device.settle(3500);
  assert.equal(slow.notes.getNotesSaveProblem(), "games-missing");
  assert.deepEqual([...slow.notes.protectedGameIds()], ids.slice(0, 2));
  assert.equal(slow.notes.dropMissingGames(), false, "they are most likely still there");
  slow.games()[0].title = "丙（改）";
  assert.equal(slow.save(), true);
  assert.deepEqual([...slow.notes.getNotesDeletedGameIds()], []);
  assert.deepEqual(new Set(JSON.parse(device.storage.get(KEY)).games.map((entry) => entry.id)), new Set(ids));

  device.cold.silent = false;
  const next = await device.open();
  assert.deepEqual(next.games().map((game) => game.title).sort(), ["丙（改）", "乙", "甲"].sort());
  assert.equal(next.notes.getNotesSaveProblem(), "");

  // 切到这个空间时才发现正文被别的标签页搬走了：读回来之后补进列表，并通知页面重画。
  const other = await device.open();
  other.notes.switchNotesSpace("a");
  const { listColdBodies, deleteColdBodies, putColdBodies, readColdBodies } = await other.load("notes/notes-cold-store.js");
  assert.ok((await listColdBodies()).length >= 2);
  const late = await device.open({ start: false });
  const redraws = [];
  late.notes.onNotesSpaceChange(() => assert.fail("the space did not change"));
  late.notes.onNotesUnreadChange(({ added }) => added && redraws.push(late.games().length));
  assert.equal(late.games().length, 1);
  await device.settle(10);
  assert.equal(late.games().length, 3);
  assert.deepEqual(redraws, [3]);
  assert.equal(late.notes.getNotesSaveProblem(), "");

  // 正文真的没了：可以放弃记录，但不算删除，云同步会重新取回。
  const bodies = await readColdBodies();
  await deleteColdBodies([...bodies.keys()]);
  const damaged = await device.open();
  damaged.games();
  await device.settle(3500);
  assert.deepEqual(damaged.notes.getMissingGames(), { count: 2, droppable: true });
  assert.equal(damaged.notes.dropMissingGames(), true);
  assert.equal(damaged.notes.getNotesSaveProblem(), "");
  assert.deepEqual([...damaged.notes.getNotesDeletedGameIds()], []);
  assert.deepEqual([...damaged.notes.protectedGameIds()], []);
  assert.equal(typeof putColdBodies, "function");
});

test("a storyteller's shield stored with a game is taken over when that game is read late, too", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  const shielded = Object.assign(page.games()[0], { mode: "storyteller" });
  shielded.storyteller = { ...shielded.storyteller, privacyShield: true };
  page.state.notes.activeGameId = page.games()[1].id;
  page.save();
  await device.settle();

  const late = await device.open({ start: false });
  const { isStoryShielded } = await late.load("notes/notes-story-shield.js");
  assert.deepEqual(late.games().map((game) => game.title), ["乙"]);
  await device.settle(10);
  const found = late.games().find((game) => game.title === "甲");
  assert.equal(isStoryShielded(found), true);
  assert.equal(found.storyteller.privacyShield, false);
});

test("an old copy of a game whose body is gone is kept, and restores it", async (t) => {
  const device = createDevice(t);
  const old = await largeGames(device, 2);
  device.storage.set("botc-game-notes-v2", oldRecord(old));
  const page = await device.open();
  assert.equal(page.notes.resolveNotesImport("pending", true), true);
  await device.settle();
  assert.equal(page.notes.getLegacyNotesCleanup().ready, true);

  const { deleteColdBodies } = await page.load("notes/notes-cold-store.js");
  await deleteColdBodies(device.cold.bodies());
  const damaged = await device.open();
  assert.equal(damaged.games().length, 1);
  await device.settle(3500);
  const plan = damaged.notes.getLegacyNotesCleanup();
  assert.deepEqual([plan.missing, plan.exportable, plan.ready], [1, 1, false]);
  assert.equal(damaged.notes.clearLegacyNotesCopies(), null);
  assert.ok(device.storage.has("botc-game-notes-v2"));

  assert.equal(damaged.notes.dropMissingGames(), true);
  assert.equal(damaged.notes.importNotesBackup(damaged.notes.createLegacyCopiesBackup()), 1);
  assert.deepEqual(damaged.games().map((game) => game.id).sort(), old.map((game) => game.id).sort());
  assert.equal(damaged.notes.getLegacyNotesCleanup().ready, true);
});

test("downloaded games go straight to IndexedDB, so a long history fits on a new device", async (t) => {
  const device = createDevice(t, { quota: 150000 });
  const games = await largeGames(device, 6);
  const page = await device.open();
  page.games();
  const pulled = games.map((game, index) => page.notes.normalizeGame(game, index));
  await page.notes.stageCloudGames(pulled);
  const sync = { bases: { [pulled[0].id]: { revision: 1, digest: "x" } } };
  assert.equal(page.notes.commitNotesCloudChanges({ spaceToken: page.notes.getNotesSpaceToken(), games: pulled, sync }), true);
  assert.equal(bodyKeys(device.storage).length, 0);
  const next = await device.open();
  assert.deepEqual(next.games().map((game) => game.title), games.map((game) => game.title));
  assert.deepEqual(next.notes.getNotesSyncMetadata(), { ...sync });
});

test("a downloaded game that changed after it was packed is stored as it is when it is saved", async (t) => {
  const device = createDevice(t);
  const games = await largeGames(device, 2);
  const page = await device.open();
  page.games();
  const pulled = games.map((game, index) => page.notes.normalizeGame(game, index));
  await page.notes.stageCloudGames(pulled);
  pulled[1].title = "打包之后改的";
  assert.equal(page.notes.commitNotesCloudChanges({ spaceToken: page.notes.getNotesSpaceToken(), games: pulled, sync: {} }), true);
  const next = await device.open();
  assert.deepEqual(next.games().map((game) => game.title), [games[0].title, "打包之后改的"]);
});

test("guest games that another tab moved to IndexedDB can be imported at the first try", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙", "丙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.state.notes.activeGameId = page.games()[0].id;
  page.save();
  page.notes.switchNotesSpace("account-a");
  assert.equal(page.notes.getNotesImportOptions().guest, 3);
  const inLocalStorage = bodyKeys(device.storage).length;
  await device.open();
  await device.settle();
  assert.ok(bodyKeys(device.storage).length < inLocalStorage, "the other tab moved them");
  // The login card is drawn, and a moment later the player presses the button.
  page.notes.getNotesImportOptions();
  await device.settle(0);
  assert.equal(page.notes.getNotesImportOptions().guest, 3);
  assert.equal(page.notes.resolveNotesImport("guest", true), true);
  assert.equal(page.games().length, 3);
});

test("copies from before an upgrade move out of localStorage, are listed per space, and expire after 30 days", async (t) => {
  const device = createDevice(t);
  device.storage.set(`${KEY}:before-game-v4`, "旧的原文");
  device.storage.set("botc-game-notes-v3:account:a:before-game-v9", "别人的原文");
  const page = await device.open();
  await device.settle();
  assert.ok(![...device.storage.keys()].some((key) => key.includes(":before-")));
  const { listNotesBackups } = await page.load("notes/notes-storage.js");
  const [mine] = (await listNotesBackups(global.window.localStorage)).filter(({ name }) => name.startsWith(`${KEY}:`));
  assert.equal(await mine.read(), "旧的原文");
  assert.equal(mine.expiresAt - mine.savedAt, 30 * DAY_MS);
  await mine.remove();
  assert.equal(device.cold.backups().length, 1);
  await device.open();
  await device.settle(10);
  await device.settle(31 * DAY_MS);
  assert.equal(device.cold.backups().length, 0);
});

test("rolling back: the same code with the old write format turns the space back into one key", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  const games = ["甲", "乙", "丙"].map((title) => playLargeGame(page, { title, rounds: 3 }));
  page.games().push(...games);
  page.state.notes.activeGameId = games[0].id;
  page.save();
  await device.settle();

  const patch = { file: "notes/notes-storage.js", from: "NOTES_WRITE_FORMAT = 4", to: "NOTES_WRITE_FORMAT = 3" };
  const back = await device.open({ patch });
  back.games()[0].title = "甲（回滚后）";
  assert.equal(back.save(), true);
  const record = JSON.parse(device.storage.get(KEY));
  assert.equal(record.schemaVersion, 3);
  assert.deepEqual(record.games.map((game) => [game.title, game.schemaVersion]), [["甲（回滚后）", 9], ["乙", 9], ["丙", 9]]);
  assert.deepEqual(record.games[2].phaseSnapshots, clone(games[2].phaseSnapshots));
  await device.settle(61000);
  await device.settle(61000);
  assert.deepEqual(bodyKeys(device.storage), []);
  assert.deepEqual(device.cold.bodies(), []);

  // 之后再升级，照常搬回新布局。
  const again = await device.open();
  again.games()[0].title = "甲（再升级）";
  assert.equal(again.save(), true);
  assert.equal(JSON.parse(device.storage.get(KEY)).schemaVersion, 4);
});
