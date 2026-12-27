// 「记一条信息」和座位弹层写的是同一份记录：从哪边填，存下来的都一样。点的都是画出来的按钮（fixtures/notes-dom.js）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openNotesDom } = require("./fixtures/notes-dom");

const ROLE_DIR = path.resolve(__dirname, "../backend/data/library/roles");
const files = fs.readdirSync(ROLE_DIR);
const roles = ["r001", "r002", "r005", "r006", "r009", "r014", "r021"].map((id) =>
  yaml.load(fs.readFileSync(path.join(ROLE_DIR, files.find((name) => name.startsWith(`${id}-`))), "utf8")));

const NIGHT_2 = { phaseType: "night", phaseNumber: 2 };
const open = (t, options = {}) => openNotesDom(t, { roles, phase: NIGHT_2, ...options });
const rowOf = (page, seat) => page.app.querySelectorAll(".notes-seat-row")[seat - 1];
const text = (element) => element.textContent.replace(/\s+/g, " ").trim();
/** The record of `seat` for a night, as it is stored. */
const recordOf = (page, seat, phaseNumber) =>
  page.player(seat).roleInfo.records.find((record) => record.phaseType === "night" && Number(record.phaseNumber) === phaseNumber);

/** The seats that have an 「更新」 entry on the timeline, the latest first. */
const updates = (page) => page.game().timeline.map((entry) => Number(entry.text.match(/^(\d+)号位 更新：/)?.[1]));

/** Fills in the record of a night in the sheet that is open: { night, seats, role, answer }. */
async function fillRecord(page, { night, seats = [], role = "", answer = "" }) {
  const ofNight = (element) => Number(element.dataset.roleinfoPhaseNumber) === night;
  for (const other of seats) {
    // The grid of the next empty seat is open already, or its field opens it.
    if (!page.buttons("pick-seat").some(ofNight)) page.tap("toggle-seat-picker", `第${night}夜`);
    page.tap("pick-seat", `${other}号`);
  }
  if (role) await page.type('[data-roleinfo-field="role"]', role);
  if (answer) {
    const button = page.buttons("set-roleinfo-field").find((item) => ofNight(item) && text(item) === answer);
    assert.ok(button, `${answer} for night ${night}`);
    page.press(button);
  }
}

const WAYS = {
  async seat(page, { seat, claim, records, extra }) {
    page.tap("open-player", "", rowOf(page, seat));
    if (claim) await page.type('.notes-player-sheet [data-field="claim"]', claim);
    for (const record of records) await fillRecord(page, record);
    if (extra) await page.type('.notes-player-sheet [data-field="extraInfo"]', extra);
    page.tap("close-player-sheet", "完成");
  },
  async record(page, { seat, claim, records, extra }) {
    page.tap("open-record");
    page.tap("record-seat", `${seat}号位`);
    if (claim) await page.type('.notes-record-sheet [data-field="claim"]', claim);
    for (const record of records) {
      if (page.buttons("record-phase").length) page.tap("record-phase", `夜晚 ${record.night}`);
      await fillRecord(page, record);
    }
    if (extra) await page.type('.notes-record-sheet [data-field="extraInfo"]', extra);
    page.tap("close-record", `存到 ${seat} 号`);
  },
};

const SAID = {
  "占卜师，两夜": { seat: 2, claim: "占卜师", extra: "说自己有红鲱鱼", records: [{ night: 2, seats: [4, 6], answer: "是" }, { night: 1, seats: [1, 5], answer: "否" }] },
  "共情者，只有数字": { seat: 5, claim: "共情者", records: [{ night: 1, answer: "1" }, { night: 2, answer: "0" }] },
  "图书管理员，角色和两个座位": { seat: 7, claim: "图书管理员", records: [{ night: 1, seats: [3, 6], role: "圣徒" }] },
  "没有记录可填的角色，写在额外信息里": { seat: 3, claim: "圣徒", extra: "首夜报 3/8", records: [] },
  "只有额外信息，没有自称": { seat: 6, extra: "很安静", records: [] },
};

