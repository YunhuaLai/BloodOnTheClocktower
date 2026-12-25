const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// Removing a traveller moves the travellers after them up a seat; every record that points at a seat
// must follow its player.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-traveller-seats-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  const confirms = [];
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: (message) => {
      confirms.push(message);
      return true;
    },
    alert: () => {},
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  const appStub = { innerHTML: "" };
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    app: appStub,
    directory,
    storage,
    confirms,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
    gameActions: await load("notes/notes-game-actions.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  // One role whose ability form has a seat field, so role-info targets can be checked.
  modules.state.roles = [
    {
      id: "r-seer",
      name: "测试先知",
      type: "townsfolk",
      abilityData: { interactionSchema: { target: { fields: [{ key: "player", type: "seat", aliases: ["target"] }, { key: "note", type: "text" }] } } },
    },
    { id: "r-thief", name: "测试窃贼", englishName: "Test Thief", type: "traveller", abilityData: { interactionSchema: { target: { fields: [{ key: "victim", type: "seat" }] } } } },
  ];
  modules.notes.ensureNotesState();
  return modules;
}

// 7 residents, travellers A (8), B (9), C (10).
function openGame(modules) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 });
  ["A", "B", "C"].forEach((name, index) => {
    game.players.push({ ...notes.createDefaultPlayer(8 + index, { isTraveller: true }), name, claim: "测试窃贼" });
  });
  Object.assign(game, { phaseType: "night", phaseNumber: 3 });
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = "timeline";
  return game;
}

const byName = (game, name) => game.players.find((player) => player.name === name);

// Any edit of a day runs the execution sync, as it would have during the game.
function touchDay(modules, dayNumber, nominationId, nominatorSeat) {
  const select = {
    value: String(nominatorSeat),
    type: "select-one",
    dataset: { dayNumber: String(dayNumber), nominationId, nominationField: "nominatorSeat" },
    closest: (selector) => (selector === "[data-day-number][data-nomination-id][data-nomination-field]" ? select : null),
  };
  modules.actions.handleNotesFieldChange(select, true);
}

test("removing a traveller moves every seat reference of the travellers after them", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  game.dayRecords = [
    {
      id: "d1",
      dayNumber: 1,
      nominations: [
        { id: "n1", nominatorSeat: "9", nomineeSeat: "10", voterSeats: ["1", "8", "9", "10"] },
        { id: "n2", nominatorSeat: "10", nomineeSeat: "9", voterSeats: ["10"] },
      ],
      executionOverride: "",
      abilityRecords: [
        { id: "a1", phaseType: "day", seat: "10", roleName: "测试窃贼", text: "C 的技能" },
        { id: "a2", phaseType: "day", seat: "9", roleName: "测试窃贼", text: "B 的技能" },
      ],
    },
    { id: "d2", dayNumber: 2, nominations: [], executionOverride: "10", abilityRecords: [] },
  ];
  game.players[0].roleInfo = {
    version: 3,
    roleId: "r-seer",
    records: [{ phaseType: "night", phaseNumber: 2, targetEntries: [{ player: "10", note: "10 号很可疑" }, { target: "9" }, { player: "3" }], resultEntries: [] }],
  };
  // Written in the free-text box with different case: found the way the app finds it.
  game.players[1].acquiredAbilities = [
    { id: "x", role: "test thief", sourceSeat: "10", records: [{ phaseType: "night", phaseNumber: 2, roleInfo: { targetEntries: [{ victim: "10" }], resultEntries: [] } }] },
  ];
  const c = byName(game, "C");
  touchDay(modules, 1, "n1", 9);
  assert.equal(c.status, "executed");

  assert.equal(modules.gameActions.removeTravellerFromGame(byName(game, "B").id), true);
  // The confirmation says what goes with B, and nobody's status changes.
  assert.equal(modules.confirms[0], "移除 9号旅行者？\n记录里有 5 处涉及这名旅行者（提名、投票、技能等），移除后会一并删去。");

  assert.deepEqual(game.players.map((player) => [player.seat, player.name]).slice(7), [[8, "A"], [9, "C"]]);
  assert.equal(c.seat, 9);
  const [first, second] = game.dayRecords[0].nominations;
  // B nominated C: the nominator is gone, C's nomination follows C to seat 9.
  assert.deepEqual([first.nominatorSeat, first.nomineeSeat, first.voterSeats], ["", "9", ["1", "8", "9"]]);
  // C nominated B: still C's nomination; B as nominee is gone.
  assert.deepEqual([second.nominatorSeat, second.nomineeSeat, second.voterSeats], ["9", "", ["9"]]);
  assert.deepEqual(game.dayRecords[0].abilityRecords.filter((item) => item.text === "C 的技能").map((item) => item.seat), ["9"]);
  assert.ok(!game.dayRecords[0].abilityRecords.some((item) => item.text === "B 的技能"));
  assert.equal(game.dayRecords[1].executionOverride, "9");
  assert.deepEqual(game.players[0].roleInfo.records[0].targetEntries, [{ player: "9", note: "10 号很可疑" }, { target: "" }, { player: "3" }]);
  assert.equal(game.players[1].acquiredAbilities[0].sourceSeat, "9");
  assert.deepEqual(game.players[1].acquiredAbilities[0].records[0].roleInfo.targetEntries, [{ victim: "9" }]);
  // Day 2's execution set by hand still lands on C.
  assert.equal(c.status, "executed");
  assert.equal(game.timeline[0].text, "旅行者离场：9号 测试窃贼");
});

