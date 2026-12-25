// 前端报错的表和函数（supabase/migrations/20261229000000_client_errors.sql）：没登录也能报、谁都读不到，长度和格式、同一条只累加、
// 每小时上限、过期清理、重复执行，前端发出来的都收得下，和 docs/client-errors.md 里的语句。只用内存数据库。由 npm run db:check
// 执行，也可以单独运行：
//   node scripts/check-client-errors.mjs [另一份迁移文件]
// 带上文件时用它代替仓库里的那份迁移，用来确认改坏之后这里会失败。
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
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

  async "too long or of another shape: dropped as a whole, without an error"() {
    const frame = "scripts/a.js:1:1";
    const most = { version: "", path: "/terms/" + "a".repeat(20), name: "E".repeat(35) + "Error", message: "长".repeat(200),
      stack: ("scripts/" + "a".repeat(63) + ".js:1:1\n").repeat(7) + frame, agent: "x".repeat(300) };
    await report(most);
    for (const path of ["not-found", "/", "/notes", "/roles/r001", "/scripts/*"]) await report(sample({ path }));
    assert.equal((await rows()).length, 6);
    const [longest] = await admin("select * from public.client_errors where version = ''");
    assert.deepEqual({ ...longest, ...most }, longest, "kept as sent");

    const wrong = {
      version: ["0123", "g".repeat(16), "0".repeat(17), "0".repeat(16) + "\n", "张三"],
      path: ["", "notes", "/notes?share=TOKEN", "/notes#room-TEST", "/notes/TOKEN", "/notes%3Fshare=TOKEN", "/roles/r001?x=1", "/roles/r001/x", "/roles/张三",
        "/roles/" + "a".repeat(21), "/x\n/y", "https://botc.example/notes", "/scripts/a@b.co"],
      name: [null, "", "Alice", "张三Error", "Type Error", "TypeError\n", "E".repeat(36) + "Error", { a: 1 }],
      message: [null, "", "m".repeat(201), "<b>x</b>", "see https://botc.example", "at /notes?share=TOKEN", "at #room-TEST", "x?"],
      stack: [null, "", [frame], "https://botc.example/" + frame, "scripts/a.js?share=TOKEN:1:1", "scripts/a.js#room-TEST:1:1", frame + "\n", "x\n" + frame, frame + "\n张三",
        frame + " Alice", "at " + frame, "scripts/a.js:1", "scripts/a.js:12345678:1", (frame + "\n").repeat(8) + frame, `scripts/${"a".repeat(600)}.js:1:1`],
      agent: ["x".repeat(301), "张三", "a\nb"],
    };
    for (const [key, values] of Object.entries(wrong)) {
      for (const value of values) assert.ok(!await report(sample({ [key]: value, message: "only here", ...(key === "message" ? { message: value } : {}) })), key);
    }
    for (const value of [null, "x", 7, [], [sample()], {}]) assert.ok(!await report(value));
    assert.equal((await rows()).length, 6, JSON.stringify((await rows()).map((row) => ({ ...row, digest: 0 }))));
  },

  async "what the page sends is accepted"() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-client-errors-"));
    try {
      fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
      for (const file of ["error-report.js", "cloud-config.js", "page-routes.js"]) fs.copyFileSync("frontend/scripts/" + file, path.join(directory, file));
      const { describeError } = await import(pathToFileURL(path.join(directory, "error-report.js")).href);
      const { DETAIL_KINDS, PAGE_ROUTES } = await import(pathToFileURL(path.join(directory, "page-routes.js")).href);
      const origin = "https://botc.example";
      const version = "0123456789abcdef";
      const agent = "浏览器 (iPhone) " + "x".repeat(400);
      const accepted = async (event, pathname, expected = {}) => {
        await admin("delete from public.client_errors"); // 不碰到每小时的上限
        const sent = describeError(event, { origin, pathname, version, agent });
        assert.deepEqual({ ...sent, ...expected }, sent ?? "not sent", JSON.stringify(sent));
        await report(sent);
        const [row] = await rows();
        assert.deepEqual({ ...row, ...sent }, row ?? "refused", JSON.stringify(sent));
      };
      const cases = [
        ["/notes", "TypeError", "Cannot read properties of undefined (reading 'seat')"], ["/", "TypeError", "a?.b is not a function"],
        ["/roles/r001", "TypeError", "x.y is not a function. (In 'x.y(1)', 'x.y' is undefined)"], ["/roles/张三", "SyntaxError", '"张三" is not valid JSON'],
        ["/terms/other-night", "QuotaExceededError", "The quota has been exceeded."], ["/x/y", "Error", "张三 <b> https://x/?a#b"],
        ["/scripts/s920", "SyntaxError", "Failed to execute 'querySelector' on 'Document': '#room-x' is not a valid selector."],
      ];
      for (const [pathname, name, message] of cases) {
        const stack = `at f (${origin}/v/${version}/scripts/notes/notes-render.js:12:34)\n`.repeat(12);
        await accepted({ type: "error", error: { name, message, stack } }, pathname);
      }

      // 页面表里的每一页：以后加的页面，名字是数据库不收的样子（比如带数字）时在这里就会失败，要先加一份迁移。
      const caught = (message, name = "Error") => ({ type: "caught", error: { name, message }, caughtAt: `at f (${origin}/v/${version}/scripts/router.js:12:34)` });
      const pages = [...PAGE_ROUTES.map((route) => route.path), ...DETAIL_KINDS.map((kind) => `/${kind}/r1`)];
      assert.ok(pages.length > DETAIL_KINDS.length);
      for (const pathname of pages) await accepted(caught("Failed to fetch", "TypeError"), pathname, { path: pathname });

      // 接住的失败和没取到的脚本
      const worker = (reason) => `Failed to register a ServiceWorker for scope ('${origin}/') with script ('${origin}/sw.js'): ${reason}`;
      for (const message of [`Failed to fetch dynamically imported module: ${origin}/v/${version}/scripts/routes/notes.js`, "/api/catalog returned 503",
        "Analysis API returned 500", "Analysis worker failed", "Analysis worker timed out after 20000 ms", "Invalid game payload: players must be an array",
        "Unexpected token '?'", "Unexpected token '??='", "The requested module './a.js' does not provide an export named 'b'",
        worker("A bad HTTP response code (404) was received when fetching the script."), worker("The script has an unsupported MIME type ('text/html')."),
        worker("ServiceWorker script evaluation failed")]) await accepted(caught(message), "/notes");
      await accepted({ type: "error", target: { src: `${origin}/v/${version}/scripts/main.js` } }, "/",
        { stack: "scripts/main.js:0:0", message: "Failed to load a page script" });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  },

  async "the same error only counts up"() {
    await report(sample());
    await admin("update public.client_errors set first_seen = now() - interval '2 days', last_seen = now() - interval '2 days'");
    // 浏览器不同、堆栈后面几行不同，还是同一条
    await report(sample());
    await report(sample({ agent: "other", stack: "scripts/notes/a.js:12:3\nscripts/other.js:1:1" }), "authenticated");
    const [row, ...others] = await rows();
    assert.equal(others.length, 0);
    assert.equal(Number(row.times), 3);
    assert.deepEqual([row.agent, row.stack], [sample().agent, sample().stack], "the first example stays");
    assert.ok(Date.now() - row.last_seen < 60000 && Date.now() - row.first_seen > 86400000);
    for (const extra of [{ version: "f".repeat(16) }, { path: "/" }, { name: "RangeError" }, { message: "x" }, { stack: "scripts/notes/a.js:13:3" }]) {
      await report(sample(extra));
    }
    assert.equal((await rows()).length, 6);
  },

  async "one bug on many detail pages is one row"() {
    for (let index = 1; index <= 40; index += 1) await report(sample({ path: `/roles/r${index}` }));
    await report(sample({ path: "/roles/*" }));
    assert.deepEqual((await rows()).map((row) => [row.path, Number(row.times)]), [["/roles/r1", 41]], "with the first page as the example");
    // 别的种类、角色目录页、首页不算在一起
    for (const path of ["/scripts/s001", "/terms/day", "/roles", "/"]) await report(sample({ path }));
    assert.equal((await rows()).length, 5);
  },

  async "no more than 30 new rows an hour"() {
    for (let index = 0; index < 40; index += 1) await report(sample({ message: "m" + index }));
    assert.equal((await rows()).length, 30);
    // 满了以后，已有的照样累加
    await report(sample({ message: "m0" }));
    assert.equal(Number((await admin("select times from public.client_errors where message = 'm0'"))[0].times), 2);
    assert.equal((await rows()).length, 30);
    await admin("update public.client_errors set first_seen = now() - interval '59 minutes'");
    await report(sample({ message: "m41" }));
    assert.equal((await rows()).length, 30, "a whole hour");
    await admin("update public.client_errors set first_seen = now() - interval '61 minutes' where message in ('m1','m2')");
    for (let index = 50; index < 55; index += 1) await report(sample({ message: "m" + index }));
    assert.equal((await rows()).length, 32);
  },

  async "rows go 30 days after they first came, reported again or not"() {
    for (const message of ["old", "recent", "back"]) await report(sample({ message }));
    await admin("update public.client_errors set first_seen = now() - interval '31 days', last_seen = now() where message <> 'recent'");
    await admin("update public.client_errors set first_seen = now() - interval '29 days', last_seen = now() - interval '29 days' where message = 'recent'");
    await report(sample({ message: "back" })); // 累加的那条路也会清理；到期以后又出现的算新的一条
    assert.deepEqual((await rows()).map(({ message, times }) => [message, Number(times)]), [["recent", 1], ["back", 1]]);

    // 有人每个月把旧的全部重报一遍，再写满新的：留不住旧行，表也不会越来越大
    await admin("delete from public.client_errors");
    const kept = [];
    for (let round = 0; round < 12; round += 1) {
      await admin("update public.client_errors set first_seen = first_seen - interval '16 days', last_seen = last_seen - interval '16 days'");
      for (let index = 0; index < round * 30; index += 30) await report(sample({ message: `r${index / 30}` }));
      for (let index = 0; index < 30; index += 1) await report(sample({ message: index ? `r${round} ${index}` : `r${round}` }));
      kept.push((await rows()).length);
    }
    assert.ok(Math.max(...kept) <= 60, "no more than two rounds fit into 30 days: " + kept);
    assert.equal((await admin("select count(*)::int n from public.client_errors where first_seen < now() - interval '30 days'"))[0].n, 0);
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
    await db.exec(sqlOf("clear"));
    assert.equal((await rows()).length, 0);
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
