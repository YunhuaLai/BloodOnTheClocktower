// The router loads the /notes page on demand (import("./routes/notes.js")): it renders through that
// module, shows a message in Chinese instead of a blank page when the module cannot be loaded, tries
// again on the next visit, and fetches it while idle after any other page.
async function waitUntil(ready) {
  const deadline = Date.now() + 5000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, "router did not finish loading");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

// A stand-in for routes/notes.js that records what the router asks of it. Its top-level await lets a
// test hold the import open (gate) to navigate while it is still loading; fail makes it throw then.
const ROUTE_STUB = `
globalThis.__notesRoute.loads += 1;
await globalThis.__notesRoute.gate;
if (globalThis.__notesRoute.fail) throw new Error("network");
export function renderNotesRoute(previousPath) { globalThis.__notesRoute.renders.push(previousPath); }
export function releaseNotesSheet() { globalThis.__notesRoute.releases += 1; }
export function handleNotesPop() { return Boolean(globalThis.__notesRoute.isInnerStep); }
export function leaveNotesBack() { globalThis.__notesRoute.leaves = (globalThis.__notesRoute.leaves || 0) + 1; }
export function handleNotesAction(button) { globalThis.__notesRoute.actions?.push(button); }
export function handleNotesFieldChange() {}
export function handleNotesFieldLeave(target) { globalThis.__notesRoute.typing?.push(["leave", target]); }
export function noteComposition(event) { globalThis.__notesRoute.typing?.push([event.type, event.target]); }
export function saveTypedName(when) { globalThis.__notesRoute.save?.(when); }
export function handleNotesImportFile() {}
export function toggleGameFavorite() {}
export function deleteSavedGames() {}
`;

