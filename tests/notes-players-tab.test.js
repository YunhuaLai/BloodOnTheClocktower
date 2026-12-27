const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { readStoredNotes } = require("./fixtures/stored-notes.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// 总览 and 玩家 merged into one 玩家 tab: list (default) / roundtable views, one player sheet, edits saved as made.

async function loadFrontend(t, storage = new Map()) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-players-tab-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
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
  const stateModule = await load("state.js");
  const modules = {
    app: appStub,
    storage,
    stateModule,
    state: stateModule.state,
    notes: await load("notes-state.js"),
    chats: await load("notes/notes-conversations.js"),
    review: await load("notes/notes-review.js"),
    replay: await load("notes/notes-replay.js"),
    shell: await load("notes/notes-shell.js"),
    actions: await load("notes-actions.js"),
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

function openGame(modules, tab = "players", setup = {}) {
  const { notes, state } = modules;
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, ...setup });
  state.notes.games = [game];
  state.notes.activeGameId = game.id;
  state.notes.ui.screen = "game";
  state.notes.ui.activeTab = tab;
  return game;
}

function button(action, dataset = {}) {
  return { dataset: { notesAction: action, ...dataset }, closest: () => null };
}

function playerInput(playerId, field, value) {
  const input = {
    value,
    type: "text",
    dataset: { playerId, field },
    closest: (selector) => (selector === "[data-player-id][data-field]" ? input : null),
  };
  return input;
}

function savedGame(modules) {
  modules.notes.flushNotesState();
  const saved = readStoredNotes(modules.storage, modules.stateModule.notesStorageKey);
  return saved.games.find((item) => item.id === modules.state.notes.activeGameId);
}

function tabValues(html) {
  return [...html.matchAll(/data-notes-action="switch-tab"\s+data-tab="([^"]+)"/g)].map((match) => match[1]);
}

function updateEntries(game) {
  return game.timeline.filter((entry) => entry.text.includes(" 更新："));
}

test("player games have three tabs: 玩家 / 时间线 / 推理", async (t) => {
  const modules = await loadFrontend(t);
  assert.deepEqual(modules.stateModule.noteTabOptions.map((tab) => tab.value), ["players", "timeline", "deduction"]);
  openGame(modules);
  modules.shell.renderNotesPage();
  assert.deepEqual(tabValues(modules.app.innerHTML), ["players", "timeline", "deduction"]);
  assert.ok(!modules.app.innerHTML.includes("notes-tabbar--"), "one grid rule shares the width for any tab count");
});

test("an old activeTab of overview lands on the 玩家 tab in the list view", async (t) => {
  const modules = await loadFrontend(t);
  openGame(modules, "overview");
  modules.shell.renderNotesPage();
  const html = modules.app.innerHTML;
  assert.equal(modules.state.notes.ui.activeTab, "players");
  assert.ok(html.includes("notes-seat-list"), "list rows render");
  assert.ok(!html.includes("notes-ring"));
  assert.match(html, /class="notes-tab active"[^>]*data-tab="players"/);
  assert.match(html, /data-view="list"[^>]*aria-pressed="true"/);
  assert.match(html, /data-view="table"[^>]*aria-pressed="false"/);

  // A tab switch without a target, or one still saying overview, goes to the same place.
  modules.actions.handleNotesAction(button("switch-tab", { tab: "overview" }));
  assert.equal(modules.state.notes.ui.activeTab, "players");
  modules.actions.handleNotesAction(button("switch-tab"));
  assert.equal(modules.state.notes.ui.activeTab, "players");
});

test("the view preference defaults to list, is saved apart from game data and survives a reload", async (t) => {
  const storage = new Map();
  const first = await loadFrontend(t, storage);
  assert.equal(first.state.notes.ui.playerView, "list");
  openGame(first);
  first.actions.handleNotesAction(button("set-player-view", { view: "table" }));
  assert.equal(first.state.notes.ui.playerView, "table");
  assert.ok(first.app.innerHTML.includes("notes-ring"));
  assert.ok(!first.app.innerHTML.includes("notes-seat-list"));
  assert.deepEqual(JSON.parse(storage.get(first.stateModule.notesUiPrefsStorageKey)), { playerView: "table" });
  first.notes.saveNotesState({ immediate: true });
  const savedData = readStoredNotes(storage, first.stateModule.notesStorageKey);
  assert.equal(savedData.ui, undefined, "the storage record does not serialize the UI state");
  assert.equal(savedData.drafts.playerView, undefined);
  assert.equal(savedData.games[0].playerView, undefined);

  const second = await loadFrontend(t, storage);
  assert.equal(second.state.notes.ui.playerView, "table");
  assert.equal(second.state.notes.ui.activeTab, "players");

  storage.set(first.stateModule.notesUiPrefsStorageKey, '{"playerView":"grid"}');
  const third = await loadFrontend(t, storage);
  assert.equal(third.state.notes.ui.playerView, "list", "unknown values fall back to list");

  storage.set(first.stateModule.notesUiPrefsStorageKey, "not json");
  const fourth = await loadFrontend(t, storage);
  assert.equal(fourth.state.notes.ui.playerView, "list");
});

