const assert = require("node:assert/strict");
const { chromium, devices } = require("playwright-core");
const { once } = require("node:events");
// Test accounts use a local Playwright route fixture. Cloud requests never leave the context.
const { server } = require("../backend/server.js");

const accountA = "00000000-0000-4000-8000-000000000001";
const accountB = "00000000-0000-4000-8000-000000000002";
const cloudId = "game-conflict";
const retiredId = "game-retired";
const now = new Date().toISOString();
const titles = {
  guest: "游客空间里的对局",
  local: "本机 A：拖动看窄屏标题换行012345678901234567890123456789012345678901234567890123456789",
  cloud: "账号 A 的云端版本",
  retired: "账号 A 误删后可恢复的对局",
  other: "账号 B 的云端对局",
};

function game(id, title) {
  return {
    id, title, schemaVersion: 3, mode: "player", scriptMode: "custom", playerCount: 7, selfSeat: 1,
    phaseType: "night", phaseNumber: 1, createdAt: now, updatedAt: now,
    players: Array.from({ length: 7 }, (_, index) => ({ id: `player-${index + 1}`, seat: index + 1 })),
  };
}

function row(data, deleted = false) {
  return { game_id: data.id, revision: 1, schema_version: 3, deleted, data, updated_at: now, client_updated_at: now };
}

async function fakeSupabase(context, origin) {
  const rows = new Map([
    [accountA, new Map([[cloudId, row(game(cloudId, titles.cloud))], [retiredId, row(game(retiredId, titles.retired), true)]])],
    [accountB, new Map([["game-b", row(game("game-b", titles.other))]])],
  ]);
  const writes = [];
  const errors = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    if (!url.hostname.endsWith(".supabase.co")) return route.abort();

    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "apikey, authorization, content-type, prefer",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    const respond = (status, json) => route.fulfill(json === undefined ? { status, headers, body: "" } : { status, headers, json });
    try {
      if (request.method() === "OPTIONS") return respond(204);
      const body = request.postDataJSON();
      switch (url.pathname) {
        case "/auth/v1/settings":
          return respond(200, { external: { email: true, google: true } });
        case "/auth/v1/otp":
          return respond(200, {});
        case "/auth/v1/verify": {
          assert.equal(body.token, "123456");
          const id = body.email === "a@example.test" ? accountA : accountB;
          return respond(200, {
            access_token: id, refresh_token: `refresh-${id}`, expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id, email: body.email },
          });
        }
        case "/auth/v1/logout":
          return respond(204);
        // 没登录也会问：本机留着对局的那个账号还在不在。都在。
        case "/rest/v1/rpc/account_gone":
          return respond(200, false);
      }

      const userId = request.headers().authorization?.slice(7);
      const accountRows = rows.get(userId);
      assert.ok(accountRows, "authenticated requests use the expected account");
      if (url.pathname === "/rest/v1/rpc/list_notes_shares") return respond(200, []);
      if (url.pathname === "/rest/v1/rpc/account_leaving") return respond(200, {}); // 没有人在等删除
      // 两个账号都没填过好友资料，也没有好友和房间邀请；页面只该读取，不该有别的操作。
      if (url.pathname === "/rest/v1/rpc/player_social") {
        assert.equal(body.op, "load");
        return respond(200, { profile: null, links: [] });
      }
      if (url.pathname === "/rest/v1/rpc/player_room_social") {
        assert.equal(body.op, "pulse");
        return respond(200, { friends: [], invites: [] });
      }
      if (url.pathname === "/rest/v1/notes_games" && request.method() === "GET") {
        const filter = url.searchParams.get("game_id");
        let list = [...accountRows.values()];
        if (filter?.startsWith("in.(")) {
          const ids = JSON.parse(`[${filter.slice(4, -1)}]`);
          list = list.filter((entry) => ids.includes(entry.game_id));
        } else if (filter?.startsWith("gt.")) {
          list = list.filter((entry) => entry.game_id > filter.slice(3));
        }
        list.sort((a, b) => a.game_id.localeCompare(b.game_id));
        const fields = url.searchParams.get("select").split(",");
        return respond(200, list.map((entry) => Object.fromEntries(fields.map((field) => [field, entry[field]]))));
      }
      if (url.pathname === "/rest/v1/rpc/write_notes_game" && request.method() === "POST") {
        assert.equal(userId, body.p_user_id);
        const previous = accountRows.get(body.p_game_id);
        assert.equal(previous?.revision ?? null, body.p_expected_revision);
        const data = body.p_deleted ? previous.data : body.p_data;
        const saved = { ...row(data, body.p_deleted), revision: (previous?.revision ?? 0) + 1 };
        accountRows.set(body.p_game_id, saved);
        writes.push({ userId, gameId: body.p_game_id, data });
        return respond(200, saved.revision);
      }
      throw new Error(`Unexpected mock request ${request.method()} ${url.pathname}`);
    } catch (error) {
      errors.push(error);
      return respond(500, { message: error.message });
    }
  });
  return { writes, errors };
}

