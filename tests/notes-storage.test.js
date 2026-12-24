// 对局在本机的存放（notes-storage.js、notes-pack.js）：体积、从单键旧格式迁移、写入中途失败、迁移前原文，以及恢复备份去重。
// 和 IndexedDB 有关的在 notes-storage-indexeddb.test.js。
const test = require("node:test");
const assert = require("node:assert/strict");
const { playLargeGame } = require("./fixtures/large-game.js");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { bodyKeys, clone, createDevice, DAY_MS, KEY, largeGames, oldRecord, size } = require("./fixtures/notes-device.js");

test("a full 12-player, 8-round game takes under a quarter of the old format, and nothing is lost", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const page = await device.open();
  const game = playLargeGame(page);
  const full = clone(game);
  const before = oldRecord([game]).length;
  assert.ok(before > 250000, `the sample is a realistic worst case (${before})`);
  assert.ok(JSON.stringify(game.phaseSnapshots).length / before > 0.8, "phase snapshots are most of it");

  page.games().unshift(game);
  page.state.notes.activeGameId = game.id;
  assert.equal(page.save(), true);
  const after = size(device.storage);
  assert.ok(after < before / 4, `${after} of ${before}`);
  assert.deepEqual(clone(readStoredNotes(device.storage).games[0]), { ...full, schemaVersion: 9 });

  // 每个阶段回放出来的内容都和保存前一样，云同步看到的内容摘要也没变。
  const reloaded = (await device.open()).games()[0];
  for (const { at } of Object.values(full.phaseSnapshots)) {
    assert.deepEqual(page.replay.restorePhase(reloaded, { at }), page.replay.restorePhase(game, { at }));
  }
  assert.deepEqual(clone(reloaded.phaseSnapshots), full.phaseSnapshots);
  assert.equal(page.digest(reloaded), page.digest(page.notes.normalizeGame(full, 0)));
});

test("later rounds add little: storage no longer grows with the square of the phases", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const page = await device.open();
  const { packJson } = await page.load("notes/notes-pack.js");
  const added = (measure) => {
    const [two, four, six, eight] = [2, 4, 6, 8].map((rounds) => measure(playLargeGame(page, { rounds })).length);
    return (eight - six) / (four - two); // 最后两轮比最初两轮多占多少
  };
  assert.ok(added(JSON.stringify) > 1.6, "a full game grows faster the longer it runs");
  assert.ok(added(packJson) < 1.15, "the stored one grows by about the same every round");
});

test("packing is lossless for odd values, and data that uses the reference key is stored plainly", async (t) => {
  const page = await createDevice(t).open({ start: false });
  const { packJson, unpackJson } = await page.load("notes/notes-pack.js");
  const { stringifyGame } = await page.load("notes/notes-snapshot-texts.js");
  const shared = { text: "这一段内容重复出现，足够长", list: [1, null, "{\"$\":0}", { deep: ["a", "a"] }] };
  for (const value of [
    { a: shared, b: [shared, shared], c: { shared } }, { $: 0, rows: [shared, shared] }, { rows: [{ $: 1 }, shared, shared] },
    [], {}, null, "文字", { 2: shared, 10: shared, b: undefined, c: [undefined, () => 1] },
    JSON.parse('{"__proto__":{"text":"这一段内容重复出现，足够长"},"b":{"text":"这一段内容重复出现，足够长"}}'),
  ]) {
    assert.equal(JSON.stringify(unpackJson(packJson(value))), JSON.stringify(value));
    for (const game of [{ phaseSnapshots: value, seatHistory: value }, { phaseSnapshots: { 2: value, 3: undefined }, a: undefined, seatHistory: [value, undefined] }]) {
      assert.equal(stringifyGame(game), JSON.stringify(game));
    }
  }
  const restored = unpackJson(packJson({ a: shared, b: shared }));
  restored.a.list.push("只改这一份");
  assert.equal(restored.b.list.length, 4);
});

