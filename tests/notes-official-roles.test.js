// 半兽人、炼金术士、巫师的资料改回官方现行版以后，照旧资料记过几夜的对局：打开、点一下「判断」、再记一夜，原来的记录都要在。
// 旧资料就是《逆天》现在用的那三个改编版的内容，只是编号和名字还是 r150 / r155 / r840 的。
// 对局按名字找到的角色，编号和记录旁边存的不一样时，一编辑就清空（notes-role-info.js），已经打开着的旧页面也是这样：
// 所以已上架的板子只能一直指向这三个编号，改编版的名字也不能和它们一样。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page.js");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const read = (directory, ids) => fs.readdirSync(path.join(LIBRARY, directory))
  .filter((name) => ids.has(name.split("-")[0]))
  .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY, directory, name), "utf8")));

const OLD_CONTENT = { r150: "r4161", r155: "r4162", r840: "r4163" };
const scripts = read("scripts", new Set(["s021", "s024", "s038", "s873"]));
const roles = read("roles", new Set([...scripts.flatMap(({ roleIds, travellerIds = [] }) => [...roleIds, ...travellerIds]), ...Object.keys(OLD_CONTENT)]));
const oldRoles = roles.map((role) => {
  const old = roles.find(({ id }) => id === OLD_CONTENT[role.id]);
  return old ? { ...old, id: role.id, name: role.name } : role;
});
const oldScripts = scripts.map((script) => (script.id !== "s873" ? script : JSON.parse(
  Object.entries(OLD_CONTENT).reduce((text, [id, own]) => text.replaceAll(`"${own}"`, `"${id}"`), JSON.stringify(script)))));

const setupOf = (scriptId) => ({ scriptMode: "script", scriptId, scriptName: scripts.find(({ id }) => id === scriptId).name, playerCount: 8 });
const night = (phaseNumber) => ({ phaseType: "night", phaseNumber });
const plain = (value) => JSON.parse(JSON.stringify(value));
/** 每条记录是哪一夜、写了什么；页面给没填的栏补的空行不算。 */
const filled = (entries) => plain(entries).filter((entry) => Object.keys(entry).length);
const recordsOf = (player) => player.roleInfo.records.map(({ phaseNumber, targetEntries, resultEntries }) => [phaseNumber, filled(targetEntries), filled(resultEntries)]);

/** 旧资料的页面里存下的对局，用新资料打开，像重新打开网站一样。 */
async function reopen(t, page, phase) {
  page.notes.flushNotesState();
  const stored = plain(page.current());
  const next = await openGuide(t, { roles, scripts, setup: { scriptMode: "free", playerCount: 5 }, seats: {} });
  const game = Object.assign(next.notes.normalizeGame(stored, 0), phase);
  Object.assign(next.state.notes, { games: [game], activeGameId: game.id });
  next.render();
  return { next, stored };
}

const actionsOf = (page) => page.load("notes/notes-player-actions.js");
async function write(page, seat, section, field, value, phase) {
  const actions = await actionsOf(page);
  const { id } = page.player(seat);
  actions.beginPlayerEdit(id);
  assert.ok(actions.updatePlayerDraftRoleInfo(id, section, 0, field, value, phase), `${seat} 号 ${field}`);
  actions.persistPlayerDraft(id);
  actions.finishPlayerEdit();
}
/** 点那名玩家的「判断」。 */
function tapJudgement(page, seat) {
  const { id } = page.player(seat);
  const button = page.buttons().find(({ dataset }) => dataset.notesAction === "cycle-player-field" && dataset.field === "alignment" && dataset.playerId === id);
  assert.ok(button, `${seat} 号的「判断」在页面上`);
  const before = page.player(seat).alignment;
  page.wait(1000);
  page.actions.handleNotesAction(button);
  assert.notEqual(page.player(seat).alignment, before);
}

