// 夜间信息：说书人在夜间向导里把「实际告知」的那段话发到玩家手机上，玩家按住才显示。发出去的只有那段话和第几夜；被瞒着的人
// 走的路和真有这个能力的人一样；谁在夜里收到了东西也是秘密，每台手机看起来都一样。
// 服务器是假的，真正的数据库规则由 scripts/check-room-tells.mjs 检查；真浏览器里的样子由 check-room-tells-live.mjs 走一遍。
const test = require("node:test");
const assert = require("node:assert/strict");
const { ACCOUNT, CODE, openHost, settle } = require("./fixtures/room-host");
const phone = require("./fixtures/room-guest");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");

const plain = (id, name, type, extra = {}) => ({ id, name, type, ability: `${name}的能力。`, firstNightReminder: `唤醒${name}。`, otherNightReminder: `唤醒${name}。`, abilityData: {}, ...extra });
const covered = (id, name, type) => plain(id, name, type, { setupMeta: { identityOverlay: { enabled: true } } });
const roles = [plain("r004", "厨师", "townsfolk"), plain("r005", "共情者", "townsfolk"), plain("r006", "士兵", "townsfolk", { firstNightReminder: "", otherNightReminder: "" }),
  plain("r007", "占卜师", "townsfolk"), plain("r008", "圣女", "townsfolk"), plain("r011", "投毒者", "minion"), plain("r012", "男爵", "minion"), plain("r021", "小恶魔", "demon"),
  plain("r030", "国王", "townsfolk", { ability: "恶魔知道你是国王。" }), plain("r031", "护士长", "townsfolk", { otherNightReminder: "唤醒护士长并让他指向一名玩家。唤醒恶魔。" }),
  covered("r015", "酒鬼", "outsider"), covered("r039", "疯子", "outsider"), covered("r121", "提线木偶", "minion")];
const TOLD = "你的邻座里有 1 名邪恶玩家";

/** 正在同步的说书人页面，停在夜间向导上。seats：{ 几号: 真实身份或各项 }，都已认领，除了 unclaimed 里的。 */
async function openNight(t, seats, { unclaimed = [], unsure = [], ...options } = {}) {
  const named = Object.fromEntries(Object.entries(seats).map(([seat, value]) => [seat, { name: "玩家" + seat, ...(typeof value === "string" ? { trueRole: value } : value) }]));
  const page = await openHost(t, { letters: true, tells: true, roles, seats: named, ...options });
  page.server.seats.forEach((item) => { if (!unclaimed.includes(item.seat)) item.claim = "claim-" + item.seat; });
  page.server.unsure = unsure.map((seat) => "claim-" + seat);
  await page.press();
  page.dialogs[0].close();
  const self = {
    ...page,
    line: () => page.app.innerHTML.match(/data-guide-phone>([\s\S]*?)<\/div>/)?.[1],
    said: () => self.line().match(/<p role="status">([^<]*)</)?.[1] || "",
    async tap(action, ...rest) {
      page.tap(action, ...rest);
      await settle();
    },
    /** 走到一步，写下要告诉他的话。 */
    write(role, text = TOLD) {
      page.goTo(role);
      page.type("data-message-text", text);
      page.render();
    },
    /** 点「发到他手机」，返回核对框。 */
    async check() {
      await self.tap("guide-phone");
      page.wait(1000);
      return box(page.dialogs.at(-1));
    },
    async look(ms = 20000) {
      page.later(ms);
      await page.tick();
    },
    sent: () => page.server.phones.filter(({ action }) => action === "send").map(({ payload }) => payload),
  };
  return self;
}
const box = (dialog) => ({
  dialog, html: dialog.innerHTML,
  button: dialog.querySelector("[data-letters-send]"),
  secret: dialog.querySelector("[data-tell-secret]"),
  problem: () => dialog.querySelector("[data-letters-result]").textContent,
  /** 能选的：[几号, 选没选]。 */
  rows: () => [...dialog.innerHTML.split("<details>")[0].matchAll(/data-tell-item="\d+"( checked)?>\s*<span><b>(\d+) 号/g)].map(([, on, seat]) => [Number(seat), Boolean(on)]),
  choose(seat, checked = true) {
    const item = dialog.innerHTML.split("<li>").find((part) => part.includes(`<b>${seat} 号`)).match(/data-tell-item="(\d+)"/)[1];
    dialog.onchange({ target: { dataset: { tellItem: item }, checked } });
  },
  agree() {
    dialog.querySelector("[data-tell-checked]").checked = true;
    dialog.onchange({ target: { dataset: {} } });
  },
  async confirm() {
    await dialog.querySelector("[data-letters-send]").onclick();
    await settle();
  },
});

test("发到他手机：先核对发给谁、发什么；发的就是说书人看到的那段话，没有角色、步骤和醉毒；看过了在那一步写明", async (t) => {
  const page = await openNight(t, { 1: { trueRole: "共情者", condition: "poisoned" }, 2: "小恶魔" });
  page.write("共情者");
  assert.match(page.line(), /data-notes-action="guide-phone">发到他手机</);
  assert.equal(page.sent().length, 0, "没按之前什么也没发");
  const check = await page.check();
  assert.deepEqual(check.rows(), [[1, true]]);
  assert.ok(check.html.includes(TOLD) && check.html.includes("第 2 夜") && check.html.includes("1 号 · 玩家1"));
  assert.equal(check.secret.hidden, true);
  await check.confirm();
  assert.equal(check.dialog.removed, true);
  assert.equal(check.dialog.innerHTML, "", "关掉就不留内容");
  const [{ page: from, turn, slot, ...rest }] = page.sent();
  assert.deepEqual(rest, { day: false, number: 2, text: TOLD, to: [{ claim: "claim-1", player: page.player(1).id }] });
  assert.match(slot, /^[a-f0-9]{32}$/);
  assert.ok(from && turn);
  assert.doesNotMatch(JSON.stringify(page.server.phones), /共情者|r005|中毒|poisoned/);
  assert.equal(page.said(), "已发给 1 号（手机还没收到）。");
  page.server.told["claim-1"][slot].got = true;
  await page.look();
  assert.equal(page.said(), "已发给 1 号（已收到，还没看）。");
  page.server.told["claim-1"][slot].seen = true;
  await page.look();
  assert.equal(page.said(), "已发给 1 号（已看）。");

  // 改过就写明；再发是换掉那一条，不会多出一条。
  page.write("共情者", "0");
  assert.match(page.said(), /发出后改过，还没重发/);
  const again = await page.check();
  assert.match(again.html, /发过，内容不一样，会换成新的/);
  await again.confirm();
  assert.equal(page.sent()[1].slot, slot);
  assert.deepEqual(Object.values(page.server.told["claim-1"]).map(({ text }) => text), ["0"]);
  assert.doesNotMatch(page.said(), /改过/);
  // 同样的内容不会再预先选好
  assert.deepEqual((await page.check()).rows(), [[1, false]]);
});

