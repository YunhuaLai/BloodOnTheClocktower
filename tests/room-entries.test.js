// 房间的入口：首页和对局页的「加入房间」、说书人页的「多人房间」、没登录时去登录再回到这一局，以及 /board 的邀请码表单。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs.readdirSync(ROLE_DIR).filter((name) => /^r0(0\d|1\d|2[0-2])-/.test(name)).map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };
const CODE = "0f8fad5b-d9cb-469f-a165-70867728950e";
const JOIN_LINK = /<a class="secondary-link" href="\/board" data-link>(?:<svg.*?<\/svg>)?加入房间<\/a>/;

const open = (t) => openGuide(t, { roles, seats: SEATS });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("the home page and the list of games lead to the page for joining a room", async (t) => {
  const page = await open(t);
  page.state.notes.ui.screen = "home";
  page.render();
  assert.match(page.app.innerHTML, JOIN_LINK);

  // router.js, which the home page uses, registers its listeners on import; they are never fired here.
  global.document.addEventListener = () => {};
  global.window.addEventListener = () => {};
  global.window.scrollTo = () => {};
  global.window.location = { pathname: "/", search: "", hash: "" };
  const home = await page.load("catalog-home.js");
  home.renderHome();
  assert.match(page.app.innerHTML, /继续这一局/);
  assert.match(page.app.innerHTML, JOIN_LINK);

  // What the site is for is said to newcomers only.
  assert.ok(page.state.notes.games.length);
  assert.doesNotMatch(page.app.innerHTML, /class="lead"/);
  page.state.notes.games = [];
  home.renderHome();
  assert.match(page.app.innerHTML, /今晚的局/);
  assert.match(page.app.innerHTML, JOIN_LINK);
  assert.match(page.app.innerHTML, /<p class="lead">记录座位/);
});

