const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// Deleting a nomination can be undone: 撤销 puts it back as it was (id, place, seats, votes, createdAt)
// and the day's execution, statuses and ghost votes follow. Only the latest deletion is kept, in the
// page-session UI state, never in the saved notes.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-nomination-undo-"));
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
    focused: "",
  };
  // Enough of querySelectorAll for focus moves: one element per data-focus-key in the rendered HTML.
  appStub.querySelectorAll = (selector) =>
    selector !== "[data-focus-key]" ? [] : [...appStub.innerHTML.matchAll(/data-focus-key="([^"]+)"/g)].map((match) => ({
      dataset: { focusKey: match[1] },
      focus: () => {
        appStub.focused = match[1];
      },
    }));
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    directory, app: appStub,
    storage,
    state: (await load("state.js")).state,
    stateModule: await load("state.js"),
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    kit: await load("notes/field-kit.js"),
    sharing: await load("notes/notes-share.js"),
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
  modules.state.roles = [];
  modules.notes.ensureNotesState();
  return modules;
}

function openGame(modules, mode = "player", phase = { phaseType: "day", phaseNumber: 1 }) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode });
  Object.assign(game, phase);
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = "timeline";
  modules.shell.renderNotesPage();
  return game;
}

test("briefs require confirmation, preserve claims and keep the checklist private", async t => {
  const m = await loadFrontend(t);
  const game = openGame(m);
  const p = player(game, 3);
  const { parseBrief, applyBrief, kitAction } = m.kit;
  const record = raw => applyBrief(game, parseBrief(raw, 1, "notes"));
  window.confirm = () => false;
  assert.equal(record("3号跳厨师"), false);
  assert.equal(p.claim, "");
  window.confirm = () => true;
  record("3号跳厨师");
  record("３跳洗衣妇");
  assert.deepEqual(p.claimHistory.map(c => c.role), ["厨师", "洗衣妇"]);
  record("3信息 查好");
  record("3信息 第二晚");
  assert.equal(p.extraInfo, "查好；第二晚");
  record("3可疑");
  assert.equal(p.alignment, "suspect");
  const row = { dataset:{index:"0"}, querySelectorAll:() => [{value:"3"}],
    querySelector:() => ({value:"private checklist item"}) };
  const task = action => kitAction(game, {parentElement:row, dataset:{notesAction:action}, checked:true});
  task("task-save");
  task("task-toggle");
  assert.equal(m.notes.normalizeGame(game,0).checklist[0].playerId,p.id);
  assert.equal(game.checklist[0].done,true);
  assert.doesNotMatch(JSON.stringify(m.sharing.createSharePayload(game)), /private checklist item/);
  task("task-delete");
  assert.equal(game.checklist.length,0);
});

test("whole-game screen lock works without a countdown and releases on exit", async t => {
  const m = await loadFrontend(t);
  const timers = await import(pathToFileURL(path.join(m.directory, "notes/notes-timers.js")).href);
  const original = Object.getOwnPropertyDescriptor(global, "navigator");
  t.after(() => {
    if (original) Object.defineProperty(global,"navigator",original);
    else delete global.navigator;
  });
  const device = {};
  Object.defineProperty(global,"navigator",{configurable:true,value:device});
  timers.openTimers("", "test");
  assert.match(timers.renderTimerPanel(), /不支持屏幕常亮/);
  let locks = 0;
  device.wakeLock = {async request(kind) {
    assert.equal(kind,"screen");
    locks++;
    return {async release() { locks--; }};
  }};
  document.querySelector = () => ({querySelector:() => ({querySelector:() => ({})})});
  timers.timerSetting({dataset:{timerSetting:"alwaysAwake"},checked:true});
  await Promise.resolve();
  assert.equal(locks,1);
  timers.detachTimers();
  assert.equal(locks,0);
});

function button(action, dataset = {}) {
  return { dataset: { notesAction: action, ...dataset }, closest: () => null };
}

