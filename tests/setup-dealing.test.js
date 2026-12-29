// 随机发牌（一键随机、智能身份配置）对着已上架板子的真实资料：原文说不在场、或玩家以为自己是别人的角色
// 不会被直接发出去，[ ] 里的人数生效，发得出牌的人数仍然发得出。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { ROLES_DIR, SCRIPTS_DIR, readYamlCollection, readYamlFile } = require("../scripts/lib/library-io");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const scripts = readYamlCollection(SCRIPTS_DIR).map(({ data }) => data).filter(({ status }) => status === "published");
const usedRoleIds = new Set(scripts.flatMap(({ roleIds }) => roleIds || []));
const roleFiles = new Map(fs.readdirSync(ROLES_DIR).map((name) => [name.split("-")[0], name]));
const roles = [...roleFiles.values()]
  .filter((name) => usedRoleIds.has(name.split("-")[0]))
  .map((name) => readYamlFile(path.join(ROLES_DIR, name)));
const roleById = new Map(roles.map((role) => [role.id, role]));
const scriptPool = ({ roleIds }) => roleIds.map((id) => roleById.get(id)).filter(Boolean);
const scriptOf = (roleId) => scripts.find(({ roleIds }) => roleIds?.includes(roleId));
const PLAYER_COUNTS = Array.from({ length: 11 }, (_, index) => index + 5);

