// Preloading: the static import graph of the frontend (backend/module-graph.js) and the modulepreload /
// preload tags the page shell gets from it (backend/offline-manifest.js), for the page routes the server
// sends and for the Service Worker's cached copy of the shell.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const {
  buildDependencyGraph,
  collectReachable,
  parseCssImports,
  parseJsImports,
  resolveRelative,
  tokenizeJs,
} = require("../backend/module-graph.js");
const { createOfflineManifestSource, renderShellHtml, shellPreloads } = require("../backend/offline-manifest.js");
const { server } = require("../backend/server.js");

const FRONTEND_DIR = path.resolve(__dirname, "..", "frontend");
const SHELL_HTML = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");

function listFiles(directory, prefix = "") {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolutePath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(absolutePath, relativePath) : [relativePath];
  });
}

function makeTempFrontend(t, files) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-preload-"));
  t.after(() => removeTempDirectory(directory));
  const write = (relativePath, content) => {
    const filePath = path.join(directory, ...relativePath.split("/"));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
    // A later mtime, so the manifest notices the edit even within the same clock tick.
    const later = new Date(Date.now() + 1000 * Object.keys(files).length + Math.random() * 1000);
    fs.utimesSync(filePath, later, later);
  };
  Object.entries(files).forEach(([relativePath, content]) => write(relativePath, content));
  return { directory, write };
}

// The tags renderShellHtml injected: [rel, href].
function preloadTags(html) {
  return [...html.matchAll(/<link rel="(modulepreload|preload)"(?: as="style")? href="([^"]+)" \/>/g)].map(
    (match) => [match[1], match[2]],
  );
}

test("static imports are found in every form, and nothing that only looks like one", () => {
  const source = [
    '#!/usr/bin/env node',
    'import a from "./a.js";',
    "import { b,",
    "  // a comment inside the braces",
    "  c as d } from './b.js'",
    'import * as ns from "./ns.js";',
    'import def, { e } from "./mixed.js";',
    'import "./side-effect.js";',
    'import { "string name" as f } from "./string-name.js";',
    'import from from "./from.js";',
    'export * from "./reexport-all.js";',
    'export * as grouped from "./reexport-ns.js";',
    'export { g, h as i } from "./reexport-some.js";',
    "export { a, d };",
    "export const answer = 42;",
    '// import fake from "./line-comment.js";',
    '/* import fake from "./block-comment.js"; */',
    'const text = "import fake from \'./string.js\'";',
    "const template = `import fake from \"./template.js\" ${'${'} nested ${`import x from \"./inner.js\"`}`;",
    'const pattern = /import ["\']\\/regex.js/g;',
    'const divided = answer / 2; import "./after-division.js"; const again = (divided) / 3;',
    'const third = (again) / 3; import "./after-paren-division.js"; const fourth = items[0] / 4;',
    'const quoted = "a" / 2; import "./after-string-division.js"; const back = quoted / 1;',
    'const lazy = import("./dynamic.js");',
    'const here = import.meta.url;',
    'const worker = new URL("./worker.js", import.meta.url);',
    'const object = { import: 1 }; object.import; obj.export;',
    "function f() { return /\"/.test(text); }",
    "",
  ].join("\n");

  assert.deepEqual(parseJsImports(source), [
    "./a.js",
    "./b.js",
    "./ns.js",
    "./mixed.js",
    "./side-effect.js",
    "./string-name.js",
    "./from.js",
    "./reexport-all.js",
    "./reexport-ns.js",
    "./reexport-some.js",
    "./after-division.js",
    "./after-paren-division.js",
    "./after-string-division.js",
  ]);
});

test("the tokenizer keeps template literals, regexes and brackets apart", () => {
  const tokens = tokenizeJs("const x = `a${ {b: `c${d}`} }e`; const r = /[/]{2}/u; f(x)");
  assert.ok(tokens.every((token) => token.depth >= 0));
  assert.equal(tokens[tokens.length - 1].depth, 0, "every bracket is closed again");
  assert.ok(tokens.some((token) => token.type === "regex" && token.value === "/[/]{2}/u"));
});

