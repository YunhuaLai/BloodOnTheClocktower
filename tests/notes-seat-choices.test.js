// 判断、状态、醉/毒：座位弹层、圆桌下面和列表里一下就选中的按钮，存下来的和列表里一下一下换过去的一样。
const test = require("node:test");
const assert = require("node:assert/strict");
const { openNotesDom } = require("./fixtures/notes-dom");

const CHOICES = {
  alignment: { 不确定: 0, 好: 1, 坏: 2, 可疑: 3 },
  status: { 存活: 0, 夜里死: 1, 处决: 2, 白天死: 3, 不明: 4 },
  condition: { 不知道: 0, 清醒: 1, "醉/毒": 2 },
};
const rowOf = (page, seat) => page.app.querySelectorAll(".notes-seat-row")[seat - 1];
const choice = (page, field, label) => page.app.querySelectorAll(`.notes-choice[data-field="${field}"]`).find((button) => button.textContent === label);
const choose = (page, field, label) => page.press(choice(page, field, label));

for (const [field, labels] of Object.entries(CHOICES)) {
  test(`${field}: one tap on a choice stores what the cycling button stores after some more`, async (t) => {
    const page = await openNotesDom(t, { phase: { phaseType: "day", phaseNumber: 2 } });
    const start = structuredClone(page.game());
    const { id } = start.players[2];
    const cycle = () => page.press({ dataset: { notesAction: "cycle-player-field", playerId: id, field }, textContent: "", getAttribute: () => "", closest: () => null });
    for (const [label, taps] of Object.entries(labels)) {
      page.restart(start);
      for (let tap = 0; tap < taps; tap += 1) cycle();
      const { players } = page.stored();

      // In the sheet, from any other value.
      for (const [other, before] of Object.entries(labels)) {
        page.restart(start);
        for (let tap = 0; tap < before; tap += 1) cycle();
        page.tap("open-player", "", rowOf(page, 3));
        choose(page, field, label);
        assert.equal(page.app.querySelectorAll(`.notes-player-sheet .notes-choice[data-field="${field}"][aria-pressed="true"]`).map((button) => button.textContent).join(), label);
        choose(page, field, label);
        assert.deepEqual(page.stored().players, players, `${other} → ${label}, tapped twice`);
        page.tap("close-player-sheet", "完成");
        assert.deepEqual(page.stored().players, players);
        assert.equal(page.game().timeline.length, other === label ? 0 : 1, "on the timeline only when something changed");
      }
    }
  });
}

test("醉/毒 is one tap in the row and under the ring, and one tap off again", async (t) => {
  const page = await openNotesDom(t, { phase: { phaseType: "night", phaseNumber: 2 } });
  const start = structuredClone(page.game());
  const drop = () => rowOf(page, 3).querySelector(".notes-seat-drop");
  assert.deepEqual([drop().getAttribute("aria-label"), drop().getAttribute("aria-pressed")], ["3号位醉/毒", "false"]);
  page.press(drop());
  assert.equal(page.player(3).condition, "poisoned");
  assert.equal(drop().getAttribute("aria-pressed"), "true");
  assert.match(rowOf(page, 3).querySelector(".notes-seat-note").textContent, /醉\/毒/, "in words too");
  const marked = page.stored();
  page.press(drop());
  assert.equal(page.player(3).condition, "unknown");

  page.restart(start);
  page.tap("set-player-view", "圆桌");
  page.tap("select-seat", "3号位");
  choose(page, "condition", "醉/毒");
  assert.deepEqual(page.stored(), marked);
  choose(page, "condition", "醉/毒");
  assert.equal(page.player(3).condition, "unknown");
  assert.deepEqual(page.game().timeline, []);

  // With a keyboard the focus stays on what was pressed, though the page is drawn again.
  for (const [field, label] of [["condition", "醉/毒"], ["alignment", "可疑"], ["status", "处决"]]) {
    choice(page, field, label).focus();
    choose(page, field, label);
    assert.equal(document.activeElement, choice(page, field, label), label);
    assert.equal(document.activeElement.getAttribute("aria-pressed"), "true");
  }
});
