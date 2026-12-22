// 夜间向导（notes-storyteller-guide.js）和一键天亮 / 入夜：点按钮就像在页面上点一样——按钮从刚渲染出来的
// HTML 里取，所以按钮上的数据和处理它的代码对不上时，这里会失败。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const yaml = require("js-yaml");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roleFiles = fs.readdirSync(ROLE_DIR);
const roles = ["r001", "r002", "r004", "r005", "r006", "r007", "r009", "r017", "r018", "r021", "r024", "r026", "r036", "r053", "r506", "r524", "r608", "r656"].map((id) =>
  yaml.load(fs.readFileSync(path.join(ROLE_DIR, roleFiles.find((name) => name.startsWith(`${id}-`))), "utf8")));

const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };

const unescape = (text) => text
  .replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&#039;", "'")
  .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const camel = (name) => name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());

function readTag(tag) {
  const attributes = Object.fromEntries(
    [...tag.matchAll(/([a-z][a-z-]*)(?:="([^"]*)")?/g)].slice(1).map(([, name, value]) => [name, unescape(value || "")]));
  const dataset = Object.fromEntries(
    Object.entries(attributes).filter(([name]) => name.startsWith("data-")).map(([name, value]) => [camel(name.slice(5)), value]));
  return { attributes, dataset };
}

async function loadGuide(t, seats = SEATS, phase = { phaseType: "night", phaseNumber: 2 }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-guide-"));
  const previous = { document: global.document, window: global.window };
  const storage = new Map();
  const dialogs = { confirm: [], alert: [], answer: true, shown: [] };
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: (text) => { dialogs.confirm.push(text); return dialogs.answer; },
    alert: (text) => dialogs.alert.push(text),
    localStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
  };
  // Taps come a second apart unless a test says otherwise: a quicker one is taken for a double tap.
  let clock = 1000;
  t.mock.method(performance, "now", () => clock);
  const app = { innerHTML: "" };
  // Only what the large-text screen needs.
  const createElement = (tagName) => ({
    tagName, children: [], append(...items) { this.children.push(...items); }, showModal() { dialogs.shown.push(this); }, close() {}, remove() {},
  });
  global.document = {
    title: "", createElement, body: createElement("body"), getElementById: () => null,
    querySelector: (selector) => (selector === "#app" ? app : null),
  };
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const { state } = await load("state.js");
  const notes = await load("notes-state.js");
  const actions = await load("notes-actions.js");
  const guide = await load("notes/notes-storyteller-guide.js");
  const { renderNotesPage } = await load("notes/notes-shell.js");
  t.after(() => {
    notes.flushNotesState();
    Object.assign(global, previous);
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });

  state.roles = structuredClone(roles);
  notes.ensureNotesState();
  const game = Object.assign(
    notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode: "storyteller" }), { mode: "storyteller" }, phase);
  Object.entries(seats).forEach(([seat, roleName]) => {
    Object.assign(game.players[Number(seat) - 1], {
      trueRole: roleName, trueAlignment: ["小恶魔", "投毒者"].includes(roleName) ? "evil" : "good",
    });
  });
  Object.assign(state.notes, { games: [game], activeGameId: game.id });
  Object.assign(state.notes.ui, { screen: "game", activeTab: "storyteller" });
  renderNotesPage();

  const current = () => notes.getActiveGame();
  const player = (seat) => current().players.find((item) => item.seat === seat);
  const html = () => {
    const start = app.innerHTML.indexOf('<div class="story-night-detail story-guide"');
    return start < 0 ? "" : app.innerHTML.slice(start, app.innerHTML.indexOf('class="story-grimoire', start));
  };
  // The step on screen, up to its buttons.
  const step = () => html().slice(0, html().indexOf('<div class="story-guide-actions">'));
  const title = () => html().match(/<h3>([^<]*)<\/h3>/)?.[1] || "";
  const message = () => unescape(html().match(/data-message-text>([^<]*)</)?.[1] ?? "");

  // The 实际告知 field as it stands on the page: what is written into it is there to read afterwards.
  let toldField = null;
  const element = (tag, text = "", inActions = false) => {
    const { attributes, dataset } = readTag(tag);
    const root = html() ? readTag(html().match(/^<div[^>]*>/)[0]) : null;
    const self = {
      dataset, textContent: text, value: attributes.value || "",
      matches: (query) => query.startsWith(".story-guide-actions ") ? inActions && self.matches(query.split(" ")[1]) : [...query.matchAll(/\[([a-z-]+)[\]=]/g)].every(([, name]) => name in attributes) && [...query.matchAll(/="([^"]*)"/g)].every(([, value]) => Object.values(attributes).includes(value)) && !/[.#]/.test(query),
      closest: (query) => {
        if (/^\[data-(target-seat|message-text|roleinfo)/.test(query)) return self.matches(query) ? self : null;
        if (/\.story-phase-bar/.test(query) && !root && /^begin-/.test(dataset.notesAction)) return self;
        return root && /\[data-guide\]|\.story-night-detail/.test(query)
          ? { dataset: root.dataset, querySelector: (inner) => (inner === "[data-message-text]" && /data-message-text/.test(html()) ? toldField : null) }
          : null;
      },
    };
    toldField = { value: message() };
    return self;
  };
  const buttons = () => {
    const start = app.innerHTML.indexOf('<div class="story-guide-actions">');
    const end = app.innerHTML.indexOf("</div>", start);
    return [...app.innerHTML.matchAll(/(<button\b[^>]*>)([\s\S]*?)<\/button>/g)].map((match) =>
      element(match[1], unescape(match[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()), match.index > start && match.index < end));
  };
  const tap = (action, text = "", after = 1000) => {
    clock += after;
    const button = buttons().find((item) => item.dataset.notesAction === action && item.textContent.startsWith(text));
    assert.ok(button, `button ${action} ${text} is on the page`);
    actions.handleNotesAction(button);
  };
  const type = (attribute, value) => {
    const tag = html().match(new RegExp(`<(?:input|textarea)\\b[^>]*\\b${attribute}[^>]*>`));
    assert.ok(tag, `field ${attribute} is on the page`);
    const field = element(tag[0]);
    field.value = value;
    actions.handleNotesFieldChange(field, false);
    return toldField.value;
  };
  const goTo = (roleName) => {
    clock += 1000;
    const target = buttons().find((item) => item.dataset.notesAction === "guide-jump" && item.textContent.includes(roleName));
    assert.ok(target, `step of ${roleName}`);
    actions.handleNotesAction(target);
  };
  const nights = () => current().storyteller?.nights || {};
  const wait = (ms) => { clock += ms; };
  return { state, notes, actions, wait, guide, load, render: renderNotesPage, app, dialogs, current, player, html, step, title, message, buttons, tap, type, goTo, nights };
}

const entry = (player, section) => player.roleInfo.records.find((record) => record.phaseNumber === 2)[`${section}Entries`][0];
const stepOf = (page, seat, roleId) => JSON.stringify([page.player(seat).id, roleId]);
const skipAll = (page) => { while (!/都处理完了/.test(page.title())) page.tap("guide-skip"); };

test("a step shows the ability's own fields, and what is tapped goes into the player's ability record", async (t) => {
  const page = await loadGuide(t);
  page.goTo("占卜师");
  assert.match(page.step(), /data-notes-action="toggle-seat-picker"/);
  assert.match(page.step(), /data-notes-action="pick-seat"/, "the seats of the first empty field are open");
  assert.doesNotMatch(page.step(), /data-target-seat/, "no second, written target");

  page.tap("pick-seat", "4");
  page.tap("pick-seat", "6");
  assert.deepEqual(entry(page.player(3), "target"), { seat1: "4", seat2: "6" });
  assert.equal(page.message(), "", "nothing to tell before there is an answer");

  page.tap("apply-roleinfo-suggestion", "是");
  assert.equal(entry(page.player(3), "result").has_demon, "yes");
  assert.equal(page.message(), "是", "实际告知 follows the record");
  assert.deepEqual(page.nights()[2]?.steps?.[stepOf(page, 3, "r006")]?.message, undefined);

  page.tap("guide-show");
  assert.equal(page.dialogs.shown[0].children[0].textContent, "是");
  page.wait(1000);
  page.tap("guide-done");
  assert.notEqual(page.title(), "");
  assert.ok(!page.title().includes("占卜师"));
  assert.deepEqual(page.nights()[2].steps[stepOf(page, 3, "r006")], { status: "done" }, "the words of the record are not kept as rewritten");
});

test("a placeholder reminder (1, 。, Text, 无) shows the ability text, a real one stays", async (t) => {
  const page = await loadGuide(t);
  const empath = page.state.roles.find((role) => role.name === "共情者");
  for (const placeholder of ["1", "。", "Text", "无"]) {
    empath.otherNightReminder = placeholder;
    page.render();
    page.goTo("共情者");
    assert.ok(page.step().includes(`<p class="story-guide-reminder">${empath.ability}</p>`), placeholder);
  }
  empath.otherNightReminder = "给他看手势。";
  page.render();
  assert.match(page.step(), /<p class="story-guide-reminder">给他看手势。<\/p>/);
});

test("实际告知: rewritten by hand it stays, and can go back to what the record says", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  assert.equal(page.message(), "0");
  page.type("data-message-text", "比 1");
  page.render();
  assert.equal(page.message(), "比 1");
  assert.match(page.step(), /已手改/);

  page.tap("guide-done");
  page.goTo("共情者");
  assert.equal(page.message(), "比 1", "confirming keeps the words");
  page.tap("guide-auto", "改回按记录：0");
  assert.equal(page.message(), "0");
  assert.ok(page.title().includes("共情者"), "stays on the step");
  assert.doesNotMatch(page.step(), /已手改/);
  assert.equal(entry(page.player(1), "result").count, "0", "the record itself was never changed");
});