test("list view edits are saved straight away without touching the timeline", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const player = game.players[1];
  modules.shell.renderNotesPage();

  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "status" }));
  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "alignment" }));
  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "condition" }));
  modules.actions.handleNotesFieldChange(playerInput(player.id, "claim", "洗衣妇"));

  assert.equal(player.status, "night-dead");
  assert.equal(player.alignment, "good");
  assert.equal(player.condition, "sober");
  assert.equal(player.claim, "洗衣妇");
  const stored = savedGame(modules).players[1];
  assert.equal(stored.status, "night-dead");
  assert.equal(stored.alignment, "good");
  assert.equal(stored.claim, "洗衣妇");
  assert.equal(updateEntries(game).length, 0, "row edits never wrote the timeline");
});

test("both views open the same sheet, with no 保存 / 取消, and its edits are saved straight away", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const [listPlayer, tablePlayer] = [game.players[2], game.players[4]];

  modules.shell.renderNotesPage();
  const listButton = modules.app.innerHTML.match(
    new RegExp(`<button[^>]*data-notes-action="open-player"[^>]*data-player-id="${listPlayer.id}"`),
  );
  assert.ok(listButton, "list rows open the sheet");
  modules.actions.handleNotesAction(button("open-player", { playerId: listPlayer.id }));
  let html = modules.app.innerHTML;
  assert.ok(html.includes("notes-seat-list"), "the list stays behind the sheet");
  assert.match(html, new RegExp(`data-scroll-key="player-sheet:${listPlayer.id}"`));
  for (const action of ["save-player", "discard-player"]) {
    assert.ok(!html.includes(`data-notes-action="${action}"`), `no ${action} button`);
  }
  assert.ok(!html.includes("notes-savebar"));
  assert.match(html, /data-notes-action="close-player-sheet"[^>]*>完成</);
  // Union of the old 总览 inline editor and the 玩家 sheet (获得能力 shows for roles that can gain one).
  const sheet = html.slice(html.indexOf('class="notes-sheet notes-player-sheet"'));
  for (const field of ["name", "claim", "extraInfo", "status", "alignment", "condition"]) {
    assert.ok(sheet.includes(`data-field="${field}"`), `sheet has ${field}`);
  }
  for (const text of ["技能记录", "快速标签", "身份候选", 'data-notes-action="toggle-tag"']) {
    assert.ok(sheet.includes(text), `sheet has ${text}`);
  }

  modules.actions.handleNotesFieldChange(playerInput(listPlayer.id, "extraInfo", "首夜报 3/8"));
  modules.actions.handleNotesAction(button("toggle-tag", { playerId: listPlayer.id, tag: modules.stateModule.noteTagOptions[0].value }));
  assert.equal(listPlayer.extraInfo, "首夜报 3/8");
  assert.deepEqual(listPlayer.tags, [modules.stateModule.noteTagOptions[0].value]);
  assert.equal(savedGame(modules).players[2].extraInfo, "首夜报 3/8", "saved before the sheet is closed");
  modules.actions.handleNotesAction(button("close-player-sheet", { playerId: listPlayer.id }));
  assert.equal(modules.state.notes.ui.playerSheetOpen, false);

  // Roundtable view: the first tap picks the seat, which shows what is asked most often under the ring; a second one, or
  // 详情, opens the same sheet.
  modules.actions.handleNotesAction(button("set-player-view", { view: "table" }));
  const seatAction = (action) => new RegExp(`notes-ring-seat[^"]*"[^>]*data-notes-action="${action}"\\s+data-player-id="${tablePlayer.id}"`);
  assert.match(modules.app.innerHTML, seatAction("select-seat"));
  modules.actions.handleNotesAction(button("select-seat", { playerId: tablePlayer.id }));
  assert.match(modules.app.innerHTML, seatAction("open-player"));
  assert.match(modules.app.innerHTML, new RegExp(`data-notes-action="open-player"\\s+data-player-id="${tablePlayer.id}"[^>]*>详情<`));
  assert.equal(modules.state.notes.ui.playerSheetOpen, false);
  modules.actions.handleNotesAction(button("open-player", { playerId: tablePlayer.id }));
  html = modules.app.innerHTML;
  assert.ok(html.includes("notes-ring"));
  assert.match(html, new RegExp(`data-scroll-key="player-sheet:${tablePlayer.id}"`));
  assert.ok(!html.includes('data-notes-action="save-player"'));
  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: tablePlayer.id, field: "alignment" }));
  modules.actions.handleNotesFieldChange(playerInput(tablePlayer.id, "claim", "厨师"));
  assert.equal(savedGame(modules).players[4].alignment, "good");
  assert.equal(savedGame(modules).players[4].claim, "厨师");
});