async function loadNotes(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-dealing-"));
  const previous = { document: global.document, window: global.window };
  const storage = new Map();
  const alerts = [];
  global.window = {
    clearTimeout, setTimeout, confirm: () => true, alert: (text) => alerts.push(text),
    localStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
  };
  const app = { innerHTML: "" };
  global.document = { title: "", getElementById: () => null, querySelector: (selector) => (selector === "#app" ? app : null) };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const { state } = await load("state.js");
  const notes = await load("notes-state.js");
  t.after(async () => {
    notes.flushNotesState();
    Object.assign(global, previous);
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  state.roles = structuredClone(roles);
  state.scripts = structuredClone(scripts);
  notes.ensureNotesState();

  const startGame = (scriptId, playerCount) => {
    const game = notes.createGameFromSetup({ scriptMode: "script", scriptId, playerCount, mode: "storyteller" });
    Object.assign(state.notes, { games: [game], activeGameId: game.id });
    Object.assign(state.notes.ui, { screen: "game", activeTab: "storyteller" });
    return () => notes.getActiveGame();
  };
  return {
    alerts, app, load, notes, startGame, state,
    actions: await load("notes/notes-storyteller-actions.js"),
    planner: await load("notes/notes-setup-planner.js"),
    core: await load("notes/notes-core.js"),
  };
}

const countTypes = (ids) => {
  const counts = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
  ids.forEach((id) => { counts[roleById.get(id).type] += 1; });
  return counts;
};

test("published scripts: nobody is planned who does not start in play as themselves", async (t) => {
  const { planner: { castSetup, setupCandidates }, core: { getStandardSetup } } = await loadNotes(t);
  for (const script of scripts) {
    const pool = scriptPool(script);
    for (const count of PLAYER_COUNTS) {
      const plans = Array.from({ length: 6 }, () => setupCandidates(pool, count, [], [])).flat();
      const where = `${script.id} ${script.name} ${count} 人`;
      if (!plans.length) {
        // Only where the script has too few characters for that many players.
        assert.ok(castSetup(getStandardSetup(count), pool).missing, where);
        continue;
      }
      for (const { ids, cover } of plans) {
        assert.equal(new Set(ids).size, count, where);
        assert.deepEqual(ids.filter((id) => !roleById.get(id).setupMeta.randomAssignable), [], where);
        assert.equal(setupCandidates(pool, count, ids, [], true, cover).length, 1, `${where}: can be applied`);
      }
    }
  }
});

test("published scripts: a role that changes the setup is planned with the numbers its text asks for", async (t) => {
  const { planner: { castSetup, setupCandidates }, core: { getStandardSetup } } = await loadNotes(t);
  // At 11 players the standard is 7 townsfolk, 1 outsider, 2 minions and 1 demon.
  const expected = {
    r608: ["枯木教徒 [无恶魔在场]", ({ demon }) => demon === 0],
    r113: ["召唤师 [无恶魔在场]", ({ demon }) => demon === 0],
    r065: ["无神论者 [无邪恶角色在场]", ({ minion, demon }) => minion + demon === 0],
    r547: ["妄想乐园 [无爪牙在场]", ({ minion, demon }) => minion === 0 && demon === 1],
    r560: ["恶堕 [固定2名外来者]", ({ outsider }) => outsider === 2],
    r733: ["舱底鼠 [有且仅有3名外来者]", ({ outsider }) => outsider === 3],
    r541: ["天龙教 [至少有两个外来者在场]", ({ outsider }) => outsider >= 2],
    r256: ["云栖客 [无其他外来者在场]", ({ outsider }) => outsider === 1],
    r3986: ["隐修者 [无其他外来者在场]", ({ outsider }) => outsider === 1],
    r683: ["堤丰之首 [+1爪牙]", ({ minion, demon }) => minion === 3 && demon === 1],
    r722: ["盟主 【-2爪牙】", ({ minion, demon }) => minion === 0 && demon === 1],
    r723: ["余火 【+1外来者】", ({ outsider }) => outsider >= 1 && outsider <= 3],
    r019: ["男爵 [+2 外来者]", ({ outsider }) => outsider >= 2],
    r613: ["枯木 [-1外来者]", ({ outsider }) => outsider <= 1],
  };
  for (const [id, [name, holds]] of Object.entries(expected)) {
    for (const script of scripts.filter(({ roleIds }) => roleIds?.includes(id))) {
      const plans = Array.from({ length: 8 }, () => setupCandidates(scriptPool(script), 11, [id], [])).flat();
      assert.ok(plans.length, `${name}: ${script.name} can still be planned with it`);
      for (const { ids } of plans) {
        assert.ok(ids.includes(id));
        assert.ok(holds(countTypes(ids)), `${name}: ${JSON.stringify(countTypes(ids))}`);
      }
      // 随机分配 is not asked for it, and has to come across it.
      const dealt = Array.from({ length: 150 }, () => castSetup(getStandardSetup(11), scriptPool(script)).dealt.map((role) => role.id))
        .filter((ids) => ids.includes(id));
      assert.ok(dealt.length, `${name}: ${script.name} deals it`);
      for (const ids of dealt) assert.ok(holds(countTypes(ids)), `${name}, dealt: ${JSON.stringify(countTypes(ids))}`);
    }
  }
  // "Any number" is any number, below the standard one as well (9 players: 2 outsiders).
  assert.equal(getStandardSetup(9).outsider, 2);
  const outsiders = new Set(Array.from({ length: 60 }, () => setupCandidates(scriptPool(scriptOf("r302")), 9, ["r302"], [])).flat()
    .map(({ ids }) => countTypes(ids).outsider));
  assert.ok(outsiders.has(0) || outsiders.has(1), [...outsiders].join());
});

test("an outsider less where there is none leaves none, and either end is not the middle", async (t) => {
  const { planner: { setupCandidates } } = await loadNotes(t);
  const adjusted = (adjustment) => ["demon", "minion", ...Array(4).fill("outsider"), ...Array(6).fill("townsfolk")].map((type, index) => ({
    id: String(index), type, ...(index === 0 && { setupMeta: { configurationAdjustments: [adjustment] } }),
  }));
  const outsiders = (adjustment, count) => {
    const pool = adjusted(adjustment);
    const found = Array.from({ length: 20 }, () => setupCandidates(pool, count, ["0"], [])).flat()
      .map(({ ids }) => ids.filter((id) => pool[id].type === "outsider").length);
    return [...new Set(found)].sort();
  };
  const change = (min, max, source) => ({ type: "outsider_count", min, max, source });
  assert.deepEqual(outsiders(change(-1, -1, "[-1外来者]"), 5), [0]);
  assert.deepEqual(outsiders(change(-1, -1, "[-1外来者]"), 6), [0]);
  assert.deepEqual(outsiders(change(-1, 1, "[-1或+1外来者]"), 5), [1], "one more, as none can go");
  assert.deepEqual(outsiders(change(-1, 1, "[±1外来者]"), 6), [0, 2]);
  assert.deepEqual(outsiders(change(1, -1, "[+1/-1外来者]"), 6), [0, 2]);
  assert.deepEqual(outsiders(change(0, 2, "[+0~2外来者]"), 5), [0, 1, 2]);
  assert.deepEqual(outsiders({ type: "outsider_total", min: 2, max: 2, source: "[固定2名外来者]" }, 5), [2]);
});

test("one-tap dealing never hands out 航线, 超新星 or 佞舌, for any number of players", async (t) => {
  const { actions, alerts, startGame } = await loadNotes(t);
  for (const [scriptId, never] of [["s047", ["航线", "超新星"]], ["s049", ["佞舌"]], ["s035", ["[未知]"]]]) {
    assert.deepEqual(scriptPool(scripts.find(({ id }) => id === scriptId)).map(({ name }) => name).filter((name) => never.includes(name)), never);
    for (const count of [5, 7, 10, 15]) {
      const game = startGame(scriptId, count);
      for (let round = 0; round < 12; round += 1) {
        actions.assignRandomStorytellerRoles();
        const dealt = game().players.map(({ trueRole }) => trueRole);
        assert.ok(dealt.every(Boolean));
        assert.deepEqual(dealt.filter((name) => never.includes(name) || game().storyteller.bluffs.includes(name)), []);
      }
    }
  }
  assert.deepEqual(alerts, []);
});

test("众星捧月: the evil players all hold a good token, and the storyteller is told how many to mark", async (t) => {
  const { actions, alerts, app, load, planner, startGame, state } = await loadNotes(t);
  const { buildTruthPlayers } = await load("notes/notes-storyteller-truth.js");
  for (const [count, minions] of [[5, 1], [10, 2], [15, 3]]) {
    const game = startGame("s041", count);
    actions.assignRandomStorytellerRoles();
    assert.deepEqual(alerts, []);
    assert.ok(game().players.every(({ trueRole, trueAlignment }) => trueRole && trueAlignment === "good"));
    assert.match(game().storyteller.setupNotes,
      new RegExp(`^1 名恶魔（绮月）、${minions} 名爪牙（凶星）拿的是镇民标记，已多发 ${minions + 1} 个镇民`));
    const [plan] = planner.setupCandidates(scriptPool(scriptOf("r364")), count, [], []);
    assert.deepEqual(plan.cover, ["r364", ...Array(minions).fill("r365")]);
  }
  const game = startGame("s041", 7);
  actions.assignRandomStorytellerRoles();
  Object.assign(state.notes.ui, { selectedPlayerId: game().players[2].id, playerSheetOpen: true });
  (await load("notes/notes-shell.js")).renderNotesPage();
  assert.match(app.innerHTML, /data-marker="是绮月"/);
  game().players[2].storytellerNotes = "是绮月";
  const seat = buildTruthPlayers(game().players, (name) => actions.getRoleByLooseName(name, game())).find((player) => player.seat === 3);
  assert.deepEqual([seat.role.name, seat.shownRole.type, seat.alignment], ["绮月", "townsfolk", "evil"]);
});

const named = (name) => roles.find((role) => role.name === name);
const plain = (type, number) => Array.from({ length: number }, (_, index) => ({ id: `${type}${index}`, name: `${type}${index}`, type }));
const plansOf = (setupCandidates, pool, count, required = [], excluded = []) =>
  Array.from({ length: 12 }, () => setupCandidates(pool, count, required, excluded)).flat();

test("a covered character makes up for a missing token, once unless a text says there are more", async (t) => {
  const { planner: { setupCandidates } } = await loadNotes(t);
  // 9 players: 5 townsfolk, 2 outsiders, 1 minion, 1 demon.
  const pool = [...plain("townsfolk", 9), ...plain("minion", 2), ...plain("demon", 1), named("酒鬼")];
  assert.deepEqual(setupCandidates(pool, 9, [], []), [], "酒鬼 is not two players");
  const plans = plansOf(setupCandidates, [...pool, ...plain("outsider", 1)], 9);
  assert.ok(plans.length);
  assert.ok(plans.every(({ ids, cover }) => ids.length === 9 && cover.join() === "r015"));
  assert.ok(plansOf(setupCandidates, [...pool, ...plain("outsider", 2)], 9).every(({ cover }) => !cover), "nothing is missing");
  // 疯子 holds a demon token, so an extra townsfolk does not stand for it.
  assert.deepEqual(setupCandidates([...pool, named("疯子")], 9, [], []), []);
  // 凶星 may be several because 绮月 says so, and then every minion is one.
  const minions = [...plain("townsfolk", 12), ...plain("outsider", 2), named("凶星")];
  assert.deepEqual(setupCandidates([...minions, ...plain("demon", 1)], 10, [], []), []);
  const eclipse = plansOf(setupCandidates, [...minions, named("绮月"), ...plain("minion", 3)], 10);
  assert.ok(eclipse.length);
  assert.ok(eclipse.every(({ cover }) => cover.join() === "r364,r365,r365"));
});

test("an excluded character is not brought back as a covered one", async (t) => {
  const { actions, app, planner: { setupCandidates }, startGame } = await loadNotes(t);
  const pool = scriptPool(scripts.find(({ id }) => id === "s022"));
  const plans = plansOf(setupCandidates, pool, 6);
  assert.ok(plans.length && plans.every(({ cover }) => cover.join() === "r015"));
  assert.deepEqual(plansOf(setupCandidates, pool, 6, [], ["r015"]), []);
  startGame("s022", 6);
  actions.assignRandomStorytellerRoles();
  const [, required, excluded] = app.innerHTML.match(/<select multiple data-required>(.*?)<\/select>.*?<select multiple data-excluded>(.*?)<\/select>/s);
  assert.deepEqual([required, excluded].map((options) => options.includes('value="r015"')), [false, true]);
});

test("what a covered character asks of the setup counts too, and the storyteller is told", async (t) => {
  const { actions, planner: { setupCandidates }, startGame } = await loadNotes(t);
  // 超新星 [±1外来者] at 6 players, where the standard is one outsider.
  const pool = [...plain("townsfolk", 8), ...plain("outsider", 3), ...plain("minion", 2), named("超新星")];
  const plans = plansOf(setupCandidates, pool, 6);
  const outsiders = plans.map(({ ids }) => ids.filter((id) => id.startsWith("outsider")).length);
  assert.deepEqual([...new Set(outsiders)].sort(), [0, 2]);
  for (const { ids, cover } of plans) {
    assert.deepEqual(cover, ["r491"]);
    assert.equal(setupCandidates(pool, 6, ids, [], true, cover).length, 1);
    assert.equal(setupCandidates(pool, 6, ids, [], true).length, 0, "the demon is missing");
  }
  const notes = actions.getCoverNotes(["r491"], startGame("s047", 10)());
  assert.match(notes[0], /^1 名恶魔（超新星）拿的是镇民标记，已多发 1 个镇民/);
  assert.deepEqual(notes.slice(1), ["超新星：配置调整：外来者数量 -1 到 +1。"]);
});

test("two chosen roles that both add a minion are planned with both", async (t) => {
  const { planner: { setupCandidates } } = await loadNotes(t);
  const adding = plain("townsfolk", 2).map((role) => ({
    ...role, id: `+${role.id}`, setupMeta: { configurationAdjustments: [{ type: "minion_count", min: 1, max: 1, source: "[+1爪牙]" }] },
  }));
  const pool = [...adding, ...plain("townsfolk", 9), ...plain("outsider", 3), ...plain("minion", 5), ...plain("demon", 2)];
  const plans = plansOf(setupCandidates, pool, 11, adding.map(({ id }) => id));
  assert.ok(plans.length);
  assert.ok(plans.every(({ ids }) => ids.filter((id) => id.startsWith("minion")).length === 4));
});

test("every covered character of a published script has a marker that is read as that character", async (t) => {
  const { actions, startGame } = await loadNotes(t);
  const covered = roles.filter(({ setupMeta }) => setupMeta.identityOverlay.enabled);
  for (const name of ["酒鬼", "雕刻家", "毒蛇♦", "凶星", "超新星", "玩偶"]) assert.ok(covered.some((role) => role.name === name), name);
  for (const role of covered) {
    const game = startGame(scriptOf(role.id).id, 7);
    const own = actions.getOverlayMarkers(role).filter((marker) => marker.startsWith("是"))
      .map((marker) => actions.getRoleByLooseName(marker.slice(1), game())?.id);
    assert.deepEqual(own, [role.id], role.name);
  }
});

test("no character is in a plan twice, whatever was asked for, but for the ones a text makes several of", async (t) => {
  const { planner: { setupCandidates } } = await loadNotes(t);
  for (const id of ["s001", "s022", "s041", "s047", "s051"]) {
    const pool = scriptPool(scripts.find((script) => script.id === id));
    const dealable = pool.filter(({ setupMeta }) => setupMeta.randomAssignable);
    for (const count of [7, 10, 13]) {
      for (const role of dealable) {
        for (const { ids, cover = [] } of setupCandidates(pool, count, [role.id], [])) {
          assert.ok(ids.includes(role.id));
          assert.equal(new Set(ids).size, count, `${id} ${count} 人 ${role.name}`);
          assert.ok(cover.every((other) => !ids.includes(other)));
          assert.equal(new Set(cover.filter((other) => other !== "r365")).size, cover.filter((other) => other !== "r365").length);
        }
      }
    }
  }
});

test("applying a plan brings the reminder about the covered characters along, saved or straight away", async (t) => {
  const { actions, alerts, app, startGame } = await loadNotes(t);
  const root = { querySelector: () => ({ selectedOptions: [] }) };
  const tap = (action, index) => actions.applySetupPlan({ closest: () => root, dataset: { index } }, action);
  const reminder = /^1 名恶魔（绮月）、1 名爪牙（凶星）拿的是镇民标记，已多发 2 个镇民：请选好玩家，放上他们真实身份的标记。\n绮月：开局配置：爪牙都是凶星/;
  for (const saved of [false, true]) {
    const game = startGame("s041", 8);
    tap("plan-generate");
    if (saved) tap("plan-save", "0");
    assert.match(app.innerHTML, /<p>1 名恶魔（绮月）、1 名爪牙（凶星）拿的是镇民标记/, "on the card, before it is applied");
    assert.ok(!game().storyteller.setupNotes);
    tap("plan-apply", saved ? "saved" : "0");
    assert.match(game().storyteller.setupNotes, reminder);
    assert.ok(game().players.every(({ trueRole }) => trueRole));
    assert.equal(new Set(game().players.map(({ trueRole }) => trueRole)).size, 8);
  }
  assert.deepEqual(alerts, []);
});

test("卡扎力 and 堤丰之首: the storyteller is told that the minions are not in the bag", async (t) => {
  const { actions, app, startGame } = await loadNotes(t);
  for (const name of ["卡扎力", "堤丰之首"]) {
    const role = named(name);
    const game = startGame(scriptOf(role.id).id, 9);
    game().players[0].trueRole = name;
    const root = { querySelector: (query) => ({ selectedOptions: query.includes("required") ? [{ value: role.id }] : [] }) };
    actions.applySetupPlan({ closest: () => root, dataset: {} }, "plan-generate");
    assert.match(app.innerHTML, new RegExp(`${name} 会影响开局配置</strong>\\s*<p>开局配置：爪牙标记不放进袋子，换成善良角色标记`), "of the role in play");
    assert.match(app.innerHTML, /<p>开局配置：爪牙标记不放进袋子/, "and on the plan");
  }
});

test("dealing again replaces the reminders of the last deal and keeps what the storyteller typed", async (t) => {
  const { actions, startGame } = await loadNotes(t);
  const game = startGame("s001", 8); // 暗流涌动: the 男爵 and the 酒鬼 both leave reminders
  game().storyteller.setupNotes = "小明第一次玩";
  let withBaron = 0;
  for (let deal = 0; deal < 60; deal += 1) {
    actions.assignRandomStorytellerRoles();
    const lines = game().storyteller.setupNotes.split("\n");
    const hasBaron = game().players.some((player) => player.trueRole === "男爵");
    withBaron += hasBaron;
    assert.equal(lines[0], "小明第一次玩");
    assert.equal(new Set(lines).size, lines.length, lines.join("\n"));
    assert.equal(lines.some((line) => line.startsWith("男爵：")), hasBaron, lines.join("\n"));
    assert.ok(lines.filter((line) => /拿的是镇民标记/.test(line)).length <= 1);
  }
  assert.ok(withBaron > 0 && withBaron < 60, "both kinds of deal were seen");
});

test("dealing again replaces the lines about covered characters as well, whatever numbers they name", async (t) => {
  const { actions, startGame } = await loadNotes(t);
  const game = startGame("s041", 8); // 众星捧月: 绮月 and 凶星 are both covered
  game().storyteller.setupNotes = [
    "拿的是镇民标记的人坐 3 号", // typed by hand
    "2 名爪牙（凶星）拿的是镇民标记，已多发 2 个镇民：请选好玩家，放上他们真实身份的标记。",
  ].join("\n");
  for (let deal = 0; deal < 3; deal += 1) {
    actions.assignRandomStorytellerRoles();
    const lines = game().storyteller.setupNotes.split("\n");
    assert.equal(lines[0], "拿的是镇民标记的人坐 3 号");
    assert.deepEqual(lines.filter((line) => /已多发/.test(line)).map((line) => line.split("拿的")[0]), ["1 名恶魔（绮月）、1 名爪牙（凶星）"]);
    assert.equal(lines.filter((line) => line.startsWith("绮月：")).length, 1, lines.join("\n"));
  }
});

const COUNT = String.raw`(\d+(?:/\d+|（[^）]*）))`;

/** What 开局检查 says on the page: the numbers of each type, and whether they are right. */
function readCheck(app) {
  const text = app.innerHTML.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const numbers = [["townsfolk", "镇民"], ["outsider", "外来者"], ["minion", "爪牙"], ["demon", "恶魔"]].map(([type, label]) => {
    const [, cell] = app.innerHTML.match(new RegExp(`<li class="is-(?:ok|warn)" data-type="${type}">\\s*<strong>(?:! )?([^<]*)<`));
    // 「5 / 5」 in its cell; what may be more than one number is written out under the cells.
    return cell.includes("/") ? cell.replaceAll(" ", "") : text.match(new RegExp(`${label} ${COUNT}`))[1];
  });
  return [numbers.join(" "), text.match(/类型人数\S+/)[0]];
}

test("开局检查 allows the numbers that the characters in play ask for", async (t) => {
  const { app, load, notes, state } = await loadNotes(t);
  const { renderNotesPage } = await load("notes/notes-shell.js");
  const plainRoles = (type) => roles.filter((role) => role.type === type && role.setupMeta.setupAlertLevel === "none").map(({ name }) => name);
  /** A free game with these many townsfolk and outsiders and the named others; what the check says of it. */
  const check = (townsfolk, outsider, others, { fabledRoleIds = [], marks = {} } = {}) => {
    const names = [...plainRoles("townsfolk").slice(0, townsfolk), ...plainRoles("outsider").slice(0, outsider), ...others];
    const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: names.length, mode: "storyteller", fabledRoleIds });
    names.forEach((name, index) => { game.players[index].trueRole = name; });
    Object.entries(marks).forEach(([name, mark]) => { game.players[names.indexOf(name)].storytellerNotes = mark; });
    Object.assign(state.notes, { games: [game], activeGameId: game.id });
    Object.assign(state.notes.ui, { screen: "game", activeTab: "storyteller" });
    renderNotesPage();
    return readCheck(app);
  };
  const adjusted = "类型人数符合配置（含角色增减）";
  const wrong = "类型人数需要复核";

  assert.deepEqual(check(5, 1, ["投毒者", "小恶魔"]), ["5/5 1/1 1/1 1/1", "类型人数符合标准配置"]);
  // 男爵 [+2 外来者]
  assert.deepEqual(check(3, 3, ["男爵", "小恶魔"]), ["3/3 3/3 1/1 1/1", adjusted]);
  assert.deepEqual(check(5, 1, ["男爵", "小恶魔"]), ["5/3 1/3 1/1 1/1", wrong]);
  // 教父 [-1或+1外来者]: either, not the number in between.
  assert.deepEqual(check(6, 1, ["教父", "小恶魔"]), ["6/6 1（应为 1 或 3） 1/1 1/1", adjusted]);
  assert.deepEqual(check(4, 3, ["教父", "小恶魔"]), ["4/4 3（应为 1 或 3） 1/1 1/1", adjusted]);
  assert.deepEqual(check(5, 2, ["教父", "小恶魔"]), ["5（应为 4 或 6） 2（应为 1 或 3） 1/1 1/1", wrong]);
  // The minions and the demon are held to their numbers as before.
  assert.deepEqual(check(4, 1, ["男爵", "投毒者", "小恶魔"]), ["4/3 1/3 2/1 1/1", wrong]);
  // 气球驾驶员 [+0~1外来者], unless the one who holds the token is the 酒鬼.
  assert.deepEqual(check(4, 1, ["气球驾驶员", "投毒者", "小恶魔"]), ["5/5 1（应为 1 或 2） 1/1 1/1", "类型人数符合标准配置"]);
  assert.deepEqual(check(5, 0, ["气球驾驶员", "投毒者", "小恶魔"], { marks: { 气球驾驶员: "是酒鬼" } }), ["5/5 1/1 1/1 1/1", "类型人数符合标准配置"]);
  // 哨兵, a fabled one, is in no seat.
  state.roles.push(readYamlFile(path.join(ROLES_DIR, "r127-哨兵.yaml")));
  assert.deepEqual(check(4, 2, ["投毒者", "小恶魔"]), ["4/5 2/1 1/1 1/1", wrong]);
  assert.deepEqual(check(4, 2, ["投毒者", "小恶魔"], { fabledRoleIds: ["r127"] }), ["4/4 2（应为 0~2） 1/1 1/1", adjusted]);
});

