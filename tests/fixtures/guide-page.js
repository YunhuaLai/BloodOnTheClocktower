// 打开一局说书人对局的夜间向导：点按钮就像在页面上点一样——按钮从刚渲染出来的 HTML 里取，所以按钮上的数据和处理它的
// 代码对不上时，测试会失败。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { pathToFileURL } = require("node:url");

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

const original = { document: global.document, window: global.window };
global.crypto ??= require("node:crypto").webcrypto; // Node 18 has it only as a module, every browser as a global
let savePrevious = () => {};

// Windows may still hold a file that was just read: wait a little and try again. A folder left in the temp directory is no
// reason for a test to fail. (maxRetries of rmSync waits at every folder in it, 12 s in all.)
async function removeFolder(folder) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      return fs.rmSync(folder, { recursive: true, force: true });
    } catch (error) {
      if (!["EPERM", "EBUSY", "ENOTEMPTY"].includes(error.code)) throw error;
      await delay(100 * attempt);
    }
  }
}

/**
 * Opens a storyteller's game on the night guide. `seats`: { [seat]: 真实身份, or the player's fields };
 * without `setup` the game is one of seven players with every role to choose from. `stored`: what localStorage holds before.
 * `matchMedia`: the window's, for the layouts that depend on its width.
 */
async function openGuide(t, { roles, scripts = [], seats, phase = { phaseType: "night", phaseNumber: 2 }, setup = { scriptMode: "free", playerCount: 7 }, stored = {}, matchMedia }) {
  // Opened after another one in the same test: what that one has still to save must not end up in this one's storage.
  savePrevious();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-guide-"));
  const storage = new Map(Object.entries(stored));
  const dialogs = { confirm: [], alert: [], answer: true, shown: [] };
  global.window = {
    clearTimeout,
    setTimeout,
    matchMedia,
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
    querySelectorAll: () => [],
  };
  fs.cpSync(path.resolve(__dirname, "../../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(new URL(name, pathToFileURL(directory + path.sep)).href);
  const { state } = await load("state.js");
  const notes = await load("notes-state.js");
  const actions = await load("notes-actions.js");
  const guide = await load("notes/notes-storyteller-guide.js");
  const { renderNotesPage } = await load("notes/notes-shell.js");
  const own = { document: global.document, window: global.window };
  savePrevious = () => { notes.flushNotesState(); };
  t.after(async () => {
    savePrevious = () => {};
    // A test may open several games: what one of them has still to save is saved with its own window.
    Object.assign(global, own);
    notes.flushNotesState();
    Object.assign(global, original);
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeFolder(resolved);
  });

  state.roles = structuredClone(roles);
  state.scripts = structuredClone(scripts);
  notes.ensureNotesState();
  const game = Object.assign(
    notes.createGameFromSetup({ ...setup, mode: "storyteller" }), { mode: "storyteller" }, phase);
  Object.entries(seats).forEach(([seat, value]) => {
    const fields = typeof value === "string" ? { trueRole: value } : value;
    const isEvil = ["minion", "demon"].includes(roles.find((role) => role.name === fields.trueRole)?.type);
    Object.assign(game.players[Number(seat) - 1], { trueAlignment: isEvil ? "evil" : "good" }, fields);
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
  // 「第 3 步 · 5号 投毒者」: the line above the title and the title of the step, or the title alone at the end of the night.
  const title = () => {
    const name = html().match(/<h2>([\s\S]*?)<\/h2>/)?.[1].replace(/<[^>]*>/g, "").replace(/^(\d+) 号/, "$1号 ") || "";
    const number = html().match(/<strong>第 (\d+) 步，共/)?.[1];
    return number ? `第 ${number} 步 · ${name}` : name;
  };
  const message = () => unescape(html().match(/data-message-text>([^<]*)</)?.[1] ?? "");

  // The 实际告知 field as it stands on the page: what is written into it is there to read afterwards.
  let toldField = null;
  const element = (tag, text = "", inActions = false, inBar = false) => {
    const { attributes, dataset } = readTag(tag);
    const root = html() ? readTag(html().match(/^<div[^>]*>/)[0]) : null;
    const self = {
      dataset, inBar, textContent: text, label: attributes["aria-label"] || "", value: attributes.value || "",
      matches: (query) => query.startsWith(".story-guide-actions ") ? inActions && self.matches(query.split(" ")[1]) : [...query.matchAll(/\[([a-z-]+)[\]=]/g)].every(([, name]) => name in attributes) && [...query.matchAll(/="([^"]*)"/g)].every(([, value]) => Object.values(attributes).includes(value)) && !/[.#]/.test(query),
      closest: (query) => {
        if (/^\[data-(target-seat|message-text|roleinfo|storyteller-bluff)/.test(query)) return self.matches(query) ? self : null;
        if (/\.story-phase-bar.*\.story-dock/.test(query) && inBar) return self;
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
    // In a bar of the page or among the buttons at its foot: everything a double tap must not reach.
    const isIn = (open, close, index) => app.innerHTML.lastIndexOf(open, index) > app.innerHTML.lastIndexOf(close, index);
    const isInBar = (index) => isIn('<section class="story-phase-bar', "</section>", index) || isIn('story-dock">', "</div>", index);
    return [...app.innerHTML.matchAll(/(<button\b[^>]*>)([\s\S]*?)<\/button>/g)].map((match) =>
      element(match[1], unescape(match[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()), match.index > start && match.index < end, isInBar(match.index)));
  };
  // `text`: what the button says, or its name if it shows only an icon.
  const tap = (action, text = "", after = 1000) => {
    clock += after;
    const button = buttons().find((item) => item.dataset.notesAction === action && [item.textContent, item.label].some((name) => name.startsWith(text)));
    assert.ok(button, `button ${action} ${text} is on the page`);
    actions.handleNotesAction(button);
  };
  // What is in 「更多」 instead of on the bar: it is opened, used and, if it is still there, closed again.
  const tapMore = (action, text = "") => {
    tap("open-menu", "更多工具");
    tap(action, text);
    if (state.notes.ui.menu) tap("close-menu");
  };
  const type = (attribute, value) => {
    const tag = html().match(new RegExp(`<(?:input|textarea|select)\\b[^>]*\\b${attribute}[^>]*>`));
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
  return { state, notes, actions, wait, guide, load, render: renderNotesPage, app, dialogs, current, player, html, step, title, message, buttons, tap, tapMore, type, goTo, nights };
}

module.exports = { openGuide };