async function loadRouter(t, { withRoute = true } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-router-lazy-"));
  const previous = { document: global.document, window: global.window, navigator: global.navigator };
  const storage = new Map();
  const idle = [];
  const app = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  const listeners = {};
  globalThis.__notesRoute = { loads: 0, renders: [], releases: 0, gate: Promise.resolve() };

  global.window = {
    clearTimeout,
    setTimeout,
    addEventListener: (type, listener) => { listeners[`window:${type}`] = listener; },
    scrollTo: () => {},
    requestIdleCallback: (callback) => idle.push(callback),
    history: { replaceState: () => {}, pushState: () => {} },
    location: { pathname: "/", search: "", hash: "" },
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
    },
  };
  global.document = {
    title: "",
    // Other modules listen to some of these events too.
    addEventListener: (type, listener) => {
      const previous = listeners[type];
      listeners[type] = (event) => { previous?.(event); listener(event); };
    },
    body: { classList: { toggle: () => {} } },
    querySelector: (selector) => (selector === "#app" ? app : null),
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  if (typeof global.navigator === "undefined") {
    global.navigator = {};
  }

  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const routeFile = path.join(directory, "routes", "notes.js");
  if (withRoute) {
    fs.writeFileSync(routeFile, ROUTE_STUB);
  } else {
    fs.rmSync(routeFile);
  }
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const { state } = await load("state.js");
  // The catalog is already there: these tests are about the notes module, not the data.
  state.catalog.fullLoaded = true;
  state.catalog.homeLoaded = true;
  const router = await load("router.js");

  t.after(async () => {
    global.document = previous.document;
    global.window = previous.window;
    if (previous.navigator === undefined) {
      delete global.navigator;
    }
    delete globalThis.__notesRoute;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  return { app, idle, listeners, routeFile, router, state, calls: globalThis.__notesRoute };
}

test("router.js no longer imports the notes page statically", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../frontend/scripts/router.js"), "utf8");
  assert.ok(!/from "\.\/notes-actions\.js"|from "\.\/notes\/notes-shell\.js"/.test(source));
  assert.match(source, /import\("\.\/routes\/notes\.js"\)/);
});

test("/notes is rendered by the on-demand module, loaded once", async (t) => {
  const { router, calls, state } = await loadRouter(t);

  window.location.pathname = "/notes";
  await router.renderRoute();
  assert.equal(calls.loads, 1);
  assert.deepEqual(calls.renders, [""]);

  await router.renderRoute();
  assert.equal(calls.loads, 1, "the module is not fetched again");
  assert.deepEqual(calls.renders, ["", "/notes"]);

  // Leaving /notes closes its bottom sheet through the same module.
  window.location.pathname = "/nowhere";
  await router.renderRoute();
  assert.equal(calls.releases, 1);
  assert.equal(state.currentPath, "/nowhere");
});

test("a step of the back button inside /notes is not a page change: nothing is drawn, nobody else hears of it", async (t) => {
  const { router, calls, listeners } = await loadRouter(t);
  window.location.pathname = "/notes";
  await router.renderRoute();
  let stopped = 0;
  const pop = async () => {
    listeners["window:popstate"]({ stopImmediatePropagation: () => { stopped += 1; } });
    await new Promise(setImmediate);
  };

  calls.isInnerStep = true;
  await pop();
  assert.deepEqual([stopped, calls.renders.length], [1, 1]);

  // Any other step is drawn as before; leaving the page tells the module so.
  calls.isInnerStep = false;
  window.location.pathname = "/nowhere";
  await pop();
  await waitUntil(() => calls.releases === 1);
  assert.deepEqual([stopped, calls.leaves], [1, 1]);
});

test("the notes page hears of a name being typed and left; it is saved before the page goes", async (t) => {
  const { router, calls, listeners, routeFile, state } = await loadRouter(t);
  const target = { closest: () => null };
  const compositions = ["compositionstart", "compositionupdate", "compositionend"];
  // Before the module is there, nothing is asked of it.
  for (const type of [...compositions, "focusout", "visibilitychange", "window:pagehide"]) listeners[type]({ type, target });

  window.location.pathname = "/notes";
  await router.renderRoute();
  calls.typing = [];
  for (const type of compositions) listeners[type]({ type, target });
  listeners.focusout({ target });
  assert.deepEqual(calls.typing, [...compositions.map((type) => [type, target]), ["leave", target]]);

  const notes = await import(pathToFileURL(path.join(path.dirname(path.dirname(routeFile)), "notes-state.js")).href);
  notes.ensureNotesState();
  notes.flushNotesState();
  let writes = 0;
  const { setItem } = window.localStorage;
  window.localStorage.setItem = (key, value) => { writes += 1; setItem(key, value); };
  let saved = "";
  calls.save = (when) => {
    saved = when;
    state.notes.games.push(notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 }));
    notes.saveNotesState();
  };
  const isWritten = (type, visibilityState) => {
    [writes, saved] = [0, ""];
    document.visibilityState = visibilityState;
    listeners[type]({ type });
    return writes > 0 && saved;
  };
  assert.equal(isWritten("visibilitychange", "visible"), false);
  assert.equal(isWritten("visibilitychange", "hidden"), "hidden", "the phone may close a page in the background");
  assert.equal(isWritten("window:pagehide", "hidden"), "closing");
});

test("撤销 and the buttons next to a typed name leave the focus in the field: a change would redraw the page before the click", async (t) => {
  const { listeners } = await loadRouter(t);
  const isKept = (matching) => {
    let kept = false;
    const target = { closest: (selector) => (selector.split(", ").includes(matching) ? target : null) };
    listeners.mousedown({ target, preventDefault: () => { kept = true; } });
    return kept;
  };
  const next = [".notes-game-bar button", ".notes-dock button", ".notes-seat-row button", ".notes-seat-panel button", ".notes-player-sheet button", ".notes-record-sheet button"];
  const focus = (tag) => { document.activeElement = { matches: (selector) => selector.split(", ").includes(tag) }; };
  for (const field of ["input", "textarea", "select"]) {
    focus(field);
    for (const selector of next) assert.equal(isKept(selector), true, `${field}: ${selector}`);
    assert.equal(isKept('[data-notes-action="go-home"]'), false);
  }
  // With nothing typed in, the button takes the focus itself, so that the sheet it opens does not draw a keyboard's ring.
  focus("button");
  for (const selector of next) assert.equal(isKept(selector), false, selector);
});

