// The term replacements in terms.yaml rewrite old translations everywhere in the data. None of them may hit a
// character that exists: 「隐士 → 陌客」 made r186 隐士 a second 陌客, in the pages and in games.
const test = require("node:test");
const assert = require("node:assert/strict");

const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const { loadLibraryData } = require("../backend/data/library.js");

test("a character keeps the name its own file gives it", () => {
  const source = new Map(loadLibraryData().roles.map(({ id, name }) => [id, name]));
  const { roles } = getEncyclopediaData();
  assert.deepEqual(roles.filter(({ id, name }) => name !== source.get(id)).map(({ id, name }) => [id, source.get(id), name]), []);
  assert.deepEqual(["r186", "r016"].map((id) => roles.find((role) => role.id === id).name), ["隐士", "陌客"]);
});

test("the jinxes about 隐士 say 隐士", () => {
  const { jinxes } = getEncyclopediaData();
  for (const id of ["j039", "j040", "j285"]) {
    const jinx = jinxes.find((item) => item.id === id);
    assert.ok(JSON.stringify(jinx).includes("隐士"), id);
    assert.ok(!JSON.stringify(jinx).includes("陌客"), id);
  }
});