test("开局检查 leaves out the numbers there are no seats for", async (t) => {
  const { planner: { getAllowedSetup } } = await loadNotes(t);
  const changes = (...configurationAdjustments) => [{ id: "x", setupMeta: { configurationAdjustments } }];
  const counts = { townsfolk: 5, outsider: 0, minion: 1, demon: 1 };
  const any = { type: "outsider_count", min: -15, max: 15, source: "[外来者数量任意]" };
  // 5 standard seats of 7 are neither minion nor demon.
  assert.deepEqual(getAllowedSetup(changes(any), 7, counts), { demon: [1], minion: [1], outsider: [0, 1, 2, 3, 4, 5], townsfolk: [5] });
  assert.deepEqual(getAllowedSetup(changes(any), 7, { ...counts, demon: 0 }).townsfolk, [0, 1, 2, 3, 4, 5], "never less than none");
  assert.deepEqual(getAllowedSetup(changes({ type: "minion_count", min: 1, max: 2, source: "[+1~2爪牙]" }, any), 5, { ...counts, townsfolk: 0, minion: 3 }),
    { demon: [1], minion: [2, 3], outsider: [0, 1, 2], townsfolk: [1] });
  assert.deepEqual(getAllowedSetup(changes({ type: "minion_count", min: 1, max: 2, source: "[+1~2爪牙]" }, any), 5, { ...counts, demon: 0 }).townsfolk,
    [0, 1, 2], "three minions and two outsiders would leave less than none");
  const tooMany = { type: "outsider_count", min: 9, max: 9, source: "[+9外来者]" };
  assert.deepEqual(getAllowedSetup(changes(tooMany), 7, counts), { demon: [], minion: [], outsider: [], townsfolk: [] });
});

