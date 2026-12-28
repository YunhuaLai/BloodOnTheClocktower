// 缺图清单（scripts/audit-missing-images.js）：列的正好是没有存进本站的，写的名字放进原图文件夹后生成脚本认得。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SCRIPT_ART_DIRECTORY, SCRIPT_ART_KINDS } = require("../backend/data/image-assets");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const { ORIGINAL_NAMES, findMissingImages, renderReport } = require("../scripts/audit-missing-images");

const data = getEncyclopediaData();
const published = data.scripts.filter(({ status }) => status === "published");

test("the four pictures have the names generate-script-art.py looks for", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../scripts/generate-script-art.py"), "utf8");
  const kinds = Object.fromEntries([...source.matchAll(/"(\d-[^"]+)": \[\("([a-z]+)"/g)].map(([, name, kind]) => [kind, name]));
  assert.deepEqual(ORIGINAL_NAMES, kinds);
  assert.deepEqual(Object.keys(ORIGINAL_NAMES).sort(), [...SCRIPT_ART_KINDS].sort());
});

test("what is stored and what is listed make up every picture of the published scripts, and every role in them", () => {
  const { scripts, roles, publishedScriptCount, publishedRoleCount } = findMissingImages(data);
  assert.equal(publishedScriptCount, published.length);
  const stored = published.flatMap(({ id }) => SCRIPT_ART_KINDS.filter((kind) => fs.existsSync(path.join(SCRIPT_ART_DIRECTORY, `${id}-${kind}.webp`))));
  assert.equal(stored.length + scripts.flatMap(({ missing }) => missing).length, published.length * SCRIPT_ART_KINDS.length);

  const used = new Set(published.flatMap((script) => [...script.roleIds, ...(script.travellerIds || []), ...(script.fabledIds || []), ...(script.tokenIds || [])]));
  assert.equal(publishedRoleCount, used.size);
  const withIcon = data.roles.filter(({ id, hasIcon }) => used.has(id) && hasIcon).map(({ id }) => id);
  assert.deepEqual([...withIcon, ...roles.map(({ id }) => id)].sort(), [...used].sort());
});

test("a file name starts with the number, has nothing Windows refuses, and says where the role is played and came from", () => {
  const role = (id, fields) => ({ id, name: "甲", type: "townsfolk", ...fields });
  const script = (id, roleIds, fields) => ({ id, name: `板子${id}`, status: "published", roleIds, ...fields });
  const missing = findMissingImages({
    scripts: [script("s001", ["r001", "r162"], { art: [...SCRIPT_ART_KINDS] }), script("s044", ["r162"], { art: ["title"] }), script("s046", ["r003"], { status: "draft" })],
    roles: [role("r001", { hasIcon: true }), role("r162", { image: "/assets/clock-tower-night.jpg" }), role("r003")],
  });
  assert.deepEqual(missing.scripts, [{ id: "s044", folder: "s044-双重人格v1.2.2", missing: ["2-封面", "3-内容", "4-横幅"] }]);
  assert.deepEqual(missing.roles, [{ id: "r162", file: "r162-盲眼骑士.png", type: "镇民", scripts: ["s001 板子s001", "s044 板子s044"], source: "" }]);
  assert.match(renderReport(missing), /\| `r162-盲眼骑士\.png` \| 镇民 \| s001 板子s001、s044 板子s044 \| 没有记 \|/);
  for (const { file } of findMissingImages(data).roles) assert.match(file, /^r\d+-[^<>:"/\\|?*]+\.png$/);
});
