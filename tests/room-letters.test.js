// 手机发身份：说书人核对、发送、撤回，玩家按住才显示。发出去的只能是玩家以为的身份，「是X」标记在哪里都不能露出来。
// 服务器是假的，真正的数据库规则由 scripts/check-room-letters.mjs 检查；真浏览器里的样子由 check-room-letters-live.mjs 走一遍。
const test = require("node:test");
const assert = require("node:assert/strict");
const { CODE, openHost, settle } = require("./fixtures/room-host");
const phone = require("./fixtures/room-guest");

const covered = (id, name, type, englishName) => ({ id, name, type, englishName, ability: `${name}的能力。`, setupMeta: { identityOverlay: { enabled: true } }, abilityData: {} });
const plain = (id, name, type) => ({ id, name, type, ability: `${name}的能力。`, abilityData: {} });
const HIDDEN = [covered("r015", "酒鬼", "outsider", "drunk"), covered("r039", "疯子", "outsider", "lunatic"), covered("r121", "提线木偶", "minion", "marionette"),
  covered("r364", "绮月", "demon", "silken-moon"), covered("r615", "毒蛇♦", "townsfolk", "snakebite")];
const roles = [plain("r004", "厨师", "townsfolk"), plain("r021", "小恶魔", "demon"), plain("r130", "乞丐", "traveller"), plain("r900", "红鲱鱼", "token"), ...HIDDEN];
const SECRETS = [...HIDDEN.flatMap(({ id, name, englishName }) => [id, name, englishName]), "storytellerNotes", "trueRole"];
const CHEF = { name: "厨师", type: "townsfolk", ability: "厨师的能力。", alignment: "good" };
const IMP = { name: "小恶魔", type: "demon", ability: "小恶魔的能力。", alignment: "evil" };

/** 开着面板的说书人页面。seats：{ 几号: 玩家的各项 }，都已认领，除了 unclaimed 里的。 */
async function openPanel(t, seats, { unclaimed = [], ...options } = {}) {
  const named = Object.fromEntries(Object.entries(seats).map(([seat, fields]) => [seat, { name: "玩家" + seat, ...fields }]));
  const page = await openHost(t, { letters: true, roles, seats: named, ...options });
  page.server.seats.forEach((item) => {
    if (seats[item.seat] && !unclaimed.includes(item.seat)) item.claim = "claim-" + item.seat;
  });
  await page.press();
  await settle();
  const list = () => page.dialogs[0].querySelector("[data-seats]");
  return {
    ...page, list,
    all: page.dialogs[0].querySelector("[data-letters-all]"),
    said: () => page.dialogs[0].querySelector("[data-seats-result]").textContent,
    /** 等到下一次看名单。 */
    async look() {
      page.later(5000);
      await page.tick();
    },
    async check(claim) {
      if (claim) await page.pressRow("send", claim);
      else {
        page.dialogs[0].querySelector("[data-letters-all]").onclick();
        await settle();
      }
      return box(page.dialogs.at(-1));
    },
    /** 名单上某一座写的发送情况。 */
    letter: (seat) => page.row(seat).match(/is-.*?</)[0],
    sent: () => page.server.sends.filter(({ action }) => action === "send").map(({ payload }) => payload),
  };
}
const box = (dialog) => ({
  dialog,
  html: dialog.innerHTML,
  button: dialog.querySelector("[data-letters-send]"),
  problem: () => dialog.querySelector("[data-letters-result]").textContent,
  /** 按钮旁边写的：还有几个不会发。 */
  left: () => dialog.querySelector("[data-letters-left]").textContent,
  /** 几号在能选的里面排第几，不在就是 -1。 */
  index(seat) {
    const item = dialog.innerHTML.split(/<li\b/).find((part) => part.includes(`<b>${seat} 号`))?.match(/data-letter-item="(\d+)"/);
    return item ? Number(item[1]) : -1;
  },
  /** 第几行：true / false 是勾不勾，文字是选哪一项。 */
  choose(index, value) {
    assert.ok(dialog.innerHTML.includes(`data-letter-item="${index}"`));
    dialog.onchange({ target: { dataset: { letterItem: String(index) }, checked: value === true, value } });
  },
  async confirm() {
    await dialog.querySelector("[data-letters-send]").onclick();
    await settle();
  },
});
const mute = (text) => SECRETS.filter((secret) => text.includes(secret));

test("酒鬼、疯子、提线木偶、绮月、毒蛇♦：发出去的和真拿到这个角色的人一字不差，请求、名单和核对框里都没有真正的角色", async (t) => {
  const page = await openPanel(t, {
    1: { trueRole: "厨师" }, 2: { trueRole: "厨师", storytellerNotes: "是酒鬼" }, 3: { trueRole: "小恶魔", storytellerNotes: "中毒、是疯子" },
    4: { trueRole: "厨师", storytellerNotes: "是提线木偶" }, 5: { trueRole: "厨师", storytellerNotes: "是绮月", trueAlignment: "evil", trueAlignmentManual: true },
    6: { trueRole: "厨师", storytellerNotes: "是毒蛇♦" }, 7: { trueRole: "小恶魔" } });
  const check = await page.check();
  // 什么也不用选，一个不少：少了谁，同桌一问「你收到了吗」就露了
  assert.deepEqual([check.button.textContent, check.left()], ["确认，发给 7 个座位", ""]);
  assert.doesNotMatch(check.html, /<select|真实阵营|魔典里|room-send-warn/);
  const lines = check.html.split("<li>").slice(1).map((line) => line.split("</li>")[0].replace(/\d 号 · 玩家\d|data-letter-item="\d"/g, ""));
  assert.deepEqual([new Set(lines).size, new Set([0, 1, 3, 4, 5].map((index) => lines[index])).size], [2, 1], "旁人瞥一眼也看不出谁不一样");
  await check.confirm();
  assert.equal(page.said(), "已发给 7 个座位。");
  const [{ items }] = page.sent();
  assert.deepEqual(items.map(({ content }) => content), [CHEF, CHEF, IMP, CHEF, CHEF, CHEF, IMP]);
  assert.deepEqual(items.map(({ claim, player }) => [claim, player]), page.current().players.map(({ id, seat }) => ["claim-" + seat, id]));
  assert.deepEqual(Object.keys(items[1]), Object.keys(items[0]));
  await page.look();
  const states = [1, 2, 3, 4, 5, 6, 7].map((seat) => page.row(seat).match(/is-.*?</)[0]);
  assert.equal(new Set(states).size, 1, "名单上看不出谁不一样");
  assert.deepEqual(mute(JSON.stringify([page.server.sends, page.server.calls])), []);
  assert.deepEqual(mute(check.html + page.list().querySelector("ul").innerHTML + page.said()), []);
});

