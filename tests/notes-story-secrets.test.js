// 玩家可能看得到的画面上，不能有只有说书人知道的东西：「隐藏私密信息」打开时的每一屏，和有二维码的多人房间面板。
//
// 两种查法都把整页的文字和属性拿出来查：一是找不找得到真实身份、标记和这一局的角色名；二是公开的部分完全一样、私密的部分
// 完全不同的两局，画出来的必须一个字也不差：按钮的有无、大小、颜色、标题、title 和 aria-* 都在里面。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");
const { openHost, settle } = require("./fixtures/room-host");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const readAll = (folder, pattern) => fs.readdirSync(path.join(LIBRARY, folder)).filter((name) => pattern.test(name))
  .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY, folder, name), "utf8")));
const roles = readAll("roles", /^r0(0\d|1\d|2[0-2])-/);
const scripts = readAll("scripts", /^s001-/);
const SETUP = { scriptMode: "script", scriptId: "s001", scriptName: "暗流涌动", playerCount: 9 };
const NAMES = ["南风", "阿橘", "老周", "小满", "豆子", "十一", "阿岚", "木木", "星野"];
const ENDED = "2026-12-23T01:00:00.000Z";

const record = (phaseNumber, targets, results) => ({ phaseType: "night", phaseNumber, targetEntries: [targets], resultEntries: [results] });
const told = (roleId, ...records) => ({ version: 3, roleId, records });
/** 私密的部分完全不同的两局：身份、谁被瞒着、标记、醉毒、阵营、伪装、备注、应给和记录、影响投票的角色。 */
const SECRETS = [{
  roles: ["共情者", "士兵", "占卜师", "管家", "厨师", "小恶魔", "送葬者", "投毒者", "守鸦人"],
  notes: { 2: "是酒鬼", 4: "干扰项", 1: "保护" }, conditions: { 5: "poisoned" }, evil: [6, 8], bluffs: ["圣女", "僧侣", "镇长"],
  setupNotes: "2 号是酒鬼，机密", info: { 1: told("r005", record(1, {}, { count: "1" }), record(2, {}, { count: "2" })), 3: told("r006", record(1, { seat1: "4", seat2: "6" }, { has_demon: "yes" })) },
  checklist: [{ text: "机密待办", playerId: "", done: false }], night: "机密笔记",
}, {
  roles: ["小恶魔", "男爵", "圣徒", "陌客", "洗衣妇", "图书管理员", "调查员", "杀手", "圣女"],
  notes: { 5: "中毒、机密标记" }, conditions: { 1: "drunk", 7: "poisoned", 9: "drunk" }, evil: [1, 2, 9], bluffs: ["士兵", "", ""],
  setupNotes: "", info: { 6: told("r002", record(1, { seat1: "2", seat2: "3" }, { role: "陌客" })) }, checklist: [], night: "",
}];
const WORDS = [...new Set([...roles.map(({ name }) => name), "机密", "以为", "酒鬼", "中毒", "醉酒", "干扰项", "保护", "身份已", "已看", "已送到", "没收到"])];

/** 公开的部分：名字、谁死了、提名投票。两局一样。 */
function setPublic(game) {
  game.players.forEach((player, index) => { player.name = NAMES[index]; });
  Object.assign(game.players[6], { status: "executed", death: { cause: "execution", phaseType: "day", phaseNumber: 1 } });
  Object.assign(game.players[8], { status: "night-dead", death: { cause: "night", phaseType: "night", phaseNumber: 2 } });
  const vote = (id, from, to, voters) => ({ id, nominatorSeat: String(from), nomineeSeat: String(to), voterSeats: voters.map(String), note: "", createdAt: ENDED });
  game.dayRecords = [[1, vote("a", 1, 7, [1, 2, 3, 4, 5])], [2, vote("b", 3, 4, [3, 4]), vote("c", 2, 1, [])]].map(([dayNumber, ...nominations]) =>
    ({ id: "day-" + dayNumber, dayNumber, abilityRecords: [], executionOverride: "", executedSurvived: false, aliveCount: null, nominations }));
}

function setSecrets(game, secret) {
  game.players.forEach((player, index) => {
    const seat = index + 1;
    for (const key of ["roleInfo", "overlayRoleInfo"]) delete player[key];
    Object.assign(player, { trueRole: secret.roles[index], trueAlignment: secret.evil.includes(seat) ? "evil" : "good",
      storytellerNotes: secret.notes[seat] || "", condition: secret.conditions[seat] || "sober" }, secret.info[seat] && { roleInfo: structuredClone(secret.info[seat]) });
  });
  Object.assign(game.storyteller, { bluffs: secret.bluffs.slice(), setupNotes: secret.setupNotes });
  game.checklist = structuredClone(secret.checklist);
  game.timeline = secret.night ? [{ id: "n", type: "info", phaseType: "night", phaseNumber: 1, phase: "夜晚 1", text: secret.night, createdAt: ENDED }] : [];
}

