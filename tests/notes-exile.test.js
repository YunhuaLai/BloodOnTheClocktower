const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// A nomination of a traveller is an exile: not an execution, a threshold of half of all players (dead
// and travellers included), support open to the dead without spending their dead vote, and a
// successful exile marks the traveller dead (cause "exile") the way an execution marks its player.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-exile-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    alert: () => {},
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  // The page as text checks read it: the nowrap spans (keepTogether) only keep "3号" on one line.
  let appHtml = "";
  const appStub = {
    get innerHTML() {
      return appHtml.replace(/<span class="notes-nowrap">([^<]*)<\/span>/g, "$1");
    },
    set innerHTML(value) {
      appHtml = value;
    },
    querySelectorAll: () => [],
  };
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
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
    gameActions: await load("notes/notes-game-actions.js"),
    dayRecords: await load("notes/notes-day-records.js"),
    death: await load("notes/notes-death.js"),
    deathRender: await load("notes/notes-death-render.js"),
    timeline: await load("notes/notes-timeline-render.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  modules.state.roles = [{ id: "r-thief", name: "测试窃贼", englishName: "Test Thief", type: "traveller" }];
  modules.notes.ensureNotesState();
  return modules;
}

// 7 residents and `travellers` travellers (seats 8, 9, ...); day 1 by default.
function openGame(modules, { travellers = 1, phaseNumber = 1 } = {}) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 });
  for (let index = 0; index < travellers; index += 1) {
    game.players.push({ ...notes.createDefaultPlayer(8 + index, { isTraveller: true }), claim: "测试窃贼" });
  }
  Object.assign(game, { phaseType: "day", phaseNumber });
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = "timeline";
  modules.shell.renderNotesPage();
  return game;
}

function button(action, dataset = {}) {
  return { dataset: { notesAction: action, ...dataset }, closest: () => null };
}

function control(selector, dataset, props) {
  const element = { dataset, ...props, closest: (wanted) => (wanted === selector ? element : null) };
  return element;
}

// Adds a nomination on `dayNumber` with these seats and votes, through the page's own controls.
function nominate(modules, game, dayNumber, nominatorSeat, nomineeSeat, voters = []) {
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: String(dayNumber) }));
  const record = game.dayRecords.find((item) => item.dayNumber === dayNumber);
  const id = record.nominations[record.nominations.length - 1].id;
  pickSeat(modules, dayNumber, id, "nominatorSeat", nominatorSeat);
  pickSeat(modules, dayNumber, id, "nomineeSeat", nomineeSeat);
  vote(modules, dayNumber, id, voters);
  return id;
}

function pickSeat(modules, dayNumber, nominationId, nominationField, value) {
  modules.actions.handleNotesFieldChange(
    control(
      "[data-day-number][data-nomination-id][data-nomination-field]",
      { dayNumber: String(dayNumber), nominationId, nominationField },
      { value: String(value), type: "select-one" },
    ),
    true,
  );
}

function vote(modules, dayNumber, nominationId, seats, checked = true) {
  seats.forEach((seat) => {
    modules.actions.handleNotesFieldChange(
      control(
        "[data-day-number][data-nomination-id][data-voter-seat]",
        { dayNumber: String(dayNumber), nominationId, voterSeat: String(seat) },
        { type: "checkbox", checked, value: "on" },
      ),
      true,
    );
  });
}

function setPlayerField(modules, seat, field, value) {
  const target = modules.notes.getActiveGame().players.find((item) => item.seat === seat);
  modules.actions.handleNotesFieldChange(
    control(
      "[data-player-id][data-field]",
      { playerId: target.id, field },
      typeof value === "boolean" ? { type: "checkbox", checked: value, value: "on" } : { type: "select-one", value },
    ),
    true,
  );
}

const seatOf = (game, seat) => game.players.find((item) => item.seat === seat);
const record = (game, dayNumber) => game.dayRecords.find((item) => item.dayNumber === dayNumber);