test("真实身份直接填成这类角色、没填、认不出、不是玩家用的角色：拦下这一座，说清楚怎么改", async (t) => {
  for (const { name } of HIDDEN) {
    const page = await openPanel(t, { 1: { trueRole: "厨师" }, 2: { trueRole: name } });
    const check = await page.check();
    assert.match(check.html, /先看这些：不处理就不会发[\s\S]*2 号 · 玩家2[\s\S]*改成他以为的角色，再给他加上「是X」标记/, name);
    assert.equal(check.button.textContent, "确认，发给 1 个座位");
    await check.confirm();
    assert.deepEqual(page.sent()[0].items.map(({ claim }) => claim), ["claim-1"]);
    assert.deepEqual(mute(JSON.stringify(page.server.sends)), []);
    const single = await page.check("claim-2");
    assert.deepEqual([single.button.disabled, single.button.textContent], [true, "还没有选要发的座位"]);
  }
  const page = await openPanel(t, { 1: {}, 2: { trueRole: "酒鬼（厨师）" }, 3: { trueRole: "红鲱鱼" } });
  const check = await page.check();
  assert.match(check.html, /1 号[\s\S]*还没有分配身份[\s\S]*2 号[\s\S]*认不出是哪个角色[\s\S]*3 号[\s\S]*不是玩家用的角色/);
  await check.confirm();
  assert.equal(page.sent().length, 0);
});

test("面板和加入的二维码在一起，旁人看得到：没发的原因不说出他是哪类人", async (t) => {
  // 直接填成酒鬼的、没填的、认不出的、不是玩家用的：说法一样；阵营改过的、旅行者：说法也一样，和说书人自己取消的一样（见下一条）
  const page = await openPanel(t, { 1: { trueRole: "酒鬼" }, 2: {}, 3: { trueRole: "酒鬼（厨师）" }, 4: { trueRole: "红鲱鱼" },
    5: { trueRole: "厨师", trueAlignment: "evil", trueAlignmentManual: true }, 6: { trueRole: "乞丐", isTraveller: true, seatType: "traveller" }, 7: { trueRole: "厨师" } });
  const check = await page.check();
  assert.match(check.html, /1 号[\s\S]*玩家不该知道自己是这个角色[\s\S]*5 号[\s\S]*魔典里他的阵营是邪恶/, "核对框里照样说清楚");
  await check.confirm();
  assert.equal(page.said(), "已发给 1 个座位。已认领但没有发：1 号 · 玩家1、2 号 · 玩家2、3 号 · 玩家3、4 号 · 玩家4（魔典里要先处理）；" +
    "5 号 · 玩家5、6 号 · 玩家6（还没选）。");
  await page.look();
  assert.equal(new Set([1, 2, 3, 4, 5, 6].map(page.letter)).size, 1, "名单上也一样");
});

test("说书人选过「按角色」就算处理完：不催重发，也不算没发；真实阵营又变了、以为的角色改了才提醒", async (t) => {
  const evil = { trueAlignment: "evil", trueAlignmentManual: true };
  const seats = { 1: { trueRole: "厨师", ...evil }, 2: { trueRole: "厨师" }, 3: { trueRole: "乞丐", trueAlignment: "evil", isTraveller: true, seatType: "traveller" } };
  let page = await openPanel(t, seats);
  const CHANGED = "身份改过，还没重发";
  const settled = async (states) => {
    await page.look();
    assert.deepEqual([1, 2, 3].map((seat) => page.letter(seat).includes(CHANGED)), states);
    const check = await page.check();
    assert.equal(check.left(), states.includes(true) ? `还有 ${states.filter(Boolean).length} 个已认领的座位不会发。` : "");
    for (const seat of [1, 2, 3]) assert.equal(check.index(seat) === -1, !states[seat - 1], seat + " 号");
    return check;
  };
  let check = await page.check();
  check.choose(check.index(1), "role");
  check.choose(check.index(3), "good");
  await check.confirm();
  assert.match(page.said(), /^已发给 3 个座位。还没认领/);
  const plainly = async () => {
    check = await settled([false, false, false]);
    assert.match(check.html, /没有要发的座位[\s\S]*已经发过，没有改动<\/h3><ul>(?:<li[^>]*><b>[123] 号 · 玩家[123]<\/b> <span[^>]*>身份已(?:发|看)[^<]*<\/span><\/li>){3}<\/ul>/);
    assert.equal(new Set([1, 2, 3].map(page.letter)).size, 1, "名单上看不出谁不一样");
    check.dialog.querySelector("[data-letters-cancel]").onclick();
  };
  await plainly();
  for (const claim of ["claim-1", "claim-2", "claim-3"]) Object.assign(page.server.sent[claim], { got: true, seen: true });
  await plainly();

  // 刷新以后忘了是怎么选的：也不能再算成没有发
  const { sent } = page.server;
  page = await openPanel(t, seats);
  page.server.sent = sent;
  await page.look();
  await plainly();

  // 真实阵营变回去，和发出去的一样了：不用提醒；再变才提醒，说法和别的改动一样
  const [one, two, three] = page.current().players;
  one.trueAlignment = three.trueAlignment = "good";
  await plainly();
  three.trueAlignment = ""; // 只是清空了，不是变了
  await plainly();
  three.trueAlignment = "good";
  one.trueAlignment = "evil";
  Object.assign(two, evil);
  check = await settled([true, true, false]);
  assert.equal(page.letter(1), page.letter(2));
  check.choose(check.index(1), "role");
  check.choose(check.index(2), "role");
  await check.confirm();
  assert.match(page.said(), /^已发给 2 个座位。还没认领/);
  for (const claim of ["claim-1", "claim-2"]) Object.assign(page.server.sent[claim], { got: true, seen: true });
  await plainly();
  three.trueAlignment = "evil";
  check = await settled([false, false, true]);
  check.choose(check.index(3), "none"); // 不说阵营：以后魔典里怎么改都不用提醒
  await check.confirm();
  three.trueAlignment = "good";
  await page.look();
  assert.match(page.letter(3), /没说阵营/);
  assert.doesNotMatch(page.letter(3), /改过/);
  // 以为的角色改了
  one.trueRole = "小恶魔";
  await page.look();
  assert.match(page.letter(1), /身份改过，还没重发/);
  one.trueRole = "厨师";

  // 核对框开着时又改了阵营：说书人没看到，所以要提醒
  await page.look();
  check = await page.check("claim-1");
  check.choose(0, "real");
  await check.confirm();
  check = await page.check("claim-1");
  check.choose(0, "real");
  one.trueAlignment = "good";
  await check.confirm();
  await page.look();
  assert.match(page.letter(1), /身份改过，还没重发/);

  // 撤回以后从头来：之前怎么选的不算数
  one.trueAlignment = "evil";
  await page.pressRow("recall", "claim-1");
  await page.look();
  assert.match(page.letter(1), /身份还没发/);
  check = await page.check();
  assert.equal(check.index(1) >= 0, true);
  check.dialog.querySelector("[data-letters-cancel]").onclick();
  one.trueAlignment = "good";
  await (await page.check("claim-1")).confirm();
  one.trueAlignment = "evil";
  await page.look();
  assert.match(page.letter(1), /改过/);
  await page.pressRow("recall", "claim-1");
  page.server.sent["claim-1"] = { name: "厨师", alignment: "good", got: false, seen: false }; // 又按角色发了，回答在路上丢了，其实发到了
  await page.look();
  assert.match(page.letter(1), /身份已发，手机还没收到/);
});

