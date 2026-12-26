// Runs the in-memory Supabase checks (friends, team lobby, game rooms, client errors and account deletion) as part of npm run check.
// They need @electric-sql/pglite in tmp/social-test, kept out of package.json on purpose:
//   npm install --prefix tmp/social-test @electric-sql/pglite@0.6.3
// Without it the checks are skipped locally, but fail on CI, which installs it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pglite = path.join(root, "tmp", "social-test", "node_modules", "@electric-sql", "pglite");
const checks = ["scripts/check-player-social.mjs", "scripts/check-teams.mjs", "scripts/check-notes-rooms.js", "scripts/check-room-seats.mjs",
  "scripts/check-room-letters.mjs", "scripts/check-room-tells.mjs", "scripts/check-room-votes.mjs", "scripts/check-room-push.mjs", "scripts/check-client-errors.mjs",
  "scripts/check-account-deletion.mjs"];

if (!fs.existsSync(pglite)) {
  const hint = "缺少 tmp/social-test 里的 @electric-sql/pglite，先执行 npm install --prefix tmp/social-test @electric-sql/pglite@0.6.3";
  if (process.env.CI) {
    console.error(hint);
    process.exit(1);
  }
  console.warn("跳过数据库检查（好友、组队、多人房间、前端报错、删除账号）：" + hint);
  process.exit(0);
}

// Each check has a database of its own, so they run side by side; the output of each stays together.
await Promise.all(checks.map((check) => new Promise((resolve) => {
  const child = spawn(process.execPath, [check], { cwd: root });
  const output = [];
  child.stdout.on("data", (data) => output.push(data));
  child.stderr.on("data", (data) => output.push(data));
  child.on("error", (error) => output.push(Buffer.from(String(error))));
  child.on("close", (status) => {
    process.stdout.write(Buffer.concat(output));
    if (status !== 0) {
      console.error(check + " 未通过");
      process.exitCode = 1;
    }
    resolve();
  });
})));
