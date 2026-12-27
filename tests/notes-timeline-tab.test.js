const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-timeline-tab-"));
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
    storage,
    stateModule: await load("state.js"),
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
    timeline: await load("notes/notes-timeline-render.js"),
    playerActions: await load("notes/notes-player-actions.js"),
    dayRecords: await load("notes/notes-day-records.js"),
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

function openGame(modules, setup = {}, phase = { phaseType: "night", phaseNumber: 1 }) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, ...setup });
  Object.assign(game, phase);
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = "timeline";
  return game;
}

function render(modules) {
  modules.shell.renderNotesPage();
  return modules.app.innerHTML;
}

function button(action, dataset = {}) {
  return { dataset: { notesAction: action, ...dataset }, closest: () => null };
}

function field(attribute, dataset, value, extra = {}) {
  const input = {
    value,
    type: "text",
    dataset,
    ...extra,
    closest: (selector) => (selector === `[${attribute}]` ? input : null),
  };
  return input;
}

// [{ key, title, open, body }] for every phase group, in page order.
function readGroups(html) {
  return html
    .split('<details class="notes-timeline-group"')
    .slice(1)
    .map((chunk) => {
      const body = chunk.slice(0, chunk.indexOf("</details>"));
      return {
        key: body.match(/data-timeline-group="[^:"]+:([^"]+)"/)[1],
        title: body.match(/notes-timeline-group-title">([^<]+)</)[1],
        count: Number(body.match(/notes-timeline-group-count">(\d+) 条/)?.[1] || 0),
        summary: body.slice(0, body.indexOf("</summary>")),
        open: /data-default-open="(true|false)" open>/.test(body),
        body,
      };
    });
}

// The day panel's selects and vote chips, as the page's change handler sees them.
function pickSeat(modules, dayNumber, nominationId, nominationField, value) {
  const select = {
    value,
    type: "select-one",
    dataset: { dayNumber: String(dayNumber), nominationId, nominationField },
    closest: (selector) => (selector === "[data-day-number][data-nomination-id][data-nomination-field]" ? select : null),
  };
  modules.actions.handleNotesFieldChange(select, true);
}

function tickVote(modules, dayNumber, nominationId, seat, checked = true) {
  const chip = {
    type: "checkbox",
    checked,
    value: "on",
    dataset: { dayNumber: String(dayNumber), nominationId, voterSeat: String(seat) },
    closest: (selector) => (selector === "[data-day-number][data-nomination-id][data-voter-seat]" ? chip : null),
  };
  modules.actions.handleNotesFieldChange(chip, true);
}

/** What the buttons at the foot of the page say, over the tabs. */
function readDock(html) {
  const [, actions = ""] = html.match(/<div class="notes-dock-actions">([\s\S]*?)<\/div>/) || [];
  return [...actions.matchAll(/>([^<>]+)<\/button>/g)].map(([, label]) => label);
}

const isRecordOpen = (html) => html.includes('data-notes-sheet="record"');

function entry(id, type, phase, text) {
  return { id, type, phase, text, createdAt: "2026-01-01T00:00:00.000Z" };
}

for (const mode of ["player", "storyteller"]) {
  test(`${mode}: the night has 记一条信息 at the foot and no nomination panel; the day has the panel and 新增提名 too`, async (t) => {
    const modules = await loadFrontend(t);
    const game = openGame(modules, { mode });

    const night = render(modules);
    assert.ok(!night.includes('data-notes-action="add-nomination"'));
    assert.ok(!night.includes("提名、投票与处决"));
    assert.deepEqual(readDock(night), ["记一条信息"]);
    // The phase lives in the bar only: no second 白天/夜晚 + 轮次 control on the tab.
    assert.ok(!night.includes('data-game-field="phaseType"'));
    assert.ok(!night.includes('data-game-field="phaseNumber"'));
    // Nothing recorded yet: one guide instead of two empty boxes.
    assert.ok(night.includes("还没有记录"));
    assert.ok(!night.includes("暂无提名"));
    assert.ok(!night.includes("暂无时间线"));
    // Rendering the night does not create an empty record for the coming day.
    assert.equal(game.dayRecords.length, 0);

    game.phaseType = "day";
    const day = render(modules);
    assert.ok(day.includes('data-notes-action="add-nomination" data-day-number="1"') || /data-notes-action="add-nomination"\s+data-day-number="1"/.test(day));
    assert.ok(day.includes("提名、投票与处决"));
    assert.deepEqual(readDock(day), ["新增提名", "记一条信息"]);
  });
}

test("with no seat picked 记一条信息 offers 信息 / 身份声明 / 死亡 only and records into the current phase", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "night", phaseNumber: 2 });
  assert.deepEqual(
    modules.stateModule.newTimelineTypeOptions.map((option) => option.value),
    ["info", "claim", "death"],
  );

  assert.ok(!isRecordOpen(render(modules)));
  modules.actions.handleNotesAction(button("open-record"));
  const sheet = modules.app.innerHTML;
  assert.ok(isRecordOpen(sheet));
  const values = [...sheet.matchAll(/name="timelineType" value="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(values, ["info", "claim", "death"]);
  assert.ok(sheet.includes("记入 夜晚 2"));

  // Typing is kept without a re-render, and survives one caused by something else.
  const before = modules.app.innerHTML;
  modules.actions.handleNotesFieldChange(field("data-timeline-draft", { timelineDraft: "text" }, "3号说自己是厨师，得到 1"));
  modules.actions.handleNotesFieldChange(
    field("data-timeline-draft", { timelineDraft: "type" }, "claim", { type: "radio", checked: true }),
  );
  assert.equal(modules.app.innerHTML, before, "typing does not re-render the page");
  const rerendered = render(modules);
  assert.ok(rerendered.includes("3号说自己是厨师，得到 1</textarea>"));
  assert.match(rerendered, /value="claim" data-timeline-draft="type" checked/);

  modules.actions.handleNotesAction(button("add-timeline"));
  assert.equal(game.timeline.length, 1);
  assert.deepEqual(
    { type: game.timeline[0].type, phase: game.timeline[0].phase, text: game.timeline[0].text },
    { type: "claim", phase: "夜晚 2", text: "3号说自己是厨师，得到 1" },
  );
  assert.equal(modules.state.notes.ui.menu, "");
  assert.equal(modules.state.notes.ui.timelineDraft.text, "");
  // The next note starts as 信息 again.
  assert.equal(modules.state.notes.ui.timelineDraft.type, "info");
  assert.ok(!isRecordOpen(modules.app.innerHTML));

  // A 提名 / 投票 type can no longer be created, even from a stale draft.
  modules.state.notes.ui.timelineDraft = { type: "nomination", text: "2号提名5号" };
  modules.actions.handleNotesAction(button("add-timeline"));
  assert.equal(game.timeline[0].type, "info");

  // An empty draft writes nothing.
  modules.actions.handleNotesAction(button("add-timeline"));
  assert.equal(game.timeline.length, 2);
});

test("older 提名 / 投票 entries and a backup with timeline and day records load, show and can be deleted", async (t) => {
  const modules = await loadFrontend(t);
  const backup = {
    games: [
      {
        id: "old-game",
        title: "旧对局",
        playerCount: 7,
        phaseType: "night",
        phaseNumber: 2,
        players: Array.from({ length: 7 }, (_, index) => ({ id: `p${index + 1}`, seat: index + 1, status: "alive" })),
        timeline: [
          entry("e-vote", "vote", "白天 1", "4票"),
          entry("e-nom", "nomination", "白天 1", "2号提名5号"),
          entry("e-info", "info", "夜晚 1", "得到 3"),
          entry("e-odd", "claim", "开局前", "自称洗衣妇"),
        ],
        dayRecords: [
          {
            id: "day-1",
            dayNumber: 1,
            nominations: [{ id: "n1", nominatorSeat: "2", nomineeSeat: "5", voterSeats: ["1", "2", "3", "4"] }],
            publicRecordSavedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        autoExecutionApplied: [],
      },
    ],
  };
  assert.equal(modules.notes.importNotesBackup(backup), 1);
  const game = modules.state.notes.games[0];
  modules.state.notes.ui.screen = "game";
  modules.state.notes.ui.activeTab = "timeline";

  assert.deepEqual(game.timeline.map((item) => item.type), ["vote", "nomination", "info", "claim"]);
  assert.equal(game.dayRecords[0].nominations.length, 1);
  assert.equal(game.dayRecords[0].nominations[0].voterSeats.length, 4);

  const html = render(modules);
  const groups = readGroups(html);
  assert.deepEqual(groups.map((group) => group.title), ["第 1 天", "第 1 夜", "其他"]);
  const dayOne = groups[0];
  assert.ok(dayOne.body.includes('timeline-type--vote">投票<'));
  assert.ok(dayOne.body.includes('timeline-type--nomination">提名<'));
  // The saved day-end summary sits in the same day's group, before the free entries.
  assert.ok(dayOne.body.includes("投票与处决"));
  assert.ok(dayOne.body.indexOf("投票与处决") < dayOne.body.indexOf("2号提名5号"));
  assert.ok(dayOne.body.includes('data-notes-action="edit-day-record" data-day-number="1"'));
  assert.equal(dayOne.count, 3);
  // An entry whose phase cannot be read is kept, with its own label.
  assert.ok(groups[2].body.includes("开局前"));

  modules.actions.handleNotesAction(button("delete-timeline", { entryId: "e-nom" }));
  modules.actions.handleNotesAction(button("delete-timeline", { entryId: "e-vote" }));
  assert.deepEqual(game.timeline.map((item) => item.id), ["e-info", "e-odd"]);
  assert.ok(!modules.app.innerHTML.includes('data-entry-id="e-nom"'));
  assert.ok(!modules.app.innerHTML.includes('data-entry-id="e-vote"'));
  // The structured day summary is not a free entry and stays.
  assert.ok(modules.app.innerHTML.includes("投票与处决"));
});

test("groups follow the phase, newest first; the current phase and the one before are open", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "night", phaseNumber: 3 });
  game.timeline = [
    entry("a", "info", "夜晚 3", "n3"),
    entry("b", "info", "白天 2", "d2"),
    entry("c", "death", "夜晚 2", "n2"),
    entry("d", "info", "白天 1", "d1-later"),
    entry("e", "info", "白天 1", "d1-earlier"),
    entry("f", "claim", "夜晚 1", "n1"),
  ];

  let groups = readGroups(render(modules));
  assert.deepEqual(groups.map((group) => group.key), ["night-3", "day-2", "night-2", "day-1", "night-1"]);
  assert.deepEqual(groups.map((group) => group.open), [true, true, false, false, false]);
  assert.ok(groups[0].body.includes("notes-timeline-group-current"));
  // Inside a group the newest entry stays first.
  assert.ok(groups[3].body.indexOf("d1-later") < groups[3].body.indexOf("d1-earlier"));

  // A group the user opened by hand stays open across re-renders; one closed by hand stays closed.
  const fakeDetails = (key, open, defaultOpen) => ({ open, dataset: { timelineGroup: `${game.id}:${key}`, defaultOpen: String(defaultOpen) } });
  const root = { querySelectorAll: () => [fakeDetails("night-1", true, false), fakeDetails("day-2", false, true)] };
  modules.timeline.rememberTimelineGroupState(root);
  modules.actions.handleNotesAction(button("open-record"));
  modules.actions.handleNotesFieldChange(field("data-timeline-draft", { timelineDraft: "text" }, "新的一条"));
  modules.actions.handleNotesAction(button("add-timeline"));
  groups = readGroups(modules.app.innerHTML);
  assert.equal(groups[0].count, 2);
  assert.deepEqual(groups.map((group) => group.open), [true, false, false, false, true]);

  // Moving to the next phase opens the new pair, but the hand-opened group stays as the user left it.
  modules.actions.handleNotesAction(button("advance-phase", { step: "1" }));
  assert.equal(game.phaseType, "day");
  assert.equal(game.phaseNumber, 3);
  groups = readGroups(modules.app.innerHTML);
  // No entries for 白天 3 yet: the latest group is 夜晚 3, which is now the previous phase.
  assert.deepEqual(groups.map((group) => [group.key, group.open]), [
    ["night-3", true],
    ["day-2", false],
    ["night-2", false],
    ["day-1", false],
    ["night-1", true],
  ]);

  // Writing into a group the user had closed opens it, so the new entry is seen.
  modules.timeline.rememberTimelineGroupState({ querySelectorAll: () => [fakeDetails("day-3", false, true)] });
  modules.actions.handleNotesAction(button("open-record"));
  modules.actions.handleNotesFieldChange(field("data-timeline-draft", { timelineDraft: "text" }, "白天第一条"));
  // The page still shows the group closed when the entry is written; that must not stick.
  modules.app.querySelectorAll = (selector) =>
    selector === "details[data-timeline-group]" ? [fakeDetails("day-3", false, true)] : [];
  modules.actions.handleNotesAction(button("add-timeline"));
  delete modules.app.querySelectorAll;
  groups = readGroups(modules.app.innerHTML);
  assert.deepEqual([groups[0].key, groups[0].open], ["day-3", true]);
});

test("ability records sit in their own night or day group", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 2 });
  game.dayRecords = [
    {
      id: "day-2",
      dayNumber: 2,
      nominations: [],
      abilityRecords: [
        { id: "r1", phaseType: "night", order: 5, seat: "3", roleName: "共情者", source: "player", text: "结果 1" },
        { id: "r2", phaseType: "day", order: 1, seat: "4", roleName: "杀手", source: "player", text: "目标 6" },
      ],
    },
  ];
  const groups = readGroups(render(modules));
  const byKey = Object.fromEntries(groups.map((group) => [group.key, group]));
  assert.ok(byKey["night-2"].body.includes("3号 共情者"));
  assert.ok(byKey["day-2"].body.includes("4号 杀手"));
  assert.ok(!byKey["day-2"].body.includes("3号 共情者"));
});

