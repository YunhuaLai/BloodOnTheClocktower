// 「是X」标记：玩家以为自己是别的角色时，夜间向导给两步（装样子的一步和 X 真正的一步），记录各记各的，真实阵营跟着 X 走。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ROLES_DIR, SCRIPTS_DIR, readYamlCollection, readYamlFile } = require("../scripts/lib/library-io");
const { openGuide } = require("./fixtures/guide-page");

const scripts = readYamlCollection(SCRIPTS_DIR).map(({ data }) => data).filter(({ status }) => status === "published");
const roleFiles = new Map(fs.readdirSync(ROLES_DIR).map((name) => [name.split("-")[0], path.join(ROLES_DIR, name)]));
const scriptRoles = (script) => script.roleIds.map((id) => readYamlFile(roleFiles.get(id)));

/** A game of a published script, with its own roles and night order. */
function openScript(t, scriptId, playerCount, seats, phaseNumber = 1) {
  const script = scripts.find(({ id }) => id === scriptId);
  return openGuide(t, {
    roles: scriptRoles(script), scripts: [script], seats,
    setup: { scriptMode: "script", scriptId, playerCount }, phase: { phaseType: "night", phaseNumber },
  });
}

// 众星捧月, 8 players: 绮月 believes to be the 共情者, the only 凶星 the 占卜师.
const ECLIPSE = {
  1: { trueRole: "共情者", storytellerNotes: "是绮月" }, 2: "神谕者", 3: { trueRole: "占卜师", storytellerNotes: "是凶星" },
  4: "女裁缝", 5: "钟表匠", 6: "卖花女孩", 7: "贵族", 8: "钦天监",
};
/** The steps of the night in order, or of one seat; the greyed ones in brackets. */
const steps = (page, seat = "") => [...page.html().matchAll(/class="story-guide-step((?: [^"]*)?)"[\s\S]*?<strong>([^<]*)<\/strong>/g)]
  .map(([, classes, name]) => (classes.includes("is-dormant") ? `(${name})` : name)).filter((name) => name.includes(`${seat}号 `));
const atNight = (page, night) => { page.current().phaseNumber = night; page.render(); };
const recordOf = (info, night) => info?.records.find((record) => record.phaseNumber === night);
const targetsOf = (info, night) => recordOf(info, night)?.targetEntries;
/** Opens the first empty seat field, unless the step has, and picks. */
const pick = (page, ...seats) => {
  if (!page.buttons().some((button) => button.dataset.notesAction === "pick-seat")) page.tap("toggle-seat-picker");
  seats.forEach((seat) => page.tap("pick-seat", String(seat)));
};
const editor = async (page) => {
  const players = await page.load("notes/notes-player-actions.js");
  return (seat, field, value) => {
    const { id } = page.player(seat);
    players.updatePlayerField(id, field, value);
    players.persistPlayerDraft(id);
    page.render();
  };
};

test("published scripts: a first-night step never falls back to what the role does on the other nights", () => {
  // 桑芙寂: 「每个夜晚*」 has a first-night step for the minions, and must not be told to attack on it.
  const blank = (text) => !String(text || "").trim();
  const wrong = scripts.flatMap((script) => (script.nightOrder?.first || [])
    .map((id) => readYamlFile(roleFiles.get(id)))
    .filter((role) => blank(role.firstNightReminder) && !blank(role.otherNightReminder))
    .map((role) => `${script.id} ${role.id} ${role.name}`));
  assert.deepEqual(wrong, []);
});

test("published scripts: every character is listed once, and once in each night", () => {
  // 含光承影 had the same 世界法则 five times, 阴尸镇 its 回光返照 both as a traveller and as a fabled.
  const twice = (ids) => ids.filter((id, index) => ids.indexOf(id) !== index);
  const wrong = scripts.flatMap(({ id, roleIds, travellerIds, fabledIds, nightOrder }) => [
    ...twice([roleIds, travellerIds, fabledIds].flatMap((ids) => ids || [])),
    ...twice(nightOrder?.first || []),
    ...twice(nightOrder?.other || []),
  ].map((roleId) => `${id} ${roleId}`));
  assert.deepEqual(wrong, []);
});