// The label of seat `seat`'s vote chip in a nomination, and its badge.
function chip(html, nominationId, seat) {
  const pattern = new RegExp(
    `<label class="([^"]*)">\\s*<input[^>]*aria-label="([^"]*)"[^>]*data-focus-key="vote:${nominationId}:${seat}"[\\s\\S]*?<span aria-hidden="true">([\\s\\S]*?)</span>\\s*</label>`,
  );
  const match = html.match(pattern);
  assert.ok(match, `chip ${seat} of ${nominationId}`);
  return { className: match[1], label: match[2], text: match[3].replace(/<[^>]+>/g, "") };
}

test("the exile threshold is half of all players, dead and travellers included, not the alive count", async (t) => {
  const modules = await loadFrontend(t);
  // 7 residents + 2 travellers = 9 players: 5 needed.
  const game = openGame(modules, { travellers: 2, phaseNumber: 2 });
  ["night-dead", "night-dead"].forEach((status, index) => {
    setPlayerField(modules, 2 + index, "status", status);
    setPlayerField(modules, 2 + index, "deathPhase", "night-1");
  });
  const id = nominate(modules, game, 2, 1, 8, [1, 2, 3, 4]);
  const status = modules.dayRecords.getNominationVoteStatuses(game, record(game, 2)).get(id);
  assert.deepEqual(status, { votes: 4, threshold: 5, status: "exile-failed", exile: true, manual: false, overruled: false, executed: false });
  assert.equal(seatOf(game, 8).status, "alive");

  // A manual alive count does not move it.
  record(game, 2).aliveCount = 3;
  assert.equal(modules.dayRecords.getNominationVoteStatuses(game, record(game, 2)).get(id).threshold, 5);
  // The day's execution threshold is still the living players'.
  assert.equal(modules.dayRecords.getDayExecutionThreshold(game, 2, record(game, 2)), 2);
  record(game, 2).aliveCount = null;

  vote(modules, 2, id, [5]);
  assert.equal(modules.dayRecords.getNominationVoteStatuses(game, record(game, 2)).get(id).status, "exiled");
});

test("a successful exile marks the traveller dead by exile; fewer votes bring them back", async (t) => {
  const modules = await loadFrontend(t);
  // 8 players: 4 needed.
  const game = openGame(modules);
  const id = nominate(modules, game, 1, 1, 8, [1, 2, 3, 4]);
  const traveller = seatOf(game, 8);
  assert.equal(traveller.status, "night-dead");
  assert.deepEqual(traveller.death, { phaseType: "day", phaseNumber: 1, cause: "exile" });
  assert.deepEqual(game.autoExileApplied, [{ dayNumber: 1, seat: "8", changedStatus: true }]);
  assert.deepEqual(game.autoExecutionApplied, []);
  assert.equal(modules.death.getDeathBadge(traveller), "流1");

  vote(modules, 1, id, [4], false);
  assert.equal(traveller.status, "alive");
  assert.equal(traveller.death, null);
  assert.deepEqual(game.autoExileApplied, []);

  // It survives a reload.
  vote(modules, 1, id, [4]);
  modules.notes.saveNotesState({ immediate: true });
  modules.state.notes.loaded = false;
  modules.notes.ensureNotesState();
  const reloaded = modules.notes.getActiveGame();
  assert.equal(seatOf(reloaded, 8).death.cause, "exile");
  assert.deepEqual(reloaded.autoExileApplied, [{ dayNumber: 1, seat: "8", changedStatus: true }]);
});

test("a traveller's status set by hand is neither overwritten nor undone by an exile", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  setPlayerField(modules, 8, "status", "night-dead");
  setPlayerField(modules, 8, "deathPhase", "night-1");
  const id = nominate(modules, game, 1, 1, 8, [1, 2, 3, 4]);
  const traveller = seatOf(game, 8);
  assert.deepEqual(traveller.death, { phaseType: "night", phaseNumber: 1, cause: "night" });
  assert.deepEqual(game.autoExileApplied, [{ dayNumber: 1, seat: "8", changedStatus: false }]);
  vote(modules, 1, id, [1, 2, 3, 4], false);
  assert.equal(traveller.status, "night-dead");
  assert.equal(traveller.death.cause, "night");

  // An automatic exile changed by hand afterwards (another cause) stays as set.
  setPlayerField(modules, 8, "status", "alive");
  vote(modules, 1, id, [1, 2, 3, 4]);
  assert.equal(traveller.death.cause, "exile");
  setPlayerField(modules, 8, "deathCause", "day");
  assert.equal(traveller.death.cause, "day");
  vote(modules, 1, id, [1, 2, 3, 4], false);
  assert.equal(traveller.status, "night-dead");
  assert.equal(traveller.death.cause, "day");
});