function control(selector, dataset, props) {
  const element = { dataset, ...props, closest: (wanted) => (wanted === selector ? element : null) };
  return element;
}

function addNomination(modules, game, dayNumber) {
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: String(dayNumber) }));
  const record = game.dayRecords.find((item) => item.dayNumber === dayNumber);
  return record.nominations[record.nominations.length - 1].id;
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

function player(game, seat) {
  return game.players.find((item) => item.seat === seat);
}

// The player page's controls (status, 死亡时间, 死人票已用), the way the page sends them.
function setPlayerField(modules, seat, field, value) {
  const target = player(modules.notes.getActiveGame(), seat);
  modules.actions.handleNotesFieldChange(
    control(
      "[data-player-id][data-field]",
      { playerId: target.id, field },
      typeof value === "boolean" ? { type: "checkbox", checked: value, value: "on" } : { type: "select-one", value },
    ),
    true,
  );
}

// Seat 3 died on night 2 (before day 2's votes); the game is on day 2.
function openDayTwo(modules, mode = "player") {
  const game = openGame(modules, mode, { phaseType: "day", phaseNumber: 2 });
  setPlayerField(modules, 3, "status", "night-dead");
  setPlayerField(modules, 3, "deathPhase", "night-2");
  assert.deepEqual(player(game, 3).death, { phaseType: "night", phaseNumber: 2, cause: "night" });
  assert.equal(player(game, 3).ghostVoteUsed, false);
  return game;
}

function nominate(modules, game, dayNumber, nominee, voters = []) {
  const id = addNomination(modules, game, dayNumber);
  pickSeat(modules, dayNumber, id, "nomineeSeat", nominee);
  vote(modules, dayNumber, id, voters);
  return id;
}

function record(game, dayNumber) {
  return game.dayRecords.find((item) => item.dayNumber === dayNumber);
}

function remove(modules, dayNumber, nominationId) {
  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: String(dayNumber), nominationId }));
}

function undo(modules, dayNumber) {
  modules.actions.handleNotesAction(button("undo-delete-nomination", { dayNumber: String(dayNumber) }));
}

function undoBar(html) {
  const at = html.indexOf('class="notes-nomination-undo"');
  return at < 0 ? "" : html.slice(at, html.indexOf("</div>", at));
}

const clone = (value) => JSON.parse(JSON.stringify(value));

test("deleting a nomination offers 撤销 in its place, and 撤销 restores it exactly", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 1 });
  const first = nominate(modules, game, 1, 4, [1]);
  const second = nominate(modules, game, 1, 5, [1, 2, 3, 6, 7]);
  pickSeat(modules, 1, second, "nominatorSeat", 3);
  const third = nominate(modules, game, 1, 6, [2]);
  // Fold them all so each has its one-line toggle.
  modules.state.notes.ui.nominationExpanded = {};
  const before = clone(record(game, 1).nominations);
  assert.equal(player(game, 5).status, "executed");

  remove(modules, 1, second);
  assert.deepEqual(record(game, 1).nominations.map((item) => item.id), [first, third]);
  // The execution falls back with the votes.
  assert.equal(player(game, 5).status, "alive");
  const html = modules.app.innerHTML;
  const bar = undoBar(html);
  assert.ok(bar.includes('role="status"'));
  assert.ok(bar.includes("已删除：3号 → 5号，5 票"));
  assert.ok(bar.includes('data-notes-action="undo-delete-nomination"'));
  assert.ok(bar.includes('data-focus-key="nomination-undo:1"'));
  // In the deleted card's place: after nomination 1, before what is now nomination 2.
  const at = html.indexOf('class="notes-nomination-undo"');
  assert.ok(html.indexOf(`nomination-toggle:${first}`) < at && at < html.indexOf(`nomination-toggle:${third}`));
  // Focus lands on 撤销, not the top of the page.
  assert.equal(modules.app.focused, "nomination-undo:1");

  undo(modules, 1);
  assert.deepEqual(record(game, 1).nominations, before);
  assert.equal(player(game, 5).status, "executed");
  assert.equal(undoBar(modules.app.innerHTML), "");
  assert.equal(modules.app.focused, `nomination-toggle:${second}`);
  // A second 撤销 does nothing (no duplicate).
  undo(modules, 1);
  assert.equal(record(game, 1).nominations.length, 3);
});