test("酒鬼、提线木偶、疯子装样子的那一步和真有这个能力的人一字不差；请求里没有真正的角色", async (t) => {
  const seen = [];
  for (const [role, storytellerNotes] of [["共情者", ""], ["共情者", "是酒鬼"], ["共情者", "是提线木偶"], ["小恶魔", ""], ["小恶魔", "是疯子"]]) {
    const page = await openNight(t, { 1: { trueRole: role, storytellerNotes }, 2: "士兵" });
    page.write(role);
    const line = page.line();
    const check = await page.check();
    assert.deepEqual(check.rows(), [[1, true]], storytellerNotes);
    assert.deepEqual([check.secret.hidden, check.button.disabled], [true, false], "不多问一句");
    await check.confirm();
    const [{ page: from, slot, turn, to, ...rest }] = page.sent();
    seen.push(JSON.stringify([line, check.html, page.line(), rest]));
    assert.doesNotMatch(JSON.stringify([page.server.phones, page.server.setups, page.server.calls]), /酒鬼|提线木偶|疯子|r015|r039|r121|storytellerNotes/);
  }
  assert.equal(new Set(seen).size, 1);
});

test("手改过的话里有中毒、醉酒或他真正的角色：只在核对框里多勾一次，没勾时写明，不会悄悄漏发", async (t) => {
  const page = await openNight(t, { 1: { trueRole: "共情者", storytellerNotes: "是酒鬼" }, 2: "占卜师" });
  for (const [role, text, asks] of [["共情者", "你其实是酒鬼", true], ["占卜师", "你中毒了", true], ["占卜师", "2 号是酒鬼吗", false]]) {
    page.write(role, text);
    const check = await page.check();
    assert.equal(check.secret.hidden, !asks, text);
    if (asks) {
      assert.equal(check.button.disabled, true);
      assert.match(check.dialog.querySelector("[data-letters-left]").textContent, /勾上之后才能发/);
      check.agree();
    }
    assert.equal(check.button.disabled, false);
    check.dialog.querySelector("[data-letters-cancel]").onclick();
  }
  assert.doesNotMatch(page.dialogs[0].innerHTML + page.dialogs[0].querySelector("[data-seats-result]").textContent, /酒鬼|中毒/);
  // 自动带出来的（送葬者得知的角色刚好是「酒鬼」）不问：只有被瞒着的人才会多出这一句。
  const { mentionsSecret } = await page.load("rooms/host-tells.js");
  const ask = (isRewritten) => mentionsSecret({ text: "酒鬼", isRewritten }, [page.player(1)], page.current());
  assert.deepEqual([ask(true), ask(false)], [true, false]);
});

test("同步换到别的页面、本页的笔记不是最新的：不能发，开着的核对框关掉或说明", async (t) => {
  const page = await openNight(t, { 1: "共情者" });
  page.write("共情者");
  const check = await page.check();
  page.otherTab().hold();
  await page.look(2000);
  assert.equal(check.dialog.removed, true);
  assert.equal(page.line(), "");
  assert.equal(page.sent().length, 0);

  const other = await openNight(t, { 1: "共情者" });
  other.write("共情者");
  const late = await other.check();
  other.storage.setItem("botc-game-notes-v3:account:" + ACCOUNT, "saved by the other tab");
  await late.confirm();
  assert.match(late.problem(), /没有发：另一个页面改过这份笔记/);
  assert.equal(other.sent().length, 0);
});

test("话可能是给别人看的（真实行动、恶魔知道你是…、还要叫醒别人）：不先选，要说书人自己选", async (t) => {
  const page = await openNight(t, { 1: "国王", 2: "护士长", 3: "小恶魔", 4: { trueRole: "共情者", storytellerNotes: "是提线木偶" } });
  for (const role of ["国王", "护士长"]) {
    page.write(role);
    const check = await page.check();
    assert.match(check.html, /不一定是给他本人看的/);
    assert.deepEqual(check.rows().map(([, on]) => on), Array(7).fill(false));
    assert.deepEqual([check.button.disabled, check.button.textContent], [true, "还没有选要发给谁"]);
    check.choose(3);
    await check.confirm();
    assert.deepEqual(page.sent().at(-1).to.map(({ claim }) => claim), ["claim-3"]);
  }
  page.write("提线木偶");
  assert.deepEqual((await page.check()).rows().map(([, on]) => on), Array(7).fill(false), "真实行动那一步");
});

test("巡山人选中了落难少女：新身份是告诉落难少女的，不先选巡山人；以为自己是巡山人的酒鬼也一样", async (t) => {
  const real = ["r064", "r071"].map((id) => getEncyclopediaData().roles.find((role) => role.id === id));
  const seen = [];
  for (const storytellerNotes of ["", "是酒鬼"]) {
    const page = await openNight(t, { 2: { trueRole: "巡山人", storytellerNotes }, 4: "落难少女" }, { roles: [...roles, ...real], unclaimed: [1, 3, 5, 6, 7] });
    page.write("巡山人", "你现在是 共情者");
    const [line, check] = [page.line(), await page.check()];
    assert.match(check.html, /不一定是给他本人看的/);
    assert.deepEqual(check.rows(), [[2, false], [4, false]]);
    assert.equal(check.button.disabled, true);
    check.choose(4);
    await check.confirm();
    assert.deepEqual(page.sent().map(({ to }) => to.map(({ claim }) => claim)), [["claim-4"]]);
    seen.push(JSON.stringify([line, check.html]));
  }
  assert.equal(seen[0], seen[1]);
});

test("爪牙信息、恶魔信息：发给该叫醒的人，以为自己是好人的不在里面；没认领的写明当面给看", async (t) => {
  const seats = { 1: "投毒者", 2: "男爵", 3: "小恶魔", 4: { trueRole: "共情者", storytellerNotes: "是提线木偶" }, 5: "厨师", 6: "士兵", 7: "占卜师" };
  const page = await openNight(t, seats, { unclaimed: [2], phase: { phaseType: "night", phaseNumber: 1 } });
  page.goTo("爪牙信息");
  assert.match(page.said(), /2 号还没认领座位，请当面给他看/);
  let check = await page.check();
  assert.deepEqual(check.rows(), [[1, true]]);
  assert.match(check.html, /还没认领，请当面给他们看：2 号 · 玩家2/);
  assert.match(check.html, /恶魔：3号\n爪牙：1号、2号/);
  await check.confirm();
  page.current().storyteller.bluffs = ["圣女", "国王", "护士长"];
  page.goTo("恶魔信息");
  check = await page.check();
  assert.deepEqual(check.rows(), [[3, true]]);
  await check.confirm();
  assert.deepEqual(page.sent().map(({ to }) => to.map(({ claim }) => claim)), [["claim-1"], ["claim-3"]]);
  assert.notEqual(page.sent()[0].slot, page.sent()[1].slot);

  // 确认之后魔典改了：不替他选，由说书人决定重发给谁。
  await page.tap("guide-done");
  Object.assign(page.player(5), { trueRole: "男爵", trueAlignment: "evil" });
  page.render();
  page.goTo("恶魔信息");
  assert.match((await page.check()).html, /不一定是给他本人看的/);
});

