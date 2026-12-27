// 在假 DOM（mini-dom.mjs）里打开对局页：按钮和输入框从画出来的页面里找，点按、输入走 routes/notes.js，和浏览器里一样。
// 所以按钮不在页面上、或者按钮上的数据和处理它的代码对不上时，测试会失败。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./temp-directory.js");

/**
 * Opens a game on the 玩家 tab: `setup` as for createGameFromSetup, `phase` where it stands. A button is found by what a user
 * sees or a screen reader says: tap(动作, 文字或名字). `isWide`: a window of 1200px or more.
 */
async function openNotesDom(t, { roles = [], scripts = [], setup = { scriptMode: "free", playerCount: 7 }, phase = {}, isWide = false } = {}) {
  const { createPage, MiniElement } = await import("./mini-dom.mjs");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-dom-"));
  const saved = { document: global.document, window: global.window };
  const storage = new Map();
  const dialogs = { confirm: [], alert: [], answer: true };
  const dom = createPage();
  Object.defineProperty(dom.document, "activeElement", { get: () => dom.focused || dom.body });
  Object.assign(dom.document, { title: "", documentElement: new MiniElement("html", dom) });
  // A double tap is told from two taps by the time between them (notes-storyteller-tap-guard.js).
  let clock = 1000;
  t.mock.method(performance, "now", () => clock);
  t.mock.method(global, "fetch", () => new Promise(() => {})); // the analysis on the 推理 tab: still running
  // What the page still wants to do later (the running clocks, hiding a message) must not run once the globals are put back.
  const timers = [];
  const keepTimer = (start) => (...args) => timers[timers.push(start(...args)) - 1];
  global.document = dom.document;
  global.window = {
    location: { pathname: "/notes", search: "", hash: "" },
    matchMedia: () => ({ matches: isWide, addEventListener() {} }),
    clearTimeout, setTimeout: keepTimer(setTimeout), clearInterval, setInterval: keepTimer(setInterval),
    confirm: (text) => { dialogs.confirm.push(text); return dialogs.answer; },
    alert: (text) => dialogs.alert.push(text),
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
  };

  fs.cpSync(path.resolve(__dirname, "../../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const { state } = await load("state.js");
  const notes = await load("notes-state.js");
  const route = await load("routes/notes.js");
  // As Chrome does it: a field still typed in reports its change while the page is drawn again and the field goes with it,
  // unless the page itself has changed what is in it.
  const { set: setHtml } = Object.getOwnPropertyDescriptor(MiniElement.prototype, "innerHTML");
  Object.defineProperty(dom.app, "innerHTML", { set(html) {
    const field = dom.focused;
    if (field && dom.app.contains(field)) {
      field.blur();
      if (field.typed !== undefined && field.value === field.typed) route.handleNotesFieldChange(field, true);
    }
    setHtml.call(dom.app, html);
  } });
  const { renderNotesPage } = await load("notes/notes-shell.js");
  t.after(async () => {
    notes.flushNotesState();
    timers.forEach((timer) => clearTimeout(timer)); // intervals too
    Object.assign(global, saved);
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });

  state.roles = structuredClone(roles);
  state.scripts = structuredClone(scripts);
  notes.ensureNotesState();
  const game = Object.assign(notes.createGameFromSetup(setup), phase);
  Object.assign(state.notes, { games: [game], activeGameId: game.id });
  Object.assign(state.notes.ui, { screen: "game", activeTab: "players", playerView: "list" });
  renderNotesPage();

  const nameOf = (button) => [button.textContent.replace(/\s+/g, " ").trim(), button.getAttribute("aria-label") || ""];
  const buttons = (action, root = dom.app) => root.querySelectorAll(`[data-notes-action="${action}"]`);
  /** The button of that action whose text or name begins with `text`; the first one without. */
  const find = (action, text = "", root = dom.app) => {
    const button = buttons(action, root).find((item) => nameOf(item).some((name) => name.startsWith(text)));
    assert.ok(button, `${action} ${text} is on the page: ${buttons(action, root).map((item) => nameOf(item).filter(Boolean).join(" / ")).join("; ")}`);
    return button;
  };
  const press = (button) => {
    assert.ok(!button.disabled, `${nameOf(button).join(" / ")} can be tapped`);
    clock += 1000;
    route.handleNotesAction(button);
  };
  const tap = (action, text = "", root = dom.app) => press(find(action, text, root));
  /** Types into the field (a selector or an element) and leaves it, as a tap somewhere else does; `leave: false` stays in it. */
  const type = async (target, text, { leave = true } = {}) => {
    const field = typeof target === "string" ? dom.app.querySelector(target) : target;
    assert.ok(field, `${target} is on the page`);
    field.focus();
    field.value = text;
    field.typed = text;
    route.handleNotesFieldChange(field);
    if (!leave) return;
    field.typed = undefined;
    field.blur();
    route.handleNotesFieldChange(field, true);
    await new Promise((resolve) => setTimeout(resolve, 5)); // a field of a sheet is written once the focus has moved on
  };

  /** All that is stored of the game: without the times, and with the new ids numbered in their order. */
  const stored = () => {
    const players = new Set(notes.getActiveGame().players.map(({ id }) => id));
    const numbers = new Map();
    return JSON.parse(JSON.stringify(notes.getActiveGame(), (key, value) => {
      if (/(?:^at|At)$/.test(key)) return undefined;
      if (typeof value !== "string" || players.has(value) || !/^[a-z]+-[a-z0-9]{6,}-[a-z0-9]{4,}$/.test(value)) return value;
      if (!numbers.has(value)) numbers.set(value, `new id ${numbers.size + 1}`);
      return numbers.get(value);
    }));
  };
  /** The same game as it was at `start` (a clone of it), to do something else with it. */
  const restart = (start) => {
    Object.assign(state.notes, { games: [structuredClone(start)], activeGameId: start.id });
    renderNotesPage();
  };

  return {
    state, notes, load, stored, restart, app: dom.app, dialogs, storage, buttons, find, press, tap, type,
    render: renderNotesPage,
    game: () => notes.getActiveGame(),
    player: (seat) => notes.getActiveGame().players.find((player) => player.seat === seat),
    sheet: () => dom.app.querySelector("[data-notes-sheet]"),
  };
}

module.exports = { openNotesDom };
