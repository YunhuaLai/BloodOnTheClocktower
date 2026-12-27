// 改名字的输入框：打字途中对局里什么都不动，名字定下来才写一次（notes-name-typing.js）。拼音打「小恶魔」会途经 x，那是
// 「X先生」的英文名；打「法官」会途经 f，那是一个旅行者的英文名。用真的 routes/notes.js，输入框是假的，事件的先后照
// 浏览器的来：组字结束、change、focusout 紧挨着，窗口失去焦点时也有 change，之后再离开就没有了。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./fixtures/guide-page.js");
const { readStoredNotes } = require("./fixtures/stored-notes.js");

const LIBRARY = path.resolve(__dirname, "../backend/data/library");
const read = (directory, ids) => fs.readdirSync(path.join(LIBRARY, directory))
  .filter((name) => ids.has(name.split("-")[0]))
  .map((name) => yaml.load(fs.readFileSync(path.join(LIBRARY, directory, name), "utf8")));
const scripts = read("scripts", new Set(["s001"]));
// 除了暗流涌动：X先生 x、珀 po、失忆的旅行者 f、法官 judge、官员 bureaucrat。
const roles = read("roles", new Set([...scripts[0].roleIds, "r4029", "r047", "r3920", "r131", "r124"]));

const IMP = ["x", "xi", "xia", "xiao", "xiao'e", "xiao'e'm", "xiao'e'mo", "小恶魔"];
const JUDGE = ["f", "fa", "fa'g", "fa'gu", "fa'gua", "fa'guan", "法官"];
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 5));
const copy = (value) => JSON.parse(JSON.stringify(value));

/** 3 号（或后来加入的旅行者）写着 name，记了两夜；现在是第 2 夜。seat：「小恶魔」「法官」，或入座时没写角色的「法官，后填」。 */
async function open(t, mode, seat = "小恶魔") {
  // 手机宽度的玩家页；宽屏的说书人页，座位编辑区在旁边。resize 换到另一种布局，页面自己重画。
  const media = {};
  const matchMedia = (query) => (media[query] ??= { matches: mode === "storyteller" && query.includes("1200"), listeners: [], addEventListener(_, listener) { this.listeners.push(listener); } });
  const resize = () => {
    const changed = Object.entries(media).filter(([query]) => query.includes("1200")).map(([, item]) => item);
    changed.forEach((item) => { item.matches = !item.matches; });
    changed.forEach((item) => item.listeners.forEach((listener) => listener()));
  };
  const page = await openGuide(t, {
    matchMedia, roles, scripts, setup: { scriptMode: "script", scriptId: "s001", scriptName: "暗流涌动", playerCount: 8 }, seats: { 1: "洗衣妇" },
  });
  const route = await page.load("routes/notes.js");
  const replay = await page.load("notes/notes-replay.js");
  const own = await page.load("notes/notes-player-actions.js");
  const { findGameRole } = await page.load("notes-claims.js");
  const { document, window } = global;
  Object.assign(window, { location: { pathname: "/notes", search: "", hash: "" }, scrollTo: () => {} });
  document.activeElement = null;
  document.hasFocus = () => true;

  const isStory = mode === "storyteller";
  const field = isStory ? "trueRole" : "claim";
  if (!isStory) {
    page.current().mode = "player";
    page.state.notes.ui.activeTab = "players";
  }
  const [name, isBlank] = seat.split("，");
  const traveller = name === "法官"
    ? (await page.load("notes/notes-game-actions.js")).seatTraveller(page.current(), isBlank ? null : roles.find((role) => role.name === name)) : null;
  const { id } = traveller || page.player(3);
  const player = () => page.current().players.find((item) => item.id === id);

  /** 点进输入框，全选，准备重打。用户打过字、和上次报告时不一样，浏览器才报告 change；代码改的值不算。 */
  const focus = (dataset = { playerId: id, field }, value = player()[field], isInSheet = false) => {
    let shown = value;
    let reported = value;
    const reportChange = () => {
      if (shown === reported) return;
      reported = shown;
      route.handleNotesFieldChange(input, true);
    };
    const input = {
      dataset, type: "text", defaultValue: value, isStuck: false,
      get value() { return shown; },
      set value(text) { if (!input.isStuck) shown = reported = text; },
      matches: (selector) => selector.includes('input[type="text"]') || (isInSheet && selector.startsWith(".notes-player-sheet")),
      closest: (selector) => (selector === "[data-player-id][data-field]" && dataset.field ? input : null),
    };
    document.activeElement = input;
    return Object.assign(input, {
      /** isComposing：拼音还没上屏，浏览器报告了组字。 */
      type(text, isComposing = false) {
        if (isComposing) route.noteComposition({ type: "compositionupdate", target: input, data: text });
        shown = text;
        route.handleNotesFieldChange(input, false);
        return input;
      },
      /** 离开输入框，焦点到了别处。 */
      leave({ isComposing = false } = {}) {
        if (isComposing) route.noteComposition({ type: "compositionend", target: input, data: shown });
        document.activeElement = null;
        reportChange();
        route.handleNotesFieldLeave(input);
      },
      /** 重画时输入框被移走。Chromium 当场报告 change 和 focusout，规范里是都不报告。 */
      remove(isReported) {
        document.activeElement = null;
        if (!isReported) return;
        reportChange();
        route.handleNotesFieldLeave(input);
      },
      /** 切到别的窗口：输入框还是当前的那一个。 */
      goAway({ isComposing = false } = {}) {
        document.hasFocus = () => false;
        reportChange();
        route.handleNotesFieldLeave(input);
        if (isComposing) route.noteComposition({ type: "compositionend", target: input, data: shown });
        return input;
      },
      comeBack() { document.hasFocus = () => true; },
    });
  };
  const press = (action, dataset = {}) => {
    page.wait(1000);
    route.handleNotesAction({ dataset: { notesAction: action, ...dataset }, closest: () => null, matches: () => false });
  };
  const write = (night, value) => {
    const key = findGameRole(player()[field], page.current()).id === "r131" ? "nominee" : "seat";
    assert.ok(own.updatePlayerDraftRoleInfo(id, "target", 0, key, value, { phaseType: "night", phaseNumber: night }));
    own.persistPlayerDraft(id);
  };
  if (isBlank) focus().type("f").type("法官").leave();
  else if (!traveller) focus().type(name).leave();
  assert.equal(player()[field], name);
  write(1, "5");
  if (!traveller) write(2, "6");
  const nights = traveller ? 1 : 2;

  const records = (item = player()) => (item.roleInfo?.records || []).filter((row) => Object.keys(row.targetEntries[0] || {}).length).length;
  const timeline = () => page.current().dayRecords.flatMap((day) => day.abilityRecords).filter((item) => item.playerId === id).map((item) => item.roleName);
  const at = { phaseType: "night", phaseNumber: 2 };
  /** 名字、记录、时间线，还有推理和回放读到的。 */
  const look = () => {
    const seen = (players) => { const item = players.find((one) => one.seat === player().seat); return [item.claim, records(item)]; };
    return copy({
      name: player()[field], role: player().roleInfo.roleId, records: records(), timeline: timeline(),
      deduction: seen(replay.buildDeductionInput(page.current(), { roles }).players),
      replay: seen(replay.restorePhase(page.current(), { at, roles }).players),
      shared: seen(replay.publicPhase(page.current(), roles, at).players),
    });
  };
  /** 页面关掉（closing）或切到后台以后被手机关掉（hidden），再打开时存着的那一局。 */
  const reopen = (when = "closing") => {
    route.saveTypedName(when);
    page.notes.flushNotesState();
    const stored = readStoredNotes({ getItem: (key) => window.localStorage.getItem(key) }).games.find((game) => game.id === page.current().id);
    const game = page.notes.normalizeGame(copy(stored), 0);
    const item = game.players.find((one) => one.id === id);
    return [item[field], item.roleInfo.roleId, records(item)];
  };
  /** 页面画过几次。 */
  let drawn = 0;
  let html = page.app.innerHTML;
  let isRemovalReported = true;
  Object.defineProperty(page.app, "innerHTML", { get: () => html, set: (value) => {
    document.activeElement?.remove?.(isRemovalReported);
    html = value;
    drawn += 1;
  } });
  // resize 只重画开着的对局。
  const { querySelector } = page.app;
  page.app.querySelector = (selector) => (selector.startsWith(".notes-shell") ? {} : querySelector?.(selector) || null);
  /** 画出来的名字框里写着什么；这一页没有画他的名字框时是 undefined。 */
  const drawnName = () => html.match(new RegExp(`<input[^>]*data-player-id="${id}"[^>]*data-field="${field}"[^>]*value="([^"]*)"`))?.[1];
  return { ...page, draws: () => drawn, drawnName, resize, reportRemoval: (value) => { isRemovalReported = value; }, route, id, field, isStory, player, focus, press, write, look, reopen, records, timeline, nights };
}

