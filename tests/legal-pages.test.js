// 隐私政策和使用条款的文字要和代码、数据库对得上：保留多久、删除账号会不会连带删掉、界面上的按钮名、站内链接。
// 服务端直出、首页链接和站内跳转在 tests/pages.test.js。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const MIGRATIONS = path.join(ROOT, "supabase", "migrations");
const load = () => import("../frontend/scripts/legal-pages.js");
const toText = (html) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ");

test("只有这两页有正文，和路由表一致", async () => {
  const { buildLegalPage } = await load();
  const { LEGAL_PAGES, PAGE_ROUTES } = await import("../frontend/scripts/page-routes.js");
  assert.deepEqual(PAGE_ROUTES.map(({ page }) => page).filter(buildLegalPage), LEGAL_PAGES);
  for (const page of ["detail", "not-found", "constructor", "toString", "", undefined]) assert.equal(buildLegalPage(page), "");
});

test("隐私政策里的期限就是代码里的期限", async () => {
  const { buildLegalPage } = await load();
  const text = toText(buildLegalPage("privacy"));
  const migration = (name, pattern) => assert.match(read("supabase", "migrations", name), pattern, name);

  assert.match(text, /删除一局后，云端的内容再留 7 天/);
  migration("20261212000300_notes_tombstone_purge.sql", /p_older_than interval default interval '7 days'/);
  assert.match(read("frontend", "scripts", "notes", "notes-cloud.js"), /RETENTION_MS = 7 \* 24 \* 60 \* 60 \* 1000/);

  assert.match(text, /链接 30 天后失效/);
  migration("20261211000000_notes_shares.sql", /expires_at timestamptz not null default \(now\(\) \+ interval '30 days'\)/);
  assert.match(read("frontend", "scripts", "notes", "notes-share.js"), /SHARE_TTL_DAYS = 30;/);

  assert.match(text, /房间开了 24 小时后过期/);
  migration("20261213000100_notes_rooms.sql", /expires timestamptz not null default now\(\)\+interval '24 hours'/);

  assert.match(text, /组队通知满 60 天后，在你收到新通知时清掉/);
  migration("20261222000000_social_limits.sql", /m\.sent<now\(\)-interval '60 days'/);

  assert.match(text, /账号至少再保留 14 天/);
  migration("20261230000000_account_deletion.sql", /now\(\) at time zone 'utc' \+ interval '14 days'/);
  assert.match(read("frontend", "scripts", "notes", "notes-cloud-render.js"), /申请后至少再保留 14 天/);
  assert.match(text, /每个账号一天最多一次/);
  assert.match(read("frontend", "scripts", "notes", "notes-deleted-accounts.js"), /24 \* 60 \* 60 \* 1000/);

  assert.match(text, /不记对局内容、玩家名字、邮箱、账号和 IP 地址，保留 30 天/);
  migration("20261229000000_client_errors.sql", /first_seen < now\(\) - interval '30 days'/);
});

test("删除账号会连带删掉：迁移里每一处对账号的引用都是 on delete cascade", () => {
  let found = 0;
  for (const file of fs.readdirSync(MIGRATIONS)) {
    for (const [line] of read("supabase", "migrations", file).matchAll(/references\s+auth\.users.*/g)) {
      found += 1;
      assert.match(line, /^references\s+auth\.users(\s*\(id\))?\s+on delete cascade/, `${file}: ${line}`);
    }
  }
  assert.ok(found >= 15, String(found));
});

test("提到的按钮在界面上就叫这个名字", async () => {
  const { buildLegalPage } = await load();
  const names = new Set(["privacy", "terms-of-service"]
    .flatMap((page) => [...toText(buildLegalPage(page)).matchAll(/「([^」]+)」/g)].map((match) => match[1])));
  // 不是按钮的：网站名和导航。
  for (const name of ["血染钟楼对局房间", "我的"]) assert.ok(names.delete(name), name);
  const screens = ["notes/notes-cloud-render.js", "notes/notes-share-manage.js", "notes/notes-game-menu.js", "profile/storage.js"]
    .map((file) => read("frontend", "scripts", ...file.split("/"))).join("\n");
  assert.ok(names.size >= 9, [...names].join(" "));
  for (const name of names) assert.ok(screens.includes(name), name);
});

test("站内链接打得开，跳到的那一段在；外部链接都是 https，新窗口打开", async () => {
  const { buildLegalPage } = await load();
  const { matchRoute } = await import("../frontend/scripts/page-routes.js");
  const { PROFILE_SCREENS } = await import("../frontend/scripts/profile/screens.js");
  for (const page of ["privacy", "terms-of-service"]) {
    const html = buildLegalPage(page);
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    assert.equal(new Set(ids).size, ids.length, "编号不重复");
    for (const [, href, rest] of html.matchAll(/<a href="([^"]*)"([^>]*)>/g)) {
      if (!href.startsWith("/")) {
        assert.match(href, /^https:\/\//);
        assert.equal(rest, ' target="_blank" rel="noreferrer"', href);
        continue;
      }
      assert.equal(rest, " data-link", href);
      const [pathname, hash] = href.split("#");
      const target = matchRoute(pathname).page;
      assert.notEqual(target, "not-found", href);
      // 「我的」下面的几屏是按井号画出来的（profile/screens.js），别的都是页面里的一段。
      if (hash) assert.ok(target === "profile" ? PROFILE_SCREENS.has(hash) : buildLegalPage(target).includes(` id="${hash}"`), href);
    }
    assert.doesNotMatch(html, /mailto:|[\w.]+@[\w.]+/, "不公开邮箱");
  }
});

test("每一节一行，点开看正文：编号写在收起来的那一块里，浏览器跳过去时会展开；先说重点和使用条款一直露着", async () => {
  const { buildLegalPage } = await load();
  const folded = (html) => [...html.matchAll(/<details( open)?>\s*<summary><h2>([^<]+)<\/h2>[\s\S]*?<\/summary>\s*<div id="([^"]+)">/g)];
  const privacy = buildLegalPage("privacy");
  assert.deepEqual(folded(privacy).map(([, open, title, id]) => [Boolean(open), title, id]), [
    [false, "不登录时", "local"], [false, "登录", "account"], [false, "登录后存在云端的内容", "cloud"], [false, "多人房间", "rooms"],
    [false, "推理和报错", "other"], [false, "站长能看到什么", "owner"], [false, "用到的其他服务", "services"], [false, "怎么删除", "delete"],
    [false, "修改和联系", "changes"],
  ]);
  assert.match(privacy, /<section class="legal-summary">\s*<h2 id="summary">先说重点<\/h2>/);
  assert.ok(privacy.indexOf(' id="delete-account"') > privacy.indexOf('<div id="delete">'), "在「怎么删除」里面");
  const terms = folded(buildLegalPage("terms-of-service"));
  assert.deepEqual(terms.map(([, , , id]) => id), ["unofficial", "reference", "content", "abuse", "service", "privacy", "changes"]);
  assert.ok(terms.every(([, open]) => open));
});