test("众星捧月: 绮月 and 凶星 have their own steps from the second night, next to the ones that are acted out", async (t) => {
  const page = await openScript(t, "s041", 8, ECLIPSE);
  assert.deepEqual([...steps(page, 1), ...steps(page, 3)], ["1号 共情者（装样子）", "3号 占卜师（装样子）"]);
  for (const night of [2, 3]) {
    atNight(page, night);
    assert.deepEqual(steps(page).slice(0, 2), ["(3号 凶星（真实行动）)", "1号 绮月（真实行动）"], "where the night order has them");
    assert.deepEqual([...steps(page, 1), ...steps(page, 3)],
      ["1号 绮月（真实行动）", "1号 共情者（装样子）", "(3号 凶星（真实行动）)", "3号 占卜师（装样子）"]);
  }
  // Dead, it is the other way round: 所有死亡的凶星共同被唤醒.
  page.player(3).status = "executed";
  page.render();
  assert.deepEqual(steps(page, 3), ["3号 凶星（真实行动）", "(3号 占卜师（装样子）)"]);
});

test("the two steps say which is which, and nothing about the real character is put in the words for the player", async (t) => {
  const page = await openScript(t, "s041", 8, ECLIPSE, 2);
  page.goTo("共情者");
  assert.match(page.step(), /装样子：他其实是绮月，没有这个能力。/);
  assert.match(page.step(), /真实值[\s\S]*他其实是绮月，没有这个能力：可给假信息，以上为真实值/);
  assert.equal(page.message(), "");
  page.goTo("绮月");
  assert.match(page.step(), /真实行动：他以为自己是共情者。除非能力写明他会得知，别让他看到「绮月」。/);
  assert.doesNotMatch(page.step(), /装样子|假信息/);
  assert.equal(page.message(), "");
  page.tap("guide-show");
  assert.equal(page.dialogs.shown.length, 0, "nothing to hold up to them");
});

test("a covered character of any published script has its step wherever the night order lists it, with nothing written for the player", async (t) => {
  for (const script of scripts) {
    const roles = scriptRoles(script);
    const covered = roles.filter((role) => role.setupMeta?.identityOverlay?.enabled &&
      [...(script.nightOrder?.first || []), ...(script.nightOrder?.other || [])].includes(role.id));
    if (!covered.length) continue;
    const believed = roles.find((role) => role.type === "townsfolk" && !covered.includes(role));
    for (const role of covered) {
      await t.test(`${script.name} ${role.name}`, async (sub) => {
        const page = await openGuide(sub, {
          roles, scripts: [script], setup: { scriptMode: "script", scriptId: script.id, playerCount: 7 },
          seats: { 2: { trueRole: believed.name, storytellerNotes: `是${role.name}`, status: role.name === "凶星" ? "executed" : "alive" } },
        });
        for (const [night, order] of [[1, script.nightOrder.first], [2, script.nightOrder.other]]) {
          atNight(page, night);
          const listed = steps(page, 2).filter((name) => name.includes(`2号 ${role.name}（真实行动）`));
          assert.equal(listed.length, order.includes(role.id) ? 1 : 0, `night ${night}: ${steps(page, 2)}`);
          if (!listed.length) continue;
          page.goTo(`${role.name}（真实行动）`);
          assert.equal(page.message(), "");
        }
      });
    }
  }
});

test("each step writes into its own record; undo and redo take them one by one", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 3: { ...ECLIPSE[3], status: "night-dead" } }, 2);
  page.goTo("凶星");
  pick(page, 5, 1);
  assert.equal(page.player(3).overlayRoleInfo.roleId, "r365");
  assert.deepEqual(targetsOf(page.player(3).overlayRoleInfo, 2), [{ seat: "5" }]);
  assert.deepEqual(recordOf(page.player(3).overlayRoleInfo, 2).resultEntries, [{ demon: "1" }]);
  assert.equal(page.message(), "1号", "the text says that it learns this");
  assert.equal(recordOf(page.player(3).roleInfo, 2), undefined);
  page.tap("add-roleinfo-row");
  assert.equal(targetsOf(page.player(3).overlayRoleInfo, 2).length, 2, "one more attack of 凶星");
  assert.equal(recordOf(page.player(3).roleInfo, 2), undefined);

  page.goTo("占卜师");
  pick(page, 4, 6);
  assert.deepEqual(targetsOf(page.player(3).roleInfo, 2), [{ seat1: "4", seat2: "6" }]);
  assert.equal(page.player(3).roleInfo.roleId, "r006");
  assert.equal(targetsOf(page.player(3).overlayRoleInfo, 2)[0].seat, "5");
  assert.match(page.html(), /3号 凶星（真实行动）<\/strong>\s*<span>5→1</);
  assert.match(page.html(), /3号 占卜师（装样子）<\/strong>\s*<span>4,6</);

  page.tap("undo");
  assert.equal(targetsOf(page.player(3).roleInfo, 2)[0].seat2, undefined);
  assert.equal(targetsOf(page.player(3).overlayRoleInfo, 2)[0].seat, "5");
  page.tapMore("redo");
  assert.equal(targetsOf(page.player(3).roleInfo, 2)[0].seat2, "6");
});

