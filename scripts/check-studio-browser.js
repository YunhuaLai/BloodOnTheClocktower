// Run after npm run build with playwright-core and Chrome. Optional argument: deployed origin.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { once } = require("node:events");

async function check(browser, origin, width) {
  const mobile = width < 600;
  const page = await browser.newPage({
    viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile,
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  // The context also reports the console of the print window.
  page.context().on("console", message => {
    if (/inline style/i.test(message.text())) errors.push(message.text());
  });
  await page.context().addInitScript(() => { window.print = () => {}; });
  page.setDefaultTimeout(15000);
  try {
    await page.goto(origin + "/scripts", { waitUntil: "domcontentloaded" });
    await page.locator(".studio-entry").click();
    const studio = page.locator(".studio");
    const press = locator => (mobile ? locator.tap() : locator.click());
    await studio.locator("#studioName").fill("验收");
    const results = studio.locator(".studio-results");
    assert.equal(await results.isVisible(), !mobile, "The whole list only where there is room beside the script");
    const add = async name => {
      await studio.locator("#studioSearch").fill(name);
      await press(studio.locator("[data-studio-pick]").filter({ hasText: name }).first());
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
    assert.deepEqual(errors, []);
    console.log(width, "studio OK");
  } finally { await page.close(); }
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