test("the seat and script sheets are the shared one: a dialog that names its way out and what opened it", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  game.players[1].name = "小<明>";
  modules.actions.handleNotesAction(button("open-player", { playerId: game.players[1].id }));
  let html = modules.app.innerHTML;
  assert.match(html, /data-notes-sheet="player" role="dialog" aria-modal="true" aria-label="2号位 小&lt;明&gt;"/);
  // Focus starts on 完成: starting in a field would bring up the keyboard of a phone.
  assert.match(html, /data-notes-action="close-player-sheet"[^>]*data-sheet-close\s+data-sheet-autofocus\s*>完成</);
  assert.equal(html.match(/data-sheet-close/g).length, 1);
  const waysIn = (markup) => [...markup.matchAll(/<button[^>]*data-notes-action="open-player"[^>]*>/g)].map(([tag]) => tag);
  // The number and the line under the claim, which is there once there is something to say.
  assert.equal(waysIn(html).length, 7 + 1);
  assert.ok(waysIn(html).every((tag) => /data-sheet-trigger="player"\s+aria-haspopup="dialog"/.test(tag)));

  modules.actions.handleNotesAction(button("close-player-sheet"));
  modules.actions.handleNotesAction(button("open-menu", { menu: "script" }));
  html = modules.app.innerHTML;
  assert.match(html, /data-notes-sheet="script" role="dialog" aria-modal="true" aria-label="当前剧本角色"/);
  assert.match(html, /data-notes-action="close-menu" data-sheet-close aria-label="收起"/);
  assert.equal(html.match(/data-sheet-close/g).length, 1);
  modules.actions.handleNotesAction(button("close-menu"));
  assert.ok(!modules.app.innerHTML.includes("data-notes-sheet"));
  assert.match(modules.app.innerHTML, /data-notes-action="open-menu"[^>]*data-menu="more"[^>]*data-sheet-trigger="more"/);

  modules.actions.handleNotesAction(button("set-player-view", { view: "table" }));
  modules.actions.handleNotesAction(button("select-seat", { playerId: game.players[1].id }));
  assert.equal(waysIn(modules.app.innerHTML).length, 2, "the picked seat and 详情");
  assert.ok(waysIn(modules.app.innerHTML).every((tag) => tag.includes('data-sheet-trigger="player"')));
});

test("the game page has no <main> of its own inside the page's, and the list's buttons say which game", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  game.title = "周五 <3";
  modules.shell.renderNotesPage();
  assert.ok(modules.app.innerHTML.includes("notes-tab-content"));
  assert.ok(!modules.app.innerHTML.includes("<main"));

  modules.actions.handleNotesAction(button("go-home"));
  assert.ok(modules.app.innerHTML.includes('aria-label="加星「周五 &lt;3」"'));
  game.favorite = true;
  modules.shell.renderNotesPage();
  assert.ok(modules.app.innerHTML.includes('aria-label="取消星标「周五 &lt;3」"'));
});

