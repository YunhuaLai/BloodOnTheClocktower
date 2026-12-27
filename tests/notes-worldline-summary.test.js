// Rendering of the world-line analysis summary on the 推理 tab: seat shares, hypotheses,
// succession, the current-state notice and the "every world conflicts" notice.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const observation = (id, label, extra = {}) => ({ id, label, ...extra });

function world(demonSeat, minionSeats, extra = {}) {
  return { demonSeat, minionSeats, evilSeats: [demonSeat, ...minionSeats], ...extra };
}

function result(overrides = {}) {
  return {
    world: world(4, [6]),
    cost: 8,
    feasible: true,
    violations: [],
    matchScore: 96,
    classification: "stable",
    classificationLabel: "稳局势",
    evilText: "4号、6号",
    minionText: "6号",
    baseline: [],
    trueObservations: [],
    falseObservations: [],
    hypotheses: [],
    unexplainedCount: 0,
    ...overrides,
  };
}

function analysis(overrides = {}) {
  return {
    setup: { minion: 1, demon: 1 },
    players: [
      { seat: 1, claim: "洗衣妇" },
      { seat: 2, claim: "厨师" },
      { seat: 3, claim: "共情者" },
    ],
    observations: [observation("o1", "1号洗衣妇报3号、5号里有共情者")],
    unsupported: [],
    worldsChecked: 42,
    feasibleCount: 40,
    infeasibleCount: 2,
    results: [result()],
    signals: [
      { observation: observation("o1", "1号洗衣妇报3号、5号里有共情者"), trueShare: 0.48, trueCount: 20, falseCount: 20, swing: 0.02 },
    ],
    seatSummary: {
      1: { evilShare: 0.004, demonShare: 0 },
      2: { evilShare: 0.5, demonShare: 0.25 },
      3: { evilShare: 0.995, demonShare: 0.7 },
    },
    ...overrides,
  };
}

async function loadModules(t, response) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-worldline-summary-"));
  const previous = { document: global.document, window: global.window, fetch: global.fetch };
  const storage = new Map();
  global.window = {
    clearTimeout,
    setTimeout,
    confirm: () => true,
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  const app = { innerHTML: "" };
  const panels = new Map();
  global.document = {
    title: "",
    querySelector: (selector) => (selector === "#app" ? app : null),
    getElementById: (id) => {
      if (!panels.has(id)) panels.set(id, { id, outerHTML: "" });
      return panels.get(id);
    },
  };
  global.fetch = async () => ({ ok: true, json: async () => response });
  fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
  const modules = {
    load,
    app,
    panels,
    render: await load("notes/notes-worldline-summary-render.js"),
    state: (await load("state.js")).state,
    notes: await load("notes-state.js"),
    shell: await load("notes/notes-shell.js"),
  };
  t.after(async () => {
    modules.notes.flushNotesState();
    global.document = previous.document;
    global.window = previous.window;
    global.fetch = previous.fetch;
    const resolved = path.resolve(directory);
    assert.ok(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep));
    await removeTempDirectory(resolved);
  });
  modules.state.roles = [];
  modules.notes.ensureNotesState();
  return modules;
}