/** 两段一样时是 ["", ""]，不一样时是从不一样的地方开始的一小段：整页太长，报错里看不出来。 */
function firstDifference(left, right) {
  if (left === right) return ["", ""];
  const at = [...left].findIndex((letter, index) => letter !== right[index]);
  const from = Math.max(0, at - 80);
  return [left.slice(from, at + 160), right.slice(from, at + 160)];
}

/** 每个输入框都会带上全部角色的名单，两局一样，和身份无关。 */
const LISTS = /<datalist[\s\S]*?<\/datalist>/g;
const PHASES = [["night", 1], ["day", 1], ["night", 2], ["day", 2], ["night", 3]];
const MENUS = ["", "more", "record", "checklist", "room-roles", "swap", "timers", "share", "claims"];

for (const isWide of [false, true]) {
  test(`隐藏私密信息时的每一屏（${isWide ? "宽屏" : "手机"}）：没有身份和标记，私密内容不同的两局画得一个字不差`, async (t) => {
    const matchMedia = (media) => ({ matches: isWide, media, addEventListener() {} });
    const page = await openGuide(t, { roles, scripts, setup: SETUP, seats: {}, matchMedia });
    const { isStoryShielded, toggleStoryShield } = await page.load("notes/notes-story-shield.js");
    const game = page.current();
    const { ui } = page.state.notes;
    setPublic(game);

    const draw = (secret, change) => {
      setSecrets(game, secret);
      Object.assign(ui, { menu: "", openSheet: "", ringSeatId: "", selectedPlayerId: game.players[1].id }, change);
      page.render();
      return page.app.innerHTML + `<title>${global.document.title}</title>`;
    };
    // 先看查得出来：没隐藏时两局不一样，也找得到这些字。
    const open = SECRETS.map((secret) => draw(secret, { activeTab: "storyteller" }).replace(LISTS, ""));
    assert.notEqual(open[0], open[1]);
    for (const word of ["小恶魔", "以为", "干扰项", "中毒"]) assert.ok(open[0].includes(word), word);

    toggleStoryShield(game);
    let seen = 0;
    for (const endedAt of ["", ENDED]) {
      for (const [phaseType, phaseNumber] of PHASES) {
        Object.assign(game, { phaseType, phaseNumber, endedAt });
        for (const activeTab of ["storyteller", "timeline"]) {
          for (const menu of MENUS) {
            const where = [endedAt && "已结束", phaseType, phaseNumber, activeTab, menu].join(" ");
            const drawn = SECRETS.map((secret) => draw(secret, { activeTab, menu }));
            assert.equal(isStoryShielded(game), true, where);
            assert.equal(...firstDifference(...drawn), where);
            // 本局角色是剧本里有谁，公开的；别的地方一个角色名都不该有。
            const html = drawn[0].replace(LISTS, "").replace(/<section class="notes-room-role-section">[\s\S]*?<\/section>/g, "");
            const words = WORDS.filter((word) => html.includes(word));
            assert.deepEqual(words, [], where);
            seen += 1;
          }
        }
      }
    }
    assert.equal(seen, 2 * PHASES.length * 2 * MENUS.length);

    // 本机存不下的时候，页面和每个弹层上面都多一条警告：它也不能多说什么。
    const { setItem } = global.window.localStorage;
    const { flushNotesState, saveNotesState } = await page.load("notes-state.js");
    global.window.localStorage.setItem = () => { throw new Error("full"); };
    saveNotesState();
    assert.equal(flushNotesState(), false);
    for (const menu of MENUS) {
      const drawn = SECRETS.map((secret) => draw(secret, { activeTab: "storyteller", menu }));
      assert.equal(drawn[0].match(/<strong>最近的修改没有保存到本机/g)?.length, drawn[0].includes("data-notes-sheet=") ? 2 : 1, menu);
      assert.equal(...firstDifference(...drawn), "存不下 " + menu);
      assert.deepEqual(WORDS.filter((word) => drawn[0].replace(LISTS, "").replace(/<section class="notes-room-role-section">[\s\S]*?<\/section>/g, "").includes(word)), [], menu);
    }
    global.window.localStorage.setItem = setItem;
    assert.equal(flushNotesState(), true);

    // 结算好的一局，从「更多」里分享；和防窥盖住整页的时候。
    const { closeSharePanel, openSharePanel } = await page.load("notes/notes-share.js");
    for (const [where, open, close] of [
      ["分享", () => openSharePanel(game.id), () => closeSharePanel({ silent: true })],
      ["防窥", () => { ui.hiddenGame = game.id; }, () => { ui.hiddenGame = ""; }],
    ]) {
      open();
      const drawn = SECRETS.map((secret, index) => {
        game.settlement = { winner: ["good", "evil"][index], reason: "机密原因" + index, bluffs: "", players: secret.roles.map((finalRole, seat) => ({ id: game.players[seat].id, seat: seat + 1, finalRole })) };
        return draw(secret, { activeTab: "storyteller" });
      });
      assert.ok(where !== "分享" || drawn[0].includes("data-share-panel"));
      assert.equal(...firstDifference(...drawn), where);
      assert.deepEqual(WORDS.filter((word) => drawn[0].replace(LISTS, "").includes(word)), [], where);
      close();
      delete game.settlement;
    }
  });
}

