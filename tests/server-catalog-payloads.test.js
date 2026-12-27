// The whole-table endpoints (/api/home, /api/catalog, /api/roles …) and single items: what the browser gets (no roleAbilities /
// roleAbilitySchema, roles keep abilityData), gzip worked out once per data version, ETag + 304, and
// a data rebuild changing both. The server runs on a tiny YAML library in a temp dir, then on
// compiled dist-style files written there, the same two modes as npm start without / with npm run build.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "botc-server-payloads-"));
const libraryDir = path.join(tempRoot, "library");
const compiledDir = path.join(tempRoot, "dist-data");

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

// Long enough that /api/encyclopedia clears the 1 KB gzip threshold.
const LONG_ABILITY = "每个夜晚，你会得知一名玩家的角色。".repeat(40);

writeFile(path.join(libraryDir, "rules.yaml"), "- id: rule-1\n  title: 规则\n  text: 说明\n");
writeFile(path.join(libraryDir, "terms.yaml"), "terms:\n  - id: t001\n    name: 术语\n    category: 状态\n");
writeFile(
  path.join(libraryDir, "scripts", "s001-test.yaml"),
  "id: s001\nname: 测试剧本\nroleIds:\n  - r001\n  - r002\n",
);
writeFile(
  path.join(libraryDir, "roles", "r001-a.yaml"),
  [
    "id: r001",
    "englishName: alpha",
    "name: 甲",
    "type: townsfolk",
    `ability: ${LONG_ABILITY}`,
    "abilityData:",
    "  timing: eachNight",
    "  fields:",
    "    - key: role",
    "      label: 角色",
    "",
  ].join("\n"),
);
writeFile(
  path.join(libraryDir, "roles", "r002-b.yaml"),
  "id: r002\nenglishName: beta\nname: 乙\ntype: demon\nability: 每个夜晚*，选择一名玩家。\nabilityData:\n  timing: eachNightExceptFirst\n",
);
writeFile(path.join(libraryDir, "meta", "role-ability-schema.yaml"), "fields:\n  timing: 时机\n");

process.env.BOTC_LIBRARY_DIR = libraryDir;
process.env.BOTC_COMPILED_DATA_DIR = compiledDir;
process.env.DATA_CACHE_CHECK_INTERVAL_MS = "0";

// Count gzip work: encyclopedia-cache calls zlib.gzip through the module object.
let gzipCalls = 0;
const originalGzip = zlib.gzip;
zlib.gzip = function countedGzip(...args) {
  gzipCalls += 1;
  return originalGzip.apply(this, args);
};

const { server } = require("../backend/server.js");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");

let baseUrl = "";

test.before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  zlib.gzip = originalGzip;
  await new Promise((resolve) => server.close(resolve));
  await removeTempDirectory(tempRoot);
});

function get(pathname, headers = {}, method = "GET") {
  return new Promise((resolve, reject) => {
    const request = http.request(`${baseUrl}${pathname}`, { headers, method }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const raw = Buffer.concat(chunks);
        const body =
          response.headers["content-encoding"] === "gzip" && raw.length ? zlib.gunzipSync(raw) : raw;
        resolve({ status: response.statusCode, headers: response.headers, raw, body });
      });
    });
    request.on("error", reject);
    request.end();
  });
}

function getJson(pathname, headers) {
  return get(pathname, headers).then((response) => ({
    ...response,
    json: JSON.parse(response.body.toString("utf8")),
  }));
}

// A different size and a later mtime, so the data signature is sure to change.
function bumpMtime(filePath) {
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(filePath, later, later);
}

function expectSecurityHeaders(headers) {
  assert.match(headers["content-security-policy"], /script-src 'self'/);
  assert.match(headers["content-security-policy"], /form-action 'self'/);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers["referrer-policy"], "strict-origin-when-cross-origin");
}