test("the ghost vote mark goes with the deleted nomination and comes back with 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openDayTwo(modules);
  const id = nominate(modules, game, 2, 5, [3]);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  remove(modules, 2, id);
  assert.equal(player(game, 3).ghostVoteUsed, false);
  undo(modules, 2);
  assert.equal(player(game, 3).ghostVoteUsed, true);
  assert.equal(player(game, 3).ghostVoteSource, "auto");
});

test("a blank nomination is deleted without 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  remove(modules, 1, addNomination(modules, game, 1));
  assert.equal(record(game, 1).nominations.length, 0);
  assert.equal(undoBar(modules.app.innerHTML), "");
  assert.equal(modules.state.notes.ui.nominationUndo, null);
  assert.equal(modules.app.focused, "nomination-add:1");

  // Deleting a blank one after a real deletion is a change of its own, so the offer that stood for
  // the real one goes: 撤销 there would now take back the blank deletion instead.
  const kept = nominate(modules, game, 1, 4, [1]);
  remove(modules, 1, kept);
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除：（提名人待补） → 4号，1 票"));
  remove(modules, 1, addNomination(modules, game, 1));
  assert.equal(undoBar(modules.app.innerHTML), "");
});

test("the 撤销 offered in the card's place is the page's own undo", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = nominate(modules, game, 1, 4, [1, 2]);
  remove(modules, 1, id);
  // Rendering again changes nothing, so the offer stands.
  modules.shell.renderNotesPage();
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除：（提名人待补） → 4号，2 票"));

  // 撤销 anywhere on the page is the same one step back, and takes the offer with it.
  modules.actions.handleNotesAction(button("undo", {}));
  assert.deepEqual(record(game, 1).nominations.map((item) => item.id), [id]);
  assert.equal(undoBar(modules.app.innerHTML), "");
  // So the card is not put back twice.
  undo(modules, 1);
  assert.equal(record(game, 1).nominations.length, 1);
});

test("a second deletion replaces the first one's 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const first = nominate(modules, game, 1, 4, [1]);
  const second = nominate(modules, game, 1, 5, [1, 2]);
  remove(modules, 1, first);
  remove(modules, 1, second);
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除：（提名人待补） → 5号，2 票"));
  undo(modules, 1);
  assert.deepEqual(record(game, 1).nominations.map((item) => item.id), [second]);
  assert.equal(undoBar(modules.app.innerHTML), "");
});

test("撤销 never restores into another game or day", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 1 });
  const id = nominate(modules, game, 1, 4, [1, 2]);
  remove(modules, 1, id);

  // Another day: no bar there, and an undo aimed at it does nothing.
  game.phaseNumber = 2;
  modules.shell.renderNotesPage();
  assert.equal(undoBar(modules.app.innerHTML), "");
  undo(modules, 2);
  assert.equal(record(game, 2)?.nominations.length || 0, 0);
  assert.equal(record(game, 1).nominations.length, 0);

  // Another game: same.
  const other = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode: "player" });
  Object.assign(other, { phaseType: "day", phaseNumber: 1 });
  modules.state.notes.games.push(other);
  modules.state.notes.activeGameId = other.id;
  modules.shell.renderNotesPage();
  assert.equal(undoBar(modules.app.innerHTML), "");
  undo(modules, 1);
  assert.equal(record(other, 1)?.nominations.length || 0, 0);

  // Back on the right game and day, it still restores there.
  modules.state.notes.activeGameId = game.id;
  game.phaseNumber = 1;
  modules.shell.renderNotesPage();
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除：（提名人待补） → 4号，2 票"));
  undo(modules, 1);
  assert.deepEqual(record(game, 1).nominations.map((item) => item.id), [id]);
});