test("roundtable seats show the claim, judgement and death instead of only 未声明", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  Object.assign(game.players[0], { claim: "洗衣妇", alignment: "evil", status: "executed" });
  Object.assign(game.players[1], { claim: "", alignment: "good" });
  modules.state.notes.ui.playerView = "table";
  modules.shell.renderNotesPage();
  const seats = modules.app.innerHTML.split('class="notes-dial-seat notes-ring-seat').slice(1);
  assert.equal(seats.length, 7);
  assert.match(seats[0], /^ is-dead"/);
  assert.match(seats[0], /<span>洗衣妇<\/span>/);
  assert.match(seats[0], /<small class="notes-ring-badges"><b data-judgement="evil">坏<\/b><b>[^<]+<\/b><\/small>/);
  assert.match(seats[0], /aria-label="[^"]*自称洗衣妇[^"]*判断坏/);
  assert.match(seats[1], /<span>未自称<\/span>/);
  assert.match(seats[1], /<b data-judgement="good">好<\/b>/);
  assert.ok(!seats[2].includes("notes-ring-badges"), "nothing to flag on an untouched seat");
});

test("repeated edits in one sheet session write one timeline entry; untouched sessions write none", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const player = game.players[3];
  const open = () => modules.actions.handleNotesAction(button("open-player", { playerId: player.id }));
  const close = () => modules.actions.handleNotesAction(button("close-player-sheet", { playerId: player.id }));

  // Typing fires one input event per keystroke; each is saved, none goes to the timeline.
  open();
  for (const value of ["首", "首夜", "首夜报", "首夜报 3/8"]) {
    modules.actions.handleNotesFieldChange(playerInput(player.id, "extraInfo", value));
  }
  modules.actions.handleNotesFieldChange(playerInput(player.id, "extraInfo", "首夜报 3/8"), true);
  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "alignment" }));
  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "alignment" }));
  assert.equal(updateEntries(game).length, 0);
  close();
  assert.equal(updateEntries(game).length, 1);
  assert.match(updateEntries(game)[0].text, /首夜报 3\/8/);
  assert.match(updateEntries(game)[0].text, /判断 坏/);
  assert.equal(modules.notes.getPlayerDraft(player.id), null);

  // Opening and closing again without changes, or changing and changing back, adds nothing.
  open();
  close();
  open();
  modules.actions.handleNotesFieldChange(playerInput(player.id, "extraInfo", "改一下"));
  modules.actions.handleNotesFieldChange(playerInput(player.id, "extraInfo", "首夜报 3/8"));
  close();
  assert.equal(updateEntries(game).length, 1);

  // Leaving the tab with the sheet open ends the session the same way (one entry, sheet closed).
  open();
  modules.actions.handleNotesFieldChange(playerInput(player.id, "name", "小明"));
  modules.actions.handleNotesAction(button("switch-tab", { tab: "timeline" }));
  assert.equal(updateEntries(game).length, 2);
  assert.equal(modules.state.notes.ui.playerSheetOpen, false);
  modules.actions.handleNotesAction(button("switch-tab", { tab: "players" }));
  assert.equal(updateEntries(game).length, 2);
  assert.equal(savedGame(modules).timeline.filter((entry) => entry.text.includes(" 更新：")).length, 2);
});

test("the update line names what changed and leaves untouched defaults out", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const player = game.players[1];
  const open = () => modules.actions.handleNotesAction(button("open-player", { playerId: player.id }));
  const close = () => modules.actions.handleNotesAction(button("close-player-sheet", { playerId: player.id }));
  const cycle = (field) => modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field }));
  const lastUpdate = () => updateEntries(game)[0].text;

  // Tagging alone: the tag is the whole line, with no 判断 未知 / 状态 存 / 状态词 ? padding.
  open();
  modules.actions.handleNotesAction(button("toggle-tag", { playerId: player.id, tag: "demon" }));
  close();
  assert.equal(lastUpdate(), "2号位 更新：标签 恶魔?");

  // A judgement is listed once set, and still listed when this edit sets it back to the default.
  open();
  cycle("alignment");
  close();
  assert.equal(lastUpdate(), "2号位 更新：标签 恶魔?；判断 好");
  open();
  cycle("alignment");
  cycle("alignment");
  cycle("alignment");
  close();
  assert.equal(player.alignment, "unknown");
  assert.equal(lastUpdate(), "2号位 更新：标签 恶魔?；判断 未知");

  // Removing the last tag says so instead of writing an empty line.
  open();
  modules.actions.handleNotesAction(button("toggle-tag", { playerId: player.id, tag: "demon" }));
  close();
  assert.equal(lastUpdate(), "2号位 更新：标签 无");

  // A name-only edit is not an empty line either (the name is already in the label).
  open();
  modules.actions.handleNotesFieldChange(playerInput(player.id, "name", "小明"));
  close();
  assert.equal(lastUpdate(), "2号位 小明 更新：称呼 小明");
  assert.equal(updateEntries(game).length, 5);
});

