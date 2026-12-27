const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// The nomination / execution panel of the notes page: which card of a twice-nominated player is the
// one that put them on the block, what a hand-set execution says it changed, the fold arrow and the
// undo bar for screen readers, folded cards per game, seat numbers kept on one line, vote counts as
// the execution counts them, and the dead-vote conflicts worked out once per render.

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-nomination-panel-"));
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
  const appStub = { innerHTML: "", querySelectorAll: () => [] };
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? appStub : null),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  // Count the calls of getDeadVoteConflicts in this copy.
  const dayRecordsFile = path.join(directory, "notes", "notes-day-records.js");
  const source = fs.readFileSync(dayRecordsFile, "utf8");
  const counted = source.replace(
    "export function getDeadVoteConflicts(game) {",
    "export function getDeadVoteConflicts(game) {\n  globalThis.__deadVoteConflictCalls = (globalThis.__deadVoteConflictCalls || 0) + 1;",
  );
  assert.notEqual(counted, source);
  fs.writeFileSync(dayRecordsFile, counted);

  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    app: appStub,
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
    gameActions: await load("notes/notes-game-actions.js"),
    timeline: await load("notes/notes-timeline-render.js"),
    dayRecords: await load("notes/notes-day-records.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    delete globalThis.__deadVoteConflictCalls;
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

function createGame(modules, phase = { phaseType: "day", phaseNumber: 1 }) {
  const game = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode: "player" });
  Object.assign(game, phase);
  return game;
}

function openGame(modules, phase) {
  const game = createGame(modules, phase);
  const { state } = modules;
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

function seats(count, from = 1) {
  return Array.from({ length: count }, (_, index) => String(from + index));
}

// Day `dayNumber`'s nominations as [nominee, votes] pairs (nominator 1号, ids n1, n2 ...).
function setNominations(modules, game, list, dayNumber = 1, prefix = "n") {
  const record = modules.dayRecords.getDayRecord(game, dayNumber, true);
  record.nominations = list.map(([nomineeSeat, votes], index) => ({
    ...modules.dayRecords.createNominationRecord(),
    id: `${prefix}${index + 1}`,
    nominatorSeat: "1",
    nomineeSeat,
    voterSeats: Array.isArray(votes) ? votes : seats(votes),
  }));
  return record;
}

function render(modules) {
  modules.shell.renderNotesPage();
  return modules.app.innerHTML;
}

const text = (html) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

// Each nomination card in the day panel: { id, status, overruled, note, collapsed }.
function readCards(html) {
  return [...html.matchAll(/<article class="notes-nomination-row([^"]*)"[^>]*>([\s\S]*?)<\/article>/g)].map((match) => {
    const body = match[2];
    return {
      id: body.match(/data-nomination-id="([^"]+)"/)?.[1] || "",
      status: body.match(/notes-nomination-status is-([\w-]+)/)?.[1] || "",
      label: body.match(/notes-nomination-status[^>]*>([^<]+)</)?.[1] || "",
      overruled: body.includes("is-overruled"),
      note: body.match(/notes-nomination-manual">([^<]+)</)?.[1] || "",
      collapsed: match[1].includes("is-collapsed"),
    };
  });
}

// The day summary in the timeline: each nomination line's tag, and the execution line, as text.
function readSummary(html, dayNumber = 1) {
  const list = html.match(new RegExp(`<ul class="timeline-day-summary" aria-label="第 ${dayNumber} 天投票与处决">([\\s\\S]*?)</ul>`));
  assert.ok(list, `day ${dayNumber} has a summary`);
  return [...list[1].matchAll(/<li class="([^"]*)">([\s\S]*?)<\/li>/g)].map((match) => ({
    className: match[1],
    tag: match[2].match(/timeline-day-tag is-[\w-]+">([^<]+)</)?.[1] || "",
    text: text(match[2]),
  }));
}

function today(modules, game) {
  return modules.dayRecords.getDayRecord(game, 1);
}

test("the same player nominated twice at the same top count: only the first one put them on the block", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const record = setNominations(modules, game, [["5", 4], ["2", 2], ["5", 4]]);
  const auto = modules.dayRecords.resolveAutomaticDayExecution(game, record);
  assert.equal(auto.seat, "5");
  assert.equal(auto.nominationId, "n1");

  const statuses = modules.dayRecords.getNominationVoteStatuses(game, record);
  assert.deepEqual([...statuses.values()].map((status) => status.status), ["leading", "below", "same-nominee"]);

  const html = render(modules);
  const cards = readCards(html);
  assert.deepEqual(cards.map((card) => [card.id, card.status, card.label]), [
    ["n1", "leading", "上处决台"],
    ["n2", "below", "未过半"],
    ["n3", "same-nominee", "同一人"],
  ]);
  // The day summary agrees: one 导致处决, the other 同一人.
  const summary = readSummary(html);
  assert.deepEqual(summary.map((line) => line.tag), ["导致处决", "", "同一人", ""]);
  assert.ok(summary[0].className.includes("is-executed"));
  assert.ok(!summary[2].className.includes("is-executed"));
  assert.equal(summary.filter((line) => line.tag === "导致处决").length, 1);

  // The later nomination with more votes is the one now: the first is behind.
  today(modules, game).nominations[2].voterSeats = seats(5);
  assert.deepEqual(readCards(render(modules)).map((card) => card.status), ["surpassed", "below", "leading"]);
});