test("the deleted nomination is never saved", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = nominate(modules, game, 1, 4, [1, 2]);
  remove(modules, 1, id);
  modules.notes.flushNotesState();
  const saved = [...modules.storage.values()].join("\n");
  assert.ok(saved.includes(game.id));
  assert.ok(!saved.includes(id));
  assert.ok(!saved.includes("nominationUndo"));
});

test("the undo bar names no card number, and reads well without seats", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const first = addNomination(modules, game, 1);
  pickSeat(modules, 1, first, "nominatorSeat", 3);
  remove(modules, 1, first);
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除：3号发起的提名（未选被提名人），0 票"));
  const second = addNomination(modules, game, 1);
  vote(modules, 1, second, [2]);
  remove(modules, 1, second);
  assert.ok(undoBar(modules.app.innerHTML).includes("已删除：未选座位的提名，1 票"));
});

// Seat 5 is executed on day 1 (4 votes of 7) and then edited on the player page.
function executeFive(modules) {
  const game = openGame(modules);
  const id = nominate(modules, game, 1, 5, [1, 2, 3, 4]);
  assert.equal(player(game, 5).status, "executed");
  return { game, id };
}

test("撤销 gives the executed player back their hand-marked ghost vote", async (t) => {
  const modules = await loadFrontend(t);
  const { game, id } = executeFive(modules);
  setPlayerField(modules, 5, "ghostVoteUsed", true);
  assert.equal(player(game, 5).ghostVoteSource, "manual");
  const before = clone(player(game, 5));
  const applied = clone(game.autoExecutionApplied);

  remove(modules, 1, id);
  assert.equal(player(game, 5).status, "alive");
  undo(modules, 1);
  assert.deepEqual(player(game, 5), before);
  assert.deepEqual(game.autoExecutionApplied, applied);
});

test("撤销 gives the executed player back a death phase changed by hand", async (t) => {
  const modules = await loadFrontend(t);
  const { game, id } = executeFive(modules);
  setPlayerField(modules, 5, "deathPhase", "day-2");
  assert.equal(player(game, 5).status, "executed");
  assert.equal(player(game, 5).death.phaseNumber, 2);
  const before = clone(player(game, 5));

  remove(modules, 1, id);
  assert.equal(player(game, 5).status, "alive");
  undo(modules, 1);
  assert.deepEqual(player(game, 5), before);
});

// Changing anything else is a step of its own, so the offer goes rather than putting the card back
// on top of the newer edit. Taking that edit back as well is 撤销 twice, from the page's buttons.
test("an edit made after the deletion takes the 撤销 offer away", async (t) => {
  const modules = await loadFrontend(t);
  const { game, id } = executeFive(modules);
  remove(modules, 1, id);
  assert.ok(undoBar(modules.app.innerHTML));

  setPlayerField(modules, 5, "status", "night-dead");
  modules.shell.renderNotesPage();
  assert.equal(undoBar(modules.app.innerHTML), "");
  undo(modules, 1);
  assert.equal(record(game, 1).nominations.length, 0);
  assert.equal(player(game, 5).status, "night-dead");
});

// Seat 5 executed on day 1; the game is on day 2, where seat 6 is nominated.
function executeFiveThenDayTwo(modules, dayTwoVoters) {
  const game = openGame(modules, "player", { phaseType: "day", phaseNumber: 2 });
  const id = nominate(modules, game, 1, 5, [1, 2, 3, 4]);
  assert.equal(player(game, 5).status, "executed");
  const dayTwo = nominate(modules, game, 2, 6, dayTwoVoters);
  return { game, id, dayTwo };
}

