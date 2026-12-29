// /api/catalog + /api/details against the real library: what the browser puts together from them
// (frontend/scripts/catalog-format.js) is the full encyclopedia minus the fields nobody reads.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const repoRoot = path.resolve(__dirname, "..");
const scriptsDir = path.join(repoRoot, "frontend", "scripts");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const {
  UNSENT_ABILITY_FIELDS,
  buildCatalogData,
  buildDetailsData,
  packTable,
} = require("../backend/data/catalog-payloads.js");

const full = getEncyclopediaData();
// Through JSON, like the browser gets them.
const catalogJson = JSON.stringify(buildCatalogData(full));
const detailsJson = JSON.stringify(buildDetailsData(full));

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-catalog-payloads-"));
fs.cpSync(scriptsDir, directory, { recursive: true });
fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
const load = (name) => import(pathToFileURL(path.join(directory, name)).href);

test.before(() => {
  global.window = { localStorage: { getItem: () => null, setItem: () => {} }, location: { pathname: "/", search: "" } };
  global.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {} };
});

test.after(async () => {
  delete global.window;
  delete global.document;
  assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep));
  await removeTempDirectory(directory);
});

async function loadMerged() {
  const { addDetails, readCollections } = await load("catalog-format.js");
  return addDetails(readCollections(JSON.parse(catalogJson)), JSON.parse(detailsJson));
}

// The names of the keys that differ between two rows, "abilityData.tags" for nested ones.
function differingKeys(expected, actual, nested = [], prefix = "") {
  return [...new Set([...Object.keys(expected || {}), ...Object.keys(actual || {})])].flatMap((key) => {
    if (JSON.stringify(expected?.[key]) === JSON.stringify(actual?.[key])) {
      return [];
    }
    return nested.includes(key)
      ? differingKeys(expected[key], actual?.[key], ["abilitySemantics"], `${prefix}${key}.`)
      : [`${prefix}${key}`];
  });
}

function allDifferences(expected, actual, nested) {
  assert.deepEqual(actual.map((row) => row.id), expected.map((row) => row.id), "same rows in the same order");
  return [...new Set(expected.flatMap((row, index) => differingKeys(row, actual[index], nested)))].sort();
}

test("a table reads back as the rows it was made from, absent and falsy values included", async () => {
  const { readCollections } = await load("catalog-format.js");
  const rows = [
    { id: "a", type: "demon", scriptIds: [], order: 0, tags: ["x"], data: { flag: false, list: [1] } },
    { id: "b", type: "demon", scriptIds: [], note: null, tags: ["x"] },
    { id: "c", type: "demon", scriptIds: [], order: 0, data: { list: [1], deep: { more: "" } } },
    { id: "d", type: "minion", scriptIds: [], order: "" },
  ];
  const table = JSON.parse(JSON.stringify(packTable(rows, ["data"])));
  assert.deepEqual(table.columns.id, ["a", "b", "c", "d"], "distinct values: a plain list");
  assert.deepEqual(table.columns.type, { values: ["demon", "minion"], rows: [0, 0, 0, 1] });
  assert.deepEqual(table.columns.order, { values: [0, ""], rows: [0, -1, 0, 1] });
  assert.deepEqual(readCollections({ roles: table }).roles.map((row) => ({ ...row })), rows);
  assert.deepEqual(readCollections({ roles: packTable([]) }).roles, []);
});

test("arrays, the format of /api/bootstrap and /api/encyclopedia, are taken as they are", async () => {
  const { readCollections } = await load("catalog-format.js");
  const data = {
    rules: [{ id: "x" }],
    scripts: [{ id: "s1", name: "甲板", roleIds: ["r1"] }],
    roles: [{ id: "r1", scriptId: "s1", scriptIds: ["s1"], scriptNames: ["甲板"] }],
    jinxes: [],
    terms: [],
  };
  assert.deepEqual(readCollections(structuredClone(data)), data);
  assert.deepEqual(readCollections({}), { rules: [], scripts: [], roles: [], jinxes: [], terms: [] });
});

