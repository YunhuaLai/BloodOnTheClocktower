// 说书人的宽屏三栏：座位编辑区一直在圆桌下面，第三栏开着「夜间向导 / 白天」还是「时间线」，改同一个地方存下来的必须一样。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openNotesDom } = require("./fixtures/notes-dom.js");

const LIBRARY = path.resolve(__dirname, "../backend/data/library/roles");
const TRUTH = ["共情者", "士兵", "占卜师", "管家", "厨师", "小恶魔", "投毒者"];
const roles = fs.readdirSync(LIBRARY)
  .filter((name) => /^r0(0\d|1\d|2[0-2])-/.test(name))
  .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY, name), "utf8")));

const NIGHT = { phaseType: "night", phaseNumber: 2 };
const DAY = { phaseType: "day", phaseNumber: 2 };
const INSPECTOR = ".story-seat-inspector";

const showColumn = (page, tab) => page.press(page.buttons("switch-tab").find((button) => button.dataset.tab === tab));

/** 存下来的整局。画一次时间线会把里面的记录整理一遍（notes-day-records.js），所以都看过时间线再比。 */
function readStored(page) {
  showColumn(page, "timeline");
  return page.stored();
}

/** 1 号真身份是共情者，对外说自己是士兵，前两夜的结果都记了，时间线里也有。 */
async function openColumns(t, phase, { isWide = true } = {}) {
  const page = await openNotesDom(t, { roles, isWide, setup: { scriptMode: "free", playerCount: 7, mode: "storyteller" }, phase });
  const night = (phaseNumber, count) => ({ phaseType: "night", phaseNumber, targetEntries: [{}], resultEntries: [{ count }] });
  page.game().players.forEach((player, index) => Object.assign(player, { trueRole: TRUTH[index], trueAlignment: index > 4 ? "evil" : "good" }));
  Object.assign(page.player(1), { claim: "士兵", roleInfo: { version: 3, roleId: "r005", records: [night(1, "1"), night(2, "2")] } });
  Object.assign(page.state.notes.ui, { activeTab: "storyteller", selectedPlayerId: page.player(1).id });
  page.render();
  if (isWide) {
    // 改一下再改回来，技能记录就写进时间线了。
    page.tap("toggle-story-marker", "保护");
    page.tap("toggle-story-marker", "保护");
    showColumn(page, "timeline");
  }
  return page;
}

const abilityItems = (page) => page.game().dayRecords.flatMap((day) => day.abilityRecords.map((item) => [item.source, item.roleName, day.dayNumber]));

const controls = (page) => page.app.querySelector(INSPECTOR).querySelectorAll("button, input, select, textarea");
const describe = (control) => [control.dataset.notesAction || "", control.dataset.field || control.dataset.marker || control.dataset.acquiredField || "",
  control.dataset.value || control.textContent.trim()].join(" ");

/** 点一下按钮；输入框换一个值：身份换成占卜师，别的写几个字。 */
async function use(page, control) {
  if (control.tagName.toLowerCase() === "button") return page.press(control);
  if (control.getAttribute("type") === "checkbox") control.checked = !control.checked;
  const options = control.tagName.toLowerCase() === "select" ? control.querySelectorAll("option").map((option) => option.getAttribute("value")) : [];
  const text = options.length ? options.find((value) => value !== control.value) : control.dataset.field === "trueRole" ? "占卜师" : "记号";
  return page.type(control, control.getAttribute("type") === "checkbox" ? control.value : text);
}

for (const [name, phase] of [["夜里", NIGHT], ["白天", DAY]]) {
  test(`${name}：编辑区里的每个按钮和输入框，第三栏开着时间线时存的也一样`, async (t) => {
    const page = await openColumns(t, phase);
    const start = structuredClone(page.game());
    const count = controls(page).length;
    assert.ok(count > 12, `${count} controls`);
    const before = JSON.stringify(page.stored());
    let changed = 0;
    for (let index = 0; index < count; index += 1) {
      const got = [];
      for (const tab of ["storyteller", "timeline"]) {
        page.restart(start);
        showColumn(page, tab);
        assert.equal(page.state.notes.ui.activeTab, tab);
        const control = controls(page)[index];
        const label = describe(control);
        if (!control.disabled) await use(page, control);
        got.push({ label, stored: readStored(page) });
      }
      assert.deepEqual(got[1], got[0], got[0].label);
      if (JSON.stringify(got[0].stored) !== before) changed += 1;
    }
    assert.ok(changed > 8, `${changed} of them changed the game`);
  });
}

test("开着时间线时加一个获得的能力、写上角色、记结果、结束，每一步都和开着夜间向导时一样", async (t) => {
  const page = await openColumns(t, NIGHT);
  const start = structuredClone(page.game());
  const walk = async (tab) => {
    page.restart(start);
    showColumn(page, tab);
    const steps = [];
    const keep = () => {
      // 能力自己的编号每次都不同，记录的编号里带着它。
      steps.push(JSON.parse(JSON.stringify(readStored(page)).replaceAll(page.player(1).acquiredAbilities[0].id, "ability")));
      showColumn(page, tab);
    };
    page.tap("add-acquired-ability");
    keep();
    const field = (name) => page.app.querySelector(INSPECTOR).querySelector(`[data-acquired-field="${name}"]`);
    await page.type(field("role"), "厨师");
    keep();
    await page.type(field("status"), "active");
    keep();
    const record = page.app.querySelector(INSPECTOR).querySelector(".notes-acquired-record");
    const result = record.querySelectorAll("button, input, select").find((control) => control.dataset.roleinfoSection === "result" || control.dataset.notesAction === "step-roleinfo-field");
    await use(page, result);
    keep();
    await page.type(field("status"), "ended");
    keep();
    return { steps, abilities: structuredClone(page.player(1).acquiredAbilities) };
  };
  const guide = await walk("storyteller");
  const timeline = await walk("timeline");
  assert.deepEqual(timeline.steps, guide.steps);
  guide.steps.slice(1).forEach((step, index) => assert.notDeepEqual(step, guide.steps[index], `step ${index + 2} changes the game`));
  assert.deepEqual(timeline.abilities.map(({ source, ownerRole, role, status }) => ({ source, ownerRole, role, status })), [{ source: "storyteller", ownerRole: "共情者", role: "厨师", status: "ended" }]);
});

test("开着时间线时改真实身份：这一夜旧身份的结果从时间线里拿掉，声称的身份没有多出记录", async (t) => {
  const page = await openColumns(t, NIGHT);
  assert.deepEqual(abilityItems(page), [["storyteller", "共情者", 1], ["storyteller", "共情者", 2]]);
  await page.type(`${INSPECTOR} [data-field="trueRole"]`, "占卜师");
  assert.equal(page.state.notes.ui.activeTab, "timeline");
  assert.equal(page.player(1).trueRole, "占卜师");
  assert.deepEqual(abilityItems(page), [["storyteller", "共情者", 1]]);
});

test("手机上照旧：只有「说书人」这一屏按真实身份记，别的标签按声称的身份记", async (t) => {
  const page = await openColumns(t, NIGHT, { isWide: false });
  const { isStorytellerEditing } = await page.load("notes/notes-layout.js");
  const answers = ["storyteller", "timeline", "players"].map((tab) => {
    page.state.notes.ui.activeTab = tab;
    return isStorytellerEditing(page.game());
  });
  assert.deepEqual(answers, [true, false, false]);
  assert.equal(isStorytellerEditing({ ...page.game(), mode: "player" }), false);
});
