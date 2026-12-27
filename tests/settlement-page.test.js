// 赛后结算的窗口，在假 DOM 里真的点：点按从最里面的字往外冒泡，和浏览器里一样。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openNotesDom } = require("./fixtures/notes-dom.js");

const roles = [["r1", "厨师", "townsfolk"], ["r2", "士兵", "townsfolk"], ["r3", "投毒者", "minion"], ["r4", "小恶魔", "demon"]].map(([id, name, type]) => ({ id, name, type }));

async function openSettlementPage(t) {
  const page = await openNotesDom(t, { roles, setup: { scriptMode: "free", playerCount: 5, mode: "storyteller" }, phase: { phaseType: "day", phaseNumber: 2 } });
  ["厨师", "士兵", "厨师", "投毒者", "小恶魔"].forEach((trueRole, index) =>
    Object.assign(page.player(index + 1), { trueRole, trueAlignment: index < 3 ? "good" : "evil", name: `玩家${index + 1}` }));
  const { openSettlement } = await page.load("replay/settlement.js");
  openSettlement(page.game());
  const dialog = document.querySelector("dialog.notes-replay");
  const winners = dialog.querySelectorAll(".settle-sides button");
  return {
    page, dialog, winners, rows: dialog.querySelectorAll(".settle-seats details"),
    winner: () => [dialog.querySelector('[name="winner"]').value, winners.filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => button.textContent).join()],
  };
}

test("赛后结算：点一行里的座位、身份或阵营，只展开那一行，谁赢了不变", async (t) => {
  const { page, dialog, winners, rows, winner } = await openSettlementPage(t);
  winners.find((button) => button.textContent === "邪恶").click();
  assert.deepEqual(winner(), ["evil", "邪恶"]);

  for (const [index, row] of rows.entries()) {
    for (const cell of [".settle-seat b", ".settle-seat small", ".settle-role", ".settle-side"]) {
      const wasOpen = row.open;
      row.querySelector(cell).click();
      assert.equal(row.open, !wasOpen, `${index + 1} 号 ${cell}`);
      assert.deepEqual(winner(), ["evil", "邪恶"], `${index + 1} 号 ${cell}`);
    }
  }
  // 展开以后点里面的格子也一样。
  rows[0].querySelector(".settle-side").click();
  rows[0].querySelector('[name="finalAlignment"]').click();
  assert.deepEqual(winner(), ["evil", "邪恶"]);

  dialog.querySelector("[data-save]").click();
  assert.equal(page.game().settlement.winner, "evil");
  assert.deepEqual(page.game().settlement.players.map(({ finalAlignment }) => finalAlignment), ["good", "good", "good", "evil", "evil"]);
});

test("赛后结算：只有谁赢了的三个按钮说自己按没按下，每个都能选", async (t) => {
  const { dialog, winners, winner } = await openSettlementPage(t);
  assert.deepEqual(winners.map((button) => button.textContent), ["善良", "邪恶", "未知"]);
  for (const [button, side] of winners.map((each) => [each, each.dataset.side])) {
    button.click();
    assert.deepEqual(winner(), [side, button.textContent]);
    assert.deepEqual(dialog.querySelectorAll("[aria-pressed]"), winners);
  }
});
