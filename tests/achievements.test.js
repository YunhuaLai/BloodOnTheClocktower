// 成就系统：从对局和成长档案算事实、解锁记录（永久、按天记）、存档兼容、成就墙和解锁提示。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const ROLES = [
  { id: "r-wash", name: "洗衣妇", type: "townsfolk" },
  { id: "r-chef", name: "厨师", type: "townsfolk" },
  { id: "r-drunk", name: "酒鬼", type: "outsider" },
  { id: "r-poison", name: "投毒者", type: "minion" },
  { id: "r-imp", name: "小恶魔", type: "demon" },
  { id: "r-thief", name: "窃贼", type: "traveller" },
  // 自制角色和官方同名：按名字找时认先出现的那个。
  { id: "r-imp-homebrew", name: "小恶魔", type: "townsfolk" },
];

async function loadFrontend(t, entries = []) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-achievements-"));
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const storage = new Map(entries);
  const writes = [];
  const previous = { window: global.window, document: global.document };
  global.document = { querySelector: () => null };
  global.window = {
    setTimeout,
    clearTimeout,
    addEventListener() {},
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        writes.push(key);
        storage.set(key, String(value));
      },
      removeItem: (key) => storage.delete(key),
    },
  };
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  t.after(async () => {
    global.window = previous.window;
    global.document = previous.document;
    await removeTempDirectory(directory);
  });
  return {
    catalog: await load("achievements/catalog.js"),
    store: await load("achievements/store.js"),
    render: await load("achievements/render.js"),
    load,
    storage,
    writes,
  };
}

// 一局玩家视角的对局：自己坐 1 号；settlement 里自己那一行按参数填。
function playerGame({ id = "g", endedAt = "2026-12-01T10:00:00Z", winner = "good", self = {}, status = "alive", scriptId = "s001", scriptName = "暗流涌动", players = 5, ...rest } = {}) {
  const seats = Array.from({ length: players }, (_, i) => ({ id: `${id}-p${i + 1}`, seat: i + 1, status: i === 0 ? status : "alive" }));
  return {
    id, mode: "player", selfSeat: 1, scriptMode: "script", scriptId, scriptName, endedAt,
    players: seats,
    settlement: { winner, players: [{ id: `${id}-p1`, initialRole: "洗衣妇", initialAlignment: "good", finalRole: "洗衣妇", finalAlignment: "good", ...self }] },
    ...rest,
  };
}

test("记录类：对局数、说书场次、剧本（角色来源不算剧本，经典剧本按名字也认）、15 人局", async (t) => {
  const { catalog } = await loadFrontend(t);
  const facts = catalog.collectFacts({
    catalog: ROLES,
    games: [
      { id: "a", mode: "player", scriptId: "s001", scriptName: "暗流涌动", players: [] },
      { id: "b", mode: "player", scriptId: "", scriptName: "黯月初升", players: [] },
      { id: "c", mode: "storyteller", scriptMode: "free", scriptName: "全部角色", players: Array.from({ length: 15 }, (_, i) => ({ seat: i + 1 })) },
      { id: "d", mode: "player", scriptMode: "custom", scriptName: "自选角色", players: [] },
      { id: "e", mode: "player", scriptMode: "custom", scriptName: "我们的自制板", players: [] },
      { id: "f", mode: "player", scriptId: "s100", scriptName: "某个剧本", players: [] },
      null,
    ],
  });
  assert.equal(facts.games, 6);
  assert.equal(facts.storyteller, 1);
  assert.equal(facts.scripts, 4, "s001、s002、自制板、s100");
  assert.equal(facts.classics, 2);
  assert.equal(facts.bigTable, 1);
});