test("开局检查 counts the residents only: a traveller is in no number but their own", async (t) => {
  const { app, core, load, startGame } = await loadNotes(t);
  const { renderNotesPage } = await load("notes/notes-shell.js");
  const game = startGame(scriptOf("r019").id, 7)();
  const names = (type) => roles.filter((role) => role.type === type && role.setupMeta.setupAlertLevel === "none").map(({ name }) => name);
  [...names("townsfolk").slice(0, 5), "投毒者", "小恶魔"].forEach((name, index) => { game.players[index].trueRole = name; });
  renderNotesPage();
  assert.deepEqual(readCheck(app), ["5/5 0/0 1/1 1/1", "类型人数符合标准配置"]);

  game.players.push({ ...structuredClone(game.players[0]), id: "traveller", seat: 8, isTraveller: true, trueRole: names("townsfolk")[5] });
  assert.equal(core.getTravellerPlayers(game).length, 1);
  renderNotesPage();
  assert.deepEqual(readCheck(app), ["5/5 0/0 1/1 1/1", "类型人数符合标准配置"]);
  assert.match(app.innerHTML, /data-type="traveller">\s*<strong>1 \/ 1<\/strong>\s*<span>旅行者</);
});

test("随机分配 deals the outsiders that a 男爵 brings, and 开局检查 agrees", async (t) => {
  const { actions, alerts, app, startGame } = await loadNotes(t);
  const game = startGame("s001", 10);
  const seen = new Set();
  for (let deal = 0; deal < 40; deal += 1) {
    actions.assignRandomStorytellerRoles();
    const dealt = game().players.map(({ trueRole }) => trueRole);
    const hasBaron = dealt.includes("男爵");
    seen.add(hasBaron);
    assert.equal(new Set([...dealt, ...game().storyteller.bluffs]).size, 13, "nobody twice, and three bluffs that are not in play");
    assert.deepEqual(readCheck(app), hasBaron
      ? ["5/5 2/2 2/2 1/1", "类型人数符合配置（含角色增减）"]
      : ["7/7 0/0 2/2 1/1", "类型人数符合标准配置"]);
    assert.equal(/^男爵：/m.test(game().storyteller.setupNotes), hasBaron);
  }
  assert.equal(seen.size, 2);
  assert.deepEqual(alerts, []);
});

