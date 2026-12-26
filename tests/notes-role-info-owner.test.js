// 技能记录只在用户改名字的时候清空（notes-role-info-owner.js）。对局里存着的编号和现在按名字认出来的对不上，多半是资料变了：
// 角色改名、换编号，或者这台设备还在用旧资料。这时一条都不能少，看的时候也照样看得到。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page.js");
const { afterRename, beforeRename } = require("./fixtures/renamed-role.js");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const read = (directory, ids) => fs.readdirSync(path.join(LIBRARY, directory))
  .filter((name) => ids.has(name.split("-")[0]))
  .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY, directory, name), "utf8")));

const scripts = read("scripts", new Set(["s037"])); // 未来之主：板子里有「共情着」r4127，没有暗流涌动的「共情者」r005
const library = read("roles", new Set([...scripts[0].roleIds, "r005"]));
const newLibrary = afterRename(library);
const oldLibrary = beforeRename(library);
// 资料里没有一个角色叫「共情者」。
const unaware = oldLibrary.filter(({ id }) => id !== "r005");

const record = (phaseNumber, count) => ({ phaseType: "night", phaseNumber, targetEntries: [{}], resultEntries: [{ count }] });
const infoOf = (roleId) => ({ version: 3, roleId, records: [record(1, "1"), record(2, "0")] });
const item = (id, source, roleId, phaseNumber, text) => ({
  id: `${source}:night:${phaseNumber}:${id}:${roleId}:0`, source, phaseType: "night", order: 3, playerId: id, seat: "3", playerName: "",
  roleId, roleName: "共情者", rowIndex: 1, text: `结果 ${text}`, updatedAt: "2026-12-01T00:00:00.000Z",
});
const counts = (info) => (info?.records || []).map((row) => [row.phaseNumber, row.resultEntries[0]?.count]);
const TWO_NIGHTS = [[1, "1"], [2, "0"]];

/** 3 号写着「共情者」，记了两夜，存着的编号是 roleId；现在是第 2 夜。mode 是玩家或说书人的对局。 */
async function open(t, mode, roleId, roles = newLibrary, seat = {}) {
  const isStory = mode === "storyteller";
  const page = await openGuide(t, {
    roles, scripts, setup: { scriptMode: "script", scriptId: "s037", scriptName: "未来之主", playerCount: 8 }, phase: { phaseType: "night", phaseNumber: 2 },
    seats: { 1: "洗衣妇", 3: { trueRole: isStory ? "共情者" : "", claim: isStory ? "" : "共情者", roleInfo: infoOf(roleId), ...seat }, 6: "小恶魔" },
  });
  const game = page.current();
  if (!isStory) {
    game.mode = "player";
    page.state.notes.ui.activeTab = "players";
    game.players.forEach((player) => { if (player.seat !== 3) Object.assign(player, { claim: player.trueRole, trueRole: "" }); });
  }
  const { id } = page.player(3);
  game.dayRecords = [1, 2].map((dayNumber) => ({ dayNumber, nominations: [], abilityRecords: [item(id, mode, roleId, dayNumber, dayNumber === 1 ? "1" : "0")] }));
  const actions = await page.load("notes/notes-player-actions.js");
  const { ensureRoleInfoMatchesClaim } = await page.load("notes/notes-role-info.js");
  const field = isStory ? "trueRole" : "claim";
  return {
    ...page, id, field, actions,
    /** 点一下「判断」：和名字无关的一次修改。 */
    judge() { actions.cyclePlayerFieldValue(id, "alignment"); actions.persistPlayerDraft(id); },
    write(night, count) {
      assert.ok(actions.updatePlayerDraftRoleInfo(id, "result", 0, "count", count, { phaseType: "night", phaseNumber: night }));
      actions.persistPlayerDraft(id);
    },
    /** 在身份那一栏里打字：每一步都会保存，最后离开这一栏。 */
    type(...texts) {
      const input = { dataset: { playerId: id, field }, type: "text", value: "", closest: (query) => (query === "[data-player-id][data-field]" ? input : null) };
      texts.forEach((text) => { input.value = text; page.actions.handleNotesFieldChange(input, false); });
      page.actions.handleNotesFieldChange(input, true);
    },
    shown: () => { const player = page.player(3); return ensureRoleInfoMatchesClaim(isStory ? { ...player, claim: player.trueRole } : player, page.current()); },
    timeline: () => page.current().dayRecords.flatMap((day) => day.abilityRecords.filter(({ playerId }) => playerId === id).map((entry) => [day.dayNumber, entry.roleId, entry.text])),
    learn(roles) { page.state.roles = structuredClone(roles); page.render(); },
  };
}