test("storyteller games keep their two tabs and inline saving without timeline entries", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "storyteller", { mode: "storyteller" });
  modules.shell.renderNotesPage();
  let html = modules.app.innerHTML;
  assert.deepEqual(tabValues(html), ["storyteller", "timeline"]);
  assert.ok(!html.includes('data-notes-action="set-player-view"'));
  modules.actions.handleNotesAction(button("open-menu", { menu: "more" }));
  assert.ok(modules.app.innerHTML.includes('data-notes-sheet="more"'));
  assert.ok(!modules.app.innerHTML.includes('data-menu="script"'), "the script's sheet marks what is seen of the true roles");
  modules.actions.handleNotesAction(button("close-menu"));

  // An old "overview" / "players" tab value still shows the 说书人 tab for a storyteller game.
  for (const tab of ["overview", "players"]) {
    modules.state.notes.ui.activeTab = tab;
    modules.shell.renderNotesPage();
    assert.equal(modules.state.notes.ui.activeTab, "storyteller");
  }

  const player = game.players[0];
  const before = game.timeline.length;
  modules.actions.handleNotesFieldChange(playerInput(player.id, "trueRole", "洗衣妇"));
  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "status" }));
  assert.equal(player.trueRole, "洗衣妇");
  assert.equal(player.status, "night-dead");
  assert.equal(savedGame(modules).players[0].trueRole, "洗衣妇");
  assert.equal(game.timeline.length, before);
  html = modules.app.innerHTML;
  assert.ok(!html.includes("notes-player-sheet"));
});

test("the status button cycles 存 → 夜 → 处 → 白 → ? and 白 is stored as a day death", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules, "storyteller", { mode: "storyteller" });
  game.phaseType = "day";
  game.phaseNumber = 2;
  const player = game.players[0];
  const cycle = () =>
    modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "status" }));

  cycle();
  assert.equal(player.status, "night-dead");
  assert.deepEqual(player.death, { phaseType: "night", phaseNumber: 2, cause: "night" });

  cycle();
  assert.equal(player.status, "executed");
  assert.deepEqual(player.death, { phaseType: "day", phaseNumber: 2, cause: "execution" });

  // 白: no new stored status, the same record the 死因 select writes for 白天死亡（技能等）.
  cycle();
  assert.equal(player.status, "night-dead");
  assert.deepEqual(player.death, { phaseType: "day", phaseNumber: 2, cause: "day" });
  assert.deepEqual(savedGame(modules).players[0].death, { phaseType: "day", phaseNumber: 2, cause: "day" });
  assert.match(modules.app.innerHTML, /白天 2 [^<]*死亡/);

  cycle();
  assert.equal(player.status, "unclear");

  cycle();
  assert.equal(player.status, "alive");
  assert.equal(player.death, null);

  // A day death chosen in the death editor is the 白 step too: the next tap moves on to ?, not back to 处.
  cycle();
  modules.actions.handleNotesFieldChange(playerInput(player.id, "deathCause", "day"));
  assert.equal(player.death.cause, "day");
  cycle();
  assert.equal(player.status, "unclear");
});

test("an imported old backup opens on the 玩家 tab list view", async (t) => {
  const modules = await loadFrontend(t);
  const legacy = {
    title: "旧局",
    playerCount: 5,
    scriptName: "",
    players: [1, 2, 3, 4, 5].map((seat) => ({
      seat,
      name: seat === 1 ? "阿明" : "",
      claim: seat === 2 ? "洗衣妇" : "",
      alignment: seat === 2 ? "good" : "unknown",
      status: "alive",
      notes: "",
    })),
    timeline: [{ type: "info", phase: "第 1 天", text: "旧记录" }],
  };
  modules.state.notes.ui.activeTab = "overview";
  modules.notes.importNotesBackup(legacy);
  assert.equal(modules.state.notes.ui.activeTab, "players");
  const game = modules.notes.getActiveGame();
  modules.actions.handleNotesAction(button("open-game", { gameId: game.id }));
  assert.equal(modules.state.notes.ui.screen, "game");
  const html = modules.app.innerHTML;
  assert.ok(html.includes("notes-seat-list"));
  assert.match(html, /value="洗衣妇"/);
  assert.equal(game.timeline[0].text, "旧记录");

  modules.actions.handleNotesFieldChange(playerInput(game.players[0].id, "claim", "厨师"));
  assert.equal(savedGame(modules).players[0].claim, "厨师");
});

