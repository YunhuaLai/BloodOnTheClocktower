const test = require("node:test");
const assert = require("node:assert/strict");
const { buildBootstrapData, buildHomeData } = require("../backend/data/catalog-summaries");

const data = {
  rules: [{ id: "rule-1", title: "规则", text: "说明" }],
  scripts: [{ id: "s1", name: "剧本", detail: { hidden: true } }],
  roles: [{ id: "r1", name: "角色", type: "townsfolk", detail: { hidden: true } }],
  jinxes: [{ id: "j1", name: "相克", rule: "规则" }],
  terms: [{ id: "t1", name: "术语", category: "状态", detail: { hidden: true } }],
};

test("home data contains only rules, collection counts, the first three published boards and the former names of boards", () => {
  const board = (id, more = {}) => ({ id, name: `剧本 ${id}`, level: "入门", tags: ["低混乱"], text: "一句介绍。", image: `/${id}.jpg`, detail: { hidden: true }, ...more });
  const shown = (id) => ({ id, name: `剧本 ${id}`, level: "入门", tags: ["低混乱"], text: "一句介绍。", image: `/${id}.jpg` });
  const scripts = [board("s1"), board("s2", { status: "draft" }), board("s3", { status: "published" }), board("s4", { en: "Board Four" }),
    board("s5", { name: "新名", en: "新名", formerNames: ["旧名"] }), board("s6", { name: "没改过", en: "没改过" })];
  assert.deepEqual(buildHomeData({ ...data, scripts }), {
    rules: data.rules,
    homeScripts: ["s1", "s3", "s4"].map(shown),
    renamedScripts: [{ id: "s5", name: "新名", formerNames: ["旧名"] }],
    counts: { scripts: 6, roles: 1, jinxes: 1, terms: 1 },
  });
});

test("bootstrap data removes heavy detail fields", () => {
  const bootstrap = buildBootstrapData(data);
  assert.equal(bootstrap.scripts[0].detail, undefined);
  assert.equal(bootstrap.roles[0].detail, undefined);
  assert.equal(bootstrap.terms[0].detail, undefined);
  assert.equal(bootstrap.jinxes[0].rule, "规则");
});