for (const mode of ["player", "storyteller"]) {
  const who = mode === "player" ? "玩家" : "说书人";

  test(`${who}：名字没改，存着的是别的板子里同名角色的编号，每一夜都在`, async (t) => {
    const page = await open(t, mode, "r005");
    const before = JSON.stringify(page.current());
    assert.deepEqual([page.shown().roleId, counts(page.shown())], ["r4127", TWO_NIGHTS]);
    page.render();
    page.actions.beginPlayerEdit(page.id);
    page.actions.finishPlayerEdit();
    assert.equal(JSON.stringify(page.current()), before, "只是看，什么都不写");

    page.judge();
    assert.deepEqual([page.player(3).roleInfo.roleId, counts(page.player(3).roleInfo)], ["r4127", TWO_NIGHTS], "编号换成现在的");
    assert.deepEqual(page.timeline(), [[1, "r4127", "结果 1"], [2, "r4127", "结果 0"]], "时间线上还是两条，不多也不少");
    page.write(2, "2");
    assert.deepEqual(counts(page.player(3).roleInfo), [[1, "1"], [2, "2"]]);
  });

  test(`${who}：名字没改，编号在资料里已经没有了，或者现在是另一个名字，每一夜都在`, async (t) => {
    for (const [roleId, roles, found] of [["r9999", newLibrary, "r4127"], ["r4127", oldLibrary, "r005"]]) {
      const page = await open(t, mode, roleId, roles);
      page.judge();
      assert.deepEqual([page.player(3).roleInfo.roleId, counts(page.player(3).roleInfo)], [found, TWO_NIGHTS], roleId);
      assert.deepEqual(page.timeline().map(([day, , text]) => [day, text]), [[1, "结果 1"], [2, "结果 0"]]);
      page.write(1, "0");
      // 换回有新资料的设备。
      page.learn(newLibrary);
      page.judge();
      assert.deepEqual([page.player(3).roleInfo.roleId, counts(page.player(3).roleInfo)], ["r4127", [[1, "0"], [2, "0"]]]);
    }
  });

  test(`${who}：名字没改，现在的资料里没有这个名字，存着的原样留着`, async (t) => {
    const page = await open(t, mode, "r4127", unaware);
    page.judge();
    page.actions.updatePlayerField(page.id, "extraInfo", "补充");
    page.actions.persistPlayerDraft(page.id);
    page.actions.beginPlayerEdit(page.id);
    page.judge();
    page.actions.finishPlayerEdit();
    assert.deepEqual(page.player(3).roleInfo, infoOf("r4127"));
    assert.deepEqual(page.timeline(), [[1, "r4127", "结果 1"], [2, "r4127", "结果 0"]]);
    assert.equal(page.actions.updatePlayerDraftRoleInfo(page.id, "result", 0, "count", "2", { phaseType: "night", phaseNumber: 2 }), false, "认不出来，没有可以填的栏");
    page.actions.persistPlayerDraft(page.id);
    assert.deepEqual(page.player(3).roleInfo, infoOf("r4127"));

    page.learn(newLibrary);
    assert.deepEqual(counts(page.shown()), TWO_NIGHTS);
  });

  test(`${who}：真的换成另一个角色，原来的记录清空；打到一半不算`, async (t) => {
    for (const roleId of ["r005", "r4127", "r9999"]) {
      const page = await open(t, mode, roleId);
      page.type("共情", "", "占", "占卜");
      assert.deepEqual(counts(page.player(3).roleInfo), TWO_NIGHTS, "还不是哪个角色");
      page.type("占卜师");
      assert.deepEqual(page.player(3).roleInfo, { version: 3, roleId: "r006", records: [] }, roleId);
    }
    // 同一个角色的另一种写法不算换，存着的编号认不认得出来都一样。
    let page;
    for (const roleId of ["r9999", "r005"]) {
      page = await open(t, mode, roleId);
      page.type("共情着");
      assert.deepEqual([page.player(3).roleInfo.roleId, counts(page.player(3).roleInfo)], ["r4127", TWO_NIGHTS], roleId);
    }
    page.type("占卜师");
    assert.deepEqual(page.player(3).roleInfo.records, []);
    page.type("共情者");
    assert.deepEqual(counts(page.player(3).roleInfo), mode === "player" ? TWO_NIGHTS : [], "玩家换回来，记录也回来；说书人是新的一份");
  });

  test(`${who}：自选名单的对局只认名单里的`, async (t) => {
    const page = await open(t, mode, "r005");
    const { findGameRole, isSameGameRole } = await page.load("notes-claims.js");
    const game = Object.assign(page.current(), { scriptMode: "custom", scriptId: "", scriptName: "", customRoleIds: ["r001", "r006", "r4127"] });
    assert.equal(findGameRole("共情者", game).id, "r4127");
    assert.equal(findGameRole("小恶魔", game), null, "全库里有，名单里没有");
    page.judge();
    assert.deepEqual([page.player(3).roleInfo.roleId, counts(page.player(3).roleInfo)], ["r4127", TWO_NIGHTS]);

    // 名单里没有他：认不出来，记录留着，也不当成资料库里的那一个。
    game.customRoleIds = ["r001", "r006"];
    assert.equal(findGameRole("共情者", game), null);
    assert.ok(!isSameGameRole("共情者", "共情着", game));
    page.judge();
    assert.deepEqual([page.player(3).roleInfo.roleId, counts(page.player(3).roleInfo)], ["r4127", TWO_NIGHTS]);
    page.type("占卜师");
    assert.deepEqual(page.player(3).roleInfo.records, []);
  });
}