test("the encyclopedia payload has no roleAbilities / roleAbilitySchema; roles keep abilityData", async () => {
  const { status, json } = await getJson("/api/encyclopedia", { "Accept-Encoding": "gzip" });
  assert.equal(status, 200);
  assert.equal("roleAbilities" in json, false);
  assert.equal("roleAbilitySchema" in json, false);
  assert.deepEqual(
    json.roles.map((role) => [role.id, role.abilityData?.timing]),
    [
      ["r001", "eachNight"],
      ["r002", "eachNightExceptFirst"],
    ],
  );
  assert.deepEqual(json.roles[0].abilityData.fields, [{ key: "role", label: "角色" }]);

  // The server-side data (deduction fallback, /api/roles/:id) is the same shape.
  const data = getEncyclopediaData();
  assert.equal("roleAbilities" in data, false);
  assert.equal("roleAbilitySchema" in data, false);
  assert.equal(data.roles[0].abilityData.timing, "eachNight");
});

test("gzip is computed once per data version and reused", async () => {
  const first = await get("/api/encyclopedia", { "Accept-Encoding": "gzip, deflate" });
  const callsAfterFirst = gzipCalls;
  const second = await get("/api/encyclopedia", { "Accept-Encoding": "gzip" });
  const third = await get("/api/encyclopedia", { "Accept-Encoding": "br, gzip" });

  assert.equal(first.headers["content-encoding"], "gzip");
  assert.equal(second.headers["content-encoding"], "gzip");
  assert.equal(gzipCalls, callsAfterFirst, "no new gzip for the same data version");
  assert.deepEqual(second.raw, first.raw);
  assert.deepEqual(third.raw, first.raw);
  assert.equal(Number(first.headers["content-length"]), first.raw.length);
  assert.equal(first.headers.vary, "Accept-Encoding");
  expectSecurityHeaders(first.headers);

  // Without gzip: the same content, uncompressed, still varying on Accept-Encoding.
  const identity = await get("/api/encyclopedia", { "Accept-Encoding": "identity" });
  assert.equal(identity.headers["content-encoding"], undefined);
  assert.equal(identity.headers.vary, "Accept-Encoding");
  assert.deepEqual(identity.body, first.body);
  assert.equal(identity.headers.etag, first.headers.etag);
});