for (const mode of ["player", "storyteller"]) {
  test(`${mode}: a past day's nominations can be filled in or changed at night`, async (t) => {
    const modules = await loadFrontend(t);
    const game = openGame(modules, { mode }, { phaseType: "day", phaseNumber: 1 });

    // Day 1: two nominations and their votes; the summary and the execution follow every edit.
    modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
    modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
    const [first, second] = game.dayRecords[0].nominations;
    pickSeat(modules, 1, first.id, "nominatorSeat", "1");
    pickSeat(modules, 1, first.id, "nomineeSeat", "2");
    ["1", "3", "4", "5"].forEach((seat) => tickVote(modules, 1, first.id, seat));
    pickSeat(modules, 1, second.id, "nominatorSeat", "3");
    pickSeat(modules, 1, second.id, "nomineeSeat", "6");
    tickVote(modules, 1, second.id, "1");
    let groups = readGroups(modules.app.innerHTML);
    assert.deepEqual(groups.map((group) => group.key), ["day-1"]);
    assert.ok(groups[0].body.includes("处决结果：2号（4 票）"));
    assert.ok(!modules.app.innerHTML.includes("保存到白天末尾"));
    assert.equal(game.players[1].status, "executed");

    // Night 2: the panel is gone, but day 1 is reachable from the picker and from its group.
    modules.actions.handleNotesAction(button("advance-phase", { step: "1" }));
    assert.equal(game.phaseType, "night");
    assert.equal(game.phaseNumber, 2);
    let html = modules.app.innerHTML;
    assert.ok(!html.includes('id="notesDayRecordPanel"'));
    const chip = html.match(/<button type="button" class="notes-phase-chip"[^>]*data-notes-action="edit-day-record" data-day-number="1"[^>]*>白天 1<\/button>/)?.[0];
    assert.match(chip, /aria-pressed="false" aria-label="补记或修改白天 1的提名与处决（2 次提名）"/);
    groups = readGroups(html);
    assert.ok(groups.find((group) => group.key === "day-1").body.includes('data-notes-action="edit-day-record" data-day-number="1"'));

    modules.actions.handleNotesAction(button("edit-day-record", { dayNumber: "1" }));
    html = modules.app.innerHTML;
    assert.ok(html.includes("第 1 天公开行动（补记）"));
    assert.ok(html.includes('data-notes-action="close-day-record-editor"'));
    assert.match(html, /data-day-number="1"[^>]*aria-pressed="true"[^>]*>白天 1</);
    // 新增提名 at the foot is for the day on the page.
    assert.match(html, /<div class="notes-dock-actions"><button[^>]*data-notes-action="add-nomination" data-day-number="1"/);
    assert.ok(html.includes(`data-nomination-id="${second.id}"`));

    // Change the second nomination to outvote the first (through the vote chips): seat 6 is executed
    // instead of seat 2.
    for (const seat of ["2", "3", "4", "5"]) {
      tickVote(modules, 1, second.id, seat);
    }
    assert.deepEqual(game.dayRecords[0].nominations[1].voterSeats, ["1", "2", "3", "4", "5"]);
    // No save step: the change is already in the summary and in the players' status.
    assert.equal(game.players[5].status, "executed");
    assert.equal(game.players[1].status, "alive");
    groups = readGroups(modules.app.innerHTML);
    assert.ok(groups.find((group) => group.key === "day-1").body.includes("处决结果：6号（5 票）"));

    modules.actions.handleNotesAction(button("close-day-record-editor"));
    assert.deepEqual(readDock(modules.app.innerHTML), ["记一条信息"]);

    // Changing the phase closes a past-day editor left open.
    modules.actions.handleNotesAction(button("edit-day-record", { dayNumber: "1" }));
    assert.equal(modules.state.notes.ui.timelineEditDay, 1);
    modules.actions.handleNotesAction(button("advance-phase", { step: "1" }));
    assert.equal(modules.state.notes.ui.timelineEditDay, 0);
    assert.ok(modules.app.innerHTML.includes("第 2 天公开行动<"));
  });
}

