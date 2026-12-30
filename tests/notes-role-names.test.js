// 对局里存的是角色的名字。角色改名以后（r4127「共情着」→「共情者」），旧对局、旧备份里还是旧名字：身份和每一夜的记录都要在，
// 再编辑也不能丢。不同的板子有同名的角色（r005 也叫「共情者」），说的是本局板子里的那个。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page.js");
const { afterRename } = require("./fixtures/renamed-role.js");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const read = (directory, ids) => fs.readdirSync(path.join(LIBRARY, directory))
  .filter((name) => ids.has(name.split("-")[0]))
  .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY, directory, name), "utf8")));

const scripts = read("scripts", new Set(["s037"]));
// 暗流涌动的共情者排在前面，和资料库里一样。
const roles = afterRename(read("roles", new Set([...scripts[0].roleIds, "r005"])));
const setup = { scriptMode: "script", scriptId: "s037", scriptName: "未来之主", playerCount: 8 };
const row = (phaseNumber, count) =>
  ({ phaseType: "night", phaseNumber, targetEntries: [], resultEntries: [{ count }] });
const empathInfo = () => ({ version: 3, roleId: "r4127", records: [row(1, "0"), row(2, "1")] });
const seats = () => ({
  1: { trueRole: "洗衣妇", claim: "洗衣妇", roleInfo: { version: 3, roleId: "r001", records: [
    { phaseType: "night", phaseNumber: 1, targetEntries: [], resultEntries: [{ seat1: "3", seat2: "4", role: "共情着" }] }] } },
  3: { trueRole: "共情着", claim: "共情着", roleInfo: empathInfo() },
  4: "占卜师", 5: "侍女", 6: "小恶魔", 7: "限",
});
const phase = { phaseType: "night", phaseNumber: 3 };
const open = (t, options = {}) => openGuide(t, { roles, scripts, seats: seats(), phase, setup, ...options });
const counts = (player) => player.roleInfo.records.map((record) => [record.phaseNumber, record.resultEntries[0]?.count]);

test("说书人的旧对局：旧名字下的身份和每一夜记录读得出来，再记一夜什么都不丢", async (t) => {
  const page = await open(t);
  const actions = await page.load("notes/notes-player-actions.js");
  const old = JSON.parse(JSON.stringify(page.current()));

  // 读存档、读备份、读分享都走 normalizeGame。
  const game = page.notes.normalizeGame(old, 0);
  assert.equal(game.players[2].trueRole, "共情着", "存着的字不改，云同步才不会以为每台设备都改过");
  assert.deepEqual(counts(game.players[2]), [[1, "0"], [2, "1"]]);
  Object.assign(page.state.notes, { games: [game], activeGameId: game.id });

  for (const tab of ["storyteller", "players"]) {
    page.state.notes.ui.activeTab = tab;
    const { id } = page.player(3);
    const night = tab === "players" ? 2 : 3;
    actions.beginPlayerEdit(id);
    assert.ok(actions.updatePlayerDraftRoleInfo(id, "result", 0, "count", "2", { phaseType: "night", phaseNumber: night }), tab);
    actions.persistPlayerDraft(id);
    actions.finishPlayerEdit();
    assert.equal(page.player(3).roleInfo.roleId, "r4127");
    assert.deepEqual(counts(page.player(3)), tab === "players" ? [[1, "0"], [2, "2"], [3, "2"]] : [[1, "0"], [2, "1"], [3, "2"]], tab);
  }
  page.render();
  assert.doesNotMatch(page.app.innerHTML, /formerNames/);
});

