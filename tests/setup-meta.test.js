const test = require("node:test");
const assert = require("node:assert/strict");

const { inferSetupMeta } = require("../scripts/manage-official-json");
const { ROLES_DIR, readYamlCollection } = require("../scripts/lib/library-io");

const outsiderRange = (ability) =>
  inferSetupMeta({ name: "测试角色", ability }, "minion").configurationAdjustments.map(({ min, max }) => [min, max]);

test("outsider adjustments read every way of writing two amounts", () => {
  assert.deepEqual(outsiderRange("能力。[+2外来者]"), [[2, 2]]);
  assert.deepEqual(outsiderRange("能力。[+0~2外来者]"), [[0, 2]]);
  assert.deepEqual(outsiderRange("能力。[+1或-1外来者]"), [[1, -1]]);
  assert.deepEqual(outsiderRange("能力。[+1/-1外来者]"), [[1, -1]]);
  assert.deepEqual(outsiderRange("能力。[+0/1外来者，爪牙们决定你是谁]"), [[0, 1]]);
  assert.deepEqual(outsiderRange("能力。[提线木偶会与恶魔邻座]"), []);
});

test("roles that write the two amounts with a slash carry both", () => {
  const roles = new Map(readYamlCollection(ROLES_DIR).map(({ data }) => [data.id, data]));
  for (const [id, min, max] of [["r517", 0, 1], ["r3964", 0, 1], ["r646", 1, -1]]) {
    const role = roles.get(id);
    assert.deepEqual(role.setupMeta, inferSetupMeta(role, role.type), id);
    assert.deepEqual(role.setupMeta.configurationAdjustments.map((item) => [item.min, item.max]), [[min, max]], id);
  }
});

test("史莱姆 is handed out as another outsider and does not change the outsider count", () => {
  const role = readYamlCollection(ROLES_DIR).map(({ data }) => data).find(({ id }) => id === "r253");
  assert.equal(role.setupMeta.randomAssignable, false);
  assert.equal(role.setupMeta.identityOverlay.enabled, true);
  assert.deepEqual(role.setupMeta.identityOverlay.shownRoleTypes, ["outsider"]);
  assert.deepEqual(role.setupMeta.configurationAdjustments, []);
});
