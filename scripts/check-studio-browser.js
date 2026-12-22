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
    const studio = page.locator("#studio");
    await page.locator("summary").filter({ hasText: "自制剧本" }).first().click();
    await studio.locator("input").first().fill("验收");
    const add = async name => {
      const button = studio.locator("[data-add]").filter({ hasText: name }).first();
      if (mobile) await button.tap();
      else await button.click();
    };
    await add("厨师");
    const rows = studio.locator("[data-role]");
    assert.equal(await rows.count(), 1, "First selection after renaming");
    await add("共情者");
    const initial = await rows.allTextContents();
    assert.equal(initial.length, 2);
    await studio.locator("[data-save]").click();
    if (!mobile) {
      await rows.first().dragTo(rows.last());
      assert.deepEqual(await rows.allTextContents(), [...initial].reverse());
    }
    await studio.locator("[data-remove]").first().click();
    await studio.locator("select").selectOption("0");
    assert.deepEqual(await rows.allTextContents(), initial);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await studio.locator(".studio-results").evaluate(list => list.clientHeight < 200 && list.scrollHeight > 200));
    const [sheet] = await Promise.all([page.waitForEvent("popup"), studio.locator("[data-print]").click()]);
    assert.equal(await sheet.locator("p[data-role]").count(), 2);
    assert.equal(await sheet.locator("button").count(), 0);
    assert.equal(await sheet.locator("p").first().evaluate(row => getComputedStyle(row).breakInside), "avoid");
    await sheet.close();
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
