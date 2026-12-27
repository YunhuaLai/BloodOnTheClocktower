const test = require("node:test");
const assert = require("node:assert/strict");
const { clone, createDevice } = require("./fixtures/notes-device.js");

// 结束对局时给当前阶段存一份快照；点了「继续对局」，这一阶段又在进行，之后的变化要能进历史回放。

const night = (phaseNumber) => ({ phaseType: "night", phaseNumber });
const day = (phaseNumber) => ({ phaseType: "day", phaseNumber });

// 一局停在第二天的对局，1 号已在第二夜死亡。按钮走页面真正的处理函数。
async function openGame(t, mode) {
  const device = createDevice(t, { indexedDB: false });
  const page = await device.open();
  const actions = await page.load("notes-actions.js");
  const { applyStatusChange } = await page.load("notes/notes-death.js");
  const game = page.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode });
  const notes = page.notes.ensureNotesState();
  Object.assign(notes, { games: [game], activeGameId: game.id });
  Object.assign(notes.ui, { screen: "game", activeTab: "timeline" });
  const tap = (notesAction, dataset = {}) =>
    actions.handleNotesAction({ dataset: { notesAction, ...dataset }, closest: () => null });
  const table = {
    device, page, game, tap,
    end: () => tap("game-end"),
    next: () => tap("advance-phase", { step: "1" }),
    goTo: ({ phaseType, phaseNumber }) => tap("set-phase", { phaseType, phaseNumber: String(phaseNumber) }),
    kill: (seat, status = "night-dead") => applyStatusChange(game.players[seat - 1], status, game),
    snapshot: (at) => game.phaseSnapshots?.[page.replay.phaseIndex(at)],
    deadIn: (at) => page.replay.restorePhase(game, { at }).players.filter((player) => player.status !== "alive").map((player) => player.seat),
  };
  table.goTo(night(2));
  table.kill(1);
  table.goTo(day(2));
  return table;
}

for (const mode of ["storyteller", "player"]) {
  test(`${mode}：结束后继续，同一阶段再死一人，进入下一阶段后历史回放里有这个死亡`, async (t) => {
    const table = await openGame(t, mode);
    table.end();
    assert.ok(table.game.endedAt);
    assert.deepEqual(table.deadIn(day(2)), [1]);
    table.end();
    assert.equal(table.game.endedAt, undefined);
    table.kill(3, "executed");
    table.game.players[4].alignment = "evil";
    table.next();
    assert.deepEqual([table.game.phaseType, table.game.phaseNumber], ["night", 3]);
    assert.deepEqual(table.deadIn(day(2)), [1, 3]);
    assert.equal(table.snapshot(day(2)).players[2].death.cause, "execution");
    assert.equal(table.snapshot(day(2)).players[4].alignment, "evil");
  });
}

test("继续后再次结束，快照换成再次结束时的；结束之后的改动仍不进快照", async (t) => {
  const table = await openGame(t, "player");
  table.end();
  table.end();
  table.kill(3, "executed");
  table.end();
  assert.ok(table.game.endedAt);
  assert.deepEqual(table.deadIn(day(2)), [1, 3]);
  const kept = table.snapshot(day(2));
  table.kill(4);
  table.game.players[4].alignment = "evil";
  table.next();
  assert.equal(table.snapshot(day(2)), kept);
  assert.deepEqual(table.deadIn(day(2)), [1, 3]);
});

test("结束并归档，再取消归档、继续对局，或直接继续，之后的死亡都进快照", async (t) => {
  for (const restore of [["game-archive", "game-end"], ["game-end"]]) {
    const table = await openGame(t, "storyteller");
    table.tap("game-archive");
    assert.ok(table.game.archived && table.game.endedAt);
    for (const action of restore) table.tap(action);
    assert.ok(!table.game.archived && !table.game.endedAt);
    table.kill(3);
    table.next();
    assert.deepEqual(table.deadIn(day(2)), [1, 3]);
  }
});

test("取消归档后对局仍是结束的：快照不变", async (t) => {
  const table = await openGame(t, "player");
  table.tap("game-archive");
  const kept = table.snapshot(day(2));
  table.tap("game-archive");
  assert.ok(table.game.endedAt && !table.game.archived);
  table.kill(3);
  table.next();
  assert.equal(table.snapshot(day(2)), kept);
});