// 瞒天过海的 r050「热气球」换成了 r140「气球驾驶员」：编号和名字都变了，r050 的资料还在，只是没有板子用。
test("瞒天过海的旧对局：热气球认成气球驾驶员，每一夜的记录都在，再记一夜也不丢", async (t) => {
  const boards = read("scripts", new Set(["s008"]));
  assert.ok(boards[0].roleIds.includes("r140") && !boards[0].roleIds.includes("r050"));
  const known = read("roles", new Set([...boards[0].roleIds, "r050"]));
  const seat = (phaseNumber, value) => ({ phaseType: "night", phaseNumber, targetEntries: [], resultEntries: [{ seat: value }] });
  const page = await open(t, {
    roles: known, scripts: boards, setup: { ...setup, scriptId: "s008", scriptName: "瞒天过海" },
    seats: { 3: { trueRole: "热气球", claim: "热气球", roleInfo: { version: 3, roleId: "r050", records: [seat(1, "4"), seat(2, "5")] } } },
  });
  const actions = await page.load("notes/notes-player-actions.js");
  const read3 = () => page.player(3).roleInfo.records.map((record) => [record.phaseNumber, record.resultEntries[0]?.seat]);
  const { id } = page.player(3);
  for (const tab of ["storyteller", "players"]) {
    page.state.notes.ui.activeTab = tab;
    actions.beginPlayerEdit(id);
    assert.ok(actions.updatePlayerDraftRoleInfo(id, "result", 0, "seat", "6", { phaseType: "night", phaseNumber: 3 }), tab);
    actions.persistPlayerDraft(id);
    actions.finishPlayerEdit();
    assert.equal(page.player(3).roleInfo.roleId, "r140", tab);
    assert.deepEqual(read3(), [[1, "4"], [2, "5"], [3, "6"]], tab);
  }
  actions.updatePlayerField(id, "trueRole", "气球驾驶员");
  actions.persistPlayerDraft(id);
  assert.deepEqual(read3(), [[1, "4"], [2, "5"], [3, "6"]], "写成现在的名字也不清空");
});

// 换资料前开的一局：向导里每一步的键、说书人记的技能都写着那时的编号 r050。
async function openHoax(t) {
  const [board] = read("scripts", new Set(["s008"]));
  const before = JSON.parse(JSON.stringify(board).replaceAll('"r140"', '"r050"'));
  const known = read("roles", new Set([...board.roleIds, "r050"]));
  const page = await open(t, {
    roles: known.map(({ formerNames, ...role }) => role), scripts: [before], phase: { phaseType: "night", phaseNumber: 1 },
    setup: { ...setup, scriptId: "s008", scriptName: "瞒天过海" }, seats: { 3: "热气球", 4: "贵族" },
  });
  const { getInitialIdentities, getFormerRoles } = await page.load("notes/notes-storyteller-identity.js");
  return {
    page,
    confirm(name) { page.goTo(name); page.tap("guide-done"); },
    // 像重新打开页面一样：资料换成现在的，对局从存档里读。
    update() {
      Object.assign(page.state, { roles: structuredClone(known), scripts: [structuredClone(board)] });
      const game = page.notes.normalizeGame(JSON.parse(JSON.stringify(page.current())), 0);
      Object.assign(page.state.notes, { games: [game], activeGameId: game.id });
      page.render();
    },
    initial: () => getInitialIdentities(page.current()).get(page.player(3).id),
    former: () => getFormerRoles(page.current()).map(({ id }) => id),
  };
}

test("赛后结算：角色换过编号，首夜记着旧编号的人仍是同一个角色", async (t) => {
  const { page, confirm, update, initial, former } = await openHoax(t);
  confirm("热气球");
  const key = JSON.stringify([page.player(3).id, "r050"]);
  assert.equal(page.nights()[1].steps[key].status, "done");
  const before = initial();
  assert.deepEqual(before, { role: "热气球", alignment: "good" });

  update();
  const stored = JSON.stringify(page.current());
  assert.deepEqual(initial(), before);
  assert.deepEqual(former(), []);
  assert.equal(JSON.stringify(page.current()), stored, "只是读，存着的编号不改");

  // 换资料以后又记了一夜，写的是新编号；身份也写成了现在的名字。
  Object.assign(page.current(), { phaseNumber: 2 });
  page.render();
  confirm("气球驾驶员");
  assert.ok(page.nights()[2].steps[JSON.stringify([page.player(3).id, "r140"])]);
  assert.deepEqual(initial(), before);
  page.player(3).trueRole = "气球驾驶员";
  assert.deepEqual(initial(), { role: "气球驾驶员", alignment: "good" });
});