// 旅行者不在板子里，座位上写着他才算本局能用的角色：改名字的那一刻，座位上还没有新名字。
const travellers = read("roles", new Set(["r124", "r128", "r3920"])).map((role) => (role.id === "r128" ? { ...role, formerNames: ["从前的窃贼"] } : role));
const THIEF = [["r128", "3"]];

/** 9 号是后来加入的旅行者，写着 name；是窃贼的话，第 2 夜选了 3 号。isBlank：入座时还不知道他是谁，名字是后来填的。 */
async function openTraveller(t, mode, name = "窃贼", isBlank = false) {
  const page = await open(t, mode, "r005", [...newLibrary, ...travellers]);
  const role = isBlank ? null : travellers.find((item) => item.name === name) || null;
  const { id } = (await page.load("notes/notes-game-actions.js")).seatTraveller(page.current(), role);
  const { ensureRoleInfoMatchesClaim } = await page.load("notes/notes-role-info.js");
  const { handleNotesFieldChange } = await page.load("notes-actions.js");
  const seat = () => page.current().players.find((player) => player.id === id);
  const type = (...texts) => {
    const input = { dataset: { playerId: id, field: page.field }, type: "text", value: "", closest: (query) => (query === "[data-player-id][data-field]" ? input : null) };
    texts.forEach((text) => { input.value = text; handleNotesFieldChange(input, false); });
    handleNotesFieldChange(input, true);
  };
  const choose = (key, value) => {
    assert.ok(page.actions.updatePlayerDraftRoleInfo(id, "target", 0, key, value, { phaseType: "night", phaseNumber: 2 }));
    page.actions.persistPlayerDraft(id);
  };
  const rows = (info) => info.records.map((row) => [info.roleId, row.targetEntries[0]?.seat]);
  const timeline = () => page.current().dayRecords.flatMap((day) => day.abilityRecords).filter(({ playerId }) => playerId === id).map(({ roleName, text }) => [roleName, text]);
  if (seat()[page.field] !== name) type(name);
  if (name === "窃贼") {
    choose("seat", "3");
    assert.deepEqual([rows(seat().roleInfo), timeline()], [THIEF, [["窃贼", "目标 3"]]]);
  }
  return {
    ...page, id, seat, type, choose, rows, timeline,
    /** 保存、重新打开，再做一次和名字无关的修改：存着的，显示的，时间线上的。 */
    reopen() {
      page.notes.saveNotesState({ immediate: true });
      const game = page.notes.normalizeGame(JSON.parse(JSON.stringify(page.current())), 0);
      Object.assign(page.state.notes, { games: [game], activeGameId: game.id });
      page.state.notes.ui.playerDrafts = {};
      page.render();
      page.actions.cyclePlayerFieldValue(id, "condition");
      page.actions.persistPlayerDraft(id);
      const player = seat();
      const shown = ensureRoleInfoMatchesClaim(mode === "storyteller" ? { ...player, claim: player.trueRole } : player, page.current());
      return [rows(player.roleInfo), rows(shown), timeline().length];
    },
  };
}

