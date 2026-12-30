// 板子的大图（frontend/assets/scripts/art/）：每张都有板子在用、确实是 WebP、不会太大；板子的 art 写着有哪几张，页面靠它决定显示什么。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SCRIPT_ART_DIRECTORY, SCRIPT_ART_KINDS } = require("../backend/data/image-assets");
const { augmentEncyclopedia } = require("../backend/data/catalog");
const { buildCatalogData, buildDetailsData } = require("../backend/data/catalog-payloads");
const { buildBootstrapData, buildHomeData } = require("../backend/data/catalog-summaries");
const { loadLibraryData } = require("../backend/data/library");
const { createOfflineManifestSource } = require("../backend/offline-manifest");

// Only the grainy pictures of s497 need this much for a banner and a cover.
const KILOBYTES = { title: 60, "title-outline": 45, banner: 175, "banner-small": 55, cover: 225, sheet: 300 };
// Copies that are there whenever the picture they are made from is, and are not listed by themselves.
const COPIES = { "banner-small": "banner", "title-outline": "title" };
const files = fs.readdirSync(SCRIPT_ART_DIRECTORY);
const data = augmentEncyclopedia(loadLibraryData());
const scripts = new Map(data.scripts.map((script) => [script.id, script]));
const parse = (file) => /^(s\d+)-([a-z-]+)\.webp$/.exec(file)?.slice(1) || [];

test("every picture belongs to a script, is a WebP and is not too big", () => {
  assert.ok(files.length);
  assert.deepEqual(Object.keys(KILOBYTES).filter((kind) => !COPIES[kind]).sort(), [...SCRIPT_ART_KINDS].sort());
  let total = 0;
  for (const file of files) {
    const [id, kind] = parse(file);
    assert.ok(scripts.has(id), `${file}: no such script`);
    assert.ok(KILOBYTES[kind], `${file}: no such kind`);
    const content = fs.readFileSync(path.join(SCRIPT_ART_DIRECTORY, file));
    assert.equal(content.toString("latin1", 0, 4) + content.toString("latin1", 8, 12), "RIFFWEBP", file);
    assert.ok(content.length < KILOBYTES[kind] * 1024, `${file} is ${Math.round(content.length / 1024)} KB`);
    total += content.length;
  }
  // About 85 MB once the 197 published scripts have all four.
  assert.ok(total < 90 * 1024 * 1024, `${Math.round(total / 1024 / 1024)} MB together`);
});

test("a script says which pictures it has, and one without any says nothing", () => {
  const stored = new Map();
  for (const [id, kind] of files.map(parse)) stored.set(id, [...(stored.get(id) || []), kind]);
  for (const script of scripts.values()) {
    const kinds = stored.get(script.id) || [];
    assert.deepEqual(script.art, kinds.length ? SCRIPT_ART_KINDS.filter((kind) => kinds.includes(kind)) : undefined, script.id);
    assert.equal("art" in script, kinds.length > 0, script.id);
    // Its size keeps the place free (script-page-art.test.js compares it with the picture).
    assert.equal("bannerSize" in script, kinds.includes("banner"), script.id);
    // Whoever shows a copy only asks for the picture.
    for (const [copy, kind] of Object.entries(COPIES)) assert.equal(kinds.includes(copy), kinds.includes(kind), `${script.id}-${copy}`);
  }
});

// That the browser reads it back whole is in catalog-payloads.test.js.
test("it is sent with the catalog and the home page, not a second time with the details, nor to old pages", () => {
  const { values, rows } = buildCatalogData(data).scripts.columns.art;
  assert.deepEqual(rows.map((row) => values[row]), data.scripts.map((script) => script.art));
  const details = buildDetailsData(data).scripts.columns;
  assert.deepEqual([details.art, details.bannerSize], [undefined, undefined]);
  assert.ok(buildCatalogData(data).scripts.columns.bannerSize);
  assert.ok(buildBootstrapData(data).scripts.every((script) => !("art" in script) && !("bannerSize" in script)));
  for (const script of buildHomeData(data).homeScripts) {
    const { art, bannerSize } = scripts.get(script.id);
    assert.deepEqual([script.art, script.bannerSize], [art, bannerSize]);
  }
});

test("Vercel hands the pictures out as files, with the header the Service Worker looks for", () => {
  const rule = require("../vercel.json").headers.find(({ source }) => source.startsWith("/assets/scripts/"));
  const applies = new RegExp(`^${rule.source.replace(":file(", "(")}$`);
  for (const file of files) assert.match(`/assets/scripts/art/${file}`, applies);
  const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
  assert.equal(headers["X-Botc-App"], "1");
  assert.match(headers["Cache-Control"], /^public, max-age=\d+$/);
  // Copied with everything below it.
  assert.match(fs.readFileSync(path.resolve(__dirname, "../scripts/build-vercel.js"), "utf8"), /"assets\/scripts"/);
});

test("installing the Service Worker downloads none of them", () => {
  const manifest = createOfflineManifestSource(path.resolve(__dirname, "../frontend")).getManifest();
  assert.doesNotMatch(JSON.stringify(manifest), /assets\/scripts\//);
});