test("an exile and an execution on the same day: the execution is untouched", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  // 8 alive: execution needs 4. The exile has every vote; 3 has 4.
  const exileId = nominate(modules, game, 1, 1, 8, [1, 2, 3, 4, 5, 6, 7, 8]);
  const executionId = nominate(modules, game, 1, 2, 3, [1, 2, 4, 5]);
  const statuses = modules.dayRecords.getNominationVoteStatuses(game, record(game, 1));
  assert.equal(statuses.get(exileId).status, "exiled");
  assert.equal(statuses.get(executionId).status, "leading");
  const result = modules.dayRecords.resolveDayExecution(game, record(game, 1));
  assert.deepEqual([result.seat, result.votes, result.threshold], ["3", 4, 4]);
  assert.equal(seatOf(game, 3).status, "executed");
  assert.equal(seatOf(game, 8).death.cause, "exile");

  // The exile at the same count as the execution is no tie, and a manual execution leaves it alone.
  vote(modules, 1, exileId, [5, 6, 7, 8], false);
  const again = modules.dayRecords.getNominationVoteStatuses(game, record(game, 1));
  assert.equal(again.get(executionId).status, "leading");
  assert.equal(again.get(exileId).status, "exiled");
  modules.gameActions.updateDayExecutionOverride(1, "none");
  assert.equal(seatOf(game, 3).status, "alive");
  assert.equal(seatOf(game, 8).death.cause, "exile");
  assert.deepEqual(modules.dayRecords.getNominationVoteStatuses(game, record(game, 1)).get(exileId).manual, false);
});

test("an exile with many votes never puts its traveller on the block", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const exileId = nominate(modules, game, 1, 1, 8, [1, 2, 3, 4, 5, 6, 7]);
  const statuses = modules.dayRecords.getNominationVoteStatuses(game, record(game, 1));
  assert.equal(statuses.get(exileId).status, "exiled");
  assert.equal(modules.dayRecords.getDayExecutionSeat(game, 1), 0);
  assert.equal(seatOf(game, 8).status, "night-dead", "dead by exile, not executed");
  assert.deepEqual(game.autoExecutionApplied, []);
});

test("the dead support an exile without spending their dead vote", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, { phaseNumber: 2 });
  setPlayerField(modules, 2, "status", "night-dead");
  setPlayerField(modules, 2, "deathPhase", "night-1");
  setPlayerField(modules, 3, "status", "night-dead");
  setPlayerField(modules, 3, "deathPhase", "night-1");
  const exileId = nominate(modules, game, 2, 1, 8, [2, 3]);
  assert.equal(seatOf(game, 2).ghostVoteUsed, false);
  assert.deepEqual(modules.dayRecords.getDeadVotes(game, seatOf(game, 2)), []);
  assert.equal(modules.death.isGhostVoteUsed(game, seatOf(game, 2)), false);

  // 3 spends the dead vote on an execution; 2 votes in a second exile too: no conflict anywhere.
  const executionId = nominate(modules, game, 2, 4, 5, [3]);
  assert.equal(seatOf(game, 3).ghostVoteUsed, true);
  const secondExile = nominate(modules, game, 2, 1, 8, [2, 3]);
  assert.deepEqual(modules.dayRecords.getDeadVoteConflicts(game), []);
  assert.equal(seatOf(game, 2).ghostVoteUsed, false);

  modules.state.notes.ui.nominationExpanded = { [exileId]: true, [executionId]: true, [secondExile]: true };
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  // In an exile the dead still show 亡, but nothing about the dead vote; 3 (spent) is not 已用 there.
  const supported = chip(html, exileId, 3);
  assert.equal(supported.text, "3亡");
  assert.doesNotMatch(supported.className, /is-ghost-used|is-ghost-conflict/);
  assert.equal(supported.label, "3号，已死亡，支持流放，不消耗死人票");
  const open = chip(html, secondExile, 2);
  assert.equal(open.text, "2亡");
  assert.equal(chip(html, exileId, 4).label, "4号");
  // In the execution, 3's dead vote is used here and 2's is still free.
  assert.equal(chip(html, executionId, 3).label, "3号，已死亡，死人票用在此提名");
  assert.equal(chip(html, executionId, 2).text, "2亡");
  assert.doesNotMatch(html, /死人票冲突/);
});

