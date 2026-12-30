const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

async function loadHome(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-home-nav-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  const storage = new Map();
  const navLinks = ["home", "wiki", "notes", "teams", "profile"].map((nav) => ({
    dataset: { nav },
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
  }));
  const listeners = []; // what router.js registers on import
  global.window = {
    clearTimeout,
    setTimeout,
    addEventListener: () => {},
    location: { pathname: "/", search: "", hash: "" },
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
    },
  };
  global.document = {
    title: "",
    addEventListener: (type, listener) => listeners.push([type, listener]),
    querySelector: (selector) => (selector === "#app" ? { innerHTML: "" } : null),
    querySelectorAll: (selector) => (selector === ".nav a[data-nav]" ? navLinks : []),
    getElementById: () => null,
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = { home: await load("catalog-home.js"), router: await load("router.js"), nav: await load("site-nav.js"), state: await load("state.js"), notes: await load("notes-state.js"), load, navLinks, listeners };
  t.after(async () => {
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  return modules;
}

const game = (id, updatedAt, extra = {}) => ({
  id,
  title: `对局 ${id}`,
  scriptName: "暗流涌动",
  phaseType: "night",
  phaseNumber: 2,
  playerCount: 7,
  players: Array.from({ length: 7 }, (_, index) => ({ id: `${id}-p${index}`, seat: index + 1, status: index ? "alive" : "executed" })),
  updatedAt,
  ...extra,
});

test("home lists starred games first, then the most recently updated, capped at five", async (t) => {
  const { home } = await loadHome(t);
  const games = [
    game("a", "2026-01-01T00:00:00Z"),
    game("b", "2026-03-01T00:00:00Z"),
    game("c", "2026-02-01T00:00:00Z", { favorite: true }),
    game("d", "2026-04-01T00:00:00Z"),
    game("e", "2026-01-03T00:00:00Z"),
    game("f", "2026-01-02T00:00:00Z"),
  ];
  assert.deepEqual(home.getRecentGames(games).map((item) => item.id), ["c", "d", "b", "e", "f"]);
  assert.equal(games[0].id, "a", "the saved list itself is not reordered");
});

// Local times, as the page reads them: a game belongs to the evening it was started on until six in the morning.
const at = (day, hour, minute = 0) => new Date(2026, 3, day, hour, minute);
const started = (id, createdAt, updatedAt = createdAt, extra = {}) => game(id, updatedAt.toISOString(), { createdAt: createdAt.toISOString(), ...extra });

test("the game in the big line is the last one touched of today's that are neither ended nor archived", async (t) => {
  const { home } = await loadHome(t);
  const now = at(10, 22).getTime();
  const games = [
    started("first", at(10, 14)),
    started("ended", at(10, 15), at(10, 21), { endedAt: at(10, 21).toISOString() }),
    started("archived", at(10, 15), at(10, 20), { archived: true }),
    started("now", at(10, 16), at(10, 19)),
    started("starred", at(10, 17), at(10, 18), { favorite: true }),
  ];
  assert.equal(home.getCurrentGame(games, now).id, "now", "a star does not bring an older game back");
  assert.equal(home.getCurrentGame(games.slice(1, 3), now), null);
  assert.equal(home.getCurrentGame([], now), null);
  assert.equal(games[0].id, "first", "the saved list itself is not reordered");
});

test("a game is today's until six in the morning after it was started, whenever it was last touched", async (t) => {
  const { home } = await loadHome(t);
  const isCurrent = (createdAt, now, updatedAt) => Boolean(home.getCurrentGame([started("a", createdAt, updatedAt)], now.getTime()));

  assert.ok(isCurrent(at(10, 20), at(10, 23, 59)));
  assert.ok(isCurrent(at(10, 20), at(11, 0, 1)), "played on past midnight");
  assert.ok(isCurrent(at(10, 20), at(11, 5, 59)));
  assert.ok(!isCurrent(at(10, 20), at(11, 6)));
  assert.ok(isCurrent(at(11, 1), at(11, 5)), "started after midnight, the same night");
  assert.ok(!isCurrent(at(11, 1), at(11, 6)));
  assert.ok(isCurrent(at(11, 6), at(11, 20)));
  assert.ok(!isCurrent(at(9, 20), at(10, 20), at(10, 19)), "yesterday's, although it was touched today");
  assert.equal(home.getCurrentGame([game("a", at(10, 20).toISOString())], at(10, 21).getTime()), null, "no time of creation");
});

test("the day turns at six by the clock, also on the days when the clocks change", async (t) => {
  const { home } = await loadHome(t);
  const timeZone = process.env.TZ;
  t.after(() => {
    if (timeZone === undefined) delete process.env.TZ;
    else process.env.TZ = timeZone;
  });
  process.env.TZ = "Australia/Sydney";
  for (const [month, day, change] of [[3, 5, 1], [9, 4, -1]]) { // the clocks go back on 5 April 2026 and forward on 4 October
    const at = (date, hour, minute = 0) => new Date(2026, month, date, hour, minute);
    assert.equal((at(day, 6) - at(day, 0)) / 3600000, 6 + change, "the clocks do change in this night");
    const isCurrent = (createdAt, now) => home.getCurrentGame([game("g", createdAt.toISOString(), { createdAt: createdAt.toISOString() })], now.getTime()) !== null;
    assert.ok(isCurrent(at(day - 1, 20), at(day, 5, 59)), "still the evening's game just before six");
    assert.ok(!isCurrent(at(day - 1, 20), at(day, 6)), "a new day at six");
    assert.ok(isCurrent(at(day, 6), at(day, 23)), "a game started at six belongs to the new day");
  }
});

test("with a game under way the page leads back into it; otherwise it starts with creating one", async (t) => {
  const { home, state } = await loadHome(t);
  global.window.scrollTo = () => {};
  home.renderHome();
  const draw = (games) => {
    state.state.notes.games = games;
    home.renderHome();
    const hero = state.app.innerHTML.match(/<section class="home-hero[\s\S]*?<\/section>/)[0];
    return {
      title: hero.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1].replace(/<[^>]+>/g, ""),
      line: hero.match(/<p>([^<]*)<\/p>/)?.[1],
      isPitched: hero.includes('<p class="lead">记录座位'),
      links: [...hero.matchAll(/<a class="(\w+)-link" href="([^"]+)" data-link>(?:<svg.*?<\/svg>)?([^<]+)<\/a>/g)].map((match) => match.slice(1)),
    };
  };
  const join = ["secondary", "/board", "加入房间"];
  const now = new Date();
  const ended = started("b", now, now, { endedAt: now.toISOString() });

  assert.deepEqual(draw([started("a&b", now), ended]), {
    title: "正在进行的对局：夜晚 2",
    line: "对局 a&amp;b，暗流涌动，存活 6 / 7",
    isPitched: false,
    links: [["primary", "/notes?game=a%26b", "继续这一局"], ["secondary", "/notes?create=1", "创建对局"], join],
  });
  // The same when nothing was started today, however lately an older game was touched.
  const lastWeek = started("c", new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000), now);
  assert.deepEqual(draw([lastWeek]), draw([ended]));
  assert.deepEqual(draw([ended]), {
    title: "今晚的局，从房间开始。",
    line: undefined,
    isPitched: false,
    links: [["primary", "/notes?create=1", "创建对局"], join],
  });
  // Nothing saved: what the site is for, and the way to bring a backup in.
  assert.deepEqual(draw([]), {
    title: "今晚的局，从房间开始。",
    line: undefined,
    isPitched: true,
    links: [["primary", "/notes?create=1", "创建对局"], join, ["secondary", "/notes?import=1", "导入备份"]],
  });
});

test("登录 stands in the first screen until somebody is logged in, and leads back to the home page", async (t) => {
  const { home, state, notes } = await loadHome(t);
  global.window.scrollTo = () => {};
  state.state.currentPath = "/";
  const link = () => state.app.innerHTML.match(/<a class="home-login" href="([^"]+)" data-link data-keyboard>([^<]+)<\/a>/)?.slice(1);
  home.renderHome();
  assert.deepEqual(link(), ["/profile?return=%2F#account", "登录"]);

  notes.switchNotesSpace("00000000-0000-4000-8000-000000000001"); // logged in: the page is drawn again by itself
  assert.equal(link(), undefined);
  notes.switchNotesSpace("");
  assert.ok(link());
});

