// Run after npm run build. Only copy runtime files into a fresh CLI upload directory.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
fs.mkdirSync(path.join(root, "tmp"), { recursive: true });
const stage = fs.mkdtempSync(path.join(root, "tmp", "vercel-release-"));

function copy(source, destination = source) {
  fs.cpSync(path.join(root, source), path.join(stage, destination), { recursive: true });
}
for (const file of ["package.json", "package-lock.json", "scripts/build-vercel.js",
  "api/index.js", ".vercel/project.json"]) copy(file);
for (const dir of ["backend", "backend/data"]) {
  for (const file of fs.readdirSync(path.join(root, dir))) {
    if (file.endsWith(".js")) copy(path.join(dir, file));
  }
}
for (const name of ["home", "catalog", "details", "bootstrap", "encyclopedia", "manifest"]) {
  copy(`dist/data/${name}.json`, `catalog/${name}.json`);
}
fs.cpSync(path.join(root, "frontend"), path.join(stage, "frontend"), {
  recursive: true,
  filter: file => !/^\.|\.local$|\.pem$/i.test(path.basename(file)),
});
const config = require("../vercel.json");
config.buildCommand = "mkdir -p dist && cp -r catalog dist/data && node scripts/build-vercel.js";
fs.writeFileSync(path.join(stage, "vercel.json"), JSON.stringify(config, null, 2));
console.log(stage);
