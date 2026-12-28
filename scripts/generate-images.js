// 拿到新图以后一次做完：板子大图、角色图标（大小两张）、板子配图的小图，再重新构建资料。
//
//   node scripts/generate-images.js --source=<目录>            只看：还有哪些没做
//   node scripts/generate-images.js --source=<目录> --write    写入 frontend/assets/，再构建
//
// <目录> 里是 板子大图/ 和 角色/ 两个文件夹，缺一个就只做另一个。已经有的不重做：换了原图的，用 generate-script-art.py 和
// generate-role-icons.py 的 --force --id=<编号> 一张张来。要有 Python 的 Pillow。

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const FOLDERS = [
  ["板子大图", "generate-script-art.py"],
  ["角色", "generate-role-icons.py"],
];

function run(title, command, args) {
  console.log(`\n== ${title}`);
  const { error, status } = spawnSync(command, args, { cwd: path.resolve(__dirname, ".."), stdio: "inherit" });
  if (error) {
    console.error(error.code === "ENOENT" ? `找不到 ${command}` : error.message);
  }
  return status === 0;
}

function main() {
  const args = process.argv.slice(2);
  const source = args.find((arg) => arg.startsWith("--source="))?.slice("--source=".length);
  const write = args.includes("--write");
  const unknown = args.filter((arg) => arg !== "--write" && !arg.startsWith("--source="));
  if (unknown.length || !source) {
    console.error(unknown.length ? `不认识的参数：${unknown.join(" ")}` : "要写原图在哪：--source=<目录>");
    process.exit(1);
  }

  const folders = FOLDERS.map(([name, script]) => ({ name, script, folder: path.resolve(source, name) })).filter(({ folder }) => fs.existsSync(folder));
  if (!folders.length) {
    console.error(`${path.resolve(source)} 里没有「${FOLDERS.map(([name]) => name).join("」或「")}」文件夹`);
    process.exit(1);
  }

  const flags = write ? ["--write"] : [];
  const python = (script, ...rest) => ["python", ["-X", "utf8", path.join(__dirname, script), ...rest, ...flags]];
  const results = [
    ...folders.map(({ name, script, folder }) => run(name, ...python(script, `--source=${folder}`))),
    run("板子配图的小图", ...python("generate-script-thumbs.py")),
    ...(write ? [run("构建资料", process.execPath, [path.join(__dirname, "build-library-data.js")])] : []),
  ];

  const done = results.every(Boolean);
  if (write) {
    console.log(done ? "\n都做完了。还缺哪些：npm run images:audit" : "\n有没做成的，见上面。");
  }
  process.exitCode = done ? 0 : 1;
}

main();