for (const [name, said] of Object.entries(SAID)) {
  test(`stored the same from either sheet: ${name}`, async (t) => {
    const page = await open(t);
    const start = structuredClone(page.game());
    const results = {};
    for (const [way, fill] of Object.entries(WAYS)) {
      page.restart(start);
      await fill(page, said);
      assert.equal(page.sheet(), null, `${way}: the sheet is closed`);
      results[way] = page.stored();
    }
    assert.deepEqual(results.record, results.seat);

    const player = page.player(said.seat);
    assert.equal(player.claim, said.claim || "");
    assert.equal(player.extraInfo, said.extra || "");
    said.records.forEach(({ night, seats = [], answer }) => {
      const record = recordOf(page, said.seat, night);
      const cells = JSON.stringify([record.targetEntries, record.resultEntries]);
      seats.forEach((seat) => assert.ok(cells.includes(`"${seat}"`), `seat ${seat} of night ${night}`));
      if (answer) assert.notEqual(cells, "[[{}],[{}]]");
    });
    assert.deepEqual(updates(page), [said.seat], "one entry on the timeline for all of it");
    assert.deepEqual([page.dialogs.alert, page.dialogs.confirm], [[], []]);
  });
}

const pickedSeats = (page) => page.buttons("record-seat").filter((button) => button.getAttribute("aria-pressed") === "true").map((button) => button.querySelector("b").textContent);
const claimOf = (page, seat) => rowOf(page, seat).querySelector('[data-field="claim"]');

test("a night of 占卜师 takes six taps from the list: the grids of the two seats open by themselves", async (t) => {
  const page = await open(t);
  await page.type(claimOf(page, 2), "占卜师");
  page.tap("open-record");
  assert.deepEqual(pickedSeats(page), [], "from the list it is about nobody yet");
  page.tap("record-seat", "2号位");
  page.tap("pick-seat", "4号");
  page.tap("pick-seat", "6号");
  page.tap("set-roleinfo-field", "是");
  page.tap("close-record", "存到 2 号");
  const { targetEntries, resultEntries } = recordOf(page, 2, 2);
  assert.deepEqual([targetEntries, resultEntries], [[{ seat1: "4", seat2: "6" }], [{ has_demon: "yes" }]]);

  // The seat picked on the ring is the one it is about: a tap less.
  page.tap("set-player-view", "圆桌");
  page.tap("select-seat", "2号");
  page.tap("open-record");
  assert.deepEqual(pickedSeats(page), ["2"]);
  page.tap("record-phase", "夜晚 1");
  page.tap("pick-seat", "1号");
  page.tap("pick-seat", "5号");
  page.tap("set-roleinfo-field", "否");
  page.tap("close-record", "存到 2 号");
  assert.deepEqual([recordOf(page, 2, 1).targetEntries, recordOf(page, 2, 1).resultEntries], [[{ seat1: "1", seat2: "5" }], [{ has_demon: "no" }]]);
  assert.deepEqual(recordOf(page, 2, 2).targetEntries, [{ seat1: "4", seat2: "6" }], "the other night is as it was");
});

test("one seat after the other: each has its own entry, one without a change has none; tapped again, it is about nobody", async (t) => {
  const page = await open(t);
  const extra = '.notes-record-sheet [data-field="extraInfo"]';
  page.tap("open-record");
  assert.ok(page.sheet().querySelector("#timelineText"), "a note about nobody");
  page.tap("record-seat", "2号位");
  assert.equal(page.sheet().querySelector("#timelineText"), null);
  await page.type(extra, "跳得很早");
  page.tap("record-seat", "3号位");
  assert.deepEqual(pickedSeats(page), ["3"]);
  assert.deepEqual(updates(page), [2]);
  page.tap("record-seat", "5号位");
  assert.deepEqual(updates(page), [2], "nothing was said about 3");
  // Still typing as the button is tapped: the focus stays in the field (router.js), and the text is not lost.
  await page.type(extra, "晚上被点名", { leave: false });
  page.tap("record-seat", "5号位");
  assert.deepEqual(pickedSeats(page), []);
  assert.equal(page.player(5).extraInfo, "晚上被点名");
  assert.deepEqual(updates(page), [5, 2]);
  assert.ok(page.sheet().querySelector("#timelineText"));
  page.tap("close-record", "收起");
  assert.deepEqual(updates(page), [5, 2]);
});