test("the parser agrees with V8 on every module of the frontend", (t) => {
  // vm.SourceTextModule (behind a flag) lists a module's static import specifiers as V8 parses them:
  // dependencySpecifiers on Node 18-22 (deduplicated, in source order), moduleRequests on newer Node.
  // A file this Node's V8 cannot parse is reported per file and left out of the comparison; with no
  // SourceTextModule at all, the child exits non-zero and the test is skipped.
  const script = `
    const vm = require("node:vm");
    const fs = require("node:fs");
    if (typeof vm.SourceTextModule !== "function") process.exit(3);
    const files = JSON.parse(fs.readFileSync(0, "utf8"));
    const result = {};
    for (const file of files) {
      try {
        const module = new vm.SourceTextModule(fs.readFileSync(file, "utf8"));
        result[file] = Array.isArray(module.moduleRequests)
          ? [...new Set(module.moduleRequests.map((request) => request.specifier))]
          : [...module.dependencySpecifiers];
      } catch (error) {
        result[file] = { error: String(error && error.message) };
      }
    }
    process.stdout.write(JSON.stringify(result));
  `;
  const files = listFiles(FRONTEND_DIR)
    .filter((file) => file.endsWith(".js") && file !== "sw.js")
    .map((file) => path.join(FRONTEND_DIR, ...file.split("/")));
  const child = spawnSync(
    process.execPath,
    ["--experimental-vm-modules", "--no-warnings", "-e", script],
    // Not as an argument: the list is longer than a Windows command line may be.
    { input: JSON.stringify(files), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (child.status !== 0 || !child.stdout) {
    t.skip(`vm.SourceTextModule is not available here: ${String(child.stderr || child.error || "").split("\n")[0]}`);
    return;
  }
  const expected = JSON.parse(child.stdout);
  assert.ok(files.length > 50);
  let compared = 0;
  for (const file of files) {
    const name = path.relative(FRONTEND_DIR, file);
    if (!Array.isArray(expected[file])) {
      t.diagnostic(`${name}: not compared, this Node cannot parse it (${expected[file] && expected[file].error})`);
      continue;
    }
    const ours = [...new Set(parseJsImports(fs.readFileSync(file, "utf8")))];
    assert.deepEqual(ours, expected[file], name);
    compared += 1;
  }
  t.diagnostic(`compared ${compared} of ${files.length} modules with V8`);
  if (!compared) {
    t.skip("this Node could not parse any frontend module");
  }
});

test("every import in the frontend is relative, static or dynamic, so it stays inside its version", () => {
  for (const file of listFiles(FRONTEND_DIR).filter((name) => name.endsWith(".js") && name !== "sw.js")) {
    const source = fs.readFileSync(path.join(FRONTEND_DIR, ...file.split("/")), "utf8");
    parseJsImports(source).forEach((specifier) => {
      assert.ok(resolveRelative(file, specifier), `${file}: import "${specifier}" must be a relative path`);
    });
    const tokens = tokenizeJs(source);
    tokens.forEach((token, index) => {
      const next = tokens[index + 1];
      if (token.type === "name" && token.value === "import" && next?.type === "punct" && next.value === "(") {
        const argument = tokens[index + 2];
        assert.equal(argument?.type, "string", `${file}: import() takes a string literal`);
        assert.ok(resolveRelative(file, argument.value), `${file}: import("${argument.value}") must be relative`);
      }
    });
  }
});

test("@import is read as browsers do: leading rules only, every url form, comments skipped", () => {
  const css = [
    '﻿@charset "utf-8";',
    "/* @import url('./comment.css'); */",
    '@import url("./double.css");',
    "@import url('./single.css') screen and (max-width: 600px);",
    "@import url(./bare.css);",
    '@import "./string.css" layer(base);',
    "@layer base, theme;",
    "@IMPORT url('./upper.css');",
    "body { content: '@import url(./in-rule.css);' }",
    "@import url('./too-late.css');",
  ].join("\n");
  assert.deepEqual(parseCssImports(css), [
    "./double.css",
    "./single.css",
    "./bare.css",
    "./string.css",
    "./upper.css",
  ]);
  assert.deepEqual(parseCssImports("@layer base { a { color: red } }\n@import './after-block.css';"), []);
});

test("only relative paths inside frontend/ resolve", () => {
  assert.equal(resolveRelative("scripts/notes/a.js", "../b.js"), "scripts/b.js");
  assert.equal(resolveRelative("scripts/a.js", "./routes/notes.js"), "scripts/routes/notes.js");
  assert.equal(resolveRelative("styles.css", "./styles/base.css"), "styles/base.css");
  for (const specifier of ["/scripts/a.js", "js-yaml", "https://cdn.example/x.js", "./a.js?v=1", "./a.js#x", "../../x.js"]) {
    assert.equal(resolveRelative("scripts/a.js", specifier), null, specifier);
  }
});

test("reachability follows every edge once, cycles included", () => {
  const graph = new Map([
    ["main.js", ["a.js", "b.js"]],
    ["a.js", ["b.js", "c.js"]],
    ["b.js", ["a.js"]], // a <-> b
    ["c.js", ["c.js"]], // c imports itself
    ["unreached.js", ["main.js"]],
  ]);
  assert.deepEqual(collectReachable(graph, ["main.js"]), ["main.js", "a.js", "b.js", "c.js"]);
  assert.deepEqual(collectReachable(graph, []), []);
});

test("the shell preloads exactly the entry's static graph, never the Worker's or the lazy routes'", (t) => {
  const { directory, write } = makeTempFrontend(t, {
    "index.html": [
      "<!doctype html>",
      "<html>",
      "  <head>",
      '    <link rel="stylesheet" href="/styles.css" />',
      "  </head>",
      "  <body>",
      '    <script type="module" src="/scripts/main.js"></script>',
      "  </body>",
      "</html>",
    ].join("\n"),
    "styles.css": '@import url("./styles/a.css");\n@import url("./styles/b.css");',
    "styles/a.css": '@import url("./nested/x.css");\nbody{}',
    "styles/b.css": "p{}",
    "styles/nested/x.css": "a{}",
    "styles/unused.css": "q{}",
    "scripts/main.js": 'import { a } from "./a.js";\nimport "./router.js";',
    "scripts/a.js": 'import { b } from "./b.js";\nexport const a = 1;',
    "scripts/b.js": 'import { a } from "./a.js"; // cycle\nexport const b = 2;\nconst w = new URL("./worker.js", import.meta.url);',
    "scripts/worker.js": 'import "./deduction/core.js";',
    "scripts/deduction/core.js": "export const core = 1;",
    "scripts/router.js": [
      'const load = () => import("./routes/notes.js");',
      "export { load };",
    ].join("\n"),
    "scripts/routes/notes.js": 'import {\n  page, // the page\n} from "../notes/page.js";\nexport { page };',
    "scripts/notes/page.js": 'import { a } from "../a.js";\nexport const page = a;',
  });
  const manifest = createOfflineManifestSource(directory).getManifest();
  const html = fs.readFileSync(path.join(directory, "index.html"), "utf8");

  const home = shellPreloads(html, manifest, "/");
  assert.deepEqual(home.modules, ["scripts/a.js", "scripts/router.js", "scripts/b.js"]);
  assert.deepEqual(home.styles, ["styles/a.css", "styles/b.css", "styles/nested/x.css"]);

  const notes = shellPreloads(html, manifest, "/notes");
  assert.deepEqual(notes.modules, [
    "scripts/routes/notes.js",
    "scripts/a.js",
    "scripts/router.js",
    "scripts/notes/page.js",
    "scripts/b.js",
  ]);
  assert.deepEqual(shellPreloads(html, manifest, "/notes/").modules, notes.modules);
  for (const pathname of ["", "/roles", "/notes/x", "/routes", "/../notes"]) {
    assert.deepEqual(shellPreloads(html, manifest, pathname).modules, home.modules, pathname);
  }

  const shell = renderShellHtml(html, manifest, "/notes");
  const tags = preloadTags(shell);
  assert.deepEqual(
    tags,
    [
      ...notes.styles.map((file) => ["preload", `/v/${manifest.version}/${file}`]),
      ...notes.modules.map((file) => ["modulepreload", `/v/${manifest.version}/${file}`]),
    ],
  );
  assert.ok(shell.indexOf("</head>") > shell.lastIndexOf("<link rel="), "all tags go inside <head>");
  assert.match(shell, /\n {4}<link rel="preload" as="style" href="\/v\/[0-9a-f]{16}\/styles\/a\.css" \/>\n/);
  assert.ok(!/(?:src|href)="\/(?!v\/)[^"]*\.(?:js|css)"/.test(shell), "no unversioned file URL is left");
  assert.ok(!shell.includes("worker.js") && !shell.includes("deduction/core.js") && !shell.includes("unused.css"));

  // A new module is picked up on the next request, under the new version.
  write("scripts/c.js", "export const c = 3;");
  write("scripts/a.js", 'import { b } from "./b.js";\nimport { c } from "./c.js";\nexport const a = 1;');
  const next = createOfflineManifestSource(directory).getManifest();
  assert.notEqual(next.version, manifest.version);
  const nextTags = preloadTags(renderShellHtml(html, next, "/"));
  assert.ok(nextTags.some(([, href]) => href === `/v/${next.version}/scripts/c.js`));
  assert.ok(nextTags.every(([, href]) => href.startsWith(`/v/${next.version}/`)));
});

test("the shell keeps its line endings and lists nothing it already names", () => {
  const manifest = {
    version: "0123456789abcdef",
    files: ["index.html", "styles.css", "styles/a.css", "scripts/main.js", "scripts/a.js"],
    dependencies: new Map([
      ["styles.css", ["styles/a.css"]],
      ["styles/a.css", []],
      ["scripts/main.js", ["scripts/a.js"]],
      ["scripts/a.js", ["scripts/main.js"]],
    ]),
  };
  const html = '<html>\r\n  <head>\r\n    <link rel="stylesheet" href="/styles.css" />\r\n  </head>\r\n  <body><script type="module" src="/scripts/main.js"></script></body>\r\n</html>\r\n';
  const shell = renderShellHtml(html, manifest);
  assert.ok(!/[^\r]\n/.test(shell), "CRLF throughout");
  assert.deepEqual(preloadTags(shell), [
    ["preload", "/v/0123456789abcdef/styles/a.css"],
    ["modulepreload", "/v/0123456789abcdef/scripts/a.js"],
  ]);

  // No graph (an older manifest shape): the rewrite still happens, nothing is injected.
  const plain = renderShellHtml(html, { version: manifest.version, files: manifest.files });
  assert.deepEqual(preloadTags(plain), []);
  assert.ok(plain.includes('src="/v/0123456789abcdef/scripts/main.js"'));
});

test("the real frontend: one round for the home page, the notes page on /notes, stylesheets in cascade order", () => {
  const manifest = createOfflineManifestSource(FRONTEND_DIR).getManifest();
  const home = shellPreloads(SHELL_HTML, manifest, "/");
  const notes = shellPreloads(SHELL_HTML, manifest, "/notes");
  const board = shellPreloads(SHELL_HTML, manifest, "/board");
  assert.ok(board.modules.includes("scripts/routes/board.js"));
  assert.ok(!notes.modules.includes("scripts/routes/board.js"));
  assert.ok(!board.modules.includes("scripts/notes/notes-board.js"));

  for (const file of ["scripts/router.js", "scripts/state.js", "scripts/catalog-home.js", "scripts/sw-register.js"]) {
    assert.ok(home.modules.includes(file), `${file} is preloaded on every page`);
  }
  for (const file of ["scripts/routes/notes.js", "scripts/notes-actions.js", "scripts/notes/notes-shell.js"]) {
    assert.ok(!home.modules.includes(file), `${file} is not loaded by the home page`);
    assert.ok(notes.modules.includes(file), `${file} is preloaded on /notes`);
  }
  // The home page draws only the card of the daily puzzle; the bank, the solver and the achievements come with /puzzle.
  const puzzle = shellPreloads(SHELL_HTML, manifest, "/puzzle");
  assert.ok(home.modules.includes("scripts/puzzle/puzzle-card.js"));
  for (const file of ["routes/puzzle.js", "puzzle/puzzle-bank.js", "puzzle/puzzle-solver.js", "achievements/catalog.js"]) {
    assert.ok(!home.modules.includes(`scripts/${file}`), `${file} is not loaded by the home page`);
    assert.ok(puzzle.modules.includes(`scripts/${file}`), `${file} is preloaded on /puzzle`);
  }
  assert.ok(manifest.files.includes("scripts/studio.js"));
  assert.ok(!home.modules.includes("scripts/studio.js"), "自制剧本 is loaded when it is opened");
  for (const preloads of [home, notes]) {
    assert.ok(!preloads.modules.includes("scripts/main.js"), "the entry is already named by the shell");
    assert.ok(!preloads.modules.includes("scripts/notes/notes-analysis-worker.js"), "the Worker loads on its own");
    assert.ok(!preloads.modules.includes("scripts/deduction/scorer.js"), "the Worker's modules are not preloaded");
    assert.equal(new Set(preloads.modules).size, preloads.modules.length);
  }
  assert.ok(home.modules.length * 2 < notes.modules.length, "the home page needs less than half the modules");

  // Depth-first, in source order: the order the @import rules apply in.
  const cascade = [];
  const visit = (file) => {
    cascade.push(file);
    parseCssImports(fs.readFileSync(path.join(FRONTEND_DIR, ...file.split("/")), "utf8")).forEach((url) =>
      visit(resolveRelative(file, url)),
    );
  };
  visit("styles.css");
  assert.equal(cascade.length, 34);
  assert.ok(cascade.includes("styles/fonts.css"));
  assert.ok(cascade.includes("styles/search.css"));
  assert.ok(cascade.includes("styles/catalog-detail.css"));
  assert.ok(cascade.includes("styles/studio.css"));
  assert.ok(cascade.includes("styles/teams.css"));
  assert.ok(cascade.includes("styles/board.css"));
  assert.ok(cascade.includes("styles/profile.css"));
  assert.ok(cascade.includes("styles/achievements.css"));
  assert.ok(cascade.includes("styles/legal.css"));
  assert.equal(cascade[1], "styles/theme.css", "the colour tokens come before every stylesheet that uses them");
  assert.deepEqual([...home.styles].sort(), cascade.slice(1).sort(), "every stylesheet below styles.css");
  assert.deepEqual(notes.styles, home.styles);
  assert.equal(
    fs.readFileSync(path.join(FRONTEND_DIR, "styles.css"), "utf8").includes("@import"),
    true,
    "styles.css still applies them through @import (the preloads only start the downloads)",
  );
});

test("the home page asks for its picture at once, the other pages do not; Vercel serves it itself", () => {
  const manifest = createOfflineManifestSource(FRONTEND_DIR).getManifest();
  const pictures = (pathname) =>
    [...renderShellHtml(SHELL_HTML, manifest, pathname).matchAll(/<link rel="preload" as="image" href="([^"]+)" \/>/g)].map((match) => match[1]);
  const read = (...file) => fs.readFileSync(path.resolve(__dirname, "..", ...file), "utf8");

  assert.equal(pictures("/").length, 1);
  const [picture] = pictures("/");
  assert.ok(fs.existsSync(path.join(FRONTEND_DIR, picture)), picture);
  assert.ok(read("frontend/scripts/catalog-home.js").includes(`src="${picture}"`), "the page draws another picture");
  for (const pathname of ["", "/roles", "/notes", "/puzzle", "/board"]) {
    assert.deepEqual(pictures(pathname), [], pathname);
  }

  const rule = JSON.parse(read("vercel.json")).headers.find(({ source }) => source === picture);
  assert.deepEqual(Object.fromEntries(rule.headers.map(({ key, value }) => [key, value])), {
    "X-Botc-App": "1",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=86400",
  });
  assert.ok(read("scripts/build-vercel.js").includes(`"${picture.slice(1)}"`));
});

test("每日推理 asks for the font of its title at once, by the address the stylesheet uses", () => {
  const manifest = createOfflineManifestSource(FRONTEND_DIR).getManifest();
  const fonts = (pathname) => [...renderShellHtml(SHELL_HTML, manifest, pathname).matchAll(/<link rel="preload" as="font"[^>]*>/g)].map(([tag]) => tag);
  const [, address] = fs.readFileSync(path.join(FRONTEND_DIR, "styles/fonts.css"), "utf8").match(/url\("([^"]*heading-ui\.woff2[^"]*)"\)/);
  // Another address, or no crossorigin, would download it twice.
  assert.deepEqual(fonts("/puzzle"), [`<link rel="preload" as="font" type="font/woff2" crossorigin href="${address}" />`]);
  const shell = renderShellHtml(SHELL_HTML, manifest, "/puzzle");
  assert.ok(shell.indexOf('as="font"') < shell.indexOf('rel="modulepreload"'), "after the modules it comes later than the title");
  for (const pathname of ["", "/", "/roles", "/notes"]) assert.deepEqual(fonts(pathname), [], pathname);
});

test("a file the parser cannot read loses only its own edges, and says so once", () => {
  const unreadable = {
    toString() {
      throw new Error("cannot read");
    },
  };
  const sources = new Map([
    ["scripts/main.js", 'import "./a.js";'],
    ["scripts/a.js", 'import "./b.js";'],
    ["scripts/b.js", unreadable],
    ["styles.css", '@import url("./styles/x.css");'],
    ["styles/x.css", "p{}"],
  ]);
  const reported = [];
  const graph = buildDependencyGraph(sources, (file, error) => reported.push([file, error.message]));

  assert.deepEqual(reported, [["scripts/b.js", "cannot read"]]);
  assert.deepEqual(graph.get("scripts/b.js"), []);
  assert.deepEqual(graph.get("scripts/main.js"), ["scripts/a.js"]);
  assert.deepEqual(graph.get("scripts/a.js"), ["scripts/b.js"]);
  assert.deepEqual(graph.get("styles.css"), ["styles/x.css"]);
});

test("malformed sources still give a manifest and a shell, with the other files' edges intact", (t) => {
  const { directory } = makeTempFrontend(t, {
    "index.html": '<head>\n  <link rel="stylesheet" href="/styles.css" />\n</head>\n<script type="module" src="/scripts/main.js"></script>',
    "styles.css": '@import url("./styles/a.css");\n@import url("./styles/broken.css");',
    "styles/a.css": "a{}",
    "styles/broken.css": '@import url("./never-closed.css\n@import "unterminated',
    "scripts/main.js": 'import "./a.js";\nimport "./broken.js";',
    "scripts/a.js": "export const a = 1;",
    // An unterminated template literal, unclosed brackets, a regex and a string that never end.
    "scripts/broken.js": 'import "./a.js";\nconst x = `never closed ${ { [ ( /unterminated\n"also open',
    "scripts/binary.js": Buffer.from([0xff, 0xfe, 0x00, 0x60, 0x24, 0x7b, 0x2f, 0x2a, 0x27, 0x22]),
  });
  const manifest = createOfflineManifestSource(directory).getManifest();
  assert.match(manifest.version, /^[0-9a-f]{16}$/);
  assert.deepEqual(manifest.dependencies.get("scripts/main.js"), ["scripts/a.js", "scripts/broken.js"]);
  assert.deepEqual(manifest.dependencies.get("scripts/broken.js"), ["scripts/a.js"]);
  assert.deepEqual(manifest.dependencies.get("scripts/binary.js"), []);

  const html = fs.readFileSync(path.join(directory, "index.html"), "utf8");
  const tags = preloadTags(renderShellHtml(html, manifest, "/")).map(([, href]) =>
    href.replace(/^\/v\/[0-9a-f]{16}\//, ""),
  );
  assert.deepEqual(tags, ["styles/a.css", "styles/broken.css", "scripts/a.js", "scripts/broken.js"]);
});

test("if working out the graph fails outright, the manifest and the shell are still built, without preloads", (t) => {
  const graphPath = require.resolve("../backend/module-graph.js");
  const manifestPath = require.resolve("../backend/offline-manifest.js");
  const real = { graph: require.cache[graphPath], manifest: require.cache[manifestPath] };
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.map(String).join(" "));
  t.after(() => {
    require.cache[graphPath] = real.graph;
    require.cache[manifestPath] = real.manifest;
    console.warn = warn;
  });

  // A fresh copy of offline-manifest.js whose graph module throws on every call.
  const failing = () => {
    throw new Error("graph exploded");
  };
  const fake = Object.create(real.graph);
  fake.exports = { ...real.graph.exports, buildDependencyGraph: failing, collectReachable: failing };
  require.cache[graphPath] = fake;
  delete require.cache[manifestPath];
  const isolated = require("../backend/offline-manifest.js");

  const { directory } = makeTempFrontend(t, {
    "index.html": '<head>\n  <link rel="stylesheet" href="/styles.css" />\n</head>\n<script type="module" src="/scripts/main.js"></script>',
    "styles.css": '@import url("./styles/a.css");',
    "styles/a.css": "a{}",
    "scripts/main.js": 'import "./a.js";',
    "scripts/a.js": "export const a = 1;",
  });
  const html = fs.readFileSync(path.join(directory, "index.html"), "utf8");
  const manifest = isolated.createOfflineManifestSource(directory).getManifest();
  assert.match(manifest.version, /^[0-9a-f]{16}$/);
  assert.equal(manifest.dependencies.size, 0);

  const shell = isolated.renderShellHtml(html, manifest, "/");
  assert.ok(shell.includes(`src="/v/${manifest.version}/scripts/main.js"`));
  assert.deepEqual(preloadTags(shell), []);

  // Even when working out the shell's preloads throws, only the preload tags are lost.
  const shellAgain = isolated.renderShellHtml(html, { ...manifest, dependencies: new Map([["x", []]]) }, "/");
  assert.ok(shellAgain.includes(`href="/v/${manifest.version}/styles.css"`));
  assert.deepEqual(preloadTags(shellAgain), []);
  assert.ok(warnings.some((line) => line.includes("graph exploded")), "the failure is logged");
});

test.describe("server", () => {
  let baseUrl = "";

  test.before(async () => {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function serviceWorkerFiles() {
    const script = await (await fetch(`${baseUrl}/sw.js`)).text();
    const sandbox = { self: {} };
    vm.runInNewContext(script.slice(0, script.indexOf("\n")), sandbox);
    return JSON.parse(JSON.stringify(sandbox.self.__BOTC_OFFLINE__));
  }

  test("each page route's shell preloads its graph under the current version, all of it precached", async () => {
    const offline = await serviceWorkerFiles();
    const precached = new Set(offline.files);
    const manifest = createOfflineManifestSource(FRONTEND_DIR).getManifest();

    for (const route of ["/", "/index.html", "/roles", "/roles/r001", "/scripts", "/terms", "/rules", "/notes", "/notes?create=1", "/board"]) {
      const response = await fetch(`${baseUrl}${route}`);
      const html = await response.text();
      const pathname = route.split("?")[0] === "/index.html" ? "/" : route.split("?")[0];
      const expected = shellPreloads(SHELL_HTML, manifest, pathname);
      const tags = preloadTags(html);

      assert.equal(response.status, 200, route);
      assert.match(response.headers.get("content-security-policy"), /script-src 'self'/, route);
      assert.deepEqual(
        tags.map(([, href]) => href),
        [...expected.styles, ...expected.modules].map((file) => `/v/${offline.version}/${file}`),
        route,
      );
      tags.forEach(([, href]) => assert.ok(precached.has(href), `${route}: ${href} is in the Service Worker's cache`));
      assert.equal(tags.some(([, href]) => href.endsWith("/routes/notes.js")), pathname === "/notes", route);
      assert.equal(tags.some(([, href]) => href.endsWith("/routes/board.js")), pathname === "/board", route);
    }

    // Each preloaded URL is served (200, immutable): nothing points at a file the server would refuse.
    const notesShell = await (await fetch(`${baseUrl}/notes`)).text();
    for (const [, href] of preloadTags(notesShell)) {
      const response = await fetch(`${baseUrl}${href}`);
      await response.arrayBuffer();
      assert.equal(response.status, 200, href);
    }
  });

  test("the Service Worker's copy of the shell carries the same preloads, on its own version", async () => {
    const offline = await serviceWorkerFiles();
    const cached = await (await fetch(`${baseUrl}${offline.shell}`)).text();
    const home = await (await fetch(`${baseUrl}/`)).text();

    assert.deepEqual(preloadTags(cached), preloadTags(home));
    assert.ok(preloadTags(cached).length > 20);
    preloadTags(cached).forEach(([, href]) => assert.ok(href.startsWith(`/v/${offline.version}/`), href));
    assert.ok(!cached.includes("routes/notes.js"), "one copy serves every route: only what all of them need");
  });
});