test("速记框里按回车就是点「写入」；输入法选字的回车、按住不放的、别的键和别的输入框不算", async (t) => {
  const { listeners } = await loadRouter(t);
  let taps = 0;
  const button = { click: () => { taps += 1; } };
  const line = { querySelector: (selector) => (selector === '[data-notes-action="brief"]' ? button : null) };
  const inBrief = { matches: (selector) => selector === ".notes-brief input", closest: (selector) => (selector === ".notes-brief" ? line : null) };
  const press = (event) => {
    const before = taps;
    listeners.keydown({ key: "Enter", keyCode: 13, isComposing: false, repeat: false, target: inBrief, preventDefault() {}, ...event });
    return taps - before;
  };
  assert.equal(press({}), 1);
  assert.equal(press({ isComposing: true }), 0);
  assert.equal(press({ keyCode: 229 }), 0, "Safari ends the composition before it reports the key");
  assert.equal(press({ repeat: true }), 0, "held down, it would answer the question that comes next");
  assert.equal(press({ key: "a", keyCode: 65 }), 0);
  assert.equal(press({ target: { ...inBrief, matches: () => false } }), 0);
});

test("左右滑过一局以后，下一次点按照常算；鼠标拖完自带的那一次点击不算", async (t) => {
  const { router, calls, listeners } = await loadRouter(t);
  window.location.pathname = "/notes";
  await router.renderRoute();
  calls.actions = [];
  const swipe = { dataset: { swipeGameId: "g" }, classList: { add() {}, remove() {} }, style: {} };
  const row = { dataset: { notesAction: "open-game" }, type: "button" };
  row.closest = (selector) => ({ "[data-swipe-game-id]": swipe, ".notes-saved-item": row, "[data-notes-action]": row })[selector] || null;
  const fire = (type, clientX = 200, more = {}) => listeners[type]({ target: row, clientX, clientY: 300, pointerId: 1, detail: 1, preventDefault() {}, stopPropagation() {}, ...more });
  const drag = () => { fire("pointerdown"); fire("pointermove", 230); fire("pointermove", 240); fire("pointerup", 240); };
  const opened = () => calls.actions.splice(0).length;

  drag(); // a finger: no click follows
  fire("pointerdown"); fire("pointerup"); fire("click");
  assert.equal(opened(), 1, "the next tap opens the game");
  drag();
  fire("click", 240);
  assert.equal(opened(), 0, "the click a mouse reports after it has dragged the row");
  fire("pointerdown"); fire("pointerup"); fire("click");
  assert.equal(opened(), 1);
  drag();
  fire("click", 0, { detail: 0 });
  assert.equal(opened(), 1, "a keyboard or a screen reader");
});

test("a notes module that cannot be loaded gives a Chinese message and a way back, not a blank page", async (t) => {
  const { app, router, routeFile, calls } = await loadRouter(t, { withRoute: false });

  window.location.pathname = "/notes";
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });
  await router.renderRoute();

  assert.match(document.title, /对局页面加载失败/);
  assert.match(app.innerHTML, /对局页面没能打开/);
  assert.match(app.innerHTML, /<a class="primary-link" href="\/notes">刷新页面<\/a>/);
  assert.ok(!app.innerHTML.includes("data-link"), "the button reloads the page (a new shell), not a client-side route");
  assert.equal(calls.renders.length, 0);

  // Leaving /notes is unaffected, and the next visit tries the import again.
  window.location.pathname = "/nowhere";
  await router.renderRoute();
  fs.writeFileSync(routeFile, ROUTE_STUB);
  window.location.pathname = "/notes";
  await router.renderRoute();
  assert.deepEqual(calls.renders, ["/nowhere"]);
});

test("the daily puzzle is loaded on demand too: a message when it cannot be, cleaned up when it is left", async (t) => {
  const { app, router, routeFile, calls } = await loadRouter(t);
  const puzzleFile = path.join(path.dirname(routeFile), "puzzle.js");
  t.mock.method(console, "error", () => {});
  fs.rmSync(puzzleFile);
  window.location.pathname = "/puzzle";
  await router.renderRoute();
  assert.equal(document.title, "每日推理加载失败 · 血染钟楼对局房间");
  assert.match(app.innerHTML, /每日推理没能打开/);
  assert.match(app.innerHTML, /<a class="primary-link" href="\/puzzle">刷新页面<\/a>/);

  fs.writeFileSync(puzzleFile, `export function mountPuzzle(app) {
    app.innerHTML = "puzzle";
    return () => { globalThis.__notesRoute.renders.push("left the puzzle"); };
  }`);
  await router.renderRoute();
  assert.equal(app.innerHTML, "puzzle", "the next visit tries again");
  assert.equal(document.title, "每日推理 · 血染钟楼对局房间");
  assert.deepEqual(calls.renders, []);
  window.location.pathname = "/nowhere";
  await router.renderRoute();
  assert.deepEqual(calls.renders, ["left the puzzle"]);
});