const WHO = [["玩家", "player"], ["说书人", "storyteller"]];

for (const [who, mode] of WHO) {
  for (const [seat, letters] of [["小恶魔", IMP], ["法官", JUDGE], ["法官，后填", JUDGE]]) {
    test(`${who}：${seat}用拼音重打一遍同一个名字，途中和打完以后对局一个字都不变`, async (t) => {
      const page = await open(t, mode, seat);
      const before = page.look();
      assert.deepEqual([before.records, before.timeline.length], [page.nights, page.nights]);
      // 刚带着角色入座的旅行者，声明历史要到重新打开才有，记录在那之前不进推理。
      if (!page.isStory && page.player().claimHistory) assert.deepEqual(before.deduction, [letters.at(-1), page.nights]);
      const game = JSON.stringify(page.current());
      const undone = (await page.load("notes/notes-history.js")).history.changes();

      // 报告组字的输入法，和不报告的。
      for (const isComposing of [true, false]) {
        const input = page.focus();
        for (const text of letters) {
          input.type(text, isComposing && text !== letters.at(-1));
          assert.deepEqual(page.look(), before, text);
          assert.deepEqual(page.reopen(), [before.name, before.role, page.nights], `${text}，刷新`);
        }
        const drawn = page.draws();
        input.leave();
        assert.equal(JSON.stringify(page.current()), game, "名字没变，什么都不写，也不算改过");
        assert.equal(page.draws(), drawn, "也不重画：重画会让离开时按下的那个按钮点不中");
      }
      assert.equal((await page.load("notes/notes-history.js")).history.changes(), undone, "没有多出可撤销的一步");
      assert.deepEqual(page.reopen(), [before.name, before.role, page.nights]);
      await nextTask();
    });
  }

  test(`${who}：真的换成另一个角色，离开输入框时才清空，和原来一样`, async (t) => {
    for (const [seat, letters, roleId] of [["小恶魔", ["z", "zhan", "zhan'bu'shi", "占卜师"], "r006"], ["法官", ["g", "guan'yuan", "官员"], "r124"], ["小恶魔", ["s", "sp", "spy"], "r018"]]) {
      const page = await open(t, mode, seat);
      const before = page.look();
      const input = page.focus();
      for (const text of letters) assert.deepEqual((input.type(text), page.look()), before, text);
      input.leave();
      const { name, role, records } = page.look();
      assert.deepEqual([name, role, records], [letters.at(-1), roleId, 0]);
      if (!page.isStory) {
        const [first, second, ...more] = page.player().claimHistory;
        assert.deepEqual([first.role, first.roleInfo.records.length, second.role, more.length], [seat, page.nights, letters.at(-1), 0], "原来的进了声明历史");
      }
      assert.deepEqual(page.reopen(), [letters.at(-1), roleId, 0]);
      page.press("undo");
      assert.deepEqual(page.look(), before, "撤销一次就回来");
    }
  });

  test(`${who}：打英文名照样认得出来；同一个角色的英文名，记录还是他的`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    // 手机上的英文键盘也报告组字，离开时还没结束。
    for (const isComposing of [false, true]) {
      const input = page.focus();
      for (const text of ["i", "im", "imp"]) input.type(text, isComposing);
      input.leave({ isComposing });
      const { name, role, records, timeline, deduction } = page.look();
      assert.deepEqual([name, role, records, timeline.length], ["imp", "r021", 2, 2]);
      if (!page.isStory) assert.deepEqual([deduction, page.player().claimHistory.length], [["imp", 2], 1], "还是那一条声明，推理也读得到");
      await nextTask();
      page.focus().type("小恶魔").leave();
      assert.deepEqual(page.look(), before);
    }
    page.focus().type("占卜师").leave();
    page.focus().type("i").type("imp").leave();
    assert.deepEqual([page.look().name, page.look().role, page.look().records], ["imp", "r021", page.isStory ? 0 : 2], "玩家的记录跟着角色回来");
    // 一两个字母的英文名也行，只要不是没上屏的拼音：没有组字，或者按回车让字母上了屏。
    page.focus().type("p").type("po").leave();
    assert.deepEqual([page.look().name, page.look().role], ["po", "r047"]);
    const entered = page.focus().type("x", true);
    page.route.noteComposition({ type: "compositionend", target: entered, data: "x" });
    await nextTask();
    entered.leave();
    assert.deepEqual([page.look().name, page.look().role], ["x", "r4029"]);
  });

  test(`${who}：拼音还没上屏就点了别处，当作没改；接着撤销、换一局、按按钮，记录都在`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    const game = page.current();
    // iPhone 的拼音键盘在音节之间放 U+2006；「小e'mo」是先选好了一个字。
    for (const letters of ["x", "f", "xi", "xiao'e'mo", "xiao\u2006e\u2006mo", "小e'mo", "小e\u2006mo"]) {
      const input = page.focus().type(letters, true);
      const drawn = page.draws();
      input.leave({ isComposing: true });
      assert.deepEqual([input.value, page.draws()], ["小恶魔", drawn], "框里换回原来的名字，不重画");
      assert.deepEqual(page.look(), before, letters);
      await nextTask();
    }

    // 有的浏览器先报告 change，再结束组字，这时换回去的名字不生效：等组字结束再放一次。
    const stuck = page.focus().type("xiao\u2006e", true);
    stuck.isStuck = true;
    stuck.leave();
    assert.deepEqual([page.look(), stuck.value], [before, "xiao\u2006e"]);
    stuck.isStuck = false;
    page.route.noteComposition({ type: "compositionend", target: stuck, data: stuck.value });
    await nextTask();
    assert.deepEqual([page.look(), stuck.value], [before, "小恶魔"]);
    // 输入法没报告组字，U+2006 也认得出来；普通空格的是用户自己打的。
    for (const letters of ["xiao\u2006e\u2006mo", "i\u2006mp"]) {
      page.focus().type(letters).leave();
      assert.deepEqual(page.look(), before, letters);
    }
    page.focus().type("xiao e mo").leave();
    assert.deepEqual([page.look().name, page.look().records], ["xiao e mo", 2]);
    page.press("undo");
    assert.deepEqual(page.look(), before);

    // 撤销和座位上的按钮不让输入框失去焦点：退掉的只是正在打的字，不是上一夜的记录。
    page.focus().type("x", true);
    page.press("undo");
    assert.deepEqual(page.look(), before);
    page.press("undo");
    assert.equal(page.look().records, 1, "再按一次才退前一步");
    page.press("redo");
    assert.deepEqual(page.look(), before);
    page.focus().type("x", true);
    page.press("cycle-player-field", { playerId: page.id, field: "condition" });
    assert.deepEqual([page.look().name, page.look().records], ["小恶魔", 2]);
    assert.notEqual(page.player().condition, "unknown", "按钮照样管用");

    const other = page.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7, mode });
    page.state.notes.games.push(other);
    page.focus().type("x", true).leave({ isComposing: true });
    page.press("go-home");
    page.press("open-game", { gameId: other.id });
    assert.equal(page.current().id, other.id);
    page.press("open-game", { gameId: game.id });
    assert.deepEqual([page.look().name, page.look().role, page.look().records], ["小恶魔", "r021", 2]);
  });

  test(`${who}：没离开输入框就点按钮，打好的名字先写进去；撤销以后，输入框移走时的 change 不再写一遍`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    const input = page.focus().type("占卜师");
    page.press("cycle-player-field", { playerId: page.id, field: "condition" });
    assert.deepEqual([page.look().name, page.look().records], ["占卜师", 0]);
    document.activeElement = null;
    page.route.handleNotesFieldChange(input, true);
    // 焦点没离开过，0.9 秒以内的两下算同一步（notes-history.js）。
    page.press("undo");
    if (page.look().name !== before.name) page.press("undo");
    assert.deepEqual(page.look(), before);

    const next = page.focus().type("占卜师");
    page.press("undo");
    assert.deepEqual(page.look(), before, "撤销的是刚打的名字");
    document.activeElement = null;
    page.route.handleNotesFieldChange(next, true);
    page.route.handleNotesFieldLeave(next);
    assert.deepEqual(page.look(), before);
  });

  test(`${who}：切到别的窗口再回来接着打，只有字母和没打完的都不算；已经是一个角色的名字就写进去`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    const input = page.focus();
    for (const [text, isComposing] of [["x", true], ["x", false], ["xiao\u2006e", false], ["小e'mo", false], ["", false], ["小", false]]) {
      input.type(text, isComposing).goAway({ isComposing });
      assert.deepEqual(page.look(), before, text);
      assert.deepEqual(page.reopen("hidden"), ["小恶魔", "r021", 2], `${text}，页面就此关掉`);
      input.comeBack();
      await nextTask();
    }
    input.type("小恶魔").leave();
    assert.deepEqual(page.look(), before);

    // 没上屏的 x 留在框里，回来以后没再打字就离开：浏览器不再报告 change，也不当成 X先生。
    const left = page.focus().type("x", true);
    left.goAway({ isComposing: true });
    left.comeBack();
    await nextTask();
    left.leave();
    assert.deepEqual([page.look(), left.value], [before, "小恶魔"]);

    // 回来以后接着打完的算数；打回原来的名字，离开时也不重画（重画会吞掉这一下点按）。
    const more = page.focus().type("x", true);
    more.goAway({ isComposing: true });
    more.comeBack();
    await nextTask();
    more.type("占卜师").leave();
    assert.deepEqual([page.look().name, page.look().records], ["占卜师", 0]);
    page.press("undo");
    assert.deepEqual(page.look(), before);
    const drawn = page.draws();
    page.focus().type("x").type("小恶魔").leave();
    assert.deepEqual([page.look(), page.draws()], [before, drawn]);

    // 自己打的 po 像拼音，回来以后离开输入框才算；imp、占卜师切走时就算。
    const typed = page.focus().type("po").goAway();
    assert.deepEqual(page.look(), before);
    typed.comeBack();
    typed.leave();
    assert.deepEqual([page.look().name, page.look().role], ["po", "r047"]);
    page.press("undo");
    for (const [text, records] of [["imp", 2], ["占卜师", 0]]) {
      const one = page.focus().type(text).goAway();
      assert.deepEqual([page.look().name, page.look().records], [text, records]);
      one.comeBack();
      one.leave();
    }

    // 切到后台时先存下来，页面没有重画：离开输入框时补上。
    const saved = page.focus().type("小恶魔");
    page.route.saveTypedName("hidden");
    assert.equal(page.look().name, "小恶魔");
    const count = page.draws();
    saved.leave();
    assert.equal(page.draws(), count + 1);
  });

  test(`${who}：自由文字打完没离开，切到后台就写进去；回来接着打还是同一条声明，离开时重画`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    for (const text of ["厨师/共情者", "不说", "？"]) {
      const input = page.focus().type(text);
      const drawn = page.draws();
      assert.deepEqual(page.reopen("hidden"), [text, "r021", 2]);
      assert.equal(page.draws(), drawn, "框还在用，不重画");
      for (const letters of ["z", "zhan"]) assert.equal((input.type(letters, true), page.look().name), text, "回来以后的途中也不写");
      input.type("占卜师").leave();
      assert.deepEqual([page.look().name, page.look().records, page.draws()], ["占卜师", 0, drawn + 1]);
      if (!page.isStory) assert.deepEqual(page.player().claimHistory.map((claim) => claim.role), ["小恶魔", "占卜师"]);
      for (let i = 0; i < 2 && page.look().name !== "小恶魔"; i += 1) page.press("undo");
      assert.deepEqual(page.look(), before);
    }

    // 两个角色里定下一个：是原来名字的前几个字，但已经是一个角色的名字，照样写。
    page.focus().type("占卜师/共情者").leave();
    page.focus().type("占卜师");
    assert.deepEqual(page.reopen("hidden"), ["占卜师", "r006", 0]);
    for (let i = 0; i < 3 && page.look().name !== "小恶魔"; i += 1) page.press("undo");
    assert.deepEqual(page.look(), before);

    // 桌面上切到别的窗口也一样。回来以后没再改就离开：页面还没画过这个名字，要补上。
    const away = page.focus().type("厨师/共情者").goAway();
    assert.deepEqual([page.look().name, page.look().records], ["厨师/共情者", 2]);
    away.comeBack();
    const drawn = page.draws();
    away.leave();
    assert.deepEqual([page.look().name, page.draws()], ["厨师/共情者", drawn + 1]);
  });

  test(`${who}：前面的字已经上屏，后面的拼音没上屏就点了别处：只去掉没上屏的字母`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    const cases = [["占卜师", "hai", 0], ["厨师/共情者", "h", 2], ["小", "e'mo", 2], ["小", "e\u2006mo", 2]];
    for (const [text, letters, records] of cases) {
      const compose = () => {
        const input = page.focus().type(text);
        page.route.noteComposition({ type: "compositionupdate", target: input, data: letters });
        input.type(text + letters);
        return input;
      };
      const end = (input) => page.route.noteComposition({ type: "compositionend", target: input, data: letters });
      const check = (label) => {
        assert.deepEqual([page.look().name, page.look().records], [text, records], `${text} + ${letters}，${label}`);
        page.press("undo");
        assert.deepEqual(page.look(), before);
      };

      const left = compose();
      end(left);
      left.leave();
      assert.equal(left.value, text);
      check("点别处");
      await nextTask();

      // 先报告 change、后结束组字的浏览器，这时改不了框里的字：写进对局的仍然没有字母。
      const stuck = compose();
      stuck.isStuck = true;
      stuck.leave();
      check("改不了框里的字");
      end(stuck);
      await nextTask();

      // 切走窗口时先写上屏了的字，和自由文字一样；原来名字的前几个字仍然等。字母留在框里，回来以后没再打字就离开，
      // 不再报告组字。
      const away = compose();
      away.goAway();
      end(away);
      assert.deepEqual([page.look().name, page.look().records, away.value], [text === "小" ? "小恶魔" : text, records, text + letters]);
      away.comeBack();
      await nextTask();
      away.leave();
      check("切走再回来");
    }
    // 没报告组字，靠 U+2006 认出来的。
    page.focus().type("小e\u2006mo").leave();
    assert.deepEqual([page.look().name, page.look().records], ["小", 2]);
  });

  test(`${who}：前面的字已经上屏、后面的拼音没上屏时刷新页面，存下上了屏的字；只剩原来名字的前几个字的不存`, async (t) => {
    // 浏览器报告了组字的，和没报告、只看得出像拼音的。
    for (const isReported of [true, false]) {
      for (const [text, letters, saved] of [["占卜师", "hai", ["占卜师", "r006", 0]], ["不说", "h", ["不说", "r021", 2]], ["小", "e'mo", ["小恶魔", "r021", 2]]]) {
        const page = await open(t, mode);
        const input = page.focus().type(text);
        if (isReported) page.route.noteComposition({ type: "compositionupdate", target: input, data: letters });
        input.type(text + letters);
        assert.deepEqual(page.reopen("closing"), saved, `${text} + ${letters}`);
      }
    }
  });

  test(`${who}：前面的字已经上屏、后面的拼音没上屏时切到后台，先写上了屏的字；回来接着打还是同一条声明`, async (t) => {
    for (const isReported of [true, false]) {
      for (const [text, letters, saved] of [["占卜师", "hai", ["占卜师", "r006", 0]], ["不说", "h", ["不说", "r021", 2]], ["小", "e'mo", ["小恶魔", "r021", 2]]]) {
        const page = await open(t, mode);
        const before = page.look();
        const input = page.focus().type(text);
        if (isReported) page.route.noteComposition({ type: "compositionupdate", target: input, data: letters });
        input.type(text + letters);
        const drawn = page.draws();
        assert.deepEqual(page.reopen("hidden"), saved, `${text} + ${letters}`);
        assert.deepEqual([input.value, page.draws()], [text + letters, drawn], "框还在用，里面的字不动");
        input.type("共情者").leave();
        assert.deepEqual([page.look().name, page.look().role, page.look().records], ["共情者", "r005", 0]);
        if (!page.isStory) assert.deepEqual(page.player().claimHistory.map((claim) => claim.role), ["小恶魔", "共情者"]);
        for (let i = 0; i < 2 && page.look().name !== "小恶魔"; i += 1) page.press("undo");
        assert.deepEqual(page.look(), before);
      }
    }
  });

  test(`${who}：打了又改回原样，不离开就按按钮：按钮改的名字不会被旧名字盖回去`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    page.focus().type("占卜师").leave();
    page.focus().type("占卜师1").type("占卜师");
    page.press("undo");
    assert.deepEqual(page.look(), before);
    if (page.isStory) {
      // 4 号小恶魔自杀，「谁接任小恶魔？」点到的正好是名字框还开着的 3 号。
      page.focus().type("投毒者").leave();
      const demon = page.current().players.find((player) => player.seat === 4);
      const own = await page.load("notes/notes-player-actions.js");
      page.focus({ playerId: demon.id, field: "trueRole" }, "").type("小恶魔").leave();
      own.updatePlayerDraftRoleInfo(demon.id, "target", 0, "seat", "4", { phaseType: "night", phaseNumber: 2 });
      own.updatePlayerField(demon.id, "status", "night-dead");
      own.persistPlayerDraft(demon.id);
      page.render();
      page.goTo("小恶魔");
      const heir = page.buttons().find((button) => button.dataset.notesAction === "guide-succeed");
      assert.equal(heir.dataset.successor, page.id);
      page.focus().type("投毒").type("投毒者");
      page.wait(1000);
      page.route.handleNotesAction(heir);
      assert.deepEqual([page.look().name, page.player().trueAlignment, page.player().newRoleNight], ["小恶魔", "evil", 2]);
    } else {
      page.focus().type("占卜师").leave();
      page.focus().type("占卜师1").type("占卜师");
      page.press("claim-edit", { owner: page.id, claimKey: page.player().claimHistory[0].id, claimField: "primary" });
      assert.deepEqual([page.look().name, page.look().records], ["小恶魔", 2]);
      page.focus().type("小恶魔1").type("小恶魔");
      page.press("claim-edit", { owner: page.id, claimKey: page.player().claimHistory.at(-1).id, claimField: "withdraw" });
      assert.deepEqual([page.look().name, page.player().claimHistory.at(-1).roleInfo.records.length], ["占卜师", 2], "撤回的那条，记录还在它名下");
    }
  });

  test(`${who}：打到一半换了笔记空间，名字写进原来那个空间的对局，不写进另一个`, async (t) => {
    const page = await open(t, mode);
    const { id } = page.current();
    const nameNow = () => page.state.notes.games.find((game) => game.id === id).players.find((one) => one.id === page.id)[page.field];
    // 两个空间里都有这一局。
    const game = copy(page.current());
    page.notes.switchNotesSpace("user-2");
    page.state.notes.games.push(game);
    page.state.notes.activeGameId = id;
    page.notes.saveNotesState();
    page.notes.switchNotesSpace("");
    page.state.notes.activeGameId = id;
    for (const isReported of [true, false]) {
      page.reportRemoval(isReported);
      const input = page.focus().type("占卜师");
      page.notes.switchNotesSpace("user-2");
      page.state.notes.activeGameId = id;
      page.route.handleNotesFieldChange(input, true);
      assert.equal(nameNow(), "小恶魔");
      page.notes.switchNotesSpace("");
      page.state.notes.activeGameId = id;
      assert.equal(nameNow(), "占卜师");
      page.focus().type("小恶魔").leave();
    }
  });

  test(`${who}：粘贴的名字带着微信的 U+2005，照样写进去`, async (t) => {
    const page = await open(t, mode);
    for (const space of ["\u2005", "\u2004"]) {
      page.focus().type(`占卜师${space}`).leave();
      assert.deepEqual([page.look().name.trim(), page.look().role], ["占卜师", "r006"]);
      page.press("undo");
      assert.equal(page.look().name, "小恶魔");
      page.focus().type(`tom${space}厨师/共情者`).leave();
      assert.equal(page.look().name, `tom${space}厨师/共情者`, "夹在中间的也不动");
      page.press("undo");
    }
  });

  test(`${who}：在弹层里也一样；名字当时就写进去，页面等这一下点按过去再重画，切走窗口时不重画`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    const inSheet = () => page.focus(undefined, undefined, true);

    const away = inSheet().type("x", true);
    const drawn = page.draws();
    away.goAway({ isComposing: true });
    await nextTask();
    assert.deepEqual([page.look(), page.draws(), away.value], [before, drawn, "x"], "框还在用，重画会把它换掉");
    away.comeBack();
    away.type("x", true).leave({ isComposing: true });
    assert.deepEqual([page.look(), away.value], [before, "小恶魔"]);
    await nextTask();
    assert.deepEqual(page.look(), before);

    const count = page.draws();
    inSheet().type("占卜师").leave();
    assert.deepEqual([page.look().name, page.look().records, page.draws()], ["占卜师", 0, count]);
    await nextTask();
    assert.equal(page.draws(), count + 1);
    page.press("undo");
    assert.deepEqual(page.look(), before);

    // 弹层里的按钮不让输入框失去焦点。
    inSheet().type("占卜师");
    page.press("cycle-player-field", { playerId: page.id, field: "condition" });
    assert.deepEqual([page.look().name, page.look().records], ["占卜师", 0]);
  });

  test(`${who}：打着字按返回键去了别的页面，打好的名字写进去，没上屏的拼音不写`, async (t) => {
    const page = await open(t, mode);
    const before = page.look();
    // 还在这一页里（补上或退掉自己的一条历史记录）：接着打。
    const { enterNotesBack, leaveNotesBack } = await page.load("notes/notes-back.js");
    window.history = { state: { notesLevel: 1 }, pushState() {}, replaceState() {}, go() {} };
    enterNotesBack({ goToList() {}, reopen() {} });
    page.focus().type("占卜师");
    assert.equal(page.route.handleNotesPop(), true);
    assert.deepEqual(page.look(), before);
    await nextTask();
    leaveNotesBack();

    page.focus().type("x", true);
    window.location.pathname = "/roles";
    assert.equal(page.route.handleNotesPop(), false);
    assert.deepEqual(page.look(), before);
    page.focus().type("占卜师");
    assert.equal(page.route.handleNotesPop(), false);
    assert.deepEqual([page.look().name, page.look().records], ["占卜师", 0]);
  });

  test(`${who}：没离开输入框就关掉页面，像拼音的和清空了的不存，其余的都存`, async (t) => {
    const page = await open(t, mode);
    for (const [text, isComposing] of [["x", true], ["x", false], ["xiao\u2006e", false], ["小e'mo", false], ["", false]]) {
      page.focus().type(text, isComposing);
      assert.deepEqual(page.reopen(), ["小恶魔", "r021", 2], text);
    }
    await nextTask();
    for (const [text, roleId, records] of [["厨师/共情者", "r021", 2], ["imp", "r021", 2], ["占卜师", "r006", 0]]) {
      page.focus().type(text);
      assert.deepEqual(page.reopen(), [text, roleId, records]);
    }
  });

  test(`${who}：打到一半换了布局，页面自己重画：打好的先存再画，像拼音的和清空了的画回原来的名字`, async (t) => {
    const page = await open(t, mode);
    // 撤销会放下选中的座位：每次都重新选上，说书人才看得到他的名字框。
    const select = () => {
      page.state.notes.ui.selectedPlayerId = page.id;
      page.render();
      assert.equal(page.drawnName(), "小恶魔");
      return page.focus();
    };
    const before = page.look();
    for (const isReported of [true, false]) {
      page.reportRemoval(isReported);
      const redraw = () => {
        const count = page.draws();
        page.resize();
        assert.equal(page.draws(), count + 1, "只画一次");
        const name = page.drawnName();
        document.activeElement = null;
        page.resize();
        assert.ok(name === undefined || name === page.drawnName(), "换过去和换回来都是同一个名字");
        return page.drawnName();
      };
      for (const [text, isComposing] of [["x", true], ["x", false], ["xiao\u2006e", false], ["", false]]) {
        const input = select().type(text, isComposing);
        assert.deepEqual([redraw(), page.look(), input.value], ["小恶魔", before, "小恶魔"], text);
        await nextTask();
      }
      for (const [text, records] of [["占卜师", 0], ["厨师/共情者", 2], ["imp", 2]]) {
        // 窗口这时可能不在前面。
        for (const hasFocus of [true, false]) {
          const input = select();
          document.hasFocus = () => hasFocus;
          input.type(text);
          assert.deepEqual([redraw(), page.look().name, page.look().records], [text, text, records]);
          document.hasFocus = () => true;
          page.press("undo");
          assert.deepEqual(page.look(), before, `${text}，撤销`);
        }
      }
    }
  });

  test(`${who}：空着的座位照旧边打边存；清空过名字、还留着记录的不算空着`, async (t) => {
    const page = await open(t, mode);
    const empty = page.current().players.find((player) => player.seat === 5);
    const input = page.focus({ playerId: empty.id, field: page.field }, "");
    for (const text of ["c", "chu", "厨师"]) {
      input.type(text);
      assert.equal(page.current().players.find((player) => player.id === empty.id)[page.field], text);
    }
    const drawn = page.draws();
    input.leave();
    assert.equal(page.draws(), drawn + 1, "角色的那几栏要画出来");
    const lookEmpty = (seat) => page.current().players.find((player) => player.seat === seat)[page.field];
    // 空座位上没上屏的拼音也和以前一样留着，可以撤销。
    const letters = page.focus({ playerId: page.current().players.find((player) => player.seat === 6).id, field: page.field }, "");
    letters.type("c", true);
    assert.equal(lookEmpty(6), "c");
    page.press("undo");
    assert.deepEqual([lookEmpty(5), lookEmpty(6)], ["厨师", ""]);

    // 写着的不是哪个角色的名字，也不算空着。
    const known = page.focus({ playerId: empty.id, field: page.field }, "厨师");
    known.type("路人").leave();
    page.current().players.find((player) => player.seat === 5).roleInfo = page.notes.createEmptyRoleInfo();
    const stranger = page.focus({ playerId: empty.id, field: page.field }, "路人");
    for (const text of ["c", "chu"]) assert.deepEqual([stranger.type(text), lookEmpty(5)].slice(1), ["路人"], text);
    stranger.type("厨师").leave();
    assert.equal(lookEmpty(5), "厨师");

    page.focus().type("").leave();
    assert.deepEqual([page.look().name, page.look().records], ["", 2]);
    const again = page.focus();
    for (const text of IMP) assert.deepEqual([again.type(text), page.look().records, page.look().role, page.look().name].slice(1), [2, "r021", ""], text);
    again.leave();
    assert.deepEqual([page.look().name, page.look().records, page.look().timeline.length], ["小恶魔", 2, 2]);
  });
}

