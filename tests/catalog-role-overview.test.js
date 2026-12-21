const test = require("node:test");
const assert = require("node:assert/strict");
const { augmentEncyclopedia } = require("../backend/data/catalog");

function overviewFor(scriptCount) {
  const scripts = Array.from({ length: scriptCount }, (_, index) => ({
    id: `s${index + 1}`,
    name: `板子${index + 1}`,
    roleIds: ["r1"],
  }));
  const data = augmentEncyclopedia({
    scripts,
    roles: [{ id: "r1", name: "占卜师", type: "townsfolk", ability: "每个夜晚，你要选择两名玩家。" }],
  });
  return data.roles[0].detail.overview;
}

test("a role in many scripts names two of them and counts the rest", () => {
  const overview = overviewFor(40);
  assert.equal(overview, "占卜师是《板子1》《板子2》等 40 个板子中的镇民。");
});

test("a role in one or two scripts names them all", () => {
  assert.equal(overviewFor(1), "占卜师是《板子1》中的镇民。");
  assert.equal(overviewFor(2), "占卜师是《板子1》《板子2》中的镇民。");
});

test("a role in no script and without a summary never prints undefined", () => {
  const overview = overviewFor(0);
  assert.equal(overview, "占卜师是镇民。");
  assert.ok(!overview.includes("undefined"));
});