test("both records are in the day's ability list and among 已告知记录, and follow their seats", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 3: { ...ECLIPSE[3], status: "night-dead" } }, 2);
  page.goTo("凶星");
  pick(page, 5, 1);
  page.goTo("占卜师");
  pick(page, 4, 6);
  const items = () => page.current().dayRecords.find((day) => day.dayNumber === 2).abilityRecords.map((item) => `${item.roleName} ${item.text}`).sort();
  assert.equal(items().length, 2);
  assert.match(items().join("|"), /凶星[^|]*5[^|]*1/);
  assert.match(items().join("|"), /占卜师[^|]*4[^|]*6/);
  assert.match(page.app.innerHTML, /<strong>3号 凶星<\/strong>/);
  assert.match(page.app.innerHTML, /<strong>3号 占卜师<\/strong>/);

  const { remapGameSeats } = await page.load("notes/notes-seat-remap.js");
  const moved = structuredClone(page.current());
  remapGameSeats(moved, new Map([[5, 6], [6, 5], [1, 2], [2, 1]].map(([from, to]) => [from, to])), { roles: page.state.roles });
  const player = moved.players.find((item) => item.seat === 3);
  assert.deepEqual([targetsOf(player.overlayRoleInfo, 2)[0].seat, recordOf(player.overlayRoleInfo, 2).resultEntries[0].demon], ["6", "2"]);
  assert.equal(targetsOf(player.roleInfo, 2)[0].seat2, "5");
});

test("天亮前核对 looks at both steps, and names them", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 1: { ...ECLIPSE[1], condition: "poisoned" } }, 2);
  assert.match(page.html(), /1号 共情者（装样子） · 尚未确认、中毒/);
  assert.match(page.html(), /1号 绮月（真实行动） · 尚未确认、中毒/);
  assert.doesNotMatch(page.html(), /凶星（真实行动） · /, "alive, he does not wake: nothing to look at");
  page.goTo("占卜师");
  page.tap("guide-done");
  assert.match(page.html(), /3号 占卜师（装样子） · 没有记录目标/);
  page.goTo("绮月");
  page.tap("guide-done");
  assert.doesNotMatch(page.html(), /绮月（真实行动） · 尚未确认/);
  assert.match(page.html(), /1号 共情者（装样子） · 尚未确认/, "one step confirmed is not the other");
});

test("酒鬼 has only the step that is acted out; 疯子 has both, and learns from neither what they are", async (t) => {
  await t.test("酒鬼", async (sub) => {
    const page = await openScript(sub, "s001", 7, {
      1: { trueRole: "共情者", storytellerNotes: "是酒鬼" }, 2: "厨师", 3: "小恶魔", 4: "投毒者", 5: "洗衣妇", 6: "占卜师", 7: "士兵",
    });
    assert.deepEqual(steps(page, 1), ["1号 共情者（装样子）"]);
    page.goTo("共情者");
    assert.match(page.step(), /装样子：他其实是酒鬼/);
    page.tap("apply-roleinfo-suggestion", "0");
    assert.equal(page.message(), "0");
    assert.ok(!("overlayRoleInfo" in page.player(1)));
    page.goTo("厨师");
    assert.doesNotMatch(page.step(), /装样子|真实行动|假信息/, "nobody else's step changes");
  });
  await t.test("疯子", async (sub) => {
    const page = await openScript(sub, "s002", 7, { 1: { trueRole: "普卡", storytellerNotes: "是疯子" }, 2: "普卡", 3: "水手" });
    for (const night of [1, 2]) {
      atNight(page, night);
      assert.deepEqual(steps(page, 1).sort(), ["1号 普卡（装样子）", "1号 疯子（真实行动）"], `night ${night}`);
      assert.deepEqual(steps(page, 2), ["2号 普卡"], "the real demon");
      page.goTo("1号 疯子");
      pick(page, 4);
      assert.equal(page.message(), "");
      assert.match(page.step(), /他以为自己是普卡。[^<]*别让他看到「疯子」/);
      page.goTo("1号 普卡");
      pick(page, 5);
      assert.deepEqual([targetsOf(page.player(1).overlayRoleInfo, night)[0].seat, targetsOf(page.player(1).roleInfo, night)[0].seat], ["4", "5"]);
    }
  });
});