/** How often each number of outsiders is dealt together with the first character of `pool`, and how often that one is dealt. */
function dealOutsiders({ castSetup }, base, pool, deals = 300) {
  const numbers = {};
  let times = 0;
  for (let deal = 0; deal < deals; deal += 1) {
    const { dealt } = castSetup(base, pool);
    if (!dealt.includes(pool[0])) continue;
    times += 1;
    const outsiders = dealt.filter(({ type }) => type === "outsider").length;
    numbers[outsiders] = (numbers[outsiders] || 0) + 1;
  }
  return { numbers, times };
}

test("随机分配 takes outsiders away, and picks among the numbers a text leaves open", async (t) => {
  const { planner, core: { getStandardSetup } } = await loadNotes(t);
  const others = [...plain("townsfolk", 13), ...plain("outsider", 4), ...plain("minion", 4), ...plain("demon", 3)];
  const outsiders = (name, count) => Object.keys(dealOutsiders(planner, getStandardSetup(count), [named(name), ...others]).numbers).map(Number);
  assert.deepEqual(outsiders("亡骨魔", 12), [1], "[-1外来者], where two are the standard");
  assert.deepEqual(outsiders("亡骨魔", 10), [0], "none to take away");
  assert.deepEqual(outsiders("教父", 11), [0, 2], "[-1或+1外来者]");
  assert.deepEqual(outsiders("教父", 10), [1]);
  assert.deepEqual(outsiders("限", 10), [0, 1, 2, 3, 4], "[外来者数量任意], as far as there are any");
  assert.deepEqual(outsiders("气球驾驶员", 10), [0, 1], "[+0~1外来者]");
  assert.deepEqual(outsiders("铁匠", 10), [1], "a townsfolk that makes room for an outsider");
  assert.deepEqual(outsiders("无神论者", 11), [1], "without any evil character, townsfolk fill the seats");
});