test("同步换到别处又回来：别处可能已经处理过，不拿以前记的来催", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } });
  await (await page.check()).confirm();
  Object.assign(page.current().players[0], { trueAlignment: "evil", trueAlignmentManual: true });
  await page.look();
  assert.match(page.letter(1), /身份改过，还没重发/);
  page.server.answers.publish = page.server.answers.open = { body: { superseded: true } };
  page.current().players[0].name = "改名"; // 有改动才会去发，才知道换走了
  await page.look();
  assert.equal(page.dialogs[0].querySelector("[data-take-over]").hidden, false);
  delete page.server.answers.publish;
  delete page.server.answers.open;
  page.dialogs[0].querySelector("[data-take-over]").onclick();
  await settle();
  await page.look();
  assert.doesNotMatch(page.letter(1), /改过/);
});

test("已认领却没发的：排在核对框最前面，按钮旁写明还有几个，发完写明几号和原因", async (t) => {
  const page = await openPanel(t, {
    1: { trueRole: "厨师" }, 2: { trueRole: "厨师", storytellerNotes: "是绮月" }, 3: { trueRole: "小恶魔" }, 4: { trueRole: "厨师" },
    5: { trueRole: "乞丐", isTraveller: true, seatType: "traveller" }, 6: { trueRole: "酒鬼" }, 7: { trueRole: "小恶魔" } }, { unclaimed: [7] });
  page.server.unsure = ["claim-4"];
  const check = await page.check();
  const order = [...check.html.matchAll(/<b>(\d) 号/g)].map(([, seat]) => Number(seat));
  assert.deepEqual(order, [6, 4, 5, 1, 2, 3]);
  assert.match(check.html, /<h3>先看这些[^<]*<\/h3>[\s\S]*6 号[\s\S]*5 号[\s\S]*<h3>会发给这些座位<\/h3>[\s\S]*1 号/);
  assert.deepEqual([check.button.textContent, check.left()], ["确认，发给 3 个座位", "还有 3 个已认领的座位不会发。"]);
  check.choose(4, false); // 3 号
  assert.deepEqual([check.button.textContent, check.left()], ["确认，发给 2 个座位", "还有 4 个已认领的座位不会发。"]);
  check.choose(0, true); // 4 号当面核对过了
  assert.equal(check.left(), "还有 3 个已认领的座位不会发。");
  check.choose(0, false);
  await check.confirm();
  assert.deepEqual(page.sent()[0].items.map(({ claim }) => claim), ["claim-1", "claim-2"]);
  const said = "已发给 2 个座位。已认领但没有发：3 号 · 玩家3、5 号 · 玩家5（还没选）；4 号 · 玩家4（要先当面核对他的手机）；" +
    "6 号 · 玩家6（魔典里要先处理）。还没认领的请当面给他们看：7 号 · 玩家7。";
  assert.equal(page.said(), said);
  assert.deepEqual(mute(page.said()), []);
  // 遮住笔记以后，几号、为什么都不留在面板上
  page.state.notes.ui.hiddenGame = page.current().id;
  await page.tick();
  assert.equal(page.said(), "已发给 2 个座位。还有 4 个已认领的没有发。");
  page.state.notes.ui.hiddenGame = "";
  await page.tick();

  // 核对的时候才认领的，也不能当成没认领
  const late = await page.check();
  page.server.seats[6].claim = "claim-7";
  await page.look();
  late.choose(0, true);
  await late.confirm();
  assert.match(page.said(), /^已发给 2 个座位。已认领但没有发：5 号[^；]*；6 号[^；]*；7 号 · 玩家7（核对的时候还没认领）。$/);

  // 同样的原因写在一起；只发一个座位时不说别的座位
  await (await page.check("claim-1")).confirm();
  assert.equal(page.said(), "已发给 1 个座位。");
  page.server.sent = {};
  page.server.unsure = ["claim-1", "claim-2", "claim-3", "claim-4", "claim-7"];
  await page.look();
  const many = await page.check();
  many.choose(0, true);
  await many.confirm();
  assert.match(page.said(), /没有发：2 号 · 玩家2、3 号 · 玩家3、4 号 · 玩家4、7 号 · 玩家7（要先当面核对他的手机）；5 号 · 玩家5（还没选）；6 号/);
});

test("只执行了座位的迁移时断网：释放、停止认领说的是网络，不是功能用不了", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } }, { letters: false });
  const release = () => page.pressRow("release", "claim-1");
  page.server.offline = true;
  for (const press of [release, () => page.dialogs[0].querySelector("[data-lock]").onclick()]) {
    press();
    await settle();
    assert.equal(page.said(), "没有成功，请检查网络后重试。");
  }
  // 发身份的函数在页面打开以后没了（回滚）：这时才说用不了
  const other = await openPanel(t, { 1: { trueRole: "厨师" } });
  other.server.letters = false;
  await other.check();
  assert.equal(other.said(), "这个功能现在用不了。");
});

test("发送途中核对框被浏览器关掉（连按两次 Esc、返回手势）：身份不留在页面里，结果写在面板上", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" }, 2: { trueRole: "小恶魔" } });
  /** 浏览器自己关的：不会先叫页面的函数，只在关掉以后说一声。 */
  const closeDuring = async (check) => {
    const sending = check.confirm();
    check.dialog.open = false;
    check.dialog.onclose?.();
    assert.deepEqual([check.dialog.innerHTML, check.dialog.removed], ["", true]);
    assert.equal(page.said(), "正在发身份…");
    await sending;
  };
  let check = await page.check();
  page.server.letters = "offline";
  await closeDuring(check);
  assert.equal(page.said(), "没有确认发成，请检查网络后再发一次。");
  page.server.letters = true;
  check = await page.check();
  page.server.answers["letters:send"] = { body: { superseded: true } };
  await closeDuring(check);
  assert.match(page.said(), /没有发：这个房间已经由另一个页面同步/);
  delete page.server.answers["letters:send"];
  await closeDuring(await page.check());
  assert.equal(page.said().split("。")[0], "已发给 2 个座位");
  // 没在发的时候关掉，什么也不用说
  check = await page.check("claim-1");
  check.dialog.open = false;
  check.dialog.onclose?.();
  assert.deepEqual([check.dialog.innerHTML, page.said()], ["", ""]);
  assert.equal(page.dialogs[0].open, true);
  assert.match((await page.check("claim-1")).html, /厨师/, "还能再打开");
});

test("登录没了：收起房间，说要重新登录，不说检查网络", async (t) => {
  const LOGIN = "botc-notes-cloud-session-v3";
  const said = [];
  const open = async () => {
    const page = await openPanel(t, { 1: { trueRole: "厨师" } });
    global.alert = (text) => said.push(text);
    return page;
  };
  /** 登录过期，也换不来新的。 */
  const expire = (page) => {
    const { session } = JSON.parse(page.storage.getItem(LOGIN));
    page.storage.setItem(LOGIN, JSON.stringify({ session: { ...session, expires_at: 1 } }));
    const { fetch } = global;
    global.fetch = async (url, options) => (String(url).includes("/auth/v1/token")
      ? { ok: false, status: 400, headers: { get: () => null }, json: async () => ({ message: "expired" }), text: async () => '{"message":"expired"}' } : fetch(url, options));
  };
  const leave = (page) => page.storage.setItem(LOGIN, JSON.stringify({ session: null })); // 在另一个标签页里退出
  for (const lose of [leave, expire]) {
    let page = await open();
    const check = await page.check();
    lose(page);
    await check.confirm();
    assert.deepEqual([page.dialogs[0].removed, check.dialog.innerHTML, page.sent().length], [true, "", 0]);
    page = await open();
    lose(page);
    await page.check();
    assert.deepEqual([page.dialogs[0].removed, page.dialogs.length], [true, 1]);
  }
  assert.equal(said.length, 4);
  for (const text of said) assert.match(text, /重新登录/);
  assert.doesNotMatch(said.join(), /网络/);
});