test("on a phone the header lies over the first screen without taking the taps meant for 登录", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../frontend/styles/home.css"), "utf8");
  assert.match(css, /\.topbar:has\(\+ main \.home-hero\) \{\s*pointer-events: none;/);
  assert.match(css, /\.topbar:has\(\+ main \.home-hero\) > \* \{\s*pointer-events: auto;/);
});

test("a page left open overnight no longer leads with yesterday's game when it is looked at again", async (t) => {
  const { home, state, listeners } = await loadHome(t);
  global.window.scrollTo = () => {};
  state.state.currentPath = "/";
  const now = Date.now();
  const look = () => listeners.filter(([type]) => type === "visibilitychange").forEach(([, listener]) => listener());
  const isUnderWay = () => state.app.innerHTML.includes("继续这一局");
  home.renderHome();
  state.state.notes.games = [started("a", new Date(now))];
  home.renderHome();
  assert.ok(isUnderWay());

  t.mock.method(Date, "now", () => now + 24 * 60 * 60 * 1000);
  global.document.hidden = true;
  look();
  assert.ok(isUnderWay(), "nothing is drawn while the page is hidden");
  global.document.hidden = false;
  look();
  assert.ok(!isUnderWay());
});

test("each recent game links straight into that game, with its script, phase and alive count", async (t) => {
  const { home, state } = await loadHome(t);
  const games = [game("g<1>", "2026-01-01T00:00:00Z"), game("b", "2026-01-02T00:00:00Z")];
  const html = home.renderHomeRecentGames(games);

  assert.ok(html.includes('href="/notes?game=g%3C1%3E" data-link'));
  assert.ok(html.includes("对局 g&lt;1&gt;"));
  assert.match(html, /暗流涌动，夜晚 2，存活 6 \/ 7/);
  assert.ok(!html.includes("home-recent-all"), "no 'all games' link when everything is already listed");

  const many = ["a", "b", "c", "d", "e", "f"].map((id, index) => game(id, `2026-01-0${index + 1}T00:00:00Z`));
  assert.ok(!home.renderHomeRecentGames(many.slice(1)).includes("home-recent-all"));
  assert.match(home.renderHomeRecentGames(many), /href="\/notes" data-link>全部 6 局<\/a>/);
  assert.equal(home.renderHomeRecentGames([]), "");

  // A game that is over says how it ended instead of where it stands.
  const endedAt = "2026-01-02T00:00:00Z";
  const line = (extra) => home.renderHomeRecentGames([game("a", endedAt, extra)]).match(/<\/strong><span>([^<]*)<\/span>/)[1];
  assert.equal(line({ endedAt, settlement: { winner: "good" } }), "暗流涌动，已结束，善良获胜");
  assert.equal(line({ endedAt, settlement: { winner: "evil" } }), "暗流涌动，已结束，邪恶获胜");
  assert.equal(line({ endedAt }), "暗流涌动，已结束");
  assert.equal(line({ archived: true }), "暗流涌动，已归档");

  // A script that was renamed: /api/home says what it is called now, the collection does too once it is there.
  const renamed = { archived: true, scriptId: "s402", scriptName: "果皇登基" };
  assert.equal(line(renamed), "果皇登基，已归档", "data from an older offline copy does not have them");
  state.state.catalog.renamedScripts = [{ id: "s402", name: "果帝登基", formerNames: ["果皇登基"] }];
  assert.equal(line(renamed), "果帝登基，已归档");
  state.state.scripts = [{ id: "s402", name: "又改了" }];
  assert.equal(line(renamed), "又改了，已归档");
});

test("the nav marks the current section and clears it elsewhere", async (t) => {
  const { nav, navLinks } = await loadHome(t);
  const current = () => navLinks.filter((link) => link.attributes["aria-current"] === "page").map((link) => link.dataset.nav);

  nav.syncNavCurrent("wiki");
  assert.deepEqual(current(), ["wiki"]);
  nav.syncNavCurrent("notes");
  assert.deepEqual(current(), ["notes"]);
  nav.syncNavCurrent("");
  assert.deepEqual(current(), []);
});

test("the rules are a page of 百科: the home page only leads there", async (t) => {
  const { home, state, load } = await loadHome(t);
  global.window.scrollTo = () => {};
  state.state.rules = [{ title: "死亡仍可<发言>", text: "还保留一次有效投票。" }];
  home.renderHome();
  assert.match(state.app.innerHTML, /<a href="\/terms" data-link>术语 <span>\d+<\/span><\/a>\s*<a href="\/rules" data-link>规则<\/a>/);
  assert.doesNotMatch(state.app.innerHTML, /规则速览|有效投票/);

  const { renderRules } = await load("catalog-indexes.js");
  // 每一组的名字和下面的标题，照页面上的先后。
  const shown = () => {
    renderRules();
    return [...state.app.innerHTML.matchAll(/band-label">([^<]*)<|<h3>([^<]*)<\/h3>/g)].map(([, section, title]) => (section ? `【${section}】` : title));
  };
  state.state.rules = [
    { section: "流程", title: "首夜", text: "大家闭眼。", termId: "first-night" },
    { section: "角色", title: "配置", text: "超过 15 人的当旅行者。", table: "player-counts" },
    { section: "流程", title: "死亡仍可<发言>", text: "整局<一票>。" },
  ];
  assert.deepEqual(shown(), ["【流程】", "首夜", "死亡仍可&lt;发言&gt;", "【角色】", "配置"]);
  const html = state.app.innerHTML;
  assert.match(html, /<a href="\/rules" data-link aria-current="page">规则<\/a>/);
  assert.match(html, /<h1 id="rulesTitle">规则速览<\/h1>/);
  assert.match(html, /<a href="\/terms\/first-night" data-link><h3>首夜<\/h3><p>大家闭眼。<\/p><\/a>/, "the row leads to the term that says more");
  assert.match(html, /<div><h3>死亡仍可&lt;发言&gt;<\/h3><p>整局&lt;一票&gt;。<\/p><\/div>/, "no term, no link");

  // How many of each kind at 5 to 15 players.
  const table = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, row]) => [...row.matchAll(/<t[hd][^>]*>([^<]*)</g)].map(([, cell]) => cell).join(" "));
  assert.deepEqual(table, [
    "人数 5 6 7 8 9 10 11 12 13 14 15",
    "镇民 3 3 5 5 5 7 7 7 9 9 9",
    "外来者 0 1 0 1 2 0 1 2 0 1 2",
    "爪牙 1 1 1 1 1 2 2 2 3 3 3",
    "恶魔 1 1 1 1 1 1 1 1 1 1 1",
  ]);

  // An older copy of /api/home that the browser kept has no sections; without rules there is no empty group.
  state.state.rules = [{ title: "目标", text: "找出恶魔。" }];
  assert.deepEqual(shown(), ["【要点】", "目标"]);
  state.state.rules = [];
  assert.deepEqual(shown(), []);
});