/** 开着面板的说书人页面，九个人都坐下了。 */
async function openPanel(t, secret) {
  const seats = Object.fromEntries(NAMES.map((name, index) => [index + 1, { name }]));
  const page = await openHost(t, { letters: true, tells: true, roles, setup: { ...SETUP, scriptMode: "free" }, seats, phase: { phaseType: "night", phaseNumber: 1 } });
  setSecrets(page.current(), secret);
  page.server.seats.forEach((item) => { item.claim = "claim-" + item.seat; });
  await page.press();
  await settle();
  const texts = ["p", "h2", "h3", "[data-seats] h3", "[data-seats] p", "[data-seats] ul", "[data-seats-result]", "[data-departing]", "[data-lobby]", "[data-about]", "[data-letters-all]", "[data-tells-all]", "[data-lock]"];
  const panel = () => {
    const [dialog] = page.dialogs;
    const parts = texts.map((selector) => {
      const node = selector.split(" ").reduce((box, part) => box?.querySelector(part), dialog);
      return node && [selector, node.hidden, node.disabled, node.className, node.title, node.textContent, node.innerHTML];
    });
    return JSON.stringify([dialog.className, dialog.title, dialog.innerHTML, parts]);
  };
  return { ...page, panel };
}

test("有二维码的面板：不写谁被瞒着、谁收到过、谁看过，两局不同的身份画出来一样", async (t) => {
  const drawn = [];
  for (const secret of SECRETS) {
    const page = await openPanel(t, secret);
    const stages = { 刚坐下: page.panel() };
    for (const [stage, flags] of Object.entries({ 发了三座: {}, 送到了: { got: true }, 看过了: { got: true, seen: true } })) {
      for (const claim of ["claim-1", "claim-2", "claim-6"]) page.server.sent[claim] = { name: "厨师", alignment: "good", got: false, seen: false, ...flags };
      page.later(5000);
      await page.tick();
      await settle();
      stages[stage] = page.panel();
      assert.equal(stages[stage], stages.刚坐下, `${stage}：和没有发过一样`);
    }
    const { setItem } = global.window.localStorage;
    const { flushNotesState, saveNotesState } = await page.load("notes-state.js");
    global.window.localStorage.setItem = () => { throw new Error("full"); };
    saveNotesState();
    assert.equal(flushNotesState(), false);
    page.render();
    assert.equal(page.panel(), stages.刚坐下, "本机存不下：警告只在说书人自己的页面上");
    global.window.localStorage.setItem = setItem;
    assert.ok(stages.刚坐下.includes("南风"), "真的画了名单");
    assert.deepEqual(WORDS.filter((word) => stages.刚坐下.includes(word)), []);
    drawn.push(stages.刚坐下.replaceAll(page.current().id, "GAME"));
  }
  assert.equal(drawn[0], drawn[1]);
});

test("有二维码的面板和从里面点开的框：四周的魔典整个盖住，不是压暗", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "frontend", "styles", "notes", "rooms.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+::backdrop)\s*\{([^}]*)\}/g)].filter(([, selector]) => selector.includes("room-panel"));
  assert.deepEqual(rules.map(([, selector, body]) => [selector.trim(), body.trim()]), [["dialog:is(.room-panel, .room-send)::backdrop", "background: var(--paper);"]]);
});