test("saving the game being played again and again writes the same text as packing it from scratch", async (t) => {
  const page = await createDevice(t, { indexedDB: false }).open();
  const { createPackMemory, packJson } = await page.load("notes/notes-pack.js");
  const { history } = await page.load("notes/notes-history.js");
  const { stringifyGame } = await page.load("notes/notes-snapshot-texts.js");
  const game = playLargeGame(page, { players: 6, rounds: 3 });
  history.open(game);
  const memory = createPackMemory();
  const snapshots = () => Object.values(game.phaseSnapshots);
  const edits = [
    () => { game.players[2].notes += "字"; },
    () => { game.players[2].notes = game.players[3].notes; },
    () => { game.title = "标题"; },
    () => { page.replay.advance(game, { phaseType: "night", phaseNumber: 4 }, null); },
    () => { Object.assign(game, { phaseType: "day", phaseNumber: 2 }); game.players[0].alignment = "evil"; page.replay.savePhase(game, null, true); },
    () => { snapshots()[1].players[0].notes = "没经过保存流程、就地改的"; }, // 应用自己不会这样改，改了也要看得出来
    () => { page.replay.rememberSeats(game, null); },
    () => { delete game.phaseSnapshots[Object.keys(game.phaseSnapshots)[0]]; },
    () => { game.phaseSnapshots = structuredClone(game.phaseSnapshots); }, // 撤销、云端下载之后就是这样
    () => { game.extra = { $: 1 }; }, // 不能共用，原样存
    () => { delete game.extra; },
    () => { game.seatHistory = []; },
  ];
  const seen = new Set();
  let most = 0;
  for (let round = 0; round < 4; round += 1) {
    for (const edit of edits) {
      for (let again = 0; again < 6; again += 1) {
        edit();
        const text = packJson(game, { memory });
        assert.equal(text, packJson(game));
        assert.equal(packJson(game, { memory }), text, "and once more without a change");
        assert.equal(stringifyGame(game), JSON.stringify(game), "what is uploaded");
        seen.add(text);
        most = Math.max(most, memory.nodes.length);
        if (again === 0) history.record(game, null);
        if (edit === edits[7]) break;
      }
    }
  }
  assert.ok(seen.size > 30, `the game kept changing (${seen.size})`);
  // 每次改动留下的几个旧子树不会越攒越多。
  for (let count = 0; count < 3000; count += 1) {
    game.players[1].notes = `第 ${count} 次改动，每次都不一样`;
    game.storyteller = { nights: { 1: { note: `又一处 ${count}，也每次都不一样` } } };
    if (count % 100 === 0) assert.equal(packJson(game, { memory }), packJson(game));
    else packJson(game, { memory });
    most = Math.max(most, memory.nodes.length);
  }
  const fresh = createPackMemory();
  packJson(game, { memory: fresh });
  assert.ok(most < fresh.nodes.length * 4, `${most} against ${fresh.nodes.length}`);
});

test("after a step that reads each game once fails, the next change is still seen, saved and compared", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const page = await device.open();
  const { history } = await page.load("notes/notes-history.js");
  const { readGamesOnce, stringifyGame } = await page.load("notes/notes-snapshot-texts.js");
  const { localGameDigest, storedVersion } = await page.load("notes/notes-cloud-digest.js");
  const { outline } = await page.load("notes/notes-storage.js");
  const game = playLargeGame(page, { players: 6, rounds: 3 });
  page.games().unshift(game);
  page.state.notes.activeGameId = game.id;
  assert.equal(page.save(), true);
  history.open(game);
  const before = localGameDigest(game, { full: true });

  assert.throws(() => readGamesOnce(() => {
    outline(game);
    storedVersion(game);
    stringifyGame(game);
    localGameDigest(game, { full: true });
    throw new Error("这一段中途失败");
  }), /这一段中途失败/);

  const snapshot = Object.values(game.phaseSnapshots)[1];
  for (const edit of [() => { game.players[0].notes = "失败之后写的"; }, () => { snapshot.players[0].notes = "失败之后，快照里写的"; }]) {
    edit();
    assert.equal(stringifyGame(game), JSON.stringify(game));
    assert.equal(outline(game).text.includes("失败之后写的"), true);
    assert.equal(storedVersion(game).players[0].notes, "失败之后写的");
    const digest = localGameDigest(game, { full: true });
    assert.notEqual(digest, before);
    assert.equal(digest, page.digest(page.notes.normalizeGame(clone(game), 0)));
    assert.equal(page.save(), true);
    const stored = readStoredNotes(device.storage).games.find(({ id }) => id === game.id);
    assert.deepEqual(clone(stored.players), clone(game.players));
    assert.deepEqual(clone(stored.phaseSnapshots), clone(game.phaseSnapshots));
  }
});

test("what is uploaded is the game as it is now, even when a snapshot was changed in place and not saved yet", async (t) => {
  const page = await createDevice(t, { indexedDB: false }).open();
  const { history } = await page.load("notes/notes-history.js");
  const { readGamesOnce, stringifyGame } = await page.load("notes/notes-snapshot-texts.js");
  const game = playLargeGame(page, { players: 6, rounds: 3 });
  history.open(game); // 从这里起留着每份快照的原文
  assert.equal(stringifyGame(game), JSON.stringify(game));
  const parts = [...Object.values(game.phaseSnapshots), ...(game.seatHistory || [])];
  for (const [index, part] of parts.entries()) {
    part.note = `就地写的第 ${index} 处`; // 应用自己不会这样改，改了也不能传出旧内容
    const text = index % 2 ? stringifyGame(game) : readGamesOnce(() => stringifyGame(game));
    assert.ok(text.includes(part.note));
    assert.equal(text, JSON.stringify(game));
  }
});

