// Run after npm run build. Requires playwright-core and a local Chromium browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { chromium } = require("playwright-core");

async function exercise(browser, url, root, width, mode) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 900 }, isMobile: mobile, hasTouch: mobile,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  page.setDefaultTimeout(15000);
  const action = name => page.locator('[data-notes-action="' + name + '"]');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("botc-game-notes-v3:guest"))?.games || []);
  const version = () => page.locator('script[type="module"][src*="/v/"]').first().getAttribute("src");
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await action("new-game").waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, {timeout: 60000});
    const before = await version();
    await page.locator("[data-notes-import]").setInputFiles("tests/fixtures/notes-backup-legacy-v2.json");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("botc-game-notes-v3:guest"))?.games?.length === 2);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await action("new-game").click();
    await action("set-setup-mode").and(page.locator('[data-mode="' + mode + '"]')).click();
    await action("set-setup-script-mode").and(page.locator('[data-script-mode="free"]')).click();
    const title = mode + "-" + width;
    if (!await page.locator("[data-setup-field=title]").isVisible()) await page.locator("#notesSetupMore summary").first().click();
    await page.locator("[data-setup-field=title]").fill(title);
    await action("create-game").click();
    const next = action("advance-phase").and(page.locator('[data-step="1"]'));
    await next.waitFor();
    await context.setOffline(true);
    await next.click();
    const waitForDay = () => page.waitForFunction(title =>
      JSON.parse(localStorage.getItem("botc-game-notes-v3:guest"))?.games.some(g => g.title === title && g.phaseType === "day"), title);
    await waitForDay();
    async function reopen() {
      await page.reload({ waitUntil: "domcontentloaded" });
      const card = action("open-game").filter({ hasText: title });
      await card.or(next).first().waitFor();
      if (await card.count()) await card.first().click();
      await next.waitFor();
      const games = await saved();
      assert.equal(games.length, 3);
      const current = games.find(g => g.title === title);
      assert.equal(current.mode, mode);
      assert.equal(current.phaseType, "day");
      assert.ok(games.some(g => g.title === "旧版玩家局"));
      assert.ok(games.some(g => g.title === "旧版说书人局"));
    }
    await reopen();
    assert.equal(await version(), before);
    await context.setOffline(false);
    // Simulate a second deployment in an isolated copy of the app.
    fs.appendFileSync(path.join(root, "frontend/styles.css"), "\n/* " + title + " */\n");
    await reopen();
    const after = await version();
    assert.notEqual(after, before);
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
    const deadline = Date.now() + 90000;
    while (!await page.evaluate(async src => {
      const reg = await navigator.serviceWorker.ready;
      const shell = src.replace("scripts/main.js", "index.html");
      const cached = await caches.match(shell, { ignoreVary: true });
      return reg.active?.state === "activated" && reg.active === navigator.serviceWorker.controller &&
        !reg.installing && !reg.waiting && !!cached && (await cached.text()).includes(src);
    }, after)) {
      if (Date.now() > deadline) throw Error("Updated offline shell did not activate");
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    await context.setOffline(true);
    await reopen();
    assert.equal(await version(), after);
    assert.deepEqual(errors, []);
    console.log(title, "legacy import, offline edit, reconnect, version change and offline reopen OK");
  } catch (error) {
    console.error(mode, width, error.message, (await page.locator("body").innerText()).slice(0, 120), errors.slice(0, 2));
    throw error;
  } finally { await context.close(); }
}

async function main() {
  const tmp = path.resolve("tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "notes-browser-"));
  let browser, server;
  try {
    fs.cpSync("frontend", path.join(root, "frontend"), {
      recursive: true, filter: file => path.resolve(file) !== path.resolve("frontend/assets/roles"),
    });
    fs.cpSync("backend", path.join(root, "backend"), {
      recursive: true, filter: file => path.resolve(file) !== path.resolve("backend/data/library"),
    });
    process.env.BOTC_COMPILED_DATA_DIR = path.resolve("dist/data");
    server = require(path.join(root, "backend/server.js")).server;
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    browser = await chromium.launch({ executablePath: process.env.BOTC_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
    const url = "http://127.0.0.1:" + server.address().port + "/notes";
    for (const width of [390, 1440]) {
      for (const mode of ["player", "storyteller"]) await exercise(browser, url, root, width, mode);
    }
  } finally {
    await browser?.close();
    server?.closeAllConnections();
    server?.close();
    if (path.dirname(root) === tmp && path.basename(root).startsWith("notes-browser-")) {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