async function login(page, email) {
  await page.getByRole("textbox", { name: "邮箱" }).fill(email);
  // 换屏后 350 毫秒里、按在同一处的那一下，页面当成连点的第二下，不算（double-tap.js）。人填邮箱没有这么快。
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "发送登录邮件" }).click();
  await page.getByRole("textbox", { name: "验证码" }).fill("123456");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.locator(".account-email").getByText(email, { exact: true }).waitFor();
}

async function assertLayout(page, width) {
  const layout = await page.locator("[data-cloud-panel]").evaluate((element) => ({
    rootWidth: document.scrollingElement.scrollWidth,
    viewportWidth: window.innerWidth,
    panelWidth: element.clientWidth,
    panelScroll: element.scrollWidth,
    smallestControl: Math.min(...[...element.querySelectorAll(".account-item button")].map((button) => button.getBoundingClientRect().height)),
    background: getComputedStyle(document.body).backgroundColor,
  }));
  assert.equal(layout.viewportWidth, width, "uses the intended mobile layout viewport");
  assert.ok(layout.rootWidth <= width + 1, `the document fits the viewport: ${JSON.stringify(layout)}`);
  assert.ok(layout.panelScroll <= layout.panelWidth + 1, `the card fits its column: ${JSON.stringify(layout)}`);
  assert.ok(layout.smallestControl >= 44, `cloud choice buttons have a 44px tap target: ${JSON.stringify(layout)}`);
  return layout;
}