test("旅行者和改过阵营的由说书人决定：先不发，选了才发，也可以不说阵营", async (t) => {
  const seats = { 1: { trueRole: "乞丐", trueAlignment: "evil", isTraveller: true, seatType: "traveller" }, 2: { trueRole: "厨师", trueAlignment: "evil", trueAlignmentManual: true } };
  const page = await openPanel(t, seats);
  let check = await page.check();
  assert.equal(check.button.disabled, true);
  assert.match(check.html, /旅行者的阵营由你决定。魔典里记的是邪恶。[\s\S]*魔典里他的阵营是邪恶，和要发的角色不一样/);
  check.choose(0, "none");
  check.choose(1, "real");
  await check.confirm();
  assert.deepEqual(page.sent()[0].items.map(({ content }) => content), [
    { name: "乞丐", type: "traveller", ability: "乞丐的能力。" }, { ...CHEF, alignment: "evil" }]);
  await page.look();
  assert.match(page.row(1), /手机还没收到（没说阵营）/);
  assert.doesNotMatch(page.row(2), /阵营/);

  // 选过又改回「先不发」就不发
  check = await page.check("claim-1");
  check.choose(0, "good");
  check.choose(0, "");
  assert.equal(check.button.disabled, true);
  check.choose(0, "good");
  await check.confirm();
  check = await page.check("claim-2");
  check.choose(0, "role");
  await check.confirm();
  await page.look();
  assert.doesNotMatch(page.row(1) + page.row(2), /阵营|改过/);
});

test("认领时对不上是谁的特别标出，不替说书人选上；没认领的列出来，请当面给看", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" }, 2: { trueRole: "小恶魔" }, 3: { trueRole: "厨师" } }, { unclaimed: [3] });
  page.server.unsure = ["claim-1"];
  page.server.seats[1].team = true;
  const check = await page.check();
  assert.match(check.html, /data-letter-item="0">[\s\S]*1 号 · 玩家1[\s\S]*匿名认领[\s\S]*<strong>厨师<\/strong> 镇民 · 善良[\s\S]*当面看他的手机/);
  assert.match(check.html, /data-letter-item="1" checked>[\s\S]*2 号 · 玩家2[\s\S]*小队成员本人[\s\S]*<strong>小恶魔<\/strong> 恶魔 · 邪恶/);
  assert.equal(check.html.match(/当面看他的手机/g).length, 1);
  assert.match(check.html, /请当面给他们看<\/h3><p>3 号 · 玩家3、4 号/);
  check.choose(0, true);
  check.choose(1, false);
  await check.confirm();
  assert.deepEqual(page.sent()[0].items.map(({ claim }) => claim), ["claim-1"]);
  assert.match(page.said(), /^已发给 1 个座位。已认领但没有发：2 号 · 玩家2（还没选）。还没认领的请当面给他们看：3 号 · 玩家3、/);
  assert.deepEqual([check.dialog.open, check.dialog.removed, check.dialog.innerHTML], [false, true, ""], "身份不留在页面里");
});

test("名单上看得出未发、没收到、没看、已看、改过没重发；一起发时跳过没改动的", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" }, 2: { trueRole: "小恶魔" } }, { unclaimed: [] });
  assert.match(page.row(1), /身份还没发[\s\S]*\[发身份\]/);
  assert.doesNotMatch(page.row(1), /撤回/);
  assert.equal(page.row(3), "", "没认领的点不开");
  await (await page.check()).confirm();
  assert.match(page.row(1), /手机还没收到[\s\S]*请他刷新页面；还不行就当面给他看[\s\S]*\[重发身份\]\[撤回\]/);
  page.server.sent["claim-1"].got = page.server.sent["claim-2"].got = true;
  await page.look();
  assert.match(page.row(1), /身份已发，还没看/);
  assert.doesNotMatch(page.row(1), /刷新页面/);
  page.server.sent["claim-1"].seen = page.server.sent["claim-2"].seen = true;
  await page.look();
  assert.match(page.row(1), /is-seen">身份已看/);
  // 看过以后魔典又改了；加上「是X」标记不算，那是说书人要瞒着的
  Object.assign(page.current().players[0], { trueRole: "小恶魔", trueAlignment: "evil" });
  Object.assign(page.current().players[1], { storytellerNotes: "是疯子" });
  await page.tick();
  assert.match(page.row(1), /身份改过，还没重发/);
  assert.match(page.row(2), /is-seen">身份已看</);
  assert.doesNotMatch(page.list().querySelector("ul").innerHTML, /厨师|小恶魔/, "名单上不写身份");
  const check = await page.check();
  assert.match(check.html, /1 号 · 玩家1[\s\S]*重发[\s\S]*已经发过，没有改动<\/h3><ul><li class="room-send-done"><b>2 号 · 玩家2<\/b> <span data-letter-state="claim-2">身份已看</);
  await check.confirm();
  assert.deepEqual(page.sent()[1].items.map(({ claim, content }) => [claim, content.name]), [["claim-1", "小恶魔"]]);
  // 单独重发：没改过也可以
  await (await page.check("claim-1")).confirm();
  assert.equal(page.sent().length, 3);
});

test("撤回：说清楚看过的收不回，取消就不撤", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } });
  await (await page.check()).confirm();
  const asked = [];
  let answer = false;
  global.confirm = (text) => { asked.push(text); return answer; };
  await page.pressRow("recall", "claim-1");
  assert.equal(page.server.sends.some(({ action }) => action === "recall"), false);
  assert.match(asked[0], /撤回发给「1 号 · 玩家1」的身份？[\s\S]*要是刚好已经看过，记住的收不回来/);
  page.server.sent["claim-1"].seen = true;
  await page.look();
  answer = true;
  await page.pressRow("recall", "claim-1");
  assert.match(asked[1], /他已经看过，记住的收不回来/);
  const { action, payload, invitation } = page.server.sends.at(-1);
  assert.deepEqual([action, payload.claim, payload.page, invitation], ["recall", "claim-1", page.sent()[0].page, CODE]);
  assert.ok(payload.turn > page.sent()[0].turn, "撤回之前耽搁在路上的发送，晚到了也不算");
  assert.match(page.seatSaid(), /已撤回[\s\S]*撤回之前他已经看过了/);
  assert.doesNotMatch(page.said(), /看过/, "面板上有给玩家扫的二维码");
  assert.match(page.row(1), /身份还没发/);

  // 没有写进去：说清楚，马上再看一眼名单
  await (await page.check()).confirm();
  for (const [body, reason] of [[{ stale: true }, /没有撤回：在这之后已经发过或撤回过别的/], [{ superseded: true }, /没有撤回：这个房间已经由另一个页面同步/]]) {
    page.server.answers["letters:recall"] = { body };
    await page.pressRow("recall", "claim-1");
    assert.match(page.seatSaid(), reason);
    assert.match(page.row(1), /手机还没收到/);
    const asked = page.server.sends.length;
    await page.tick();
    assert.equal(page.server.sends.length, asked + 1);
  }
});

