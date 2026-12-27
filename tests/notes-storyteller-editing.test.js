// 说书人页的几处小修：改一次只占一步撤销、开局检查认得「是酒鬼」、换屏幕从顶部开始。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roleFiles = fs.readdirSync(ROLE_DIR);
const roles = roleFiles.filter((name) => /^r0(0\d|1\d|2[0-2])-/.test(name)).map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));
const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };

test("rebuilding a player's unchanged records changes nothing in the game, so it is no step to undo", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS });
  page.goTo("占卜师");
  page.tap("pick-seat", "4");
  page.tap("pick-seat", "6");
  page.tap("apply-roleinfo-suggestion", "是");
  const { syncAbilityRecordsForPlayer } = await page.load("notes/notes-ability-records.js");
  const game = page.current();
  const records = () => game.dayRecords.flatMap((day) => day.abilityRecords);
  assert.equal(records().length > 0, true);
  records().forEach((item) => { item.updatedAt = "2026-01-01T00:00:00.000Z"; });
  const before = JSON.stringify(game);

  syncAbilityRecordsForPlayer(game, page.player(3), "storyteller");
  assert.equal(JSON.stringify(game), before);

  page.player(3).name = "小明";
  syncAbilityRecordsForPlayer(game, page.player(3), "storyteller");
  assert.ok(records().every((item) => item.playerName === "小明" && item.updatedAt > "2026-01-01T00:00:00.000Z"), "a changed record is dated anew");
});

test("开局检查 counts a player marked 是酒鬼 as the outsider they are", async (t) => {
  // Seven players: five townsfolk, no outsider, one minion, one demon. Eight: five, one, one, one.
  const page = await openGuide(t, {
    roles, seats: { ...SEATS, 8: "士兵" }, phase: { phaseType: "night", phaseNumber: 1 }, setup: { scriptMode: "free", playerCount: 8 },
  });
  const chips = () => [...page.app.innerHTML.match(/<ul class="story-setup-counts"[\s\S]*?<\/ul>/)[0].matchAll(/<li [^>]*data-type="(?:townsfolk|outsider)"[\s\S]*?<\/li>/g)]
    .map(([item]) => item.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()).join(" ");
  assert.equal(chips(), "! 6 / 5 镇民 ! 0 / 1 外来者");
  assert.match(page.app.innerHTML, /类型人数需要复核/);

  page.player(8).storytellerNotes = "是酒鬼";
  page.render();
  assert.equal(chips(), "5 / 5 镇民 1 / 1 外来者");
  assert.match(page.app.innerHTML, /类型人数符合标准配置/);
});

test("a new screen starts at its top; drawing the same one again leaves the page where it is", async (t) => {
  const page = await openGuide(t, { roles, seats: SEATS });
  const scrolls = [];
  global.window.scrollTo = (...to) => scrolls.push(to);
  page.render();
  assert.deepEqual(scrolls, []);
  page.state.notes.ui.screen = "home";
  page.render();
  assert.deepEqual(scrolls, [[0, 0]]);
  page.render();
  assert.equal(scrolls.length, 1);
  page.state.notes.ui.screen = "game";
  page.render();
  assert.equal(scrolls.length, 2);
});
