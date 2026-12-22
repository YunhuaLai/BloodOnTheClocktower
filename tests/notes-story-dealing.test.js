// 点「随机分配」之前：手工分好的内容先问一句，刚随机抽的不问；换掉的只是常驻玩家的步骤。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const roleFiles = fs.readdirSync(ROLE_DIR);
const roles = ["r001", "r002", "r004", "r005", "r006", "r007", "r009", "r010", "r011", "r012", "r017", "r018", "r021", "r022"].map((id) =>
  yaml.load(fs.readFileSync(path.join(ROLE_DIR, roleFiles.find((name) => name.startsWith(`${id}-`))), "utf8")));
const SEATS = { 1: "共情者", 2: "厨师", 3: "占卜师", 4: "小恶魔", 5: "投毒者", 6: "洗衣妇", 7: "送葬者" };

async function openFirstNight(t, seats = {}) {
  const page = await openGuide(t, { roles, seats, phase: { phaseType: "night", phaseNumber: 1 } });
  const cast = () => JSON.stringify([page.current().players.map((player) => [player.trueRole, player.trueAlignment]), page.current().storyteller]);
  // Taps 随机分配; whether a question came up, and the setup is another one afterwards.
  const deal = (answer = true) => {
    page.dialogs.confirm.length = 0;
    page.dialogs.answer = answer;
    const before = cast();
    page.tap("random-assign-roles");
    assert.ok(page.dialogs.confirm.length <= 1);
    return { asked: page.dialogs.confirm.length === 1, dealt: cast() !== before };
  };
  return { page, deal };
}

test("a setup made by hand is replaced only after a question, a dealt one without", async (t) => {
  const { page, deal } = await openFirstNight(t, SEATS);
  assert.deepEqual(deal(false), { asked: true, dealt: false });
  assert.match(page.dialogs.confirm[0], /身份和恶魔伪装/);
  assert.equal(page.player(4).trueRole, "小恶魔");
  assert.deepEqual(deal(), { asked: true, dealt: true });
  for (let time = 0; time < 3; time += 1) assert.equal(deal().asked, false, "rolling again for a better mix");

  const changes = {
    "a character changed by hand": (game) => { game.players[2].trueRole = game.players[2].trueRole === "圣徒" ? "士兵" : "圣徒"; },
    "an alignment changed by hand": (game) => { game.players[2].trueAlignment = game.players[2].trueAlignment === "good" ? "evil" : "good"; },
    "a bluff changed by hand": (game) => { game.storyteller.bluffs = [...game.storyteller.bluffs.slice(1), "市长"]; },
  };
  for (const [name, change] of Object.entries(changes)) {
    change(page.current());
    page.render();
    assert.deepEqual(deal(false), { asked: true, dealt: false }, name);
    assert.equal(deal().asked, true, name);
    assert.equal(deal().asked, false, `${name}: dealt again`);
  }
});

test("an empty game asks nothing; bluffs alone, or a setup brought back by 撤销, do", async (t) => {
  const { page, deal } = await openFirstNight(t);
  assert.deepEqual(deal(), { asked: false, dealt: true });

  page.current().players.forEach((player) => Object.assign(player, { trueRole: "", trueAlignment: "unknown" }));
  page.current().storyteller.bluffs = ["", "", ""];
  page.render();
  assert.equal(deal().asked, false);
  page.current().players.forEach((player) => Object.assign(player, { trueRole: "", trueAlignment: "unknown" }));
  page.current().storyteller.bluffs = ["", "市长", ""];
  page.notes.saveNotesState();
  page.render();
  assert.equal(deal().asked, true);
  page.tap("undo");
  assert.deepEqual(page.current().storyteller.bluffs, ["", "市长", ""]);
  assert.equal(deal().asked, true, "the hand-made setup is back");
});

test("what was done in the guide counts, looking through it does not", async (t) => {
  const { page, deal } = await openFirstNight(t);
  deal();
  page.tap("guide-jump", "", 1000);
  assert.equal(deal().asked, false, "only looked at");

  page.type("data-message-text", "手改的告知");
  assert.deepEqual(deal(false), { asked: true, dealt: false }, "told something else than the record says, without a record");
  assert.match(page.dialogs.confirm[0], /已经开始记录/);
  page.render();
  assert.equal(page.message(), "手改的告知");
  assert.deepEqual(deal(), { asked: true, dealt: true });
  assert.notEqual(page.message(), "手改的告知");
  assert.equal(deal().asked, false);

  page.tap("guide-done");
  assert.equal(deal().asked, true, "a confirmed step");
});

test("dealing again forgets the steps of the residents only", async (t) => {
  const { page, deal } = await openFirstNight(t);
  deal();
  const game = page.current();
  const traveller = { ...page.notes.createDefaultPlayer(8, { isTraveller: true }), trueRole: "窃贼" };
  game.players.push(traveller);
  const own = JSON.stringify([game.players[0].id, "r005"]);
  const theirs = JSON.stringify([traveller.id, "r100"]);
  const fabled = JSON.stringify([null, "r9001"]);
  const done = { status: "done" };
  game.storyteller.nights = { 1: { steps: { [theirs]: { ...done, message: "旅行者的告知" }, [fabled]: done }, cursor: theirs } };
  assert.equal(deal().asked, false, "nothing of the residents'");
  assert.deepEqual(game.storyteller.nights[1].steps, { [theirs]: { ...done, message: "旅行者的告知" }, [fabled]: done });

  game.storyteller.nights = {
    1: { steps: { [own]: done, [theirs]: { ...done, message: "旅行者的告知" }, [fabled]: done }, cursor: own, finished: true },
    2: { steps: { [own]: { status: "skip" } }, cursor: "", finished: true },
  };
  assert.equal(deal().asked, true);
  assert.deepEqual(game.storyteller.nights, { 1: { steps: { [theirs]: { ...done, message: "旅行者的告知" }, [fabled]: done } } },
    "a night with new steps has not ended");

  game.storyteller.nights = { 1: { steps: { [own]: done } } };
  deal();
  assert.equal(game.storyteller.nights, undefined);
});