test("typed back to what the record says, the words count as the record's own; skipping keeps what was written", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  page.type("data-message-text", "0");
  page.tap("guide-done");
  assert.deepEqual(page.nights()[2].steps[stepOf(page, 1, "r005")], { status: "done" });

  page.goTo("占卜师");
  page.type("data-message-text", "再选一次");
  page.tap("guide-skip");
  assert.deepEqual(page.nights()[2].steps[stepOf(page, 3, "r006")], { status: "skip", message: "再选一次" });
  page.goTo("占卜师");
  assert.equal(page.message(), "再选一次");
});

test("typing in an ability field is not redrawn: 实际告知 follows along, unless rewritten by hand", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 2: "数学家" });
  page.goTo("数学家");
  assert.equal(page.type("data-roleinfo-field", "2"), "2", "the field on the page has it at once");
  assert.equal(entry(page.player(2), "result").count, "2");
  page.type("data-message-text", "看手势");
  page.render();
  assert.equal(page.type("data-roleinfo-field", "3"), "看手势");
});

test("what the player never learns is recorded, not told", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "驱魔人", 7: "水手" });
  page.goTo("驱魔人");
  page.tap("pick-seat", "4");
  page.tap("set-roleinfo-field", "是");
  assert.equal(entry(page.player(6), "result").hit_demon, "yes");
  assert.equal(page.message(), "");
  assert.match(page.step(), /<summary>告知玩家（可选）<\/summary>/);
  page.tap("guide-show");
  assert.equal(page.dialogs.shown.length, 0);
  assert.equal(page.dialogs.alert.length, 1);
  page.goTo("水手");
  page.tap("pick-seat", "4");
  page.tap("set-roleinfo-field", "自己");
  assert.equal(page.message(), "");

  // Nobody has decided about this field: it is not brought in either, but the place to write is open.
  delete page.state.roles.find((role) => role.name === "共情者").abilityData.interactionSchema.result.fields[0].told;
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  assert.equal(page.message(), "");
  assert.doesNotMatch(page.step(), /告知玩家（可选）/);
  assert.match(page.step(), /写下要给玩家看的话/);
});