test("撤回的回答回来以前换了座位：结果只写给发起的那个座位，不写进别的座位的框里", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" }, 2: { trueRole: "共情者" } });
  const said = (box) => box.querySelector("[data-seat-result]").textContent;
  const close = (box) => box.querySelector("[data-seat-close]").onclick();
  // 撤回 1 号的，回答没到以前关掉他的框，再开着 next 等回答。
  const recallThenOpen = async (next, answer) => {
    delete page.server.answers["letters:recall"];
    await (await page.check("claim-1")).confirm();
    page.server.sent["claim-1"].seen = true;
    await page.look();
    if (answer) page.server.answers["letters:recall"] = answer;
    let release;
    page.server.lettersGate = new Promise((resolve) => { release = resolve; });
    await page.pressRow("recall", "claim-1");
    assert.equal(page.seatSaid(), "正在处理…");
    close(page.panel());
    const box = next && page.openSeat(next);
    page.server.lettersGate = undefined;
    release();
    for (let index = 0; index < 30; index += 1) await new Promise((resolve) => setImmediate(resolve));
    return box;
  };

  const other = await recallThenOpen("claim-2");
  assert.equal(said(other), "", "2 号的框里没有 1 号的结果");
  assert.equal(page.said(), "已撤回。", "面板上只说撤回了，不说是谁、看没看过");
  close(other);

  const failed = await recallThenOpen("claim-2", { status: 500, body: {} });
  assert.equal(said(failed), "");
  assert.match(page.said(), /没有成功，请检查网络后重试/);
  close(failed);

  const again = await recallThenOpen("claim-1");
  assert.match(said(again), /已撤回发给「1 号 · 玩家1」的身份。撤回之前他已经看过了/, "重新打开的是同一个座位，写在里面");
  close(again);

  await recallThenOpen("");
  assert.equal(page.said(), "已撤回。");
});

test("撤回成了：「撤回」留在原处变成按不动的「已撤回」，「释放」不会移到手指下；重发以后又能撤回", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } });
  const recall = (box) => { const { hidden, disabled, textContent } = box.querySelector("[data-seat-recall]"); return [hidden, disabled, textContent]; };
  assert.deepEqual(recall(page.openSeat("claim-1"))[0], true, "还没发过，没有「撤回」");
  await (await page.check()).confirm();
  const box = page.openSeat("claim-1");
  assert.deepEqual(recall(box), [false, false, "撤回"]);
  box.querySelector("[data-seat-recall]").onclick();
  await settle();
  assert.match(page.seatSaid(), /已撤回/);
  assert.deepEqual(recall(box), [false, true, "已撤回"]);
  await page.tick();
  assert.deepEqual(recall(box), [false, true, "已撤回"], "名单刷新也不动");
  // 关掉再打开，和没发过的一样
  assert.equal(recall(page.openSeat("claim-1"))[0], true);
  await (await page.check("claim-1")).confirm();
  assert.deepEqual(recall(page.openSeat("claim-1")), [false, false, "撤回"]);
});

test("座位开着时在另一个标签页遮住笔记：「他已经看过了」马上换成只说撤回了，再显示也不回来", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } });
  const { toggleStoryShield } = await page.load("notes/notes-story-shield.js");
  await (await page.check()).confirm();
  page.server.sent["claim-1"].seen = true;
  await page.look();
  const box = page.openSeat("claim-1");
  box.querySelector("[data-seat-recall]").onclick();
  await settle();
  assert.match(page.seatSaid(), /撤回之前他已经看过了/);
  toggleStoryShield(page.current());
  await page.tick();
  assert.equal(box.open, true);
  assert.equal(page.seatSaid(), "已撤回。");
  assert.equal(box.querySelector("[data-seat-letter]").textContent, "");
  assert.equal(box.querySelector("[data-seat-recall]").hidden, true);
  toggleStoryShield(page.current());
  await page.tick();
  assert.equal(page.seatSaid(), "已撤回。");
});

test("座位开着时他退出、换座：框关掉，面板上只说认领变了，焦点回到名单", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" }, 2: { trueRole: "共情者" } });
  await (await page.check()).confirm();
  page.server.sent["claim-1"].seen = true;
  await page.look();
  const heading = page.list().querySelector("h3");
  let focused = 0;
  heading.focus = () => { focused += 1; };
  for (const change of [(seat) => { delete seat.claim; }, (seat) => { seat.claim = "claim-9"; }]) {
    const box = page.openSeat(page.server.seats[0].claim);
    assert.ok(box);
    focused = 0;
    change(page.server.seats[0]);
    await page.look();
    assert.deepEqual([box.open, box.innerHTML], [false, ""]);
    assert.equal(page.said(), "刚才打开的座位，认领已经变了：他退出、换了座位，或者被释放了。");
    assert.doesNotMatch(page.said(), /\d|玩家|收到|看过|身份/, "旁边有给玩家扫的二维码：不说几号，也不说他收没收到、看没看过");
    assert.ok(focused > 0, "焦点不掉到页面外");
    page.server.seats[0].claim = "claim-1";
    await page.look();
  }
  // 自己点「释放」的，说的是释放了谁
  await page.pressRow("release", "claim-2");
  assert.match(page.said(), /已释放「2 号 · 玩家2」/);
});

test("每次发送、撤回都带更大的序号：没等到回答的那次晚到也不算，没写进去时说书人看得出来", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } });
  const first = await page.check();
  page.server.letters = "offline";
  await first.confirm();
  page.server.letters = true;
  await first.confirm();
  assert.match(page.said(), /已发给 1 个座位/);
  await page.pressRow("recall", "claim-1");
  await (await page.check()).confirm();
  const turns = page.server.sends.filter(({ action }) => action !== "list").map(({ payload }) => payload.turn);
  assert.equal(turns.length, 4);
  assert.deepEqual(turns, [...new Set(turns)].sort((a, b) => a - b));
  assert.ok(turns[0] > page.server.calls[0].payload.turn, "和同步圆桌用同一个计数");
  page.current().players[0].name = "改名";
  await page.tick();
  assert.ok(page.server.calls.at(-1).payload.turn > turns[3]);

  const check = await page.check("claim-1");
  page.server.answers["letters:send"] = { body: { stale: true } };
  await check.confirm();
  assert.match(check.problem(), /没有发：在这之后已经发过或撤回过别的。现在的情况写在座位里/);
  assert.equal(check.dialog.open, true);
  assert.doesNotMatch(page.said(), /已发给/);
  delete page.server.answers["letters:send"];
  await check.confirm();
  assert.match(page.said(), /已发给 1 个座位/);
});

