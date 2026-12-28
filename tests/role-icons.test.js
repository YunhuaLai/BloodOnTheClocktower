// 角色的图标（frontend/assets/roles/，列表用的小图标在 small/）：每张都有角色在用、确实是小图；有图标的角色带 hasIcon，页面靠它决定显示
// 图标还是首字。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getImageAssetDirectories, readWebpSize } = require("../backend/data/image-assets");
const { augmentEncyclopedia } = require("../backend/data/catalog");
const { buildCatalogData, buildDetailsData, buildRelated } = require("../backend/data/catalog-payloads");
const { buildBootstrapData } = require("../backend/data/catalog-summaries");
const { loadLibraryData } = require("../backend/data/library");

const directory = getImageAssetDirectories().find((name) => path.basename(name) === "roles");
const small = path.join(directory, "small");
const files = fs.readdirSync(directory).filter((name) => name !== "small");
const library = loadLibraryData();
const data = augmentEncyclopedia(library);
const loading = Promise.all([import("../frontend/scripts/catalog-details.js"), import("../frontend/scripts/catalog-format.js"), import("../frontend/scripts/script-image.js")])
  .then(([details, format, image]) => ({ ...details, ...format, ...image }));
const viaJson = (value) => JSON.parse(JSON.stringify(value));

test("every stored icon is a small WebP of a role, whose YAML does not give the icon itself as where it came from", () => {
  // Written as one address, or as a list with one. Some have none, or a photo of this site that stands in for one.
  const sources = new Map(library.roles.map((role) => [role.id, String(role.image)]));
  assert.ok(files.length);
  for (const file of files) {
    const { name: id, ext } = path.parse(file);
    assert.equal(ext, ".webp", `${file}: npm run role-icons:generate makes these`);
    assert.ok(sources.has(id), `${file}: no such role`);
    assert.doesNotMatch(sources.get(id), /\/assets\/roles\//, file);
    const content = fs.readFileSync(path.join(directory, file));
    assert.equal(content.toString("latin1", 8, 12), "WEBP", file);
    assert.ok(content.length < 40 * 1024, `${file} is ${Math.round(content.length / 1024)} KB`);
  }
});

test("each has a small copy for the lists, light enough for a page with dozens of them, and none is left over", () => {
  assert.deepEqual(fs.readdirSync(small).sort(), [...files].sort(), "npm run role-icons:generate");
  const sizes = files.map((file) => fs.statSync(path.join(small, file)).size);
  assert.ok(Math.max(...sizes) < 6 * 1024);
  assert.ok(sizes.reduce((sum, size) => sum + size) / sizes.length < 3.5 * 1024);
  const readSize = (file) => readWebpSize(fs.readFileSync(file).subarray(0, 30));
  for (const file of files) {
    const [width, height] = readSize(path.join(small, file));
    assert.ok(Math.max(width, height) <= 96, file);
    // Made from the same picture: one that was changed alone usually has another shape.
    const [bigWidth, bigHeight] = readSize(path.join(directory, file));
    const scale = Math.max(bigWidth, bigHeight) / Math.max(width, height);
    assert.ok(Math.abs(bigWidth / scale - width) <= 1.5 && Math.abs(bigHeight / scale - height) <= 1.5, file);
  }
});

test("an icon is not the picture for the other side: the official ones end in _b (good) or _r (evil)", () => {
  const stored = new Set(files.map((file) => path.parse(file).name));
  const wrong = library.roles.filter((role) => stored.has(role.id) && /[-_][br]\.png$/.test(role.image)).map((role) => `${role.id} ${role.name}`);
  assert.deepEqual(wrong, []);
});

test("the page learns which roles have an icon from the catalog, and from the answer for one item", async () => {
  const { addDetails, buildDetailPage, readCollections } = await loading;
  const catalog = readCollections(viaJson(buildCatalogData(data)));
  const withIcon = (roles) => roles.filter((role) => role.hasIcon).map((role) => `${role.id}.webp`).sort();
  assert.deepEqual(withIcon(catalog.roles), [...files].sort(), "the lists have the catalog alone");
  const details = viaJson(buildDetailsData(data));
  assert.equal("hasIcon" in details.roles.columns, false, "not sent twice");
  assert.ok(buildBootstrapData(data).roles.every((role) => !("hasIcon" in role)), "the older format stays as it was");
  const merged = addDetails(catalog, details);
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

test("an icon is shown whatever the YAML says about its source: nothing, a stand-in, or an address", () => {
  const role = library.roles.find(({ id }) => id === "r001");
  for (const image of [undefined, "", "/assets/clock-tower-night.jpg", "https://x.test/a.png"]) {
    const { roles } = augmentEncyclopedia({ ...library, scripts: [], jinxes: [], roles: [{ ...role, image }, { ...role, id: "r000", image }] });
    assert.deepEqual(roles.map(({ hasIcon }) => hasIcon), [true, undefined], String(image));
  }
});

test("in a list: the small icon, or a circle of the same size with the first letter", async () => {
  const { renderRoleIcon } = await loading;
  assert.equal(renderRoleIcon({ id: "r001", name: "洗衣妇", hasIcon: true }), '<img class="role-icon" src="/assets/roles/small/r001.webp" alt="" data-initial="洗" loading="lazy" />');
  // Also what stands in for an icon that does not load (replaceImage), and for all of them with a catalog from before hasIcon.
  assert.equal(renderRoleIcon({ id: "r002", name: "▲僧侣" }), '<span class="script-image-missing role-icon" aria-hidden="true">僧</span>');
  assert.match(renderRoleIcon({ id: '"><b>', name: '"><i>', hasIcon: true }), /src="\/assets\/roles\/small\/%22%3E%3Cb%3E\.webp" alt="" data-initial="i"/);
});

test("the pages of a script, a role and a term show the icons, also opened from a link", async () => {
  const { addDetails, buildDetailPage, readCollections } = await loading;
  const full = addDetails(readCollections(viaJson(buildCatalogData(data))), viaJson(buildDetailsData(data)));
  const byId = (items) => new Map(items.map((item) => [item.id, item]));
  const indexes = { rolesById: byId(data.roles), scriptsById: byId(data.scripts), termsById: byId(data.terms) };
  const read = (kind, id, catalog) => [...buildDetailPage(kind, id, catalog).html.matchAll(/\/assets\/roles\/small\/(\w+)\.webp/g)].map(([, role]) => role);
  const own = (kind, item) => ({ roles: [], scripts: [], jinxes: [], terms: [], ...viaJson(buildRelated(kind, item, data, indexes)) });
  const fromLink = (kind, item) => {
    const catalog = own(kind, item);
    return { ...catalog, [kind]: [viaJson(item), ...catalog[kind].filter(({ id }) => id !== item.id)] };
  };
  for (const [kind, id] of [["scripts", "s001"], ["scripts", "s023"], ["roles", "r113"], ["terms", "night"]]) {
    const shown = read(kind, id, full);
    assert.ok(shown.length, id);
    assert.deepEqual(read(kind, id, fromLink(kind, data[kind].find((item) => item.id === id))), shown, id);
  }
  const { html } = buildDetailPage("scripts", "s023", full);
  assert.match(html, /<strong><span data-type="\w+"><img class="role-icon"[^>]*>[^<]+<\/span> &(?:amp;)? <span data-type="\w+"><img class="role-icon"[^>]*>[^<]+<\/span><\/strong>/);
});

test("Vercel hands the icons out as files, with the header the Service Worker looks for", () => {
  const rule = require("../vercel.json").headers.find(({ source }) => source.startsWith("/assets/roles/"));
  const applies = new RegExp(`^${rule.source.replace(":file(", "(")}$`);
  for (const file of files) {
    assert.match(`/assets/roles/${file}`, applies);
    assert.match(`/assets/roles/small/${file}`, applies);
  }
  const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
  assert.equal(headers["X-Botc-App"], "1");
  assert.match(headers["Cache-Control"], /^public, max-age=\d+$/);
  assert.match(fs.readFileSync(path.resolve(__dirname, "../scripts/build-vercel.js"), "utf8"), /"assets\/roles"/);
});