test("对不上是哪位玩家的先当面核对；没选的、没发成的、放不下的都写明是几号", async (t) => {
  const seats = { 1: "投毒者", 2: "男爵", 3: "小恶魔", 4: "共情者", 5: "厨师", 6: "士兵", 7: "占卜师" };
  const page = await openNight(t, seats, { unsure: [1], phase: { phaseType: "night", phaseNumber: 1 } });
  page.goTo("爪牙信息");
  const check = await page.check();
  assert.deepEqual(check.rows(), [[1, false], [2, true]]);
  assert.match(check.html, /请先当面看他的手机/);
  await check.confirm();
  assert.match(page.said(), /已发给 2 号（手机还没收到）。1 号已认领，还没发。/);

  page.goTo("共情者");
  page.write("共情者");
  const late = await page.check();
  page.server.seats[3].claim = "claim-new"; // 核对的时候换了人
  await late.confirm();
  assert.match(page.said(), /4 号没有发成：刚才那个人已经不在这个座位上了/);

  page.server.told["claim-5"] = Object.fromEntries(Array.from({ length: 30 }, (_, index) => ["old" + index, { text: "x", got: true, seen: true }]));
  page.write("厨师");
  await (await page.check()).confirm();
  assert.match(page.said(), /5 号没有发成：他手机上已经有 30 条/);

  // 发过身份的那次认领，已经核对过。
  page.server.sent["claim-1"] = {};
  page.goTo("爪牙信息");
  assert.deepEqual((await page.check()).rows(), [[1, true], [2, false]]);
});