// A later day's votes depend on the execution the deletion took back, so the two are undone one step
// at a time, each giving the ghost vote marks of its own moment.
test("a later day's votes are a step of their own, and 撤销 walks back through both", async (t) => {
  const m = await loadFrontend(t);
  const { game, id, dayTwo } = executeFiveThenDayTwo(m, [5]);
  assert.equal(player(game, 5).ghostVoteUsed, true);
  assert.equal(player(game, 5).ghostVoteSource, "auto");
  const before = clone(game);

  remove(m, 2, dayTwo);
  remove(m, 1, id);
  assert.equal(player(game, 5).status, "alive");
  assert.equal(player(game, 5).ghostVoteUsed, false);

  // One step back is the day-1 deletion: alive again on day 2, so no dead vote is marked yet.
  m.actions.handleNotesAction(button("undo", {}));
  assert.equal(player(game, 5).status, "executed");
  assert.equal(record(game, 2).nominations.length, 0);
  // The next is the day-2 deletion, and everything is as it was.
  m.actions.handleNotesAction(button("undo", {}));
  assert.deepEqual(clone(game), { ...before, updatedAt: game.updatedAt });
  assert.equal(player(game, 5).ghostVoteUsed, true);
  assert.equal(player(game, 5).ghostVoteSource, "auto");

  // What is saved agrees too.
  m.notes.flushNotesState();
  const saved = readStoredNotes(m.storage);
  const savedFive = saved.games.find((item) => item.id === game.id).players.find((item) => item.seat === 5);
  assert.equal(savedFive.ghostVoteUsed, true);
  assert.equal(savedFive.ghostVoteSource, "auto");
});

test("a traveller joining or leaving drops the waiting 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const a = modules.notes.createDefaultPlayer(8, { isTraveller: true });
  const b = modules.notes.createDefaultPlayer(9, { isTraveller: true });
  game.players.push(a, b);
  const id = nominate(modules, game, 1, 2, [8, 9]);
  pickSeat(modules, 1, id, "nominatorSeat", 9);
  assert.deepEqual(record(game, 1).nominations[0].voterSeats, ["8", "9"]);
  remove(modules, 1, id);
  assert.ok(undoBar(modules.app.innerHTML));

  assert.equal(modules.gameActions.removeTravellerFromGame(a.id), true);
  assert.equal(b.seat, 8);
  modules.shell.renderNotesPage();
  assert.equal(undoBar(modules.app.innerHTML), "");
  undo(modules, 1);
  assert.equal(record(game, 1).nominations.length, 0);
  // The seats the card named moved with the traveller who left, so 撤销 there would have put it back
  // against the wrong players; the page's 撤销 takes the removal back instead.
  modules.actions.handleNotesAction(button("undo", {}));
  assert.equal(game.players.length, 9);
});

test("a seat swap also drops the waiting 撤销", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const id = nominate(modules, game, 1, 4, [1, 2]);
  remove(modules, 1, id);
  assert.equal(modules.gameActions.swapSeats(game, 1, 2), true);
  modules.shell.renderNotesPage();
  assert.equal(undoBar(modules.app.innerHTML), "");
  undo(modules, 1);
  assert.equal(record(game, 1).nominations.length, 0);
});

test("global undo restores a whole vote, closes drafts and persists redo", async (t) => {
  const m = await loadFrontend(t);
  const game = openDayTwo(m);
  const id = nominate(m, game, 2, 5, [1, 2, 3, 4, 6]);
  const before = clone(game);
  remove(m, 2, id);
  const after = clone(game);
  Object.assign(m.state.notes.ui, { playerSheetOpen: true, playerDrafts: { old: {} } });
  m.actions.handleNotesAction(button("undo", {}));
  assert.deepEqual(clone(game), { ...before, updatedAt: game.updatedAt });
  assert.equal(m.state.notes.ui.playerSheetOpen, false);
  assert.deepEqual(m.state.notes.ui.playerDrafts, {});
  m.actions.handleNotesAction(button("redo", {}));
  assert.deepEqual(clone(game), { ...after, updatedAt: game.updatedAt });
  assert.ok([...m.storage.values()].some(value => value.includes(game.id)));
});