test("玩家：声明历史里的「纠正角色」也一样，拼音没上屏、切走窗口都不算改", async (t) => {
  for (const isMain of [true, false]) {
    const page = await open(t, "player");
    if (!isMain) page.focus().type("占卜师").leave();
    const claim = () => page.player().claimHistory[0];
    const records = () => page.records(isMain ? page.player() : claim());
    const correct = () => page.focus({ owner: page.id, claimKey: claim().id, claimField: "role" }, claim().role);
    const before = JSON.stringify(page.current());

    const input = correct();
    for (const text of IMP) input.type(text, text !== "小恶魔");
    input.leave();
    correct().type("x", true).leave({ isComposing: true });
    await nextTask();
    const left = correct().type("x", true);
    left.goAway({ isComposing: true });
    left.comeBack();
    await nextTask();
    left.leave();
    assert.equal(JSON.stringify(page.current()), before);

    const free = correct().type("厨师/共情者");
    page.route.saveTypedName("hidden");
    assert.deepEqual([claim().role, records()], ["厨师/共情者", 2]);
    free.type("小恶魔").leave();
    assert.deepEqual([claim().role, records()], ["小恶魔", 2]);

    correct().type("i").type("imp").leave();
    assert.deepEqual([claim().role, records()], ["imp", 2]);
    correct().type("z").type("占卜师").leave();
    assert.deepEqual([claim().role, records()], ["占卜师", 0]);
  }
});