async function exercise(browser, base, theme, width) {
  const context = await browser.newContext({
    viewport: { width, height: 667 }, isMobile: width < 600, hasTouch: width < 600, deviceScaleFactor: 2,
    userAgent: width < 600 ? devices["iPhone SE"].userAgent : undefined, colorScheme: theme, serviceWorkers: "block",
  });
  try {
    const fixture = await fakeSupabase(context, base);
    await context.addInitScript(({ origin, palette, seed }) => {
      if (window.location.origin !== origin || sessionStorage.getItem("browser-test-seed")) return;
      localStorage.setItem("botc-theme", palette);
      for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, JSON.stringify(value));
      sessionStorage.setItem("browser-test-seed", "1");
    }, {
      origin: base, palette: theme,
      seed: {
        "botc-game-notes-v3:guest": { schemaVersion: 3, games: [game("game-guest", titles.guest)] },
        [`botc-game-notes-v3:account:${accountA}`]: { schemaVersion: 3, games: [game(cloudId, titles.local)] },
      },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const dialogs = [];
    page.on("dialog", (dialog) => { dialogs.push(dialog.message()); return dialog.accept(); });
    await page.goto(`${base}/notes`, { waitUntil: "domcontentloaded" });
    const panel = page.locator("[data-cloud-panel]");
    await panel.waitFor();
    await page.getByText(titles.guest, { exact: true }).waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), theme);

    assert.equal(await page.locator(".notes-home-actions button").count(), 1);
    // 「我的」下面的几屏：点进去、返回、再点另一屏。
    const back = page.getByRole("link", { name: "返回" });
    await page.locator('[data-nav="profile"]').click();
    await page.getByRole("link", { name: "详细统计" }).click();
    await page.getByRole("button", { name: "说书人", exact: true }).click();
    await page.getByText("善良胜率", { exact: true }).waitFor();
    await back.click();
    await page.getByRole("link", { name: "对局备份" }).click();
    const download = page.waitForEvent("download");
    await page.locator('[data-notes-action="export-all-games"]').click();
    const backup = await (await download).path();
    const restored = page.waitForEvent("dialog");
    await page.locator("[data-notes-import]").setInputFiles(backup);
    await restored;
    assert.match(dialogs.at(-1), /没有新的对局需要恢复：1 局和本机相同，已跳过/);
    assert.equal(await page.locator('[data-note="games"]').textContent(), "1 局", "restoring the same backup adds nothing");
    assert.equal(page.url(), `${base}/profile#backup`);

    await page.locator(".me-list").getByRole("link", { name: "全部对局" }).click();
    await page.locator(".notes-cloud-summary a[href*=account]").click();
    await login(page, "a@example.test");
    const conflict = panel.locator("[data-notes-cloud-conflicts]");
    await conflict.getByRole("button", { name: "保留两份" }).waitFor();
    const guestImport = panel.locator("[data-notes-cloud-guest-import]");
    await guestImport.getByRole("button", { name: "仅留在游客空间" }).waitFor();
    await panel.getByText(titles.retired, { exact: true }).waitFor();
    assert.equal(await page.getByText(titles.guest, { exact: true }).count(), 0);
    const layout = await assertLayout(page, width);
    await guestImport.getByRole("button", { name: "仅留在游客空间" }).click();
    await guestImport.waitFor({ state: "detached" });
    assert.equal(fixture.writes.some((write) => write.gameId === "game-guest"), false);

    // 登录是从 /notes 进来的，选完游客对局会自动回到 /notes；别的事要再打开「账号和同步」。
    const openAccount = () => page.locator('.me-account a[href="/profile#account"]').first().click();
    await page.waitForURL(`${base}/notes`);
    await page.locator('[data-nav="profile"]').click();
    await openAccount();
    await panel.locator(".account-status").getByText(/已同步/).waitFor();
    assert.equal(await conflict.getByRole("button", { name: "保留两份" }).isEnabled(), true);

    await context.setOffline(true);
    await panel.locator(".account-status").getByText(/离线/).waitFor();
    assert.equal(await conflict.getByRole("button", { name: "保留两份" }).isDisabled(), true);
    assert.equal(await panel.getByRole("button", { name: "立即同步" }).isEnabled(), true);
    await assertLayout(page, width);
    await context.setOffline(false);
    await page.waitForFunction(() => document.querySelector(".account-status")?.textContent.includes("已同步"));

    await conflict.getByRole("button", { name: "保留两份" }).click();
    await conflict.waitFor({ state: "detached" });
    await panel.getByRole("button", { name: `恢复${titles.retired}` }).click();
    await panel.locator("[data-notes-cloud-recoverable]").waitFor({ state: "detached" });
    await back.click();
    const recent = page.locator('[data-part="recent"]');
    for (const title of [titles.cloud, `${titles.local}（冲突副本）`, titles.retired]) {
      await recent.getByText(title, { exact: true }).waitFor();
    }

    await openAccount();
    await panel.getByRole("button", { name: "退出登录" }).click();
    await page.getByRole("textbox", { name: "邮箱" }).waitFor();
    await back.click();
    await recent.getByText(titles.guest, { exact: true }).waitFor();
    assert.equal(await page.getByText(titles.retired, { exact: true }).count(), 0);
    await openAccount();
    await login(page, "b@example.test");
    await back.click();
    await recent.getByText(titles.other, { exact: true }).waitFor();
    assert.equal(await page.getByText(titles.guest, { exact: true }).count(), 0);
    await openAccount();
    await page.locator('[data-notes-action="share-manage"]').click();
    await page.locator("dialog [role=status]").filter({ hasText: /0/ }).waitFor();
    await page.locator("dialog button").first().click();
    assert.equal(await page.getByText(titles.guest, { exact: true }).count(), 0);
    assert.equal(await page.getByText(titles.retired, { exact: true }).count(), 0);
    assert.equal(await page.getByText(`${titles.local}（冲突副本）`, { exact: true }).count(), 0);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(fixture.errors, []);
    assert.ok(fixture.writes.some((write) => write.userId === accountA && write.data.title.endsWith("（冲突副本）")));
    assert.ok(fixture.writes.some((write) => write.userId === accountA && write.gameId === retiredId));
    assert.equal(fixture.writes.some((write) => write.userId === accountB), false);
    console.log(`${theme} ${width}x667 passed (${layout.background}, tap target ${layout.smallestControl}px)`);
    return layout.background;
  } finally {
    await context.close();
  }
}