test("a single-key space moves over whole: games, drafts, deletions, sync state, and games this version cannot read", async (t) => {
  const device = createDevice(t);
  const [first, second] = await largeGames(device, 2);
  const future = { id: "future", schemaVersion: 9000, players: [], newerField: { kept: true } };
  const sync = { bases: { [first.id]: { revision: 3, digest: "x" } }, conflicts: { [second.id]: { local: second, remote: { ...second, title: "云端的版本" }, revision: 4 } } };
  const raw = oldRecord([first, second, future], {
    deletedGameIds: ["gone"], imports: { guest: "declined" }, sync,
    drafts: { timelineDraft: { type: "info", text: "没写完的一条" }, timelineDraftGameId: first.id },
  });
  device.storage.set(KEY, raw);

  const page = await device.open();
  const digests = page.games().map(page.digest);
  assert.equal(device.storage.get(KEY), raw, "just opening the page rewrites nothing");
  page.games()[1].title = "改过的标题";
  assert.equal(page.save(), true);

  const index = JSON.parse(device.storage.get(KEY));
  assert.equal(index.schemaVersion, 4, "pages from before this version treat the space as read-only");
  const stored = readStoredNotes(device.storage);
  assert.deepEqual(stored.games[2], future);
  assert.deepEqual(stored.sync, clone(sync));

  assert.equal(device.storage.get(`${KEY}:before-storage-v4`), raw, "a refresh right now would still find the original");
  await device.settle();
  assert.ok(size(device.storage) < raw.length / 4);
  const next = await device.open();
  assert.deepEqual(next.games().map((game) => game.title), ["第 1 场", "改过的标题"]);
  assert.equal(next.digest(next.games()[0]), digests[0], "an untouched game is not re-uploaded");
  assert.deepEqual([...next.notes.getNotesDeletedGameIds()], ["gone"]);
  assert.deepEqual(next.notes.getNotesSyncMetadata(), clone(sync));
  assert.equal(next.notes.ensureNotesState().ui.timelineDraft.text, "没写完的一条");
  assert.ok(next.notes.protectedGameIds().has("future"));
  assert.equal(next.notes.getNotesSaveProblem(), "upgrade");
  assert.equal(device.cold.backups()[0].value, raw, "the exact original is kept aside");
});

test("a nearly full storage can still move over: the switch is one write, smaller than what it replaces", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const games = await largeGames(device, 4);
  const raw = oldRecord(games);
  device.storage.set(KEY, raw);
  // 旧版每次升级格式都留一份完整副本，也从不清理。
  device.storage.set(`${KEY}:before-game-v9`, oldRecord([games[0]]));
  device.quota = size(device.storage) + 200;
  const page = await device.open();
  page.games()[0].title = "快满时的修改";
  assert.equal(page.save(), true);
  assert.equal(page.notes.getNotesSaveProblem(), "");
  assert.deepEqual(readStoredNotes(device.storage).games.map((game) => game.title), ["快满时的修改", "第 2 场", "第 3 场", "第 4 场"]);

  // 腾出地方之后，内嵌的正文逐步搬到自己的键里，索引随之变小。
  page.games()[0].title = "再改一次";
  assert.equal(page.save(), true);
  assert.ok(device.storage.get(KEY).length < 2000);
  assert.equal(bodyKeys(device.storage).length, 4);
  assert.deepEqual((await device.open()).games().map((game) => game.title), ["再改一次", "第 2 场", "第 3 场", "第 4 场"]);
});

test("old copies give way when a save would not fit, and never stop it", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const page = await device.open();
  const game = playLargeGame(page);
  page.games().unshift(game);
  page.state.notes.activeGameId = game.id;
  page.save();
  device.storage.set(`${KEY}:before-game-v5`, "x".repeat(100000));
  device.storage.set(`${KEY}:roster-v1`, "[]");
  device.quota = size(device.storage) + 100;
  game.title = "需要空间";
  assert.equal(page.save(), true);
  assert.equal(readStoredNotes(device.storage).games[0].title, "需要空间");
  assert.equal(device.storage.has(`${KEY}:before-game-v5`), false);
  assert.equal(device.storage.get(`${KEY}:roster-v1`), "[]", "only the old copies are given up");
});

test("a write that fails halfway leaves the stored notes exactly as they were", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const page = await device.open();
  for (const title of ["甲", "乙"]) page.games().push({ ...playLargeGame(page, { title, rounds: 2 }) });
  page.save();
  const before = new Map(device.storage);
  page.games().forEach((game) => { game.title += "（改）"; });
  device.failKeys = (key) => key === KEY; // 正文写得进去，索引写不进去
  assert.equal(page.save(), false);
  assert.equal(page.notes.getNotesSaveProblem(), "write-failed");
  assert.deepEqual(device.storage, before);
  device.failKeys = null;
  assert.equal(page.notes.flushNotesState(), true);
  assert.deepEqual(readStoredNotes(device.storage).games.map((game) => game.title), ["甲（改）", "乙（改）"]);
  await device.settle(6000);
  assert.equal(bodyKeys(device.storage).length, 2, "replaced bodies are gone");
});

