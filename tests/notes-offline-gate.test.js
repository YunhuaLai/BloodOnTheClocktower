// 什么时候改写成外层格式 4：断网时打开的页面也读得了它之后（notes-offline-gate.js）。在那之前照旧写格式 3。
const test = require("node:test");
const assert = require("node:assert/strict");
const { playLargeGame } = require("./fixtures/large-game.js");
const { bodyKeys, clone, createDevice, DAY_MS, fakeServiceWorker, KEY, largeGames, oldRecord, size } = require("./fixtures/notes-device.js");
const { readStoredNotes } = require("./fixtures/stored-notes.js");

const formatOf = (device) => JSON.parse(device.storage.get(KEY)).schemaVersion;

function edit(page, title) {
  page.games()[0].title = title;
  assert.equal(page.save(), true);
}

test("while an older version still answers offline, the notes stay in the format it can read", async (t) => {
  const device = createDevice(t);
  device.serviceWorker = fakeServiceWorker();
  const old = await largeGames(device, 2);
  device.storage.set(KEY, oldRecord(old));
  const page = await device.open();
  edit(page, "旧版还在的时候");
  await device.settle(4000);
  await device.settle(11000);
  edit(page, "还是旧版");
  const record = JSON.parse(device.storage.get(KEY));
  assert.equal(record.schemaVersion, 3);
  assert.deepEqual(record.games.map((game) => [game.title, game.schemaVersion]), [["还是旧版", 9], ["第 2 场", 9]]);
  assert.deepEqual(record.games[1].phaseSnapshots, old[1].phaseSnapshots);
  assert.deepEqual(bodyKeys(device.storage), []);
  assert.deepEqual([...device.storage.keys()].filter((key) => key.includes(":before-")), []);

  // 这时同步下来的对局也不预先放进 IndexedDB：单键格式用不上。
  await page.notes.stageCloudGames([page.notes.normalizeGame(clone(old[1]), 1)]);
  assert.deepEqual(device.cold.bodies(), []);

  // 新版装好接管之后，下一次保存就改写。这时恰好还在等旧版回答，也不能漏掉。
  device.serviceWorker.replace(4);
  await device.settle(4000);
  edit(page, "新版就绪");
  assert.equal(formatOf(device), 4);
  await device.settle();
  assert.equal(bodyKeys(device.storage).length, 1);
  assert.deepEqual((await device.open()).games().map((game) => game.title), ["新版就绪", "第 2 场"]);
});

test("a current service worker, or none, lets the first save move the notes", async (t) => {
  for (const [name, serviceWorker] of [
    ["current", () => fakeServiceWorker(4)],
    ["newer", () => fakeServiceWorker(5)],
    ["not registered", () => Object.assign(fakeServiceWorker(4), { registration: undefined })],
    ["still installing for the first time", () => Object.assign(fakeServiceWorker(4), { registration: { active: null, installing: {} } })],
    ["not supported", () => undefined],
  ]) {
    await t.test(name, async (t) => {
      const device = createDevice(t);
      device.serviceWorker = serviceWorker();
      device.storage.set(KEY, oldRecord(await largeGames(device, 1)));
      const page = await device.open();
      await device.settle(10);
      edit(page, "第一次保存");
      assert.equal(formatOf(device), 4);
    });
  }
});

test("a version that never gets ready holds the move up for seven days at most, across visits", async (t) => {
  for (const [name, breakIt] of [
    ["the old worker never answers", () => {}],
    ["the registration cannot be read", (worker) => { worker.getRegistration = async () => { throw new Error("no"); }; }],
    ["the registration never comes", (worker) => { worker.getRegistration = () => new Promise(() => {}); }],
  ]) {
    await t.test(name, async (t) => {
      const device = createDevice(t);
      device.serviceWorker = fakeServiceWorker();
      breakIt(device.serviceWorker);
      device.storage.set(KEY, oldRecord(await largeGames(device, 1)));
      const first = await device.open();
      await device.settle(4000);
      edit(first, "第一天");
      assert.equal(formatOf(device), 3);
      device.clock += 6 * DAY_MS;
      const later = await device.open();
      await device.settle(4000);
      edit(later, "第七天");
      assert.equal(formatOf(device), 3);
      device.clock += DAY_MS;
      const last = await device.open();
      await device.settle(4000);
      edit(last, "满七天");
      assert.equal(formatOf(device), 4);
    });
  }
});

test("a save that no longer fits the old format moves the notes at once", async (t) => {
  const device = createDevice(t);
  device.serviceWorker = fakeServiceWorker();
  const raw = oldRecord(await largeGames(device, 3));
  device.storage.set(KEY, raw);
  device.quota = size(device.storage) + 200;
  const page = await device.open();
  page.games().unshift(playLargeGame(page, { title: "放不下的一局" }));
  page.state.notes.activeGameId = page.games()[0].id;
  assert.equal(page.save(), true);
  assert.equal(formatOf(device), 4);
  assert.equal(readStoredNotes(device.storage).games.length, 4);
});

test("rewriting games from an earlier game format in the old layout keeps the original", async (t) => {
  const device = createDevice(t);
  device.serviceWorker = fakeServiceWorker();
  const raw = oldRecord((await largeGames(device, 1)).map((game) => ({ ...game, schemaVersion: 8 })));
  device.storage.set(KEY, raw);
  const page = await device.open();
  edit(page, "升级后");
  assert.equal(JSON.parse(device.storage.get(KEY)).games[0].schemaVersion, 9);
  await device.settle();
  assert.deepEqual(device.cold.backups().map(({ key, value }) => [key[0], value]), [[`${KEY}:before-game-v9`, raw]]);
  edit(page, "再改一次");
  await device.settle();
  assert.equal(device.cold.backups().length, 1, "only the first write keeps a copy");
});