test("other pages fetch the notes module when the browser is idle, and /notes then reuses it", async (t) => {
  const { router, idle, calls } = await loadRouter(t);

  window.location.pathname = "/nowhere";
  router.startApp();
  await waitUntil(() => idle.length);
  assert.equal(calls.loads, 0, "nothing extra before the page is idle");
  assert.equal(idle.length, 1);

  idle.shift()();
  await waitUntil(() => calls.loads);
  assert.equal(calls.loads, 1);

  window.location.pathname = "/notes";
  await router.renderRoute();
  assert.equal(calls.loads, 1, "opening /notes afterwards uses the prefetched module");
  assert.equal(calls.renders.length, 1);
});

test("/notes/ with a trailing slash is the notes page too", async (t) => {
  const { router, calls, idle } = await loadRouter(t);

  window.location.pathname = "/notes/";
  router.startApp();
  await waitUntil(() => calls.renders.length);
  assert.equal(calls.loads, 1);
  assert.deepEqual(calls.renders, [""], "rendered, not left on 正在加载资料…");
  assert.equal(idle.length, 0, "no idle prefetch on the notes page itself");

  // Coming back to /notes from /notes/ is not a visit from another page.
  window.location.pathname = "/notes";
  await router.renderRoute();
  assert.deepEqual(calls.renders, ["", "/notes/"]);
});

test("a notes module that cannot be loaded at /notes/ still shows the message", async (t) => {
  const { app, router } = await loadRouter(t, { withRoute: false });
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });

  window.location.pathname = "/notes/";
  await router.renderRoute();
  assert.match(document.title, /对局页面加载失败/);
  assert.match(app.innerHTML, /对局页面没能打开/);
});

test("leaving /notes while its module loads does not draw the notes page over the next page", async (t) => {
  const { app, router, calls } = await loadRouter(t);
  let open;
  calls.gate = new Promise((resolve) => {
    open = resolve;
  });

  window.location.pathname = "/notes";
  const pending = router.renderRoute();
  window.location.pathname = "/nowhere";
  await router.renderRoute();
  const notFoundPage = app.innerHTML;
  open();
  await pending;
  assert.deepEqual(calls.renders, [], "the stale /notes render gave up");
  assert.equal(app.innerHTML, notFoundPage);
});

test("/notes, elsewhere, /notes again while it loads: only the last visit renders, once", async (t) => {
  const { router, calls } = await loadRouter(t);
  let open;
  calls.gate = new Promise((resolve) => {
    open = resolve;
  });

  window.location.pathname = "/notes";
  const first = router.renderRoute();
  window.location.pathname = "/nowhere";
  const second = router.renderRoute();
  window.location.pathname = "/notes";
  const third = router.renderRoute();
  open();
  await Promise.all([first, second, third]);
  assert.equal(calls.loads, 1);
  assert.deepEqual(calls.renders, ["/nowhere"]);
});

test("a module failure after the user left /notes does not replace the page they went to", async (t) => {
  const { app, router, calls } = await loadRouter(t);
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });
  let open;
  calls.gate = new Promise((resolve) => {
    open = resolve;
  });
  calls.fail = true;

  window.location.pathname = "/notes";
  const pending = router.renderRoute();
  window.location.pathname = "/nowhere";
  await router.renderRoute();
  const notFoundPage = app.innerHTML;
  open();
  await pending;
  assert.equal(app.innerHTML, notFoundPage);
  assert.doesNotMatch(document.title, /对局页面加载失败/);
});

test("what is typed into the role search is still there after another page", async (t) => {
  const { app, listeners, router, state } = await loadRouter(t);
  state.catalog.bootstrapLoaded = true;
  const open = (pathname) => { window.location.pathname = pathname; return router.renderRoute(); };
  await open("/roles");
  assert.match(app.innerHTML, /id="searchInput" type="search" value=""/);

  window.setTimeout = () => 0; // the list itself is drawn a moment later, which is not what this is about
  listeners.input({ target: { id: "searchInput", value: "占卜师", closest: () => null } });
  await open("/nowhere");
  assert.doesNotMatch(app.innerHTML, /searchInput/);
  await open("/roles");
  assert.match(app.innerHTML, /id="searchInput" type="search" value="占卜师"/);
});