test("a dead player whose dead vote is spent can still support an exile", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, { phaseNumber: 2 });
  setPlayerField(modules, 2, "status", "night-dead");
  setPlayerField(modules, 2, "deathPhase", "night-1");
  setPlayerField(modules, 2, "ghostVoteUsed", true);
  const exileId = nominate(modules, game, 2, 1, 8);
  modules.state.notes.ui.nominationExpanded = { [exileId]: true };
  modules.shell.renderNotesPage();
  const before = chip(modules.app.innerHTML, exileId, 2);
  assert.equal(before.text, "2亡");
  assert.doesNotMatch(before.className, /is-ghost-used/);
  assert.equal(before.label, "2号，已死亡，可支持流放，不消耗死人票");
  vote(modules, 2, exileId, [2]);
  assert.deepEqual(record(game, 2).nominations[0].voterSeats, ["2"]);
  assert.deepEqual(modules.dayRecords.getDeadVoteConflicts(game), []);
  assert.equal(seatOf(game, 2).ghostVoteSource, "manual");
});

test("two exiles on one day each stand on their own", async (t) => {
  const modules = await loadFrontend(t);
  // 9 players: 5 needed.
  const game = openGame(modules, { travellers: 2 });
  const first = nominate(modules, game, 1, 1, 8, [1, 2, 3, 4, 5]);
  const second = nominate(modules, game, 1, 2, 9, [1, 2, 3]);
  const statuses = modules.dayRecords.getNominationVoteStatuses(game, record(game, 1));
  assert.equal(statuses.get(first).status, "exiled");
  assert.equal(statuses.get(second).status, "exile-failed");
  assert.equal(seatOf(game, 8).status, "night-dead");
  assert.equal(seatOf(game, 9).status, "alive");
  vote(modules, 1, second, [4, 5]);
  assert.equal(seatOf(game, 9).death.cause, "exile");
  assert.deepEqual(game.autoExileApplied.map((entry) => entry.seat), ["8", "9"]);
  assert.equal(modules.dayRecords.getDayExecutionSeat(game, 1), 0);
});

test("deleting an exile brings the traveller back, and 撤销 exiles them again as they were", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = nominate(modules, game, 1, 1, 8, [1, 2, 3, 4]);
  const traveller = seatOf(game, 8);
  setPlayerField(modules, 8, "deathPhase", "day-1");
  const before = JSON.parse(JSON.stringify(traveller));
  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "1", nominationId: id }));
  assert.equal(traveller.status, "alive");
  assert.deepEqual(game.autoExileApplied, []);
  modules.actions.handleNotesAction(button("undo-delete-nomination", { dayNumber: "1" }));
  assert.equal(record(game, 1).nominations[0].id, id);
  // 撤销 puts the whole game back, so the players are read from it again.
  assert.equal(seatOf(game, 8).status, "night-dead");
  assert.deepEqual(seatOf(game, 8).death, before.death);
  assert.deepEqual(game.autoExileApplied, [{ dayNumber: 1, seat: "8", changedStatus: true }]);
});