test("half an answer is not told, and an unfinished record is pointed out before dawn", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 1 });
  page.goTo("洗衣妇");
  page.tap("apply-roleinfo-suggestion", "7号");
  assert.equal(page.message(), "", "one seat with its role says who it is");
  page.tap("guide-done");
  page.goTo("共情者");
  page.tap("guide-done");
  page.goTo("厨师");
  page.type("data-message-text", "1");
  page.tap("guide-done");
  skipAll(page);
  assert.match(page.html(), /6号 洗衣妇 · 结果没有填齐/);
  assert.match(page.html(), /1号 共情者 · 没有记录结果/);
  assert.doesNotMatch(page.html(), /2号 厨师 · /, "told in words, as games from before did");

  page.goTo("洗衣妇");
  page.tap("toggle-seat-picker", "—");
  page.tap("pick-seat", "3");
  assert.equal(page.message(), "3号、7号\n送葬者", "by seat number, not the true one first");
  page.tap("guide-done");
  assert.doesNotMatch(page.html(), /洗衣妇 · /);
});

test("应给 fills the first seat and opens the next empty one", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 1 });
  page.goTo("洗衣妇");
  page.tap("apply-roleinfo-suggestion", "7号");
  page.tap("pick-seat", "3");
  const { seat1, seat2 } = page.player(6).roleInfo.records[0].resultEntries[0];
  assert.deepEqual([seat1, seat2], ["7", "3"]);
});

/** Writes the names into 真实身份 one after the other, as one edit of the seat. */
async function roleChanger(page) {
  const players = await page.load("notes/notes-player-actions.js");
  return (seat, names, field = "trueRole") => {
    const { id } = page.player(seat);
    players.beginPlayerEdit(id);
    for (const name of [names].flat()) {
      players.updatePlayerField(id, field, name);
      players.persistPlayerDraft(id);
    }
    players.finishPlayerEdit();
    page.render();
  };
}