test("玩家：座位上现在没有声明时，纠正以前的一条也是离开时才改", async (t) => {
  const page = await open(t, "player");
  const player = page.player();
  Object.assign(player, { claim: "", roleInfo: page.notes.createEmptyRoleInfo() });
  player.claimHistory[0].withdrawnPhase = { phaseType: "day", phaseNumber: 1 };
  const before = JSON.stringify(page.current());
  const input = page.focus({ owner: page.id, claimKey: player.claimHistory[0].id, claimField: "role" }, "小恶魔");
  for (const text of ["z", "zhan", "占卜师"]) assert.deepEqual([input.type(text), JSON.stringify(page.current())].slice(1), [before], text);
  input.leave();
  assert.deepEqual([page.player().claimHistory[0].role, page.player().claim], ["占卜师", ""]);
});

test("说书人：旅行者换成另一个旅行者，真实阵营变回未知；手选的阵营不跟到新角色", async (t) => {
  const page = await open(t, "storyteller", "法官");
  const alignment = () => [page.player().trueRole, page.player().trueAlignment, page.player().newRoleFirstNight];
  // 打出来的，和从候选列表里选的。
  for (const letters of [["g", "guan'yuan", "官员"], ["官员"]]) {
    page.route.handleNotesFieldChange(page.focus({ playerId: page.id, field: "trueAlignment" }, "evil"), true);
    assert.deepEqual(alignment(), ["法官", "evil", true]);
    const input = page.focus();
    for (const text of letters) input.type(text);
    input.leave();
    assert.deepEqual(alignment(), ["官员", "unknown", true]);
    page.focus().type("法官").leave();
    assert.deepEqual(alignment(), ["法官", "unknown", true]);
  }
});