test("entries written by other pages land in the group of the phase they were written in", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 2 });
  game.timeline = [entry("old", "info", "夜晚 1", "first night")];
  // Closing the player sheet after a change writes one "更新" info entry stamped with the current phase.
  const player = game.players[1];
  modules.playerActions.beginPlayerEdit(player.id);
  player.status = "night-dead";
  assert.equal(modules.playerActions.finishPlayerEdit(), true);
  assert.equal(game.timeline[0].type, "info");
  assert.equal(game.timeline[0].phase, "白天 2");
  const groups = readGroups(render(modules));
  assert.deepEqual(groups.map((group) => group.key), ["day-2", "night-1"]);
  assert.ok(groups[0].body.includes("更新"));
  assert.ok(groups[0].open);
});

test("记一条信息, its draft and the past-day editor do not follow the user into another game", async (t) => {
  const modules = await loadFrontend(t);
  const first = openGame(modules, {}, { phaseType: "night", phaseNumber: 3 });
  const second = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 });
  Object.assign(second, { phaseType: "night", phaseNumber: 3 });
  modules.state.notes.games.push(second);

  modules.actions.handleNotesAction(button("open-record"));
  modules.actions.handleNotesFieldChange(field("data-timeline-draft", { timelineDraft: "text" }, "只属于第一局"));
  modules.state.notes.ui.timelineEditDay = 1;

  modules.actions.handleNotesAction(button("open-game", { gameId: second.id }));
  assert.equal(modules.state.notes.activeGameId, second.id);
  modules.state.notes.ui.activeTab = "timeline";
  const html = render(modules);
  assert.ok(!isRecordOpen(html));
  assert.ok(!html.includes("只属于第一局"));
  assert.ok(!html.includes('id="notesDayRecordPanel"'));
  modules.actions.handleNotesAction(button("add-timeline"));
  assert.equal(second.timeline.length, 0);
  assert.equal(first.timeline.length, 0);
});

