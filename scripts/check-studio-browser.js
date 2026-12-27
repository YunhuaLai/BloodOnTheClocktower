// Run after npm run build with playwright-core and Chrome. Optional argument: deployed origin.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { once } = require("node:events");

async function check(browser, origin, width) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile,
  });
  const errors = [];
  context.on("weberror", error => errors.push(error.error().message));
  // The context also reports the console of the print window.
  context.on("console", message => {
    if (/inline style/i.test(message.text())) errors.push(message.text());
  });
  await context.addInitScript(() => { window.print = () => {}; });
  context.setDefaultTimeout(15000);
  try {
    const page = await context.newPage();
    await page.goto(origin + "/scripts", { waitUntil: "domcontentloaded" });
    await page.locator(".studio-entry").click();
    const studio = page.locator(".studio");
    const press = locator => (mobile ? locator.tap() : locator.click());
    await studio.locator("#studioName").fill("验收");
    const results = studio.locator(".studio-results");
    assert.equal(await results.isVisible(), !mobile, "The whole list only where there is room beside the script");
    const add = async (name, tab = studio) => {
      await tab.locator("#studioSearch").fill(name);
      await press(tab.locator("[data-studio-pick]").filter({ hasText: name }).first());
    };
    await add("厨师");
    const names = studio.locator(".studio-script [data-role-name]");
    assert.equal(await names.count(), 1, "First selection after renaming");
    await add("共情者");
    await studio.locator("#studioSearch").fill("");
    const initial = await names.allTextContents();
    assert.equal(initial.length, 2);
    await press(studio.locator('[data-studio="save"]'));
    if (mobile) {
      await press(names.first());
      await press(studio.locator('[data-studio-move="1"]:visible'));
    } else {
      await names.first().dragTo(names.last());
    }
    assert.deepEqual(await names.allTextContents(), [...initial].reverse());
    if (!mobile) await press(names.first());
    await press(studio.locator("[data-studio-remove]:visible"));
    assert.equal(await names.count(), 1);
    const menu = studio.locator(".studio-menu summary");
    await press(menu);
    await studio.locator("[data-studio-versions]").selectOption("0");
    assert.deepEqual(await names.allTextContents(), initial, "The saved version is not changed by what came after it");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await press(menu);
    const [sheet] = await Promise.all([page.waitForEvent("popup"), press(studio.locator('[data-studio="print"]'))]);
    assert.equal(await sheet.locator("p[data-role]").count(), 2);
    assert.equal(await sheet.locator("button").count(), 0);
    assert.equal(await sheet.locator("p").first().evaluate(row => getComputedStyle(row).breakInside), "avoid");
    await sheet.close();
    const ids = await names.evaluateAll(links => links.map(link => link.dataset.roleName));
    await page.goto("about:blank");
    await page.goto(`${origin}/scripts#studio=${new URLSearchParams({ name: "分享", ids: ids.join(",") })}`);
    await names.nth(1).waitFor();
    assert.deepEqual(await names.allTextContents(), initial, "A shared link");
    assert.equal(await studio.locator("#studioName").inputValue(), "分享");

    // Emptying asks first when the script is not among the saved versions. How often it asked is the answer.
    const clear = async accept => {
      let asked = 0;
      const reply = dialog => { asked += 1; return accept ? dialog.accept() : dialog.dismiss(); };
      page.on("dialog", reply);
      await press(menu);
      await press(studio.locator('[data-studio="clear"]'));
      page.off("dialog", reply);
      return asked;
    };
    assert.equal(await clear(false), 1, "Someone else's script is not saved here");
    assert.deepEqual(await names.allTextContents(), initial, "Not emptied without a yes");
    assert.equal(await clear(true), 1);
    assert.equal(await names.count(), 0);
    await press(studio.locator(".back-link"));
    await page.locator(".studio-entry").click();
    await studio.waitFor();
    assert.equal(await names.count(), 0, "Still empty after leaving and coming back");
    assert.equal(await studio.locator("#studioName").inputValue(), "我的剧本");

    // Two tabs, both opened before either saves.
    const second = await context.newPage();
    await second.goto(origin + "/scripts#studio");
    const other = second.locator(".studio");
    await add("厨师", other);
    await other.locator("#studioName").fill("另一页");
    await press(other.locator('[data-studio="save"]'));
    await second.close();
    await add("鬼手"); // shares its English name with 女巫（改）
    await add("女巫（改）");
    await add("共情者");
    await studio.locator("#studioName").fill("这一页");
    await press(studio.locator('[data-studio="save"]'));
    await press(menu);
    const versions = (await studio.locator("[data-studio-versions] option").allTextContents()).slice(1).map(text => text.split(" · ")[0]);
    assert.deepEqual(versions, ["这一页", "另一页", "验收"], "Neither tab's version is lost");

    // Out as a file, emptied (it is saved: no question), and back in.
    const mine = await names.allTextContents();
    assert.equal(mine.length, 3);
    const [download] = await Promise.all([page.waitForEvent("download"), press(studio.locator('[data-studio="export"]'))]);
    assert.equal(download.suggestedFilename(), "这一页.json");
    assert.equal(await clear(true), 0, "A saved script is emptied without a question");
    assert.equal(await names.count(), 0);
    await studio.locator("[data-studio-import]").setInputFiles(await download.path());
    await names.nth(2).waitFor();
    assert.deepEqual(await names.allTextContents(), mine, "The same roles from the file");
    assert.equal(await studio.locator("#studioName").inputValue(), "这一页");

    // Something unreadable among the saved versions.
    await page.evaluate(() => {
      const [first] = JSON.parse(localStorage.getItem("clock-studio-v1"));
      localStorage.setItem("clock-studio-v1", JSON.stringify([null, 3, first, { name: "没有角色" }]));
    });
    await page.goto("about:blank");
    await page.goto(origin + "/scripts#studio");
    await press(menu);
    assert.equal(await studio.locator("[data-studio-versions] option").count(), 2, "The readable one is still listed");
    await studio.locator("[data-studio-versions]").selectOption("0");
    assert.deepEqual(await names.allTextContents(), mine);

    assert.deepEqual(errors, []);
    console.log(width, "studio OK");
  } finally { await context.close(); }
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.BOTC_BROWSER || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  let server;
  try {
    let origin = process.argv[2];
    if (!origin) {
      server = require("../backend/server.js").server;
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      origin = "http://127.0.0.1:" + server.address().port;
    }
    for (const width of [1440, 390, 360]) await check(browser, origin, width);
  } finally {
    await browser.close();
    server?.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