test("a role that comes in on a later night is asked for its first night, before and after dawn", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 3 });
  const change = await roleChanger(page);
  change(1, "勒西弗");
  assert.deepEqual([page.player(1).newRoleFirstNight, page.player(1).newRoleNight], [true, 3]);
  page.goTo("勒西弗");
  assert.match(page.step(), /赌徒1/);
  assert.match(page.step(), /攻击对象/);

  ["4", "5", "6"].forEach((seat) => page.tap("pick-seat", seat));
  const [record] = page.player(1).roleInfo.records;
  assert.deepEqual([record.phaseNumber, record.resultEntries[0]], [3, { seat1: "4", seat2: "5", seat3: "6" }], "the gamblers are asked for first, not the attack");
  assert.equal(page.message(), "4号、5号、6号", "the attack that was left out holds nothing back");
  page.tap("guide-done");
  assert.doesNotMatch(page.app.innerHTML, /勒西弗[^<]*没有记录目标/);

  // Saved and read again after dawn, the night is still known; a role that leaves takes it along.
  page.player(1).newRoleFirstNight = false;
  const saved = page.notes.normalizeGame ? page.notes.normalizeGame(structuredClone(page.current())) : page.current();
  assert.equal(saved.players.find((player) => player.seat === 1).newRoleNight, 3);
  change(1, "");
  assert.ok(!page.player(1).newRoleNight);
  assert.ok(!("newRoleNight" in page.notes.createDefaultPlayer(9)), "nothing new in a player who never changed");

  // By day it is the coming night. On day 1 only a role that replaces another one is new: the seats may still be filled in.
  Object.assign(page.current(), { phaseType: "day", phaseNumber: 1 });
  change(1, ["共情者", "勒西弗"]);
  assert.ok(!page.player(1).newRoleFirstNight);
  // Typed letter by letter, the old name is gone before the new one is a role.
  change(2, ["", "勒", "勒西", "勒西弗"]);
  assert.deepEqual([page.player(2).newRoleFirstNight, page.player(2).newRoleNight], [true, 2]);
});

test("新入场: put back to the role it was, dealt or cleared again, a seat is as before; a traveller has a first night", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber: 3 });
  const change = await roleChanger(page);
  const mark = (seat) => [page.player(seat).newRoleFirstNight, page.player(seat).newRoleNight];
  const before = page.current().timeline.length;
  for (const names of [["勒西弗", "洗衣妇"], ["", "洗", "洗衣妇"]]) {
    change(6, names);
    assert.deepEqual(mark(6), [false, undefined]);
  }
  assert.equal(page.current().timeline.length, before, "changed and changed back is not an update");
  // In two edits, and with another seat changed in between; a role that is new itself stays new.
  change(6, "勒西弗");
  change(7, "共情者");
  assert.deepEqual([mark(6), mark(7)], [[true, 3], [true, 3]]);
  change(6, "洗衣妇");
  assert.deepEqual([mark(6), mark(7)], [[false, undefined], [true, 3]]);
  page.current().phaseType = "day";
  change(7, ["勒西弗", "共情者"]);
  assert.deepEqual(mark(7), [true, 3]);

  const storyteller = await page.load("notes/notes-storyteller-actions.js");
  storyteller.assignRandomStorytellerRoles();
  page.current().players.forEach((player) => assert.ok(player.trueRole && !player.newRoleFirstNight && !player.newRoleNight));
  const dealt = page.player(1).trueRole;
  change(1, dealt === "勒西弗" ? "共情者" : "勒西弗");
  assert.deepEqual(mark(1), [true, 4]);
  storyteller.clearStorytellerAssignments();
  assert.ok(!page.player(1).newRoleNight);
  change(1, dealt);
  assert.deepEqual(mark(1), [true, 4], "cleared since, so it is not the role that was there");

  page.state.roles.push({ id: "r-thief", name: "测试窃贼", type: "traveller" });
  const { addTravellerToGame } = await page.load("notes/notes-game-actions.js");
  assert.equal(addTravellerToGame("测试窃贼"), true);
  assert.deepEqual(mark(8), [true, 4], "by day: the coming night");
});