test("switching tabs closes the sheet but keeps what was typed", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules);
  modules.actions.handleNotesAction(button("open-record"));
  modules.actions.handleNotesFieldChange(field("data-timeline-draft", { timelineDraft: "text" }, "写了一半"));
  modules.actions.handleNotesAction(button("switch-tab", { tab: "players" }));
  modules.actions.handleNotesAction(button("switch-tab", { tab: "timeline" }));
  assert.ok(!isRecordOpen(modules.app.innerHTML));
  modules.actions.handleNotesAction(button("open-record"));
  assert.ok(modules.app.innerHTML.includes("写了一半</textarea>"));
});

test("a later day being edited stays open when its last nomination is deleted", async (t) => {
  const modules = await loadFrontend(t);
  // Stepped back to night 2 after nominations were started on day 3.
  const game = openGame(modules, {}, { phaseType: "night", phaseNumber: 2 });
  modules.actions.handleNotesAction(button("edit-day-record", { dayNumber: "1" }));
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "3" }));
  modules.actions.handleNotesAction(button("edit-day-record", { dayNumber: "3" }));
  assert.ok(modules.app.innerHTML.includes("第 3 天公开行动（补记）"));
  const nominationId = game.dayRecords.find((record) => record.dayNumber === 3).nominations[0].id;
  modules.actions.handleNotesAction(button("delete-nomination", { dayNumber: "3", nominationId }));
  assert.ok(modules.app.innerHTML.includes("第 3 天公开行动（补记）"));
  // Once closed, an empty later day leaves the row of phases.
  modules.actions.handleNotesAction(button("close-day-record-editor"));
  const phases = modules.app.innerHTML.match(/<div class="notes-phase-strip"[\s\S]*?<\/div>/)[0];
  assert.deepEqual([...phases.matchAll(/>([^<>]+)<\/button>/g)].map(([, label]) => label), ["白天 1", "夜晚 2"]);
});

test("entries with a hand-typed phase show in an open 其他 group; 夜晚 0 counts as night 1", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 4 });
  game.timeline = [entry("a", "info", "未标记阶段", "很早的一条"), entry("b", "info", "夜晚 0", "零")];
  const groups = readGroups(render(modules));
  assert.deepEqual(groups.map((group) => [group.key, group.open]), [["night-1", false], ["other", true]]);
});

// --- Phase picker (bar) -------------------------------------------------------------------------

function recordDayOne(modules, game) {
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
  const [nomination] = game.dayRecords.find((record) => record.dayNumber === 1).nominations;
  pickSeat(modules, 1, nomination.id, "nominatorSeat", "1");
  pickSeat(modules, 1, nomination.id, "nomineeSeat", "2");
  ["1", "3", "4", "5"].forEach((seat) => tickVote(modules, 1, nomination.id, seat));
}

