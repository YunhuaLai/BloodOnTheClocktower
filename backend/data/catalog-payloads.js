// The two payloads the browser loads: /api/catalog (what the lists, search, 组队 and 我的 need) and
// /api/details (everything else a page reads: ability data for the notes page and the deduction, night
// reminders, the texts of the detail pages). Merged by id in the browser (frontend/scripts/catalog-format.js)
// they equal the full encyclopedia minus the fields no page reads, at about a third of its download.
//
// Collections are sent as columns, not rows: { count, columns: { name: [...] } }. A column whose values
// repeat (or that some rows lack) is { values: [distinct values], rows: [index into values, -1 = absent] }.
// Rows of a role repeat a handful of ability shapes thousands of times, so this is what makes the JSON
// small both on the wire and to parse on a phone. A column named "abilityData.tags" is that key inside the
// row's abilityData object.
//
// The two are requested and cached separately, so a page can end up with a catalog and details of different
// library versions. `revision` identifies the contents of a catalog, and details carry the `catalogRevision`
// they belong to: when those differ the page loads both again (frontend/scripts/catalog-data.js). An edit
// that only touches details leaves the catalog, and the browser's copy of it, as it was.
//
// The page keeps older copies of these in the Service Worker's cache, and an open page may be one version
// behind the server. So a change old code cannot read needs a new URL, never a new shape at the old one:
// that is also why /api/bootstrap and /api/encyclopedia still exist, unchanged.

const { createHash } = require("node:crypto");
const { makeRoleOverview } = require("./catalog");
const { summarizeJinx, summarizeRole, summarizeScript, summarizeTerm } = require("./catalog-summaries");

// Not sent at all. Everything that is not listed here goes into /api/details, so a new YAML field reaches
// the browser without a change here. tests/catalog-payloads.test.js fails when frontend code mentions one
// of the ability fields below: take it off the list first.
const UNSENT_ROLE_FIELDS = [
  "edition",
  "flavor",
  "image",
  "imageCached",
  "sourceImageUrl",
  // Worked out in the browser from the scripts' role lists (catalog-format.js).
  "scriptId",
  "scriptIds",
  "scriptNames",
  "script",
];
const UNSENT_ABILITY_FIELDS = [
  "abilityPattern",
  "generatedFromOfficial",
  "needsReview",
  "reviewReason",
  "sourceAbility",
  "termIds",
];
// The pages only ask whether a role's classification has been reviewed.
const SENT_SEMANTICS_FIELDS = ["reviewStatus"];
const UNSENT_SCRIPT_FIELDS = ["imageCached", "logo", "sourceImageUrl", "sourceUrl", "townsfolkName"];

function omit(object, keys) {
  const dropped = new Set(keys);
  return Object.fromEntries(Object.entries(object || {}).filter(([key]) => !dropped.has(key)));
}

function pick(object, keys) {
  return Object.fromEntries(keys.filter((key) => object?.[key] !== undefined).map((key) => [key, object[key]]));
}

// { abilityData: { tags } } -> { "abilityData.tags": tags } for the keys in nestedKeys.
function flattenRow(row, nestedKeys) {
  const flat = {};
  Object.entries(row).forEach(([key, value]) => {
    if (nestedKeys.includes(key) && value && typeof value === "object" && !Array.isArray(value)) {
      Object.entries(value).forEach(([innerKey, innerValue]) => {
        flat[`${key}.${innerKey}`] = innerValue;
      });
      return;
    }
    flat[key] = value;
  });
  return flat;
}

function packColumn(rows, key) {
  const values = [];
  const indexByJson = new Map();
  let complete = true;
  const indexes = rows.map((row) => {
    if (row[key] === undefined) {
      complete = false;
      return -1;
    }
    const json = JSON.stringify(row[key]);
    if (!indexByJson.has(json)) {
      indexByJson.set(json, values.length);
      values.push(row[key]);
    }
    return indexByJson.get(json);
  });

  // Mostly distinct values (names, ability texts): a plain list is smaller than list + indexes.
  return complete && values.length > rows.length / 2
    ? rows.map((row) => row[key])
    : { values, rows: indexes };
}

function packTable(items, nestedKeys = []) {
  const rows = items.map((item) => flattenRow(item, nestedKeys));
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row).filter((key) => row[key] !== undefined)))];
  return {
    count: rows.length,
    columns: Object.fromEntries(keys.map((key) => [key, packColumn(rows, key)])),
  };
}

function catalogRole(role) {
  // hasIcon: its icon is stored here (catalog.js), and the lists show it. The older /api/bootstrap goes without.
  const row = { ...omit(summarizeRole(role), UNSENT_ROLE_FIELDS), hasIcon: role.hasIcon };
  // Loading a saved game may renumber its seats, and which role-info fields hold a seat number is in here
  // (frontend/scripts/notes/notes-seat-remap.js). With it, 组队 and 我的 can open on the catalog alone.
  if (role.abilityData?.interactionSchema) {
    row.abilityData = { interactionSchema: role.abilityData.interactionSchema };
  }
  return row;
}

// art, bannerSize: which big pictures are stored here, and the shape of the banner (image-assets.js). The directory shows
// them, so they are in the catalog; the older /api/bootstrap goes without.
function catalogScript(script) {
  return { ...summarizeScript(script), art: script.art, bannerSize: script.bannerSize };
}

function catalogJinx(jinx) {
  return omit(summarizeJinx(jinx), ["source"]);
}

// englishName: the glossary and the search find a term by it. The older /api/bootstrap goes without.
function catalogTerm(term) {
  return { ...summarizeTerm(term), englishName: term.englishName };
}

