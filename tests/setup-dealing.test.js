// 随机发牌（一键随机、智能身份配置）对着已上架板子的真实资料：原文说不在场、或玩家以为自己是别人的角色
// 不会被直接发出去，[ ] 里的人数生效，发得出牌的人数仍然发得出。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { ROLES_DIR, SCRIPTS_DIR, readYamlCollection, readYamlFile } = require("../scripts/lib/library-io");

const scripts = readYamlCollection(SCRIPTS_DIR).map(({ data }) => data).filter(({ status }) => status === "published");
const usedRoleIds = new Set(scripts.flatMap(({ roleIds }) => roleIds || []));
const roles = fs.readdirSync(ROLES_DIR)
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
  t.after(() => {
    notes.flushNotesState();
    Object.assign(global, previous);
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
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
    alerts, app, load, startGame,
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
  const { planner: { planTokens, setupCandidates }, core: { getStandardSetup } } = await loadNotes(t);
  for (const script of scripts) {
    const pool = scriptPool(script);
    for (const count of PLAYER_COUNTS) {
      const plans = Array.from({ length: 6 }, () => setupCandidates(pool, count, [], [])).flat();
      const where = `${script.id} ${script.name} ${count} 人`;
      if (!plans.length) {
        // Only where the script has too few characters for that many players.
        const { tokens } = planTokens(getStandardSetup(count), pool);
        assert.ok(Object.entries(tokens).some(([type, number]) =>
          pool.filter((role) => role.type === type && role.setupMeta.randomAssignable).length < number), where);
        continue;
      }
      for (const { ids } of plans) {
        assert.equal(new Set(ids).size, count, where);
        assert.deepEqual(ids.filter((id) => !roleById.get(id).setupMeta.randomAssignable), [], where);
        assert.equal(setupCandidates(pool, count, ids, [], true).length, 1, `${where}: can be applied`);
      }
    }
  }
});

test("published scripts: a role that changes the setup is planned with the numbers its text asks for", async (t) => {
  const { planner: { setupCandidates }, core: { getStandardSetup } } = await loadNotes(t);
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
  const { actions, alerts, app, load, planner, startGame } = await loadNotes(t);
  const { buildTruthPlayers } = await load("notes/notes-storyteller-truth.js");
  for (const [count, minions] of [[5, 1], [10, 2], [15, 3]]) {
    const game = startGame("s041", count);
    actions.assignRandomStorytellerRoles();
    assert.deepEqual(alerts, []);
    assert.ok(game().players.every(({ trueRole, trueAlignment }) => trueRole && trueAlignment === "good"));
    assert.match(game().storyteller.setupNotes,
      new RegExp(`^1 名恶魔（绮月）、${minions} 名爪牙（凶星）拿的是镇民标记，已多发 ${minions + 1} 个镇民`));
    const [plan] = planner.setupCandidates(scriptPool(scriptOf("r364")), count, [], []);
    assert.deepEqual(plan.cover, { demon: 1, minion: minions });
  }
  const game = startGame("s041", 7);
  actions.assignRandomStorytellerRoles();
  assert.match(app.innerHTML, /data-marker="是绮月"/);
  game().players[2].storytellerNotes = "是绮月";
  const seat = buildTruthPlayers(game().players, (name) => actions.getRoleByLooseName(name, game())).find((player) => player.seat === 3);
  assert.deepEqual([seat.role.name, seat.shownRole.type, seat.alignment], ["绮月", "townsfolk", "evil"]);
});

test("a covered character makes up for a missing token, one of each at most", async (t) => {
  const { planner: { planTokens } } = await loadNotes(t);
  const covered = { setupMeta: { randomAssignable: false, identityOverlay: { enabled: true, shownRoleTypes: ["townsfolk"] } } };
  const pool = [{ type: "minion", id: "a" }, { type: "minion", id: "提线木偶", ...covered }];
  const sizes = { townsfolk: 7, outsider: 0, minion: 2, demon: 0 };
  assert.deepEqual(planTokens(sizes, pool), { tokens: { ...sizes, townsfolk: 8, minion: 1 }, cover: { minion: 1 } });
  assert.deepEqual(planTokens({ ...sizes, minion: 1 }, pool).cover, {});
  assert.deepEqual(planTokens({ ...sizes, minion: 3 }, pool), { tokens: { ...sizes, minion: 3 }, cover: {} });
  // 疯子 holds a demon token, so an extra townsfolk does not stand for it.
  const lunatic = { type: "outsider", id: "疯子", setupMeta: { randomAssignable: false, identityOverlay: { enabled: true, shownRoleTypes: ["demon"] } } };
  assert.deepEqual(planTokens({ ...sizes, outsider: 1, minion: 1 }, [...pool, lunatic]).cover, {});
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