test("说书人：重打同一个真实身份，自己选的真实阵营留着", async (t) => {
  const page = await open(t, "storyteller");
  page.route.handleNotesFieldChange(page.focus({ playerId: page.id, field: "trueAlignment" }, "good"), true);
  assert.deepEqual([page.player().trueAlignment, page.player().trueAlignmentManual], ["good", true]);
  const input = page.focus();
  for (const text of IMP) input.type(text);
  input.leave();
  assert.deepEqual([page.player().trueAlignment, page.player().trueAlignmentManual], ["good", true]);
});

test("名字定没定下来：窗口没有焦点、输入框也已经不在用，算定下来了；处理过一次的不再处理，再打过字的除外", async (t) => {
  const page = await open(t, "player");
  const { endTyping, holdTyping, retireInput } = await page.load("notes/notes-name-typing.js");
  const target = { value: "x", dataset: {} };
  holdTyping(target, true);
  document.hasFocus = () => false;
  document.activeElement = target;
  assert.equal(endTyping(target, "小恶魔", () => true), "waiting");
  document.activeElement = null;
  assert.equal(endTyping(target, "小恶魔", () => true), "settled");
  assert.equal(endTyping(target, "小恶魔", () => true), "handled", "撤销以后浏览器又报告一次");
  holdTyping(target, true);
  assert.equal(endTyping(target, "小恶魔", () => true), "settled");

  // 说是要移走的输入框，后来又接着打字了（要去的页面还在加载）：照样算数。
  target.value = "占卜师";
  retireInput(target);
  assert.equal(endTyping(target, "小恶魔", () => true), "waiting");
  holdTyping(target, true);
  assert.equal(endTyping(target, "小恶魔", () => true), "settled");
});