test("a nominee who stops being a traveller, or a traveller removed, leaves no exile behind", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, { travellers: 2 });
  nominate(modules, game, 1, 1, 9, [1, 2, 3, 4, 5]);
  const nine = seatOf(game, 9);
  assert.equal(nine.death.cause, "exile");

  // An imported save where seat 9 is no traveller: the same nomination is an execution now.
  nine.isTraveller = false;
  nine.seatType = "";
  modules.dayRecords.syncAutoExecutionStatuses(game);
  assert.equal(nine.status, "executed");
  assert.deepEqual(game.autoExileApplied, []);
  assert.deepEqual(game.autoExecutionApplied, [{ dayNumber: 1, seat: "9", changedStatus: true }]);
  nine.isTraveller = true;
  nine.seatType = "traveller";
  modules.dayRecords.syncAutoExecutionStatuses(game);
  assert.equal(nine.death.cause, "exile");
  assert.deepEqual(game.autoExecutionApplied, []);

  // Removing the exiled traveller drops their nomination's nominee, and the exile with it.
  modules.gameActions.removeTravellerFromGame(nine.id);
  assert.equal(game.players.length, 8);
  assert.equal(record(game, 1).nominations[0].nomineeSeat, "");
  assert.deepEqual(game.autoExileApplied, []);
  assert.ok(game.players.every((item) => item.status === "alive"));

  // Removing another traveller moves the exiled one's seat, and the exile follows them.
  const game2 = openGame(modules, { travellers: 2 });
  nominate(modules, game2, 1, 1, 9, [1, 2, 3, 4, 5]);
  const exiled = seatOf(game2, 9);
  modules.gameActions.removeTravellerFromGame(seatOf(game2, 8).id);
  assert.equal(exiled.seat, 8);
  // 8 players now: 5 votes still reach 4.
  assert.equal(exiled.death.cause, "exile");
  assert.deepEqual(game2.autoExileApplied, [{ dayNumber: 1, seat: "8", changedStatus: true }]);
});

test("a traveller joining raises the exile threshold and the exiles follow", async (t) => {
  const modules = await loadFrontend(t);
  // 7 players with the traveller: 4 needed; 4 votes exile.
  const game = openGame(modules);
  game.players.splice(6, 1);
  game.playerCount = 6;
  seatOf(game, 8).seat = 7;
  modules.dayRecords.syncAutoExecutionStatuses(game);
  nominate(modules, game, 1, 1, 7, [1, 2, 3, 4]);
  assert.equal(seatOf(game, 7).death.cause, "exile");
  assert.equal(modules.gameActions.addTravellerToGame("测试窃贼"), true);
  // 8 players: still 4. A ninth needs 5.
  assert.equal(seatOf(game, 7).death.cause, "exile");
  assert.equal(modules.gameActions.addTravellerToGame("测试窃贼"), true);
  assert.equal(seatOf(game, 7).status, "alive");
});