test("说书人的旧对局：半兽人记过的每一夜都在，再记一夜也不丢；阵营照存着的，重新选身份才按镇民算", async (t) => {
  for (const scriptId of ["s021", "s024"]) {
    const others = scripts.find(({ id }) => id === scriptId).roleIds.map((id) => roles.find((role) => role.id === id));
    const pick = (type) => others.find((role) => role.type === type && role.id !== "r150").name;
    const old = await openGuide(t, {
      roles: oldRoles, scripts: oldScripts, phase: night(2), setup: setupOf(scriptId),
      seats: { 1: pick("townsfolk"), 2: "半兽人", 3: pick("minion") },
    });
    assert.equal(old.player(2).trueAlignment, "evil", "那时发给他的是恶魔");
    for (const [number, seat] of [[2, "5"], [3, "6"]]) {
      Object.assign(old.current(), night(number));
      old.render();
      old.goTo("半兽人");
      old.tap("pick-seat", seat);
      old.tap("guide-done");
    }
    const steps = plain(old.nights());
    const before = recordsOf(old.player(2));
    assert.deepEqual(before.map(([number, [target]]) => [number, target.seat]), [[2, "5"], [3, "6"]]);

    const { next } = await reopen(t, old, night(4));
    assert.deepEqual(recordsOf(next.player(2)), before, scriptId);
    next.goTo("半兽人");
    assert.match(next.step(), /唤醒半兽人/, "那一步的提示是官方版的");
    next.tap("pick-seat", "7");
    next.tap("guide-done");
    assert.deepEqual(recordsOf(next.player(2)).slice(0, 2), before, scriptId);
    assert.deepEqual(recordsOf(next.player(2)).map(([number, [target]]) => [number, target.seat]), [[2, "5"], [3, "6"], [4, "7"]]);
    assert.deepEqual([next.nights()[2], next.nights()[3]].map(plain), [steps[2], steps[3]], "做过的步骤还是做过的");

    const actions = await actionsOf(next);
    const { id } = next.player(2);
    assert.deepEqual([next.player(2).trueRole, next.player(2).trueAlignment], ["半兽人", "evil"]);
    for (const name of ["", "半兽人"]) actions.updatePlayerField(id, "trueRole", name);
    actions.persistPlayerDraft(id);
    assert.equal(next.player(2).trueAlignment, "good");
    assert.deepEqual(recordsOf(next.player(2)).slice(0, 2), before);
  }
});

test("说书人的旧对局：炼金术士、巫师那时没有要填的栏，写下的告知都在，新的栏也能记", async (t) => {
  const old = await openGuide(t, {
    roles: oldRoles, scripts: oldScripts, phase: night(1), setup: setupOf("s038"),
    seats: { 1: "炼金术士", 2: "巫师", 3: scripts.find(({ id }) => id === "s038").roleIds.map((id) => roles.find((role) => role.id === id)).find(({ type }) => type === "demon").name },
  });
  const told = { 炼金术士: "你的能力是亡骨魔", 巫师: "愿望：今晚无人死亡" };
  for (const [name, text] of Object.entries(told)) {
    old.goTo(name);
    old.type("data-message-text", text);
    old.tap("guide-done");
  }
  const steps = plain(old.nights()[1].steps);
  assert.equal(Object.keys(steps).length, 2);

  const { next } = await reopen(t, old, night(1));
  for (const [name, text] of Object.entries(told)) {
    next.goTo(name);
    assert.equal(next.message(), text);
  }
  await write(next, 1, "result", "role", "投毒者", night(1));
  await write(next, 2, "target", "wish", "复活 5 号", night(1));
  assert.deepEqual(plain(next.nights()[1].steps), steps);
  assert.deepEqual(recordsOf(next.player(1)), [[1, [], [{ role: "投毒者" }]]]);
  assert.deepEqual(recordsOf(next.player(2)).map(([, target]) => target), [[{ wish: "复活 5 号" }]]);
  assert.deepEqual([1, 2].map((seat) => next.player(seat).trueAlignment), ["evil", "good"], "存着的阵营不替他改");
});

