function summarizeScript(script) {
  return {
    id: script.id,
    englishName: script.englishName,
    name: script.name,
    en: script.en,
    status: script.status,
    author: script.author,
    level: script.level,
    mood: script.mood,
    text: script.text,
    description: script.description,
    image: script.image,
    tags: script.tags,
    roleIds: script.roleIds,
    travellerIds: script.travellerIds,
    fabledIds: script.fabledIds,
    tokenIds: script.tokenIds,
    nightOrder: script.nightOrder,
    nightOrderEstimated: script.nightOrderEstimated,
  };
}

function summarizeRole(role) {
  return {
    id: role.id,
    englishName: role.englishName,
    name: role.name,
    // Saved games hold names: a renamed role is also found by these (frontend/scripts/deduction/role-names.js). In the
    // catalog, not the details, because 组队 and 我的 read saved games with the catalog alone. Only a search by one of them
    // shows it (getFormerNameNote in catalog-indexes.js).
    formerNames: role.formerNames,
    en: role.en,
    type: role.type,
    summary: role.summary,
    keywords: role.keywords,
    ability: role.ability,
    image: role.image,
    scriptId: role.scriptId,
    scriptIds: role.scriptIds,
    scriptNames: role.scriptNames,
    script: role.script,
  };
}

function summarizeJinx(jinx) {
  return {
    id: jinx.id,
    kind: jinx.kind,
    name: jinx.name,
    roleIds: jinx.roleIds,
    roleNames: jinx.roleNames,
    unresolvedRoleNames: jinx.unresolvedRoleNames,
    ruleTags: jinx.ruleTags,
    appliesWhen: jinx.appliesWhen,
    rule: jinx.rule,
    audience: jinx.audience,
    sourceScriptIds: jinx.sourceScriptIds,
    source: jinx.source,
  };
}

function summarizeTerm(term) {
  return {
    id: term.id,
    name: term.name,
    category: term.category,
    summary: term.summary,
    aliases: term.aliases,
    relatedRoleIds: term.relatedRoleIds,
    relatedTermIds: term.relatedTermIds,
  };
}

// /api/bootstrap, for pages of an older frontend version that are still open (or cached). Current pages load
// /api/catalog instead (catalog-payloads.js); this one keeps its shape.
function buildBootstrapData(data) {
  return {
    rules: data.rules || [],
    scripts: (data.scripts || []).map(summarizeScript),
    roles: (data.roles || []).map(summarizeRole),
    jinxes: (data.jinxes || []).map(summarizeJinx),
    terms: (data.terms || []).map(summarizeTerm),
  };
}

// The boards shown on the home page: the first published ones, the base sets.
const HOME_SCRIPT_LIMIT = 3;

function buildHomeData(data) {
  return {
    rules: data.rules || [],
    // Not called "scripts": the page must not take these few rows for the collection.
    homeScripts: (data.scripts || [])
      .filter((script) => (script.status || "published") === "published")
      .slice(0, HOME_SCRIPT_LIMIT)
      // level and tags: only pages of an older frontend version that are still open show them.
      .map(({ id, name, level, tags, text, image, art, bannerSize }) => ({
        id, name, level, tags, text, image, ...(art ? { art } : {}), ...(bannerSize ? { bannerSize } : {}),
      })),
    // Saved games keep the name a script had: the home page looks up here what it is called now, without the collection.
    // A Chinese `en` that is not the name is the one from before (TEMPLATES.md).
    renamedScripts: (data.scripts || [])
      .filter(({ name, en }) => en && en !== name && !/[a-z]/i.test(en))
      .map(({ id, name, en }) => ({ id, name, en })),
    counts: {
      scripts: (data.scripts || []).length,
      roles: (data.roles || []).length,
      jinxes: (data.jinxes || []).length,
      terms: (data.terms || []).length,
    },
  };
}

module.exports = {
  buildBootstrapData,
  buildHomeData,
  summarizeJinx,
  summarizeRole,
  summarizeScript,
  summarizeTerm,
};
