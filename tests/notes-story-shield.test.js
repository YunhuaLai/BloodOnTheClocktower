// 「隐藏私密信息」要盖住整局页面，不只是「说书人」一页，撤销也不能撤掉它；重新分配身份先问一句；没保存的结算关掉窗口也还在。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roleFiles = fs.readdirSync(ROLE_DIR);
const roles = ["r001", "r002", "r004", "r005", "r006", "r007", "r009", "r010", "r011", "r012", "r017", "r018", "r021", "r022"].map((id) =>
  yaml.load(fs.readFileSync(path.join(ROLE_DIR, roleFiles.find((name) => name.startsWith(`${id}-`))), "utf8")));
const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };
const SECRET = /真技能|小恶魔|投毒者|占卜师|机密/;

const open = (t, phase) => openGuide(t, { roles, seats: SEATS, phase });

/** Turns the shield on, as its button does, and returns the question whether it is. */
async function shield(page) {
  const { isStoryShielded, toggleStoryShield } = await page.load("notes/notes-story-shield.js");
  toggleStoryShield(page.current());
  return () => isStoryShielded(page.current());
}

// A game on day 2: 占卜师's check on night 2, a free entry for the night and one for the day, a reminder to check, and a
// nomination in public on that same day.
async function openDay(t) {
  const page = await open(t);
  page.goTo("占卜师");
  page.tap("pick-seat", "4");
  page.tap("pick-seat", "6");
  page.tap("apply-roleinfo-suggestion", "是");
  const game = page.current();
  game.phaseType = "day";
  game.timeline.unshift({ id: "free", type: "info", phaseType: "night", phaseNumber: 2, phase: "夜晚 2", text: "机密笔记", createdAt: "2026-12-23T00:00:00.000Z" });
  game.timeline.unshift({ id: "free-day", type: "info", phaseType: "day", phaseNumber: 2, phase: "白天 2", text: "白天的机密", createdAt: "2026-12-23T00:10:00.000Z" });
  game.checklist = [{ text: "机密待办", playerId: "", done: false }];
  const { getDayRecord } = await page.load("notes/notes-day-records.js");
  getDayRecord(game, 2, true).nominations.push({ id: "n1", nominatorSeat: "1", nomineeSeat: "2", voterSeats: ["1", "3", "5", "6"] });
  return page;
}

test("the shield hides the storyteller's records in 时间线 and keeps the public nominations", async (t) => {
  const page = await openDay(t);
  const game = page.current();
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  assert.match(page.app.innerHTML, /真技能/);
  assert.match(page.app.innerHTML, /机密笔记/);
  assert.match(page.app.innerHTML, /白天的机密/);
  assert.match(page.app.innerHTML, /data-notes-action="open-record"/);
  page.tap("open-menu", "更多工具");
  assert.match(page.app.innerHTML, /data-notes-action="open-record" data-menu-item/);
  assert.match(page.app.innerHTML, /data-notes-action="phase-replay"/);

  const shielded = await shield(page);
  // Also with 更多 open, or one of the sheets that can only be opened from it.
  for (const menu of ["more", "record", "checklist", "room-roles", "swap", "timers", ""]) {
    for (const phaseType of ["day", "night"]) {
      game.phaseType = phaseType;
      page.state.notes.ui.menu = menu;
      page.render();
      const main = page.app.innerHTML.replace(/<datalist[\s\S]*?<\/datalist>/g, "");
      assert.doesNotMatch(main, SECRET, `${menu} ${phaseType}`);
      assert.doesNotMatch(main, /open-record|phase-replay|post-report|data-notes-action="settlement"|待确认|data-kit/, `${menu} ${phaseType}`);
      assert.match(main, /处决结果/, "nominations and executions are public");
      assert.match(main, /data-notes-action="toggle-story-privacy"/, "a way back");
      assert.equal(main.includes('role="dialog"'), !["", "record", "checklist"].includes(menu), menu);
    }
  }

  page.tap("toggle-story-privacy");
  assert.equal(shielded(), false);
  assert.match(page.app.innerHTML, /机密笔记/, "nothing was removed");
});