test("撤回；他退出或换座后写明不在他手机上了；刷新页面后还认得出发过", async (t) => {
  const page = await openNight(t, { 1: "共情者", 2: "占卜师" });
  page.write("共情者");
  await (await page.check()).confirm();
  page.popups.answer = false;
  await page.tap("guide-phone-recall");
  assert.equal(Object.keys(page.server.told["claim-1"]).length, 1, "先问一句");
  page.popups.answer = true;
  await page.tap("guide-phone-recall");
  assert.equal(page.said(), "已撤回，手机上看不到了。撤回之前没有看过的记录。");
  assert.doesNotMatch(page.line(), /guide-phone-recall/);
  await (await page.check()).confirm();
  const { slot } = page.sent().at(-1);

  // 本机记着的不在对局里：撤销、导出、分享都不带着它，也不会因为撤销就忘掉。
  assert.equal(JSON.stringify(page.notes.getNotesState?.() ?? page.state.notes.games).includes(slot), false);
  const stored = [...Object.entries(page.server.told)].length && page.storage.getItem("notes-room-tells:" + CODE);
  assert.ok(stored.includes(slot));

  page.server.seats[0].claim = "claim-other";
  await page.look();
  assert.match(page.said(), /1 号发过，但已经不在他手机上了/);
  assert.match(page.line(), /guide-phone"/);

  // 关掉房间就忘掉。
  await page.press();
  global.confirm = () => true;
  await page.dialogs[0].querySelector("[data-close-room]").onclick();
  await settle();
  assert.equal(page.storage.getItem("notes-room-tells:" + CODE), null);
  assert.equal(page.line(), "");
});

test("没写进去的说清楚：别的页面在同步、之后又发过、断网；断网时可能其实发到了，再发还是同一条", async (t) => {
  const page = await openNight(t, { 1: "共情者" });
  page.write("共情者");
  const check = await page.check();
  page.server.answers["tell:send"] = { body: { superseded: true } };
  await check.confirm();
  assert.match(check.problem(), /没有发：这个房间已经由另一个页面同步/);
  page.server.answers["tell:send"] = { body: { stale: true } };
  await check.confirm();
  assert.match(check.problem(), /没有发：在这之后已经发过或撤回过别的/);
  delete page.server.answers["tell:send"];
  page.server.tells = "offline";
  await check.confirm();
  assert.match(check.problem(), /没有确认发成/);
  page.server.tells = true;
  await check.confirm();
  const slots = page.sent().map(({ slot }) => slot);
  assert.deepEqual([slots.length, new Set(slots).size], [4, 1]);
  const turns = page.sent().map(({ turn }) => turn);
  assert.deepEqual(turns, [...turns].sort((a, b) => a - b));
  assert.equal(new Set(turns).size, 4);
});

test("笔记遮着：没有按钮，开着的核对框关掉，不再问；空的、太长的不能发；连点两下不算数", async (t) => {
  const page = await openNight(t, { 1: "共情者" });
  page.write("共情者", "");
  await page.tap("guide-phone");
  assert.match(page.popups.alert.at(-1), /请先填写实际告知内容/);
  page.write("共情者", "长".repeat(301));
  let check = await page.check();
  assert.match(check.html, /最多 300 个字，现在有 301 个/);
  assert.equal(check.button.disabled, true);
  check.dialog.querySelector("[data-letters-cancel]").onclick();

  page.write("共情者");
  await page.tap("guide-phone");
  check = box(page.dialogs.at(-1));
  await check.confirm();
  assert.equal(page.sent().length, 0, "刚打开就按到确认：是连点的第二下");
  page.state.notes.ui.hiddenGame = page.current().id;
  await page.look();
  assert.equal(check.dialog.removed, true);
  assert.equal(page.line(), "");
  const asked = page.server.phones.length;
  await page.look();
  assert.equal(page.server.phones.length, asked);
});

test("面板上只有一个每桌都一样的「夜间信息」按钮；谁收到几条写在它打开的框里，可以整座撤回", async (t) => {
  const page = await openNight(t, { 1: "共情者", 2: "占卜师" });
  page.write("共情者");
  await (await page.check()).confirm();
  await page.press();
  const panel = page.dialogs[0];
  const seats = panel.querySelector("[data-seats]").querySelector("ul").innerHTML;
  assert.equal(panel.querySelector("[data-tells-all]").hidden, false);
  assert.doesNotMatch(seats.replace(/1 号|玩家1|claim-1/g, "").split("</li>")[0], /夜间|条/);
  panel.querySelector("[data-tells-all]").onclick();
  await settle();
  const list = page.dialogs.at(-1);
  const rows = () => list.querySelector("ul").innerHTML;
  assert.match(rows(), /1 号 · 玩家1[\s\S]*1 条，看过 0 条[\s\S]*data-tells-recall="claim-1"[\s\S]*2 号[\s\S]*没有/);
  assert.doesNotMatch(rows() + list.innerHTML, new RegExp(TOLD + "|共情者"));
  await list.querySelector("ul").onclick({ target: { closest: () => ({ dataset: { tellsRecall: "claim-1" } }) } });
  await settle();
  assert.match(list.querySelector("[data-letters-result]").textContent, /已撤回/);
  assert.doesNotMatch(rows(), /data-tells-recall/);
});

test("座位表：旅行者的角色公开，别人的都不发；自选的角色几乎就是在场角色时不发名单；没变就不再写", async (t) => {
  const page = await openNight(t, { 1: "共情者", 2: { trueRole: "小恶魔", storytellerNotes: "是疯子" } });
  const setup = () => {
    const { page: from, turn, ...rest } = page.server.setups.at(-1).payload;
    return rest;
  };
  assert.deepEqual(setup(), { match: page.current().id, residents: 7, script: { mode: "free", id: "", name: "", roles: [], fabled: [] }, travellers: {} });
  assert.doesNotMatch(JSON.stringify(page.server.setups), /共情者|小恶魔|疯子|r005|r021|r039/);
  await page.look(20000);
  assert.equal(page.server.setups.length, 1);
  Object.assign(page.current(), { scriptMode: "custom", scriptName: "自选", customRoleIds: roles.slice(0, 12).map(({ id }) => id) });
  await page.look();
  assert.deepEqual(setup().script, { mode: "custom", id: "", name: "自选", short: true, roles: [], fabled: [] });
  page.current().customRoleIds = roles.slice(0, 13).map(({ id }) => id);
  await page.look();
  assert.equal(setup().script.roles.length, 13);
  assert.equal(setup().script.short, undefined);
  // 没写成不影响同步，过一会儿再试，越来越慢。
  page.server.answers["setup:write"] = { status: 500, body: { message: "boom" } };
  page.current().scriptName = "改名";
  const before = page.server.setups.length;
  for (let index = 0; index < 10; index += 1) await page.look(2000);
  assert.ok(page.server.setups.length - before <= 4);
  page.server.answers["setup:write"] = { body: { superseded: true } };
  page.later(100000);
  const refused = page.server.setups.length;
  for (let index = 0; index < 10; index += 1) await page.look(2000);
  assert.ok(page.server.setups.length - refused <= 3);
  assert.equal(page.button.textContent, "多人房间 · 同步中 7/7");
});

test("网很慢：等的时候走到了别的步骤，或者正举着「大字展示」给别人看，核对框不会这时弹出来", async (t) => {
  const page = await openNight(t, { 1: "共情者", 2: "占卜师" });
  page.write("占卜师", "给 2 号的话");
  page.write("共情者");
  let go;
  page.server.slow = () => new Promise((resolve) => { go = resolve; });
  const boxes = () => page.dialogs.filter(({ innerHTML }) => innerHTML.includes("核对要发的内容")).length;
  await page.tap("guide-phone");
  page.goTo("占卜师");
  go();
  await settle();
  assert.equal(boxes(), 0);
  page.goTo("共情者");
  assert.match(page.said(), /刚才没有打开核对框，请再点一次/);
  await page.tap("guide-phone");
  await page.tap("guide-show");
  go();
  await settle();
  assert.equal(boxes(), 0, "大字展示还举着");
});

test("话是给别人看的几种写法都认得出：唤醒某人的目标、唤醒他和对方、通知那名玩家；只叫醒他自己的不多问", async (t) => {
  const page = await openNight(t, { 1: "共情者" });
  const { isForOthers } = await page.load("rooms/host-tells.js");
  const ask = (name, reminder) => isForOthers({ role: { name, ability: "" } }, reminder);
  for (const [name, reminder] of [["洗脑师", "让洗脑师重新入睡。唤醒洗脑师的目标。"], ["镜像双子", "分别独自唤醒镜像双子和对立双子，告知他们。"],
    ["鹰身女妖", "唤醒鹰身女妖，让她选择两名玩家。在鹰身女妖入睡后通知第一名玩家。"], ["麻脸巫婆", "唤醒麻脸巫婆。在麻脸巫婆入睡后通知该玩家角色变化。"],
    ["守夜人", "唤醒守夜人。在守夜人入睡后通知那名玩家谁是守夜人。"], ["驱魔人", "唤醒驱魔人。在驱魔人入睡后通知该恶魔谁是驱魔人。"], ["狐媚娘", "唤醒她选择的玩家并通知他阵营变化。"]]) {
    assert.equal(ask(name, reminder), true, name);
  }
  for (const [name, reminder] of [["共情者", "唤醒共情者，用手势告知他数字。"], ["占卜师", "唤醒占卜师，让他选择两名玩家。告知他其中有没有恶魔。"],
    ["送葬者", "唤醒送葬者，对他展示角色标记。"], ["异教领袖", "将他唤醒并通知他最新阵营。"], ["守鸦人", "如果守鸦人今晚死亡，唤醒他。"]]) {
    assert.equal(ask(name, reminder), false, name);
  }
});

test("发给别人：每个步骤都有，收着，不先选；特意发给别人的不会说他不该收到", async (t) => {
  const page = await openNight(t, { 1: "共情者", 2: "占卜师" });
  page.write("共情者");
  const check = await page.check();
  assert.match(check.html, /<details><summary>发给别人<\/summary>[\s\S]*2 号 · 玩家2/);
  assert.doesNotMatch(check.html.split("<details>")[1], / checked/);
  check.choose(1, false);
  check.choose(2);
  await check.confirm();
  assert.deepEqual(page.sent()[0].to.map(({ claim }) => claim), ["claim-2"]);
  assert.equal(page.said(), "已发给 2 号（手机还没收到）。1 号已认领，还没发。");
});

test("那一行说的都从现状推出来：刷新后先不说不在了；换了认领重发就不再提旧的；后来才认领的写明还没发", async (t) => {
  const seats = { 1: "投毒者", 2: "男爵", 3: "小恶魔", 4: "共情者", 5: "厨师", 6: "士兵", 7: "占卜师" };
  const page = await openNight(t, seats, { unclaimed: [2], phase: { phaseType: "night", phaseNumber: 1 } });
  page.goTo("爪牙信息");
  await (await page.check()).confirm();
  page.server.seats[1].claim = "claim-2";
  await page.look();
  assert.equal(page.said(), "已发给 1 号（手机还没收到）。2 号已认领，还没发。");

  page.server.seats[0].claim = "claim-again";
  await page.look();
  assert.match(page.said(), /1 号发过，但已经不在他手机上了/);
  await (await page.check()).confirm();
  assert.equal(page.said(), "已发给 1 号（手机还没收到）、2 号（手机还没收到）。");

  // 旧的那次认领不再提：整座撤回之后也不会冒出来
  await page.press();
  page.dialogs[0].querySelector("[data-tells-all]").onclick();
  await settle();
  const list = page.dialogs.at(-1);
  await list.querySelector("ul").onclick({ target: { closest: () => ({ dataset: { tellsRecall: "claim-again" } }) } });
  list.querySelector("[data-letters-cancel]").onclick();
  page.dialogs[0].close();
  page.render();
  assert.equal(page.said(), "已发给 2 号（手机还没收到）。1 号已认领，还没发。");
  await (await page.check()).confirm();

  // 刷新：读到名单之前不下结论。
  page.server.answers["tell:list"] = { status: 500, body: { message: "boom" } };
  const { resumeRoom } = await page.load("rooms/host.js");
  page.state.notes.ui.screen = "home";
  await page.look(2000);
  page.state.notes.ui.screen = "game";
  await resumeRoom();
  await settle();
  assert.equal(page.said(), "正在看手机收到没有…");
  delete page.server.answers["tell:list"];
  await page.look(60000);
  assert.match(page.said(), /^已发给 1 号/);
});

test("魔典改了，现在不该看到这一步的人：写明是几号，可以只撤回他们的", async (t) => {
  const seats = { 1: "投毒者", 2: "男爵", 3: "小恶魔", 4: "共情者", 5: "厨师", 6: "士兵", 7: "占卜师" };
  const page = await openNight(t, seats, { phase: { phaseType: "night", phaseNumber: 1 } });
  page.goTo("爪牙信息");
  await (await page.check()).confirm();
  Object.assign(page.player(1), { trueRole: "厨师", trueAlignment: "good" });
  Object.assign(page.player(5), { trueRole: "投毒者", trueAlignment: "evil" });
  page.render();
  assert.equal(page.said(), "已发给 1 号（手机还没收到）、2 号（手机还没收到）。发出后改过，还没重发：2 号。1 号现在不在这一步里，手机上还是之前发的。5 号已认领，还没发。");
  await page.tap("guide-phone-drop", "只撤回 1 号");
  assert.deepEqual([1, 2].map((seat) => Object.keys(page.server.told["claim-" + seat]).length), [0, 1]);
  assert.doesNotMatch(page.line(), /guide-phone-drop/);
  assert.match(page.popups.confirm.at(-1), /撤回发给 1 号的内容/);
});

test("回答丢了：不确定手机上是哪一版，就这么写，也不当成「同样的内容」", async (t) => {
  const page = await openNight(t, { 1: "共情者" });
  page.write("共情者", "1");
  await (await page.check()).confirm();
  page.write("共情者", "2");
  const check = await page.check();
  page.server.lost = "send";
  await check.confirm();
  assert.match(check.problem(), /没有确认发成/);
  check.dialog.querySelector("[data-letters-cancel]").onclick();
  page.server.lost = "";
  page.write("共情者", "1");
  await page.look();
  assert.match(page.said(), /不确定是哪一版/);
  const again = await page.check();
  assert.match(again.html, /上次没有确认发成，会换成现在这段/);
  assert.deepEqual(again.rows(), [[1, true]]);
  // 肯定没写进去的，还是原来的样子
  page.server.answers["tell:send"] = { body: { stale: true } };
  page.server.told["claim-1"][page.sent()[0].slot].text = "1";
  await again.confirm();
  assert.match(again.problem(), /没有写入/);
});

test("服务器说没有写入、那个人已经不在：本机记的还是原来的样子", async (t) => {
  const page = await openNight(t, { 1: "共情者" });
  page.write("共情者", "1");
  await (await page.check()).confirm();
  page.write("共情者", "2");
  let check = await page.check();
  page.server.answers["tell:send"] = { body: { stale: true } };
  await check.confirm();
  check.dialog.querySelector("[data-letters-cancel]").onclick();
  delete page.server.answers["tell:send"];
  await page.look();
  assert.match(page.said(), /手机还没收到）。发出后改过，还没重发：1 号。/);

  check = await page.check();
  page.server.seats[0].claim = "claim-new"; // 核对的时候他换了手机
  await check.confirm();
  await page.look();
  assert.match(page.said(), /1 号发过，但已经不在他手机上了/);
  assert.match(page.said(), /1 号没有发成：刚才那个人已经不在这个座位上了/);
});

test("正在发的时候不顺带看名单：回来的回答才是最新的", async (t) => {
  const page = await openNight(t, { 1: "共情者" });
  page.write("共情者");
  const check = await page.check();
  let go;
  page.server.slow = () => new Promise((resolve) => { go = resolve; });
  void check.dialog.querySelector("[data-letters-send]").onclick();
  await settle();
  const asked = page.server.phones.length;
  await page.look(60000);
  assert.equal(page.server.phones.length, asked);
  page.server.slow = null;
  go();
  await settle();
  assert.equal(page.said(), "已发给 1 号（手机还没收到）。");
});

test("前一步还在路上，后一步发成了：后一步的记录还在，不会重复发", async (t) => {
  const page = await openNight(t, { 1: "共情者", 2: "占卜师" });
  page.write("共情者");
  const first = await page.check();
  let go;
  page.server.slow = (action, payload) => action === "send" && payload.text === TOLD && new Promise((resolve) => { go = resolve; });
  void first.dialog.querySelector("[data-letters-send]").onclick();
  await settle();
  first.dialog.onclose(); // 连按两次 Esc
  page.write("占卜师", "没有恶魔");
  const second = await page.check();
  await second.confirm();
  go();
  await settle();
  assert.match(page.said(), /已发给 2 号/);
  page.goTo("共情者");
  assert.match(page.said() + page.popups.alert.join(), /没有发|没有确认|没发成/);
  assert.equal(Object.keys(page.server.told["claim-2"]).length, 1);
});

test("连点两下「取消」不会落到「确认继续」上；正在发时房间没了，只说房间的事", async (t) => {
  const page = await openNight(t, { 1: "共情者", 2: "占卜师" });
  page.write("共情者");
  let check = await page.check();
  check.dialog.querySelector("[data-letters-cancel]").onclick();
  const title = page.title();
  page.tap("guide-done", "", 100);
  assert.equal(page.title(), title);

  page.wait(1000);
  check = await page.check();
  page.server.answers["tell:send"] = { status: 400, body: { code: "P0001", message: "unavailable" } };
  const alerts = page.popups.alert.length;
  await check.confirm();
  assert.deepEqual(page.popups.alert.slice(alerts), ["房间已失效，请重新创建。"]);
});

test("旅行者的「真实身份」换成了别的角色：座位表里还是他公开的那个，不把爪牙写出去", async (t) => {
  const apprentice = plain("r148", "学徒", "traveller");
  const seats = { 7: { trueRole: "投毒者", claim: "学徒", isTraveller: true, seatType: "traveller" } };
  const page = await openNight(t, seats, { roles: [...roles, apprentice] });
  const { travellers } = page.server.setups.at(-1).payload;
  assert.deepEqual(travellers, { [page.player(7).id]: "r148" });
  page.player(7).claim = "";
  await page.look();
  assert.deepEqual(page.server.setups.at(-1).payload.travellers, { [page.player(7).id]: "" });
  assert.doesNotMatch(JSON.stringify(page.server.setups), /r011/);
});

test("数据库只执行了一部分：没有夜间信息的入口，只问一次，别的照常", async (t) => {
  for (const options of [{ old: true, letters: false, tells: false }, { letters: false, tells: false }, { tells: false }]) {
    const page = await openNight(t, { 1: "共情者" }, options);
    page.write("共情者");
    assert.equal(page.line(), "", JSON.stringify(options));
    for (let index = 0; index < 5; index += 1) await page.look();
    assert.ok(page.server.setups.length <= 1);
    assert.equal(page.server.phones.length, 0);
    await page.press();
    assert.equal(page.dialogs[0].querySelector("[data-tells-all]").hidden, true);
    assert.match(page.button.textContent, options.old ? /多人房间/ : /同步中/);
  }
});

// ---------------------------------------------------------------------------------------------------
// 玩家手机

const tell = (id, text, extra = {}) => ({ id, kind: "tell", seen: false, content: { day: false, number: 1, text }, ...extra });
const READY = { ready: false };
const openPhone = (t, letters, options) => phone.openRoom(t, { letters: true, setup: READY, stored: phone.saved,
  answers: { state: () => ({ mine: phone.seat(1), letters: letters() }) }, ...options });
const shownOn = (page) => ["tells", "tells-card", "tells-hold", "tells-tap"].map((name) => {
  const { hidden, disabled, textContent, innerHTML } = page.data(name);
  return { hidden, disabled, textContent, innerHTML };
});
const hold = (page) => page.data("tells-hold").onpointerdown({ button: 0, pointerId: 1 });

test("谁收到了夜间信息看不出来：没收到、收到、看过的手机一模一样，来了新的也不提示", async (t) => {
  let letters = [];
  const page = await openPhone(t, () => letters);
  assert.equal(page.data("tells").hidden, false);
  hold(page);
  assert.match(page.data("tells-card").innerHTML, /说书人还没有发过内容/);
  page.data("tells-hold").onpointerup();
  const empty = shownOn(page);
  letters = [tell("a", TOLD)];
  await page.tick();
  assert.deepEqual(shownOn(page), empty);
  assert.equal(page.room.calls.at(-1).payload.seen, undefined);
  await page.tick();
  assert.deepEqual(page.room.calls.at(-1).payload.letters, ["a"], "收到了就告诉说书人，也不用再带内容回来");
  hold(page);
  assert.match(page.data("tells-card").innerHTML, new RegExp(`第 1 夜[\\s\\S]*${TOLD}`));
  await page.settle();
  page.data("tells-hold").onpointerup();
  assert.deepEqual(shownOn(page), empty);
  assert.ok(page.room.calls.some(({ payload }) => payload.seen?.includes("a")));
  assert.equal([...page.storage.values()].join("").includes(TOLD), false, "不存到本机");
});

test("手机上的那一块不看有没有内容：座位表还没读到、读不到时，收到过的和没收到过的一样", async (t) => {
  for (const [setup, known] of [[() => new Promise(() => {}), true], [() => { throw new TypeError("Failed to fetch"); }, true], [() => new Promise(() => {}), false]]) {
    const hidden = [];
    for (const letters of [[], [tell("a", TOLD)]]) {
      const page = await phone.openRoom(t, { letters: true, setup, stored: phone.saved, answers: { state: { mine: phone.seat(1), letters, tells: known } } });
      hidden.push(page.data("tells").hidden);
    }
    assert.deepEqual(hidden, [!known, !known]);
  }
});

test("刚切回来就按住：连上以后换成内容，之后才算看过", async (t) => {
  const page = await openPhone(t, () => [tell("a", TOLD)]);
  await page.show(true);
  let go;
  page.room.answers.state = async () => {
    await new Promise((resolve) => { go = resolve; });
    return { mine: phone.seat(1), letters: [tell("a", TOLD)] };
  };
  await page.show(false);
  hold(page);
  assert.match(page.data("tells-card").innerHTML, /正在重新连接/);
  go();
  await page.settle();
  assert.match(page.data("tells-card").innerHTML, new RegExp(TOLD));
});

// 身份和夜间信息两块，规则一样。
const ROLE = { id: "r", kind: "role", slot: "", again: false, seen: false, content: { name: "小恶魔", type: "demon", alignment: "evil", ability: "" } };
const BLOCKS = [["letter", ROLE, /小恶魔/], ["tells", tell("a", TOLD), new RegExp(TOLD)]];
/** 一块上的动作和看得见的样子。look：下一次看，不拨点开以后 30 秒的计时。 */
function blockOf(page, name) {
  const [section, card, holder, tap] = ["", "-card", "-hold", "-tap"].map((part) => page.data(name + part));
  Object.assign(card, { hidden: true, innerHTML: '<p class="room-letter-covered">已遮住</p>' }); // 网页里一开始写着的
  tap.textContent = "点一下显示";
  return {
    card, tap,
    open: (by) => (by === "hold" ? holder.onpointerdown({ button: 0, pointerId: 1 }) : tap.onclick()),
    release: () => holder.onpointerup(),
    looks: () => [section, card, holder, tap].map(({ hidden, disabled, textContent, innerHTML }) => ({ hidden, disabled, textContent, innerHTML })),
    seen: () => page.room.calls.flatMap(({ payload }) => payload?.seen || []),
    async look() {
      await page.settle(); // 可能正在告诉说书人看过了
      const [id, { callback }] = [...page.polls].find(([, { ms }]) => ms !== 30000);
      page.polls.delete(id);
      callback();
      await page.settle();
    },
  };
}

test("刚连上时：按住的就地换成内容，点开的自己遮住；有没有内容的手机一样，没显示过的不算看过", async (t) => {
  for (const [name, letter, content] of BLOCKS) {
    const covered = [];
    for (const letters of [[letter], []]) {
      const page = await openPhone(t, () => letters);
      const block = blockOf(page, name);
      const before = block.looks();
      let go;
      page.room.answers.state = async () => {
        await new Promise((resolve) => { go = resolve; });
        return { mine: phone.seat(1), letters };
      };
      const back = async () => { await page.show(true); await page.show(false); };

      await back();
      block.open("tap");
      assert.match(block.card.innerHTML, /正在重新连接/);
      let focused = 0;
      block.tap.focus = () => { focused += 1; };
      document.activeElement = block.card;
      go();
      await page.settle();
      covered.push([block.looks(), focused]);
      assert.deepEqual(block.looks(), before, "和没打开过的一样");
      assert.deepEqual(block.seen(), [], "没显示过，不算看过");
      block.open("tap");
      assert.match(block.card.innerHTML, letters.length ? content : /还没有发过内容/);
      await page.settle();
      block.tap.onclick();
      assert.deepEqual(block.looks(), before);

      go();
      await page.settle();
      await back();
      block.open("hold");
      go();
      await page.settle();
      assert.match(block.card.innerHTML, letters.length ? content : /还没有发过内容/, "按住的就地换");
      block.release();
      assert.deepEqual(block.looks(), before);
    }
    assert.deepEqual(covered[0], covered[1], `${name}：两台手机遮住的样子和焦点一样`);
  }
});

const BALLOT = { id: "b1", from: 2, to: 1, exile: false, state: "open", up: false, version: 0 };
/** 切到后台之前发出请求的几条路：send 之后请求就在路上，used 是回答用上了没有。 */
const PATHS = {
  核对: { action: "state", send: (page, block) => block.look(), used: () => true },
  举手: { action: "hand", send: (page) => page.press("votes-hand"), used: (page) => /^你举着手/.test(page.data("votes-note").textContent) },
  保存笔记: { action: "save", send: (page) => { page.write("记一笔"); return page.press("save"); }, used: (page) => page.data("feedback").textContent === "已保存" },
};
test("切到后台之前的请求，回答在后台时到、回来以后才到：身份和夜间信息都不采用，有没有内容的手机从头到尾一样", async (t) => {
  let ahead = 0; // 举手的按钮刚出现时，按了不算：每次按之前都隔了一会儿
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() + ahead);
  for (const [way, { action, send, used }] of Object.entries(PATHS)) {
    for (const late of ["在后台时到", "回来以后才到", "回来点开以后才到"]) {
      for (const [name, letter, content] of BLOCKS) {
        const steps = [];
        for (const sent of [[letter], []]) {
          const page = await openPhone(t, () => sent, { votes: { open: true, marks: { by: [], of: [], travellers: [] }, ballot: { ...BALLOT } } });
          const block = blockOf(page, name);
          const before = block.looks();
          const waiting = [];
          let isSlow = true;
          // 和服务器一样：手上已有的不再给内容，按发请求的时候算。
          const answer = async ({ payload }) => {
            const letters = sent.map((item) => ({ ...item, content: payload.letters?.includes(item.id) ? null : item.content }));
            if (isSlow) await new Promise((resolve) => waiting.push(resolve));
            return { mine: phone.seat(1, { memo: action === "save" ? payload.memo || "" : "" }), letters };
          };
          Object.assign(page.room.answers, { state: answer, save: answer, hand: (request) => {
            page.room.floor.ballot = { ...BALLOT, up: true, version: 1 };
            return answer(request);
          } });
          const arrive = async (count = waiting.length) => { waiting.splice(0, count).forEach((resolve) => resolve()); await page.settle(); };
          let focused = 0;
          block.tap.focus = () => { focused += 1; };
          const seen = [];
          const note = () => seen.push([block.looks(), focused]);

          ahead += 1000;
          void send(page, block); // 等着回答
          await page.settle();
          assert.equal(page.room.calls.at(-1).action, action);
          assert.equal(waiting.length, 1, `${way}：在路上`);
          if (way !== "核对") assert.ok(!used(page));
          assert.equal(Boolean(page.room.calls.at(-1).payload.letters), sent.length > 0, "旧请求写着手上已有");
          await page.show(true);
          if (late === "在后台时到") await arrive(1);
          await page.show(false);
          if (late === "回来以后才到") await arrive(1);
          block.open("tap");
          document.activeElement = block.card;
          note();
          assert.match(block.card.innerHTML, /正在重新连接/, `${way}，${late}`);
          if (late === "回来点开以后才到") await arrive(1);
          note();
          assert.match(block.card.innerHTML, /正在重新连接/, `${way}，${late}：旧回答不算连上`);
          assert.ok(used(page), `${way}：别的部分照用`);

          // 回来以后问的：连上了，自己遮住。举手、保存之前发出的核对不算数，会再问一次。
          for (let round = 0; round < 3 && !block.card.hidden; round += 1) {
            if (!waiting.length) await block.look();
            assert.equal(page.room.calls.at(-1).payload.letters, undefined, "手上没有，要服务器再给一次");
            await arrive();
            note();
          }
          assert.deepEqual(block.looks(), before, "和没打开过的一样");
          assert.deepEqual(block.seen(), [], `${way}，${late}，${name}：没显示过，不算看过`);
          isSlow = false;
          block.open("tap");
          assert.match(block.card.innerHTML, sent.length ? content : /还没有发过内容/);
          await page.settle(); // 正在告诉说书人看过了，别漏到下一台手机上
          steps.push(seen);
        }
        assert.deepEqual(steps[0], steps[1], `${way}，${late}，${name}`);
      }
    }
  }
});