test("catalog + details is the full data except for the fields that are left out on purpose", async () => {
  const merged = await loadMerged();
  assert.deepEqual(merged.rules, full.rules);
  assert.deepEqual(allDifferences(full.terms, merged.terms, []), []);
  assert.deepEqual(allDifferences(full.jinxes, merged.jinxes, []), ["source"]);
  assert.deepEqual(allDifferences(full.scripts, merged.scripts, []).filter((key) => key !== "imageCached"), [
    "logo",
    "sourceImageUrl",
    "sourceUrl",
    "townsfolkName",
  ]);

  const allowed = new Set([
    "edition", "flavor", "image", "imageCached", "sourceImageUrl", "scriptNames", "script",
    "detail.overview", "detail.abilitySummary",
    ...UNSENT_ABILITY_FIELDS.map((field) => `abilityData.${field}`),
  ]);
  const unexpected = allDifferences(full.roles, merged.roles, ["abilityData", "detail"])
    .filter((key) => !allowed.has(key) && !key.startsWith("abilityData.abilitySemantics."));
  assert.deepEqual(unexpected, []);
  assert.deepEqual(
    merged.roles.map((role) => role.abilityData?.abilitySemantics?.reviewStatus),
    full.roles.map((role) => role.abilityData?.abilitySemantics?.reviewStatus),
  );
});

test("the names a character had before are in the catalog, for every page that reads saved games, and shown on none", async () => {
  const { addDetails, readCollections } = await load("catalog-format.js");
  const { buildBootstrapData } = require("../backend/data/catalog-summaries.js");
  const renamed = { ...full, roles: full.roles.map((role) => (role.id === "r005" ? { ...role, formerNames: ["从前的叫法"] } : role)) };
  const details = JSON.stringify(buildDetailsData(renamed));
  const read = () => readCollections(JSON.parse(JSON.stringify(buildCatalogData(renamed))));
  const { roles } = read();
  const formerNames = (list) => list.filter((role) => role.formerNames?.includes("从前的叫法")).map((role) => [role.id, role.name]);
  assert.deepEqual(formerNames(roles), [["r005", "共情者"]]);
  assert.deepEqual(formerNames(buildBootstrapData(renamed).roles), formerNames(roles), "the format older pages ask for has them too");
  assert.doesNotMatch(details, /formerNames/);

  const { buildDetailPage } = await load("catalog-details.js");
  const page = buildDetailPage("roles", "r005", addDetails(read(), JSON.parse(details)));
  assert.ok(page.found && page.html.includes("共情者"));
  assert.doesNotMatch(JSON.stringify(page), /从前的叫法/);
});

test("a term is found by its English name before the details are there; the format older pages ask for goes without", async () => {
  const { readCollections } = await load("catalog-format.js");
  const { termMatchesSearch } = await load("catalog-indexes.js");
  const { buildBootstrapData } = require("../backend/data/catalog-summaries.js");
  const { terms } = readCollections(JSON.parse(catalogJson));
  assert.deepEqual(terms.filter((term) => !term.englishName).map(({ id }) => id), []);
  assert.deepEqual(terms.filter((term) => !termMatchesSearch(term, term.englishName.toUpperCase())).map(({ id }) => id), []);
  assert.equal(buildBootstrapData(full).terms.some((term) => "englishName" in term), false);
});

test("details name the catalog they belong to; editing only details leaves the catalog as it was", () => {
  assert.equal(JSON.parse(detailsJson).catalogRevision, JSON.parse(catalogJson).revision);

  const withFirstRole = (changes) => ({ ...full, roles: [{ ...full.roles[0], ...changes }, ...full.roles.slice(1)] });
  const editedDetails = withFirstRole({ detail: { ...full.roles[0].detail, playTips: ["改过的提示"] } });
  assert.equal(JSON.stringify(buildCatalogData(editedDetails)), catalogJson);
  assert.notEqual(JSON.stringify(buildDetailsData(editedDetails)), detailsJson);

  const editedCatalog = withFirstRole({ ability: "改过的能力" });
  assert.notEqual(buildCatalogData(editedCatalog).revision, JSON.parse(catalogJson).revision);
  assert.equal(buildDetailsData(editedCatalog).catalogRevision, buildCatalogData(editedCatalog).revision);
});

test("frontend code does not read an ability field that is not sent", () => {
  const sources = fs
    .readdirSync(scriptsDir, { recursive: true })
    .filter((name) => name.endsWith(".js"))
    .map((name) => [name, fs.readFileSync(path.join(scriptsDir, name), "utf8")]);
  const mentions = UNSENT_ABILITY_FIELDS.flatMap((field) =>
    sources.filter(([, text]) => new RegExp(`\\b${field}\\b`).test(text)).map(([name]) => `${field} in ${name}`));
  assert.deepEqual(mentions, [], "take the field off UNSENT_ABILITY_FIELDS in backend/data/catalog-payloads.js");
});

