// 角色页的图标（frontend/assets/roles/）：每张都有角色在用、确实是小图；有图标的角色带 hasIcon，页面靠它决定显示图标还是首字。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getImageAssetDirectories } = require("../backend/data/image-assets");
const { augmentEncyclopedia } = require("../backend/data/catalog");
const { buildCatalogData, buildDetailsData } = require("../backend/data/catalog-payloads");
const { loadLibraryData } = require("../backend/data/library");

const directory = getImageAssetDirectories().find((name) => path.basename(name) === "roles");
const files = fs.readdirSync(directory);
const library = loadLibraryData();
const data = augmentEncyclopedia(library);
const loading = Promise.all([import("../frontend/scripts/catalog-details.js"), import("../frontend/scripts/catalog-format.js")])
  .then(([details, format]) => ({ ...details, ...format }));

test("every stored icon is a small WebP of a role whose YAML keeps the address it came from", () => {
  // Written as one address, or as a list with one.
  const sources = new Map(library.roles.map((role) => [role.id, String(role.image)]));
  assert.ok(files.length);
  for (const file of files) {
    const { name: id, ext } = path.parse(file);
    assert.equal(ext, ".webp", `${file}: npm run role-icons:generate makes these`);
    assert.match(sources.get(id) || "", /^https?:\/\//, file);
    const content = fs.readFileSync(path.join(directory, file));
    assert.equal(content.toString("latin1", 8, 12), "WEBP", file);
    assert.ok(content.length < 40 * 1024, `${file} is ${Math.round(content.length / 1024)} KB`);
  }
});

test("an icon is not the picture for the other side: the official ones end in _b (good) or _r (evil)", () => {
  const stored = new Set(files.map((file) => path.parse(file).name));
  const wrong = library.roles.filter((role) => stored.has(role.id) && /[-_][br]\.png$/.test(role.image)).map((role) => `${role.id} ${role.name}`);
  assert.deepEqual(wrong, []);
});

test("the page learns which roles have an icon from the details, and from the answer for one role", async () => {
  const { addDetails, buildDetailPage, readCollections } = await loading;
  const viaJson = (value) => JSON.parse(JSON.stringify(value));
  const merged = addDetails(readCollections(viaJson(buildCatalogData(data))), viaJson(buildDetailsData(data)));
  const withIcon = (roles) => roles.filter((role) => role.hasIcon).map((role) => `${role.id}.webp`).sort();
  assert.deepEqual(withIcon(data.roles), [...files].sort());
  assert.deepEqual(withIcon(merged.roles), [...files].sort());

  const getToken = (id, catalog) => buildDetailPage("roles", id, catalog).html.match(/<span class="role-token"[\s\S]*?<\/span>/)[0];
  assert.equal(
    getToken("r001", merged),
    '<span class="role-token" aria-hidden="true"><img src="/assets/roles/r001.webp" alt="" data-initial="洗" decoding="async" /></span>',
  );
  // The picture of a role without one stays on the other site: the page must not ask that site for it.
  const role = merged.roles.find((item) => !item.hasIcon && /^https:/.test(library.roles.find(({ id }) => id === item.id).image));
  const token = getToken(role.id, merged);
  assert.doesNotMatch(token, /<img/);
  assert.match(token, /^<span class="role-token" aria-hidden="true">.<\/span>$/u);
});

test("Vercel hands the icons out as files, with the header the Service Worker looks for", () => {
  const rule = require("../vercel.json").headers.find(({ source }) => source.startsWith("/assets/roles/"));
  const applies = new RegExp(`^${rule.source.replace(":file(", "(")}$`);
  for (const file of files) assert.match(`/assets/roles/${file}`, applies);
  const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
  assert.equal(headers["X-Botc-App"], "1");
  assert.match(headers["Cache-Control"], /^public, max-age=\d+$/);
  assert.match(fs.readFileSync(path.resolve(__dirname, "../scripts/build-vercel.js"), "utf8"), /"assets\/roles"/);
});