function snapshot(game) {
  return JSON.parse(
    JSON.stringify({
      phaseType: game.phaseType,
      phaseNumber: game.phaseNumber,
      players: game.players.map((player) => ({ status: player.status, death: player.death, newRoleFirstNight: player.newRoleFirstNight })),
      // Rendering the 时间线 tab during a day creates that day's (empty) record; stepping through days
      // with the tab open leaves such records behind, a jump does not. They hold nothing, so skip them.
      dayRecords: game.dayRecords.filter(
        (record) => record.nominations.length || record.publicRecordSavedAt || record.abilityRecords.length || record.executionOverride,
      ),
      autoExecutionApplied: game.autoExecutionApplied,
      timeline: game.timeline.map((item) => [item.phase, item.text]),
    }),
  );
}

function setPhase(modules, phaseType, phaseNumber) {
  modules.actions.handleNotesAction(button("set-phase", { phaseType, phaseNumber: String(phaseNumber) }));
}

/** 「存活 6 / 7」 over the seats. */
function readAlive(modules) {
  modules.state.notes.ui.activeTab = "players";
  const [, alive] = render(modules).match(/<p class="notes-seat-counts"><strong>存活 ([^，<]+)，<\/strong>/);
  modules.state.notes.ui.activeTab = "timeline";
  render(modules);
  return alive;
}

for (const mode of ["player", "storyteller"]) {
  test(`${mode}: the phase in the bar opens a picker; picking a phase jumps there and closes it`, async (t) => {
    const modules = await loadFrontend(t);
    const game = openGame(modules, { mode });
    let html = render(modules);
    assert.match(html, /data-notes-action="open-phase-picker"\s+data-sheet-trigger="phase-picker"/);
    assert.ok(!html.includes('data-notes-sheet="phase-picker"'));

    modules.actions.handleNotesAction(button("open-phase-picker"));
    html = modules.app.innerHTML;
    assert.ok(html.includes('data-notes-sheet="phase-picker"'));
    assert.match(html, /data-phase-type="night"\s+data-phase-number="1"\s+aria-current="true" data-sheet-autofocus/);
    assert.match(html, /data-phase-type="day"\s+data-phase-number="3"/);

    setPhase(modules, "night", 4);
    assert.equal(game.phaseType, "night");
    assert.equal(game.phaseNumber, 4);
    html = modules.app.innerHTML;
    assert.ok(!html.includes('data-notes-sheet="phase-picker"'));
    assert.match(html, /data-notes-action="open-phase-picker"[^>]*>夜晚 4<\/button>/);

    // Something noted right after the jump goes into the new phase.
    modules.actions.handleNotesAction(button("switch-tab", { tab: "timeline" }));
    modules.actions.handleNotesAction(button("open-record"));
    modules.actions.handleNotesFieldChange(field("data-timeline-draft", { timelineDraft: "text" }, "跳过来之后记的"));
    modules.actions.handleNotesAction(button("add-timeline"));
    assert.equal(game.timeline[0].phase, "夜晚 4");
  });
}

test("jumping straight to a later phase ends up the same as stepping there with +", async (t) => {
  const modules = await loadFrontend(t);
  const stepped = openGame(modules, {}, { phaseType: "night", phaseNumber: 1 });
  stepped.players[3].newRoleFirstNight = true;
  stepped.timeline = [entry("n1", "info", "夜晚 1", "first night")];
  modules.actions.handleNotesAction(button("advance-phase", { step: "1" }));
  recordDayOne(modules, stepped);
  // Set again after day 1: the jump below must clear it the way the steps do.
  stepped.players[3].newRoleFirstNight = true;
  const jumped = JSON.parse(JSON.stringify(stepped));
  jumped.id = `${stepped.id}-copy`;

  for (let step = 0; step < 5; step += 1) {
    modules.actions.handleNotesAction(button("advance-phase", { step: "1" }));
  }
  const steppedAlive = readAlive(modules);

  modules.state.notes.games = [jumped];
  modules.state.notes.activeGameId = jumped.id;
  setPhase(modules, "night", 4);
  const jumpedAlive = readAlive(modules);

  assert.deepEqual(snapshot(jumped), snapshot(stepped));
  assert.equal(jumped.phaseType, "night");
  assert.equal(jumped.phaseNumber, 4);
  assert.equal(jumped.players[3].newRoleFirstNight, false);
  assert.equal(jumped.players[1].status, "executed");
  assert.equal(jumpedAlive, steppedAlive);
  assert.equal(jumpedAlive, "6 / 7");

  // The top of 时间线 and the open group follow the new phase.
  const html = modules.app.innerHTML;
  assert.deepEqual(readDock(html), ["记一条信息"]);
  assert.ok(!html.includes('id="notesDayRecordPanel"'));
  modules.actions.handleNotesAction(button("open-record"));
  assert.ok(modules.app.innerHTML.includes("记入 夜晚 4"));
});

test("jumping back keeps the timeline, day records and deaths; jumping forward again changes nothing", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  game.timeline = [entry("n1", "info", "夜晚 1", "first night")];
  recordDayOne(modules, game);
  setPhase(modules, "night", 4);
  modules.actions.handleNotesAction(button("open-record"));
  modules.actions.handleNotesFieldChange(field("data-timeline-draft", { timelineDraft: "text" }, "第四夜"));
  modules.actions.handleNotesAction(button("add-timeline"));
  const atNightFour = snapshot(game);

  modules.state.notes.ui.timelineEditDay = 1;
  setPhase(modules, "day", 1);
  assert.equal(game.phaseType, "day");
  assert.equal(game.phaseNumber, 1);
  assert.equal(modules.state.notes.ui.timelineEditDay, 0);
  const back = snapshot(game);
  assert.deepEqual(back.timeline, atNightFour.timeline);
  assert.deepEqual(back.dayRecords, atNightFour.dayRecords);
  assert.deepEqual(back.players, atNightFour.players);
  assert.deepEqual(back.autoExecutionApplied, atNightFour.autoExecutionApplied);
  assert.equal(game.players[1].status, "executed");

  // Day 1's panel is back on top with its saved nomination; later groups are still listed.
  const html = modules.app.innerHTML;
  assert.ok(html.includes("第 1 天公开行动"));
  assert.ok(html.includes("改动自动保存"));
  const groups = readGroups(html);
  assert.deepEqual(groups.map((group) => group.key), ["night-4", "day-1", "night-1"]);
  assert.ok(groups.find((group) => group.key === "day-1").open);

  setPhase(modules, "night", 4);
  assert.deepEqual(snapshot(game), atNightFour);
});

