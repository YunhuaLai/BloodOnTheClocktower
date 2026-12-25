// 前端报错的表和函数（supabase/migrations/20261229000000_client_errors.sql）：没登录也能报、谁都读不到，限长、同一条只累加、
// 每小时上限、过期清理、重复执行和 docs/client-errors.md 里的语句。只用内存数据库。由 npm run db:check 执行，也可以单独运行：
//   node scripts/check-client-errors.mjs [另一份迁移文件]
// 带上文件时用它代替仓库里的那份迁移，用来确认改坏之后这里会失败。
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire(new URL("../tmp/social-test/package.json", import.meta.url));
const { PGlite } = require("@electric-sql/pglite");
const db = new PGlite();
const migration = fs.readFileSync(process.argv[2] || "supabase/migrations/20261229000000_client_errors.sql", "utf8");
const docs = fs.readFileSync("docs/client-errors.md", "utf8");
const sqlOf = (name) => docs.match(new RegExp(`<!-- ${name}:client_errors -->\\s*\`\`\`sql\\r?\\n([\\s\\S]*?)\`\`\``))[1];

const admin = async (sql, args) => { await db.exec("reset role"); return (await db.query(sql, args)).rows; };
const rows = () => admin("select * from public.client_errors order by first_seen, digest");
/** 以某个角色报一条。返回函数的回答，永远是空的。 */
async function report(value, role = "anon") {
  await db.exec(`reset role; set role ${role}`);
  return (await db.query("select public.report_client_error($1) as answer", [value === null ? null : JSON.stringify(value)])).rows[0].answer;
}
const sample = (extra = {}) => ({
  version: "0123456789abcdef", path: "/notes", name: "TypeError", message: "Cannot read properties of undefined (reading 'seat')",
  stack: "scripts/notes/a.js:12:3\nscripts/router.js:300:5", agent: "Mozilla/5.0 (iPhone)", ...extra,
});