test("哪些字母算没上屏的拼音：单个音节、它的开头、两个声母的简拼，用撇号或空格隔开；英文名不算", async (t) => {
  const page = await open(t, "player");
  const { endTyping, holdTyping, noteComposition } = await page.load("notes/notes-name-typing.js");
  const verdict = (text) => {
    const target = { value: text, dataset: {} };
    holdTyping(target, true);
    noteComposition({ type: "compositionupdate", target, data: text });
    return endTyping(target, "小恶魔", () => true);
  };
  for (const text of ["x", "si", "po", "la", "gh", "th", "b", "f", "gz", "xz", "mj", "wd", "que", "yan", "zhuang", "lv", "er", "xiao'e'mo", "xiao e mo", "xiao’e’mo", "xiao\u2006e\u2006mo", "xiao\u2004e",
    "lü xing zhe", "nü wu", "lu\u0308", "lüe", "小e'mo", "小e\u2006mo", "占卜sh"]) {
    assert.equal(verdict(text), "dropped", text);
  }
  for (const text of ["imp", "spy", "monk", "chef", "judge", "X", "占卜师", "小恶魔 ", "X先生", "x先生", "小恶魔imp", "imp spy"]) assert.notEqual(verdict(text), "dropped", text);
});

// ---------------------------------------------------------------------------------------------------
// 玩家对局里，记录跟着角色走（notes-claim-history.js）：自称回到以前说过的角色，那时的记录也回到座位上，推理、回放和公开快照
// 照样读得到。

const at = (phaseType, phaseNumber) => ({ phaseType, phaseNumber });

/** 3 号自称小恶魔，记了两夜，存着的是 data 改过的样子；或者是刚带着角色入座的法官，记了一夜。 */
async function openClaims(t, { seat = "小恶魔", mode = "player", change = () => {} } = {}) {
  const page = await open(t, mode, seat);
  const replay = await page.load("notes/notes-replay.js");
  const chats = await page.load("notes/notes-conversations.js");
  const kit = await page.load("notes/field-kit.js");
  const own = await page.load("notes/notes-player-actions.js");
  const { player } = page;
  change(player(), page.current());
  const content = () => JSON.stringify({ ...page.current(), updatedAt: "" });
  const read = (item) => [item.claim, item.roleInfo?.roleId, ...(item.roleInfo?.records || []).map((row) => (row.phaseType === "day" ? "天" : "夜") + row.phaseNumber)].join(" ");
  const view = (restored) => read(restored.players.find((one) => one.seat === player().seat));
  return {
    ...page, replay, own, content,
    say: (name) => page.focus().type(name).leave(),
    /** 声明历史里第 index 条的按钮；纠正角色是打字。 */
    edit: (index, claimField) => page.press("claim-edit", { owner: page.id, claimKey: player().claimHistory[index].id, claimField }),
    correct: (index, name) => page.focus({ owner: page.id, claimKey: player().claimHistory[index].id, claimField: "role" }, player().claimHistory[index].role).type(name).leave(),
    brief: (text) => kit.applyBrief(page.current(), kit.parseBrief(text, 1, "notes")),
    chat(role) {
      assert.equal(chats.recordConversation(page.current(), page.id, { at: at("night", 2), role }), "");
      page.notes.saveNotesState();
    },
    tell(night, value, key = "seat") {
      assert.ok(own.updatePlayerDraftRoleInfo(page.id, "target", 0, key, value, at("night", night)));
      own.persistPlayerDraft(page.id);
    },
    go(phaseType, phaseNumber) {
      replay.advance(page.current(), at(phaseType, phaseNumber), null);
      page.notes.saveNotesState();
    },
    /** 那个阶段推理和回放读到的自称、角色和记录，两边要一样。 */
    seen(phaseType, phaseNumber) {
      const options = { at: at(phaseType, phaseNumber), roles };
      const [input, shown] = [replay.buildDeductionInput(page.current(), options), replay.restorePhase(page.current(), options)].map(view);
      assert.equal(input, shown);
      return input;
    },
    shared: () => replay.publicPhase(page.current(), roles),
    sharedSeat: () => view(replay.publicPhase(page.current(), roles)),
    /** 每条声明收着什么。 */
    stored: () => player().claimHistory.map((claim) => (claim.roleInfo ? read({ claim: claim.role, roleInfo: claim.roleInfo }) : claim.role)),
    /** 换成重新打开的那一局。 */
    load(game = page.current()) {
      page.notes.flushNotesState();
      const opened = page.notes.normalizeGame(copy(game), 0);
      Object.assign(page.state.notes, { games: [opened], activeGameId: opened.id });
      page.render();
    },
  };
}

test("玩家：自称离开一个角色再回来，不管怎么离开、怎么回来，那时的记录都在，推理和回放读得到；撤销退得回去", async (t) => {
  for (const seat of ["小恶魔", "法官"]) {
    const page = await openClaims(t, { seat });
    const before = page.look();
    assert.deepEqual([before.records, before.deduction, before.replay], [page.nights, [seat, page.nights], [seat, page.nights]], "刚带着角色入座的旅行者，推理也读得到");
    const again = () => page.say(seat);
    const ways = {
      清空再填回: [() => page.say(""), again],
      换走再换回: [() => page.say("占卜师"), again],
      "清空，换走再换回": [() => page.say(""), () => page.say("占卜师"), again],
      "写成还不是哪个角色的名字，再填回": [() => page.say("不说"), again],
      "按「撤回」，再填回": [() => page.edit(0, "withdraw"), again],
      "清空再填回，对前一条「设为主要」": [() => page.say(""), again, () => page.edit(0, "primary")],
      "速记里又说一遍": [() => page.brief(`${page.player().seat}跳${seat}`)],
      "清空以后，私聊里又说一遍": [() => page.say(""), () => page.chat(seat)],
      "纠正成还不是哪个角色的名字，换走再换回": [() => page.correct(0, "不说"), () => page.say("占卜师"), again],
      "纠正成还不是哪个角色的名字，清空再填回": [() => page.say("占卜师"), again, () => page.correct(0, "厨师"), () => page.correct(2, "不说"), () => page.say(""), again],
    };
    for (const [way, steps] of Object.entries(ways)) {
      const states = [];
      for (const step of steps) {
        states.push(page.content());
        step();
      }
      // 私聊不改时间线，这一夜的那一条等下次改这个座位才回来。
      const timeline = way.includes("私聊") ? page.timeline() : before.timeline;
      assert.deepEqual(page.look(), { ...before, timeline }, `${seat}，${way}`);
      assert.equal(new Set(page.player().roleInfo.records.map(({ phaseNumber }) => phaseNumber)).size, page.nights, "一夜一条");
      assert.ok(page.player().claimHistory.every((claim) => !claim.roleInfo), `${way}：一份记录只在一个地方`);
      const { roleInfo } = page.player();
      page.load();
      assert.deepEqual([page.look(), page.player().roleInfo], [{ ...before, timeline }, roleInfo], `${way}，重新打开`);
      page.load(JSON.parse(states[0]));
    }
    // 一步一步撤销。
    const states = [];
    for (const step of [() => page.say("占卜师"), again, () => page.say(""), again, () => page.edit(0, "withdraw")]) {
      states.push(page.content());
      step();
    }
    while (states.length) {
      page.press("undo");
      assert.equal(page.content(), states.pop());
    }
    assert.deepEqual(page.look(), before);
  }
});