test("only games that changed are written again", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const page = await device.open();
  for (const title of ["甲", "乙", "丙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.save();
  const revs = () => JSON.parse(device.storage.get(KEY)).games.map((entry) => entry.rev);
  const before = revs();
  page.games()[1].favorite = true;
  page.save();
  assert.deepEqual(revs().map((rev, index) => rev === before[index]), [true, false, true]);

  // 「修正历史判断」就地改当前对局的快照，对象还是同一个，也要存下来。
  const game = page.games()[0];
  page.state.notes.activeGameId = game.id;
  Object.assign(game, { phaseType: "day", phaseNumber: 1 });
  game.players[0].notes = "修正后的判断";
  page.replay.savePhase(game, null, true);
  page.save();
  assert.equal(readStoredNotes(device.storage).games[0].phaseSnapshots[3].players[0].notes, "修正后的判断");
  const raw = device.storage.get(KEY);
  page.save();
  assert.equal(device.storage.get(KEY), raw, "saving again without changes leaves other tabs alone");
});

test("opening a game in a second tab does not write it again, whatever order its fields were added in", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  const first = await device.open();
  first.games().push(playLargeGame(first, { rounds: 2 }));
  first.state.notes.activeGameId = first.games()[0].id;
  first.save();
  const raw = device.storage.get(KEY);
  const at = Object.keys(first.games()[0]).indexOf("phaseSnapshots");

  const second = await device.open();
  assert.notEqual(Object.keys(second.games()[0]).indexOf("phaseSnapshots"), at, "read back, its fields come in another order");
  second.save({ touch: false });
  second.save({ touch: false });
  assert.equal(device.storage.get(KEY), raw);
  assert.equal(first.notes.isNotesOutdated(), false);

  // 就地改的快照仍然要存，那时第一个标签页才是旧的。
  second.games()[0].phaseSnapshots[3].players[0].notes = "第二个标签页改的";
  second.save({ touch: false });
  assert.equal(readStoredNotes(device.storage).games[0].phaseSnapshots[3].players[0].notes, "第二个标签页改的");
  assert.equal(first.notes.isNotesOutdated(), true);
});

test("without IndexedDB the old copies stay where they are for 30 days from when they are first seen", async (t) => {
  const device = createDevice(t, { indexedDB: false });
  device.storage.set(`${KEY}:before-game-v4`, "旧的原文");
  await device.open();
  await device.settle();
  device.clock += 29 * DAY_MS;
  await device.open();
  await device.settle();
  assert.ok(device.storage.has(`${KEY}:before-game-v4`));
  device.clock += 2 * DAY_MS;
  await device.open();
  await device.settle();
  assert.ok(!device.storage.has(`${KEY}:before-game-v4`));
});

test("restoring a backup on the same device adds only what is not here yet", async (t) => {
  const device = createDevice(t);
  const page = await device.open();
  for (const title of ["甲", "乙", "丙"]) page.games().push(playLargeGame(page, { title, rounds: 2 }));
  page.save();
  const backup = clone(page.notes.createAllGamesBackup());
  const { importNotesBackupFile } = await page.load("notes/notes-game-actions.js");
  const restore = (payload = backup) => importNotesBackupFile({ size: 50, text: async () => JSON.stringify(payload) }, () => {});
  const titles = () => page.games().map((game) => game.title);

  assert.equal(await restore(), true);
  assert.deepEqual(titles(), ["甲", "乙", "丙"]);
  assert.match(device.alerts.pop(), /没有新的对局需要恢复：3 局和本机相同，已跳过/);

  // 备份之后改过一局、删过一局。
  page.games()[1].title = "乙（改）";
  page.games().pop();
  page.save();
  device.confirm = false;
  assert.equal(await restore(), true);
  assert.deepEqual(titles(), ["丙", "甲", "乙（改）"]);
  assert.match(device.alerts.pop(), /已恢复 1 个对局。1 局和本机相同，已跳过；1 局保留了本机现在的版本/);
  assert.notEqual(page.games()[0].id, backup.games[2].id, "the deleted id stays deleted for the cloud");

  device.confirm = true;
  await restore();
  assert.deepEqual(titles(), ["乙", "丙", "甲", "乙（改）"]);
  assert.equal(new Set(page.games().map((game) => game.id)).size, 4);
  // 再恢复一次：上次加进来的副本（新 id）也认得出来。
  await restore();
  assert.equal(page.games().length, 4);
  assert.equal((await device.open()).games().length, 4);
});
