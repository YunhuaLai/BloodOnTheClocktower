const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");

const FRONTEND_DIR = path.resolve(__dirname, "../frontend");
const STYLES_DIR = path.join(FRONTEND_DIR, "styles");
const THEME_CSS = fs.readFileSync(path.join(STYLES_DIR, "theme.css"), "utf8").replace(/\r\n/g, "\n");
const BOOT_SCRIPT = fs.readFileSync(path.join(FRONTEND_DIR, "scripts", "theme-boot.js"), "utf8");
const NOTES_KEY = "botc-game-notes-v1";

// A minimal element: attributes, dataset, and the few queries theme.js makes.
function createElement(attributes = {}, children = []) {
  const element = {
    attributes: { ...attributes },
    dataset: {},
    textContent: "",
    children,
    getAttribute(name) {
      return name in this.attributes ? this.attributes[name] : null;
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    querySelector(selector) {
      return selector === ".theme-toggle-text" ? this.children[0] || null : null;
    },
    closest(selector) {
      return selector === "[data-theme-toggle]" && "data-theme-toggle" in this.attributes ? this : null;
    },
  };
  return element;
}

function createDom({ stored = {}, storageThrows = false } = {}) {
  const storage = new Map(Object.entries(stored));
  const listeners = { document: {}, window: {} };
  const root = createElement();
  const metas = [
    createElement({ name: "theme-color", content: "#f4f5f1", media: "(prefers-color-scheme: light)" }),
    createElement({ name: "theme-color", content: "#121315", media: "(prefers-color-scheme: dark)" }),
  ];
  const colorScheme = createElement({ name: "color-scheme", content: "light dark" });
  const toggles = [];
  const localStorage = {
    getItem(key) {
      if (storageThrows) throw new Error("blocked");
      return storage.has(key) ? storage.get(key) : null;
    },
    setItem(key, value) {
      if (storageThrows) throw new Error("blocked");
      storage.set(key, String(value));
    },
    removeItem(key) {
      if (storageThrows) throw new Error("blocked");
      storage.delete(key);
    },
  };
  const document = {
    documentElement: root,
    querySelectorAll(selector) {
      if (selector === 'meta[name="theme-color"]') return metas;
      if (selector === "[data-theme-toggle]") return toggles;
      return [];
    },
    querySelector(selector) {
      return selector === 'meta[name="color-scheme"]' ? colorScheme : null;
    },
    addEventListener(type, listener) {
      (listeners.document[type] ||= []).push(listener);
    },
  };
  const window = {
    localStorage,
    addEventListener(type, listener) {
      (listeners.window[type] ||= []).push(listener);
    },
  };
  return { storage, root, metas, colorScheme, toggles, document, window, listeners };
}

function runBootScript(dom) {
  vm.runInNewContext(BOOT_SCRIPT, { window: dom.window, document: dom.document });
}

async function loadTheme(t, dom) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-theme-"));
  const previousDocument = global.document;
  const previousWindow = global.window;
  global.window = dom.window;
  global.document = dom.document;
  fs.cpSync(path.join(FRONTEND_DIR, "scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  // A fresh copy per test: theme.js keeps "already initialized" in module state.
  const theme = await import(pathToFileURL(path.join(directory, "theme.js")).href);
  t.after(() => {
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  return theme;
}

function readBlock(css, startMarker) {
  const start = css.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, index);
    }
  }
  throw new Error(`unclosed ${startMarker}`);
}

function readTokens(block) {
  return Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
}

const LIGHT_TOKENS = readTokens(readBlock(THEME_CSS, ":root {"));
const SYSTEM_DARK_BLOCK = readBlock(readBlock(THEME_CSS, "@media (prefers-color-scheme: dark)"), ':root:not([data-theme="light"])');
const FORCED_DARK_BLOCK = readBlock(THEME_CSS, ':root[data-theme="dark"]');
const DARK_TOKENS = readTokens(FORCED_DARK_BLOCK);

test("boot script: a stored 深色 choice is on <html> and the browser's <meta> tags before the first paint", () => {
  const dom = createDom({ stored: { "botc-theme": "dark" } });
  runBootScript(dom);

  assert.equal(dom.root.getAttribute("data-theme"), "dark");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#121315", "#121315"]);
  assert.equal(dom.colorScheme.getAttribute("content"), "dark");
});

test("boot script: nothing stored, an unknown value or blocked storage all follow the system", () => {
  for (const options of [{}, { stored: { "botc-theme": "sepia" } }, { storageThrows: true }]) {
    const dom = createDom(options);
    runBootScript(dom);

    assert.equal(dom.root.getAttribute("data-theme"), "system");
    assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#f4f5f1", "#121315"], "media-matched tags kept");
    assert.equal(dom.colorScheme.getAttribute("content"), "light dark");
  }
});

test("boot script and theme.js agree on the storage key and colours, and the colours are each palette's --paper", async (t) => {
  const theme = await loadTheme(t, createDom());
  assert.ok(BOOT_SCRIPT.includes(`var STORAGE_KEY = "${theme.THEME_STORAGE_KEY}";`));
  assert.ok(BOOT_SCRIPT.includes(`light: "${theme.THEME_COLORS.light}"`));
  assert.ok(BOOT_SCRIPT.includes(`dark: "${theme.THEME_COLORS.dark}"`));
  assert.equal(theme.THEME_COLORS.light, LIGHT_TOKENS["--paper"]);
  assert.equal(theme.THEME_COLORS.dark, DARK_TOKENS["--paper"]);
  assert.notEqual(theme.THEME_STORAGE_KEY, NOTES_KEY);
  assert.ok(!/^\s*(import|export)\b/m.test(BOOT_SCRIPT), "the boot script is a classic script, not a module");
});

test("the toggle cycles 跟随系统 → 浅色 → 深色 → 跟随系统, on its own key only", async (t) => {
  const dom = createDom({ stored: { [NOTES_KEY]: '{"games":[]}' } });
  const theme = await loadTheme(t, dom);
  const text = createElement();
  const button = createElement({ "data-theme-toggle": "" }, [text]);
  dom.toggles.push(button);

  theme.initThemeToggle();
  assert.equal(dom.root.getAttribute("data-theme"), "system");
  assert.equal(button.dataset.themeChoice, "system");
  assert.equal(text.textContent, "自动");

  const click = () => {
    let prevented = false;
    dom.listeners.document.click.forEach((listener) =>
      listener({ target: button, preventDefault: () => (prevented = true) }),
    );
    return prevented;
  };

  assert.equal(click(), true);
  assert.equal(dom.root.getAttribute("data-theme"), "light");
  assert.equal(dom.storage.get("botc-theme"), "light");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#f4f5f1", "#f4f5f1"]);
  assert.equal(dom.colorScheme.getAttribute("content"), "light");
  assert.equal(text.textContent, "浅色");
  assert.equal(button.getAttribute("aria-label"), "外观：浅色，点按切换");

  click();
  assert.equal(dom.root.getAttribute("data-theme"), "dark");
  assert.equal(dom.storage.get("botc-theme"), "dark");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#121315", "#121315"]);
  assert.equal(dom.colorScheme.getAttribute("content"), "dark");
  assert.equal(text.textContent, "深色");

  click();
  assert.equal(dom.root.getAttribute("data-theme"), "system");
  assert.equal(dom.storage.has("botc-theme"), false, "跟随系统 stores nothing");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#f4f5f1", "#121315"], "each tag back to its media");
  assert.equal(dom.colorScheme.getAttribute("content"), "light dark");

  assert.equal(dom.storage.get(NOTES_KEY), '{"games":[]}', "the notes are never touched");
  assert.deepEqual([...dom.storage.keys()], [NOTES_KEY]);
});

test("clicks elsewhere are left alone, and a change in another tab is picked up", async (t) => {
  const dom = createDom();
  const theme = await loadTheme(t, dom);
  theme.initThemeToggle();
  theme.initThemeToggle(); // idempotent: one listener

  assert.equal(dom.listeners.document.click.length, 1);
  let prevented = false;
  dom.listeners.document.click[0]({ target: createElement(), preventDefault: () => (prevented = true) });
  assert.equal(prevented, false);
  assert.equal(dom.root.getAttribute("data-theme"), "system");

  dom.storage.set("botc-theme", "dark");
  dom.listeners.window.storage.forEach((listener) => listener({ key: "botc-theme" }));
  assert.equal(dom.root.getAttribute("data-theme"), "dark");
});

test("blocked storage: the choice still applies to this page", async (t) => {
  const dom = createDom({ storageThrows: true });
  const theme = await loadTheme(t, dom);

  assert.equal(theme.getThemeChoice(), "system");
  assert.equal(theme.setThemeChoice("dark"), "dark");
  assert.equal(dom.root.getAttribute("data-theme"), "dark");
});

test("renderThemeToggle marks the button for the shared click handler and shows the stored choice", async (t) => {
  const theme = await loadTheme(t, createDom({ stored: { "botc-theme": "dark" } }));
  const html = theme.renderThemeToggle("notes-theme-toggle");

  assert.match(html, /class="theme-toggle notes-theme-toggle"/);
  assert.match(html, /data-theme-toggle/);
  assert.match(html, /data-theme-choice="dark"/);
  assert.match(html, /aria-label="外观：深色，点按切换"/);
  assert.match(html, /<span class="theme-toggle-text">深色<\/span>/);
  assert.deepEqual(theme.THEME_CHOICES.map(theme.getNextThemeChoice), ["light", "dark", "system"]);
});

test("index.html: colour <meta> tags, then the boot script as a blocking classic script, before the stylesheet", () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");
  const head = html.slice(0, html.indexOf("</head>"));
  const bootTag = head.match(/<script[^>]*src="\/scripts\/theme-boot\.js"[^>]*>/);

  assert.ok(bootTag, "boot script in <head>");
  assert.ok(!/\b(type|async|defer)\b/.test(bootTag[0]), "no module, async or defer: it must block");
  assert.ok(head.indexOf(bootTag[0]) < head.indexOf('href="/styles.css"'));
  assert.ok(head.indexOf('name="theme-color"') < head.indexOf(bootTag[0]), "the tags exist when it runs");
  assert.ok(head.includes('<meta name="color-scheme" content="light dark" />'));
  assert.ok(head.includes('<meta name="theme-color" content="#f4f5f1" media="(prefers-color-scheme: light)" />'));
  assert.ok(head.includes('<meta name="theme-color" content="#121315" media="(prefers-color-scheme: dark)" />'));
  assert.ok(!/<script>(?!<)/.test(html), "no inline script (CSP script-src 'self')");
});