test("a true role filled in by hand leaves a game that reads back the same, so cloud sync sees no change", async (t) => {
  const cases = {
    "filled in on the first night": [1, (change) => change(1, "勒西弗")],
    "changed on a later night": [3, (change) => change(1, "勒西弗")],
    "cleared": [3, (change) => { change(1, "勒西弗"); change(1, ""); }],
    "the mark taken off": [3, (change) => { change(1, "勒西弗"); change(1, false, "newRoleFirstNight"); }],
  };
  for (const [name, [phaseNumber, edit]] of Object.entries(cases)) {
    // One page per test: loadGuide puts the globals back when its test ends.
    await t.test(name, async (t) => {
      const page = await loadGuide(t, SEATS, { phaseType: "night", phaseNumber });
      const { getGameDigest } = await page.load("notes/notes-cloud-merge.js");
      const read = () => page.notes.normalizeGame(JSON.parse(JSON.stringify(page.current())), 0);
      Object.assign(page.current(), read());
      edit(await roleChanger(page));
      const expected = getGameDigest(read());
      assert.equal(getGameDigest(page.current()), expected);
      // Written as null for a while.
      const [player] = page.current().players;
      if (!player.newRoleNight) {
        player.newRoleNight = null;
        assert.equal(getGameDigest(read()), expected);
      }
    });
  }
});

test("枯木教徒: after the third night a blank choice is not pointed out", async (t) => {
  const page = await loadGuide(t, { 1: "枯木教徒", 2: "占卜师" }, { phaseType: "night", phaseNumber: 4 });
  page.goTo("枯木教徒");
  assert.match(page.step(), /选择对象/);
  assert.doesNotMatch(page.step(), /得知角色/);
  page.tap("guide-done");
  page.goTo("占卜师");
  page.tap("guide-done");
  const review = page.html();
  assert.match(review, /占卜师[^<]*没有记录目标/);
  assert.doesNotMatch(review, /枯木教徒[^<]*没有记录目标/);
});

test("点指兵兵: choosing nobody, as it may, is not pointed out", async (t) => {
  const page = await loadGuide(t, { 1: "点指兵兵", 2: "占卜师" }, { phaseType: "night", phaseNumber: 3 });
  page.player(1).roleInfo.records = [{ phaseType: "night", phaseNumber: 3, targetEntries: [], resultEntries: [{ count: "0" }] }];
  for (const name of ["点指兵兵", "占卜师"]) {
    page.goTo(name);
    page.tap("guide-done");
  }
  assert.match(page.html(), /占卜师[^<]*没有记录目标/);
  assert.doesNotMatch(page.html(), /点指兵兵[^<]*没有/);
});

test("三叶草: more than three deaths can be guessed in one night, each player once", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "三叶草" });
  page.goTo("三叶草");
  ["1", "2", "3"].forEach((seat) => page.tap("pick-seat", seat));
  page.tap("add-roleinfo-row");
  page.tap("toggle-seat-picker", "—");
  ["4", "5"].forEach((seat) => page.tap("pick-seat", seat));
  const record = page.player(6).roleInfo.records.find((item) => item.phaseNumber === 2);
  assert.deepEqual(record.targetEntries.flatMap((item) => Object.values(item)).filter(Boolean), ["1", "2", "3", "4", "5"]);
  const open = page.step().slice(page.step().indexOf('data-notes-action="pick-seat"') - 200);
  const option = (seat) => open.match(new RegExp(`<button[^>]*data-notes-action="pick-seat"[^>]*value="${seat}"[^>]*>`))[0];
  assert.match(option(1), /\bdisabled\b/, "a player guessed on the first row cannot be guessed again on the second");
  assert.doesNotMatch(option(7), /\bdisabled\b/);
});

test("或者没有: the one switch is a whole answer", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "图书管理员" }, { phaseType: "night", phaseNumber: 1 });
  page.goTo("图书管理员");
  page.tap("apply-roleinfo-suggestion");
  assert.equal(page.message(), "无外来者");
  page.tap("guide-done");
  skipAll(page);
  assert.doesNotMatch(page.html(), /图书管理员 · /);
});

test("the second tap of a double tap does nothing on the screen the first one has opened", async (t) => {
  const page = await loadGuide(t);
  const done = () => Object.values(page.nights()[2]?.steps || {}).filter((step) => step.status).length;
  for (const gap of [60, 150, 300]) {
    const before = done();
    page.tap("guide-done");
    const title = page.title();
    page.tap("guide-done", "", gap);
    assert.equal(done(), before + 1, `${gap} ms`);
    assert.equal(page.title(), title);
  }
  const before = done();
  page.tap("guide-skip", "", 400);
  page.tap("guide-skip", "", 400);
  assert.equal(done(), before + 2, "a tap meant for the new step counts");

  // 上一步 can be tapped as fast as one likes.
  page.tap("guide-jump", "上一步");
  const title = page.title();
  page.tap("guide-jump", "上一步", 100);
  assert.notEqual(page.title(), title);

  // Within a step nothing is held back.
  page.goTo("占卜师");
  page.tap("toggle-seat-picker", "—");
  page.tap("pick-seat", "4", 80);
  page.tap("pick-seat", "6", 80);
  assert.deepEqual(entry(page.player(3), "target"), { seat1: "4", seat2: "6" });
});

