// Runs the in-memory Supabase checks (friends, team lobby and game rooms) as part of npm run check.
// They need @electric-sql/pglite in tmp/social-test, kept out of package.json on purpose:
//   npm install --prefix tmp/social-test @electric-sql/pglite@0.6.3
// Without it the checks are skipped locally, but fail on CI, which installs it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pglite = path.join(root, "tmp", "social-test", "node_modules", "@electric-sql", "pglite");
const checks = ["scripts/check-player-social.mjs", "scripts/check-teams.mjs", "scripts/check-notes-rooms.js"];

if (!fs.existsSync(pglite)) {
  const hint = "缺少 tmp/social-test 里的 @electric-sql/pglite，先执行 npm install --prefix tmp/social-test @electric-sql/pglite@0.6.3";
  if (process.env.CI) {
    console.error(hint);
    process.exit(1);
  }
  console.warn("跳过数据库检查（好友、组队、多人房间）：" + hint);
  process.exit(0);
}

for (const check of checks) {
  const result = spawnSync(process.execPath, [check], { cwd: root, stdio: "inherit" });
  if (result.status !== 0) {
    console.error(check + " 未通过");
    process.exit(result.status || 1);
  }
}