test("核对之后人换了、同步换到别的页面、断网：说明没发成，不会当成已发", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" }, 2: { trueRole: "小恶魔" } });
  let check = await page.check();
  assert.equal(check.dialog.open, true);
  page.server.letters = "offline";
  await check.confirm();
  assert.match(check.problem(), /没有确认发成，请检查网络后再发一次/);
  assert.equal(check.dialog.open, true);
  page.server.letters = true;
  page.server.answers["letters:send"] = { body: { superseded: true } };
  await check.confirm();
  assert.match(check.problem(), /没有发：这个房间已经由另一个页面同步/);
  delete page.server.answers["letters:send"];
  page.server.seats[0].claim = "claim-new";
  await page.look(); // 核对框还开着，名单已经是新的
  assert.match(page.list().querySelector("ul").innerHTML, /data-seat-open="claim-new"/);
  const sending = check.confirm();
  check.dialog.querySelector("[data-letters-cancel]").onclick();
  assert.equal(check.dialog.open, true, "正在发的时候不能关");
  await sending;
  assert.equal(page.said(), "已发给 1 个座位。1 号 · 玩家1 没有发：刚才那个人已经不在这个座位上了，请核对后重发。" +
    "还没认领的请当面给他们看：3 号、4 号、5 号、6 号、7 号。");
  assert.ok(page.sent().every(({ page: from }) => from === page.server.calls[0].payload.page), "说明是哪个页面核对的");

  // 看到的就是要发的：核对框开着时魔典变了，也不会悄悄发别的
  check = await page.check("claim-2");
  Object.assign(page.current().players[1], { trueRole: "厨师", trueAlignment: "good" });
  await check.confirm();
  assert.equal(page.sent().at(-1).items[0].content.name, "小恶魔");
  await page.look();
  assert.match(page.row(2), /身份改过，还没重发/);

  // 另一个标签页存过更新的笔记：不照旧内容发
  check = await page.check("claim-2");
  const sent = page.sent().length;
  page.storage.setItem("botc-game-notes-v3:account:11111111-1111-4111-8111-111111111111", "saved by the other tab");
  await check.confirm();
  assert.match(check.problem(), /本页不是最新的/);
  assert.equal(page.sent().length, sent);
});

test("等名单的时候离开了这一局：不再弹出核对框", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } });
  const pressed = page.pressRow("send", "claim-1");
  global.window.location.pathname = "/roles";
  const left = page.tick();
  global.window.location.pathname = "/notes";
  page.dialogs[0].open = true; // 真的 <dialog> 从页面上拿掉以后还写着 open
  await Promise.all([pressed, left]);
  assert.equal(page.dialogs[0].removed, true);
  assert.deepEqual(page.dialogs.slice(1).map((dialog) => dialog.innerHTML), [""], "只有点开过的座位，也收起来了");
});

test("笔记遮挡、隐藏私密信息时：名单、按钮和核对框都不露身份", async (t) => {
  const page = await openPanel(t, { 1: { trueRole: "厨师" } });
  const { toggleStoryShield } = await page.load("notes/notes-story-shield.js");
  const hide = [
    (on) => toggleStoryShield(page.current(), on),
    (on) => { page.state.notes.ui.hiddenGame = on ? page.current().id : ""; }];
  for (const turn of hide) {
    assert.equal(page.all.hidden, false);
    const check = await page.check();
    assert.match(check.html, /厨师/);
    turn(true);
    await page.tick();
    assert.deepEqual([check.dialog.open, check.dialog.innerHTML], [false, ""]);
    assert.equal(page.all.hidden, true);
    assert.doesNotMatch(page.list().querySelector("ul").innerHTML, /身份|已看|没收到/);
    assert.equal(page.row(1), "", "点开的座位里也没有身份的事");
    await page.pressRow("send", "claim-1");
    await page.pressRow("recall", "claim-1");
    assert.equal(page.dialogs.some(({ innerHTML }) => innerHTML.includes("核对要发的身份")), false);
    turn(false);
    await page.tick();
  }
  assert.equal(page.server.sends.every(({ action }) => action === "list"), true);
});

test("数据库里没有发身份的函数：没有入口，只试一次；连不上或出错时不当成没有", async (t) => {
  for (const options of [{ letters: false }, { letters: false, old: true }]) {
    const page = await openPanel(t, { 1: { trueRole: "厨师" } }, options);
    for (let index = 0; index < 5; index += 1) await page.look();
    assert.equal(page.server.sends.length, options.old ? 0 : 1);
    assert.equal(page.all.hidden, true);
    assert.doesNotMatch(page.list().querySelector("ul").innerHTML, /身份/);
    assert.match(page.button.textContent, /同步中/);
  }
  const page = await openPanel(t, { 1: { trueRole: "厨师" } }, { letters: "offline" });
  assert.equal(page.all.hidden, true);
  for (let index = 0; index < 20; index += 1) await page.look();
  assert.ok(page.server.sends.length > 3 && page.server.sends.length < 9, `放慢地试：${page.server.sends.length}`);
  assert.match(page.button.textContent, /同步中/, "不影响圆桌");
  page.server.letters = true;
  page.server.answers["letters:list"] = { status: 500, body: { message: "server error" } };
  for (let index = 0; index < 13; index += 1) await page.look();
  assert.equal(page.all.hidden, true);
  delete page.server.answers["letters:list"];
  for (let index = 0; index < 13; index += 1) await page.look();
  assert.equal(page.all.hidden, false);
  // 读到过一次以后再断网：上次看到的还在
  page.server.letters = "offline";
  await page.look();
  assert.match(page.row(1), /身份还没发/);
  page.server.letters = true;

  // 面板收起来就不问
  page.dialogs[0].close();
  const { length } = page.server.sends;
  for (let index = 0; index < 3; index += 1) await page.look();
  assert.equal(page.server.sends.length, length);
});

// ---------------------------------------------------------------------------------------------------
// 玩家的手机

const letter = (extra = {}) => ({ id: "letter-1", kind: "role", slot: "", again: false, seen: false, content: CHEF, ...extra });
const seated = (letters, extra = {}) => ({ mine: phone.seat(1), letters, ...extra });
async function openPhone(t, letters, options = {}) {
  const page = await phone.openRoom(t, { letters: true, stored: phone.saved, answers: { state: seated(letters) }, ...options });
  const [section, card, hold, tap] = ["letter", "letter-card", "letter-hold", "letter-tap"].map(page.data);
  const down = () => hold.onpointerdown({ button: 0, pointerId: 1 });
  return {
    ...page, section, card, hold, tap, down,
    answer: (next, extra) => { page.room.answers.state = seated(next, extra); },
    reports: () => page.room.calls.filter(({ action }) => action === "state").map(({ payload }) => [payload.letters, payload.seen]),
    /** 按一下、松开：打开的时候写着什么。 */
    peek() {
      down();
      const shown = card.innerHTML;
      hold.onpointerup();
      return shown;
    },
    /** 旁边的人看得到的、读屏软件念得到的：身份那一块的样子和能不能按，还有页面上会自己出现的几句话。 */
    looks: () => [section, card, hold, tap, page.status, page.data("notice"), page.data("feedback")]
      .map(({ hidden, disabled, textContent, innerHTML }) => ({ hidden, disabled, textContent, innerHTML })),
    /** 页面上和本机存储里都没有这些字。 */
    isClean() {
      const everything = JSON.stringify([page.storage, ...page.storage.keys(), ...page.storage.values(), page.status, page.memo, card, hold, tap, section, page.table.innerHTML,
        ...["seat", "notice", "feedback"].map(page.data), global.document.title, global.window.location]);
      return !/厨师|小恶魔|镇民|恶魔|善良|邪恶/.test(everything);
    },
  };
}