test("玩家：换成别的角色记了一条再清空，两个角色的记录都在，各归各的", async (t) => {
  const page = await openClaims(t);
  page.say("占卜师");
  page.tell(2, "7", "seat1");
  assert.deepEqual([page.seen("night", 2), page.stored()], ["占卜师 r006 夜2", ["小恶魔 r021 夜1 夜2", "占卜师"]]);
  page.say("");
  assert.deepEqual([page.seen("night", 2), page.stored(), page.look().records, page.timeline().length], ["小恶魔 r021 夜1 夜2", ["小恶魔", "占卜师 r006 夜2"], 2, 2]);
  page.say("占卜师");
  assert.deepEqual([page.seen("night", 2), page.stored()], ["占卜师 r006 夜2", ["小恶魔 r021 夜1 夜2", "占卜师", "占卜师"]]);
  assert.deepEqual(page.player().roleInfo.records[0].targetEntries, [{ seat1: "7" }]);
  page.say("小恶魔");
  assert.equal(page.seen("night", 2), "小恶魔 r021 夜1 夜2");
  // 清空以后，私聊里说是别的角色：原来的也收着。
  page.say("");
  page.chat("厨师");
  assert.equal(page.seen("night", 2), "厨师 ");
  page.say("小恶魔");
  assert.equal(page.seen("night", 2), "小恶魔 r021 夜1 夜2");
});

test("玩家：回放以前的阶段，那时说的是谁就只看谁的记录，回来几次、又走了都一样", async (t) => {
  // 声明历史出现以前的记录，没有写是哪一条声明的。
  for (const isOld of [false, true]) {
    const change = (player) => { if (isOld) player.roleInfo.records.forEach((row) => { delete row.claimId; }); };
    const page = await openClaims(t, { change });
    page.go("day", 2);
    page.say("占卜师");
    page.tell(2, "7", "seat1");
    page.go("night", 3);
    page.say("小恶魔");
    page.tell(3, "1");
    const phases = () => [["night", 2], ["day", 2], ["night", 3], ["day", 3]].map((one) => page.seen(...one));
    page.go("day", 3);
    const back = ["小恶魔 r021 夜1 夜2", "占卜师 r006 夜2", "小恶魔 r021 夜1 夜2 夜3"];
    assert.deepEqual(phases(), [...back, back[2]]);
    page.say("占卜师");
    assert.deepEqual(phases(), [...back, back[1]], "记录收在后一条小恶魔的声明里，前一条的时候也读得到");
    page.load();
    assert.deepEqual(phases(), [...back, back[1]]);
    page.say("");
    assert.deepEqual(phases(), [...back, back[2]], "回到前面没有撤回的那一条");
    for (const index of [0, 1, 2]) page.edit(index, "withdraw");
    assert.deepEqual([phases(), page.records()], [[...back, " "], 0]);

    // 中间说过的角色什么都没记，也不能把小恶魔的算成他的。
    const other = await openClaims(t, { change });
    other.go("day", 2);
    other.say("占卜师");
    other.go("night", 3);
    other.say("小恶魔");
    assert.deepEqual([other.seen("day", 2), other.seen("night", 3)], ["占卜师 ", "小恶魔 r021 夜1 夜2"]);
  }
});

test("玩家：公开快照里只有自己公开过的记录，也不带出没公开的那条声明", async (t) => {
  const page = await openClaims(t);
  page.edit(0, "publish");
  Object.assign(page.player().roleInfo.records[0], { visibility: "public", publishedPhase: at("night", 2) });
  const before = page.shared().players;
  assert.equal(page.sharedSeat(), "小恶魔 r021 夜1");
  // 后来私下又说了一遍，第二夜的记在私人的那一条下面。
  page.say("占卜师");
  page.say("小恶魔");
  page.player().roleInfo.records[1].claimId = page.player().claimHistory[2].id;
  assert.equal(page.seen("night", 2), "小恶魔 r021 夜1 夜2");
  assert.deepEqual(page.shared().players, before);
  // 那一条也公开过：公开的声明还是前一条，读的人认得出来，也看不到后一条的编号。
  Object.assign(page.player().roleInfo.records[1], { visibility: "public", publishedPhase: at("night", 2) });
  assert.equal(page.sharedSeat(), "小恶魔 r021 夜1 夜2");
  const [first, , last] = page.player().claimHistory;
  assert.ok(!JSON.stringify(page.shared()).includes(last.id));
  assert.deepEqual(page.shared().players[2].roleInfo.records.map(({ claimId }) => claimId), [first.id, first.id]);
  // 公开的那条撤回了：私下说的还是他，公开的什么都没有。
  page.edit(0, "withdraw");
  assert.deepEqual([page.seen("night", 2), page.sharedSeat()], ["小恶魔 r021 夜1 夜2", " "]);
});

test("玩家：旧版本清空再填回留下的对局，打开就读得到，不写任何东西", async (t) => {
  const page = await openClaims(t, { change: ({ claimHistory }) => {
    claimHistory.push({ ...claimHistory[0], id: "claim-again" });
    claimHistory[0].withdrawnPhase = at("night", 2);
  } });
  page.load();
  const before = page.content();
  assert.ok(page.player().roleInfo.records.every(({ claimId }) => claimId && claimId !== "claim-again"), "写着的是前一条声明的编号");
  assert.equal(page.seen("night", 2), "小恶魔 r021 夜1 夜2");
  page.shared();
  page.render();
  assert.equal(page.content(), before);
});