for (const [who, mode, isBlank] of [["玩家", "player"], ["玩家，旅行者入座时没写角色", "player", true], ["说书人", "storyteller"]]) {
  test(`${who}：旅行者改成另一个旅行者，原来的记录清空；同一个旅行者的另一种写法不算`, async (t) => {
    for (const letters of [["官员"], ["", "官", "官员"], ["bureaucrat"]]) {
      const page = await openTraveller(t, mode, "窃贼", isBlank);
      page.type(...letters);
      assert.deepEqual([page.seat().roleInfo.records, page.timeline()], [[], []], `改成${letters.at(-1)}，当场就清空`);
      assert.deepEqual(page.reopen(), [[], [], 0], "重新打开也没有");
    }
    for (const name of ["thief", "从前的窃贼"]) {
      const page = await openTraveller(t, mode, "窃贼", isBlank);
      page.type(name);
      assert.deepEqual(page.rows(page.seat().roleInfo), THIEF, name);
      assert.deepEqual(page.reopen(), [THIEF, THIEF, 1], name);
      // 存着的编号资料里已经没有了，也还是同一个人。
      page.seat().roleInfo.roleId = "r9999";
      page.type("窃贼");
      assert.deepEqual(page.rows(page.seat().roleInfo), THIEF, `${name}，编号认不出来`);
    }
  });

  test(`${who}：旅行者改成普通角色，普通角色改成旅行者，原来的记录都清空`, async (t) => {
    const thief = await openTraveller(t, mode, "窃贼", isBlank);
    thief.type("占卜师");
    assert.deepEqual([thief.seat().roleInfo.records, thief.timeline()], [[], []]);
    assert.deepEqual(thief.reopen(), [[], [], 0]);

    const other = await openTraveller(t, mode, "占卜师");
    other.choose("seat", "3");
    assert.deepEqual(other.rows(other.seat().roleInfo), [["r006", "3"]]);
    other.type("官员");
    assert.deepEqual([other.seat().roleInfo.records, other.timeline()], [[], []]);
    assert.deepEqual(other.reopen(), [[], [], 0]);

    // 不是旅行者的座位写成了旅行者：本局还没有他，记录也清空（前一夜的仍在时间线上），等他真的加入，也不会冒出来。
    const page = await open(t, mode, "r4127", [...newLibrary, ...travellers]);
    page.type("官员");
    const history = [[1, "r4127", "结果 1"]];
    assert.deepEqual([page.player(3).roleInfo.records, page.timeline()], [[], history]);
    (await page.load("notes/notes-game-actions.js")).seatTraveller(page.current(), travellers.find(({ name }) => name === "官员"));
    page.judge();
    assert.deepEqual([page.player(3).roleInfo, page.timeline()], [{ version: 3, roleId: "r124", records: [] }, history]);
  });
}

// r3920「失忆的旅行者」的英文名就是一个 f，拼音打「疯子」会经过它。打字途中的其他情形在 notes-name-typing.test.js。
const LUNATIC = [[1, "5"], [2, "6"]];

/** 3 号是疯子，记了两夜。 */
async function openLunatic(t, mode) {
  const page = await open(t, mode, "", [...newLibrary, ...travellers, ...read("roles", new Set(["r039"]))], { [mode === "storyteller" ? "trueRole" : "claim"]: "疯子", roleInfo: undefined });
  page.current().dayRecords = [];
  for (const [night, seat] of LUNATIC) {
    assert.ok(page.actions.updatePlayerDraftRoleInfo(page.id, "target", 0, "seat", seat, { phaseType: "night", phaseNumber: night }));
    page.actions.persistPlayerDraft(page.id);
  }
  const nights = (info) => info.records.map((row) => [row.phaseNumber, row.targetEntries[0]?.seat]);
  const both = () => [nights(page.player(3).roleInfo), page.timeline()];
  const all = [LUNATIC, [[1, "r039", "目标 5"], [2, "r039", "目标 6"]]];
  assert.deepEqual(both(), all);
  return { ...page, nights, both, all };
}

