const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// Backups in older formats, imported the way 导入备份 does (importNotesBackup). The fixtures are built
// from what the code still reads (parseLegacyPhase, normalizePlayer, schema 1 and 2 envelopes, 提名 /
// 投票 timeline types, day records saved and never saved); they are not real users' backups.
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8"));

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-legacy-import-"));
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
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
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

function importBoth(modules) {
  assert.equal(modules.notes.importNotesBackup(fixture("notes-backup-legacy-v2.json")), 2);
  assert.equal(modules.notes.importNotesBackup(fixture("notes-backup-legacy-v1.json")), 1);
  const byTitle = Object.fromEntries(modules.state.notes.games.map((game) => [game.title, game]));
  return {
    playerGame: byTitle["旧版玩家局"],
    storytellerGame: byTitle["旧版说书人局"],
    oldestGame: byTitle["最早版本的对局"],
  };
}

function renderTab(modules, game, tab) {
  modules.state.notes.activeGameId = game.id;
  modules.state.notes.ui.screen = "game";
  modules.state.notes.ui.activeTab = tab;
  modules.shell.renderNotesPage();
  return modules.app.innerHTML;
}

function publicSummaries(html) {
  // Each day's 投票与处决 list, its lines as text joined with " / ".
  return [...html.matchAll(/<ul class="timeline-day-summary"[\s\S]*?<\/ul>/g)].map((list) =>
    [...list[0].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)]
      .map((match) => match[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/ ([（：])/g, "$1").trim())
      .join(" / "),
  );
}

const playerStates = (game) => game.players.map((player) => [player.seat, player.status, player.death?.phaseType || "", player.death?.phaseNumber || null]);

test("legacy backups import with their phase, players, timeline and day summaries", async (t) => {
  const modules = await loadFrontend(t);
  const { playerGame, storytellerGame, oldestGame } = importBoth(modules);
  assert.equal(modules.state.notes.games.length, 3);
  // The last import is the active one, and the home screen is shown.
  assert.equal(modules.state.notes.activeGameId, oldestGame.id);
  assert.equal(modules.state.notes.ui.screen, "home");

  // Phase: stored type/number, an old "第2夜" string, an old "白天 2" string.
  assert.deepEqual([playerGame.phaseType, playerGame.phaseNumber], ["night", 3]);
  assert.deepEqual([storytellerGame.phaseType, storytellerGame.phaseNumber], ["night", 2]);
  assert.deepEqual([oldestGame.phaseType, oldestGame.phaseNumber], ["day", 2]);
  assert.equal(playerGame.mode, "player");
  assert.equal(storytellerGame.mode, "storyteller");
  assert.equal(oldestGame.mode, "player");

  // Players: claims, deaths, old "dead" status, old votes / summary fields, 醉酒 kept.
  assert.deepEqual(playerStates(playerGame), [
    [1, "alive", "", null],
    [2, "executed", "day", 1],
    [3, "alive", "", null],
    [4, "night-dead", "", null],
    [5, "night-dead", "night", 2],
    // Day 2 was never saved, but 2 of 4 alive voted: executed, as the older version also worked out.
    [6, "executed", "day", 2],
    [7, "alive", "", null],
  ]);
  assert.deepEqual(playerGame.players.map((player) => player.claim), ["洗衣妇", "共情者", "厨师", "士兵", "调查员", "", "僧侣"]);
  assert.equal(playerGame.players[3].notes, "投票/提名：第1天投了2号");
  assert.equal(playerGame.players[3].extraInfo, "旧版的一句话总结");
  assert.equal(playerGame.players[3].condition, "drunk");
  assert.equal(playerGame.selfSeat, 3);
  assert.equal(playerGame.favorite, true);
  assert.equal(playerGame.inference.plan, "明天提 6");

  assert.deepEqual(playerStates(storytellerGame), [
    [1, "alive", "", null],
    [2, "alive", "", null],
    [3, "night-dead", "night", 2],
    [4, "executed", "", null],
    [5, "alive", "", null],
  ]);
  assert.equal(storytellerGame.players[0].trueRole, "小恶魔");
  assert.equal(storytellerGame.players[4].condition, "drunk");
  assert.deepEqual(storytellerGame.storyteller.bluffs, ["共情者", "士兵", "镇长"]);

  assert.deepEqual(playerStates(oldestGame), [
    [1, "alive", "", null],
    [2, "night-dead", "", null],
    [3, "alive", "", null],
    [4, "executed", "", null],
    [5, "alive", "", null],
  ]);
  assert.deepEqual(oldestGame.players[2].tags, []);
  assert.equal(oldestGame.players[0].roleInfo.profile, "得到 0");

  // Timeline: old 提名 / 投票 types stay; an unknown type reads as 信息; an empty entry is dropped; an
  // entry without a phase takes the game's.
  assert.deepEqual(
    playerGame.timeline.map((entry) => [entry.type, entry.phase]),
    [["death", "夜晚 2"], ["vote", "白天 2"], ["nomination", "白天 2"], ["claim", "第1天"], ["info", "第1夜"], ["info", "开局前"]],
  );
  assert.deepEqual(
    oldestGame.timeline.map((entry) => [entry.type, entry.phase, entry.text]),
    [["nomination", "白天 1", "2号提名4号"], ["vote", "白天 2", "4号 3 票，处决"], ["info", "夜晚 1", "未知类型按信息显示"]],
  );
  assert.ok(oldestGame.timeline.every((entry) => entry.id && entry.createdAt));

  // Day records: the saved day and the never-saved day both get their summary.
  assert.deepEqual(playerGame.dayRecords.map((record) => [record.dayNumber, record.nominations.length, Boolean(record.publicRecordSavedAt)]), [[1, 1, true], [2, 2, true]]);
  assert.equal(oldestGame.dayRecords.length, 0);
});