test("a character that changes the numbers is dealt about as often as any other of its type", async (t) => {
  const { planner, core: { getStandardSetup } } = await loadNotes(t);
  const deals = 3000;
  const often = (name, count) => {
    const { type } = named(name);
    const number = { townsfolk: 13, outsider: 4, minion: 4, demon: 4 };
    number[type] -= 1;
    const pool = [named(name), ...Object.entries(number).flatMap(([other, size]) => plain(other, size))];
    return dealOutsiders(planner, getStandardSetup(count), pool, deals).times / deals;
  };
  // Seats of the type by the number of its characters; 3000 deals are within 0.03 of that but for one time in a thousand.
  const near = (name, count, share) => {
    const measured = often(name, count);
    assert.ok(Math.abs(measured - share) < 0.06, `${name} ${count} 人: ${measured}, not ${share}`);
  };
  for (const minion of ["男爵", "教父", "限", "召唤师", "敲诈犯"]) near(minion, 10, 2 / 4);
  for (const demon of ["方古", "亡骨魔", "盟主", "堤丰之首"]) near(demon, 12, 1 / 4);
  near("气球驾驶员", 10, 7 / 13);
  near("无神论者", 10, 7 / 13);
});

test("published scripts: 随机分配 deals numbers that pass 开局检查, or says which type is too few", async (t) => {
  const { planner: { castSetup, getAllowedSetup, isCoveringRole }, core: { getStandardSetup } } = await loadNotes(t);
  for (const script of scripts) {
    const pool = scriptPool(script);
    const fabled = (script.fabledIds || []).map((id) => readYamlFile(path.join(ROLES_DIR, roleFiles.get(id)))).filter(({ type }) => type === "fabled");
    for (const count of PLAYER_COUNTS) {
      const where = `${script.id} ${script.name} ${count} 人`;
      const base = getStandardSetup(count);
      for (let deal = 0; deal < 25; deal += 1) {
        const { dealt, cover, missing } = castSetup(base, pool, fabled);
        if (missing) {
          // As before: the script has fewer of them than the standard numbers ask for.
          const covering = pool.filter(isCoveringRole);
          const some = pool.filter((role) => role.type === missing && (role.setupMeta.randomAssignable || covering.includes(role)));
          assert.ok(some.length < base[missing] + (missing === "townsfolk" ? covering.length : 0), `${where}: ${missing}`);
          break;
        }
        assert.equal(new Set(dealt).size, count, where);
        const counts = countTypes([...dealt, ...cover].map(({ id }) => id));
        counts.townsfolk -= cover.length;
        const allowed = getAllowedSetup([...dealt, ...cover, ...fabled], count, counts, pool);
        for (const [type, number] of Object.entries(counts)) {
          assert.ok(allowed[type].includes(number), `${where} ${type}: ${number} / ${allowed[type]}`);
        }
      }
    }
  }
});