test("a hand-set execution only says it changed something when it did", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);

  // A tie, then 无人处决 by hand: the result is what the votes gave, nothing is struck out.
  const record = setNominations(modules, game, [["5", 4], ["3", 4]]);
  record.executionOverride = "none";
  let html = render(modules);
  assert.deepEqual(readCards(html).map((card) => [card.status, card.overruled, card.note]), [
    ["tied", false, ""],
    ["tied", false, ""],
  ]);
  assert.deepEqual(readSummary(html).map((line) => line.tag), ["平票", "平票", ""]);
  assert.ok(!html.includes("已手动更改"));

  // Nobody reached the threshold, then 无人处决 by hand: no hint at all.
  setNominations(modules, game, [["5", 2], ["3", 1]]).executionOverride = "none";
  html = render(modules);
  assert.deepEqual(readCards(html).map((card) => [card.status, card.overruled, card.note]), [
    ["below", false, ""],
    ["below", false, ""],
  ]);
  assert.ok(!html.includes("已手动更改") && !html.includes("手动处决"));

  // Executed by hand: someone nobody nominated. The nomination the votes picked is overruled, and
  // no card claims the hand-set execution.
  setNominations(modules, game, [["5", 5], ["3", 2]]).executionOverride = "6";
  html = render(modules);
  assert.deepEqual(readCards(html).map((card) => [card.status, card.overruled, card.note]), [
    ["leading", true, "已手动更改"],
    ["below", false, ""],
  ]);
  assert.deepEqual(readSummary(html).map((line) => line.tag), ["上处决台，已手动更改", "", ""]);

  // Executed by hand: a player nominated twice. Only their nomination with the most votes says 手动处决.
  setNominations(modules, game, [["5", 5], ["3", 1], ["3", 2]]).executionOverride = "3";
  html = render(modules);
  assert.deepEqual(readCards(html).map((card) => [card.status, card.overruled, card.note]), [
    ["leading", true, "已手动更改"],
    ["below", false, ""],
    ["below", false, "手动处决"],
  ]);
  assert.deepEqual(readSummary(html).map((line) => line.tag), ["上处决台，已手动更改", "", "手动处决", ""]);

  // A tie broken by hand is a change.
  setNominations(modules, game, [["5", 4], ["3", 4]]).executionOverride = "3";
  html = render(modules);
  assert.deepEqual(readCards(html).map((card) => [card.status, card.overruled, card.note]), [
    ["tied", true, "已手动更改"],
    ["tied", false, "手动处决"],
  ]);
  assert.deepEqual(readSummary(html).map((line) => line.tag), ["平票，已手动更改", "手动处决", ""]);
});

test("the fold arrow is not read out, and the dead header rule is gone", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../frontend/styles/notes/timeline-tabs.css"), "utf8");
  const arrow = css.match(/\.notes-nomination-tally::after \{([^}]*)\}/);
  assert.ok(arrow);
  // An empty alternative text; the plain line before it is the fallback for older browsers.
  assert.match(arrow[1], /content: "▸" \/ "";/);
  assert.ok(!css.includes(".notes-day-record-header-actions .primary-link"));
  assert.match(css, /\.notes-nowrap \{\s*white-space: nowrap;/);
});

test("the undo bar is a status message only on the render that shows it first", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  setNominations(modules, game, [["5", 4], ["3", 2]]);
  render(modules);

  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "1", nominationId: "n1" }));
  // The deletion's own render announced it...
  assert.equal(modules.state.notes.ui.nominationUndo.announced, true);
  // ...later renders keep the bar and its 撤销, without the live region.
  const html = render(modules);
  const bar = html.match(/<div class="notes-nomination-undo"([^>]*)>([\s\S]*?)<\/div>/);
  assert.ok(bar);
  assert.ok(!bar[1].includes('role="status"'));
  assert.ok(text(bar[2]).includes("已删除：1号 → 5号，4 票"));
  assert.ok(bar[2].includes('aria-describedby="nomination-undo-message-1"'));

  // A fresh deletion is announced again.
  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "1", nominationId: "n2" }));
  modules.state.notes.ui.nominationUndo.announced = false;
  assert.match(render(modules), /<div class="notes-nomination-undo" role="status">/);
});

