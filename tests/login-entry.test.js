// 登录入口（「我的」里「账号和同步」那一屏）：?return= 只认本站路径；点按时叫出键盘的占位输入框（keyboard-proxy.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const ORIGIN = "http://localhost:3000";

async function loadFrontend(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-login-entry-"));
  const previous = { window: global.window, document: global.document };
  const storage = new Map();
  const appended = [];
  const doc = {
    title: "",
    activeElement: null,
    visibilityState: "visible",
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    body: { append: (node) => appended.push(node) },
    createElement(tag) {
      const node = {
        tag,
        attributes: {},
        removed: false,
        blurred: false,
        setAttribute(name, value) { this.attributes[name] = value; },
        focus() { doc.activeElement = node; },
        blur() { this.blurred = true; if (doc.activeElement === node) doc.activeElement = null; },
        remove() { this.removed = true; },
      };
      return node;
    },
  };
  global.window = {
    clearTimeout,
    setTimeout,
    addEventListener: () => {},
    location: { origin: ORIGIN, pathname: "/profile", search: "", hash: "" },
    history: { replaceState: () => {}, pushState: () => {} },
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
  };
  global.document = doc;

  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    doc,
    appended,
    profile: await load("routes/profile.js"),
    keyboard: await load("keyboard-proxy.js"),
  };

  t.after(async () => {
    modules.keyboard.releaseKeyboard();
    global.window = previous.window;
    global.document = previous.document;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  return modules;
}

test("?return= keeps on-site paths and drops anything that could leave the site", async (t) => {
  const { profile } = await loadFrontend(t);
  const read = (value) => profile.readReturnPath(`?return=${encodeURIComponent(value)}`, ORIGIN);

  assert.equal(read("/teams"), "/teams");
  assert.equal(read("/teams?id=abc"), "/teams?id=abc");
  assert.equal(read("/notes?game=g1&panel=share"), "/notes?game=g1&panel=share");
  assert.equal(profile.readReturnPath("", ORIGIN), "");
  for (const unsafe of ["//evil.example", "/\\evil.example", "https://evil.example/", "javascript:alert(1)", "teams", "/\t/evil.example", "/\n/evil.example"]) {
    assert.equal(read(unsafe), "", unsafe);
  }
});

test("holdKeyboard focuses a hidden input at once; releaseKeyboard blurs and removes it", async (t) => {
  const { doc, appended, keyboard } = await loadFrontend(t);

  keyboard.holdKeyboard();
  assert.equal(appended.length, 1);
  const proxy = appended[0];
  assert.equal(proxy.tag, "input");
  assert.equal(proxy.className, "keyboard-proxy");
  // It takes focus for a moment, so it must not be aria-hidden.
  assert.equal(proxy.attributes["aria-hidden"], undefined);
  assert.equal(proxy.attributes["aria-label"], "正在打开输入框");
  assert.equal(doc.activeElement, proxy);

  keyboard.releaseKeyboard();
  assert.equal(proxy.blurred, true);
  assert.equal(proxy.removed, true);
  assert.equal(doc.activeElement, null);
});

test("focus already handed to the real field is left alone when the proxy goes", async (t) => {
  const { doc, appended, keyboard } = await loadFrontend(t);

  keyboard.holdKeyboard();
  const proxy = appended[0];
  const field = { tag: "email" };
  doc.activeElement = field;

  keyboard.releaseKeyboard();
  assert.equal(proxy.removed, true);
  assert.equal(proxy.blurred, false);
  assert.equal(doc.activeElement, field);
});
