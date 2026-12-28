const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// notes-sheet.js against a small fake DOM: one optional sheet, its controls, and the page's triggers.
function createDom() {
  const classes = new Set();
  const listeners = {};
  const dom = {
    sheet: null,
    triggers: [],
    activeElement: null,
    scrolledTo: null,
  };
  const makeElement = (name, extra = {}) => {
    const element = {
      name,
      dataset: {},
      focus() {
        dom.activeElement = element;
      },
      closest: () => null,
      ...extra,
    };
    return element;
  };
  dom.makeSheet = (id) => {
    const close = makeElement("close", { clicked: 0 });
    close.click = () => {
      close.clicked += 1;
    };
    const input = makeElement("input");
    const submit = makeElement("submit");
    const controls = [close, input, submit];
    const sheet = makeElement("sheet", {
      dataset: { notesSheet: id },
      contains: (element) => controls.includes(element),
      querySelector: (selector) => {
        if (selector === "[data-sheet-autofocus]") return input;
        if (selector === "[data-sheet-close]") return close;
        return null;
      },
      querySelectorAll: () => controls,
    });
    Object.assign(sheet, { close, input, submit });
    return sheet;
  };
  global.window = {
    scrollY: 0,
    scrollTo: ({ top }) => {
      dom.scrolledTo = top;
    },
  };
  global.document = {
    documentElement: {
      classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) },
    },
    get activeElement() {
      return dom.activeElement;
    },
    querySelector: (selector) => ({ "[data-notes-sheet]": dom.sheet, "dialog[open]": dom.dialog })[selector] || null,
    querySelectorAll: (selector) => {
      const match = selector.match(/data-sheet-trigger="([^"]+)"/);
      return match ? dom.triggers.filter((trigger) => trigger.dataset.sheetTrigger === match[1]) : [];
    },
    addEventListener: (type, handler) => {
      listeners[type] = handler;
    },
  };
  dom.locked = () => classes.has("notes-sheet-locked");
  dom.key = (key, extra = {}) => {
    const event = { key, shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra };
    listeners.keydown?.(event);
    return event;
  };
  dom.trigger = (id) => {
    const trigger = makeElement(`trigger-${id}`);
    trigger.dataset.sheetTrigger = id;
    return trigger;
  };
  return dom;
}

async function loadSheet(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-notes-sheet-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  t.after(async () => {
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  return import(pathToFileURL(path.join(directory, "notes/notes-sheet.js")).href);
}

test("a sheet locks the page, takes focus, and gives both back to the trigger that opened it", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  const fab = dom.trigger("timeline-compose");
  const card = dom.trigger("timeline-compose");
  dom.triggers = [card, fab];
  window.scrollY = 420;

  sheet.noteSheetTrigger("timeline-compose", fab);
  dom.sheet = dom.makeSheet("timeline-compose");
  sheet.syncNotesSheet();
  assert.equal(dom.locked(), true);
  assert.equal(dom.activeElement, dom.sheet.input);

  // A re-render under the open sheet keeps the lock and puts focus back inside.
  window.scrollY = 0;
  dom.sheet = dom.makeSheet("timeline-compose");
  sheet.syncNotesSheet();
  assert.equal(dom.locked(), true);
  assert.equal(dom.activeElement, dom.sheet.input);

  // Closed: unlocked, scroll back to where it was, focus on the same trigger (the page re-rendered it).
  const newFab = dom.trigger("timeline-compose");
  dom.triggers = [dom.trigger("timeline-compose"), newFab];
  dom.sheet = null;
  sheet.syncNotesSheet();
  assert.equal(dom.locked(), false);
  assert.equal(dom.scrolledTo, 420);
  assert.equal(dom.activeElement, newFab);
});

test("closing onto another page (no trigger left) unlocks without moving scroll; leaving /notes releases", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  dom.sheet = dom.makeSheet("phase-picker");
  sheet.syncNotesSheet();
  assert.equal(dom.locked(), true);
  dom.sheet = null;
  sheet.syncNotesSheet();
  assert.equal(dom.locked(), false);
  assert.equal(dom.scrolledTo, null);

  dom.sheet = dom.makeSheet("phase-picker");
  sheet.syncNotesSheet();
  sheet.releaseNotesSheet();
  assert.equal(dom.locked(), false);
});

test("what was tapped is back in its place on the screen, even if the page above it has grown", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  const at = (top) => Object.assign(dom.trigger("story-player"), { getBoundingClientRect: () => ({ top }) });
  const seat = at(300);
  dom.triggers = [seat];
  window.scrollY = 900;
  sheet.noteSheetTrigger("story-player", seat);
  dom.sheet = dom.makeSheet("story-player");
  sheet.syncNotesSheet();

  dom.triggers = [at(340)];
  dom.sheet = null;
  sheet.syncNotesSheet();
  assert.equal(dom.scrolledTo, 940);
});

test("a sheet hidden together with its page (防窥) still returns to where it was opened", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  const seats = [dom.trigger("story-player"), dom.trigger("story-player")];
  dom.triggers = seats;
  window.scrollY = 900;
  sheet.noteSheetTrigger("story-player", seats[1]);
  dom.sheet = dom.makeSheet("story-player");
  sheet.syncNotesSheet();

  // The page is hidden, too short to be scrolled, and shown again with the sheet still open.
  Object.assign(dom, { sheet: null, triggers: [] });
  window.scrollY = 0;
  sheet.syncNotesSheet();
  assert.equal(dom.locked(), false);
  Object.assign(dom, { sheet: dom.makeSheet("story-player"), triggers: seats });
  sheet.syncNotesSheet();
  assert.equal(dom.locked(), true);

  dom.sheet = null;
  sheet.syncNotesSheet();
  assert.equal(dom.scrolledTo, 900);
  assert.equal(dom.activeElement, seats[1]);
});