test("停在走过的旧阶段时结束再继续：旧阶段的快照和手动修正原样保留，只更新最远阶段", async (t) => {
  const table = await openGame(t, "player");
  table.goTo(night(2));
  table.game.players[1].notes = "手动修正";
  table.tap("correct-history");
  table.game.players[1].notes = "后来的想法";
  const older = Object.fromEntries([night(1), night(2)].filter(table.snapshot).map((at) => [table.page.replay.phaseIndex(at), table.snapshot(at)]));
  const before = clone(older);
  assert.equal(table.snapshot(night(2)).players[1].notes, "手动修正");
  table.end();
  table.end();
  table.kill(3, "executed");
  table.goTo(day(2));
  table.next();
  for (const [key, snapshot] of Object.entries(older)) assert.equal(table.game.phaseSnapshots[key], snapshot);
  assert.deepEqual(clone(older), before);
  assert.deepEqual(table.deadIn(day(2)), [1, 3]);
  assert.equal(table.snapshot(day(2)).players[1].notes, "后来的想法");
});

test("结束后手动修正过的判断，继续并进入下一阶段后还在，新的死亡也在", async (t) => {
  const table = await openGame(t, "player");
  const offersCorrection = () => {
    table.tap("open-menu", { menu: "more" });
    return table.device.app.innerHTML.includes('data-notes-action="correct-history"');
  };
  table.end();
  Object.assign(table.game.players[1], { alignment: "evil", tags: ["可疑"], notes: "手动修正" });
  assert.ok(offersCorrection());
  table.tap("correct-history");
  table.end();
  assert.ok(!offersCorrection(), "这一阶段又在进行，没有历史判断可修正");
  table.kill(3, "executed");
  table.next();
  const { alignment, tags, notes } = table.snapshot(day(2)).players[1];
  assert.deepEqual({ alignment, tags, notes }, { alignment: "evil", tags: ["可疑"], notes: "手动修正" });
  assert.deepEqual(table.deadIn(day(2)), [1, 3]);
  table.goTo(day(2));
  assert.ok(offersCorrection());
});

test("当时的分析摘要：有新的用新的，没有就保留结束时的；第一次存的快照和以前一样", async (t) => {
  const { page, game } = await openGame(t, "player");
  const { advance, phaseIndex, savePhase } = page.replay;
  const summary = () => game.phaseSnapshots[phaseIndex(day(2))].summary;
  savePhase(game, null);
  assert.equal(summary(), null);
  savePhase(game, { player: { feasibleCount: 5 }, public: { feasibleCount: 9 } });
  savePhase(game, null);
  assert.deepEqual(summary(), { player: { feasibleCount: 5 }, public: { feasibleCount: 9 } });
  advance(game, night(3), { player: { feasibleCount: 2 } });
  assert.deepEqual(summary(), { player: { feasibleCount: 2 }, public: { feasibleCount: 9 } });
});

test("快照整份换新、不就地改：撤销能回到原来那份，云同步的摘要跟着变", async (t) => {
  const table = await openGame(t, "player");
  const { localGameDigest } = await table.page.load("notes/notes-cloud-digest.js");
  table.end();
  table.end();
  table.kill(3, "executed");
  table.page.notes.saveNotesState({ immediate: true }); // 标记死亡自己算一步，撤销时不会一起撤掉
  const old = table.snapshot(day(2));
  const [before, digest] = [clone(old), localGameDigest(table.game, { full: true })];
  table.next();
  const renewed = table.snapshot(day(2));
  assert.notEqual(renewed, old);
  assert.deepEqual(clone(old), before);
  const next = localGameDigest(table.game, { full: true });
  assert.notEqual(next, digest);
  assert.equal(next, table.page.digest(table.page.notes.normalizeGame(clone(table.game), 0)));
  table.tap("undo");
  assert.deepEqual(clone(table.snapshot(day(2))), before);
  assert.equal(localGameDigest(table.game, { full: true }), digest);
  table.tap("redo");
  assert.deepEqual(clone(table.snapshot(day(2))), clone(renewed));
});

test("以前就结束过又继续的旧对局：重新打开后照常，离开这一阶段时补上", async (t) => {
  const table = await openGame(t, "storyteller");
  table.end();
  table.end();
  table.kill(3, "executed");
  table.page.save();
  const page = await table.device.open();
  const actions = await page.load("notes-actions.js");
  const game = page.games()[0];
  const dead = () => page.replay.restorePhase(game, { at: day(2) }).players.filter((player) => player.status !== "alive").map((player) => player.seat);
  assert.equal(game.phaseSnapshots[page.replay.phaseIndex(day(2))].players[2].status, "alive", "存着的还是结束时那份");
  assert.deepEqual(dead(), [1, 3]);
  actions.handleNotesAction({ dataset: { notesAction: "advance-phase", step: "1" }, closest: () => null });
  assert.deepEqual(dead(), [1, 3]);
  page.save();
  const again = await table.device.open();
  assert.deepEqual(clone(again.games()[0].phaseSnapshots), clone(game.phaseSnapshots));
});