test("where no setup fits the texts, 随机分配 still deals the standard numbers and 开局检查 asks to look again", async (t) => {
  const { actions, alerts, app, load, notes, state } = await loadNotes(t);
  state.roles.push(readYamlFile(path.join(ROLES_DIR, roleFiles.get("r1039"))));
  const deal = (customRoleIds, playerCount, fabledRoleIds = []) => {
    const game = notes.createGameFromSetup({ scriptMode: "custom", customRoleIds, playerCount, mode: "storyteller", fabledRoleIds });
    Object.assign(state.notes, { games: [game], activeGameId: game.id });
    Object.assign(state.notes.ui, { screen: "game", activeTab: "storyteller" });
    actions.assignRandomStorytellerRoles();
    return readCheck(app);
  };
  await load("notes/notes-shell.js");
  const some = (type, number) => roles.filter((role) => role.type === type && role.setupMeta.setupAlertLevel === "none").slice(0, number).map(({ id }) => id);
  // A 男爵 as the only minion, and no outsider to go with it.
  assert.deepEqual(deal([...some("townsfolk", 9), "r019", ...some("demon", 1)], 7), ["5/3 0/2 1/1 1/1", "类型人数需要复核"]);
  // 乾坤如意袋 [+1外来者] [+1爪牙], a fabled one, is in no seat and counts as well.
  assert.deepEqual(deal([...some("townsfolk", 9), ...some("outsider", 3), ...some("minion", 4), ...some("demon", 1)], 10, ["r1039"]),
    ["5/5 1/1 3/3 1/1", "类型人数符合配置（含角色增减）"]);
  assert.deepEqual(alerts, []);
});

const adjusted = "类型人数符合配置（含角色增减）";
const wrong = "类型人数需要复核";
const on = (roleId) => scripts.filter(({ roleIds }) => roleIds?.includes(roleId));

/** 开局检查 of a game with the `named` ones and plain roles: `numbers` are the townsfolk, outsiders, minions and demons. */
async function openCheck(t) {
  const { app, core, load, startGame } = await loadNotes(t);
  const { renderNotesPage } = await load("notes/notes-shell.js");
  const check = (script, numbers, named = [], { mark = "", seats, change = {} } = {}) => {
    const plain = [...new Set([...scriptPool(script), ...roles])].filter((role) => role.setupMeta.setupAlertLevel === "none");
    const dealt = ["townsfolk", "outsider", "minion", "demon"].flatMap((type, index) =>
      plain.filter((role) => role.type === type).slice(0, numbers[index]).map(({ name }) => name));
    const names = [...named, ...dealt];
    const game = Object.assign(startGame(script.id, seats || names.length)(), change);
    names.forEach((name, index) => {
      game.players[index].trueRole = name;
      if (mark && index >= named.length) game.players[index].storytellerNotes = mark;
    });
    renderNotesPage();
    return readCheck(app);
  };
  return { check, getStandardSetup: core.getStandardSetup };
}

