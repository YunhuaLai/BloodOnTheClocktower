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
const roles = ["r001", "r004", "r005", "r006", "r007", "r009", "r017", "r018", "r021", "r036"].map((id) =>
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

  state.roles = roles;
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

  const element = (tag, text = "") => {
    const { attributes, dataset } = readTag(tag);
    const root = html() ? readTag(html().match(/^<div[^>]*>/)[0]) : null;
    const self = {
      dataset, textContent: text, value: attributes.value || "",
      matches: (query) => [...query.matchAll(/\[([a-z-]+)\]/g)].every(([, name]) => name in attributes) && !/[.#]/.test(query),
      closest: (query) => {
        if (/^\[data-(target-seat|message-text|roleinfo)/.test(query)) return self.matches(query) ? self : null;
        return root && /\[data-guide\]|\.story-night-detail/.test(query)
          ? { dataset: root.dataset, querySelector: (inner) => (inner === "[data-message-text]" && /data-message-text/.test(html()) ? { value: message() } : null) }
          : null;
      },
    };
    return self;
  };
  const buttons = () => [...app.innerHTML.matchAll(/(<button\b[^>]*>)([\s\S]*?)<\/button>/g)]
    .map(([, tag, body]) => element(tag, unescape(body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim())));
  const tap = (action, text = "") => {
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
  };
  const goTo = (roleName) => {
    const target = buttons().find((item) => item.dataset.notesAction === "guide-jump" && item.textContent.includes(roleName));
    assert.ok(target, `step of ${roleName}`);
    actions.handleNotesAction(target);
  };
  const nights = () => current().storyteller?.nights || {};
  return { state, notes, actions, guide, load, render: renderNotesPage, app, dialogs, current, player, html, step, title, message, buttons, tap, type, goTo, nights };
}

const entry = (player, section) => player.roleInfo.records.find((record) => record.phaseNumber === 2)[`${section}Entries`][0];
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
  assert.deepEqual(page.nights()[2]?.steps?.[JSON.stringify([page.player(3).id, "r006"])]?.message, undefined);

  page.tap("guide-show");
  assert.equal(page.dialogs.shown[0].children[0].textContent, "是");
  page.tap("guide-done");
  assert.notEqual(page.title(), "");
  assert.ok(!page.title().includes("占卜师"));
  assert.equal(page.nights()[2].steps[JSON.stringify([page.player(3).id, "r006"])].status, "done");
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

test("typing in an ability field is not redrawn: 实际告知 follows along, unless rewritten by hand", async (t) => {
  const page = await loadGuide(t, { ...SEATS, 5: "间谍" });
  page.goTo("间谍");
  page.type("data-roleinfo-field", "4号是小恶魔");
  const stepId = JSON.stringify([page.player(5).id, "r018"]);
  const told = { value: "" };
  const target = { closest: () => ({ dataset: { step: stepId }, querySelector: () => told }) };
  page.guide.refreshToldMessage(page.current(), target);
  assert.equal(told.value, "4号是小恶魔");
  assert.ok(page.title().includes("间谍"));

  page.type("data-message-text", "看完了");
  told.value = "看完了";
  page.type("data-roleinfo-field", "4号是小恶魔，6号是洗衣妇");
  page.guide.refreshToldMessage(page.current(), target);
  assert.equal(told.value, "看完了");
});

test("formatToldMessage: seats, roles, answers and the 没有 option as the player reads them", async (t) => {
  const { guide: { formatToldMessage } } = await loadGuide(t);
  const cell = (type, value, extra = {}) => ({ section: "result", value, field: { key: type + value, type, label: extra.label || "", ...extra } });
  const tell = (...cells) => formatToldMessage({ rows: [{ cells }] });
  assert.equal(tell(cell("seat", "2"), cell("seat", "8"), cell("role", "共情者")), "2号、8号\n共情者");
  assert.equal(tell(cell("number", "0", { label: "邪恶数" })), "0");
  assert.equal(tell(cell("team", "evil")), "邪恶");
  assert.equal(tell({ ...cell("seat", "3"), section: "target" }), "", "what the player chose is not told");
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