test("有没有身份、看没看过、改发、撤回：手机上那一块一模一样，也不提醒；这些只写在打开的卡片里", async (t) => {
  const page = await openPhone(t, []);
  assert.deepEqual([page.section.hidden, page.hold.disabled, page.tap.disabled], [false, false, false]);
  assert.match(page.peek(), /说书人还没有发过内容。/);
  const looks = page.looks();
  let focused = 0;
  page.card.focus = page.hold.focus = page.tap.focus = () => { focused += 1; };
  for (const [letters, shown] of [
    [[letter()], /^<p class="room-letter-name">厨师/],
    [[letter({ content: undefined })], /^<p class="room-letter-name">厨师/],
    [[letter({ content: undefined, seen: true })], /^<p class="room-letter-name">厨师/],
    [[letter({ id: "letter-2", again: true, content: IMP })], /身份有更新，请再看一次。[\s\S]*小恶魔/],
    [[letter({ id: "letter-2", again: true, content: undefined, seen: true })], /^<p class="room-letter-name">小恶魔/],
    [[], /说书人撤回了发给你的身份，请以他当面说的为准。/],
    [[letter({ id: "letter-3" })], /^<p class="room-letter-name">厨师/],
  ]) {
    page.answer(letters);
    await page.tick();
    assert.deepEqual(page.looks(), looks);
    assert.ok(page.isClean());
    assert.match(page.peek(), shown);
    assert.deepEqual(page.looks(), looks, "看过以后也一样");
    await page.settle();
  }
  assert.equal(focused, 0, "焦点不自己跑到那一块上");
  const { LETTER, TELLS } = await page.load("rooms/guest-letters.js");
  assert.equal(LETTER.replace(/<(strong|span)>.*?<\/\1>|letter|aria-label="\W*"/g, ""),
    TELLS.replace(/<(strong|span)>.*?<\/\1>|<p>说书人发来的.*?<\/p>|letter|tells|aria-label="\W*"/g, ""), "两块的结构也一样");
});

test("收到身份：按住才显示，松开就没了；第一次看到时告诉说书人", async (t) => {
  const page = await openPhone(t, [letter()]);
  assert.deepEqual([page.section.hidden, page.hold.disabled], [false, false]);
  assert.ok(page.isClean());
  await page.tick();
  assert.deepEqual(page.reports(), [[undefined, undefined], [["letter-1"], undefined]], "拿到了就告诉服务器，不用再带内容");

  // 服务器不再带内容，手上的还在
  page.answer([letter({ content: undefined })]);
  await page.tick();
  page.down();
  assert.match(page.card.innerHTML, /厨师[\s\S]*镇民 · 善良[\s\S]*厨师的能力。/);
  assert.equal(page.isClean(), false);
  await page.settle();
  assert.deepEqual(page.reports().at(-1), [["letter-1"], ["letter-1"]], "马上告诉，不等下一次");
  page.hold.onpointerup();
  assert.ok(page.isClean());
  assert.deepEqual([page.card.hidden, page.card.innerHTML], [true, '<p class="room-letter-covered">已遮住</p>']);

  // 没存成功就一直带着；服务器记下以后不再带，再看也不重复
  page.room.online = false;
  await page.tick();
  page.room.online = true;
  await page.tick();
  assert.deepEqual(page.reports().at(-1)[1], ["letter-1"]);
  page.answer([letter({ content: undefined, seen: true })]);
  await page.tick();
  page.peek();
  await page.tick();
  assert.deepEqual(page.reports().at(-1), [["letter-1"], undefined]);
  assert.ok(page.room.calls.every(({ name }) => name === "notes_room_phone"));
});

test("失去焦点、触摸被打断、离开页面、切到后台都马上遮住；回来时重新取", async (t) => {
  const page = await openPhone(t, [letter()]);
  for (const cover of [() => page.hold.onpointercancel(), () => page.hold.onlostpointercapture(), () => page.hold.onblur(), () => page.listeners.get("blur")()]) {
    page.down();
    assert.equal(page.isClean(), false);
    cover();
    assert.ok(page.isClean());
  }
  const looks = page.looks();
  page.down();
  await page.show(true);
  assert.ok(page.isClean());
  assert.deepEqual(page.looks(), looks);
  assert.match(page.peek(), /正在重新连接，连上后可以看身份。/, "内容已经忘掉了");
  page.answer([letter({ content: undefined })]); // 服务器以为还在手上：没有内容就说没有，下一次再要
  await page.show(false);
  assert.equal(page.reports().at(-1)[0], undefined);
  assert.match(page.peek(), /正在重新连接/);
  page.answer([letter()]);
  await page.tick();
  assert.match(page.peek(), /厨师/);
  page.down();
  page.listeners.get("pagehide")();
  assert.ok(page.isClean());
  assert.match(page.peek(), /正在重新连接/);

  // 长按不弹菜单，也不选中文字
  for (const handler of [page.hold.ontouchstart, page.section.oncontextmenu]) {
    let prevented = 0;
    handler({ preventDefault: () => { prevented += 1; } });
    assert.equal(prevented, 1);
  }
  const reopened = await openPhone(t, [letter()]);
  reopened.hold.onpointerdown({ button: 2, pointerId: 1 });
  assert.ok(reopened.isClean());
});

test("键盘按住空格或回车；点一下显示，焦点移到内容上，再点或过一会儿遮住", async (t) => {
  const page = await openPhone(t, [letter()]);
  for (const key of [" ", "Enter"]) {
    let prevented = 0;
    page.hold.onkeydown({ key, preventDefault: () => { prevented += 1; } });
    assert.deepEqual([prevented, page.isClean()], [1, false]);
    page.hold.onkeyup({ key });
    assert.ok(page.isClean());
  }
  page.hold.onkeydown({ key: "Tab", preventDefault: () => assert.fail("Tab 照常用") });
  assert.ok(page.isClean());

  let focused = 0;
  page.card.focus = () => { focused += 1; };
  page.tap.onclick();
  assert.deepEqual([focused, page.tap.textContent, page.isClean()], [1, "遮住", false]);
  page.hold.onpointerup(); // 松开别的手指不影响
  assert.equal(page.isClean(), false);
  page.tap.onclick();
  assert.deepEqual([page.tap.textContent, page.isClean()], ["点一下显示", true]);
  page.tap.onclick();
  const [[id, { callback }]] = [...page.polls].filter(([, { ms }]) => ms === 30000);
  page.polls.delete(id);
  callback();
  assert.ok(page.isClean());
  // 点开了再按住：松开就遮住
  page.tap.onclick();
  page.down();
  page.hold.onpointerup();
  assert.ok(page.isClean());
});

test("正看着空的时候身份送到了：按着的就地换成内容，算看过；点开以后放在桌上的不换，再点一次才有", async (t) => {
  const held = await openPhone(t, []);
  held.down();
  assert.match(held.card.innerHTML, /还没有发过内容/);
  held.answer([letter()]);
  await held.tick();
  assert.match(held.card.innerHTML, /厨师/);
  await held.tick();
  assert.deepEqual(held.reports().at(-1), [["letter-1"], ["letter-1"]]);

  const tapped = await openPhone(t, []);
  const look = async () => { // 下一次看；点开以后还有一个 30 秒的计时，不拨它
    const [id, { callback }] = [...tapped.polls].find(([, { ms }]) => ms !== 30000);
    tapped.polls.delete(id);
    callback();
    await tapped.settle();
  };
  tapped.tap.onclick();
  tapped.answer([letter()]);
  await look();
  assert.ok(tapped.isClean());
  await look();
  assert.match(tapped.card.innerHTML, /还没有发过内容/);
  assert.deepEqual(tapped.reports().at(-1), [["letter-1"], undefined], "收到了，还没看");
  tapped.tap.onclick();
  tapped.tap.onclick();
  assert.match(tapped.card.innerHTML, /厨师/);
});