test("the card, the vote grid, the results and the day summary say exile", async (t) => {
  const modules = await loadFrontend(t);
  // 9 players: 5 needed.
  const game = openGame(modules, { travellers: 2 });
  const exiled = nominate(modules, game, 1, 3, 9, [1, 2, 4, 5, 6, 7, 8, 9]);
  const failed = nominate(modules, game, 1, 4, 8, [1, 2]);
  const executed = nominate(modules, game, 1, 2, 5, [1, 3, 4, 6, 7]);
  modules.state.notes.ui.nominationExpanded = { [exiled]: false, [failed]: false, [executed]: false };
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  const text = (value) => value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

  // Folded cards.
  const cards = [...html.matchAll(/<article class="notes-nomination-row([^"]*)"[^>]*>([\s\S]*?)<\/article>/g)].map((match) => ({
    className: match[1],
    text: text(match[2]),
  }));
  assert.deepEqual(cards.map((card) => card.text), [
    "提名 1 流放 · 3号 → 9号 8 票 / 需 5 流放成功",
    "提名 2 流放 · 4号 → 8号 2 票 / 需 5 未通过",
    "提名 3 2号 → 5号 5 票 / 需 5 上处决台",
  ]);
  assert.deepEqual(cards.map((card) => card.className.trim()), ["is-collapsed is-exile", "is-collapsed is-exile", "is-collapsed"]);
  assert.doesNotMatch(cards[0].text, /上处决台|平票|未过半|已被超过/);

  // The execution result block only knows the execution; the exiles get their own lines.
  const [, result, , basis] = html.match(/<div class="notes-execution-control">([\s\S]*?)<div class="notes-execution-inputs">([\s\S]*?)<\/details>([\s\S]*?)<\/small>/);
  assert.equal(text(result), "处决结果 5号（5 票） 手动更改");
  assert.equal(text(basis), "9 人存活，票数门槛 5；自动结算：5号（5 票）");
  const exiles = text(html.match(/<div class="notes-exile-result" role="note">([\s\S]*?)<\/div>/)[1]);
  assert.equal(exiles, "流放结果 9号 流放成功 8 票 / 需 5 8号 未通过 2 票 / 需 5 流放不算处决，门槛是全体玩家（含死人）的一半。");

  // Opened: the exile's grid and its note.
  modules.state.notes.ui.nominationExpanded = { [exiled]: true, [failed]: false, [executed]: false };
  modules.shell.renderNotesPage();
  const open = modules.app.innerHTML;
  assert.match(open, /aria-label="记录支持流放的玩家"/);
  assert.match(open, /<span>支持流放<\/span>/);
  assert.match(open, /被提名人是旅行者：按流放结算，不算处决。活人和死人都可支持，不消耗死人票；支持达全体 9 人的一半（5 人）即流放。/);
  assert.equal((open.match(/aria-label="记录投票玩家"/g) || []).length, 0, "the folded cards have no grid");

  // The day summary on the timeline.
  const summary = modules.timeline.getDayPublicSummary(game, record(game, 1));
  assert.deepEqual(
    summary.nominations.map((item) => [item.headline, item.exile, item.tag?.label]),
    [
      ["流放 · 3号 → 9号", true, "流放成功"],
      ["流放 · 4号 → 8号", true, "流放未通过"],
      ["2号 → 5号", false, "导致处决"],
    ],
  );
  assert.equal(summary.execution.text, "处决结果：5号（5 票）");
  const rendered = modules.timeline.renderDayPublicSummary(summary, 1);
  assert.match(rendered, /<li class="timeline-day-nomination is-exile is-exiled">/);
  assert.match(rendered, /<li class="timeline-day-nomination is-exile is-exile-failed">/);
  assert.equal(
    modules.timeline.formatDayPublicSummary(game, record(game, 1)),
    "3号发起流放9号；1号、2号、4号、5号、6号、7号、8号、9号（8票），流放成功；4号发起流放8号；1号、2号（2票），未通过；2号提名5号；1号、3号、4号、6号、7号（5票）；处决结果：5号（5 票）",
  );
});

test("a game without travellers shows no exile anywhere", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, { travellers: 0 });
  nominate(modules, game, 1, 1, 2, [1, 3, 4, 5]);
  modules.shell.renderNotesPage();
  assert.doesNotMatch(modules.app.innerHTML, /流放/);
  assert.deepEqual(game.autoExileApplied, []);
  assert.equal(seatOf(game, 2).status, "executed");
});

// The day's 手动更改 select, as rendered: the values it offers.
function overrideOptions(html, dayNumber) {
  const match = html.match(new RegExp(`<select data-focus-key="override:${dayNumber}"[^>]*>([\\s\\S]*?)</select>`));
  assert.ok(match, `override select of day ${dayNumber}`);
  return [...match[1].matchAll(/<option value="([^"]*)"/g)].map((item) => item[1]);
}

test("the manual execution select offers no traveller, and a traveller's seat is not taken", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, { travellers: 2 });
  nominate(modules, game, 1, 1, 2, [1, 3, 4, 5]);
  modules.shell.renderNotesPage();
  assert.deepEqual(overrideOptions(modules.app.innerHTML, 1), ["", "none", "1", "2", "3", "4", "5", "6", "7"]);

  modules.gameActions.updateDayExecutionOverride(1, "8");
  assert.equal(record(game, 1).executionOverride, "");
  modules.gameActions.updateDayExecutionOverride(1, "3");
  assert.equal(record(game, 1).executionOverride, "3");

  // Older data that already names a traveller still shows it, selected, rather than losing it.
  record(game, 1).executionOverride = "9";
  modules.shell.renderNotesPage();
  assert.deepEqual(overrideOptions(modules.app.innerHTML, 1), ["", "none", "1", "2", "3", "4", "5", "6", "7", "9"]);
  assert.match(modules.app.innerHTML, /<option value="9" selected>/);
});