test("赛后结算：技能记录里的旧编号也一样；真换过角色的仍算换过，写的是现在的名字", async (t) => {
  const { page, update, initial, former } = await openHoax(t);
  const actions = await page.load("notes/notes-player-actions.js");
  const { id } = page.player(3);
  actions.beginPlayerEdit(id);
  assert.ok(actions.updatePlayerDraftRoleInfo(id, "result", 0, "seat", "4", { phaseType: "night", phaseNumber: 1 }));
  actions.persistPlayerDraft(id);
  actions.finishPlayerEdit();
  delete page.current().storyteller.nights;
  update();
  const items = page.current().dayRecords.flatMap((day) => day.abilityRecords);
  assert.deepEqual(items.map(({ roleId, source }) => [roleId, source]), [["r050", "storyteller"]]);
  assert.deepEqual(initial(), { role: "热气球", alignment: "good" });

  // 第 2 夜变成了别的角色：开局是谁由首夜的记录说。
  Object.assign(page.player(3), { trueRole: "洗脑师", trueAlignment: "evil", newRoleNight: 2 });
  assert.deepEqual(former(), ["r140"]);
  assert.deepEqual(initial(), { role: "气球驾驶员", alignment: "good" });
  // 查不到是什么时候换的，就不猜。
  delete page.player(3).newRoleNight;
  assert.deepEqual(initial(), { role: "", alignment: "" });
});

test("夜间向导有他那一步；把真实身份换成现在的名字，记录还在，也不算新入场", async (t) => {
  const page = await open(t);
  const actions = await page.load("notes/notes-player-actions.js");
  page.goTo("共情者");
  assert.match(page.html(), /共情者/);

  const { id } = page.player(3);
  actions.updatePlayerField(id, "trueRole", "共情者");
  actions.persistPlayerDraft(id);
  assert.equal(page.player(3).trueRole, "共情者");
  assert.equal(page.player(3).trueAlignment, "good");
  assert.ok(!page.player(3).newRoleFirstNight, "还是同一个角色");
  assert.deepEqual(counts(page.player(3)), [[1, "0"], [2, "1"]]);
});

test("玩家自己的旧对局：备份导入以后照样能改，换成现名也不清空", async (t) => {
  const page = await open(t);
  const actions = await page.load("notes/notes-player-actions.js");
  Object.assign(page.current(), { mode: "player", selfSeat: 3 });
  page.current().players.forEach((player) => { player.trueRole = ""; });
  const backup = JSON.parse(JSON.stringify(page.notes.createActiveGameBackup()));

  page.state.notes.games = [];
  const result = page.notes.importNotesBackup(backup);
  assert.ok(result, "导入成功");
  const game = page.state.notes.games.find((item) => item.players.length === 8);
  Object.assign(page.state.notes, { activeGameId: game.id });
  page.state.notes.ui.activeTab = "players";

  const { id } = page.player(3);
  assert.deepEqual(counts(page.player(3)), [[1, "0"], [2, "1"]]);
  assert.ok(actions.updatePlayerDraftRoleInfo(id, "result", 0, "count", "0", { phaseType: "night", phaseNumber: 3 }));
  actions.persistPlayerDraft(id);
  assert.deepEqual(counts(page.player(3)), [[1, "0"], [2, "1"], [3, "0"]]);

  actions.updatePlayerField(id, "claim", "共情者");
  actions.persistPlayerDraft(id);
  assert.equal(page.player(3).claim, "共情者");
  assert.deepEqual(counts(page.player(3)), [[1, "0"], [2, "1"], [3, "0"]]);
});

test("记录里的旧名字：选单选中现在的那一项，不多出一个「共情着」", async (t) => {
  const page = await open(t);
  const { renderRoleInfoFieldControl } = await page.load("notes/notes-role-info-fields.js");
  const field = roles.find(({ id }) => id === "r001").abilityData.interactionSchema.result.fields.find(({ type }) => type === "role");
  const html = renderRoleInfoFieldControl("result", 0, field, "共情着", page.current(), 8, { phaseType: "night", phaseNumber: 1 });
  assert.match(html, /<option value="共情者" selected>共情者<\/option>/);
  assert.doesNotMatch(html, /共情着/);
  // 谁都不认识的名字照旧单独列出来。
  assert.match(renderRoleInfoFieldControl("result", 0, field, "没有这个", page.current(), 8), /<option value="没有这个" selected>/);
});