test("大字展示: a double tap does not answer for the player", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  page.tap("guide-show");
  const [, answers] = page.dialogs.shown[0].children;
  let closed = 0;
  page.dialogs.shown[0].close = () => { closed += 1; };
  page.wait(100);
  answers.children.forEach((button) => button.onclick());
  assert.equal(closed, 0);
  page.wait(400);
  answers.children[0].onclick();
  assert.equal(closed, 1);
});

test("a double tap on 入夜 stays in the night, with roles and without", async (t) => {
  const day = { phaseType: "day", phaseNumber: 2 };
  const bare = await loadGuide(t, {}, day);
  bare.tap("begin-night");
  assert.match(bare.app.innerHTML, /data-notes-action="begin-day"/, "天亮 has taken the place of 入夜");
  bare.tap("begin-day", "", 150);
  assert.deepEqual([bare.current().phaseType, bare.current().phaseNumber], ["night", 3]);
  bare.tap("begin-day", "", 1000);
  assert.deepEqual([bare.current().phaseType, bare.current().phaseNumber], ["day", 3]);
});

test("a double tap on 入夜 picks no seat in the guide", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 1: "投毒者", 5: "共情者" }, { phaseType: "day", phaseNumber: 1 });
  page.tap("begin-night");
  assert.ok(page.title().includes("投毒者"));
  page.tap("pick-seat", "3", 150);
  assert.equal(page.player(1).roleInfo?.records?.length || 0, 0);
  page.tap("pick-seat", "3");
  assert.equal(entry(page.player(1), "target").seat, "3");
});

test("formatToldMessage: seats, roles, answers and the 没有 option as the player reads them", async (t) => {
  const { guide: { formatToldMessage } } = await loadGuide(t);
  const cell = (type, value, extra = {}) => ({ section: "result", value, field: { key: type + value, type, told: true, label: extra.label || "", ...extra } });
  const tell = (...cells) => formatToldMessage({ rows: [{ cells }] });
  assert.equal(tell(cell("seat", "2"), cell("seat", "8"), cell("role", "共情者")), "2号、8号\n共情者");
  assert.equal(tell(cell("seat", "11"), cell("seat", "3"), cell("role", "送葬者")), "3号、11号\n送葬者");
  assert.equal(tell(cell("role", "厨师"), cell("role", "共情者")), tell(cell("role", "共情者"), cell("role", "厨师")));
  assert.equal(tell(cell("seat", "2"), cell("seat", ""), cell("role", "共情者")), "", "not before it is complete");
  assert.equal(tell(cell("role", "祈求者"), cell("team", "", { told: false })), "祈求者", "a note of the storyteller's own does not hold it back");
  assert.equal(tell(cell("number", "0", { label: "邪恶数" })), "0");
  assert.equal(tell(cell("team", "evil")), "邪恶");
  assert.equal(tell({ ...cell("seat", "3"), section: "target" }), "", "what the player chose is not told");
});

test("an optional answer next to a required one can wait; half of a required answer cannot", async (t) => {
  const { guide } = await loadGuide(t);
  const row = (...cells) => ({ rows: [{ cells: cells.map(([key, type, required, value]) => ({ section: "result", field: { key, type, required, told: true, label: key }, value })) }] });
  assert.equal(guide.formatToldMessage(row(["seat", "seat", true, "3"], ["类型", "character_type", false, ""])), "3号");
  assert.equal(guide.formatToldMessage(row(["seat", "seat", true, ""], ["类型", "character_type", false, "minion"])), "");
  assert.equal(guide.formatToldMessage(row(["seat1", "seat", false, "3"], ["role", "role", false, ""])), "");
});

test("skip, back and the list of steps; the guide ends on what still needs a look", async (t) => {
  const page = await loadGuide(t);
  const first = page.title();
  assert.ok(!page.buttons().some((item) => item.textContent === "上一步"), "nothing before the first step");
  page.tap("guide-skip");
  const second = page.title();
  assert.notEqual(second, first);
  page.tap("guide-jump", "上一步");
  assert.equal(page.title(), first);
  assert.match(page.step(), /已跳过/);

  // Confirmed without the target it asks for: pointed out before dawn.
  page.goTo("投毒者");
  page.tap("guide-done");
  skipAll(page);
  assert.match(page.html(), /5号 投毒者 · 没有记录目标/);
  assert.match(page.html(), /3号 占卜师 · 已跳过/);
  page.goTo("投毒者");
  page.tap("toggle-seat-picker");
  page.tap("pick-seat", "3");
  page.tap("guide-done");
  assert.match(page.title(), /都处理完了/);
  assert.doesNotMatch(page.html(), /没有记录目标/);
});