test("an auto exile stays with the traveller who moved, and can still be undone", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  game.phaseType = "day";
  game.phaseNumber = 1;
  game.dayRecords = [{ id: "d1", dayNumber: 1, nominations: [{ id: "n1", nominatorSeat: "1", nomineeSeat: "10", voterSeats: ["1", "2", "3", "4", "5"] }], abilityRecords: [] }];
  // Any edit of the day runs the execution sync: C is a traveller, so this is an exile, and 5 of 10
  // players supporting it exiles C.
  modules.actions.handleNotesFieldChange(
    (() => {
      const select = {
        value: "1",
        type: "select-one",
        dataset: { dayNumber: "1", nominationId: "n1", nominationField: "nominatorSeat" },
        closest: (selector) => (selector === "[data-day-number][data-nomination-id][data-nomination-field]" ? select : null),
      };
      return select;
    })(),
    true,
  );
  const c = byName(game, "C");
  assert.equal(c.status, "night-dead");
  assert.equal(c.death.cause, "exile");

  // A has no records, but one fewer player moves the exile threshold: the confirmation does not say
  // so here because C stays exiled either way (half of 9 is still 5).
  modules.gameActions.removeTravellerFromGame(byName(game, "A").id);
  assert.equal(modules.confirms[0], "移除 8号旅行者？");
  assert.equal(c.seat, 9);
  assert.equal(c.status, "night-dead");
  assert.deepEqual(game.autoExecutionApplied, []);
  assert.deepEqual(game.autoExileApplied, [{ dayNumber: 1, seat: "9", changedStatus: true }]);
  assert.equal(game.players.find((player) => player.seat === 9), c);

  // Taking a vote away brings C back, not whoever sits at the old seat.
  const chip = {
    type: "checkbox",
    checked: false,
    value: "on",
    dataset: { dayNumber: "1", nominationId: "n1", voterSeat: "5" },
    closest: (selector) => (selector === "[data-day-number][data-nomination-id][data-voter-seat]" ? chip : null),
  };
  // 9 players now: threshold 5, so 4 votes is not enough.
  modules.actions.handleNotesFieldChange(chip, true);
  assert.equal(c.status, "alive");
});

test("traveller votes and nominations survive a reload", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  game.dayRecords = [{ id: "d1", dayNumber: 1, nominations: [{ id: "n1", nominatorSeat: "8", nomineeSeat: "10", voterSeats: ["8", "9", "10"] }], abilityRecords: [] }];
  game.autoExecutionApplied = [];
  modules.notes.saveNotesState({ immediate: true });
  modules.state.notes.loaded = false;
  modules.notes.ensureNotesState();
  const reloaded = modules.notes.getActiveGame();
  assert.notEqual(reloaded, game);
  assert.deepEqual(reloaded.dayRecords[0].nominations[0].voterSeats, ["8", "9", "10"]);
  assert.equal(reloaded.dayRecords[0].nominations[0].nominatorSeat, "8");
  assert.equal(reloaded.dayRecords[0].nominations[0].nomineeSeat, "10");
});