test("each imported game shows its 玩家 / 时间线 / 推理 (and 说书人) tabs", async (t) => {
  const modules = await loadFrontend(t);
  const { playerGame, storytellerGame, oldestGame } = importBoth(modules);

  let html = renderTab(modules, playerGame, "timeline");
  assert.deepEqual(publicSummaries(html), [
    "1号 → 6号 2 票：1、7号 导致处决 / 另有 1 次提名待补全 / 处决结果：6号（2 票）",
    "1号 → 2号 4 票：1、3、4、5号 导致处决 / 处决结果：2号（4 票）",
  ]);
  assert.ok(html.includes('timeline-type--vote">投票<'));
  assert.ok(html.includes('timeline-type--nomination">提名<'));
  assert.ok(html.includes("开局前"));
  assert.ok(!html.includes("保存到白天末尾"));
  assert.ok(!html.includes("未保存"));
  assert.ok(renderTab(modules, playerGame, "players").includes("共情者"));
  assert.ok(renderTab(modules, playerGame, "deduction").includes("6号像恶魔"));

  html = renderTab(modules, storytellerGame, "timeline");
  assert.deepEqual(publicSummaries(html), ["5号 → 4号 2 票：1、2号 手动处决 / 处决结果：4号（手动）"]);
  assert.ok(renderTab(modules, storytellerGame, "storyteller").includes("小恶魔"));

  html = renderTab(modules, oldestGame, "timeline");
  assert.deepEqual(publicSummaries(html), []);
  assert.ok(html.includes("2号提名4号"));
  assert.ok(renderTab(modules, oldestGame, "players").includes("士兵"));
});

test("exporting the imported games and importing that again gives the same games", async (t) => {
  const modules = await loadFrontend(t);
  importBoth(modules);
  const firstPass = modules.state.notes.games;
  const exported = JSON.parse(JSON.stringify(modules.notes.createAllGamesBackup()));
  assert.equal(exported.schemaVersion, 9);

  modules.notes.switchNotesSpace("backup-roundtrip");
  assert.equal(modules.notes.importNotesBackup(exported), 3);
  const secondPass = modules.state.notes.games;
  const comparable = (game) => {
    const { updatedAt, ...rest } = JSON.parse(JSON.stringify(game));
    return rest;
  };
  assert.deepEqual(secondPass.map(comparable), firstPass.map(comparable));
});