test("毒蛇♦ does have the ability it believes in: no 装样子, no false information", async (t) => {
  const script = scripts.find(({ id }) => id === "s057");
  const page = await openGuide(t, {
    roles: [...scriptRoles(script), readYamlFile(roleFiles.get("r005"))], scripts: [{ ...script, nightOrder: { first: ["r005"], other: ["r005", ...script.nightOrder.other] } }],
    setup: { scriptMode: "script", scriptId: "s057", playerCount: 7 }, seats: { 1: { trueRole: "共情者", storytellerNotes: "是毒蛇♦" }, 2: "共情者" },
  });
  assert.deepEqual(steps(page, 1), ["1号 共情者", "1号 毒蛇♦（真实行动）"]);
  page.goTo("1号 共情者");
  assert.match(page.step(), /他其实是毒蛇♦，但也有这个能力/);
  assert.doesNotMatch(page.step(), /假信息|真实值/);
});

test("真实阵营 follows the marker, on and off, by button or typed in", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 1: "共情者", 3: "占卜师" }, 2);
  const edit = await editor(page);
  page.state.notes.ui.selectedPlayerId = page.player(1).id;
  page.render();
  page.tap("toggle-story-marker", "是绮月");
  assert.deepEqual([page.player(1).trueAlignment, "trueAlignmentManual" in JSON.parse(JSON.stringify(page.player(1)))], ["evil", false]);
  assert.equal(steps(page, 1).length, 2);
  page.tap("toggle-story-marker", "是绮月");
  assert.equal(page.player(1).trueAlignment, "good");
  assert.equal(steps(page, 1).length, 1);

  for (const text of ["是", "是凶", "是凶星", "是凶星、中毒"]) edit(3, "storytellerNotes", text);
  assert.equal(page.player(3).trueAlignment, "evil");
  edit(3, "trueRole", "神谕者");
  assert.equal(page.player(3).trueAlignment, "evil", "another role to believe in");
  edit(3, "storytellerNotes", "中毒");
  assert.equal(page.player(3).trueAlignment, "good");
});

test("真实阵营 set by hand stays, whatever the markers do, until the character itself is changed", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 1: "共情者", 3: "占卜师" }, 2);
  const edit = await editor(page);
  const { buildTruthPlayers } = await page.load("notes/notes-storyteller-truth.js");
  const { getRoleByLooseName } = await page.load("notes/notes-storyteller-actions.js");
  const truth = (seat) => buildTruthPlayers(page.current().players, (name) => getRoleByLooseName(name)).find((item) => item.seat === seat).alignment;

  edit(1, "trueAlignment", "evil");
  edit(1, "storytellerNotes", "是绮月");
  edit(1, "storytellerNotes", "");
  assert.equal(page.player(1).trueAlignment, "evil");

  // 绮月 turned good: that is also what the believed role would be, and still a choice.
  edit(3, "storytellerNotes", "是绮月");
  edit(3, "trueAlignment", "good");
  assert.deepEqual([page.player(3).trueAlignment, truth(3)], ["good", "good"]);
  const { normalizeGame } = page.notes;
  assert.equal(normalizeGame(JSON.parse(JSON.stringify(page.current())), 0).players[2].trueAlignmentManual, true, "kept in the save");
  edit(3, "trueAlignment", "evil");
  edit(3, "storytellerNotes", "");
  assert.equal(page.player(3).trueAlignment, "good", "put back to what the character says, it follows again");

  edit(1, "trueRole", "神谕者");
  assert.equal(page.player(1).trueAlignment, "good");
});