for (const mode of ["player", "storyteller"]) {
  const who = mode === "player" ? "玩家" : "说书人";

  test(`${who}：用拼音把同一个名字重打一遍，路过旅行者的英文名，记录和时间线都在`, async (t) => {
    const page = await openLunatic(t, mode);
    page.type("", "f", "fe", "feng", "feng'z", "feng'zi", "疯子");
    assert.deepEqual(page.both(), page.all);
    page.type("");
    assert.deepEqual(page.both()[0], LUNATIC, "清空了那一栏，记录先留着");
    page.type("f", "fe", "feng", "feng'z", "feng'zi", "疯子");
    assert.deepEqual(page.both(), page.all);
    page.type("feng");
    assert.deepEqual(page.both(), page.all, "离开时还不是哪个角色的名字");
    page.type("f", "fa", "bureaucrat", "失忆的旅行者");
    assert.deepEqual(page.both(), [[], [[1, "r039", "目标 5"]]], "旅行者的全名算换了角色，前一夜的留作历史");
  });

  test(`${who}：时间线上同一个名字、另一个编号的条目，只在那个阶段会重写时才换掉`, async (t) => {
    for (const records of [[], [record(2, "0")]]) {
      const page = await open(t, mode, "r005", newLibrary, { roleInfo: { version: 3, roleId: "r4127", records } });
      const days = page.current().dayRecords;
      days[1].abilityRecords.push({ ...days[1].abilityRecords[0], id: `${mode}:day:2:${page.id}:r005:0`, phaseType: "day", text: "结果 白天" });
      page.judge();
      const rewritten = records.length ? [[2, "r4127", "结果 0"]] : [];
      assert.deepEqual(page.timeline().sort(), [[1, "r005", "结果 1"], [2, "r005", "结果 白天"], ...rewritten], `记录 ${records.length} 条`);
    }
  });
}

test("说书人：真实身份认不出来，又有「是疯子」标记，两份都有记录，改几次时间线都不多出来", async (t) => {
  for (const name of ["共情", "没有这个"]) {
    const page = await openLunatic(t, "storyteller");
    Object.assign(page.player(3), { trueRole: "共情者", roleInfo: infoOf("r4127"), storytellerNotes: "是疯子", overlayRoleInfo: page.player(3).roleInfo });
    const all = [[1, "r039", "目标 5"], [1, "r4127", "结果 1"], [2, "r039", "目标 6"], [2, "r4127", "结果 0"]];
    page.judge();
    assert.deepEqual(page.timeline().sort(), all);
    page.type(name);
    for (let count = 1; count <= 3; count += 1) {
      page.judge();
      assert.deepEqual(page.timeline().sort(), all, `${name}，第 ${count} 次`);
    }
  }
});

test("玩家：普通座位的声明历史里，纠正成旅行者也清空那条声明的记录", async (t) => {
  const page = await openLunatic(t, "player");
  page.type("占卜师");
  const { editClaim } = await page.load("notes/notes-claim-history.js");
  const [first] = page.player(3).claimHistory;
  const correct = (value) => {
    editClaim(page.current(), { dataset: { owner: page.id, claimKey: first.id, claimField: "role" }, value });
    return page.nights(page.player(3).claimHistory.find(({ id }) => id === first.id).roleInfo);
  };
  assert.deepEqual(correct("feng"), LUNATIC);
  assert.deepEqual(correct("疯子"), LUNATIC);
  assert.deepEqual(correct("失忆的旅行者"), []);
});

test("玩家：在声明历史里把旅行者纠正成另一个旅行者，那条声明存着的记录也清空", async (t) => {
  for (const [isMain, name] of [[true, "官员"], [false, "官员"], [true, "bureaucrat"], [false, "bureaucrat"]]) {
    const page = await openTraveller(t, "player");
    const { editClaim } = await page.load("notes/notes-claim-history.js");
    page.type("占卜师");
    const [first] = page.seat().claimHistory;
    assert.deepEqual([first.role, page.rows(first.roleInfo)], ["窃贼", THIEF]);
    // 设为主要以后，记录在座位上。
    const edit = (claimField, value = "") => {
      editClaim(page.current(), { dataset: { owner: page.id, claimKey: first.id, claimField }, value });
      return page.seat().claimHistory.find(({ id }) => id === first.id).roleInfo || page.seat().roleInfo;
    };
    if (isMain) assert.deepEqual(page.rows(edit("primary")), THIEF);
    assert.deepEqual(page.rows(edit("role", "thief")), THIEF, "同一个旅行者");
    assert.deepEqual(edit("role", name).records, [], name);
    edit("primary");
    assert.deepEqual([page.seat().claim, page.reopen()], [name, [[], [], 0]]);
  }
});