test("Esc closes the open sheet, but not while an input method is composing; Tab wraps inside", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  dom.sheet = dom.makeSheet("timeline-compose");
  sheet.syncNotesSheet();

  dom.key("Escape", { isComposing: true });
  assert.equal(dom.sheet.close.clicked, 0);
  dom.key("Escape");
  assert.equal(dom.sheet.close.clicked, 1);

  dom.activeElement = dom.sheet.submit;
  assert.equal(dom.key("Tab").defaultPrevented, true);
  assert.equal(dom.activeElement, dom.sheet.close);
  assert.equal(dom.key("Tab", { shiftKey: true }).defaultPrevented, true);
  assert.equal(dom.activeElement, dom.sheet.submit);

  // A <dialog> open above the sheet has the keys to itself.
  dom.dialog = {};
  assert.equal(dom.key("Escape").defaultPrevented, false);
  assert.equal(dom.key("Tab").defaultPrevented, false);
  assert.equal(dom.sheet.close.clicked, 1);
  dom.dialog = null;
  dom.key("Escape");
  assert.equal(dom.sheet.close.clicked, 2);

  // No sheet: keys are left alone.
  dom.sheet = null;
  sheet.syncNotesSheet();
  assert.equal(dom.key("Escape").defaultPrevented, false);
});

test("closing the sheet of a player goes back to that player, whatever was added above", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  const trigger = (playerId) => {
    const element = dom.trigger("player");
    element.dataset.playerId = playerId;
    return element;
  };
  // Each row has two ways in: the seat and its summary.
  dom.triggers = [trigger("p1"), trigger("p1"), trigger("p2"), trigger("p2")];
  sheet.noteSheetTrigger("player", dom.triggers[3]);
  dom.sheet = dom.makeSheet("player");
  sheet.syncNotesSheet();
  // A reminder about p1 now has a button of its own above the list.
  dom.triggers = [trigger("p1"), trigger("p1"), trigger("p1"), trigger("p2"), trigger("p2")];
  dom.sheet = null;
  sheet.syncNotesSheet();
  assert.equal(dom.activeElement, dom.triggers[4]);
});

// A sheet of plain controls, drawn anew by every call.
function drawControls(dom, controls) {
  const panel = { scrollTop: 100, dataset: {} };
  const elements = controls.map(({ top = 0, folded = false, ...control }) => ({
    tagName: "INPUT", id: "", name: "", ...control,
    closest: (selector) => (folded && selector.startsWith("details") ? { parentElement: null } : null),
    getBoundingClientRect: () => ({ top }),
    focus() { dom.activeElement = this; },
    setSelectionRange(start, end) { Object.assign(this, { selectionStart: start, selectionEnd: end }); },
  }));
  dom.sheet = {
    dataset: { notesSheet: "player" },
    contains: (element) => elements.includes(element),
    querySelector: (selector) => (selector === ".notes-sheet-panel" ? panel : null),
    querySelectorAll: () => elements,
  };
  return { elements, panel };
}

test("a redraw keeps the field in use: focus, cursor, and its place on the screen", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  const field = (name, top) => ({ dataset: { playerId: "p1", field: name }, top });
  const before = drawControls(dom, [field("claim", 200), field("extraInfo", 500)]);
  before.elements[1].focus();
  before.elements[1].setSelectionRange(2, 4);
  const focus = sheet.captureSheetFocus();

  // The role that was just filled in brought two fields of its own.
  const after = drawControls(dom, [field("claim", 200), field("target", 300), field("result", 400), field("extraInfo", 780)]);
  sheet.restoreSheetFocus(focus);
  assert.equal(dom.activeElement, after.elements[3]);
  assert.deepEqual([after.elements[3].selectionStart, after.elements[3].selectionEnd], [2, 4]);
  assert.equal(after.panel.scrollTop, 380);

  // A sheet that has just been closed, or another one, is left alone.
  dom.activeElement = null;
  dom.sheet = null;
  sheet.restoreSheetFocus(focus);
  const other = drawControls(dom, [field("extraInfo", 0)]);
  dom.sheet.dataset.notesSheet = "share";
  sheet.restoreSheetFocus(focus);
  assert.equal(dom.activeElement, null);
  assert.equal(other.panel.scrollTop, 100);
});

test("equal controls are told apart by their order; one that changed with the tap is found by its place", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  const chip = (value) => ({ tagName: "BUTTON", dataset: { value } });
  const twice = drawControls(dom, [chip("a"), chip("a"), chip("b")]);
  twice.elements[1].focus();
  let focus = sheet.captureSheetFocus();
  let drawn = drawControls(dom, [chip("a"), chip("a"), chip("b")]);
  sheet.restoreSheetFocus(focus);
  assert.equal(dom.activeElement, drawn.elements[1]);

  drawn.elements[2].focus();
  focus = sheet.captureSheetFocus();
  drawn = drawControls(dom, [chip("a"), chip("a"), chip("c")]);
  sheet.restoreSheetFocus(focus);
  assert.equal(dom.activeElement, drawn.elements[2]);
});

test("Tab skips what is folded away in the sheet", async (t) => {
  const dom = createDom();
  const sheet = await loadSheet(t);
  const { elements } = drawControls(dom, [{ dataset: { a: "1" } }, { dataset: { a: "2" } }, { dataset: { a: "3" }, folded: true }]);
  sheet.syncNotesSheet();
  elements[1].focus();
  assert.equal(dom.key("Tab").defaultPrevented, true);
  assert.equal(dom.activeElement, elements[0]);
});
