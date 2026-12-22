// 隐私遮罩要盖住整局页面，不只是「说书人」一页；会清掉记录的操作（重新分配、关掉没保存的结算）先问一句。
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
  assert.match(page.app.innerHTML, /data-notes-action="open-timeline-compose"/);
  assert.match(page.app.innerHTML, /data-notes-action="phase-replay"/);

  game.storyteller.privacyShield = true;
  for (const phaseType of ["day", "night"]) {
    game.phaseType = phaseType;
    page.render();
    const main = page.app.innerHTML.replace(/<datalist[\s\S]*?<\/datalist>/g, "");
    assert.doesNotMatch(main, SECRET, phaseType);
    assert.doesNotMatch(main, /open-timeline-compose|phase-replay|post-report|data-notes-action="settlement"/, phaseType);
    assert.match(main, /处决结果/, "nominations and executions are public");
    assert.match(main, /data-notes-action="toggle-story-privacy"/, "a way back");
  }

  page.tap("toggle-story-privacy");
  assert.equal(game.storyteller.privacyShield, false);
  assert.match(page.app.innerHTML, /机密笔记/, "nothing was removed");
});

test("a player's own game is never shielded, whatever its storyteller part says", async (t) => {
  const page = await openDay(t);
  const game = page.current();
  Object.assign(game, { mode: "player", endedAt: "2026-12-23T01:00:00.000Z" });
  page.state.notes.ui.activeTab = "timeline";
  const shown = () => {
    page.render();
    return page.app.innerHTML;
  };
  const before = shown();
  assert.match(before, /白天的机密/);
  assert.match(before, /data-notes-action="settlement"/);
  game.storyteller.privacyShield = true;
  assert.equal(shown(), before);
});

test("after the game the shield also hides the ways to the settlement and the report", async (t) => {
  const page = await openDay(t);
  const game = page.current();
  game.endedAt = "2026-12-23T01:00:00.000Z";
  page.render();
  for (const action of ["post-report", "phase-replay", "settlement"]) {
    assert.ok(page.app.innerHTML.includes(`data-notes-action="${action}"`), action);
  }
  game.storyteller.privacyShield = true;
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /data-notes-action="(?:post-report|phase-replay|settlement)"/);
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

test("closing the settlement with unsaved changes asks first; saved or untouched it closes", async (t) => {
  const page = await open(t);
  const { openSettlement } = await page.load("replay/settlement.js");
  const made = [];
  global.document.createElement = (tagName) => {
    const nodes = {};
    const self = {
      tagName, open: false, closed: 0, children: [], setAttribute() {}, append(...items) { self.children.push(...items); }, remove() {}, addEventListener() {},
      showModal() { self.open = true; }, close() { self.open = false; self.closed += 1; },
      querySelector: (selector) => (nodes[selector] ||= { value: "", addEventListener() {} }), querySelectorAll: () => [], innerHTML: "",
    };
    made.push(self);
    return self;
  };
  global.document.body = { append() {} };
  global.window.setTimeout = () => 0; // the achievement toast would close itself long after the test
  openSettlement(page.current());
  const [dialog] = made;
  const [close, , main] = dialog.children;
  const escape = () => { let stopped = false; dialog.oncancel({ preventDefault() { stopped = true; } }); return stopped; };
  assert.equal(escape(), false);
  assert.equal(page.dialogs.confirm.length, 0, "nothing was changed");

  main.oninput();
  page.dialogs.answer = false;
  close.onclick();
  assert.equal(dialog.closed, 0);
  assert.equal(escape(), true, "Esc and the phone's back button ask as well");
  assert.equal(page.dialogs.confirm.length, 2);

  main.querySelector("[data-save]").onclick();
  close.onclick();
  assert.equal(dialog.closed, 1);
  assert.equal(page.dialogs.confirm.length, 2, "saved: no question");
});