test("a name half typed does not clear the records of the seat", async (t) => {
  const page = await open(t);
  await page.type(claimOf(page, 2), "占卜师");
  page.tap("open-record");
  page.tap("record-seat", "2号位");
  ["4号", "6号"].forEach((seat) => page.tap("pick-seat", seat));
  await page.type('.notes-record-sheet [data-field="claim"]', "占卜", { leave: false });
  assert.deepEqual(recordOf(page, 2, 2).targetEntries, [{ seat1: "4", seat2: "6" }]);
  assert.equal(page.player(2).roleInfo.roleId, "r006");
});

test("the quick line: a seat number in it wins over the seat picked; asked first, kept when not written", async (t) => {
  const page = await open(t);
  const line = '[data-record-draft="text"]';
  // The buttons leave the focus in the field (router.js), as on a phone with its keyboard open.
  const typeLine = (text) => page.type(line, text, { leave: false });
  page.tap("open-record");
  assert.equal(page.sheet().querySelector('[data-record-draft="type"]'), null, "with no seat the number has to be in the line");
  page.dialogs.answer = false;
  await typeLine("3跳共情者");
  page.tap("brief", "写入");
  assert.match(page.dialogs.confirm.pop(), /^3号  · 身份声明\n共情者\n确认写入本局笔记？$/);
  assert.equal(page.player(3).claim, "");
  page.tap("record-seat", "2号位");
  assert.equal(page.app.querySelector(line).value, "3跳共情者", "still there");
  page.dialogs.answer = true;
  page.tap("brief", "写入");
  assert.equal(page.player(3).claim, "共情者");
  assert.equal(page.sheet(), null, "written, and closed as by the other buttons");

  // Without a number it goes to the seat picked, as the kind chosen.
  page.tap("open-record");
  assert.equal(page.app.querySelector(line).value, "", "empty for the next one");
  assert.ok(page.app.querySelector(line).getAttribute("data-sheet-autofocus") !== null, "and ready to be typed in");
  page.tap("record-seat", "2号位");
  await typeLine("占卜师");
  page.tap("brief", "写入");
  assert.equal(page.player(2).claim, "占卜师");
  page.tap("open-record");
  page.tap("record-seat", "2号位");
  await page.type('[data-record-draft="type"]', "notes");
  await typeLine("可疑");
  page.tap("brief", "写入");
  assert.deepEqual([page.player(2).notes, page.player(2).alignment], ["可疑", "suspect"]);

  // Closed with something in it: there again the next time, but not in another game.
  page.tap("open-record");
  await typeLine("写了一半");
  page.tap("close-record", "收起");
  page.tap("open-record");
  assert.equal(page.app.querySelector(line).value, "写了一半");
  assert.equal(page.app.querySelector(line).getAttribute("data-sheet-autofocus"), null, "closed without writing, it does not take the focus again");
  page.tap("close-record", "收起");
  const other = { ...structuredClone(page.game()), id: "another" };
  Object.assign(page.state.notes, { games: [...page.state.notes.games, other], activeGameId: other.id });
  page.render();
  page.tap("open-record");
  assert.equal(page.app.querySelector(line).value, "");
});

test("a note goes into the timeline once: the next one starts empty", async (t) => {
  const page = await open(t);
  page.tap("open-record");
  await page.type("#timelineText", "4 号发言前后不一", { leave: false });
  page.tap("add-timeline", "记入 夜晚 2");
  assert.equal(page.sheet(), null);
  assert.deepEqual(page.game().timeline.map(({ type, phase, text: said }) => [type, phase, said]), [["info", "夜晚 2", "4 号发言前后不一"]]);
  page.tap("open-record");
  assert.equal(page.app.querySelector("#timelineText").value, "");
});

test("a storyteller has the quick line, which asks for the seat, and the note: the players' records are in their own page", async (t) => {
  const page = await open(t);
  Object.assign(page.game(), { mode: "storyteller" });
  page.state.notes.ui.activeTab = "timeline";
  page.render();
  page.tap("open-record");
  assert.deepEqual(page.buttons("record-seat"), []);
  assert.ok(page.sheet().querySelector("#timelineText"));
  await page.type('[data-record-draft="text"]', "共情者");
  page.app.querySelector('[aria-label="关联座位"]').value = "4";
  page.tap("brief", "写入");
  assert.equal(page.player(4).claim, "共情者");
});