test("a game from before: 绮月 stored as 好 counts and shows as 坏, and is settled as 绮月", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 4: { trueRole: "女裁缝", trueAlignment: "evil" } }, 2);
  assert.equal(page.player(1).trueAlignment, "good");
  assert.match(page.app.innerHTML, /<strong>共情者<\/strong>\s*<span class="story-seat-alignment">[^<]*(?:坏|邪恶)/);

  const { openSettlement } = await page.load("replay/settlement.js");
  const sections = [];
  const element = () => {
    const self = { children: [], setAttribute() {}, append() {}, remove() {}, showModal() {}, querySelector: () => ({ value: "", querySelector: () => ({}) }), querySelectorAll: () => [], innerHTML: "" };
    sections.push(self);
    return self;
  };
  global.document.createElement = element;
  global.document.body = { append() {} };
  openSettlement(page.current());
  const html = sections.map((section) => section.innerHTML).join("");
  const finals = [...html.matchAll(/<textarea name="finalRole"[^>]*>([^<]*)<[\s\S]*?<select name="finalAlignment">[\s\S]*?value="(\w*)" selected/g)].map(([, ...final]) => final);
  assert.deepEqual(finals.slice(0, 5), [["绮月", "evil"], ["神谕者", "good"], ["凶星", "evil"], ["女裁缝", "evil"], ["钟表匠", "good"]]);
});

test("a step whose marker has gone writes nothing, and what was recorded comes back with the marker", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 3: { ...ECLIPSE[3], status: "night-dead" } }, 2);
  const edit = await editor(page);
  const players = await page.load("notes/notes-player-actions.js");
  page.goTo("凶星");
  pick(page, 5);
  edit(3, "storytellerNotes", "");
  const { id } = page.player(3);
  assert.equal(players.updatePlayerDraftRoleInfo(id, "target", 0, "seat", "7", { phaseType: "night", phaseNumber: 2 }, "r365"), false);
  players.persistPlayerDraft(id);
  assert.equal(recordOf(page.player(3).roleInfo, 2), undefined, "not into the other role's record");
  assert.deepEqual(steps(page, 3), ["(3号 占卜师)"]);
  edit(3, "storytellerNotes", "是凶星");
  assert.deepEqual(targetsOf(page.player(3).overlayRoleInfo, 2), [{ seat: "5" }]);
});

test("the new fields are saved, and neither the public board, a public share nor the deduction gets them", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 3: { ...ECLIPSE[3], status: "night-dead" } }, 2);
  const edit = await editor(page);
  page.goTo("凶星");
  pick(page, 5, 1);
  edit(1, "trueAlignment", "good");
  const game = page.current();
  const saved = page.notes.normalizeGame(JSON.parse(JSON.stringify(game)), 0);
  assert.deepEqual(saved.players[2].overlayRoleInfo, page.player(3).overlayRoleInfo);
  assert.ok(!("overlayRoleInfo" in saved.players[1]) && !("trueAlignmentManual" in saved.players[1]));

  const { restorePhase, publicPhase, buildDeductionInput } = await page.load("notes/notes-replay.js");
  const { projectBoard } = await page.load("notes/notes-board.js");
  const { createSharePayload } = await page.load("notes/notes-share.js");
  const roles = page.state.roles;
  for (const shown of [
    projectBoard(game), publicPhase(game, roles), createSharePayload(game), restorePhase(game, { view: "player", roles }), buildDeductionInput(game, { roles }),
  ]) assert.doesNotMatch(JSON.stringify(shown), /overlayRoleInfo|trueAlignmentManual|storytellerNotes|r365|凶星|绮月/);
});

test("dealing again clears the record and the choice; a role that comes in later still gets its every-night step", async (t) => {
  const page = await openScript(t, "s041", 8, { ...ECLIPSE, 3: { ...ECLIPSE[3], status: "night-dead" } }, 2);
  const edit = await editor(page);
  page.goTo("凶星");
  pick(page, 5);
  edit(3, "trueAlignment", "good");
  // 神谕者 is not in the first night's order: 「每个夜晚*」.
  edit(4, "trueRole", "神谕者");
  assert.equal(page.player(4).newRoleFirstNight, true);
  assert.deepEqual(steps(page, 4), ["4号 神谕者"]);

  const { assignRandomStorytellerRoles } = await page.load("notes/notes-storyteller-actions.js");
  assignRandomStorytellerRoles();
  assert.ok(page.current().players.every((player) => !("overlayRoleInfo" in player) && !("trueAlignmentManual" in player)));
});