test("获得的能力、换座位、私聊和声明，都是本局板子里的那个角色", async (t) => {
  const page = await open(t);
  const game = page.current();
  const { findAcquiredRole } = await page.load("notes/notes-acquired-abilities.js");
  assert.deepEqual(["共情者", "共情着"].map((name) => findAcquiredRole(name, game)?.id), ["r4127", "r4127"]);
  assert.equal(findAcquiredRole("共情者")?.id, "r005", "不知道是哪一局时，取第一个");

  const claims = await page.load("notes-claims.js");
  assert.equal(claims.findGameRole("共情者", game).id, "r4127");
  assert.ok(claims.isSameGameRole("共情者", "共情着", game));
  assert.ok(!claims.isSameGameRole("共情者", "洗衣妇", game));
  assert.ok(claims.isSameGameRole("没有这个", "没有这个", game));
  assert.ok(!claims.isSameGameRole("没有这个", "也没有", game));
  assert.ok(!claims.isSameGameRole("", "共情着", game));

  const { renderClaims } = await page.load("notes/notes-claim-history.js");
  page.player(5).claim = "共情者";
  assert.match(renderClaims(page.player(3), game), /重复声明：5号/);

  // 私聊里说的身份就是他自称的那个，不算另报一个。
  const { recordConversation } = await page.load("notes/notes-conversations.js");
  const answer = recordConversation(game, page.player(3).id, { at: phase, role: "共情者", fact: "1", note: "" });
  assert.equal(answer, "");
  assert.equal(page.player(3).claim, "共情着");
  assert.equal(page.player(3).roleInfo.records.length, 2);

  // 1 号的记录写着 3、4 号；座位换了，要跟着人走（按他的身份找到哪些栏是座位）。
  const { remapGameSeats } = await page.load("notes/notes-seat-remap.js");
  const moved = structuredClone(game);
  moved.players[0] = { ...moved.players[0], trueRole: "旧洗衣妇", claim: "旧洗衣妇" };
  const renamed = roles.map((role) => (role.id === "r001" ? { ...role, formerNames: ["旧洗衣妇"] } : role));
  remapGameSeats(moved, new Map([[3, 4], [4, 3]]), { roles: renamed });
  assert.deepEqual(moved.players[0].roleInfo.records[0].resultEntries[0], { seat1: "4", seat2: "3", role: "共情着" });
});

test("换座位：老记录里没有角色编号时，按本局的角色找出哪些栏是座位", async (t) => {
  const { remapGameSeats } = await (await open(t)).load("notes/notes-seat-remap.js");
  const role = (id, key) => ({ id, name: "同名", abilityData: { interactionSchema: { target: { fields: [{ key, type: "seat" }] } } } });
  const [other, ours] = [role("x1", "elsewhere"), role("x2", "seat")];
  const game = { mode: "player", players: [{ seat: 1, claim: "同名", roleInfo: { version: 3, records: [
    { phaseType: "night", phaseNumber: 1, targetEntries: [{ seat: "2" }], resultEntries: [] }] } }] };
  remapGameSeats(game, new Map([[2, 5]]), { roles: [other, ours], resolveRole: () => ours });
  assert.equal(game.players[0].roleInfo.records[0].targetEntries[0].seat, "5");
});

test("复核、真相比对和基准局：旧名字、现名是同一个角色", async (t) => {
  const page = await open(t);
  const game = page.current();
  const catalog = { roles, scripts };
  const { reviewGame } = await page.load("notes/notes-review.js");
  const claimed = (...names) => {
    const copy = structuredClone(game);
    copy.players[2].claimHistory = names.map((role, index) => ({ id: `c${index}`, role, primary: true }));
    return reviewGame(copy, catalog).some(({ kind }) => kind === "changed");
  };
  assert.equal(claimed("共情着", "共情者"), false);
  assert.equal(claimed("共情着", "洗衣妇"), true);

  const truth = [["洗衣妇", "good"], ["侍女", "good"], ["共情着", "good"], ["占卜师", "good"], ["气球驾驶员", "good"],
    ["小恶魔", "evil"], ["限", "evil"], ["月之子", "good"]];
  const settlement = { winner: "good", players: truth.map(([role, side], index) => ({
    id: game.players[index].id, seat: index + 1, initialRole: role, finalRole: role, initialAlignment: side, finalAlignment: side })) };
  const { matchTruth } = await page.load("replay/report-data.js");
  const audit = [{ initial: 6, demon: 6, evil: [6, 7], feasible: true }];
  assert.equal(matchTruth(game, settlement, roles, audit), audit[0]);
  assert.equal(matchTruth(game, settlement, roles.map(({ formerNames, ...role }) => role), audit), null, "认不出一个人，就不下结论");

  const { benchmark } = await page.load("replay/settlement.js");
  const { truth: fixture } = benchmark(game, settlement, roles);
  assert.deepEqual([fixture.demonSeat, fixture.minionSeats, fixture.partial], [6, [7], false]);
});