test("玩家：换了自称以后，原来那条声明带着自己的记录，设回主要就回来；纠正声明也算改名字", async (t) => {
  const start = async () => {
    const page = await open(t, "player", "r005");
    page.type("占卜师");
    const { editClaim } = await page.load("notes/notes-claim-history.js");
    const [first, second] = page.player(3).claimHistory;
    assert.deepEqual([first.role, counts(first.roleInfo), second.role], ["共情者", TWO_NIGHTS, "占卜师"]);
    const edit = (claimField, value = "") => {
      editClaim(page.current(), { dataset: { owner: page.id, claimKey: first.id, claimField }, value });
      page.judge();
      const { claim, roleInfo } = page.player(3);
      return [claim, roleInfo.roleId, counts(roleInfo)];
    };
    return edit;
  };

  const edit = await start();
  assert.deepEqual(edit("primary"), ["共情者", "r4127", TWO_NIGHTS]);
  assert.deepEqual(edit("role", "共情着"), ["共情着", "r4127", TWO_NIGHTS], "同一个角色");
  assert.deepEqual(edit("role", "洗衣妇"), ["洗衣妇", "r001", []]);

  // 不是主要的那条，纠正的是它自己存着的记录。
  const other = await start();
  assert.deepEqual(other("role", "洗衣妇"), ["占卜师", "r006", []]);
  assert.deepEqual(other("primary"), ["洗衣妇", "r001", []]);
});

test("说书人：记录跟着真实身份，自称怎么变都不动它，按自称看也不当成自称的", async (t) => {
  const page = await open(t, "storyteller", "r005", newLibrary, { claim: "占卜师" });
  const { getRoleInfoSummary } = await page.load("notes/notes-role-info.js");
  assert.equal(getRoleInfoSummary(page.player(3), page.current()), "--", "占卜师没有记过");
  for (const claim of ["洗衣妇", "没有这个", "", "占卜师"]) {
    page.actions.updatePlayerField(page.id, "claim", claim);
    page.actions.persistPlayerDraft(page.id);
    assert.deepEqual([page.player(3).roleInfo.roleId, counts(page.player(3).roleInfo)], ["r4127", TWO_NIGHTS], claim);
  }
  // 在时间线那一页（按自称看）保存，也不动真实身份的记录。
  page.state.notes.ui.activeTab = "timeline";
  page.judge();
  assert.deepEqual(counts(page.player(3).roleInfo), TWO_NIGHTS);
  page.state.notes.ui.activeTab = "storyteller";

  // 真实身份清空：记录先留着，不当成自称的；换成别人才清空。
  page.type("");
  assert.deepEqual(counts(page.player(3).roleInfo), TWO_NIGHTS);
  assert.equal(getRoleInfoSummary(page.player(3), page.current()), "--");
  page.type("占卜师");
  assert.deepEqual(page.player(3).roleInfo.records, []);
});