test("a traveller's vote chip counts like anyone else's", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  game.phaseType = "day";
  game.phaseNumber = 1;
  game.dayRecords = [{ id: "d1", dayNumber: 1, nominations: [{ id: "n1", nominatorSeat: "8", nomineeSeat: "1", voterSeats: [] }], abilityRecords: [] }];
  ["8", "10"].forEach((seat) => {
    const chip = {
      type: "checkbox",
      checked: true,
      value: "on",
      dataset: { dayNumber: "1", nominationId: "n1", voterSeat: seat },
      closest: (selector) => (selector === "[data-day-number][data-nomination-id][data-voter-seat]" ? chip : null),
    };
    modules.actions.handleNotesFieldChange(chip, true);
  });
  assert.deepEqual(game.dayRecords[0].nominations[0].voterSeats, ["8", "10"]);
});

test("an execution set by hand on the traveller who leaves becomes 无人处决, not the votes' pick", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  // 10 alive, threshold 5: seat 2 has 5 votes, but the storyteller executed B (9) by hand.
  game.dayRecords = [{ id: "d1", dayNumber: 1, nominations: [{ id: "n1", nominatorSeat: "1", nomineeSeat: "2", voterSeats: ["1", "3", "4", "5", "6"] }], executionOverride: "9", abilityRecords: [] }];
  touchDay(modules, 1, "n1", 1);
  assert.equal(game.players[1].status, "alive");
  modules.gameActions.removeTravellerFromGame(byName(game, "B").id);
  assert.equal(game.dayRecords[0].executionOverride, "none");
  assert.equal(game.players[1].status, "alive");
});

test("the confirmation says whose execution changes when the alive count drops", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  game.players.push({ ...modules.notes.createDefaultPlayer(11, { isTraveller: true }), name: "D", claim: "测试窃贼" });
  // 11 alive, threshold 6: seat 2's 5 votes are not enough, until a traveller leaves.
  game.dayRecords = [{ id: "d1", dayNumber: 1, nominations: [{ id: "n1", nominatorSeat: "1", nomineeSeat: "2", voterSeats: ["1", "3", "4", "5", "6"] }], abilityRecords: [] }];
  touchDay(modules, 1, "n1", 1);
  assert.equal(game.players[1].status, "alive");
  modules.gameActions.removeTravellerFromGame(byName(game, "D").id);
  assert.equal(modules.confirms[0], "移除 11号旅行者？\n按剩下的票重新结算：2号 变为被处决。");
  assert.equal(game.players[1].status, "executed");
});

test("the day's ability items are written again with the new seat numbers", async (t) => {
  const modules = await loadFrontend(t);
  modules.state.roles[0].abilityData = {
    abilityMeta: { recordable: true },
    interactionSchema: { target: { fields: [{ key: "player", type: "seat", label: "目标" }] } },
  };
  const game = openGame(modules);
  const seer = game.players[0];
  seer.claim = "测试先知";
  seer.roleInfo = { version: 3, roleId: "r-seer", records: [{ phaseType: "night", phaseNumber: 2, targetEntries: [{ player: "10" }], resultEntries: [] }] };
  // Closing the player sheet after a change writes the ability items, as in the app.
  const playerActions = await import(pathToFileURL(path.join(modules.directory, "notes/notes-player-actions.js")).href);
  playerActions.beginPlayerEdit(seer.id);
  seer.notes = "改一下";
  playerActions.finishPlayerEdit();
  const items = () => game.dayRecords.flatMap((record) => record.abilityRecords).filter((item) => item.playerId === seer.id);
  assert.ok(items().length);
  assert.ok(items().every((item) => /10/.test(item.text)));

  modules.gameActions.removeTravellerFromGame(byName(game, "B").id);
  assert.deepEqual(seer.roleInfo.records[0].targetEntries, [{ player: "9" }]);
  assert.ok(items().length);
  assert.ok(items().every((item) => /9/.test(item.text) && !/10/.test(item.text)), JSON.stringify(items().map((item) => item.text)));
});