test("胜负类按赛后结算：未结束、胜方或自己阵营未知的不算；连胜按结束时间排；死后获胜、恶魔获胜、倒戈", async (t) => {
  const { catalog } = await loadFrontend(t);
  const games = [
    // 按结束时间：赢（死后）、赢（恶魔，邪恶）、输、赢、赢、赢 → 最长连胜 3。数组顺序故意打乱。
    playerGame({ id: "w4", endedAt: "2026-12-04T10:00:00Z" }),
    playerGame({ id: "w1", endedAt: "2026-12-01T10:00:00Z", status: "executed" }),
    playerGame({ id: "w2", endedAt: "2026-12-02T10:00:00Z", winner: "evil", self: { initialRole: "洗衣妇", finalRole: "小恶魔", finalAlignment: "evil" } }),
    playerGame({ id: "l3", endedAt: "2026-12-03T10:00:00Z", winner: "evil" }),
    playerGame({ id: "w5", endedAt: "2026-12-05T10:00:00Z" }),
    playerGame({ id: "w6", endedAt: "2026-12-06T10:00:00Z" }),
    playerGame({ id: "open", endedAt: null }),
    playerGame({ id: "unknown-winner", winner: "" }),
    playerGame({ id: "unknown-team", self: { finalAlignment: "" } }),
    { ...playerGame({ id: "host" }), mode: "storyteller" },
  ];
  const facts = catalog.collectFacts({ games, catalog: ROLES });
  assert.equal(facts.wins, 5);
  assert.equal(facts.goodWins, 4);
  assert.equal(facts.evilWins, 1);
  assert.equal(facts.winStreak, 3);
  assert.equal(facts.deadWins, 1);
  assert.equal(facts.demonWins, 1, "按名字找到的是官方小恶魔（恶魔），不是同名自制角色");
  assert.equal(facts.turned, 1, "w2 初始善良、最终邪恶");
});

test("死亡不确定、已经不是恶魔的获胜，不会误解锁（解锁收不回来）", async (t) => {
  const { catalog } = await loadFrontend(t);
  const facts = (game) => catalog.collectFacts({ games: [game], catalog: ROLES });
  for (const [status, expected] of [["alive", 0], ["unclear", 0], ["", 0], ["night-dead", 1], ["executed", 1]]) {
    assert.equal(facts(playerGame({ status })).deadWins, expected, `状态 ${status || "空"}`);
  }
  // 开局是恶魔，换成镇民后跟善良一起赢。
  const swapped = facts(playerGame({ self: { initialRole: "小恶魔", initialAlignment: "evil", finalRole: "洗衣妇", finalAlignment: "good" } }));
  assert.deepEqual([swapped.wins, swapped.demonWins], [1, 0]);
  // 最终身份没填：按初始身份算。
  const unfilled = facts(playerGame({ winner: "evil", self: { initialRole: "小恶魔", initialAlignment: "evil", finalRole: "", finalAlignment: "evil" } }));
  assert.equal(unfilled.demonWins, 1);
});

test("扮演过的角色：结算的初始和最终身份，加上图鉴「玩过」；四类和旅行者", async (t) => {
  const { catalog } = await loadFrontend(t);
  const facts = catalog.collectFacts({
    catalog: ROLES,
    games: [
      playerGame({ id: "a", self: { initialRole: "酒鬼", finalRole: "r-imp" } }),
      playerGame({ id: "b", self: { initialRole: "没有这个角色", finalRole: "" } }),
      // 没结束的对局不算扮演过。
      playerGame({ id: "c", endedAt: null, self: { initialRole: "投毒者" } }),
    ],
    club: { days: [], book: { "r-chef": "玩过", "r-thief": "玩过", "r-poison": "想玩", "不存在": "玩过" } },
  });
  assert.equal(facts.roles, 4, "酒鬼、小恶魔、厨师、窃贼");
  assert.equal(facts.roleTypes, 3, "镇民、外来者、恶魔；投毒者只是想玩");
  assert.equal(facts.travellers, 1);
});