test("多人房间 is one tap away on every page of the storyteller's, also while the private parts are hidden", async (t) => {
  const page = await open(t);
  const game = page.current();
  const dock = () => page.app.innerHTML.match(/<div class="notes-dock-actions[\s\S]*?<\/div>/)?.[0] || "";
  const count = (html) => html.split('data-notes-action="host-room"').length - 1;
  for (const [phaseType, phaseNumber] of [["night", 1], ["day", 1], ["night", 2], ["day", 2]]) {
    for (const shielded of [false, true]) {
      Object.assign(game, { phaseType, phaseNumber });
      page.render();
      const where = `${phaseType} ${phaseNumber} ${shielded}`;
      if (shielded) page.tap("toggle-story-privacy");
      assert.equal(page.app.innerHTML.includes('class="story-privacy-shield"'), shielded, where);
      assert.equal(count(page.app.innerHTML), 1, where);
      // At night the foot of the page belongs to the steps: there it is a row of its own.
      if (shielded || phaseType === "day") assert.equal(count(dock()), 1, where);
      if (shielded) page.tap("toggle-story-privacy");
    }
  }
});

test("without a login 多人房间 offers the login page, which leads back to this game", async (t) => {
  const page = await open(t);
  const opened = [];
  const events = [];
  // The box that holds the phone's keyboard until the login page is drawn (keyboard-proxy.js).
  const { createElement } = global.document;
  global.document.createElement = (tag) => Object.assign(createElement(tag), { setAttribute() {}, focus() {}, blur() {} });
  global.window.history = {
    pushState(entry, _title, url) {
      assert.deepEqual(entry, { inside: true }, "返回 on the login page comes back to this game");
      opened.push(url);
    },
  };
  global.window.dispatchEvent = (event) => events.push(event.type);

  // The button loads this module first: on a busy machine that alone can outlast settle().
  await page.load("rooms/host.js");

  page.dialogs.answer = false;
  page.tap("host-room");
  await settle();
  assert.equal(page.dialogs.confirm.length, 1);
  assert.match(page.dialogs.confirm[0], /要先登录/);
  assert.deepEqual(opened, [], "取消 stays in the game");

  page.dialogs.answer = true;
  page.tap("host-room");
  await settle();
  assert.equal(opened.length, 1);
  assert.deepEqual(events, ["popstate"]);
  const url = new URL(opened[0], "https://example.org");
  assert.equal(url.pathname + url.hash, "/profile#account");
  assert.equal(url.searchParams.get("return"), `/notes?game=${page.current().id}&room=1`);
});

test("a game started from a team names its players by their place in the roster, so that members find their seats", async (t) => {
  const page = await open(t);
  const previous = global.localStorage;
  t.after(() => { global.localStorage = previous; });
  global.localStorage = global.window.localStorage;
  const { launchTeamGame } = await page.load("routes/team-sessions.js");
  const round = "3b1f8a52-6c1d-4a7e-9a55-0c5d1c1f7e10";
  const member = (name, kind = "player") => ({ name, kind });
  const team = { title: "周五局", rounds: [], members: [member("说书人", "host"), member("甲"), member("候补", "waiting"), member("乙"), member("丙"), member("丁"), member("戊")] };
  const went = [];
  launchTeamGame(team, { round, room: CODE }, (url) => went.push(url), true);
  const game = page.state.notes.games.find(({ id }) => id === "team-" + round);
  // room_private.round_seats（迁移 room_seats）按同样的格式把账号对到玩家。
  assert.deepEqual(game.players.map(({ id, seat, name }) => [id, seat, name]),
    ["甲", "乙", "丙", "丁", "戊"].map((name, index) => [`player-${round}-${index + 1}`, index + 1, name]));
  assert.deepEqual(went, [`/notes?game=team-${round}`]);
  // 存下来再读回来，标识不变。
  assert.deepEqual(page.notes.normalizeGame(structuredClone(game), 0).players.map(({ id }) => id), game.players.map(({ id }) => id));
  const sql = fs.readFileSync(path.resolve(__dirname, "../supabase/migrations/20261224000000_room_seats.sql"), "utf8");
  assert.match(sql, /'player-'\|\|q\.round\|\|'-'\|\|q\.pos/);
});

test("the page for joining is titled 加入房间, the shared screen 公共屏幕", async (t) => {
  const { getPageMeta } = await (await open(t)).load("page-meta.js");
  assert.match(getPageMeta({ page: "board" }).title, /^加入房间 · /);
  assert.match(getPageMeta({ page: "board" }, "", "#1-2-3-4").title, /^公共屏幕/);
});

test("the invitation is read from a code, a link, or a message with the link in it", async (t) => {
  const { readInvitation } = await (await open(t)).load("routes/board.js");
  const link = `https://example.org/board#room-${CODE}`;
  const wrapped = [`今晚八点，点这里进房间 ${link} 别迟到`, `room-${CODE}`, link.replace("#", "%23"), `邀请码：${CODE}`, `今晚的邀请码 ${CODE}`];
  for (const text of [CODE, ` ${CODE}\n`, CODE.toUpperCase(), link, ...wrapped]) {
    assert.equal(readInvitation(text), CODE, text);
  }
  // The id of a team is no invitation, and neither is a code with something cut off or added.
  for (const text of ["", "123456", `https://example.org/teams?id=${CODE}`, `team-${CODE}`, CODE.slice(1), `${CODE}0`, link.slice(0, -1)]) {
    assert.equal(readInvitation(text), "", text);
  }
});

test("the join form opens the room, and says what is wrong with anything else", async (t) => {
  const board = await (await open(t)).load("routes/board.js");
  const previous = global.location;
  t.after(() => { global.location = previous; });
  const went = [];
  global.location = { hash: "", replace: (url) => went.push(url), reload: () => went.push("reload") };
  const nodes = { form: {}, input: { value: "", focus() {} }, "[role=alert]": { textContent: "" } };
  const app = { innerHTML: "", querySelector: (selector) => nodes[selector] };
  board.mountBoard(app);
  assert.match(app.innerHTML, /<h1>加入房间<\/h1>/);
  assert.match(app.innerHTML, /<a class="on-cover" href="\/" data-link aria-label="返回首页">/);

  const submit = (value) => {
    nodes.input.value = value;
    nodes.form.onsubmit({ preventDefault() {} });
    return nodes["[role=alert]"].textContent;
  };
  assert.match(submit("  "), /请先粘贴/);
  assert.match(submit("abc"), /没有认出邀请码/);
  assert.deepEqual(went, []);
  nodes.input.oninput();
  assert.equal(nodes["[role=alert]"].textContent, "", "typing takes the message away");

  submit(`https://example.org/board#room-${CODE}`);
  assert.deepEqual(went, [`/board#room-${CODE}`, "reload"]);
});