test("the card names its button for what it does, and says where to cover the whole page", async (t) => {
  const page = await open(t);
  const card = () => page.app.innerHTML.match(/<section class="story-privacy-shield[\s\S]*?<\/section>/)[0];
  const button = () => page.buttons().find((item) => item.dataset.notesAction === "toggle-story-privacy").textContent;
  assert.ok(page.buttons().some((item) => item.dataset.notesAction === "privacy" && item.label === "防窥"), "which is there");
  assert.equal(button(), "隐藏私密信息");
  page.tap("toggle-story-privacy");
  assert.equal(button(), "显示私密信息");
  assert.match(card(), /要遮住整页，用右上角的防窥。/);

  // The old name is gone from everything that is shown; comments may still say 遮罩.
  const scripts = path.resolve(__dirname, "../frontend/scripts");
  const shown = fs.readdirSync(scripts, { recursive: true }).filter((name) => name.endsWith(".js"))
    .flatMap((name) => fs.readFileSync(path.join(scripts, name), "utf8").split(/\r?\n/)
      .filter((line) => /遮罩/.test(line) && !/^\s*(?:\/\/|\/?\*)/.test(line)).map((line) => `${name}: ${line.trim()}`));
  assert.deepEqual(shown, []);
});

test("a player's own game is never shielded, though it was as a storyteller's", async (t) => {
  const page = await openDay(t);
  const game = page.current();
  const shielded = await shield(page);
  assert.equal(shielded(), true);
  await shield(page);
  Object.assign(game, { mode: "player", endedAt: "2026-12-23T01:00:00.000Z" });
  Object.assign(page.state.notes.ui, { activeTab: "timeline", menu: "more" });
  const shown = () => {
    page.render();
    return page.app.innerHTML;
  };
  const before = shown();
  assert.match(before, /白天的机密/);
  assert.match(before, /data-notes-action="settlement"/);
  game.mode = "storyteller";
  await shield(page);
  game.mode = "player";
  assert.equal(shielded(), false);
  assert.equal(shown(), before);
});

test("after the game the shield also hides the ways to the settlement and the report", async (t) => {
  const page = await openDay(t);
  const game = page.current();
  game.endedAt = "2026-12-23T01:00:00.000Z";
  page.render();
  page.tap("open-menu", "更多工具");
  for (const action of ["post-report", "phase-replay", "settlement"]) {
    assert.ok(page.app.innerHTML.includes(`data-notes-action="${action}"`), action);
  }
  await shield(page);
  for (const menu of ["more", ""]) {
    page.state.notes.ui.menu = menu;
    page.render();
    assert.doesNotMatch(page.app.innerHTML, /data-notes-action="(?:post-report|phase-replay|settlement)"/);
    assert.equal(page.app.innerHTML.includes("私密信息隐藏时，复盘报告、历史回放和赛后结算也不显示。"), menu === "more", "and says why");
  }
});

test("dealing again asks once the game is under way, and only then", async (t) => {
  const page = await open(t, { phaseType: "night", phaseNumber: 1 });
  const { assignRandomStorytellerRoles } = await page.load("notes/notes-storyteller-actions.js");
  assignRandomStorytellerRoles();
  page.dialogs.confirm.length = 0;
  assignRandomStorytellerRoles();
  assignRandomStorytellerRoles();
  assert.equal(page.dialogs.confirm.length, 0, "rolling the setup again on the first night");

  const game = page.current();
  const record = { phaseType: "night", phaseNumber: 1, targetEntries: [{ seat1: "4" }], resultEntries: [{}] };
  const under = {
    "a later phase": () => { game.phaseType = "day"; },
    "a later night": () => { game.phaseNumber = 2; },
    "a death": () => { game.players[2].status = "night-dead"; },
    "a poisoned player": () => { game.players[2].condition = "poisoned"; },
    "a marker": () => { game.players[2].storytellerNotes = "是酒鬼"; },
    "a claim": () => { game.players[2].claim = "圣徒"; },
    "a claim taken back": () => { game.players[2].claimHistory = [{ id: "c1", role: "圣徒", primary: true, withdrawnPhase: { phaseType: "night", phaseNumber: 1 } }]; },
    "an ability record": () => { game.players[2].roleInfo = { version: 3, roleId: "r006", records: [record] }; },
    "a record of the character behind 是X": () => { game.players[2].overlayRoleInfo = { version: 3, roleId: "r006", records: [record] }; },
  };
  for (const [name, change] of Object.entries(under)) {
    change();
    const before = JSON.stringify(game.players);
    page.dialogs.confirm.length = 0;
    page.dialogs.answer = false;
    assignRandomStorytellerRoles();
    assert.equal(page.dialogs.confirm.length, 1, name);
    assert.equal(JSON.stringify(game.players), before, `${name}: 取消 changes nothing`);
    page.dialogs.answer = true;
    game.storyteller.nights = { 1: { steps: { [JSON.stringify([game.players[0].id, "r005"])]: { status: "done" } } } };
    assignRandomStorytellerRoles();
    assert.ok(game.players.every((player) => player.status === "alive" && player.condition === "sober"), name);
    assert.equal(game.storyteller.nights, undefined, "the old characters' steps are not ticked off for the new ones");
    assert.ok(game.players.every((player) => !player.claim && !player.claimHistory && !player.overlayRoleInfo), name);
    Object.assign(game, { phaseType: "night", phaseNumber: 1 });
  }
});

test("撤销 never lifts the shield, whatever tab it is tapped on, and turning the shield on is no step of its own", async (t) => {
  const page = await openDay(t);
  const { isStoryShielded } = await page.load("notes/notes-story-shield.js");
  const shielded = () => isStoryShielded(page.current());
  page.notes.saveNotesState();
  page.current().storyteller.setupNotes = "机密备注";
  page.notes.saveNotesState();
  page.tap("toggle-story-privacy");
  assert.equal(shielded(), true);

  for (const activeTab of ["storyteller", "timeline"]) {
    page.state.notes.ui.activeTab = activeTab;
    page.render();
    page.tap("undo");
    assert.equal(shielded(), true, activeTab);
    assert.doesNotMatch(page.app.innerHTML.replace(/<datalist[\s\S]*?<\/datalist>/g, ""), SECRET, activeTab);
    if (activeTab === "storyteller") assert.equal(page.current().storyteller.setupNotes, "", "it undoes the edit before the shield");
    page.tapMore("redo");
    assert.equal(shielded(), true, activeTab);
    assert.equal(page.current().storyteller.setupNotes, "机密备注");
  }

  // The other way round: a step from under the shield does not bring it back either.
  page.current().storyteller.setupNotes = "改过";
  page.notes.saveNotesState();
  page.tap("toggle-story-privacy");
  page.tap("undo");
  assert.equal(shielded(), false);
  assert.equal(page.current().storyteller.setupNotes, "机密备注");
  page.tap("undo");
  page.notes.flushNotesState();
  assert.equal(shielded(), false);
  assert.deepEqual(page.dialogs.alert, []);
});

// The settlement window without a browser: its fields are read from the HTML it writes.
function fakeForm(html) {
  const fields = {};
  for (const [, tag, name, body] of html.matchAll(/<(select|textarea) name="(\w+)"[^>]*>([\s\S]*?)<\/\1>/g)) {
    const field = { value: tag === "select" ? body.match(/value="(\w*)" selected/)?.[1] || "" : body, mark: null, before(mark) { field.mark = mark; } };
    fields[name] ||= field;
  }
  const players = [...html.matchAll(/<details>([\s\S]*?)<\/details>/g)].map(([, part]) => fakeForm(part));
  const nodes = {};
  return {
    fields, players, open: false,
    querySelector(selector) {
      const name = selector.match(/^\[name="(\w+)"\]$/)?.[1];
      if (name) return fields[name] || null;
      return (nodes[selector] ||= Object.assign(fakeForm(""), { textContent: "", hidden: false, append() {}, dataset: {} }));
    },
  };
}

async function openSettlementPage(t) {
  const page = await open(t);
  const { openSettlement } = await page.load("replay/settlement.js");
  page.current().endedAt = "2026-12-23T01:00:00.000Z";
  page.render();
  global.window.setTimeout = () => 0; // the achievement toast would close itself long after the test
  const label = { textContent: "" };
  global.document.querySelectorAll = (selector) => (selector === '[data-notes-action="settlement"]' ? [label] : []);
  let made = [];
  global.document.createElement = (tagName) => {
    let html = "", form = fakeForm("");
    const self = {
      tagName, children: [], closed: false, hidden: false, setAttribute() {}, append(...items) { self.children.push(...items); }, remove() {}, showModal() {}, addEventListener() {},
      close() { self.closed = true; },
      get innerHTML() { return html; },
      set innerHTML(value) { html = value; form = fakeForm(value); },
      get form() { return form; },
      querySelector: (selector) => form.querySelector(selector),
      querySelectorAll: (selector) => (selector === "details" ? form.players : []),
    };
    made.push(self);
    return self;
  };
  global.document.body = { append() {}, querySelector: () => null };
  const openWindow = () => {
    made = [];
    openSettlement(page.current());
    const [dialog] = made;
    const [close, , main] = dialog.children;
    const cell = (name, seat) => (seat ? main.form.players[seat - 1] : main.form).fields[name];
    const type = (name, value, seat) => {
      cell(name, seat).value = value;
      main.oninput();
    };
    const press = (name) => main.querySelector(`[data-${name}]`).onclick();
    // What the window says about content that is not saved: null, or the text over the form.
    const notice = () => { const node = main.querySelector("[data-restored]"); return node.hidden ? null : node.querySelector("p").textContent; };
    const isMarked = (name, seat) => Boolean(cell(name, seat).mark && !cell(name, seat).mark.hidden);
    const status = () => main.querySelector("[role=status]").textContent;
    return { dialog, close, main, press, type, notice, isMarked, status, read: (name, seat) => cell(name, seat).value };
  };
  return { page, label, openWindow };
}

test("what was typed into the settlement is there again however its window was closed", async (t) => {
  const { page, label, openWindow } = await openSettlementPage(t);
  let view = openWindow();
  assert.equal(view.notice(), null);
  view.type("winner", "good");
  view.type("changes", "第 2 夜变邪恶", 3);
  assert.equal(label.textContent, "赛后结算（未保存）");
  // Chrome closes a dialog on the second Esc whatever the page says: nothing may depend on being asked.
  assert.equal(view.dialog.oncancel, undefined);
  view.close.onclick();
  assert.equal(view.dialog.closed, true);
  assert.equal(page.dialogs.confirm.length, 0);
  assert.equal(page.current().settlement, undefined, "kept in the page only");
  page.render();
  assert.match(page.app.innerHTML, /data-notes-action="settlement">赛后结算（未保存）</);

  view = openWindow();
  assert.deepEqual([view.read("winner"), view.read("changes", 3)], ["good", "第 2 夜变邪恶"]);
  assert.match(view.notice(), /已经放回来：谁赢了、3号。/);
  assert.deepEqual([view.isMarked("winner"), view.isMarked("reason"), view.isMarked("changes", 3), view.isMarked("changes", 2)], [true, false, true, false]);
  assert.deepEqual(view.main.form.players.map(({ open: isOpen }) => isOpen), [false, false, true, false, false, false, false]);
  view.press("save");
  const { settlement } = page.current();
  assert.deepEqual([settlement.winner, settlement.players[2].changes], ["good", "第 2 夜变邪恶"]);
  assert.equal(view.notice(), null);
  assert.equal(view.isMarked("winner"), false);
  assert.equal(label.textContent, "赛后结算");

  view = openWindow();
  assert.equal(view.read("winner"), "good");
  assert.equal(view.notice(), null, "nothing unsaved");
  view.type("winner", "evil");
  view = openWindow();
  page.dialogs.answer = false;
  view.press("discard");
  assert.equal(view.read("winner"), "evil");
  page.dialogs.answer = true;
  view.press("discard");
  assert.equal(view.read("winner"), "good", "back to the saved one");
  assert.equal(view.notice(), null);
  assert.equal(label.textContent, "赛后结算");
  assert.equal(page.current().settlement.winner, "good");
});

test("only changed cells are kept: the others follow the game, and putting a cell back leaves nothing unsaved", async (t) => {
  const { page, label, openWindow } = await openSettlementPage(t);
  let view = openWindow();
  view.type("reason", "处");
  assert.equal(label.textContent, "赛后结算（未保存）");
  view.type("reason", " ");
  assert.equal(label.textContent, "赛后结算", "typed and deleted again");
  view.type("reason", "处决恶魔");
  assert.equal(view.read("finalRole", 1), "共情者");

  Object.assign(page.player(1), { trueRole: "厨师" });
  Object.assign(page.player(4), { trueRole: "圣徒", trueAlignment: "good" });
  view = openWindow();
  assert.deepEqual([view.read("finalRole", 1), view.read("finalRole", 4), view.read("finalAlignment", 4)], ["厨师", "圣徒", "good"]);
  assert.equal(view.read("reason"), "处决恶魔");
  view.press("save");
  const { settlement } = page.current();
  assert.deepEqual([settlement.reason, settlement.players[0].finalRole, settlement.players[3].finalRole], ["处决恶魔", "厨师", "圣徒"]);

  view.type("reason", "处决恶魔。");
  view = openWindow();
  assert.equal(view.isMarked("reason"), true);
  view.type("reason", "处决恶魔");
  assert.deepEqual([view.isMarked("reason"), view.notice(), label.textContent], [false, null, "赛后结算"]);
});

test("an unsaved settlement outlives a game replaced by the sync, over what another device has saved", async (t) => {
  const { page, label, openWindow } = await openSettlementPage(t);
  let view = openWindow();
  view.type("reason", "本机写的");
  view.type("changes", "两边一样", 2);
  const settled = view.main.form.players.map((_, index) => ({ id: page.player(index + 1).id, seat: index + 1, finalRole: "圣徒", finalAlignment: "good", changes: index === 1 ? "两边一样" : "" }));
  page.state.notes.games[0] = { ...structuredClone(page.current()), settlement: { winner: "evil", reason: "平板写的", reflection: "平板的总结", players: settled } };
  view.press("save");
  assert.match(view.status(), /没有保存/);
  assert.equal(page.current().settlement.reason, "平板写的");

  view = openWindow();
  assert.deepEqual([view.read("winner"), view.read("reflection"), view.read("finalRole", 5)], ["evil", "平板的总结", "圣徒"]);
  assert.equal(view.read("reason"), "本机写的");
  assert.match(view.notice(), /已经放回来：怎么赢的。/, "the cell that is the same by now is not listed");
  view.press("save");
  assert.deepEqual([page.current().settlement.reason, page.current().settlement.winner], ["本机写的", "evil"]);
  assert.equal(label.textContent, "赛后结算");
});

test("an unsaved settlement stays with its account and its game", async (t) => {
  const { page, openWindow } = await openSettlementPage(t);
  const { getSettlementLabel } = await page.load("replay/settlement-draft.js");
  const view = openWindow();
  view.type("reason", "处决恶魔");
  const game = page.current();
  const other = { ...structuredClone(game), id: "another" };
  assert.equal(getSettlementLabel(other), "赛后结算");
  Object.assign(page.state.notes, { games: [game, other], activeGameId: "another" });
  assert.equal(openWindow().read("reason"), "");
  page.state.notes.activeGameId = game.id;
  assert.equal(openWindow().read("reason"), "处决恶魔");

  page.notes.switchNotesSpace("other");
  assert.equal(getSettlementLabel(game), "赛后结算");
  view.type("reason", "窗口关得慢");
  assert.equal(getSettlementLabel(game), "赛后结算", "typed as the account changed: still the first one's");
  page.notes.switchNotesSpace("");
  assert.equal(getSettlementLabel(game), "赛后结算（未保存）");
});

test("a settlement that could not be written is still unsaved", async (t) => {
  const { page, label, openWindow } = await openSettlementPage(t);
  let view = openWindow();
  view.type("reason", "处决恶魔");
  const { setItem } = global.window.localStorage;
  global.window.localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  view.press("save");
  assert.match(view.status(), /保存失败/);
  assert.equal(label.textContent, "赛后结算（未保存）");
  view.close.onclick();
  global.window.localStorage.setItem = setItem;
  view = openWindow();
  assert.equal(view.read("reason"), "处决恶魔");
  view.press("save");
  assert.match(view.status(), /结算已保存/);
  assert.equal(label.textContent, "赛后结算");
});