test("dead and not-tonight roles are said on their step, without opening seats", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 7: "守鸦人" });
  page.goTo("守鸦人");
  assert.match(page.step(), /死亡当晚才唤醒/);
  assert.doesNotMatch(page.step(), /data-notes-action="pick-seat"/);
  page.player(3).status = "executed";
  page.goTo("占卜师");
  assert.match(page.step(), /已死亡/);
  assert.doesNotMatch(page.step(), /data-notes-action="pick-seat"/);
});

test("天亮: asks once with what is left, then moves to the day through the usual phase step", async (t) => {
  const page = await loadGuide(t);
  skipAll(page);
  const before = JSON.stringify(page.nights());

  page.dialogs.answer = false;
  page.tap("guide-finish", "天亮 · 进入白天 2");
  assert.equal(page.dialogs.confirm.length, 1);
  assert.match(page.dialogs.confirm[0], /已跳过/);
  assert.match(page.dialogs.confirm[0], /已核对状态到期，结束本夜并进入白天 2？$/);
  assert.equal(page.current().phaseType, "night", "answering no changes nothing");
  assert.equal(JSON.stringify(page.nights()), before);

  page.dialogs.answer = true;
  page.tap("guide-finish");
  const game = page.current();
  assert.deepEqual([game.phaseType, game.phaseNumber], ["day", 2]);
  assert.equal(game.storyteller.nights[2].finished, true);
  assert.equal(Object.keys(game.phaseSnapshots || {}).length, 1, "the ended night is saved as it is with +");
  assert.equal(page.html(), "");
  assert.match(page.app.innerHTML, /data-notes-action="begin-night"/);
});

test("提前天亮 from the middle of the night marks what was left as skipped", async (t) => {
  const page = await loadGuide(t);
  page.goTo("投毒者");
  page.tap("pick-seat", "3");
  page.tap("guide-done");
  page.tap("guide-finish", "提前天亮");
  assert.equal(page.current().phaseType, "day");
  const statuses = Object.values(page.nights()[2].steps).map((step) => step.status);
  assert.equal(statuses.filter((status) => status === "done").length, 1);
  assert.ok(statuses.length > 1 && statuses.every(Boolean));
});

test("入夜: on the 说书人 and the 时间线 page of a storyteller's day only, and lands in the guide", async (t) => {
  const page = await loadGuide(t, SEATS, { phaseType: "day", phaseNumber: 1 });
  assert.match(page.app.innerHTML, /今天还没有记提名和处决/);
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  page.tap("begin-night", "入夜 · 进入夜晚 2");
  const game = page.current();
  assert.deepEqual([game.phaseType, game.phaseNumber], ["night", 2]);
  assert.equal(Object.keys(game.phaseSnapshots || {}).length, 1);
  assert.equal(page.state.notes.ui.activeTab, "storyteller");
  assert.match(page.title(), /^第 1 步/);

  // A second tap that was already on its way does not skip the night.
  page.actions.handleNotesAction({ dataset: { notesAction: "begin-night" }, closest: () => null });
  assert.deepEqual([game.phaseType, game.phaseNumber], ["night", 2]);
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /begin-night/);

  Object.assign(game, { mode: "player", phaseType: "day" });
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /begin-night/);
});

test("a role without fields: seats are tapped into the written target, several of them", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 6: "修补匠" });
  page.goTo("修补匠");
  assert.match(page.step(), /data-target-seat value=""/);
  page.tap("toggle-seat-picker", "点选座位");
  page.tap("pick-seat", "3");
  page.tap("pick-seat", "5");
  const saved = () => page.nights()[2].steps[JSON.stringify([page.player(6).id, "r036"])].target;
  assert.equal(saved(), "3、5");
  assert.match(page.step(), /data-target-seat value="3、5"/);
  page.tap("pick-seat", "3");
  assert.equal(saved(), "5", "tapping a chosen seat takes it out");
  page.type("data-target-seat", "3号，5");
  page.render();
  page.tap("pick-seat", "3");
  assert.equal(saved(), "5", "3号 written by hand is the same seat");
});