function detailRole(role) {
  const row = { id: role.id, ...omit(role, [...UNSENT_ROLE_FIELDS, "hasIcon", ...Object.keys(summarizeRole(role))]) };

  if (role.abilityData) {
    row.abilityData = omit(role.abilityData, [...UNSENT_ABILITY_FIELDS, "interactionSchema"]);
    if (role.abilityData.abilitySemantics) {
      row.abilityData.abilitySemantics = pick(role.abilityData.abilitySemantics, SENT_SEMANTICS_FIELDS);
    }
  }

  if (role.detail) {
    row.detail = { ...role.detail };
    // Generated sentences the browser can write itself (getRoleOverview), and a copy of the ability text.
    if (row.detail.overview === makeRoleOverview(role)) {
      delete row.detail.overview;
    }
    if (row.detail.abilitySummary === role.ability) {
      delete row.detail.abilitySummary;
    }
  }
  return row;
}

function detailScript(script) {
  return { id: script.id, ...omit(script, [...UNSENT_SCRIPT_FIELDS, ...Object.keys(catalogScript(script))]) };
}

function detailTerm(term) {
  return { id: term.id, ...omit(term, Object.keys(catalogTerm(term))) };
}

function buildCatalogData(data) {
  const collections = {
    rules: data.rules || [],
    scripts: packTable((data.scripts || []).map(catalogScript)),
    roles: packTable((data.roles || []).map(catalogRole), ["abilityData"]),
    jinxes: packTable((data.jinxes || []).map(catalogJinx)),
    terms: packTable((data.terms || []).map(catalogTerm)),
  };
  const revision = createHash("sha256").update(JSON.stringify(collections)).digest("hex").slice(0, 16);
  return { revision, ...collections };
}

function buildDetailsData(data) {
  return {
    catalogRevision: buildCatalogData(data).revision,
    scripts: packTable((data.scripts || []).map(detailScript)),
    roles: packTable((data.roles || []).map(detailRole), ["abilityData", "detail"]),
    terms: packTable((data.terms || []).map(detailTerm)),
  };
}

function isInPublishedScript(role, scriptsById) {
  return (role.scriptIds || []).some((id) => {
    const script = scriptsById.get(id);
    return Boolean(script) && (script.status || "published") === "published";
  });
}

const SCRIPT_ROLE_LISTS = ["roleIds", "travellerIds", "fabledIds", "tokenIds"];

/**
 * What the detail page of one item shows of other items: names and labels of its scripts, roles, terms and
 * jinxes. Sent with GET /api/<kind>/<id> as `related`, so that a detail page opened from a link needs this
 * one small request instead of the whole catalog.
 */
function buildRelated(kind, item, data, indexes) {
  const rolesOf = (ids) =>
    [...new Set(ids)].map((id) => indexes.rolesById.get(id)).filter(Boolean);
  const roleLink = (role) => pick(role, ["id", "name", "type", "hasIcon"]);

  if (kind === "roles") {
    const jinxes = (data.jinxes || []).filter((jinx) => (jinx.roleIds || []).includes(item.id));
    const partnerIds = jinxes.flatMap((jinx) => jinx.roleIds).filter((id) => id !== item.id);
    const successorIds = (item.scriptIds || []).length ? [] :
      (data.roles || []).filter((role) => role.formerNames?.includes(item.name)).map((role) => role.id);
    const text = [item.ability, item.summary, item.detail?.abilitySummary, item.keywords].join("\n");
    return {
      scripts: (item.scriptIds || [])
        .map((id) => indexes.scriptsById.get(id))
        .filter(Boolean)
        .map((script) => pick(script, ["id", "name", "author", "level", "status"])),
      // The page puts jinxes with roles that only drafts have apart (isRoleInPublishedScript in catalog-indexes.js):
      // the scripts of those roles are not sent, so whether one of them is published is.
      // formerNames: the page of a role no script has any more points to the one that once had its name.
      roles: rolesOf([...(item.detail?.relatedRoleIds || []), ...partnerIds, ...successorIds])
        .map((role) => ({ ...roleLink(role), ...pick(role, ["formerNames"]), inPublishedScript: isInPublishedScript(role, indexes.scriptsById) })),
      jinxes: jinxes.map(catalogJinx),
      // Terms the ability text or the keywords mention: those are shown as links.
      terms: (data.terms || [])
        .filter((term) => [term.name, ...(term.aliases || [])].some((name) => name && text.includes(name)))
        .map((term) => pick(term, ["id", "name", "aliases", "category"])),
    };
  }

  if (kind === "scripts") {
    const ownIds = SCRIPT_ROLE_LISTS.flatMap((key) => item[key] || []);
    const own = new Set(ownIds);
    return {
      roles: rolesOf([...ownIds, ...(item.nightOrder?.first || []), ...(item.nightOrder?.other || [])])
        .map((role) => pick(role, ["id", "englishName", "name", "type", "hasIcon", "ability", "summary", "firstNightReminder", "otherNightReminder"])),
      // Every jinx that could apply; the page picks with the same rule it uses on the full catalog.
      jinxes: (data.jinxes || [])
        .filter((jinx) =>
          (jinx.sourceScriptIds || []).includes(item.id) ||
          ((jinx.roleIds || []).length && jinx.roleIds.every((id) => own.has(id))))
        .map(catalogJinx),
    };
  }

  if (kind === "terms") {
    return {
      terms: (item.relatedTermIds || [])
        .map((id) => indexes.termsById.get(id))
        .filter(Boolean)
        .map((term) => pick(term, ["id", "name", "category"])),
      roles: rolesOf(item.relatedRoleIds || []).map(roleLink),
    };
  }

  return {};
}

module.exports = {
  UNSENT_ABILITY_FIELDS,
  buildCatalogData,
  buildDetailsData,
  buildRelated,
  packTable,
};