test("a picked phase outside the game's range is brought into it", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 3 });
  const cases = [
    [["night", "0"], ["night", 1]],
    [["day", "-4"], ["day", 1]],
    [["night", "abc"], ["night", 1]],
    [["day", "500"], ["day", 99]],
    [["dusk", "2"], ["day", 2]],
  ];
  for (const [[phaseType, phaseNumber], expected] of cases) {
    setPhase(modules, phaseType, phaseNumber);
    assert.deepEqual([game.phaseType, game.phaseNumber], expected, `${phaseType} ${phaseNumber}`);
  }
});

test("the picker lists rounds past the current one and past recorded days; 更多轮次 adds more", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "night", phaseNumber: 6 });
  game.dayRecords = [{ id: "d9", dayNumber: 9, nominations: [], abilityRecords: [] }];
  modules.actions.handleNotesAction(button("open-phase-picker"));
  let html = modules.app.innerHTML;
  assert.ok(html.includes("第 10 轮"));
  assert.ok(!html.includes("第 11 轮"));
  modules.actions.handleNotesAction(button("more-phase-rounds"));
  html = modules.app.innerHTML;
  assert.ok(html.includes("第 16 轮"));
  modules.actions.handleNotesAction(button("close-phase-picker"));
  assert.ok(!modules.app.innerHTML.includes('data-notes-sheet="phase-picker"'));
  assert.equal(game.phaseNumber, 6);
});

test("leaving the tab or the game closes the phase picker", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules);
  modules.actions.handleNotesAction(button("open-phase-picker"));
  modules.actions.handleNotesAction(button("switch-tab", { tab: "players" }));
  assert.ok(!modules.app.innerHTML.includes('data-notes-sheet="phase-picker"'));
  modules.actions.handleNotesAction(button("open-phase-picker"));
  modules.actions.handleNotesAction(button("go-home"));
  assert.equal(modules.state.notes.ui.phasePickerOpen, false);
});

// --- Compact nomination cards -----------------------------------------------------------------------

// { id: { expanded, html } } for every nomination card of the day panel, in page order.
function readNominationCards(html) {
  return html
    .split('<article class="notes-nomination-row')
    .slice(1)
    .map((chunk) => {
      const body = chunk.slice(0, chunk.indexOf("</article>"));
      return {
        id: body.match(/data-nomination-id="([^"]+)"/)[1],
        collapsed: body.startsWith(' is-collapsed"'),
        toggle: body.match(/aria-expanded="(true|false)"/)?.[1] || "",
        hasSelects: body.includes('data-nomination-field="nomineeSeat"'),
        hasVotes: body.includes("data-voter-seat="),
        hasDelete: body.includes('data-notes-action="delete-nomination"'),
        body,
      };
    });
}

function dayOneNominations(game) {
  return game.dayRecords.find((record) => record.dayNumber === 1).nominations;
}

test("a filled-in nomination folds to one line; one without a nominee stays open", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
  const [first, second] = dayOneNominations(game);
  Object.assign(first, { nominatorSeat: "3", nomineeSeat: "5", voterSeats: ["1", "2", "4", "6", "7"] });
  second.nominatorSeat = "2";

  const [folded, open] = readNominationCards(render(modules));
  assert.equal(folded.id, first.id);
  assert.ok(folded.collapsed);
  assert.equal(folded.toggle, "false");
  assert.ok(!folded.hasSelects && !folded.hasVotes && !folded.hasDelete);
  assert.ok(folded.body.includes('data-notes-action="toggle-nomination"'));
  assert.ok(folded.body.includes("3号 → 5号"));
  assert.ok(folded.body.includes("5 票"));

  assert.equal(open.id, second.id);
  assert.ok(!open.collapsed);
  assert.equal(open.toggle, "");
  assert.ok(open.hasSelects && open.hasVotes && open.hasDelete);
  assert.ok(open.body.includes("待选被提名人"));
});

test("新增提名 is at the foot of the screen, once; in a column of its own it comes after the nominations and before the execution", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  const countAdds = (html) => html.split('data-notes-action="add-nomination"').length - 1;
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
  assert.equal(countAdds(modules.app.innerHTML), 1);
  assert.deepEqual(readDock(modules.app.innerHTML), ["新增提名", "记一条信息"]);
  assert.equal(dayOneNominations(game).length, 1);

  const column = modules.timeline.renderTimelineTab(game, { hasDock: false });
  const add = column.indexOf('data-notes-action="add-nomination"');
  assert.equal(countAdds(column), 1);
  assert.ok(column.lastIndexOf("notes-nomination-row") < add && add < column.indexOf("notes-execution-control"));

  // 收起 stays in the header of a past day.
  game.phaseType = "night";
  modules.actions.handleNotesAction(button("edit-day-record", { dayNumber: "1" }));
  const html = modules.app.innerHTML;
  const header = html.slice(html.indexOf("notes-day-record-header"), html.indexOf("notes-nomination-list"));
  assert.ok(header.includes('data-notes-action="close-day-record-editor"'));
  assert.ok(!header.includes('data-notes-action="add-nomination"'));
});