test("切走以前的请求作废以后马上再问，不等下一轮；断了也不当成连不上；每台手机一样快", async (t) => {
  let ahead = 0;
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() + ahead);
  const waits = (page) => page.delays().filter((ms) => ms !== 30000); // 去掉点开以后自己遮住的
  for (const [way, { action, send }] of Object.entries(PATHS)) {
    for (const isBroken of way === "举手" ? [false] : [false, true]) { // 举手断了，它自己另外再发
      const steps = [];
      for (const letters of [[ROLE, tell("a", TOLD)], []]) {
        const page = await openPhone(t, () => letters, { votes: { open: true, marks: { by: [], of: [], travellers: [] }, ballot: { ...BALLOT } } });
        const block = blockOf(page, "letter");
        await page.settle();
        const usual = waits(page);
        const waiting = [];
        const answer = async () => {
          const failed = await new Promise((resolve) => waiting.push(resolve));
          return failed ? phone.failure("boom", "", 500) : { mine: phone.seat(1), letters };
        };
        Object.assign(page.room.answers, { state: answer, save: answer, hand: answer });
        ahead += 1000;
        void send(page, block);
        await page.settle();
        const asked = page.room.calls.length;
        await page.show(true);
        await page.show(false);
        const isLooking = page.room.calls.length > asked; // 举手的时候回来就能核对，保存的时候要等保存完
        waiting.shift()(isBroken);
        await page.settle();
        if (isLooking) {
          waiting.shift()(false); // 核对的回答：举过手，在那之前发出的不算数
          await page.settle();
        }
        steps.push([usual, isLooking, waits(page), page.status.textContent, page.room.calls.length - asked]);
        assert.deepEqual(waits(page), [0], `${way}，${isBroken ? "断了" : "作废"}：马上再问`);
        assert.doesNotMatch(page.status.textContent, /连接中断/);
        // 问到了，回到平常的快慢
        block.open("tap");
        assert.match(block.card.innerHTML, /正在重新连接/);
        Object.assign(page.room.answers, { state: { mine: phone.seat(1), letters } });
        await block.look();
        assert.equal(block.card.hidden, true);
        assert.deepEqual(waits(page), usual);
        // 现在发出的断了，照旧越等越久
        page.room.online = false;
        await block.look();
        assert.match(page.status.textContent, /连接中断/);
        assert.ok(waits(page)[0] > usual[0]);
        page.room.online = true;
        await page.settle();
      }
      assert.deepEqual(steps[0], steps[1], `${way}：两台手机一样快`);
    }
  }
});