test("nights written by the older guide still show their target, words and skipped steps", async (t) => {
  const page = await loadGuide(t);
  const key = (seat, roleId) => JSON.stringify([page.player(seat).id, roleId]);
  const older = {
    steps: {
      [key(5, "r017")]: { status: "done", target: "3号，换到4号", message: "" },
      [key(1, "r005")]: { status: "done", message: "你得知 1" },
      [key(3, "r006")]: { status: "skip" },
    },
    cursor: key(1, "r005"),
    finished: false,
  };
  page.current().storyteller.nights = { 2: structuredClone(older) };
  page.render();
  assert.ok(page.title().includes("共情者"), "comes back to the step it was left on");
  assert.equal(page.message(), "你得知 1");
  assert.match(page.html(), /3号，换到4号/, "listed with the steps");
  page.goTo("投毒者");
  assert.match(page.step(), /早先手写的行动目标/);
  assert.match(page.step(), /data-target-seat value="3号，换到4号"/);
  page.goTo("占卜师");
  assert.match(page.step(), /已跳过/);
  assert.deepEqual(page.nights()[2].steps, older.steps, "looking at it changes nothing");

  // Reading a backup back keeps the nights as they are.
  const copy = page.notes.normalizeGame(JSON.parse(JSON.stringify(page.current())), 0);
  assert.deepEqual(copy.storyteller.nights[2].steps, older.steps);
});

test("privacy: nothing of the guide under the shield, and nothing of it in a shared game", async (t) => {
  const page = await loadGuide(t);
  page.goTo("共情者");
  page.tap("apply-roleinfo-suggestion", "0");
  page.type("data-message-text", "只给共情者看的话");
  page.goTo("投毒者");
  page.tap("pick-seat", "3");

  const { createSharePayload } = await page.load("notes/notes-share.js");
  const shared = JSON.stringify(createSharePayload(structuredClone(page.current())));
  assert.doesNotMatch(shared, /只给共情者看的话|"nights"|r017|投毒者|targetEntries":\[\{/);

  page.current().storyteller.privacyShield = true;
  page.render();
  assert.equal(page.html(), "");
  assert.doesNotMatch(page.app.innerHTML, /只给共情者看的话|data-guide/);
  Object.assign(page.current(), { phaseType: "day", phaseNumber: 1 });
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  page.tap("begin-night");
  assert.equal(page.current().phaseType, "night");
  assert.equal(page.html(), "", "入夜 does not lift the shield");
});

test("tapping a button of the guide does not take the focus from a field first (router)", async (t) => {
  const page = await loadGuide(t);
  const listeners = {};
  Object.assign(global.document, {
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    querySelectorAll: () => [], body: { ...global.document.body, classList: { toggle: () => {} } },
  });
  Object.assign(global.window, {
    addEventListener: () => {}, scrollTo: () => {}, requestIdleCallback: () => {},
    history: { replaceState: () => {}, pushState: () => {} }, location: { pathname: "/", search: "", hash: "" },
  });
  await page.load("router.js");
  const press = (inside) => {
    let kept = false;
    const target = { closest: (query) => query.split(",").map((part) => part.trim()).includes(inside) };
    listeners.mousedown.forEach((listener) => listener({ target, preventDefault: () => { kept = true; } }));
    return kept;
  };
  assert.equal(press("[data-guide] button"), true);
  assert.equal(press("[data-guide] input"), false);
});

test("role data: every result of the three official scripts is decided, and an effect is never told", () => {
  const library = path.resolve(__dirname, "../backend/data/library");
  const load = (folder, id) => {
    const file = fs.readdirSync(path.join(library, folder)).find((name) => name.startsWith(`${id}-`));
    return yaml.load(fs.readFileSync(path.join(library, folder, file), "utf8"));
  };
  const results = (role) => role.abilityData?.interactionSchema?.result?.fields || [];
  for (const id of ["s001", "s002", "s003"]) {
    for (const role of load("scripts", id).roleIds.map((roleId) => load("roles", roleId))) {
      results(role).forEach((field) => assert.equal(typeof field.told, "boolean", `${role.name} ${field.label}`));
    }
  }
  // 驱魔人 水手 赌徒 教授 月之子 理发师 心上人 舞蛇人 猎手 魔像 道士
  for (const id of ["r026", "r024", "r028", "r031", "r037", "r070", "r068", "r052", "r022", "r069", "r109"]) {
    const role = load("roles", id);
    results(role).forEach((field) => assert.equal(field.told, false, role.name));
  }
  assert.deepEqual(results(load("roles", "r040")).map((field) => field.told), [true], "教父 learns the outsiders");
});