test("每日推理：去重、忽略坏日期，连续天数跨月", async (t) => {
  const { catalog } = await loadFrontend(t);
  const facts = catalog.collectFacts({ club: { book: {}, days: ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-01", "2026-12-03", "昨天", 5] } });
  assert.equal(facts.puzzles, 4);
  assert.equal(facts.puzzleStreak, 3);
  assert.equal(catalog.collectFacts({ club: { book: {}, days: [] } }).puzzleStreak, 0);
});

test("每日推理：补做的往日题算进总数，不算连续；只看过答案、写坏了的不算", async (t) => {
  const { catalog } = await loadFrontend(t);
  const facts = catalog.collectFacts({ club: {
    book: {}, days: ["2026-12-24", "2026-12-25"],
    puzzles: {
      "2026-12-22": { solved: "2026-12-25" }, "2026-12-23": { solved: "2026-12-25" }, "2026-12-25": { solved: "2026-12-25" },
      "2026-12-21": { revealed: true }, "昨天": { solved: "2026-12-25" }, "2026-12-26": null, "2026-12-27": { solved: true },
    },
  } });
  assert.equal(facts.puzzles, 4);
  assert.equal(facts.puzzleStreak, 2);
});

test("猜中恶魔沿用详细统计的口径", async (t) => {
  const { catalog } = await loadFrontend(t);
  const game = playerGame({ id: "g", players: 3, phaseType: "day", phaseNumber: 2 });
  game.settlement.players = [
    { id: "g-p1", finalRole: "洗衣妇", finalAlignment: "good" },
    { id: "g-p2", finalRole: "小恶魔", finalAlignment: "evil" },
    { id: "g-p3", finalRole: "厨师", finalAlignment: "good" },
  ];
  game.phaseSnapshots = { 5: { players: [{ id: "g-p1" }, { id: "g-p2", guessedRole: "恶魔" }, { id: "g-p3" }] } };
  assert.equal(catalog.collectFacts({ games: [game], catalog: ROLES }).demonHits, 1);
  game.phaseSnapshots[5].players[1].guessedRole = "";
  game.phaseSnapshots[5].players[2].guessedRole = "r-imp";
  assert.equal(catalog.collectFacts({ games: [game], catalog: ROLES }).demonHits, 0);
});

test("解锁按天记下、永久保留；没给日期只算不记；看过的不再标新；坏记录丢掉、未知成就保留", async (t) => {
  const { catalog } = await loadFrontend(t);
  const facts = catalog.collectFacts({ games: [{ id: "a", mode: "player", players: [] }], catalog: ROLES });

  const first = catalog.computeAchievements(facts, {}, "2026-12-22");
  assert.deepEqual(first.fresh.map((item) => item.id), ["first-note"]);
  assert.equal(first.unlocked["first-note"], "2026-12-22");
  const note = first.items.find((item) => item.id === "first-note");
  assert.deepEqual([note.unlocked, note.isNew, note.current, note.target], [true, true, 1, 1]);
  const ten = first.items.find((item) => item.id === "notes-10");
  assert.deepEqual([ten.unlocked, ten.current, ten.target, ten.unlockedAt], [false, 1, 10, ""]);

  // 对局删光了：已经解锁的不收回，也不会再算一次「新解锁」。
  const later = catalog.computeAchievements(catalog.collectFacts({}), { unlocked: first.unlocked, seen: ["first-note"] }, "2026-12-23");
  assert.deepEqual(later.fresh, []);
  const kept = later.items.find((item) => item.id === "first-note");
  assert.deepEqual([kept.unlocked, kept.unlockedAt, kept.isNew], [true, "2026-12-22", false]);

  const dry = catalog.computeAchievements(facts, {});
  assert.deepEqual([dry.fresh, dry.unlocked], [[], {}]);
  assert.equal(dry.items.find((item) => item.id === "first-note").unlocked, true);

  const cleaned = catalog.computeAchievements(catalog.collectFacts({}), { unlocked: { "future-badge": "2027-01-01", "first-note": "昨天", "notes-10": 3 } }, "2026-12-22");
  assert.deepEqual(cleaned.unlocked, { "future-badge": "2027-01-01" });

  // 进度不超过目标。
  const many = catalog.computeAchievements({ ...catalog.collectFacts({}), games: 80 }, {}, "2026-12-22");
  assert.equal(many.items.find((item) => item.id === "notes-50").current, 50);
});

test("最近解锁和下一个目标", async (t) => {
  const { catalog } = await loadFrontend(t);
  const { items } = catalog.computeAchievements({ ...catalog.collectFacts({}), games: 8, puzzles: 1 },
    { unlocked: { "puzzle-1": "2026-12-20", "first-note": "2026-12-21" } }, "2026-12-22");
  assert.deepEqual(catalog.recentAchievements(items, 2).map((item) => item.id), ["first-note", "puzzle-1"]);
  assert.equal(catalog.nextAchievement(items).id, "notes-10", "8/10 是完成比例最高的");
  const none = catalog.computeAchievements(catalog.collectFacts({}), {}, "").items;
  assert.equal(catalog.nextAchievement(none).id, "first-note");
});

test("成长档案存取：旧存档补上解锁字段，坏存档报错不覆盖，没改动不写存储", async (t) => {
  const key = "player-profile:v1:guest:club";
  const { store, storage, writes } = await loadFrontend(t, [[key, JSON.stringify({ days: ["2026-12-01"], book: { a: "玩过" } })]]);
  assert.equal(store.clubKey(""), key);
  assert.equal(store.clubKey("account:u1"), "player-profile:v1:account:u1:club");
  assert.deepEqual(store.readClub(key), { days: ["2026-12-01"], book: { a: "玩过" }, unlocked: {}, seen: [] });
  assert.deepEqual(store.readClub("missing"), { days: [], book: {}, unlocked: {}, seen: [] });

  store.updateClub(key, (club) => club);
  assert.deepEqual(writes, []);
  store.updateClub(key, (club) => ({ ...club, unlocked: { "puzzle-1": "2026-12-01" }, seen: ["puzzle-1"] }));
  assert.deepEqual(JSON.parse(storage.get(key)).unlocked, { "puzzle-1": "2026-12-01" });

  storage.set(key, "{oops");
  assert.throws(() => store.readClub(key));
  assert.throws(() => store.updateClub(key, (club) => club));
  assert.equal(storage.get(key), "{oops");
  storage.set(key, JSON.stringify({ days: "x", book: {} }));
  assert.throws(() => store.readClub(key));
});

test("对局页记录解锁：只在有新成就时写档案，第二次不再报；档案坏了不覆盖", async (t) => {
  const key = "player-profile:v1:guest:club";
  const { load, storage, writes } = await loadFrontend(t);
  const { state } = await load("state.js");
  state.roles = ROLES;
  const notify = await load("achievements/notify.js");
  const games = [playerGame({ id: "a" })];

  const fresh = notify.recordAchievements({ space: "", games });
  assert.deepEqual(fresh.map((item) => item.id).sort(), ["first-note", "first-win"]);
  const saved = JSON.parse(storage.get(key));
  assert.deepEqual(Object.keys(saved.unlocked).sort(), ["first-note", "first-win"]);
  assert.deepEqual([saved.days, saved.book, saved.seen], [[], {}, []]);

  const count = writes.length;
  assert.deepEqual(notify.recordAchievements({ space: "", games }), []);
  assert.equal(writes.length, count);

  storage.set(key, "{oops");
  assert.deepEqual(notify.recordAchievements({ space: "", games }), []);
  assert.equal(storage.get(key), "{oops");
});

test("解锁提示：放进打开的模态框，几项成就合在一条里，内容转义", async (t) => {
  const { load } = await loadFrontend(t);
  const notify = await load("achievements/notify.js");
  const appended = [];
  const removed = [];
  const dialog = { append: (node) => appended.push(node) };
  const closeButton = {};
  global.document = {
    querySelector: (selector) => (selector === "dialog[open]" ? dialog : null),
    body: { append: () => assert.fail("有模态框时不应放进 body") },
    createElement() {
      return {
        attributes: {},
        listeners: {},
        innerHTML: "",
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, listener) { this.listeners[type] = listener; },
        querySelector: (selector) => (selector === "button" ? closeButton : { addEventListener() {} }),
        closest: () => null,
        remove() { removed.push(this); },
      };
    },
  };
  const toast = notify.showAchievementToast([
    { glyph: "<", title: "旗开得胜" },
    { glyph: "光", title: "正义<之光>" },
  ]);
  assert.equal(appended[0], toast);
  assert.equal(toast.attributes.role, "status");
  assert.equal(toast.innerHTML, "", "先放进页面再填内容");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.match(toast.innerHTML, /解锁 2 项成就/);
  assert.match(toast.innerHTML, /旗开得胜、正义&lt;之光&gt;/);
  assert.match(toast.innerHTML, /&lt;<\/span>/);
  assert.match(toast.innerHTML, /href="\/profile#achievements"/);
  closeButton.onclick();
  assert.deepEqual(removed, [toast]);
  assert.equal(notify.showAchievementToast([]), null);
});

test("成就墙：下一个目标、筛选、没解锁的写着进度、新解锁的标记、空筛选提示", async (t) => {
  const { catalog, render } = await loadFrontend(t);
  const { items } = catalog.computeAchievements({ ...catalog.collectFacts({}), games: 3 }, { unlocked: { "first-note": "2026-12-22" }, seen: [] }, "2026-12-22");
  const facts = { puzzles: 2, roles: 7 };
  const html = render.renderAchievements(items, { filter: "all", open: "notes-10", facts });
  const badge = (id) => html.match(new RegExp(`<button[^>]*data-achievement="${id}"[\\s\\S]*?</button>`))[0];
  const text = (part) => part.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.match(html, /data-achievement-filter="all" aria-pressed="true">全部 25/);
  assert.match(html, /data-achievement-filter="unlocked" aria-pressed="false">已解锁 1</);
  assert.match(html, /data-achievement-filter="locked" aria-pressed="false">未解锁 24</);
  assert.equal(text(badge("first-note")), "记 初次记录 新 ，创建第一局对局笔记，解锁于 2026-12-22");
  assert.equal(text(badge("notes-10")), "笔 笔耕不辍 3 / 10 ，累计记录 10 局对局，3 / 10");
  assert.match(badge("notes-10"), /aria-expanded="true"/);
  assert.match(badge("first-note"), /aria-expanded="false"/);
  assert.match(text(html.match(/<section class="next-achievement"[\s\S]*?<\/section>/)[0]), /下一个目标 笔耕不辍 累计记录 10 局对局（3 \/ 10）/);
  assert.match(html, /解开谜题 2 道，玩过角色 7 个。/);
  assert.doesNotMatch(html, /style=/, "CSP 不允许内联样式");
  // 点开的那一枚：说明、进度或解锁日期。
  const find = (id) => items.find((item) => item.id === id);
  assert.match(text(render.renderAchievementDetail(find("first-note"))), /初次记录 创建第一局对局笔记 解锁于 2026-12-22$/);
  assert.match(text(render.renderAchievementDetail(find("notes-10"))), /笔耕不辍 累计记录 10 局对局 3 \/ 10$/);

  const unlockedOnly = render.renderAchievements(items, { filter: "unlocked" });
  assert.match(unlockedOnly, /<strong>初次记录/);
  assert.doesNotMatch(unlockedOnly, /<strong>笔耕不辍/);
  const lockedOnly = render.renderAchievements(items, { filter: "locked" });
  assert.doesNotMatch(lockedOnly, /<strong>初次记录/);
  assert.match(lockedOnly, /<strong>笔耕不辍/);

  const nothing = catalog.computeAchievements(catalog.collectFacts({}), {}, "").items;
  assert.match(render.renderAchievements(nothing, { filter: "unlocked" }), /还没有解锁的成就/);
  assert.match(render.renderAchievements(nothing), /还没有解锁成就/);
  const all = items.map((item) => ({ ...item, unlocked: true }));
  assert.match(render.renderAchievements(all, { filter: "locked" }), /全部解锁了，了不起！/);
});