test("卡片开在看得到的一边；上下都不够高就把页面滑出缺的那一点。按住和点开、有没有内容都一样", async (t) => {
  const HEIGHT = 234;
  for (const [name, letter] of BLOCKS) {
    for (const [top, screen, isBelow, isMoved] of [[500, 844, false, false], [100, 844, true, false], [250, 390, false, false], [227, 390, false, true], [27, 390, true, false], [350, 390, false, false]]) {
      const seen = [];
      for (const letters of [[letter], []]) {
        for (const by of ["hold", "tap"]) {
          const page = await openPhone(t, () => letters);
          const block = blockOf(page, name);
          const log = [];
          let below = false;
          window.innerHeight = screen;
          Object.assign(page.data(name + "-hold"), { getBoundingClientRect: () => ({ top, bottom: top + 72 }) });
          Object.assign(block.card, {
            offsetHeight: HEIGHT, focus: (options) => log.push(["focus", options?.preventScroll]),
            classList: { toggle: (_name, on) => { below = on; } },
            getBoundingClientRect: () => (below ? { top: top + 80, bottom: top + 80 + HEIGHT } : { top: top - 8 - HEIGHT, bottom: top - 8 }),
            scrollIntoView: (options) => log.push(["scroll", options.block]),
          });
          block.open(by);
          assert.equal(block.card.hidden, false);
          assert.equal(below, isBelow, `${top}/${screen}`);
          assert.deepEqual(log.filter(([what]) => what === "scroll"), isMoved ? [["scroll", "nearest"]] : [], `${top}/${screen}`);
          assert.ok(by === "hold" || log.some(([what, stays]) => what === "focus" && stays), "拿焦点时页面不再动");
          seen.push([below, isMoved]);
          block.release();
          if (!block.card.hidden) block.open("tap");
          await page.settle();
        }
      }
      assert.equal(new Set(seen.map(String)).size, 1);
    }
  }
});