test("the nomination being filled in stays open across re-renders until folded or the next one is added", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
  const [first] = dayOneNominations(game);
  assert.ok(!readNominationCards(modules.app.innerHTML)[0].collapsed);

  // Picking the nominee completes it, but it does not fold under the user's finger.
  pickSeat(modules, 1, first.id, "nominatorSeat", "3");
  pickSeat(modules, 1, first.id, "nomineeSeat", "5");
  let [card] = readNominationCards(modules.app.innerHTML);
  assert.ok(!card.collapsed && card.hasVotes);
  assert.equal(card.toggle, "true");
  tickVote(modules, 1, first.id, 2);
  tickVote(modules, 1, first.id, 4);
  [card] = readNominationCards(render(modules));
  assert.ok(!card.collapsed && card.body.includes("2 票"));
  assert.ok(card.body.includes(`data-focus-key="vote:${first.id}:4"`));

  // Folding by hand sticks across renders, and so does opening it again.
  modules.actions.handleNotesAction(button("toggle-nomination", { dayNumber: "1", nominationId: first.id }));
  assert.ok(readNominationCards(render(modules))[0].collapsed);
  modules.actions.handleNotesAction(button("toggle-nomination", { dayNumber: "1", nominationId: first.id }));
  [card] = readNominationCards(render(modules));
  assert.ok(!card.collapsed && card.hasSelects);
  assert.ok(card.body.includes(`aria-controls="nomination-body-${first.id}"`));
  assert.ok(card.body.includes(`id="nomination-body-${first.id}"`));

  // Adding the next nomination folds the finished one; the new one is open.
  modules.actions.handleNotesAction(button("add-nomination", { dayNumber: "1" }));
  const cards = readNominationCards(modules.app.innerHTML);
  assert.deepEqual(cards.map((item) => item.collapsed), [true, false]);

  // The open/folded state is page-session only: the saved game has no trace of it.
  modules.notes.flushNotesState();
  const saved = JSON.stringify(readStoredNotes(modules.storage, modules.stateModule.notesStorageKey));
  assert.ok(!saved.includes("nominationExpanded"));
  assert.ok(!Object.keys(dayOneNominations(game)[0]).some((key) => /expand|open/i.test(key)));
});

// --- Vote status on the nomination cards -------------------------------------------------------------

function seats(count, from = 1) {
  return Array.from({ length: count }, (_, index) => String(from + index));
}

// Sets day 1's nominations as [nominee, voteCount] pairs (nominator 1号, ids n1, n2 ...).
function setNominations(modules, game, list) {
  const record = modules.dayRecords.getDayRecord(game, 1, true);
  record.nominations = list.map(([nomineeSeat, votes], index) => ({
    ...modules.dayRecords.createNominationRecord(),
    id: `n${index + 1}`,
    nominatorSeat: "1",
    nomineeSeat,
    voterSeats: Array.isArray(votes) ? votes : seats(votes),
  }));
  return record;
}

// Each card's toggle button: its words (what a screen reader reads as its name) and status markers.
function readTallies(html) {
  return readNominationCards(html).map((card) => {
    const start = card.body.indexOf('class="notes-nomination-toggle"');
    const button = start >= 0 ? card.body.slice(start, card.body.indexOf("</button>", start)) : "";
    const words = button.replace(/^[^>]*>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return {
      id: card.id,
      words,
      tally: words.match(/\d+ 票 \/ 需 \d+/)?.[0] || "",
      status: card.body.match(/notes-nomination-status is-([\w-]+)/)?.[1] || "",
      overruled: card.body.includes("is-overruled"),
      manual: card.body.match(/notes-nomination-manual">([^<]+)</)?.[1] || "",
      collapsed: card.collapsed,
      body: card.body,
    };
  });
}

function today(modules, game) {
  return modules.dayRecords.getDayRecord(game, 1);
}

function statusesOf(modules) {
  return readTallies(render(modules)).map((card) => card.status);
}

test("each folded nomination shows its votes against the threshold and a worded status", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  // 7 alive: 4 votes to go on the block.
  setNominations(modules, game, [["5", 3], ["3", 5], ["2", 4]]);

  const cards = readTallies(render(modules));
  assert.deepEqual(
    cards.map((card) => [card.tally, card.status]),
    [["3 票 / 需 4", "below"], ["5 票 / 需 4", "leading"], ["4 票 / 需 4", "surpassed"]],
  );
  assert.ok(cards.every((card) => card.collapsed));
  // The status is in the button's words, not only its colour.
  assert.ok(cards[0].words.includes("未过半"));
  assert.ok(cards[1].words.includes("3号") && cards[1].words.includes("上处决台"));
  assert.ok(cards[2].words.includes("已被超过"));
  assert.ok(cards.every((card) => !card.manual && !card.overruled));
  // The execution block below is still there, and agrees.
  assert.ok(modules.app.innerHTML.includes("<strong>3号（5 票）</strong>"));
});

test("the open card's head shows the same status as the folded line", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  setNominations(modules, game, [["5", 5]]);
  modules.actions.handleNotesAction(button("toggle-nomination", { dayNumber: "1", nominationId: "n1" }));
  const [card] = readTallies(render(modules));
  assert.ok(!card.collapsed && card.body.includes('data-notes-action="delete-nomination"'));
  assert.equal(card.tally, "5 票 / 需 4");
  assert.equal(card.status, "leading");
});

test("two different nominees level on top are 平票; one ahead of the tie leads alone", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  const record = setNominations(modules, game, [["5", 4], ["3", 4], ["2", 2]]);
  assert.deepEqual(statusesOf(modules), ["tied", "tied", "below"]);
  assert.equal(modules.dayRecords.resolveAutomaticDayExecution(game, record).tied, true);
  assert.ok(modules.app.innerHTML.includes("平票（4 票），无人处决"));

  today(modules, game).nominations[2].voterSeats = seats(5);
  assert.deepEqual(statusesOf(modules), ["surpassed", "surpassed", "leading"]);
});