test("说书人：「是X」标记的那一份也一样，资料变了还在，换了标记才算另一个角色", async (t) => {
  const odd = (id, name) => ({ ...library.find((role) => role.id === "r005"), id, name, englishName: id, type: "outsider", setupMeta: { identityOverlay: { enabled: true } } });
  const real = (roleId) => ({ trueRole: "洗衣妇", roleInfo: { version: 3, roleId: "r001", records: [] }, storytellerNotes: "是怪人", overlayRoleInfo: infoOf(roleId) });
  const look = async (page) => {
    const { asOverlayRole, findOverlayRole } = await page.load("notes/notes-overlay-role.js");
    const { ensureRoleInfoMatchesClaim } = await page.load("notes/notes-role-info.js");
    const { findGameRole } = await page.load("notes-claims.js");
    const role = findOverlayRole(page.player(3), (name) => findGameRole(name, page.current()));
    return [role.id, counts(ensureRoleInfoMatchesClaim(asOverlayRole(page.player(3), role), page.current()))];
  };
  // 同名的另一个编号；已经没有的编号。
  for (const roleId of ["r9102", "r9999"]) {
    const page = await open(t, "storyteller", "", [...newLibrary, odd("r9101", "怪人"), odd("r9102", "怪人"), odd("r9103", "怪物")], real(roleId));
    assert.deepEqual(await look(page), ["r9101", TWO_NIGHTS], roleId);
    assert.ok(page.actions.updatePlayerDraftRoleInfo(page.id, "result", 0, "count", "2", { phaseType: "night", phaseNumber: 2 }, "r9101"));
    page.actions.persistPlayerDraft(page.id);
    assert.deepEqual([page.player(3).overlayRoleInfo.roleId, counts(page.player(3).overlayRoleInfo)], ["r9101", [[1, "1"], [2, "2"]]]);

    page.actions.updatePlayerField(page.id, "storytellerNotes", "是怪物");
    page.actions.persistPlayerDraft(page.id);
    assert.deepEqual(await look(page), ["r9103", []]);
    page.actions.updatePlayerField(page.id, "storytellerNotes", "是怪人");
    page.actions.persistPlayerDraft(page.id);
    assert.deepEqual(await look(page), ["r9101", [[1, "1"], [2, "2"]]], "换回来还在");
  }
});

test("复核：编号对不上不再当成资料不足；说书人对局里按自称看时仍然是", async (t) => {
  const catalog = { roles: newLibrary, scripts };
  const unclear = (page, reviewGame) => reviewGame(page.current(), catalog).some(({ kind, seats }) => kind === "unknown" && seats.includes(3));
  const player = await open(t, "player", "r005");
  const { reviewGame } = await player.load("notes/notes-review.js");
  assert.equal(unclear(player, reviewGame), false);
  player.player(3).roleInfo.records.push(record(5, "0"));
  assert.ok(reviewGame(player.current(), catalog).some(({ kind, message }) => kind === "timing" && message.startsWith("第5夜")), "记录有没有问题照样看得出来");

  const story = await open(t, "storyteller", "r4127", newLibrary, { claim: "占卜师" });
  assert.equal(unclear(story, (await story.load("notes/notes-review.js")).reviewGame), true);
});

test("回放和公开快照：别的声明的记录、说书人记的真实身份，都不当成这条自称的", async (t) => {
  const roles = newLibrary;
  const at = { phaseType: "night", phaseNumber: 2 };
  const claim = (id, role, extra = {}) => ({ id, playerId: "x", role, primary: true, occurredPhase: at, learnedPhase: at, publishedPhase: at, visibility: "public", ...extra });
  const page = await open(t, "player", "r005");
  const { restorePhase, publicPhase, buildDeductionInput } = await page.load("notes/notes-replay.js");
  const player = page.player(3);
  const open3 = (records) => records.map((row) => ({ ...row, visibility: "public", publishedPhase: at, learnedPhase: at }));
  player.roleInfo.records = open3(player.roleInfo.records);
  const shown = () => counts(publicPhase(page.current(), roles, at).players[2].roleInfo);
  player.claimHistory = [claim("a", "共情者")];
  assert.deepEqual(shown(), TWO_NIGHTS);
  // 公开说的是占卜师，私下才知道是共情者：公开的那一份里不能出现共情者的记录。
  player.claimHistory = [claim("b", "占卜师"), claim("a", "共情者", { visibility: "private", publishedPhase: null })];
  assert.deepEqual(shown(), []);
  assert.equal(publicPhase(page.current(), roles, at).players[2].claim, "占卜师");

  // 编号在资料里没有时，按自称找出哪些栏能带进推理。
  player.claimHistory = [claim("a", "共情者")];
  player.roleInfo.roleId = "r9999";
  assert.deepEqual(counts(buildDeductionInput(page.current(), { roles }).players[2].roleInfo), TWO_NIGHTS);

  const story = await open(t, "storyteller", "r4127", roles, { claim: "占卜师" });
  story.player(3).roleInfo.records = open3(story.player(3).roleInfo.records);
  assert.equal(restorePhase(story.current(), { at, roles }).players[2].roleInfo, undefined);
  story.player(3).claim = "共情者";
  assert.deepEqual(counts(restorePhase(story.current(), { at, roles }).players[2].roleInfo), TWO_NIGHTS);
});