test("玩家的旧对局：自称这三个角色的，点「判断」、再记一夜，写过的都在，旧资料里没有的栏也不丢", async (t) => {
  for (const [scriptId, seats] of Object.entries({
    s024: { 1: "半兽人", 2: "炼金术士" },
    s038: { 1: "炼金术士", 2: "巫师" },
    s873: { 1: "半兽人", 2: "炼金术士", 3: "巫师" }, // 板子里已经换成改编版，他们还是原来那三个编号
  })) {
    // 更早的资料里这两个角色有要填的栏，记过的还存着；`old_field` 是现在已经没有的栏。
    const kept = {
      半兽人: ["r150", [[night(2), [{ seat: "5" }], []], [night(3), [{ seat: "6" }], []]]],
      炼金术士: ["r155", [[night(1), [{ old_field: "5" }], [{ role: "投毒者", old_field: "亡骨魔" }]]]],
      巫师: ["r840", [[night(1), [{ wish: "今晚无人死亡", old_field: "3" }], [{ answer: "yes", price: "少一个外来者" }]]]],
    };
    const old = await openGuide(t, {
      roles: oldRoles, scripts: oldScripts, phase: night(3), setup: setupOf(scriptId),
      seats: Object.fromEntries(Object.entries(seats).map(([seat, claim]) => [seat, {
        claim, notes: `${claim}的笔记`, extraInfo: `${claim}说的话`, trueAlignment: "",
        roleInfo: { version: 3, roleId: kept[claim][0], records: kept[claim][1].map(([phase, targetEntries, resultEntries]) => ({ ...phase, targetEntries, resultEntries })) },
      }])),
    });
    Object.assign(old.current(), { mode: "player", selfSeat: 8 });
    old.state.notes.ui.activeTab = "players";

    const { next } = await reopen(t, old, { ...night(4), mode: "player" });
    next.state.notes.ui.activeTab = "players";
    next.render();
    const written = { 半兽人: ["target", "seat", "7", night(4)], 炼金术士: ["result", "role", "刺客", night(4)], 巫师: ["result", "price", "多一个爪牙", night(4)] };
    for (const [seat, claim] of Object.entries(seats).map(([seat, name]) => [Number(seat), name])) {
      const before = kept[claim][1].map(([{ phaseNumber }, target, result]) => [phaseNumber, target, result]);
      const where = `${scriptId} ${claim}`;
      assert.deepEqual(recordsOf(next.player(seat)), before, `${where}：打开`);
      tapJudgement(next, seat);
      assert.deepEqual(recordsOf(next.player(seat)), before, `${where}：点「判断」`);
      await write(next, seat, ...written[claim]);
      const [section, field, value] = written[claim];
      const added = [4, section === "target" ? [{ [field]: value }] : [], section === "result" ? [{ [field]: value }] : []];
      assert.deepEqual(recordsOf(next.player(seat)), [...before, added], `${where}：再记一夜`);
      assert.equal(next.player(seat).roleInfo.roleId, kept[claim][0]);
      assert.deepEqual([next.player(seat).claim, next.player(seat).notes, next.player(seat).extraInfo], [claim, `${claim}的笔记`, `${claim}说的话`]);
    }
    // 存下来再读一遍，还是这些。
    const again = next.notes.normalizeGame(plain(next.current()), 0);
    assert.deepEqual(again.players.map(recordsOf), next.current().players.map(recordsOf), scriptId);
  }
});

test("只有半兽人一个恶魔的旧对局：照常打开，不提示胜负，也不会说恶魔已死", async (t) => {
  const townsfolk = roles.filter(({ type, id }) => type === "townsfolk" && scripts.find((script) => script.id === "s021").roleIds.includes(id) && id !== "r150").slice(0, 7);
  const old = await openGuide(t, {
    roles: oldRoles, scripts: oldScripts, phase: night(3), setup: setupOf("s021"),
    seats: { ...Object.fromEntries(townsfolk.map(({ name }, index) => [index + 1, name])), 8: "半兽人" },
  });
  const { next } = await reopen(t, old, night(4));
  const { getLikelyEnding } = await next.load("notes/notes-storyteller-ending.js");
  assert.equal(getLikelyEnding(next.current()), null);
  next.player(8).status = "executed";
  assert.equal(getLikelyEnding(next.current()), null);
});