test("流放 is a death cause for travellers only; a stored exile on anyone else still shows", async (t) => {
  const modules = await loadFrontend(t);
  const { death, deathRender } = modules;
  const values = (player) => death.getDeathCauseOptions(player).map((option) => option.value);
  const game = openGame(modules);
  const resident = seatOf(game, 2);
  const traveller = seatOf(game, 8);
  assert.ok(!values(resident).includes("exile"));
  assert.ok(values(traveller).includes("exile"));

  // Choosing it for a resident does nothing; for a traveller it applies.
  resident.status = "night-dead";
  resident.death = { phaseType: "night", phaseNumber: 1, cause: "night" };
  death.applyDeathCause(resident, "exile", game);
  assert.equal(resident.death.cause, "night");
  death.applyDeathCause(traveller, "exile", game);
  assert.equal(traveller.death.cause, "exile");

  const causeOptions = (html) => {
    const match = html.match(/data-field="deathCause">([\s\S]*?)<\/select>/);
    assert.ok(match, "death cause select");
    return match[1];
  };
  assert.doesNotMatch(causeOptions(deathRender.renderDeathEditor(resident, game)), /exile/);
  assert.match(causeOptions(deathRender.renderDeathEditor(traveller, game)), /value="exile"/);

  // Imported data with an exiled resident: the cause is listed and selected, and the editor renders.
  resident.death = { phaseType: "day", phaseNumber: 1, cause: "exile" };
  assert.match(causeOptions(deathRender.renderDeathEditor(resident, game)), /<option value="exile" selected>流放（旅行者）<\/option>/);
});

test("a traveller who joins later leaves the earlier days' executions and exiles alone", async (t) => {
  const modules = await loadFrontend(t);
  const { dayRecords, gameActions } = modules;
  // 7 residents, no traveller yet. Day 1: 4 of 7 votes execute seat 2.
  const game = openGame(modules, { travellers: 0 });
  nominate(modules, game, 1, 1, 2, [1, 3, 4, 5]);
  assert.equal(seatOf(game, 2).status, "executed");

  // Day 3: two travellers join (the default is the current day). Day 1 still had 7 alive.
  Object.assign(game, { phaseType: "day", phaseNumber: 3 });
  assert.equal(gameActions.addTravellerToGame("测试窃贼"), true);
  assert.equal(gameActions.addTravellerToGame("测试窃贼", "3"), true);
  assert.deepEqual([seatOf(game, 8).joinedDay, seatOf(game, 9).joinedDay], [3, 3]);
  assert.equal(dayRecords.countAliveForDay(game, 1), 7);
  assert.equal(dayRecords.getDayExecutionThreshold(game, 1), 4);
  assert.equal(seatOf(game, 2).status, "executed");

  // From day 3 they count: 6 residents alive + 2 travellers, and an exile needs half of all 9.
  assert.equal(dayRecords.countAliveForDay(game, 3), 8);
  assert.equal(dayRecords.getExileThreshold(game, 3), 5);
  assert.equal(dayRecords.getExileThreshold(game, 1), 4);
  const exileId = nominate(modules, game, 3, 1, 8, [1, 3, 4, 5]);
  assert.equal(seatOf(game, 8).status, "alive");
  vote(modules, 3, exileId, [6]);
  assert.equal(seatOf(game, 8).death.cause, "exile");

  // Without a day the add picks the current one; a day given by the room's select wins.
  Object.assign(game, { phaseType: "night", phaseNumber: 4 });
  assert.equal(gameActions.addTravellerToGame("测试窃贼"), true);
  assert.equal(seatOf(game, 10).joinedDay, 4);
  assert.equal(gameActions.addTravellerToGame("测试窃贼", "2"), true);
  assert.equal(seatOf(game, 11).joinedDay, 2);
  // Joined on day 2: day 1's execution still had 7 alive, day 2 one more.
  assert.equal(dayRecords.countAliveForDay(game, 1), 7);
  assert.equal(seatOf(game, 2).status, "executed");
});

