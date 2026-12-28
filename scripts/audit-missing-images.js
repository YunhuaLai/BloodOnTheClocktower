// 只读：列出已上架板子还缺哪几张大图、用到的角色里谁还没有图标，每一项写着下载后该叫什么名字。
//
//   node scripts/audit-missing-images.js                  打印清单，并存成 tmp/missing-images.md
//   node scripts/audit-missing-images.js --out=<文件>     存到别处
//
// 有没有图按 frontend/assets/ 里的文件算。名字和 YAML 的文件名一样（s027-群星弑元、r162-盲眼骑士）：
// generate-script-art.py 和 generate-role-icons.py 认开头的编号，后面的名字给人看。

const fs = require("node:fs");
const path = require("node:path");
const { augmentEncyclopedia } = require("../backend/data/catalog");
const { isRemoteImage } = require("../backend/data/image-assets");
const { loadLibraryData } = require("../backend/data/library");
const { ROLES_DIR, ROOT_DIR, SCRIPTS_DIR } = require("./lib/library-io");
const { getPublishedRoleScripts, getPublishedScripts } = require("./lib/published-items");

const DEFAULT_OUTPUT = path.join(ROOT_DIR, "tmp", "missing-images.md");

// 种类（资料里的 art）-> 原图的文件名，和 generate-script-art.py 的 KINDS 一样，由 tests/missing-images.test.js 对照。
const ORIGINAL_NAMES = { title: "1-剧名", cover: "2-封面", sheet: "3-内容", banner: "4-横幅" };

const TYPE_LABELS = { townsfolk: "镇民", outsider: "外来者", minion: "爪牙", demon: "恶魔", fabled: "传奇角色", token: "标记" };
const getTypeLabel = (type) => TYPE_LABELS[type] || (/^travell?er/.test(type) ? "旅行者" : type || "");

/** 编号 -> YAML 的文件名（不带扩展名）。名字里 Windows 不许用的字，在那里已经去掉了。 */
function readFileNames(directory) {
  const names = fs.readdirSync(directory).filter((name) => name.endsWith(".yaml")).map((name) => path.parse(name).name);
  return new Map(names.map((name) => [name.split("-", 1)[0], name]));
}

/** data：augmentEncyclopedia 之后的资料。 */
function findMissingImages(data) {
  const scriptNames = readFileNames(SCRIPTS_DIR);
  const roleNames = readFileNames(ROLES_DIR);
  const scriptsByRole = getPublishedRoleScripts(data);
  const published = getPublishedScripts(data);

  const scripts = published
    .map((script) => ({
      id: script.id,
      folder: scriptNames.get(script.id) || script.id,
      missing: Object.keys(ORIGINAL_NAMES).filter((kind) => !script.art?.includes(kind)).map((kind) => ORIGINAL_NAMES[kind]),
    }))
    .filter(({ missing }) => missing.length);

  const roles = data.roles
    .filter((role) => scriptsByRole.has(role.id) && !role.hasIcon)
    .map((role) => ({
      id: role.id,
      file: `${roleNames.get(role.id) || role.id}.png`,
      type: getTypeLabel(role.type),
      scripts: scriptsByRole.get(role.id).map(({ id, name }) => `${id} ${name}`),
      // 别的写法（空着、借用本站的一张照片）说不出原图在哪。
      source: isRemoteImage(role.image) ? String(role.image).trim() : "",
    }))
    // 同一个板子的排在一起，好对着一张角色表找。
    .sort((left, right) => left.scripts[0].localeCompare(right.scripts[0], "en") || left.id.localeCompare(right.id, "en", { numeric: true }));

  return { publishedScriptCount: published.length, publishedRoleCount: scriptsByRole.size, scripts, roles };
}

function renderReport({ publishedScriptCount, publishedRoleCount, scripts, roles }) {
  const cell = (text) => String(text).replaceAll("|", "\\|");
  const noSource = roles.filter(({ source }) => !source).length;
  return [
    "# 缺图清单",
    "",
    "下载后按这里的名字放好，再按 `scripts/README.md` 的「拿到新图以后怎么加」生成。",
    "",
    `## 板子大图：${publishedScriptCount} 个已上架板子里 ${scripts.length} 个不全`,
    "",
    "每个板子一个文件夹，放在 `板子大图` 里；图片 `.png`、`.jpg` 或 `.webp` 都行。",
    "",
    "| 文件夹 | 缺哪几张 |",
    "| --- | --- |",
    ...scripts.map(({ folder, missing }) => `| \`${cell(folder)}\` | ${missing.map((name) => `\`${name}\``).join("、")} |`),
    "",
    `## 角色图标：已上架板子用到的 ${publishedRoleCount} 个角色里 ${roles.length} 个没有`,
    "",
    `放在 \`角色\` 里，要透明底。同一个板子的排在一起。原图网址是 YAML 里记着的，可能已经失效；${noSource} 个没有记。`,
    "",
    "| 文件名 | 类型 | 在哪些已上架板子里 | 原图网址 |",
    "| --- | --- | --- | --- |",
    ...roles.map((role) => `| \`${cell(role.file)}\` | ${role.type} | ${cell(role.scripts.join("、"))} | ${cell(role.source || "没有记")} |`),
    "",
  ].join("\n");
}

function main() {
  const [option = "", ...rest] = process.argv.slice(2);
  const output = option.startsWith("--out=") ? option.slice("--out=".length) : "";
  if (rest.length || (option && !output)) {
    console.error("只认 --out=<文件>");
    process.exitCode = 1;
    return;
  }
  const file = path.resolve(output || DEFAULT_OUTPUT);
  const report = renderReport(findMissingImages(augmentEncyclopedia(loadLibraryData())));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, report, "utf8");
  console.log(report);
  console.log(`存到了 ${file}`);
}

if (require.main === module) {
  main();
}

module.exports = { ORIGINAL_NAMES, findMissingImages, renderReport };
