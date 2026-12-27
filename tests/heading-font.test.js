// The heading font (frontend/assets/fonts, styles/fonts.css), cut by scripts/generate-heading-font.py: the files are the
// ones the stylesheet names, a page only needs one of them for the site's own words, and the server sends them so
// that they can be kept.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { createOfflineManifestSource, installAssetUrl } = require("../backend/offline-manifest.js");
const { server } = require("../backend/server.js");

const FRONTEND_DIR = path.resolve(__dirname, "../frontend");
const FONT_DIR = path.join(FRONTEND_DIR, "assets", "fonts");
const read = (file) => fs.readFileSync(path.join(FRONTEND_DIR, file), "utf8").replace(/\r\n/g, "\n");

// { file, version, chars } for every @font-face, in the order of the stylesheet.
const FACES = [...read("styles/fonts.css").matchAll(/@font-face \{([^}]*)\}/g)].map(([, face]) => {
  const [, file, version] = face.match(/url\("\/assets\/fonts\/([\w-]+\.woff2)\?v=([0-9a-f]{8})"\) format\("woff2"\)/);
  assert.match(face, /font-family: "Heading Serif";/, file);
  assert.match(face, /font-weight: 400 900;/, `${file}: one weight stands for all, so nothing is made bold on top`);
  assert.match(face, /font-display: swap;/, file);
  const chars = new Set();
  for (const range of face.match(/unicode-range: ([^;]+);/)[1].split(", ")) {
    const [first, last = first] = range.slice(2).split("-").map((code) => Number.parseInt(code, 16));
    for (let code = first; code <= last; code += 1) chars.add(String.fromCodePoint(code));
  }
  return { file, version, chars };
});
const UI = FACES.at(-1);

test("fonts.css names every font file by its content, and no two files of names have the same character", () => {
  assert.deepEqual(FACES.map(({ file }) => file).sort(), fs.readdirSync(FONT_DIR).filter((file) => file.endsWith(".woff2")).sort());
  const seen = new Map();
  for (const { file, version, chars } of FACES) {
    const content = fs.readFileSync(path.join(FONT_DIR, file));
    assert.equal(content.subarray(0, 4).toString("latin1"), "wOF2", file);
    assert.equal(crypto.createHash("sha256").update(content).digest("hex").slice(0, 8), version, file);
    for (const char of chars) {
      // A heading may come to need a character that is in one of those already: the browser takes the last face with it.
      assert.ok(file === UI.file || !seen.has(char), `${char} is in ${seen.get(char)} and ${file}`);
      seen.set(char, file);
    }
  }
  assert.match(read("styles.css"), /@import url\("\.\/styles\/fonts\.css"\);/);
  assert.match(read("styles/base.css"), /--font-heading: "Heading Serif", "Songti SC", "STZhongsong", SimSun, serif;/);
});

test("the site's own headings need one file of less than 100 KB", () => {
  assert.equal(UI.file, "heading-ui.woff2");
  assert.ok(fs.statSync(path.join(FONT_DIR, UI.file)).size < 100 * 1024);
  const own = "血染钟楼 首页 百科 对局 组队 我的 角色 板子 术语 白天 夜晚 今晚的局，从房间开始。每日推理 最近的对局 规则速览 "
    + "隐私政策 使用条款 暗流涌动 黯月初升 梦殒春宵 第 0123456789 局 ABCxyz（）、";
  assert.deepEqual([...own].filter((char) => !UI.chars.has(char)), []);
});

// The same search as in scripts/generate-heading-font.py, words inside ${…} included.
test("every character of a heading written in the code is in that file", () => {
  const scripts = fs.readdirSync(path.join(FRONTEND_DIR, "scripts"), { recursive: true }).map(String).filter((file) => file.endsWith(".js"));
  const missing = ["index.html", ...scripts.map((file) => `scripts/${file}`)].flatMap((file) => {
    const headings = [...read(file).matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/g)].map(([, inner]) => inner).join("");
    const chars = new Set((headings.match(/[㐀-鿿]/g) || []).filter((char) => !UI.chars.has(char)));
    return chars.size ? [`${file}: ${[...chars].join("")}`] : [];
  });
  assert.deepEqual(missing, [], "run npm run font:generate and commit what it changes (docs/theme.md)");
});

test("so are the names that a list holds and a heading shows: the pages of 我的, the achievements, the roles of the puzzle", async () => {
  const load = (name) => import(`../frontend/scripts/${name}`);
  const [{ PROFILE_SCREENS }, { ACHIEVEMENTS }, { ROLES }] = await Promise.all(
    ["profile/screens.js", "achievements/catalog.js", "puzzle/puzzle-roles.js"].map(load),
  );
  const names = [...PROFILE_SCREENS.values(), ...ACHIEVEMENTS.flatMap(({ glyph, title }) => [glyph, title]), ...Object.values(ROLES).map(({ name }) => name)];
  assert.deepEqual([...new Set(names.join(""))].filter((char) => !UI.chars.has(char)), []);
});

test("the font comes with its licence and copyright notice", () => {
  const licence = fs.readFileSync(path.join(FONT_DIR, "OFL.txt"), "utf8");
  assert.match(licence, /© 2017-2023 Adobe/);
  assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(licence, /PERMISSION & CONDITIONS[\s\S]*TERMINATION[\s\S]*DISCLAIMER/);
});

test("the server sends the font as a font, to be kept for good, and the worker stores the one every page needs", async (t) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  for (const { file, version } of [UI, FACES[0]]) {
    const response = await fetch(`http://127.0.0.1:${port}/assets/fonts/${file}?v=${version}`);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get("content-type"), "font/woff2");
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.equal(response.headers.get("x-botc-app"), "1", "otherwise the worker does not keep it");
    assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
    assert.ok(!response.headers.get("content-security-policy").includes("font-src"));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(FONT_DIR, file)));
  }

  const fonts = createOfflineManifestSource(FRONTEND_DIR).getManifest().assets.map(installAssetUrl).filter((url) => url.includes("/fonts/"));
  assert.deepEqual(fonts, [`/assets/fonts/${UI.file}?v=${UI.version}`], "the same address as in fonts.css");
});

test("Vercel serves the font files itself, with the same headers", () => {
  const { headers } = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../vercel.json"), "utf8"));
  const rule = headers.find(({ source }) => source.startsWith("/assets/fonts/"));
  assert.equal(rule.source, "/assets/fonts/:file(.*\\.woff2)");
  assert.deepEqual(Object.fromEntries(rule.headers.map(({ key, value }) => [key, value])), {
    "X-Botc-App": "1",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=31536000, immutable",
  });
  assert.match(fs.readFileSync(path.resolve(__dirname, "../scripts/build-vercel.js"), "utf8"), /"assets\/fonts"/);
});