test("开局检查 knows how a game looks after the tokens were changed by hand: 小怪宝, 心魔, 妄想乐园", async (t) => {
  const { check } = await openCheck(t);

  // 小怪宝 [+1爪牙]: nobody holds it. Eight players: five townsfolk, one of each other type.
  assert.ok(on("r103").length >= 4, "the scripts with it are read");
  for (const script of on("r103")) {
    assert.deepEqual(check(script, [5, 1, 1, 0], ["小怪宝"]), ["5/5 1/1 1/1 1/1", "类型人数符合标准配置"], "as it is dealt");
    assert.deepEqual(check(script, [5, 1, 2, 0]), ["5/5 1/1 2/2 0/0", adjusted], script.name);
    assert.deepEqual(check(script, [5, 1, 1, 1]), ["5/5 1/1 1/1 1/1", "类型人数符合标准配置"]);
    assert.deepEqual(check(script, [6, 1, 1, 0]), ["6/5 1/1 1/1 0/1", wrong], "no demon, and no minion for it: asks for the demon");
    assert.deepEqual(check(script, [4, 1, 2, 1])[1], wrong);
  }

  // 心魔 [+1镇民]: a townsfolk more in its place.
  const [possessed] = on("r379");
  assert.deepEqual(check(possessed, [6, 0, 1, 1]), ["6/6 0/0 1/1 1/1", adjusted]);
  assert.deepEqual(check(possessed, [5, 0, 1, 1], ["心魔"])[1], "类型人数符合标准配置");
  assert.deepEqual(check(possessed, [7, 0, 0, 1])[1], wrong);

  // 妄想乐园: two to four of them, no minion, and every good player a 乐园游民 with a minion's token.
  const [paradise] = on("r547");
  for (const demons of [2, 3, 4]) {
    const [counts, says] = check(paradise, [0, 0, 6, 0], Array(demons).fill("妄想乐园"), { mark: "是乐园游民" });
    assert.match(counts, new RegExp(`^0/0 6（应为 0~\\d+） 0/0 ${demons}（应为 2~4）$`));
    assert.equal(says, adjusted);
  }
  assert.equal(check(paradise, [0, 0, 6, 0], Array(2).fill("妄想乐园"))[1], wrong, "real minions");
  assert.equal(check(paradise, [0, 0, 6, 0], Array(5).fill("妄想乐园"), { mark: "是乐园游民" })[1], wrong);
  // Somebody holds it, unlike 小怪宝: without it two demons and no minion are a mistake, with it they are not on any script.
  assert.deepEqual(check(paradise, [5, 1, 0, 2]), ["5/5 1/1 0/1 2/1", wrong]);
  assert.equal(check(scriptOf("r019"), [0, 0, 6, 0], Array(2).fill("妄想乐园"), { mark: "是乐园游民", change: { scriptMode: "free" } })[1], adjusted);
});

test("开局检查 asks for the dealt numbers until every type fits the ones after the change", async (t) => {
  const { check, getStandardSetup } = await openCheck(t);
  for (const script of ["r103", "r379", "r547"].flatMap(on)) {
    for (const seats of PLAYER_COUNTS) {
      const { townsfolk, outsider, minion, demon } = getStandardSetup(seats);
      assert.deepEqual(check(script, [0, 0, 0, 0], [], { seats }), [`0/${townsfolk} 0/${outsider} 0/${minion} 0/${demon}`, wrong], `${script.name} ${seats}`);
    }
  }
  const [monster] = on("r103");
  assert.deepEqual(check(monster, [5, 1, 0, 0], [], { seats: 8 }), ["5/5 1/1 0/1 0/1", wrong]);
  assert.deepEqual(check(monster, [5, 1, 1, 0], [], { seats: 8 }), ["5/5 1/1 1/1 0/1", wrong], "one seat left: for the demon");
  assert.deepEqual(check(monster, [4, 1, 2, 0], [], { seats: 8 }), ["4/5 1/1 2/1 0/1", wrong], "one townsfolk short of the change");
  assert.deepEqual(check(monster, [5, 1, 2, 0], [], { seats: 8 }), ["5/5 1/1 2/2 0/0", adjusted]);
  const [possessed] = on("r379");
  assert.deepEqual(check(possessed, [5, 0, 1, 1], [], { seats: 8 }), ["5/5 0/1 1/1 1/1", wrong]);
  const [paradise] = on("r547");
  assert.deepEqual(check(paradise, [0, 0, 3, 0], ["妄想乐园"], { mark: "是乐园游民", seats: 8 }), ["0/6 3/1 0/0 1/1", wrong]);
});

test("开局检查 with every character to choose from does not take a missing demon for 小怪宝", async (t) => {
  const { app, load, notes, state } = await loadNotes(t);
  const { renderNotesPage } = await load("notes/notes-shell.js");
  const names = ["townsfolk", "outsider", "minion"].flatMap((type, index) => roles
    .filter((role) => role.type === type && role.setupMeta.setupAlertLevel === "none").slice(0, [5, 1, 2][index]).map(({ name }) => name));
  const game = notes.createGameFromSetup({ scriptMode: "free", playerCount: 8, mode: "storyteller" });
  names.forEach((name, index) => { game.players[index].trueRole = name; });
  Object.assign(state.notes, { games: [game], activeGameId: game.id });
  Object.assign(state.notes.ui, { screen: "game", activeTab: "storyteller" });
  renderNotesPage();
  assert.deepEqual(readCheck(app), ["5/5 1/1 2/1 0/1", "类型人数需要复核"]);
  Object.assign(game, { scriptMode: "script", scriptId: "s999", scriptName: "站里没有的板子" });
  renderNotesPage();
  assert.deepEqual(readCheck(app), ["5/5 1/1 2/1 0/1", "类型人数需要复核"], "nor for a script that is not here");
  const chosen = roles.filter(({ name }) => names.includes(name)).map(({ id }) => id);
  Object.assign(game, { scriptMode: "custom", customRoleIds: [...chosen, "r103"] });
  renderNotesPage();
  assert.equal(readCheck(app)[1], "类型人数符合配置（含角色增减）", "a list of one's own with 小怪宝 on it");
});

test("published scripts: every planned setup passes 开局检查", async (t) => {
  const { planner: { getAllowedSetup, setupCandidates } } = await loadNotes(t);
  for (const script of scripts) {
    for (const count of [6, 9, 13]) {
      for (const { ids, cover = [] } of setupCandidates(scriptPool(script), count, [], [])) {
        const counts = countTypes([...ids, ...cover]);
        counts.townsfolk -= cover.length;
        const allowed = getAllowedSetup([...ids, ...cover].map((id) => roleById.get(id)), count, counts);
        for (const [type, number] of Object.entries(counts)) {
          assert.ok(allowed[type].includes(number), `${script.name} ${count} 人 ${type}: ${number} / ${allowed[type]}`);
        }
      }
    }
  }
});