const checks = {
  async "anyone may report, nobody may read"() {
    for (const role of ["anon", "authenticated"]) {
      assert.ok(!await report(sample({ path: "/" + role }), role), "says nothing");
      for (const sql of ["select * from public.client_errors", "select count(*) from public.client_errors", "delete from public.client_errors",
        "update public.client_errors set times = 0", "insert into public.client_errors(digest) values ('x')"]) {
        await assert.rejects(db.query(sql), { code: "42501" }, `${role}: ${sql}`);
      }
    }
    assert.equal((await rows()).length, 2);
    const [{ secured, policies }] = await admin(`select c.relrowsecurity secured, (select count(*)::int from pg_policy p where p.polrelid = c.oid) policies
      from pg_class c where c.oid = 'public.client_errors'::regclass`);
    assert.deepEqual([secured, policies], [true, 0]);
    const [fn] = await admin("select prosecdef definer, proconfig config from pg_proc where proname = 'report_client_error'");
    assert.deepEqual(fn, { definer: true, config: ['search_path=""'] });
  },

  async "only the listed fields are kept"() {
    await report(sample({ email: "a@b.c", game: { players: ["甲"] }, user_id: "u", ip: "1.2.3.4" }));
    const [row] = await rows();
    assert.deepEqual(Object.keys(row).sort(), ["agent", "digest", "first_seen", "last_seen", "message", "name", "path", "stack", "times", "version"]);
    assert.deepEqual({ ...sample(), ...row, digest: 0, first_seen: 0, last_seen: 0 },
      { ...sample(), times: 1, digest: 0, first_seen: 0, last_seen: 0 });
    assert.ok(!/a@b\.c|甲|1\.2\.3\.4/.test(JSON.stringify(row)));
  },

  async "every field has a length limit"() {
    const long = "长".repeat(5000);
    await report({ version: long, path: long, name: long, message: long, stack: long, agent: long });
    const [row] = await rows();
    assert.deepEqual(["version", "path", "name", "message", "stack", "agent"].map((key) => row[key].length), [16, 80, 40, 200, 600, 300]);
  },

  async "the same error only counts up"() {
    await report(sample());
    await admin("update public.client_errors set first_seen = now() - interval '2 days', last_seen = now() - interval '2 days'");
    // 浏览器不同、堆栈后面几行不同，还是同一条
    await report(sample({ agent: "other", stack: "scripts/notes/a.js:12:3\nscripts/other.js:1:1" }), "authenticated");
    await report(sample());
    const [row, ...others] = await rows();
    assert.equal(others.length, 0);
    assert.equal(Number(row.times), 3);
    assert.equal(row.agent, sample().agent);
    assert.ok(Date.now() - row.last_seen < 60000 && Date.now() - row.first_seen > 86400000);
    for (const extra of [{ version: "f".repeat(16) }, { path: "/" }, { name: "RangeError" }, { message: "x" }, { stack: "scripts/notes/a.js:13:3" }]) {
      await report(sample(extra));
    }
    assert.equal((await rows()).length, 6);
  },

  async "no more than 30 new rows an hour"() {
    for (let index = 0; index < 40; index += 1) await report(sample({ message: "m" + index }));
    assert.equal((await rows()).length, 30);
    // 满了以后，已有的照样累加
    await report(sample({ message: "m0" }));
    assert.equal(Number((await admin("select times from public.client_errors where message = 'm0'"))[0].times), 2);
    assert.equal((await rows()).length, 30);
    await admin("update public.client_errors set first_seen = now() - interval '61 minutes' where message in ('m1','m2')");
    for (let index = 50; index < 55; index += 1) await report(sample({ message: "m" + index }));
    assert.equal((await rows()).length, 32);
  },

  async "rows go 30 days after they were last seen"() {
    for (const message of ["old", "recent", "back"]) await report(sample({ message }));
    await admin("update public.client_errors set first_seen = now() - interval '40 days', last_seen = now() - interval '31 days' where message <> 'recent'");
    await admin("update public.client_errors set first_seen = now() - interval '40 days', last_seen = now() - interval '29 days' where message = 'recent'");
    await report(sample({ message: "back" })); // 累加的那条路也会清理；过期以后又出现的算新的一条
    assert.deepEqual((await rows()).map(({ message, times }) => [message, Number(times)]), [["recent", 1], ["back", 1]]);
  },

  async "anything else is dropped without an error"() {
    for (const value of [null, "x", 7, [], [sample()], {}, sample({ name: null }), sample({ stack: "" }), sample({ stack: undefined })]) {
      assert.ok(!await report(value));
    }
    assert.equal((await rows()).length, 0);
    // 不是文字的字段也只当文字截短，缺的当空的
    await report({ name: { a: 1 }, stack: ["scripts/a.js:1:1"] });
    const [row] = await rows();
    assert.deepEqual([row.version, row.path, row.message, row.agent], ["", "", "", ""]);
  },

  async "the statements in docs/client-errors.md"() {
    await report(sample());
    const [seen] = await admin(sqlOf("recent"));
    assert.deepEqual([seen["页面"], seen["错误"], Number(seen["次数"])], ["/notes", "TypeError: " + sample().message, 1]);
    assert.deepEqual(await admin(sqlOf("ready")), [{ ready: true }]);
    await db.exec("reset role");
    await db.exec(sqlOf("off"));
    await assert.rejects(report(sample()), { code: "42883" });
    assert.deepEqual(await admin(sqlOf("ready")), [{ ready: false }]);
    assert.equal((await rows()).length, 1, "what was recorded stays");
    await db.exec(migration);
    await report(sample());
    assert.equal(Number((await rows())[0].times), 2);
    await db.exec("reset role");
    await db.exec(sqlOf("rollback"));
    assert.deepEqual(await admin("select to_regclass('public.client_errors') t, to_regproc('public.report_client_error') f"), [{ t: null, f: null }]);
    await db.exec(migration);
  },
};

let failed = 0;
try {
  // Supabase 默认把 public 里新建的表和函数都授权给这两个角色：迁移要自己收回。
  await db.exec(`create role anon; create role authenticated; grant usage on schema public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;`);
  await db.exec(migration);
  await db.exec(migration);
  for (const [name, check] of Object.entries(checks)) {
    try {
      await admin("delete from public.client_errors");
      await check();
    } catch (error) {
      failed += 1;
      console.error(`✗ ${name}\n  ${String(error.stack).split("\n").slice(0, 12).join("\n  ")}`);
    }
  }
} catch (error) {
  failed += 1;
  console.error("✗ setup\n ", error.message, String(error.stack).split("\n").slice(1, 4).join("\n"));
} finally {
  await db.close();
}
if (failed) process.exitCode = 1;
else console.log("Client errors OK");
