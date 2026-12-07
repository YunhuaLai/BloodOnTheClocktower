// The router loads the /notes page on demand (import("./routes/notes.js")): it renders through that
// module, shows a message in Chinese instead of a blank page when the module cannot be loaded, tries
// again on the next visit, and fetches it while idle after any other page.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// A stand-in for routes/notes.js that records what the router asks of it.
const ROUTE_STUB = `
globalThis.__notesRoute.loads += 1;
export function renderNotesRoute(previousPath) { globalThis.__notesRoute.renders.push(previousPath); }
export function releaseNotesSheet() { globalThis.__notesRoute.releases += 1; }
export function handleNotesAction() {}
export function handleNotesFieldChange() {}
export function handleNotesImportFile() {}
export function toggleGameFavorite() {}
export function deleteSavedGames() {}
`;

async function loadRouter(t, { withRoute = true } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-router-lazy-"));
  const previous = { document: global.document, window: global.window, navigator: global.navigator };
  const storage = new Map();
  const idle = [];
  const app = { innerHTML: "" };
  globalThis.__notesRoute = { loads: 0, renders: [], releases: 0 };

  global.window = {
    clearTimeout,
    setTimeout,
    addEventListener: () => {},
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
    addEventListener: () => {},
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

  t.after(() => {
    global.document = previous.document;
    global.window = previous.window;
    if (previous.navigator === undefined) {
      delete global.navigator;
    }
    delete globalThis.__notesRoute;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return { app, idle, routeFile, router, state, calls: globalThis.__notesRoute };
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

test("other pages fetch the notes module when the browser is idle, and /notes then reuses it", async (t) => {
  const { router, idle, calls } = await loadRouter(t);

  window.location.pathname = "/nowhere";
  router.startApp();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.loads, 0, "nothing extra before the page is idle");
  assert.equal(idle.length, 1);

  idle.shift()();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.loads, 1);

  window.location.pathname = "/notes";
  await router.renderRoute();
  assert.equal(calls.loads, 1, "opening /notes afterwards uses the prefetched module");
  assert.equal(calls.renders.length, 1);
});