test("large storyteller game retains fifty steps within the default budget", async (t) => {
  const m = await loadFrontend(t);
  const game = m.notes.createGameFromSetup({ scriptMode: "free", playerCount: 15, mode: "storyteller" });
  game.timeline = Array.from({ length: 300 }, (_, n) => ({
    id: String(n), type: "info", phase: "第 5 天", text: "记录玩家发言及投票".repeat(8),
    createdAt: new Date().toISOString(),
  }));
  t.diagnostic("UTF-16 bytes per snapshot: " + JSON.stringify(game).length * 2);
  m.state.notes.games = [game];
  m.state.notes.activeGameId = game.id;
  m.notes.ensureNotesState();
  const title = game.title;
  for (let i = 0; i < 50; ++i) {
    game.title = String(i);
    m.notes.saveNotesState();
  }
  const { history } = await import(pathToFileURL(path.join(m.directory, "notes/notes-history.js")).href);
  for (let i = 0; i < 50; ++i) assert.ok(history.move(game, "undo"));
  assert.equal(game.title, title);
});

test("seat exchange follows the player and undo restores the entire day", async t => {
  const m = await loadFrontend(t);
  const g = openGame(m);
  nominate(m, g, 1, 5, [1, 2, 3, 4, 6]);
  const before = clone(g);
  assert.ok(m.gameActions.swapSeats(g, 1, 5));
  assert.equal(g.players[0].id, before.players[4].id);
  assert.equal(Number(record(g, 1).nominations[0].nomineeSeat), 1);
  assert.ok(record(g, 1).nominations[0].voterSeats.includes("5"));
  m.actions.handleNotesAction(button("undo"));
  assert.deepEqual(clone(g), { ...before, updatedAt: g.updatedAt });
});

test("copy names into a fresh game, back up local profiles separately and isolate accounts", async t => {
  const m = await loadFrontend(t);
  const old = openDayTwo(m);
  nominate(m, old, 2, 5, [3]);
  Object.assign(old.players[0], { name: "青", claim: "test", trueRole: "secret", notes: "private" });
  const draft = m.notes.createSetupDraftFromGames([old]);
  draft.rememberRoster = true;
  m.state.notes.ui.setupDraft = draft;
  m.state.notes.ui.screen = "setup";
  m.state.notes.ui.creatingGame = true;
  m.actions.handleNotesAction(button("roster-copy"));
  m.actions.handleNotesFieldChange({
    dataset: { rosterField: "group", rosterSeat: "0" }, value: "周六", closest: () => null,
  });
  assert.ok(m.gameActions.handleCreateGame());
  const fresh = m.notes.getActiveGame();
  assert.equal(fresh.players[0].name, "青");
  assert.notEqual(fresh.players[0].id, old.players[0].id);
  assert.ok(fresh.players.every(p => !p.claim && !p.trueRole && !p.death && !p.ghostVoteUsed));
  assert.ok(fresh.dayRecords.every(d => !d.nominations.length && !d.abilityRecords.length));
  assert.ok(!JSON.stringify(fresh).includes("private"));
  assert.ok(!JSON.stringify(m.notes.createActiveGameBackup()).includes("周六"));
  const backup = m.notes.createAllGamesBackup();
  assert.equal(backup.profiles[0].group, "周六");
  m.notes.switchNotesSpace("other");
  assert.equal(m.notes.createAllGamesBackup().profiles, undefined);
  m.notes.importNotesBackup(backup);
  assert.deepEqual(m.notes.createAllGamesBackup().profiles, backup.profiles);
});