test("刚切回来就按住：连上以后换成内容，之后才算看过", async (t) => {
  const page = await openPhone(t, [letter()]);
  await page.show(true);
  let go;
  page.room.answers.state = async () => {
    await new Promise((resolve) => { go = resolve; });
    return seated([letter()]);
  };
  await page.show(false);
  page.down();
  assert.match(page.card.innerHTML, /正在重新连接/);
  assert.equal(page.reports().at(-1)[1], undefined);
  go();
  await page.settle();
  assert.match(page.card.innerHTML, /厨师/);
  await page.tick();
  assert.deepEqual(page.reports().at(-1), [["letter-1"], ["letter-1"]]);
});

test("重发后第一次打开提示有更新；撤回、退出、换座、被释放、关房后马上看不到", async (t) => {
  const page = await openPhone(t, [letter({ seen: true })]);
  page.down();
  page.answer([letter({ id: "letter-2", again: true, content: IMP })]);
  await page.tick();
  assert.ok(page.isClean(), "正看着旧的：先遮住");
  page.down();
  assert.match(page.card.innerHTML, /身份有更新，请再看一次。[\s\S]*小恶魔[\s\S]*恶魔 · 邪恶/);
  await page.settle();
  assert.deepEqual(page.reports().at(-1), [["letter-2"], ["letter-2"]]);

  page.answer([]);
  await page.tick();
  assert.ok(page.isClean(), "正看着的时候撤回：马上遮住");
  assert.equal(page.section.hidden, false);
  assert.match(page.peek(), /说书人撤回了/);
  assert.ok(page.isClean());
  await page.tick();
  assert.match(page.peek(), /说书人撤回了/);
  assert.deepEqual(page.reports().at(-1), [undefined, undefined]);

  page.answer([letter({ id: "letter-3" })]);
  await page.tick();
  assert.doesNotMatch(page.peek(), /撤回|有更新/);
  await page.settle();
  // 说书人还不知道这台手机收到了就又改发：手机自己知道换过
  for (const id of ["letter-3b", "letter-3"]) {
    page.answer([letter({ id })]);
    await page.tick();
    await page.tick();
    assert.match(page.peek(), /身份有更新/);
    assert.doesNotMatch(page.peek(), /身份有更新/, "看过了就不再写");
    await page.settle();
  }
  // 换座：新的认领上没有，也不说撤回
  for (const [next, hidden] of [[seated([], { mine: phone.seat(2) }), false], [{ was: { reason: "released" } }, true], [{ was: { reason: "left" } }, true]]) {
    page.answer([letter({ id: "letter-3" })]);
    await page.tick();
    page.down();
    assert.equal(page.isClean(), false);
    await page.settle();
    page.room.answers.state = next;
    await page.tick();
    assert.ok(page.isClean());
    assert.equal(page.section.hidden, hidden);
    if (!hidden) assert.match(page.peek(), /还没有发过内容/);
    assert.deepEqual(page.reports().at(-1), [["letter-3"], ["letter-3"]]);
    await page.tick();
    assert.deepEqual(page.reports().at(-1), [undefined, undefined], "以前的不再提起");
  }
  page.answer([letter({ id: "letter-4" })]);
  await page.tick();
  page.down();
  await page.settle();
  page.room.gone = true;
  await page.tick();
  assert.ok(page.isClean());
  assert.equal(page.section.hidden, true);
  assert.equal(page.listeners.has("blur") || page.listeners.has("pagehide"), false);

  const leaving = await openPhone(t, [letter()]);
  leaving.down();
  leaving.leave();
  assert.ok(leaving.isClean());
});

test("没说阵营的写明去问说书人；内容里的符号照原样显示；不认识的内容不显示，也不说收到了", async (t) => {
  const page = await openPhone(t, [{ id: "night-1", kind: "night", slot: "1", content: { text: "机密" } },
    letter({ content: { name: "<b>乞丐</b>", type: "traveller", ability: "" } })]);
  page.down();
  assert.match(page.card.innerHTML, /&lt;b&gt;乞丐&lt;\/b&gt;[\s\S]*旅行者[\s\S]*阵营请问说书人[\s\S]*没有能力说明/);
  assert.doesNotMatch(page.card.innerHTML, /机密/);
  await page.settle();
  assert.deepEqual(page.reports().at(-1), [["letter-1"], ["letter-1"]]);
});

test("手机上的三种数据库：没有发身份的函数就用座位的，再没有就用旧的，都不反复试；出错不算没有", async (t) => {
  for (const [options, name] of [[{ letters: false }, "notes_room_guest"], [{ letters: false, old: true }, "notes_room"]]) {
    const page = await phone.openRoom(t, { ...options, stored: phone.saved, answers: options.old ? { mine: { seat: 1, memo: "" } } : { state: { mine: phone.seat(1) } } });
    for (let index = 0; index < 4; index += 1) await page.tick();
    assert.equal(page.room.phones, 1);
    assert.equal(page.room.calls.at(-1).name, name);
    assert.match(page.badge(), /1 号 甲/);
    assert.equal(page.data("letter").hidden, true);
  }
  const page = await openPhone(t, [letter()]);
  for (const state of [phone.failure("server error", undefined, 500), phone.failure("statement timeout", "57014", 504)]) {
    page.room.answers.state = state;
    await page.tick();
  }
  page.room.online = false;
  await page.tick();
  assert.match(page.status.textContent, /连接中断/);
  page.down();
  assert.equal(page.isClean(), false, "断网时手上的还能看");
  page.hold.onpointerup();
  await page.settle();
  page.room.online = true;
  page.answer([letter()]);
  await page.tick();
  assert.ok(page.room.calls.every(({ name }) => name === "notes_room_phone"));

  // 回滚以后：退回座位的函数，身份收起来，不说成是撤回
  page.room.letters = false;
  page.room.answers.state = { mine: phone.seat(1) };
  await page.tick();
  assert.equal(page.section.hidden, true);
  assert.equal(page.room.calls.at(-1).name, "notes_room_guest");
  assert.doesNotMatch(page.peek(), /撤回/);
});

test("小队成员用登录的账号收身份", async (t) => {
  const page = await openPhone(t, null, { stored: phone.session, answers: { state: ({ as }) => (as === "account" ? seated([letter()], { mine: phone.seat(1, { team: true }) }) : {}) } });
  assert.equal(page.section.hidden, false);
  page.down();
  assert.match(page.card.innerHTML, /厨师/);
  await page.settle();
  const { name, as, payload } = page.room.calls.at(-1);
  assert.deepEqual([name, as, payload.seen], ["notes_room_phone", "account", ["letter-1"]]);
  page.hold.onpointerup();
  assert.ok(page.isClean());
});
