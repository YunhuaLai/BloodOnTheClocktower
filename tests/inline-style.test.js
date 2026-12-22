const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// The CSP (style-src 'self') blocks style="" attributes, setAttribute("style", …) and <style> elements: the
// declarations are silently dropped. Use a class and a file in frontend/styles/, or the CSSOM (element.style.x = …).
const FRONTEND_DIR = path.resolve(__dirname, "../frontend");
// Third-party and minified. Only its createTableTag writes style="", and nothing may call that (checked below).
const QR_LIBRARY = "scripts/rooms/qr.js";
const INLINE_STYLES = [
  /(?<![\w.$-])(?<!\b(?:const|let|var)\s+)style=/i,
  /setAttribute\(\s*["'`]style["'`]/i,
  /<style[\s>]/i,
];

function findInlineStyles(source) {
  return source.split(/\r?\n/).flatMap((line, index) => {
    if (/^\s*(\/\/|\/?\*)/.test(line)) return [];
    return INLINE_STYLES.some((pattern) => pattern.test(line)) ? [`${index + 1}: ${line.trim().slice(0, 120)}`] : [];
  });
}

const files = fs
  .readdirSync(FRONTEND_DIR, { recursive: true })
  .map((file) => String(file).replaceAll("\\", "/"))
  .filter((file) => /\.(js|html)$/.test(file))
  .map((file) => ({ file, source: fs.readFileSync(path.join(FRONTEND_DIR, file), "utf8") }));

test("the inline style check recognises blocked styles and leaves the CSSOM alone", () => {
  for (const blocked of [
    '<div style="margin:0"></div>',
    "<div data-diff style='margin:0'></div>",
    "`<div style=${css}></div>`",
    String.raw`"<div style=\"margin:0\"></div>"`,
    'element.setAttribute("style", "margin:0");',
    'body.innerHTML = "<style>p{margin:0}</style>";',
  ]) {
    assert.equal(findInlineStyles(blocked).length, 1, blocked);
  }
  for (const allowed of [
    'element.style.margin = "0";',
    'element.style="margin:0";',
    'const style="solid";',
    '<div data-style="compact" class="style"></div>',
    '// The CSP blocks style="" attributes.',
    '<link rel="stylesheet" href="/styles.css">',
  ]) {
    assert.deepEqual(findInlineStyles(allowed), [], allowed);
  }
});

test("frontend markup has no inline styles, which the CSP would block", () => {
  assert.ok(files.length > 50, "the scan covers the frontend");
  const problems = files
    .filter(({ file }) => file !== QR_LIBRARY)
    .flatMap(({ file, source }) => findInlineStyles(source).map((problem) => `${file}:${problem}`));
  assert.deepEqual(problems, []);
});

// Colours written into generated SVG ignore the dark theme; the class rules in frontend/styles/ use its variables.
const SVG_COLOR = /(?:fill|stroke|stop-color)=["'](?!none|currentColor|["'])(?:[^"'$]|\$\{[^}]*(?:#[0-9a-f]{3}|\b(?:white|black)\b))/i;

test("SVG in frontend markup takes its colours from the theme", () => {
  for (const literal of ['<text fill="white">', '<line stroke="#499fc8"/>', '`<circle fill="${on ? "#a64430" : "#254960"}"/>`']) {
    assert.match(literal, SVG_COLOR, literal);
  }
  for (const allowed of ['<circle fill="none" stroke="currentColor"/>', '<circle class="evidence-map-seat"/>', '<line stroke-width="2"/>']) {
    assert.doesNotMatch(allowed, SVG_COLOR, allowed);
  }
  const problems = files
    .filter(({ file }) => file !== QR_LIBRARY)
    .flatMap(({ file, source }) => source.split(/\r?\n/)
      .flatMap((line, index) => (SVG_COLOR.test(line) ? [`${file}:${index + 1}: ${line.trim().slice(0, 120)}`] : [])));
  assert.deepEqual(problems, []);
});

test("nothing calls the QR library method that writes inline styles", () => {
  assert.ok(files.some(({ file }) => file === QR_LIBRARY), "drop the exemption when the library goes");
  const callers = files.filter(({ file, source }) => file !== QR_LIBRARY && source.includes("createTableTag"));
  assert.deepEqual(callers.map(({ file }) => file), []);
});