test("the browser writes the same sentences and script names the server used to send", async () => {
  const merged = await loadMerged();
  const { getRoleOverview, getRoleScriptNames } = await load("catalog-helpers.js");
  const wrong = merged.roles.filter((role, index) => {
    const before = full.roles[index];
    return (role.detail.overview || getRoleOverview(role, merged)) !== before.detail.overview ||
      (role.ability || role.detail.abilitySummary) !== (before.ability || before.detail.abilitySummary) ||
      JSON.stringify(getRoleScriptNames(role, merged)) !== JSON.stringify(before.scriptNames);
  });
  assert.deepEqual(wrong.map((role) => role.id), []);
});

// Loading a saved game may renumber its seats, on 组队 and 我的 too: they must know every seat field.
test("the catalog alone says which role-info fields hold a seat", async () => {
  const { readCollections } = await load("catalog-format.js");
  const { roles } = readCollections(JSON.parse(catalogJson));
  assert.deepEqual(
    roles.map((role) => role.abilityData?.interactionSchema),
    full.roles.map((role) => role.abilityData?.interactionSchema),
  );
});

test("the deduction gives the same answer on the merged data, and does not write to it", async () => {
  const { analyzeWorlds } = await import("../frontend/scripts/deduction/scorer.js");
  const { selectDeductionCatalog } = await import("../frontend/scripts/deduction/catalog-subset.js");
  const { default: games } = await import("./fixtures/deduction/baseline-games.js");
  const merged = await loadMerged();
  const freeze = (value) => {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      Object.values(value).forEach(freeze);
    }
  };
  freeze(merged); // rows share values, so a write would change other roles

  games.filter((fixture) => fixture.game.players.length <= 8).forEach((fixture) => {
    const game = { ...fixture.game, scriptId: "s001" };
    assert.deepEqual(
      analyzeWorlds(game, selectDeductionCatalog(game, merged)),
      analyzeWorlds(game, selectDeductionCatalog(game, full)),
      fixture.id,
    );
  });
});

test("the static deployment serves every whole-table endpoint the server has", () => {
  const {
    APP_RESPONSE_HEADER,
    OFFLINE_CATALOG_URLS,
    OFFLINE_DATA_URLS,
  } = require("../backend/offline-manifest.js");
  const vercel = require("../vercel.json");
  const readScript = (name) => fs.readFileSync(path.join(repoRoot, "scripts", name), "utf8");
  const build = readScript("build-library-data.js");
  // ":name(a|b)" is a named group, ":name" one path segment.
  const applies = ({ source }, url) =>
    new RegExp(`^${source.replace(/\/:\w+\(/g, "/(").replace(/\/:\w+/g, "/[^/]+")}$`).test(url);
  // The lists of data files that a deployment script copies.
  const copiedBy = (name) => {
    const lists = [...readScript(name).matchAll(/\[[^[\]]*"encyclopedia"[^[\]]*\]/g)].map(([list]) => JSON.parse(list));
    assert.equal(lists.length, 1, name);
    return lists[0];
  };

  const urls = [...OFFLINE_DATA_URLS, ...OFFLINE_CATALOG_URLS.flatMap(({ url, replaces }) => [url, replaces])];
  urls.forEach((url) => {
    const kind = url.replace("/api/", "");
    assert.ok(build.includes(`writeJson("${kind}.json"`), `build-library-data.js: ${kind}`);
    for (const name of ["build-vercel.js", "stage-vercel.js"]) {
      assert.ok(copiedBy(name).includes(kind), `${name}: ${kind}`);
    }

    assert.equal(vercel.rewrites.find((rule) => applies(rule, url)).destination, "/:name.json", `rewrites: ${url}`);
    // Without the marker header the Service Worker takes the answer for some Wi-Fi's login page.
    const headers = Object.fromEntries(
      vercel.headers.filter((rule) => applies(rule, url)).flatMap((rule) => rule.headers).map(({ key, value }) => [key, value]),
    );
    assert.equal(headers[APP_RESPONSE_HEADER], "1", `headers: ${url}`);
    assert.match(headers["Cache-Control"] || "", /max-age=60\b/, `headers: ${url}`);
  });
});