test("privacy hides the game, archive round-trips and can be undone", async t => {
  const m = await loadFrontend(t);
  const g = openGame(m);
  m.actions.handleNotesAction(button("privacy"));
  assert.match(m.app.innerHTML, /显示笔记/);
  assert.doesNotMatch(m.app.innerHTML, /notes-tab-content/);
  m.actions.handleNotesAction(button("privacy"));
  m.actions.handleNotesAction(button("game-archive"));
  const backup = m.notes.createActiveGameBackup();
  assert.equal(backup.schemaVersion, 9);
  const restored = m.notes.normalizeGame(backup.game, 0);
  assert.ok(restored.archived && restored.endedAt);
  m.actions.handleNotesAction(button("undo"));
  assert.ok(!g.archived && !g.endedAt);
  m.actions.handleNotesAction(button("redo"));
  m.actions.handleNotesAction(button("go-home"));
  assert.match(m.app.innerHTML, /已归档（1）/);
});

test("clock uses absolute time, persists independently and only rings once after suspension", async t => {
  const m = await loadFrontend(t);
  const g = openGame(m);
  const before = clone(g);
  const timers = await import(pathToFileURL(path.join(m.directory, "notes/notes-timers.js")).href);
  const started = timers.transition({}, "start", 120, 1000);
  const paused = timers.transition(started, "pause", 0, 21000);
  assert.equal(timers.remaining(paused, 999999), 100000);
  const extra = timers.transition(paused, "extend", 0, 31000);
  assert.equal(timers.transition(extra, "resume", 0, 45000).end, 205000);
  let rings = 0;
  const previousAudio = global.Audio;
  global.Audio = class { play() { if (!this.muted) rings++; } };
  t.after(() => { global.Audio = previousAudio; });
  const row = { dataset: { clock: "day" }, querySelector: () => ({ value: "60" }) };
  document.querySelector = () => ({ querySelector: () => row });
  window.setInterval = () => 0;
  document.addEventListener = () => {};
  const start = button("timer-start");
  start.closest = () => row;
  m.actions.handleNotesAction(start);
  assert.deepEqual(clone(g), before);
  const key = [...m.storage.keys()].find(k => k.endsWith(":timers:" + g.id));
  const saved = JSON.parse(m.storage.get(key));
  assert.ok(saved.day.end > Date.now());
  saved.day.end = Date.now() - 1000;
  m.storage.set(key, JSON.stringify(saved));
  for (let i = 0; i < 2; i++) {
    timers.detachTimers();
    timers.openTimers("", g.id);
    timers.attachTimers();
  }
  assert.equal(rings, 1);
  timers.detachTimers();
  timers.openTimers("", g.id);
  assert.match(timers.renderTimerStrip(), /白天讨论 结束/, "in sight without opening the panel");
  timers.openTimers("other", g.id);
  assert.doesNotMatch(timers.renderTimerStrip(), /白天讨论 结束/);
  timers.detachTimers();

  // 同一局的两个标签页：到点的那个页面先看存着的，不盖掉另一个标签页改过的计时。
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let tick;
  window.setInterval = (callback) => { tick = callback; return 1; };
  window.clearInterval = () => {};
  const inOtherTab = (timer) => {
    m.storage.set(key, JSON.stringify({ day: { duration: 60, end: now + 60000, left: 0 } }));
    timers.openTimers("", g.id);
    timers.attachTimers();
    rings = 0;
    now += 30000;
    m.storage.set(key, JSON.stringify({ day: timer(now) }));
    now += 31000;
    tick();
    const { day } = JSON.parse(m.storage.get(key));
    assert.deepEqual(timers.publicDayTimer(), { end: day.end, left: day.left });
    timers.detachTimers();
    return { rings, day };
  };
  const restarted = inOtherTab((at) => ({ duration: 300, end: at + 300000, left: 0 }));
  assert.deepEqual([restarted.rings, restarted.day.end > now], [0, true], "started again over there");
  assert.deepEqual(inOtherTab(() => ({ end: 0, left: 0 })), { rings: 0, day: { end: 0, left: 0 } }, "cleared over there");
  assert.equal(inOtherTab(() => ({ duration: 60, end: 0, left: 0 })).rings, 1, "the other tab was the first to see it run out");
  assert.equal(inOtherTab((at) => ({ duration: 60, end: at + 30000, left: 0 })).rings, 1, "nothing changed");
});