async function checkGuestReconnect(browser, base) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    let signups = 0, claimed = false, disconnected = false, closed = false, memo = "";
    const unexpected = [];
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === base) return route.continue();
      if (disconnected || !url.hostname.endsWith(".supabase.co")) return route.abort();
      const reply = (json, status = 200) => route.fulfill({
        json, status, headers: { "Access-Control-Allow-Origin": "*" },
      });
      if (url.pathname === "/auth/v1/signup") {
        signups++;
        return reply({ user: { id: "guest", is_anonymous: true }, expires_at: Date.now()/1000 + 3600,
          access_token: "guest-token", refresh_token: "guest-refresh" });
      }
      const isGuest = request.headers().authorization === "Bearer guest-token";
      // 坐下以后问同桌谁在等删除账号：没有人。
      if (url.pathname === "/rest/v1/rpc/account_leaving" && isGuest) return reply({});
      // 照 supabase/migrations/20261228000000_room_live.sql 的 notes_room_visit 回答。lines 是空的，就是关掉了通知：
      // 页面照旧定时来看，也不会去连 WebSocket（那个不经过这里，拦不住）。
      const { action, payload } = request.postDataJSON() || {};
      const isSetup = url.pathname === "/rest/v1/rpc/notes_room_setup" && action === "read" && isGuest;
      if (!isSetup && (url.pathname !== "/rest/v1/rpc/notes_room_visit" || !["state", "claim", "save"].includes(action))) {
        unexpected.push(`${request.method()} ${url.pathname} ${action}`);
        return reply({ message: "unexpected" }, 500);
      }
      if (closed) return reply({ code: "P0001", message: "unavailable" }, 400);
      if (isSetup) return reply({ ready: false }); // 说书人没有发过座位表
      if (action !== "state" && !isGuest) return reply({ code: "P0001", message: "identity required" }, 400);
      if (action === "claim") {
        assert.deepEqual([payload.seat, payload.name, payload.layout], [1, "A", 1]);
        claimed = true;
      }
      if (action === "save") memo = payload.memo;
      const mark = "mark:" + memo;
      return reply({
        board: { day: true, players: [{ name: "A", seat: 1 }], number: 1, highest: 0, threshold: 1, left: 0 },
        taken: claimed ? [1] : [], online: true, open: true, layout: 1, lines: [],
        // 手机上已经有这一份笔记时不再给。
        ...(claimed && isGuest ? { mine: { claim: "claim-1", seat: 1, name: "A", team: false, mark, ...(payload.mark === mark ? {} : { memo }) } } : {}),
      });
    });
    await page.goto(base + "/board#room-00000000-0000-4000-8000-000000000001");
    await page.locator(".public-board").waitFor();
    assert.equal(signups, 0);
    await page.getByRole("combobox", { name: "座位" }).selectOption({ label: "1 号 · A" });
    await page.getByRole("button", { name: "匿名认领座位" }).click();
    const editor = page.locator("textarea");
    await editor.fill("private memo");
    disconnected = true;
    const save = page.getByText("保存私人笔记");
    await save.click();
    await page.getByText(/保存失败/).waitFor();
    await page.getByText(/连接中断/).waitFor();
    assert.equal(await editor.inputValue(), "private memo");
    disconnected = false;
    await page.getByText("已连接", { exact: true }).waitFor();
    await save.click();
    await page.getByText(/已保存/).waitFor();
    await page.reload();
    await editor.waitFor();
    assert.equal(await editor.inputValue(), "private memo");
    assert.equal(signups, 1);
    closed = true;
    await page.getByText(/房间不存在或已关闭/).waitFor();
    // 关房后存不了，但写过的留在这台手机上可以复制，刷新后也在（docs/rooms.md「座位」的「行为」）。
    const copy = page.getByRole("button", { name: "复制笔记" });
    await copy.waitFor();
    assert.equal(await save.isVisible(), false);
    assert.equal(await editor.inputValue(), "private memo");
    await page.reload();
    await page.getByText(/房间不存在或已关闭/).waitFor();
    await copy.waitFor();
    assert.equal(await save.isVisible(), false);
    assert.equal(await editor.inputValue(), "private memo");
    assert.equal(signups, 1, "a closed room does not register again");
    assert.deepEqual(unexpected, []);
    console.log("Guest reconnect, explicit retry, memo restore and closed-room reload OK");
  } finally { await context.close(); }
}

async function main() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.BOTC_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
    console.log(`Chromium browser ${browser.version()}`);
    await checkGuestReconnect(browser, base);
    await exercise(browser, base, "light", 1440);
    const light = await exercise(browser, base, "light", 375);
    const dark = await exercise(browser, base, "dark", 320);
    assert.notEqual(light, dark, "the two themes use different surface colours");
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