test("cards opened or folded by hand stay with their game", async (t) => {
  const modules = await loadFrontend(t);
  const first = openGame(modules);
  setNominations(modules, first, [["5", 4]], 1, "nomination-d1-");
  // Ids derived from their place (older records) can repeat from game to game.
  const second = createGame(modules);
  setNominations(modules, second, [["3", 4]], 1, "nomination-d1-");
  modules.state.notes.games.push(second);
  assert.ok(readCards(render(modules))[0].collapsed);

  modules.actions.handleNotesAction(button("toggle-nomination", { dayNumber: "1", nominationId: "nomination-d1-1" }));
  assert.equal(readCards(render(modules))[0].collapsed, false);
  assert.equal(modules.state.notes.ui.nominationExpandedGameId, first.id);

  // Switching games drops the choice: the other game's card with the same id is folded.
  modules.gameActions.openGameById(second.id);
  modules.state.notes.ui.activeTab = "timeline";
  assert.equal(readCards(render(modules))[0].collapsed, true);
  assert.deepEqual(modules.state.notes.ui.nominationExpanded, {});

  // Even without openGameById (any other way the open game changes), another game's choices are ignored.
  modules.actions.handleNotesAction(button("toggle-nomination", { dayNumber: "1", nominationId: "nomination-d1-1" }));
  assert.equal(readCards(render(modules))[0].collapsed, false);
  modules.state.notes.activeGameId = first.id;
  assert.equal(readCards(render(modules))[0].collapsed, true);
  // Opening it there replaces the other game's choices instead of mixing them in.
  modules.actions.handleNotesAction(button("toggle-nomination", { dayNumber: "1", nominationId: "nomination-d1-1" }));
  assert.equal(modules.state.notes.ui.nominationExpandedGameId, first.id);
  assert.deepEqual(modules.state.notes.ui.nominationExpanded, { "nomination-d1-1": true });

  // The choices are page-session state only: never saved.
  modules.notes.flushNotesState();
  const saved = JSON.stringify(readStoredNotes(global.window.localStorage));
  assert.ok(saved && !saved.includes("nominationExpanded"));
});

test("seat numbers and （未死亡） are kept on one line", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const record = setNominations(modules, game, [["5", 4], ["12", 1]]);
  record.executedSurvived = true;
  const html = render(modules);
  const nowrap = (piece) => `<span class="notes-nowrap">${piece}</span>`;
  // Card head, execution block and day summary.
  assert.ok(html.includes(`${nowrap("1号")} → ${nowrap("5号")}`));
  assert.ok(html.includes(`<strong>${nowrap("5号")}（4 票）</strong>`));
  assert.ok(html.includes(`处决结果：${nowrap("5号")}（4 票）`));
  assert.ok(html.includes('<span class="timeline-day-survived notes-nowrap">（未死亡）</span>'));
  assert.ok(html.includes(`：1、2、3、${nowrap("4号")}`));
  assert.equal(modules.timeline.keepTogether("3号（未死亡）、12号"), `${nowrap("3号")}${nowrap("（未死亡）")}、${nowrap("12号")}`);
  // The text reads the same without the spans.
  assert.ok(text(html).includes("处决结果：5号（4 票）"));
});

test("the summary counts votes as the execution counts them", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  // Hand-edited data: a repeated seat, a seat past the table, numbers as numbers.
  const record = {
    id: "day-x",
    dayNumber: 1,
    nominations: [{ id: "x", nominatorSeat: "1", nomineeSeat: "2", voterSeats: ["3", 3, "3", "99", "1", "0"] }],
  };
  const summary = modules.timeline.getDayPublicSummary(game, record);
  assert.equal(summary.nominations[0].votes, 2);
  assert.equal(summary.nominations[0].voters, "1、3号");
  assert.equal(modules.dayRecords.getNominationVoteStatuses(game, record).get("x").votes, 2);
  assert.ok(modules.timeline.formatDayPublicSummary(game, record).startsWith("1号提名2号；1号、3号（2票）"));
});

test("the dead-vote conflicts are worked out once per render, whatever the number of cards and days", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, { phaseType: "day", phaseNumber: 3 });
  const callsPerRender = () => {
    globalThis.__deadVoteConflictCalls = 0;
    render(modules);
    return globalThis.__deadVoteConflictCalls;
  };

  setNominations(modules, game, [["5", 4]], 3, "a");
  const few = callsPerRender();
  assert.ok(few >= 1);

  setNominations(modules, game, [["5", 4], ["3", 2], ["2", 1]], 1, "b");
  setNominations(modules, game, [["4", 4], ["6", 2]], 2, "c");
  setNominations(modules, game, [["5", 4], ["3", 2], ["2", 1], ["7", 3]], 3, "d");
  modules.state.notes.ui.nominationExpanded = { d1: true, d2: true, d3: true, d4: true };
  assert.equal(callsPerRender(), few);
  // One for the day panel's cards, one for all the day summaries.
  assert.equal(few, 2);

  // A summary handed the conflicts uses them as given.
  const conflicts = [{ seat: "4", votes: [{ dayNumber: 1, nominationId: "b1", nominationIndex: 0, extra: false }, { dayNumber: 2, nominationId: "c1", nominationIndex: 0, extra: true }] }];
  globalThis.__deadVoteConflictCalls = 0;
  const summary = modules.timeline.getDayPublicSummary(game, modules.dayRecords.getDayRecord(game, 2), conflicts);
  assert.equal(globalThis.__deadVoteConflictCalls, 0);
  assert.deepEqual(summary.deadVoteConflicts, ["4号记了 2 张死人票（第 1 天提名 1、第 2 天提名 1）"]);
});
