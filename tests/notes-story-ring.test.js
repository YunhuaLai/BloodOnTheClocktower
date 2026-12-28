// 说书人的圆桌：填满的是现在的邪恶阵营，不是角色类型；样式上死亡和选中都不盖掉类型的颜色。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roles = fs.readdirSync(ROLE_DIR).filter((name) => /^r0(0[1-9]|1\d|2[0-2])-/.test(name)).map((name) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, name), "utf8")));

test("the seats of the evil side are filled, whatever their character's own side is", async (t) => {
  const page = await openGuide(t, { roles, phase: { phaseType: "day", phaseNumber: 2 }, seats: {
    1: "洗衣妇", 2: "小恶魔", 3: "投毒者", 4: "圣徒",
    5: { trueRole: "士兵", trueAlignment: "evil" },
    6: { trueRole: "男爵", trueAlignment: "good" },
    7: { trueRole: "", trueAlignment: "evil" },
  } });
  page.state.notes.ui.playerView = "table";
  page.player(3).status = "executed";
  page.render();
  const seats = [...page.app.innerHTML.matchAll(/<button type="button" class="(notes-dial-seat[^"]*)" data-type="([^"]*)"/g)]
    .map(([, classes, type]) => [type, classes.includes("is-evil"), classes.includes("is-dead")]);
  assert.deepEqual(seats, [
    ["townsfolk", false, false], ["demon", true, false], ["minion", true, true], ["outsider", false, false],
    ["townsfolk", true, false], ["minion", false, false],
    ["", false, false], // nobody yet: there is no colour to fill it with
  ]);

  page.tap("toggle-story-privacy");
  assert.doesNotMatch(page.app.innerHTML, /is-evil/, "not while the private parts are hidden");
});

test("a dead or a selected seat keeps the colour of its type", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../frontend/styles/notes/story.css"), "utf8").replaceAll("\r\n", "\n");
  const shared = css.match(/\.story-ring \.notes-ring-seat:is\(\.notes-dial-seat, \.is-dead, \.is-selected\) \{([^}]*)\}/)[1];
  assert.match(shared, /border-color: var\(--role-color, /);
  assert.match(shared, /background: var\(--seat-fill\)/);
  // The dead come after the evil: of the two only the dashes stay.
  assert.ok(css.indexOf(".story-ring .notes-ring-seat.is-dead {") > css.indexOf(".story-ring .notes-ring-seat.is-evil {"));
});