test("右上角的 ⋯ 按 Esc 收起来，焦点回到按钮；没打开时、按别的键不动", async (t) => {
  const page = await openPhone(t, () => []);
  const menu = page.data("manage");
  let focused = 0;
  page.node("[data-manage] summary").focus = () => { focused += 1; };
  menu.open = true;
  menu.onkeydown({ key: "Tab" });
  assert.deepEqual([menu.open, focused], [true, 0]);
  menu.onkeydown({ key: "Escape" });
  assert.deepEqual([menu.open, focused], [false, 1]);
  menu.onkeydown({ key: "Escape" });
  assert.equal(focused, 1);
});

test("在后台时才发出、也在后台时回答的：两块都不算连上，回来点开时有没有内容的手机一样", async (t) => {
  for (const [name, letter] of BLOCKS) {
    const looks = [];
    for (const letters of [[letter], []]) {
      const page = await openPhone(t, () => letters);
      const block = blockOf(page, name);
      page.room.answers.save = ({ payload }) => ({ mine: phone.seat(1, { memo: payload.memo }), letters });
      await page.show(true);
      page.write("记一笔");
      await page.press("save");
      assert.equal(page.data("feedback").textContent, "已保存");
      page.room.answers.state = () => new Promise(() => {}); // 回来以后问的一直没有回答
      await page.show(false);
      block.open("tap");
      assert.match(block.card.innerHTML, /正在重新连接/);
      looks.push(block.looks());
    }
    assert.deepEqual(looks[0], looks[1], name);
  }
});

