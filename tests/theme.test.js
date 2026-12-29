const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const FRONTEND_DIR = path.resolve(__dirname, "../frontend");
const STYLES_DIR = path.join(FRONTEND_DIR, "styles");
const THEME_CSS = fs.readFileSync(path.join(STYLES_DIR, "theme.css"), "utf8").replace(/\r\n/g, "\n");
const INDEX_HTML = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");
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
    createElement({ name: "theme-color", content: "#f3f4f8", media: "(prefers-color-scheme: light)" }),
    createElement({ name: "theme-color", content: "#0f1220", media: "(prefers-color-scheme: dark)" }),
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
  t.after(async () => {
    global.document = previousDocument;
    global.window = previousWindow;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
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
const SYSTEM_DARK_BLOCK = readBlock(readBlock(THEME_CSS, "@media screen and (prefers-color-scheme: dark)"), ':root:not([data-theme="light"])');
const FORCED_DARK_BLOCK = readBlock(readBlock(THEME_CSS, "@media screen {"), ':root[data-theme="dark"]');
const DARK_TOKENS = readTokens(FORCED_DARK_BLOCK);

test("boot script: a stored 深色 choice is on <html> and the browser's <meta> tags before the first paint", () => {
  const dom = createDom({ stored: { "botc-theme": "dark" } });
  runBootScript(dom);

  assert.equal(dom.root.getAttribute("data-theme"), "dark");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#0f1220", "#0f1220"]);
  assert.equal(dom.colorScheme.getAttribute("content"), "dark");
});

test("boot script: nothing stored, an unknown value or blocked storage all follow the system", () => {
  for (const options of [{}, { stored: { "botc-theme": "sepia" } }, { storageThrows: true }]) {
    const dom = createDom(options);
    runBootScript(dom);

    assert.equal(dom.root.getAttribute("data-theme"), "system");
    assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#f3f4f8", "#0f1220"], "media-matched tags kept");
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

test("index.html: colour <meta> tags, then the boot script as a blocking classic script, before the stylesheet", () => {
  const html = INDEX_HTML;
  const head = html.slice(0, html.indexOf("</head>"));
  const bootTag = head.match(/<script[^>]*src="\/scripts\/theme-boot\.js"[^>]*>/);

  assert.ok(bootTag, "boot script in <head>");
  assert.ok(!/\b(type|async|defer)\b/.test(bootTag[0]), "no module, async or defer: it must block");
  assert.ok(head.indexOf(bootTag[0]) < head.indexOf('href="/styles.css"'));
  assert.ok(head.indexOf('name="theme-color"') < head.indexOf(bootTag[0]), "the tags exist when it runs");
  assert.ok(head.includes('<meta name="color-scheme" content="light dark" />'));
  assert.ok(head.includes('<meta name="theme-color" content="#f3f4f8" media="(prefers-color-scheme: light)" />'));
  assert.ok(head.includes('<meta name="theme-color" content="#0f1220" media="(prefers-color-scheme: dark)" />'));
  assert.ok(!/<script>(?!<)/.test(html), "no inline script (CSP script-src 'self')");
});

test("theme.css: both dark copies are identical and override every light token", () => {
  assert.equal(SYSTEM_DARK_BLOCK.replace(/^\s+/gm, ""), FORCED_DARK_BLOCK.replace(/^\s+/gm, ""));
  assert.deepEqual(Object.keys(DARK_TOKENS).sort(), Object.keys(LIGHT_TOKENS).sort());
  assert.match(SYSTEM_DARK_BLOCK, /color-scheme: dark;/);
  assert.match(readBlock(THEME_CSS, ":root {"), /color-scheme: light;/);
});

// A token's own value, with var(--other) followed.
function resolveToken(tokens, name) {
  const reference = tokens[name]?.match(/^var\((--[a-z0-9-]+)\)$/);
  return reference ? resolveToken(tokens, reference[1]) : tokens[name];
}

const readChannels = (hex) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));

function luminance(hex) {
  const [red, green, blue] = readChannels(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (light + 0.05) / (dark + 0.05);
}

const ROLE_TYPES = ["--townsfolk", "--outsider", "--minion", "--demon", "--traveller", "--fabled"];
const TINTS = ["--red", "--blue", "--teal", "--green", "--neutral"];
const PAGE_GROUNDS = ["--paper", "--surface", "--surface-2"];
// [text, what it stands on]
const TEXT_PAIRS = [
  [["--ink", "--muted", "--gold", "--warn-ink", ...ROLE_TYPES, ...TINTS], PAGE_GROUNDS],
  [["--ink", "--muted", "--gold"], ["--surface-3"]],
  [["--on-fill"], ["--ink", ...ROLE_TYPES, ...TINTS]],
  [["--on-gold"], ["--gold", "--gold-ink-strong"]],
  [["--ink", "--muted", "--gold", "--gold-ink-strong"], ["--gold-bg", "--gold-bg-soft", "--gold-bg-faint"]],
  [["--ink", "--red"], ["--red-bg"]],
  [["--ink", "--blue"], ["--blue-bg"]],
  [["--warn-ink", "--warn-ink-strong"], ["--warn-bg"]],
  [["--ink"], ["--night-bg"]],
  [["--dead-ink"], ["--dead-stripe-a", "--dead-stripe-b"]],
  [["--cover-ink", "--cover-line", "--cover-gold"], ["--cover-paper"]],
  [["--cover-on-gold"], ["--cover-gold"]],
];

test("theme.css: text keeps a contrast of 4.5:1 on its grounds, in both palettes", () => {
  const weak = [];
  for (const [palette, tokens] of [["light", LIGHT_TOKENS], ["dark", DARK_TOKENS]]) {
    for (const [texts, grounds] of TEXT_PAIRS) {
      for (const text of texts) {
        for (const ground of grounds) {
          const ratio = contrast(resolveToken(tokens, text), resolveToken(tokens, ground));
          if (!(ratio >= 4.5)) weak.push(`${palette}: ${text} on ${ground} is ${ratio.toFixed(2)}`);
        }
      }
    }
  }
  assert.deepEqual(weak, []);
});

test("theme.css: every --x-rgb triplet is the colour --x", () => {
  for (const tokens of [LIGHT_TOKENS, DARK_TOKENS]) {
    for (const name of Object.keys(tokens).filter((token) => token.endsWith("-rgb"))) {
      const color = resolveToken(tokens, name.slice(0, -4));
      if (color?.startsWith("#")) assert.equal(tokens[name], readChannels(color).join(", "), name);
    }
  }
});

test("each character type has one colour, set for every element with data-type", () => {
  const base = fs.readFileSync(path.join(STYLES_DIR, "base.css"), "utf8");
  for (const type of ["townsfolk", "outsider", "minion", "demon", "traveller", "traveler", "fabled"]) {
    const token = type === "traveler" ? "--traveller" : `--${type}`;
    const rule = base.split("\n").find((line) => line.includes(`[data-type="${type}"]`));
    assert.ok(rule?.includes(`--role-color: var(${token});`), type);
  }
});

function clickHandlers(dom, target = createElement({ "data-theme-toggle": "" })) {
  let prevented = false;
  dom.listeners.document.click.forEach((listener) => listener({ target, preventDefault: () => (prevented = true) }));
  return prevented;
}

test("the toggle cycles 跟随系统 → 浅色 → 深色 → 跟随系统, on its own key only", async (t) => {
  const dom = createDom({ stored: { [NOTES_KEY]: '{"games":[]}' } });
  const theme = await loadTheme(t, dom);

  theme.initThemeToggle();
  assert.equal(dom.root.getAttribute("data-theme"), "system");

  assert.equal(clickHandlers(dom), true);
  assert.equal(dom.root.getAttribute("data-theme"), "light");
  assert.equal(dom.storage.get("botc-theme"), "light");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#f3f4f8", "#f3f4f8"]);
  assert.equal(dom.colorScheme.getAttribute("content"), "light");

  clickHandlers(dom);
  assert.equal(dom.root.getAttribute("data-theme"), "dark");
  assert.equal(dom.storage.get("botc-theme"), "dark");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#0f1220", "#0f1220"]);
  assert.equal(dom.colorScheme.getAttribute("content"), "dark");

  clickHandlers(dom);
  assert.equal(dom.root.getAttribute("data-theme"), "system");
  assert.equal(dom.storage.has("botc-theme"), false, "跟随系统 stores nothing");
  assert.deepEqual(dom.metas.map((meta) => meta.getAttribute("content")), ["#f3f4f8", "#0f1220"], "each tag back to its media");
  assert.equal(dom.colorScheme.getAttribute("content"), "light dark");

  assert.equal(dom.storage.get(NOTES_KEY), '{"games":[]}', "the notes are never touched");
  assert.deepEqual([...dom.storage.keys()], [NOTES_KEY]);
});

test("storage full: the cycle follows what is applied, not the stale stored value", async (t) => {
  const dom = createDom({ stored: { "botc-theme": "light" } });
  const theme = await loadTheme(t, dom);
  runBootScript(dom);
  // From now on writes fail, as when the notes have used up the shared quota.
  dom.window.localStorage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  dom.window.localStorage.removeItem = () => {
    throw new Error("QuotaExceededError");
  };
  theme.initThemeToggle();
  assert.equal(dom.root.getAttribute("data-theme"), "light");

  clickHandlers(dom);
  assert.equal(dom.root.getAttribute("data-theme"), "dark");
  assert.equal(dom.storage.get("botc-theme"), "light", "not stored");
  assert.equal(theme.getThemeChoice(), "dark", "the applied choice wins over storage");
  // A notes re-render in between changes nothing: the button has no state of its own.
  assert.equal(theme.renderThemeToggle("x"), theme.renderThemeToggle("x"));
  clickHandlers(dom);
  assert.equal(dom.root.getAttribute("data-theme"), "system", "the cycle moves on, it does not get stuck");
  clickHandlers(dom);
  assert.equal(dom.root.getAttribute("data-theme"), "light");
});

test("clicks elsewhere are left alone, and a change in another tab is picked up", async (t) => {
  const dom = createDom();
  const theme = await loadTheme(t, dom);
  theme.initThemeToggle();
  theme.initThemeToggle(); // idempotent: one listener

  assert.equal(dom.listeners.document.click.length, 1);
  assert.equal(clickHandlers(dom, createElement()), false);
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
  assert.equal(theme.getThemeChoice(), "dark");
});

test("the toggle button: all three labels, its name contains the visible one, same markup in index.html", async (t) => {
  const theme = await loadTheme(t, createDom());
  const html = theme.renderThemeToggle("notes-theme-toggle");

  assert.match(html, /^<button type="button" class="theme-toggle notes-theme-toggle" data-theme-toggle>/);
  assert.ok(!/aria-label|title=/.test(html), "the name comes from the content: 外观：+ the visible label");
  assert.match(html, /<span class="visually-hidden">外观：<\/span>/);
  for (const [choice, label] of [["system", "自动"], ["light", "浅色"], ["dark", "深色"]]) {
    assert.ok(html.includes(`<span class="theme-toggle-text" data-theme-label="${choice}">${label}</span>`));
  }
  assert.ok(INDEX_HTML.includes(theme.renderThemeToggle("")), "the static top-bar button is the same markup");
  assert.deepEqual(theme.THEME_CHOICES.map(theme.getNextThemeChoice), ["light", "dark", "system"]);

  // The stylesheet shows exactly the label of the applied choice, no data-theme counting as 跟随系统.
  const base = fs.readFileSync(path.join(STYLES_DIR, "base.css"), "utf8").replace(/\r\n/g, "\n");
  assert.match(base, /\.theme-toggle-text \{\n {2}display: none;/);
  assert.ok(base.includes(':root:not([data-theme="light"]):not([data-theme="dark"]) .theme-toggle-text[data-theme-label="system"]'));
  assert.ok(base.includes(':root[data-theme="light"] .theme-toggle-text[data-theme-label="light"]'));
  assert.ok(base.includes(':root[data-theme="dark"] .theme-toggle-text[data-theme-label="dark"]'));
  assert.ok(!/content:\s*"\\2[56]/.test(base), "no font-dependent glyph icons");
});

// Every declaration of a stylesheet with the selector it sits in (comments removed, @media unwrapped).
function readDeclarations(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  const declarations = [];
  const selectors = [];
  let buffer = "";
  let line = 1;
  let startLine = 1;
  let quote = "";
  for (const character of source) {
    if (quote) {
      buffer += character;
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") {
      quote = character;
      buffer += character;
    } else if (character === "{") {
      selectors.push(buffer.trim().replace(/\s+/g, " "));
      buffer = "";
    } else if (character === "}" || character === ";") {
      if (buffer.trim()) {
        declarations.push({ selector: selectors.at(-1) || "", text: buffer.trim().replace(/\s+/g, " "), line: startLine });
      }
      if (character === "}") selectors.pop();
      buffer = "";
    } else {
      if (!buffer.trim() && character.trim()) startLine = line;
      buffer += character;
    }
    if (character === "\n") line += 1;
  }
  return declarations;
}

const NAMED_COLORS = (
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown " +
  "burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan " +
  "darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred " +
  "darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink " +
  "deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold " +
  "goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush " +
  "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey " +
  "lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime " +
  "limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen " +
  "mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin " +
  "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise " +
  "palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue " +
  "saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow " +
  "springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen " +
  "canvas canvastext linktext visitedtext activetext buttonface buttontext buttonborder field fieldtext " +
  "highlight highlighttext selecteditem selecteditemtext mark marktext graytext accentcolor accentcolortext"
).split(" ");
const NAMED_COLOR_PATTERN = new RegExp(`(^|[\\s,(])(${NAMED_COLORS.join("|")})(?=$|[\\s,)!])`, "i");

// The colour literals a declaration carries, quoted strings aside; url() contents are searched too
// (an SVG fill), as %23-escaped or plain hex.
function findColorLiterals(declaration) {
  const colon = declaration.indexOf(":");
  if (colon === -1 || declaration.startsWith("@") || declaration.startsWith("--")) return [];
  const value = declaration.slice(colon + 1);
  const found = [];
  for (const match of value.matchAll(/url\(([^)]*)\)/gi)) {
    if (/%23[0-9a-f]{3,8}\b|#[0-9a-f]{3,8}\b/i.test(match[1])) found.push("url() colour");
  }
  const bare = value.replace(/url\([^)]*\)/gi, "").replace(/"[^"]*"|'[^']*'/g, "");
  if (/#[0-9a-f]{3,8}\b/i.test(bare)) found.push("hex");
  // rgba(var(--x-rgb), alpha) is the token form; only channels written out are literals.
  if (/\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*(?!var\()/i.test(bare)) found.push("colour function");
  const named = bare.match(NAMED_COLOR_PATTERN);
  if (named) found.push(named[2]);
  return found;
}

// The places allowed to keep a literal, by file + selector + declaration: they look the same in both palettes.
const SANCTIONED_LITERALS = [
  // The once-per-game phase picker's chevron: a mid grey that reads on both.
  ["notes/player-roleinfo.css", "select.notes-roleinfo-phase-picker", /^background-image: url\("data:image\/svg\+xml,.*fill='%23767676'/],
];

function isSanctioned(file, selector, text) {
  return SANCTIONED_LITERALS.some(
    ([sanctionedFile, sanctionedSelector, declaration]) =>
      sanctionedFile === file &&
      sanctionedSelector === selector &&
      (typeof declaration === "string" ? declaration === text : declaration.test(text)),
  );
}

function listStylesheets() {
  const files = [];
  (function walk(directory) {
    fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".css")) files.push(full);
    });
  })(STYLES_DIR);
  return files;
}

test("the literal check finds hex, colour functions, named colours and SVG fills, but not property names", () => {
  assert.deepEqual(findColorLiterals("color: #fff"), ["hex"]);
  assert.deepEqual(findColorLiterals("border: 1px solid hsl(0 0% 50%)"), ["colour function"]);
  assert.deepEqual(findColorLiterals("box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.2)"), ["colour function"]);
  assert.deepEqual(findColorLiterals("background: White"), ["White"]);
  assert.deepEqual(findColorLiterals("outline: 2px solid red"), ["red"]);
  assert.deepEqual(findColorLiterals("color: CanvasText"), ["CanvasText"]);
  assert.deepEqual(findColorLiterals(`background-image: url("data:image/svg+xml,%3Cpath fill='%23767676'/%3E")`), ["url() colour"]);
  for (const clean of [
    "white-space: nowrap",
    "color: var(--on-fill)",
    "background: rgba(var(--red-rgb), 0.08)",
    "background: color-mix(in srgb, var(--role-color, var(--blue)) 12%, var(--surface))",
    "border: 1px solid currentColor",
    "background: transparent",
    'content: "red"',
    "--role-color: var(--red)",
  ]) {
    assert.deepEqual(findColorLiterals(clean), [], clean);
  }
  assert.ok(!isSanctioned("notes/layout.css", ".notes-setup-segment.is-selected", "color: #fff"), "white on a red fill is not sanctioned");
});

test("stylesheets use the theme tokens: every var() is defined, and colour literals only where sanctioned", () => {
  // Set per element rather than in :root (role colour, seat geometry), or no colour at all (base.css).
  const localVariables = new Set([
    "--role-color", "--seat-angle", "--seat-x", "--seat-y", "--seat-radius", "--inner-gap", "--player-seat-size",
    "--dial-size", "--dial-seat", "--dial-seat-max", "--dial-seat-share", "--seat-ink", "--seat-fill",
    "--me-pad", "--pad", "--seat", "--dock", "--x", "--y", "--mark", "--letter", "--side-color", "--guide-foot",
    "--font-heading", "--page-gutter", "--sticky-top", "--below-tabs", "--site-tabs-height", "--game-bar-height",
  ]);
  const problems = [];
  const used = new Set();

  listStylesheets().forEach((file) => {
    const relative = path.relative(STYLES_DIR, file).replace(/\\/g, "/");
    readDeclarations(fs.readFileSync(file, "utf8")).forEach(({ selector, text, line }) => {
      for (const match of text.matchAll(/var\((--[a-z0-9-]+)/g)) {
        if (!(match[1] in LIGHT_TOKENS) && !localVariables.has(match[1])) {
          problems.push(`${relative}:${line}: undefined ${match[1]}`);
        }
      }
      if (relative === "theme.css") return;
      if (!findColorLiterals(text).length) return;
      if (isSanctioned(relative, selector, text)) {
        used.add(`${relative} ${selector} ${text}`);
      } else {
        problems.push(`${relative}:${line}: ${selector} { ${text} }`);
      }
    });
  });

  assert.deepEqual(problems, []);
  assert.equal(used.size, SANCTIONED_LITERALS.length, "every sanctioned literal still exists (drop stale entries)");
});
