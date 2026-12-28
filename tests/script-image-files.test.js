// 存在本站的板子配图（frontend/assets/scripts/；art/ 里的大图在 script-art.test.js）：每张都有板子在用、确实是图片、不会太大；图库照片不再依赖外部网站。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getImageAssetDirectories } = require("../backend/data/image-assets");
const { augmentEncyclopedia } = require("../backend/data/catalog");
const { loadLibraryData } = require("../backend/data/library");

const directory = getImageAssetDirectories().find((name) => path.basename(name) === "scripts");
const small = path.join(directory, "small");
const files = fs.readdirSync(directory).filter((file) => !["small", "art"].includes(file));
const sources = new Map(loadLibraryData().scripts.map((script) => [script.id, script.image]));
const shown = new Map(augmentEncyclopedia(loadLibraryData()).scripts.map((script) => [script.id, script.image]));

test("every stored picture belongs to one script, which shows it", () => {
  assert.ok(files.length);
  assert.equal(new Set(files.map((file) => path.parse(file).name)).size, files.length, "two files for one script");
  for (const file of files) {
    const { name: id, ext } = path.parse(file);
    assert.match(sources.get(id) || "", /^https:\/\//, `${file}: the YAML keeps the address it came from`);
    assert.equal(shown.get(id), `/assets/scripts/${file}`);
    const content = fs.readFileSync(path.join(directory, file));
    // A photo is a .jpg and fills its box; a logo is a .webp and is shown whole (frontend/scripts/script-image.js).
    const type = content.readUInt16BE(0) === 0xffd8 ? ".jpg" : content.toString("latin1", 8, 12) === "WEBP" ? ".webp" : "neither";
    assert.equal(ext, type, file);
    assert.ok(content.length < 300 * 1024, `${file} is ${Math.round(content.length / 1024)} KB`);
  }
});

test("every picture on this site that a script shows has a small copy for the directory: npm run thumbs:generate", () => {
  const stored = [...shown.values()].filter((image) => image?.startsWith("/assets/")).map((image) => path.basename(image));
  assert.ok(stored.includes("clock-tower-night.jpg"));
  // The shared photos have one each, also while no script shows them: they are there for scripts without a picture.
  const shared = fs.readdirSync(path.dirname(directory)).filter((file) => file.endsWith(".jpg"));
  assert.deepEqual([...new Set([...stored, ...shared])].sort(), fs.readdirSync(small).sort());
  for (const file of fs.readdirSync(small)) {
    const { size } = fs.statSync(path.join(small, file));
    assert.ok(size < 30 * 1024, `${file} is ${Math.round(size / 1024)} KB`);
  }
});

test("stock photos are served from here: download a new one with images:cache", () => {
  const missing = [...shown].filter(([, image]) => /^https:\/\/images\.unsplash\.com\//.test(image)).map(([id]) => id);
  assert.deepEqual(missing, []);
});

test("Vercel hands the pictures out as files, with the header the Service Worker looks for", () => {
  const rule = require("../vercel.json").headers.find(({ source }) => source.startsWith("/assets/scripts/"));
  const applies = new RegExp(`^${rule.source.replace(":file(", "(")}$`);
  for (const file of [...files, ...fs.readdirSync(small).map((name) => `small/${name}`)]) {
    assert.match(`/assets/scripts/${file}`, applies);
  }
  const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
  assert.equal(headers["X-Botc-App"], "1");
  assert.match(headers["Cache-Control"], /^public, max-age=\d+$/);
});
