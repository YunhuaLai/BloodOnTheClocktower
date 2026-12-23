// 「我」「自己」「*」只给玩家自己的对局：说书人不坐在任何座位上，虽然存档里的 selfSeat 照样是 1。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openMarks, readRole, toDay } = require("./fixtures/guide-marks-page");

const roles = ["r005", "r008", "r011", "r021"].map(readRole);
const seats = { 1: "共情者", 2: "僧侣", 3: "士兵", 4: "小恶魔" };
/** The labels of the seats in the lists of 提名 and 处决 on 时间线, and all of the page. */
async function openDay(t, mode) {
  const page = await openMarks(t, { roles, seats });
  await toDay(page);
  page.current().mode = mode;
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  const options = [...page.app.innerHTML.matchAll(/<option value="1"[^>]*>(1号位[^<]*)<\/option>/g)].map(([, label]) => label.trim());
  assert.ok(options.length > 0, "the day has lists of seats");
  return { page, labels: [...new Set(options)] };
}
/** The marks of one's own seat on the page of the players. */
const ownMarks = (page) => {
  Object.assign(page.state.notes.ui, { activeTab: "players", selectedPlayerId: page.player(1).id });
  page.render();
  return page.app.innerHTML.match(/notes-self-badge">自己|is-self|<span class="story-seat-number">\d+\*/g) || [];
};

test("a storyteller's game calls no seat 我", async (t) => {
  const { page, labels } = await openDay(t, "storyteller");
  assert.equal(page.current().selfSeat, 1, "as every such game is saved");
  assert.deepEqual(labels, ["1号位"]);
  page.player(1).name = "小明";
  page.render();
  assert.match(page.app.innerHTML, /<option value="1"[^>]*>1号位 小明</, "a name is shown as before");
  assert.equal(page.current().selfSeat, 1, "and the field stays");

  const { isOwnSeat } = await page.load("notes/notes-core.js");
  assert.ok(page.current().players.every((player) => !isOwnSeat(player, page.current())));
  const { renderPlayersTab } = await page.load("notes/notes-players-tab-render.js");
  assert.doesNotMatch(renderPlayersTab(page.current()), /notes-self-badge">自己|is-self|\d\*</, "nor would the players' own page");
});

test("a player's own game still does", async (t) => {
  const { page, labels } = await openDay(t, "player");
  assert.deepEqual(labels, ["1号位 我"]);
  assert.ok(ownMarks(page).length > 0);
});