test("the room's 加入天数 select offers days 1 to now, the current day chosen", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, { travellers: 0, phaseNumber: 3 });
  modules.state.notes.ui.menu = "room-roles";
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  assert.equal(game.phaseNumber, 3);
  const select = html.match(/<select id="travellerJoinedDayInput"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(select, "加入天数 select");
  assert.deepEqual([...select[1].matchAll(/<option value="(\d+)"/g)].map((item) => item[1]), ["1", "2", "3"]);
  assert.match(select[1], /<option value="3" selected>第 3 天<\/option>/);
});

test("a traveller saved without joinedDay was there from the start", async (t) => {
  const modules = await loadFrontend(t);
  const players = [
    ...Array.from({ length: 7 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1, status: "alive" })),
    { id: "t1", seat: 8, status: "alive", isTraveller: true, claim: "测试窃贼" },
  ];
  modules.notes.importNotesBackup({
    type: "botc-game-backup",
    schemaVersion: 3,
    game: {
      id: "old-traveller",
      playerCount: 7,
      phaseType: "day",
      phaseNumber: 2,
      players,
      dayRecords: [{ dayNumber: 1, nominations: [{ id: "a", nominatorSeat: "1", nomineeSeat: "2", voterSeats: ["1", "3", "4", "5"] }] }],
    },
  });
  const game = modules.notes.getActiveGame();
  assert.equal(seatOf(game, 8).joinedDay, null);
  assert.equal(seatOf(game, 1).joinedDay, null);
  // 8 alive on day 1: 4 votes still reach the threshold of 4.
  assert.equal(modules.dayRecords.countAliveForDay(game, 1), 8);
  assert.equal(seatOf(game, 2).status, "executed");
});

test("loading a save with a gap in its seats keeps every record on its player", async (t) => {
  const modules = await loadFrontend(t);
  // 7 residents and a traveller saved at seat 9 (no seat 8): loading seats the traveller at 8.
  const players = [
    ...Array.from({ length: 7 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1, status: "alive" })),
    { id: "t1", seat: 9, status: "alive", isTraveller: true, claim: "测试窃贼" },
  ];
  modules.notes.importNotesBackup({
    type: "botc-game-backup",
    schemaVersion: 3,
    game: {
      id: "gap",
      playerCount: 7,
      phaseType: "day",
      phaseNumber: 1,
      players,
      dayRecords: [
        {
          dayNumber: 1,
          nominations: [
            { id: "a", nominatorSeat: "9", nomineeSeat: "2", voterSeats: ["1", "3", "9"] },
            { id: "b", nominatorSeat: "1", nomineeSeat: "9", voterSeats: ["1", "2", "3", "4"] },
          ],
        },
      ],
    },
  });
  const game = modules.notes.getActiveGame();
  assert.equal(seatOf(game, 8).id, "t1");
  const [a, b] = record(game, 1).nominations;
  assert.deepEqual([a.nominatorSeat, a.voterSeats], ["8", ["1", "3", "8"]]);
  assert.equal(b.nomineeSeat, "8");
  // The exile of the traveller (now seat 8) still stands: 4 of 8.
  assert.equal(seatOf(game, 8).death?.cause, "exile");

  // Loaded again, nothing moves: the seats are already 1..8.
  modules.notes.importNotesBackup(JSON.parse(JSON.stringify(modules.notes.createActiveGameBackup())));
  const again = modules.notes.getActiveGame();
  assert.deepEqual(
    record(again, 1).nominations.map((item) => [item.nominatorSeat, item.nomineeSeat, item.voterSeats]),
    [
      ["8", "2", ["1", "3", "8"]],
      ["1", "8", ["1", "2", "3", "4"]],
    ],
  );
});