test("opening another game ends an open sheet session instead of carrying it over", async (t) => {
  const modules = await loadFrontend(t);
  const gameA = openGame(modules);
  const gameB = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 5 });
  modules.state.notes.games.push(gameB);
  const player = gameA.players[1];
  modules.actions.handleNotesAction(button("open-player", { playerId: player.id }));
  modules.actions.handleNotesFieldChange(playerInput(player.id, "extraInfo", "首夜报 3/8"));

  // e.g. a /notes?game= link reached with the browser back gesture while the sheet was open.
  modules.actions.handleNotesAction(button("open-game", { gameId: gameB.id }));
  assert.equal(modules.state.notes.activeGameId, gameB.id);
  assert.equal(updateEntries(gameA).length, 1, "the session in the previous game was logged");
  assert.equal(modules.state.notes.ui.playerSheetOpen, false);
  assert.equal(modules.state.notes.ui.playerEditSession, null);
  assert.ok(!modules.app.innerHTML.includes("notes-player-sheet"));

  // A stale open flag without a session never shows the sheet.
  modules.state.notes.ui.playerSheetOpen = true;
  modules.shell.renderNotesPage();
  assert.ok(!modules.app.innerHTML.includes("notes-player-sheet"));
});

test("row edits leave no draft behind, so later changes from elsewhere are not overwritten", async (t) => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const player = game.players[2];
  modules.actions.handleNotesAction(button("cycle-player-field", { playerId: player.id, field: "alignment" }));
  assert.equal(modules.notes.getPlayerDraft(player.id), null);

  // Something outside the 玩家 tab (e.g. an execution recorded on 时间线) changes the player directly.
  player.status = "executed";
  modules.actions.handleNotesFieldChange(playerInput(player.id, "claim", "厨师"));
  assert.equal(player.status, "executed");
  assert.equal(player.alignment, "good");
  assert.equal(savedGame(modules).players[2].status, "executed");
});

test("a private change of claim keeps the public one, corrections do not add claims", async t => {
  const modules = await loadFrontend(t);
  const game = openGame(modules);
  const player = game.players[0];
  Object.assign(game,{ phaseType:"day",phaseNumber:1 });
  const input = playerInput(player.id,"claim","厨");
  modules.actions.handleNotesFieldChange(input);
  input.value = "厨师";
  modules.actions.handleNotesFieldChange(input,true);
  assert.equal(player.claimHistory.length,1);
  const first = player.claimHistory[0];
  modules.actions.handleNotesAction(button("claim-edit",{owner:player.id,claimKey:first.id,claimField:"publish"}));
  modules.replay.advance(game,{phaseType:"day",phaseNumber:2});
  modules.actions.handleNotesFieldChange(playerInput(player.id,"claim","占卜师"),true);
  assert.equal(player.claim,"占卜师");
  const shared = modules.replay.restorePhase(game,{view:"public"});
  assert.equal(shared.players[0].claim,"厨师");
  assert.doesNotMatch(JSON.stringify(shared),/占卜师/);
  const second = player.claimHistory[1];
  const field = { dataset:{owner:player.id,claimKey:second.id,claimField:"role"},value:"共情者",closest:()=>null };
  modules.actions.handleNotesFieldChange(field,true);
  assert.equal(player.claimHistory.length,2);
  assert.equal(player.claim,"共情者");
  modules.actions.handleNotesAction(button("claim-edit",{...field.dataset,claimField:"withdraw"}));
  assert.equal(player.claim,"厨师");
  assert.equal(savedGame(modules).players[0].claimHistory.length,2);
  const legacy = modules.notes.normalizeGame({playerCount:5,players:[{claim:"厨师"}]},0);
  assert.equal(legacy.players[0].claimHistory[0].occurredPhase,null);
  assert.equal(modules.replay.restorePhase(legacy,{view:"public"}).players[0].claim,"");
});