test("the same player nominated twice with the same top count is no tie", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  const record = setNominations(modules, game, [["5", 4], ["5", 4]]);
  // Only the nomination the execution picks (the first) put them on the block; the other is 同一人.
  assert.deepEqual(statusesOf(modules), ["leading", "same-nominee"]);
  assert.equal(modules.dayRecords.resolveAutomaticDayExecution(game, record).seat, "5");
  assert.equal(modules.dayRecords.resolveAutomaticDayExecution(game, record).nominationId, "n1");

  // A different nominee level with them makes it a tie for all three.
  const day = today(modules, game);
  day.nominations.push({ ...day.nominations[0], id: "n3", nomineeSeat: "3" });
  assert.deepEqual(statusesOf(modules), ["tied", "tied", "tied"]);

  // The same player again with more votes: the earlier nomination of them is behind.
  const again = today(modules, game);
  again.nominations = [again.nominations[0], { ...again.nominations[1], voterSeats: seats(6) }];
  assert.deepEqual(statusesOf(modules), ["surpassed", "leading"]);
});

test("a hand-set alive count moves the threshold on the cards", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  setNominations(modules, game, [["5", 2]]);
  assert.deepEqual(readTallies(render(modules)).map((card) => [card.tally, card.status]), [["2 票 / 需 4", "below"]]);

  today(modules, game).aliveCount = 3;
  assert.equal(modules.dayRecords.getDayExecutionThreshold(game, 1, today(modules, game)), 2);
  assert.deepEqual(readTallies(render(modules)).map((card) => [card.tally, card.status]), [["2 票 / 需 2", "leading"]]);
});

test("with the execution changed by hand the cards still follow the votes and say it was changed", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  setNominations(modules, game, [["5", 5], ["3", 4], ["2", 1]]);

  today(modules, game).executionOverride = "none";
  let cards = readTallies(render(modules));
  assert.deepEqual(cards.map((card) => card.status), ["leading", "surpassed", "below"]);
  assert.ok(cards[0].overruled);
  assert.equal(cards[0].manual, "已手动更改");
  assert.ok(cards[0].words.includes("已手动更改"));
  assert.ok(cards.slice(1).every((card) => !card.overruled && !card.manual));

  today(modules, game).executionOverride = "3";
  cards = readTallies(render(modules));
  assert.deepEqual(cards.map((card) => card.status), ["leading", "surpassed", "below"]);
  assert.equal(cards[0].manual, "已手动更改");
  assert.equal(cards[1].manual, "手动处决");
  assert.ok(!cards[1].overruled);

  // Executing by hand the player the votes would have executed anyway: nothing is struck out.
  today(modules, game).executionOverride = "5";
  cards = readTallies(render(modules));
  assert.ok(!cards[0].overruled);
  assert.equal(cards[0].manual, "手动处决");

  // A tie broken by hand is struck out too...
  setNominations(modules, game, [["5", 4], ["3", 4]]).executionOverride = "2";
  cards = readTallies(render(modules));
  assert.deepEqual(cards.map((card) => [card.status, card.overruled, card.manual]), [
    ["tied", true, "已手动更改"],
    ["tied", true, "已手动更改"],
  ]);

  // ...but 无人处决 after a tie is what the votes gave anyway: nothing changed, nothing is struck out.
  today(modules, game).executionOverride = "none";
  cards = readTallies(render(modules));
  assert.deepEqual(cards.map((card) => [card.status, card.overruled, card.manual]), [
    ["tied", false, ""],
    ["tied", false, ""],
  ]);
});

test("a nomination without a nominee shows no vote status", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  const record = setNominations(modules, game, [["", 6], ["3", 4]]);
  const [pending, filled] = readTallies(render(modules));
  assert.ok(pending.body.includes("待选被提名人"));
  assert.equal(pending.status, "");
  assert.ok(!pending.body.includes("需 4"));
  assert.equal(filled.status, "leading");
  assert.ok(!modules.dayRecords.getNominationVoteStatuses(game, record).has("n1"));
});

test("nomination statuses agree with the automatic execution for many random days", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, {}, { phaseType: "day", phaseNumber: 1 });
  const { getNominationVoteStatuses, resolveAutomaticDayExecution } = modules.dayRecords;
  let seed = 7;
  const random = (max) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor(seed / 65536) % max;
  };

  for (let round = 0; round < 300; round += 1) {
    const record = setNominations(
      modules,
      game,
      Array.from({ length: 1 + random(4) }, () => [String(1 + random(4)), 1 + random(7)]),
    );
    record.aliveCount = random(2) ? 3 + random(5) : null;
    const auto = resolveAutomaticDayExecution(game, record);
    const statuses = getNominationVoteStatuses(game, record);
    const withStatus = (name) => record.nominations.filter((nomination) => statuses.get(nomination.id).status === name);
    const leading = withStatus("leading");

    assert.equal(new Set(leading.map((nomination) => nomination.nomineeSeat)).size, auto.seat ? 1 : 0);
    if (auto.seat) {
      assert.equal(leading[0].nomineeSeat, auto.seat);
      assert.ok(leading.some((nomination) => nomination.id === auto.nominationId));
    }
    assert.equal(withStatus("tied").length > 0, auto.tied);
    record.nominations.forEach((nomination) => {
      const status = statuses.get(nomination.id);
      assert.equal(status.threshold, auto.threshold);
      assert.equal(status.status === "below", nomination.voterSeats.length < auto.threshold);
    });
  }
});