test("玩家：旧版本换走再换回，座位上是空的，记录留在前一条声明里：再改一次自称就拿回来，后来记的也不丢", async (t) => {
  const page = await openClaims(t, { change: (player, game) => {
    const [first] = player.claimHistory;
    first.roleInfo = player.roleInfo;
    player.claimHistory.push({ ...first, id: "claim-other", role: "占卜师", roleInfo: { version: 3, roleId: "r006", records: [] } }, { ...first, id: "claim-back", roleInfo: undefined });
    player.roleInfo = { version: 3, roleId: "r021", records: [] };
    game.phaseNumber = 3;
  } });
  page.load();
  const start = page.content();
  const targets = () => page.player().roleInfo.records.map(({ targetEntries: [{ seat }] }) => seat);
  page.edit(0, "publish");
  assert.deepEqual([targets(), page.stored()], [[], ["小恶魔 r021 夜1 夜2", "占卜师 r006", "小恶魔"]], "没有改自称，记录不动");
  page.edit(0, "primary");
  assert.deepEqual([targets(), page.stored()], [["5", "6"], ["占卜师 r006", "小恶魔", "小恶魔"]]);
  page.load(JSON.parse(start));
  page.say("占卜师");
  page.say("小恶魔");
  assert.deepEqual(targets(), ["5", "6"]);

  // 第一夜只留下一条空的，不算记过。
  page.load(JSON.parse(start));
  page.player().roleInfo.records.push({ ...at("night", 1), targetEntries: [{ seat: "" }], resultEntries: [] });
  page.tell(2, "7");
  page.tell(3, "8");
  const told = page.content();
  page.say("占卜师");
  assert.deepEqual(page.stored().filter((claim) => claim.includes("夜")), ["小恶魔 r021 夜1 夜2", "小恶魔 r021 夜1 夜2 夜3"], "两份都留着");
  page.say("小恶魔");
  assert.deepEqual([targets(), page.seen("night", 3)], [["5", "7", "8"], "小恶魔 r021 夜1 夜2 夜3"], "两份都有的那一夜，以后来的为准");
  page.load(JSON.parse(told));
  page.edit(0, "primary");
  assert.deepEqual(targets(), ["5", "7", "8"]);

  // 三条都撤回了，座位上还留着后来记的：回放看的是座位上的，不是前一条收着的。
  page.load(JSON.parse(start));
  page.tell(3, "8");
  page.edit(0, "withdraw");
  page.edit(1, "withdraw");
  page.go("day", 3);
  page.say("");
  assert.deepEqual([page.player().claim, page.seen("night", 3)], ["", "小恶魔 r021 夜3"]);

  // 回到的就是前一条声明（换走、记一条再清空）：它自己收着的那一份也不能盖掉。
  page.load(JSON.parse(start));
  page.player().claimHistory.length = 1;
  page.tell(3, "8");
  page.say("占卜师");
  assert.deepEqual(page.stored(), ["小恶魔 r021 夜1 夜2 夜3", "占卜师"]);
});

test("玩家：资料里已经没有那个编号了，或者记录还是 v3 以前的格式，离开再回来也都在", async (t) => {
  const v2 = { version: 2, roleId: "r021", targetEntries: [{}, { seat: "6" }], resultEntries: [] };
  for (const [change, nights] of [[(player) => { player.roleInfo.roleId = "r9999"; }, "夜1 夜2"], [(player) => { player.roleInfo = copy(v2); }, "夜3"]]) {
    const page = await openClaims(t, { change: (player, game) => { game.phaseNumber = 3; change(player); } });
    const start = page.content();
    for (const [leave, isHeld] of [["", true], ["占卜师"], ["撤回"]]) {
      page.load(JSON.parse(start));
      if (leave === "撤回") page.edit(0, "withdraw");
      else page.say(leave);
      assert.equal(page.player().roleInfo.roleId === "r021", Boolean(isHeld), "清空的时候留在座位上，按现在的编号");
      page.say("小恶魔");
      assert.equal(page.seen("night", 3), `小恶魔 r021 ${nights}`, leave);
    }
    // 收在声明里的那一份也认不出编号、是旧格式。
    page.load(JSON.parse(start));
    page.say("占卜师");
    const [first] = page.player().claimHistory;
    first.roleInfo = JSON.parse(start).players[2].roleInfo;
    page.say("共情者");
    assert.equal(page.records(), 0, "别的角色拿不到");
    page.edit(0, "primary");
    assert.equal(page.seen("night", 3), `小恶魔 r021 ${nights}`);
  }

  // 旧格式没写是哪一夜，和后来的合不到一起：各留各的。
  const page = await openClaims(t);
  page.player().claimHistory.unshift({ ...page.player().claimHistory[0], id: "claim-old", roleInfo: copy(v2) });
  page.edit(0, "primary");
  assert.deepEqual([page.look().records, page.player().claimHistory.map((claim) => claim.roleInfo)], [2, [undefined, v2]]);
});

test("玩家：纠正声明里的角色，收着的记录留给另一条说过那个角色的声明；没有别的就和原来一样清掉", async (t) => {
  const page = await openClaims(t);
  page.say("占卜师");
  page.say("小恶魔");
  page.say("占卜师");
  assert.deepEqual(page.stored(), ["小恶魔", "占卜师", "小恶魔 r021 夜1 夜2", "占卜师"]);
  page.correct(2, "共情者");
  assert.deepEqual(page.stored(), ["小恶魔 r021 夜1 夜2", "占卜师", "共情者 r005", "占卜师"]);
  page.correct(0, "厨师");
  assert.deepEqual(page.stored(), ["厨师 r004", "占卜师", "共情者 r005", "占卜师"]);
  page.say("小恶魔");
  assert.deepEqual([page.seen("night", 2), page.look().records], ["小恶魔 ", 0]);

  // 两条都说过他，后一条撤回了：收在正要离开的那一条里，旧页面也从那里读。
  const twice = await openClaims(t);
  twice.say("");
  twice.say("小恶魔");
  twice.edit(0, "primary");
  twice.edit(1, "withdraw");
  twice.say("占卜师");
  assert.deepEqual(twice.stored(), ["小恶魔 r021 夜1 夜2", "小恶魔", "占卜师"]);

  // 纠正的是现在这一条。
  const main = await openClaims(t);
  main.say("");
  main.say("小恶魔");
  main.correct(1, "占卜师");
  assert.deepEqual([main.seen("night", 2), main.stored()], ["占卜师 ", ["小恶魔 r021 夜1 夜2", "占卜师"]]);
  main.press("undo");
  main.correct(0, "占卜师");
  main.correct(1, "共情者");
  assert.deepEqual([main.seen("night", 2), main.stored()], ["共情者 ", ["占卜师", "共情者"]]);
});

test("玩家：改自称以前留下的草稿，不会把跟着自称走的记录盖掉", async (t) => {
  const page = await openClaims(t);
  const leaveDraft = () => assert.ok(page.own.ensurePlayerDraftForId(page.id));
  const before = page.look();
  for (const back of [() => page.say("小恶魔"), () => page.edit(0, "primary"), () => page.brief("3跳小恶魔")]) {
    page.say("占卜师");
    leaveDraft();
    back();
    assert.deepEqual(page.look(), before);
  }
  // 私聊里说回来，草稿等到关掉弹层才写。
  const other = await openClaims(t);
  other.say("");
  other.say("占卜师");
  assert.ok(other.own.ensurePlayerDraftForId(other.id));
  other.chat("小恶魔");
  other.own.persistPlayerDraft(other.id);
  assert.deepEqual([other.look().name, other.look().records], ["小恶魔", 2]);
});

test("说书人：记录只跟着真实身份，自称换来换去都不动；真实身份换走再换回，和原来一样从空的开始", async (t) => {
  const page = await openClaims(t, { mode: "storyteller" });
  const { roleInfo } = page.player();
  const speak = (name) => page.focus({ playerId: page.id, field: "claim" }, page.player().claim).type(name).leave();
  const steps = [
    ...["小恶魔", "占卜师", "小恶魔", "", "厨师"].map((name) => () => speak(name)),
    () => page.brief("3跳占卜师"), () => page.chat("共情者"),
    () => page.edit(0, "primary"), () => page.edit(0, "primary"), () => page.edit(5, "withdraw"),
  ];
  const claims = steps.map((step) => {
    step();
    assert.deepEqual(page.player().roleInfo, roleInfo);
    return page.player().claim;
  });
  assert.deepEqual(claims, ["小恶魔", "占卜师", "小恶魔", "占卜师", "厨师", "占卜师", "共情者", "小恶魔", "占卜师", "小恶魔"]);
  const isStored = () => page.player().claimHistory.some((claim) => claim.roleInfo);
  assert.ok(!isStored());

  // 没写真实身份的座位，记录是自称的那个角色的：换了自称，和原来一样清空，不收。
  const { trueRole } = page.player();
  page.player().trueRole = "";
  speak("占卜师");
  assert.deepEqual([page.records(), isStored()], [0, false]);
  Object.assign(page.player(), { trueRole, roleInfo });
  page.focus().type("占卜师").leave();
  page.focus().type("小恶魔").leave();
  assert.deepEqual([page.look().name, page.look().records], ["小恶魔", 0]);
});