test("统计和成就：旧名字的那几局和现名的算在一起", async (t) => {
  const page = await open(t);
  const { summarize } = await page.load("statistics/summary.js");
  const { collectFacts } = await page.load("achievements/catalog.js");
  const catalog = roles.filter(({ id }) => id !== "r005");
  const played = (role) => ({
    id: role, mode: "player", selfSeat: 1, endedAt: "2026-12-01T00:00:00Z", phaseType: "day", phaseNumber: 2, dayRecords: [],
    players: [{ id: "a", seat: 1, status: "alive" }],
    settlement: { winner: "good", players: [{ id: "a", initialRole: role, finalRole: role, initialAlignment: "good", finalAlignment: "good" }] },
  });
  const games = [played("共情着"), played("共情者")];
  assert.deepEqual([...summarize(games, catalog).characters.values()].map(({ label, count }) => [label, count]), [["共情者", 2]]);
  assert.equal(collectFacts({ games, catalog }).roles, 1);

  // 全库里还有暗流涌动的「共情者」：看这一局是哪个板子的，图鉴里标过「玩过」的也不会再算一个。
  const inScript = games.map((game) => ({ ...game, scriptMode: "script", scriptId: "s037" }));
  const club = { book: { r4127: "玩过" } };
  assert.equal(collectFacts({ games: inScript, catalog: roles, scripts, club }).roles, 1);
  assert.equal(collectFacts({ games: inScript, catalog: roles, scripts, club: { book: { r005: "玩过" } } }).roles, 2);
  const custom = [{ ...games[1], scriptMode: "custom", customRoleIds: ["r4127"] }];
  assert.equal(collectFacts({ games: custom, catalog: roles, scripts, club }).roles, 1);
  // 猜没猜中恶魔也按这一局的角色看：全库里排在前面的「甲」是镇民，这个板子里的是恶魔。
  const pair = [{ id: "x1", name: "甲", type: "townsfolk" }, { id: "x2", name: "甲", type: "demon" }];
  const own = [{ id: "sx", name: "某板子", roleIds: ["x2"] }];
  const guessed = { ...played("甲"), scriptMode: "script", scriptId: "sx", phaseSnapshots: { 5: { players: [{ id: "a", guessedRole: "甲" }] } } };
  assert.equal(collectFacts({ games: [guessed], catalog: pair, scripts: own }).demonHits, 1);
  assert.equal(summarize([guessed], pair, false, own).hits, 1);
  assert.equal(summarize([guessed], pair).hits, 0, "不知道是哪个板子时取第一个");
});

test("改过名字的旅行者：读存档时仍在本局里，玩家的座位表也带着他", async (t) => {
  const visitor = { id: "r9001", name: "新名字", formerNames: ["旧名字"], type: "traveller", ability: "", abilityData: null };
  const page = await open(t, { roles: [...roles, visitor] });
  const old = JSON.parse(JSON.stringify(page.current()));
  old.players.push({ id: "t1", seat: 9, claim: "旧名字", trueRole: "旧名字", status: "alive", isTraveller: true, seatType: "traveller" });
  const game = page.notes.normalizeGame(old, 0);
  assert.deepEqual(game.travellerRoleIds, ["r9001"]);

  Object.assign(page.state.notes, { games: [game], activeGameId: game.id });
  const { describeSetup } = await page.load("rooms/host-tells.js");
  assert.deepEqual(describeSetup(game).travellers, { t1: "r9001" });

  // 板子也是：发给玩家手机的是现在的名字，对局里存着的不改。
  Object.assign(game, { scriptMode: "script", scriptId: "s402", scriptName: "果皇登基" });
  page.state.scripts = [...page.state.scripts, { id: "s402", name: "果帝登基", roleIds: [] }];
  assert.equal(describeSetup(game).script.name, "果帝登基");
  assert.equal(game.scriptName, "果皇登基");
});