async function settle() {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function renderPanel(t, response) {
  const modules = await loadModules(t, response);
  const game = modules.notes.createGameFromSetup({ scriptMode: "free", playerCount: 7 });
  modules.state.notes.games = [game];
  modules.state.notes.activeGameId = game.id;
  modules.state.notes.ui.screen = "game";
  modules.state.notes.ui.activeTab = "deduction";
  modules.shell.renderNotesPage();
  await settle();
  const [panel] = [...modules.panels.values()];
  return { modules, html: panel.outerHTML };
}

test("shares are shown as percentages, with tiny and near-certain values marked", async (t) => {
  const { render } = await loadModules(t, analysis());
  assert.equal(render.formatShare(0), "0%");
  assert.equal(render.formatShare(0.004), "<1%");
  assert.equal(render.formatShare(0.5), "50%");
  assert.equal(render.formatShare(0.995), ">99%");
  assert.equal(render.formatShare(1), "100%");
  assert.equal(render.formatShare(undefined), "—");
});

test("the seat summary lists every seat with its claim, evil and demon shares, and says it is not a probability", async (t) => {
  const { render } = await loadModules(t, analysis());
  const html = render.renderSeatSummary(analysis());
  assert.match(html, /座位占比/);
  assert.match(html, /在 40 个可行局势中的占比/);
  assert.match(html, /不是概率/);
  assert.doesNotMatch(html, /概率为|可能性为/);
  assert.equal((html.match(/notes-seat-share-item/g) || []).length, 3);
  assert.match(html, /<strong>2号<\/strong>\s*<span>厨师<\/span>/);
  assert.match(html, /<meter class="notes-seat-share-meter notes-seat-share-meter--evil" min="0" max="1" value="0.5"><\/meter>/);
  assert.match(html, /<em>&gt;99%<\/em>/);
  assert.doesNotMatch(html, /style=/, "CSP: no inline styles");
  assert.equal(render.renderSeatSummary(analysis({ seatSummary: {} })), "");
  assert.equal(render.renderSeatSummary({ ...analysis(), seatSummary: undefined }), "");
});

test("hypotheses and violations are listed on the world card", async (t) => {
  const { render } = await loadModules(t, analysis());
  const html = render.renderHypotheses(
    result({
      feasible: false,
      violations: [{ type: "duplicate_claim", text: "3号、6号都报占卜师且都为好人，无法用酒鬼解释重复声明" }],
      hypotheses: [
        { type: "poisoned", cost: 14, text: "假设4号在第1夜、第2夜被投毒者下毒", covers: ["o1"] },
        { type: "setup_modifier", cost: 0, text: "假设有男爵：外来者+2", covers: [] },
      ],
    }),
  );
  assert.match(html, /冲突：3号、6号都报占卜师/);
  assert.match(html, /假设4号在第1夜、第2夜被投毒者下毒<small>成本 14<\/small>/);
  assert.match(html, /假设有男爵：外来者\+2/);
  assert.equal(render.renderHypotheses(result()), "");
});

test("a succession is spelled out instead of listing the dead demon as a minion", async (t) => {
  const { render } = await loadModules(t, analysis());
  const html = render.renderWorldTeam(
    result({
      world: world(6, [3], { initialDemonSeat: 3, succession: { fromSeat: 3, toSeat: 6, phase: { type: "night", number: 2 } } }),
      evilText: "3号、6号",
    }),
  );
  assert.match(html, /恶魔 6号；爪牙 无；邪恶方 3号、6号/);
  assert.match(html, /3号原为恶魔，第2夜由6号继任/);
  const unknown = render.renderWorldTeam(
    result({ world: world(6, [3], { succession: { fromSeat: 3, toSeat: 6, phase: null, usesCurrentState: true } }) }),
  );
  assert.match(unknown, /死亡阶段未记录，按当前状态/);
  // The former demon's status is 「?」: not judged by the current state, but by both sides of the succession.
  const anyTime = render.renderWorldTeam(
    result({ world: world(6, [3], { succession: { fromSeat: 3, toSeat: 6, phase: null, usesCurrentState: true, anyTime: true } }) }),
  );
  assert.match(anyTime, /3号原为恶魔，后由6号继任（3号死活不明，传位前后都算）/);
  assert.doesNotMatch(anyTime, /按当前状态/);
});

test("a base world and its succession variant with the same seats are told apart", async (t) => {
  const base = result({ world: world(3, [6]), evilText: "3号、6号" });
  const variant = result({
    world: world(6, [3], { initialDemonSeat: 3, succession: { fromSeat: 3, toSeat: 6, phase: { type: "night", number: 2 } } }),
    evilText: "3号、6号",
  });
  const other = result({ world: world(4, [5]), evilText: "4号、5号" });
  const { modules, html } = await renderPanel(t, analysis({ results: [base, variant, other] }));
  const { render } = modules;
  assert.deepEqual(render.findSeatTwins([base, variant, other]), [true, false, false]);
  // Same evil seats, demon and minion swapped, no succession shown: not a twin.
  const swapped = result({ world: world(6, [3]), evilText: "3号、6号" });
  assert.deepEqual(render.findSeatTwins([base, swapped, other]), [false, false, false]);
  // The variant's former demon must be this world's demon.
  assert.deepEqual(render.findSeatTwins([swapped, variant]), [false, false]);
  assert.match(render.renderWorldTeam(base, { twin: true }), /恶魔全程是3号，没有传位/);
  assert.doesNotMatch(render.renderWorldTeam(base), /没有传位/);
  assert.doesNotMatch(render.renderWorldTeam(variant, { twin: true }), /没有传位/);

  const cards = html.split("notes-world-card notes-world-card--").slice(1);
  assert.equal(cards.length, 3);
  assert.match(cards[0], /恶魔全程是3号，没有传位/);
  assert.match(cards[1], /3号原为恶魔，第2夜由6号继任/);
  assert.doesNotMatch(cards[2], /没有传位|继任/);
});

test("the notices: every world conflicting, and information judged on the current state", async (t) => {
  const { render } = await loadModules(t, analysis());
  const conflicted = analysis({
    feasibleCount: 0,
    infeasibleCount: 42,
    seatSummary: {},
    results: [
      result({ feasible: false, violations: [{ type: "outsider_count", text: "好人中有3人报外来者" }] }),
      result({ feasible: false, violations: [{ type: "outsider_count", text: "好人中有3人报外来者" }] }),
    ],
  });
  const notice = render.renderConflictNotice(conflicted);
  assert.match(notice, /所有局势都有冲突/);
  assert.equal((notice.match(/好人中有3人报外来者/g) || []).length, 1, "the same conflict is listed once");
  assert.equal(render.renderConflictNotice(analysis()), "");
  assert.equal(render.renderConflictNotice(analysis({ results: [], feasibleCount: 0 })), "");

  const current = render.renderCurrentStateNotice(
    analysis({ observations: [observation("o1", "3号共情者报2号、4号中有1红", { usesCurrentState: true }), observation("o2", "其他")] }),
  );
  assert.match(current, /按当前状态判定/);
  assert.match(current, /3号共情者报2号、4号中有1红/);
  assert.doesNotMatch(current, /其他/);
  assert.equal(render.renderCurrentStateNotice(analysis()), "");
});

test("the marks used say that they count for the whole game", async (t) => {
  const marked = analysis({ players: [{ seat: 1, condition: "sober" }, { seat: 2, condition: "poisoned" }, { seat: 3, condition: "drunk" }, { seat: 4, condition: "unknown" }] });
  const { modules, html } = await renderPanel(t, marked);
  const { renderMarkNotice } = modules.render;
  assert.match(html, /已标记2号、3号「醉\/毒」，1号「清」：对该玩家整局的信息都生效，不只是当前阶段；标「清」仍可能醉\/毒/);
  assert.doesNotMatch(renderMarkNotice(analysis({ players: [{ seat: 2, condition: "poisoned" }] })), /「清」/);
  assert.equal(renderMarkNotice(analysis()), "");
  assert.equal(renderMarkNotice({}), "");
});

test("a recorded summary tells an engine that reads more from records that changed", async (t) => {
  const { load } = await loadModules(t, analysis());
  const { digest, inputChange } = await load("notes/notes-phase-summary.js");
  const input = { playerCount: 2, players: [{ seat: 1, status: "alive", condition: "sober" }, { seat: 2, isTraveller: true, joinedPhase: { phaseType: "day", phaseNumber: 1 } }] };
  const before = { playerCount: 2, players: [{ seat: 1, status: "alive" }, { seat: 2, isTraveller: true }] };
  assert.equal(inputChange({ engine: "3.8", input: digest(input) }, input), "");
  assert.equal(inputChange({ engine: "3.6", input: digest(before) }, input), "engine");
  assert.equal(inputChange({ engine: "3.8", input: digest(before) }, input), "records");
  assert.equal(inputChange({ engine: "3.6", input: digest({ ...before, playerCount: 3 }) }, input), "records");
  // Nothing of the new fields in the game: the digest never changed.
  assert.equal(inputChange({ engine: "3.6", input: digest(before) }, before), "");
});

test("the 推理 panel shows the seats above the world list and the signals under it, and older responses still render", async (t) => {
  const { html } = await renderPanel(t, analysis());
  assert.match(html, /完整参与/);
  const conflict = html.indexOf("所有局势都有冲突");
  const seats = html.indexOf("座位占比");
  const signals = html.indexOf("争议信息");
  const list = html.indexOf("notes-world-list");
  assert.equal(conflict, -1);
  assert.ok(seats > 0 && seats < list && list < signals);
  assert.match(html, /枚举 42 个局势，其中 40 个可行/);
  assert.match(html, /加权 48% 成立/);
  assert.match(html, /按解释成本加权）最接近一半/);

  // A response from before the summary (no seatSummary, counts-based signals) renders as before.
  const legacy = analysis({ seatSummary: undefined, feasibleCount: undefined, signals: [{ observation: observation("o1", "x"), trueCount: 3, falseCount: 2, swing: 1 }] });
  const { html: legacyHtml } = await renderPanel(t, legacy);
  assert.doesNotMatch(legacyHtml, /座位占比/);
  assert.match(legacyHtml, /3真 \/ 2假/);
  assert.doesNotMatch(legacyHtml, /最接近一半/, "the weighted wording is only for weighted signals");
  assert.doesNotMatch(legacyHtml, /其中 .* 个可行/);
});

test("a card says how many other worlds share its cost", async (t) => {
  const { html } = await renderPanel(t, analysis({ results: [result({ tiedCount: 62 }), result({ tiedCount: 0 })] }));
  assert.equal(html.match(/匹配 96\/100/g).length, 2);
  assert.equal(html.match(/与另外 62 个局势并列/g).length, 1);
  assert.equal(html.match(/个局势并列/g).length, 1, "a unique cost needs no note");
});

test("when every world conflicts the panel says so before the list", async (t) => {
  const response = analysis({
    feasibleCount: 0,
    infeasibleCount: 42,
    seatSummary: {},
    signals: [],
    results: [
      result({
        feasible: false,
        classification: "infeasible",
        classificationLabel: "有冲突的局势",
        violations: [{ type: "dead_demon", text: "4号已死亡，此局势中没有可用的恶魔继任者" }],
      }),
    ],
  });
  const { html } = await renderPanel(t, response);
  const notice = html.indexOf("所有局势都有冲突");
  assert.ok(notice > 0 && notice < html.indexOf("notes-world-list"));
  assert.match(html, /notes-world-card--infeasible/);
  assert.match(html, /冲突：4号已死亡/);
});

test("every interpolated text is escaped", async (t) => {
  const { render } = await loadModules(t, analysis());
  const attack = '<img src=x onerror="alert(1)">';
  const seats = render.renderSeatSummary(
    analysis({ players: [{ seat: 1, claim: attack }], seatSummary: { 1: { evilShare: 0.5, demonShare: 0.1 } } }),
  );
  const hypotheses = render.renderHypotheses(
    result({ feasible: false, violations: [{ text: attack }], hypotheses: [{ type: "drunk", cost: 8, text: attack }] }),
  );
  const notices =
    render.renderConflictNotice(analysis({ feasibleCount: 0, results: [result({ feasible: false, violations: [{ text: attack }] })] })) +
    render.renderCurrentStateNotice(analysis({ observations: [observation("o", attack, { usesCurrentState: true })] }));
  for (const html of [seats, hypotheses, notices]) {
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /&lt;img/);
  }
});