test("开着时送到：按住的就地换成内容；点开的画面不变，不算看过，再点一次或者按住才有", async (t) => {
  for (const [name, letter, content] of BLOCKS) {
    for (const by of ["hold", "tap", "tap, then hold"]) {
      let letters = [];
      const page = await openPhone(t, () => letters);
      const block = blockOf(page, name);
      const before = block.looks();
      block.open(by === "hold" ? "hold" : "tap");
      const empty = block.looks();
      letters = [letter];
      await block.look();
      await block.look();
      if (by !== "hold") {
        assert.deepEqual(block.looks(), empty, `${name}：画面不变`);
        assert.deepEqual(block.seen(), []);
        if (by === "tap") {
          block.tap.onclick();
          assert.deepEqual(block.looks(), before, "遮住以后和没收到过的一样");
          block.open("tap");
        } else block.open("hold");
      }
      assert.match(block.card.innerHTML, content, `${name} ${by}`);
      await page.settle();
      assert.ok(block.seen().includes(letter.id));
    }
  }
});

test("点开着时送到又撤回：没显示过的，画面从头到尾不变", async (t) => {
  for (const [name, letter] of BLOCKS) {
    let letters = [];
    const page = await openPhone(t, () => letters);
    const block = blockOf(page, name);
    block.open("tap");
    const empty = block.looks();
    for (letters of [[letter], [{ ...letter, id: "z" }], []]) {
      await block.look();
      assert.deepEqual(block.looks(), empty, name);
    }
    assert.deepEqual(block.seen(), []);
  }
});

test("点开着夜间信息：新的不写上去也不算看过，撤回的马上消失；写着的全换掉了就遮住", async (t) => {
  let letters = [tell("a", "第一条"), tell("b", "第二条")];
  const page = await openPhone(t, () => letters);
  const block = blockOf(page, "tells");
  block.open("tap");
  const both = block.card.innerHTML;
  letters = [...letters, tell("c", "第三条")];
  await block.look();
  assert.equal(block.card.innerHTML, both);
  letters = letters.slice(1);
  await block.look();
  assert.match(block.card.innerHTML, /第二条/);
  assert.doesNotMatch(block.card.innerHTML, /第一条|第三条/);
  await block.look();
  assert.deepEqual([...new Set(block.seen())].sort(), ["a", "b"]);
  letters = [letters[1]];
  await block.look();
  assert.deepEqual([block.card.hidden, block.tap.textContent], [true, "点一下显示"], "改了再发：遮住，等他再点");
  block.open("tap");
  assert.match(block.card.innerHTML, /第三条/);
  letters = [];
  await block.look();
  assert.match(block.card.innerHTML, /还没有发过内容/);
});

test("切到后台之后回答才到：内容不留在内存里，也不显示；回来重新取", async (t) => {
  const letters = [{ id: "r", kind: "role", slot: "", again: false, seen: false, content: { name: "厨师", type: "townsfolk", alignment: "good", ability: "" } }, tell("a", TOLD)];
  const page = await openPhone(t, () => letters);
  let go;
  page.room.answers.state = async () => {
    await new Promise((resolve) => { go = resolve; });
    return { mine: phone.seat(1), letters };
  };
  await page.tick();
  await page.show(true);
  go();
  await page.settle();
  for (const name of ["letter", "tells"]) {
    page.data(name + "-tap").onclick();
    assert.doesNotMatch(page.data(name + "-card").innerHTML, new RegExp("厨师|" + TOLD));
    page.data(name + "-hold").onblur();
  }
  await page.show(false);
  assert.equal(page.room.calls.at(-1).payload.letters, undefined, "手上没有，要服务器再给一次");
  go();
  await page.settle();
  await page.show(true);
  await page.show(false);
  go();
  await page.settle();
  page.data("tells-tap").onclick();
  assert.match(page.data("tells-card").innerHTML, new RegExp(TOLD));
});

test("很长的话：点一下显示以后还在滑就不遮住，停下来才遮；按住的不受影响", async (t) => {
  const page = await openPhone(t, () => [tell("a", "很长。".repeat(100))]);
  assert.match((await page.load("rooms/guest-letters.js")).TELLS, /一屏放不下时，用「点一下显示」/);
  const covers = () => [...page.polls].filter(([, { ms }]) => ms === 30000);
  const card = page.data("tells-card");
  page.data("tells-tap").onclick();
  const [[first]] = covers();
  card.onscroll();
  assert.equal(covers().length, 1);
  assert.notEqual(covers()[0][0], first, "重新算 30 秒");
  covers()[0][1].callback();
  assert.match(card.innerHTML, /已遮住/);
  card.onscroll();
  hold(page);
  card.onscroll();
  assert.equal(covers().length, 0);
});

test("看着的时候：新的就地加上，撤回的就地消失；最新的在上；切到后台遮住并忘掉", async (t) => {
  let letters = [tell("a", "第一条")];
  const page = await openPhone(t, () => letters);
  hold(page);
  await page.settle();
  const card = () => page.data("tells-card").innerHTML;
  letters = [tell("a", "第一条"), tell("b", "<b>第二条</b>", { content: { day: false, number: 2, text: "<b>第二条</b>" } })];
  await page.tick();
  assert.match(card(), /第 2 夜[\s\S]*&lt;b&gt;第二条[\s\S]*第 1 夜[\s\S]*第一条/);
  letters = [letters[1]];
  await page.tick();
  assert.doesNotMatch(card(), /第一条/);
  await page.show(true);
  assert.doesNotMatch(card(), /第二条/);
  page.data("tells-tap").onclick();
  assert.doesNotMatch(card(), /第二条/);
  page.data("tells-tap").onclick();
  await page.show(false);
  assert.equal(page.room.calls.at(-1).payload.letters, undefined, "切走时已经忘掉，回来重新取");
  page.data("tells-tap").onclick();
  assert.match(card(), /第二条/);
});

test("数据库没有这个功能时手机上没有那一块；换了座位、不认识的种类都不显示", async (t) => {
  const none = await phone.openRoom(t, { letters: true, stored: phone.saved, answers: { state: () => ({ mine: phone.seat(1), letters: [] }) } });
  assert.equal(none.data("tells").hidden, true);
  let mine = phone.seat(1);
  let letters = [tell("a", TOLD), { id: "z", kind: "later", seen: false, content: { text: "以后的功能" } }];
  const page = await phone.openRoom(t, { letters: true, setup: READY, stored: phone.saved, answers: { state: () => ({ mine, letters }) } });
  hold(page);
  assert.match(page.data("tells-card").innerHTML, new RegExp(TOLD));
  assert.doesNotMatch(page.data("tells-card").innerHTML, /以后的功能/);
  await page.settle();
  await page.tick();
  assert.deepEqual(page.room.calls.at(-1).payload.letters, ["a"]);
  mine = phone.seat(2);
  letters = [];
  await page.tick();
  assert.doesNotMatch(page.data("tells-card").innerHTML, new RegExp(TOLD));
});