test("two relays of one source retain separate accounts without duplicate solver evidence",async t => {
  const m = await loadFrontend(t);
  const game = openGame(m);
  const [source,a,b] = game.players;
  const at = {phaseType:"day",phaseNumber:1};
  Object.assign(game,at);
  source.claim = "厨师";
  const row = {phaseType:"night",phaseNumber:1,targetEntries:[],resultEntries:[{count:"1"}]};
  source.roleInfo = {version:3,roleId:"chef",records:[row]};
  assert.equal(m.chats.recordConversation(game,source.id,{at,fact:0,note:"私人原文"}),"");
  assert.deepEqual(row.learnedPhase,at);
  assert.equal(m.replay.buildDeductionInput(game).players[0].roleInfo.records.length,1);
  for (const [p,variant] of [[a,"据说是二"],[b,"据说是三"]]) {
    assert.equal(m.chats.recordConversation(game,p.id,{sourceId:source.id,at,fact:0,variant}),"");
  }
  const restored = m.notes.normalizeGame(game,0);
  assert.equal(new Set(restored.conversations.map(c => c.factId)).size,1);
  assert.equal(restored.conversations[0].includeInDeduction,false);
  assert.equal(m.chats.conversationEntries(restored).length,3);
  assert.match(m.chats.conversationEntries(restored)[1].text,/据说是二/);
  const input = m.replay.buildDeductionInput(restored);
  assert.equal(input.players[0].roleInfo.records.length,1);
  assert.doesNotMatch(JSON.stringify(input),/私人原文|据说/);
  assert.doesNotMatch(JSON.stringify(m.replay.restorePhase(restored,{view:"public"})),/私人原文|据说|conversations|chef/);
  assert.equal(m.replay.restorePhase(restored).conversations.length,3);
  assert.equal(m.chats.recordConversation(game,a.id,{at,fact:0,variant:"不对"}),"请选择原始来源本人的技能记录");
});

test("review uses YAML death exceptions and core claims, with reversible review state",async t => {
  const m = await loadFrontend(t);
  const game = openGame(m);
  const {reviewGame,renderReview,markReview} = m.review;
  const loadRole = name => require("js-yaml").load(fs.readFileSync(path.resolve(__dirname,"../backend/data/library/roles",name+".yaml"),"utf8"));
  const roles = ["r044-僵怖","r005-共情者","r009-守鸦人","r016-陌客","r233-报丧女妖"].map(loadRole);
  const catalog = {roles,scripts:[]};
  Object.assign(game,{phaseType:"day",phaseNumber:3,scriptMode:"custom",customRoleIds:roles.map(r => r.id)});
  const [a,b,c,d,e] = game.players;
  function dead(p,role) {
    p.claim = role.name;
    p.status = "executed";
    p.death = {phaseType:"day",phaseNumber:1,cause:"execution"};
    p.roleInfo = {version:3,roleId:role.id,records:[{phaseType:"night",phaseNumber:2,resultEntries:[{count:"1"}]}]};
  }
  dead(a,roles[0]);
  dead(b,roles[1]);
  dead(c,roles[2]);
  d.claim = b.claim;
  e.claim = roles[3].name;
  b.claimHistory = [{role:"厨师"},{role:b.claim}];
  b.roleInfo.records.push({phaseType:"night",phaseNumber:2,resultEntries:[{count:"0"}]});
  game.dayRecords = [{dayNumber:2,nominations:["3","4"].map((seat,i) => ({
    id:"n"+i,nominatorSeat:"2",nomineeSeat:seat,voterSeats:["2"],
  }))}];
  const issues = reviewGame(game,catalog);
  assert.deepEqual(issues.filter(i => i.kind === "after-death").map(i => i.seats),[[2]]);
  for (const kind of ["duplicate_claim","changed","missing","result","vote","nomination"]) {
    assert.ok(issues.some(i => i.kind === kind),kind);
  }
  const issue = issues.find(i => i.kind === "changed");
  markReview(game,issue.id,"ignored");
  assert.match(renderReview(game,catalog),/本阶段忽略/);
  m.replay.advance(game,{phaseType:"night",phaseNumber:4});
  assert.doesNotMatch(renderReview(game,catalog),/本阶段忽略/);
  markReview(game,issue.id,"explained");
  assert.equal(m.notes.normalizeGame(game,0).reviews[issue.id].status,"explained");
  assert.equal(m.replay.restorePhase(game,{view:"public"}).reviews,undefined);
  markReview(game,issue.id,"open");
  assert.equal(game.reviews[issue.id],undefined);
  dead(b,roles[4]);
  assert.ok(!reviewGame(game,catalog).some(i => ["nomination","vote"].includes(i.kind)));
});
