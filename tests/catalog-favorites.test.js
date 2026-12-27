// 收藏的角色和板子（frontend/scripts/catalog-favorites.js）：目录和详情页共用本机的一份，格式和以前目录里收藏的一样。
const test = require("node:test");
const assert = require("node:assert/strict");

const loading = import("../frontend/scripts/catalog-favorites.js");

function openBrowser(t, saved) {
  const previous = global.window;
  t.after(() => {
    global.window = previous;
  });
  const storage = new Map(saved === undefined ? [] : [["botc.catalog.favorites.v1", saved]]);
  const alerts = [];
  global.window = {
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    alert: (text) => alerts.push(text),
  };
  return { alerts, read: () => storage.get("botc.catalog.favorites.v1") };
}

function createStars(keys) {
  const stars = keys.map((key) => {
    const attributes = { "aria-pressed": "false" };
    return { dataset: { star: key }, attributes, setAttribute: (name, value) => { attributes[name] = value; } };
  });
  return { querySelectorAll: () => stars, read: () => stars.map((star) => star.attributes["aria-pressed"]) };
}

test("以前收藏的还在；收藏和取消写回同一份", async (t) => {
  const { readFavorites, toggleFavorite } = await loading;
  const browser = openBrowser(t, '["role:r001","script:s001"]');
  assert.deepEqual([...readFavorites()], ["role:r001", "script:s001"]);
  assert.equal(toggleFavorite("role:r002"), true);
  assert.equal(toggleFavorite("script:s001"), true);
  assert.equal(browser.read(), '["role:r001","role:r002"]');
});

test("服务端下发的星星都是空的，打开后按本机的收藏补上", async (t) => {
  const { renderFavoriteButton, syncFavorites, toggleFavorite } = await loading;
  openBrowser(t, '["role:r001"]');
  assert.match(renderFavoriteButton("role", { id: "r001", name: "<甲>" }), /data-star="role:r001" aria-label="收藏&lt;甲&gt;" aria-pressed="false"/);
  const page = createStars(["role:r001", "script:r001"]);
  syncFavorites(page);
  assert.deepEqual(page.read(), ["true", "false"], "编号相同的角色和板子不会混");
  toggleFavorite("role:r001");
  syncFavorites(page);
  assert.deepEqual(page.read(), ["false", "false"]);
});

test("存着的东西读不懂就当没有收藏；存不下时说一声，什么都不改", async (t) => {
  const { readFavorites, toggleFavorite } = await loading;
  for (const saved of [undefined, "", "{", "null", '{"role:r001":true}']) {
    openBrowser(t, saved);
    assert.deepEqual([...readFavorites()], [], String(saved));
  }
  const browser = openBrowser(t, '["role:r001"]');
  window.localStorage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  assert.equal(toggleFavorite("role:r002"), false);
  assert.deepEqual(browser.alerts, ["无法保存收藏，请检查本机存储权限。"]);
  assert.deepEqual([...readFavorites()], ["role:r001"]);
});