test("a matching If-None-Match gets a body-less 304 with the security and caching headers", async () => {
  const tables = ["home", "catalog", "details", "bootstrap", "encyclopedia", "scripts", "roles", "jinxes", "terms"];
  for (const pathname of tables.map((name) => `/api/${name}`)) {
    const fresh = await get(pathname, { "Accept-Encoding": "gzip" });
    assert.equal(fresh.status, 200, pathname);
    assert.match(fresh.headers.etag, /^W\/"[A-Za-z0-9_-]+"$/, pathname);
    assert.match(fresh.headers["cache-control"], /max-age=60/, pathname);

    const callsBefore = gzipCalls;
    const revalidated = await get(pathname, {
      "Accept-Encoding": "gzip",
      "If-None-Match": fresh.headers.etag,
    });
    assert.equal(revalidated.status, 304, pathname);
    assert.equal(revalidated.raw.length, 0, pathname);
    assert.equal(revalidated.headers.etag, fresh.headers.etag, pathname);
    assert.equal(revalidated.headers["cache-control"], fresh.headers["cache-control"], pathname);
    assert.equal(revalidated.headers.vary, "Accept-Encoding", pathname);
    assert.equal(revalidated.headers["content-encoding"], undefined, pathname);
    expectSecurityHeaders(revalidated.headers);
    assert.equal(gzipCalls, callsBefore, pathname);
  }

  const { headers } = await get("/api/encyclopedia");
  // A list of tags, a strong spelling of the same tag, and * all match; another tag does not.
  for (const ifNoneMatch of [`"stale", ${headers.etag}`, headers.etag.replace(/^W\//, ""), "*"]) {
    assert.equal((await get("/api/encyclopedia", { "If-None-Match": ifNoneMatch })).status, 304, ifNoneMatch);
  }
  assert.equal((await get("/api/encyclopedia", { "If-None-Match": 'W/"stale"' })).status, 200);
});

test("HEAD answers like GET, without the body", async (t) => {
  t.mock.method(console, "error", () => {}); // /api/health: this library has no build
  const paths = ["home", "catalog", "encyclopedia", "roles", "roles/r001", "roles/r999", "health", "missing"];
  for (const pathname of paths.map((name) => `/api/${name}`)) {
    for (const encoding of ["gzip", "identity"]) {
      const viaGet = await get(pathname, { "Accept-Encoding": encoding });
      const viaHead = await get(pathname, { "Accept-Encoding": encoding }, "HEAD");
      const comparable = ({ status, headers: { date, ...headers } }) => ({ status, headers });
      assert.deepEqual(comparable(viaHead), comparable(viaGet), pathname);
      assert.equal(Number(viaHead.headers["content-length"]), viaGet.raw.length, pathname);
      assert.equal(viaHead.raw.length, 0, pathname);
    }
  }
  const { headers } = await get("/api/catalog", {}, "HEAD");
  assert.equal((await get("/api/catalog", { "If-None-Match": headers.etag }, "HEAD")).status, 304);

  for (const method of ["POST", "PUT", "DELETE"]) {
    assert.equal((await get("/api/catalog", {}, method)).status, 405, method);
  }
  assert.equal((await get("/api/deduction/analyze", {}, "HEAD")).status, 405);
});

test("/api/catalog and /api/details carry the same roles as the full payload, as columns", async () => {
  const { json: catalog } = await getJson("/api/catalog", { "Accept-Encoding": "gzip" });
  const { json: details } = await getJson("/api/details", { "Accept-Encoding": "gzip" });
  assert.equal(catalog.roles.count, 2);
  assert.deepEqual(catalog.roles.columns.name, ["甲", "乙"]);
  assert.deepEqual(catalog.scripts.columns.roleIds, [["r001", "r002"]]);
  assert.equal("scriptNames" in catalog.roles.columns, false, "names are looked up from the scripts");
  assert.deepEqual(details.roles.columns.id, ["r001", "r002"]);
  assert.deepEqual(details.roles.columns["abilityData.timing"], ["eachNight", "eachNightExceptFirst"]);
});

test("the whole-table endpoints are compressed once and keep answering with plain arrays", async () => {
  const first = await getJson("/api/roles", { "Accept-Encoding": "gzip" });
  assert.deepEqual(first.json.map((role) => role.id), ["r001", "r002"]);
  const callsBefore = gzipCalls;
  const second = await get("/api/roles", { "Accept-Encoding": "gzip" });
  assert.equal(gzipCalls, callsBefore);
  assert.deepEqual(second.raw, first.raw);
});

test("a single item comes with the names its detail page shows", async () => {
  const { json: role } = await getJson("/api/roles/r001");
  assert.equal(role.name, "甲");
  assert.equal(role.abilityData.timing, "eachNight");
  assert.deepEqual(role.related.scripts.map((script) => [script.id, script.name]), [["s001", "测试剧本"]]);

  const { json: script } = await getJson("/api/scripts/s001");
  assert.deepEqual(script.related.roles.map((item) => [item.id, item.name, item.type]), [
    ["r001", "甲", "townsfolk"],
    ["r002", "乙", "demon"],
  ]);
  assert.equal(script.related.roles.some((item) => "abilityData" in item), false, "names and texts only");

  const missing = await getJson("/api/roles/r999");
  assert.equal(missing.status, 404);
});

test("a script comes with the jinxes that apply to it and every role in its night order", async (t) => {
  const added = {
    // Wakes at night without being in one of the script's role lists.
    "roles/r003-c.yaml": "id: r003\nenglishName: gamma\nname: 丙\ntype: fabled\nability: 说书人使用。\nfirstNightReminder: 首夜叫醒丙。\n",
    "roles/r004-d.yaml": "id: r004\nenglishName: delta\nname: 丁\ntype: minion\nability: 不在这个板子里。\n",
    "scripts/s002-night.yaml":
      "id: s002\nname: 夜序剧本\nroleIds: [r001, r002]\nnightOrder:\n  first: [r003, r001]\n  other: [r002]\n",
    "jinxes/j001.yaml": "id: j001\nkind: jinx\nname: 甲&乙\nroleIds: [r001, r002]\nrule: 甲乙同场时的规则。\n",
    "jinxes/j002.yaml": "id: j002\nkind: jinx\nname: 甲&丁\nroleIds: [r001, r004]\nrule: 用不上。\n",
    "jinxes/j003.yaml":
      "id: j003\nkind: jinx\nname: 本板规则\nroleIds: []\nsourceScriptIds: [s002]\nrule: 只在这个板子里。\n",
  };
  Object.entries(added).forEach(([name, text]) => writeFile(path.join(libraryDir, name), text));
  t.after(() => Object.keys(added).forEach((name) => fs.rmSync(path.join(libraryDir, name))));

  const { json: script } = await getJson("/api/scripts/s002");
  assert.deepEqual(script.nightOrder, { first: ["r003", "r001"], other: ["r002"] });
  assert.deepEqual(script.related.roles.map((role) => [role.id, role.name, role.type]).sort(), [
    ["r001", "甲", "townsfolk"],
    ["r002", "乙", "demon"],
    ["r003", "丙", "fabled"],
  ]);
  // What the page's night order says about each of them; nothing for a role that has no such text.
  assert.deepEqual(script.related.roles.filter((role) => "firstNightReminder" in role || "otherNightReminder" in role).map((role) => [role.id, role.firstNightReminder]), [
    ["r003", "首夜叫醒丙。"],
  ]);
  assert.deepEqual(script.related.jinxes.map((jinx) => [jinx.id, jinx.rule]), [
    ["j001", "甲乙同场时的规则。"],
    ["j003", "只在这个板子里。"],
  ]);

  // A role brings all of its own jinxes and names the other side of each.
  const { json: role } = await getJson("/api/roles/r001");
  assert.deepEqual(role.related.jinxes.map((jinx) => [jinx.id, jinx.roleIds, jinx.rule]), [
    ["j001", ["r001", "r002"], "甲乙同场时的规则。"],
    ["j002", ["r001", "r004"], "用不上。"],
  ]);
  const names = new Map(role.related.roles.map((item) => [item.id, item.name]));
  assert.deepEqual([names.get("r002"), names.get("r004")], ["乙", "丁"]);
  assert.deepEqual((await getJson("/api/roles/r003")).json.related.jinxes, []);
});

test("a library edit changes the ETag and the content", async () => {
  const before = await getJson("/api/encyclopedia", { "Accept-Encoding": "gzip" });
  const callsBefore = gzipCalls;

  const rolePath = path.join(libraryDir, "roles", "r002-b.yaml");
  fs.writeFileSync(rolePath, fs.readFileSync(rolePath, "utf8").replace("name: 乙", "name: 乙改"));
  bumpMtime(rolePath);

  const after = await getJson("/api/encyclopedia", {
    "Accept-Encoding": "gzip",
    "If-None-Match": before.headers.etag,
  });
  assert.equal(after.status, 200);
  assert.notEqual(after.headers.etag, before.headers.etag);
  assert.equal(after.json.roles[1].name, "乙改");
  assert.equal(gzipCalls, callsBefore + 1, "the new version is compressed once");
});

test("npm run build output is served, and a rebuild replaces it (no stale body or ETag)", async () => {
  const libraryVersion = await get("/api/encyclopedia", { "Accept-Encoding": "gzip" });

  const writeCompiled = (marker) => {
    const encyclopedia = {
      rules: [{ id: "rule-1", title: marker, text: LONG_ABILITY }],
      scripts: [],
      roles: [{ id: "r001", name: "甲", type: "townsfolk", abilityData: { timing: "eachNight" } }],
      jinxes: [],
      terms: [],
    };
    writeFile(path.join(compiledDir, "home.json"), JSON.stringify({ rules: encyclopedia.rules, marker }));
    writeFile(path.join(compiledDir, "bootstrap.json"), JSON.stringify({ ...encyclopedia, marker }));
    writeFile(path.join(compiledDir, "encyclopedia.json"), JSON.stringify(encyclopedia));
    bumpMtime(path.join(compiledDir, "encyclopedia.json"));
  };

  writeCompiled("build-1");
  const build1 = await getJson("/api/encyclopedia", { "Accept-Encoding": "gzip" });
  assert.notEqual(build1.headers.etag, libraryVersion.headers.etag);
  assert.equal(build1.json.rules[0].title, "build-1");
  const home1 = await getJson("/api/home", { "Accept-Encoding": "gzip" });
  assert.equal(home1.json.marker, "build-1");

  const callsBefore = gzipCalls;
  writeCompiled("build-2-rebuilt");
  const build2 = await getJson("/api/encyclopedia", {
    "Accept-Encoding": "gzip",
    "If-None-Match": build1.headers.etag,
  });
  assert.equal(build2.status, 200);
  assert.notEqual(build2.headers.etag, build1.headers.etag);
  assert.equal(build2.json.rules[0].title, "build-2-rebuilt");
  const home2 = await getJson("/api/home", { "If-None-Match": home1.headers.etag });
  assert.equal(home2.status, 200);
  assert.equal(home2.json.marker, "build-2-rebuilt");
  const bootstrap2 = await getJson("/api/bootstrap", { "Accept-Encoding": "gzip" });
  assert.equal(bootstrap2.json.marker, "build-2-rebuilt");
  assert.equal(gzipCalls, callsBefore + 2, "encyclopedia and bootstrap compressed once each (home was asked for without gzip)");

  // This build has no catalog.json / details.json, like one from before they existed.
  const { json: catalog } = await getJson("/api/catalog");
  assert.deepEqual(catalog.roles.columns.name, ["甲"]);
  assert.equal(catalog.rules[0].title, "build-2-rebuilt");
  const { json: details } = await getJson("/api/details");
  assert.deepEqual(details.roles.columns["abilityData.timing"], ["eachNight"]);
});

test("/api/health is 503 while a file of the build is missing or empty", async (t) => {
  t.mock.method(console, "error", () => {});
  const files = ["home", "catalog", "details", "bootstrap", "encyclopedia"].map((name) => path.join(compiledDir, `${name}.json`));
  files.forEach((file) => fs.existsSync(file) || writeFile(file, "{}"));
  const healthy = await getJson("/api/health");
  assert.equal(healthy.status, 200);
  assert.equal(healthy.json.ok, true);
  assert.equal(healthy.headers["cache-control"], "no-store");

  for (const file of files) {
    const content = fs.readFileSync(file);
    fs.writeFileSync(file, "");
    assert.equal((await getJson("/api/health")).status, 503, `${file} empty`);
    fs.rmSync(file);
    const missing = await getJson("/api/health");
    assert.equal(missing.status, 503, `${file} missing`);
    assert.equal(missing.json.ok, false);
    assert.equal(JSON.stringify(missing.json).includes("dist-data"), false, "no server paths in the answer");
    fs.writeFileSync(file, content);
  }
  assert.equal((await getJson("/api/health")).status, 200);
});

test("the endpoints with a compiled file never read the encyclopedia; the others parse it once", async (t) => {
  const encyclopediaPath = path.join(compiledDir, "encyclopedia.json");
  const compiled = { home: { marker: "h" }, catalog: { marker: "c" }, details: { marker: "d" }, bootstrap: { marker: "b" } };
  Object.entries(compiled).forEach(([name, json]) => writeFile(path.join(compiledDir, `${name}.json`), JSON.stringify(json)));
  const later = (seconds) => new Date(Date.now() + seconds * 1000);

  // One that cannot be parsed: whatever tries to would fail.
  writeFile(encyclopediaPath, "not JSON, and of another length");
  fs.utimesSync(encyclopediaPath, later(20), later(20));
  const reads = t.mock.method(fs, "readFileSync");
  const encyclopediaReads = () => reads.mock.calls.filter(({ arguments: [file] }) => file === encyclopediaPath).length;
  const logged = t.mock.method(console, "error", () => {});
  for (const [name, json] of Object.entries(compiled)) {
    const response = await getJson(`/api/${name}`, { "Accept-Encoding": "gzip" });
    assert.equal(response.status, 200, name);
    assert.deepEqual(response.json, json, name);
    assert.equal((await get(`/api/${name}`, { "If-None-Match": response.headers.etag })).status, 304, name);
  }
  assert.equal((await get("/api/health")).status, 200);
  assert.equal(encyclopediaReads(), 0);
  assert.equal(logged.mock.callCount(), 0);
  assert.equal((await get("/api/roles/r001")).status, 500, "this one does need it");

  // The repaired build is picked up without a restart.
  writeFile(encyclopediaPath, JSON.stringify({ rules: [], scripts: [], roles: [{ id: "r001", name: "甲" }], jinxes: [], terms: [] }));
  fs.utimesSync(encyclopediaPath, later(40), later(40));
  const readsBefore = encyclopediaReads();
  const parses = t.mock.method(JSON, "parse");
  for (const pathname of ["/api/roles/r001", "/api/roles", "/api/terms", "/api/roles/r001"]) {
    assert.equal((await get(pathname)).status, 200, pathname);
  }
  assert.equal(encyclopediaReads(), readsBefore + 1);
  assert.equal(parses.mock.callCount(), 1);
});