test("theme.css: both dark copies are identical and override every light token", () => {
  assert.equal(SYSTEM_DARK_BLOCK.replace(/^\s+/gm, ""), FORCED_DARK_BLOCK.replace(/^\s+/gm, ""));
  assert.deepEqual(Object.keys(DARK_TOKENS).sort(), Object.keys(LIGHT_TOKENS).sort());
  assert.match(SYSTEM_DARK_BLOCK, /color-scheme: dark;/);
  assert.match(readBlock(THEME_CSS, ":root {"), /color-scheme: light;/);
});

test("stylesheets use the theme tokens: every var() is defined, and colour literals stay in theme.css", () => {
  const files = [];
  (function walk(directory) {
    fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".css")) files.push(full);
    });
  })(STYLES_DIR);
  // Set per element rather than in :root (role colour, seat geometry, sticky offset).
  const localVariables = new Set(["--role-color", "--seat-angle", "--seat-radius", "--player-seat-size", "--catalog-sticky-top"]);
  // Always dark in both palettes: the home page's featured card, the storyteller's privacy cover, the
  // indigo dead-vote chip; and the select chevron (a mid grey that reads on both).
  const allowed = [
    /^color: #fff;$/,
    /^color: #151515;$/,
    /^background: #fff;$/,
    /^#151515;$/,
    /^linear-gradient\(135deg, rgba\(21, 21, 21, 0\.94\), rgba\(67, 21, 27, 0\.94\)\),$/,
    /^color: rgba\(255, 255, 255, 0\.(78|72)\);$/,
    /^background-image: url\("data:image\/svg\+xml,/,
  ];
  const problems = [];

  files.forEach((file) => {
    const relative = path.relative(STYLES_DIR, file).replace(/\\/g, "/");
    // Comments blanked out (newlines kept, so line numbers still match).
    const css = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
    for (const match of css.matchAll(/var\((--[a-z0-9-]+)/g)) {
      if (!(match[1] in LIGHT_TOKENS) && !localVariables.has(match[1])) {
        problems.push(`${relative}: undefined ${match[1]}`);
      }
    }
    if (relative === "theme.css") return;
    css.split(/\r?\n/).forEach((line, index) => {
      const trimmed = line.trim();
      if (/#[0-9a-f]{3,8}\b|rgba?\(\s*\d/i.test(trimmed) && !allowed.some((pattern) => pattern.test(trimmed))) {
        problems.push(`${relative}:${index + 1}: ${trimmed}`);
      }
    });
  });

  assert.deepEqual(problems, []);
});
