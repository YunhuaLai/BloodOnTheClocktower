// 「我的」（/profile）和它下面的几屏：每个井号地址打开哪一屏、怎么返回、登录后回到哪里，以前这一页上有的功能都还在。
// 页面画在假 DOM 上（fixtures/mini-dom.mjs），云端是下面 answers 里的假回答。
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createPage } from "./fixtures/mini-dom.mjs";

const ORIGIN = "https://site.example";
const SESSION = {
  access_token: "access", refresh_token: "refresh", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: "00000000-0000-4000-8000-000000000001", email: "player@example.com" },
};
const storage = new Map();
const steps = []; // 页面对历史记录做了什么
const windowListeners = {};
const answers = {
  "/auth/v1/settings": () => ({ external: { google: true } }),
  "/auth/v1/otp": () => ({}),
  "/auth/v1/verify": () => SESSION,
  "/rest/v1/rpc/player_social": () => ({ profile: { name: "南风", bio: "说书人都是骗子", code: "A3F90C7E52B1" }, links: [] }),
  "/rest/v1/rpc/player_room_social": () => ({ friends: [], invites: [] }),
};
const asked = [];

globalThis.crypto ??= webcrypto; // Node 18 没有全局的 crypto，没有它就不显示 Google 登录
globalThis.window = {
  location: { origin: ORIGIN, pathname: "/profile", search: "", hash: "" },
  navigator: { onLine: true, userAgent: "Mozilla/5.0" },
  history: {
    state: null,
    back: () => steps.push("back"),
    pushState: () => assert.fail("分屏是普通的站内链接，不自己加历史记录"),
    replaceState(state, _title, url) {
      assert.deepEqual(state, window.history.state, "不往历史记录里放东西");
      steps.push(`replace ${url}`);
      const { pathname, search, hash } = new URL(url, ORIGIN);
      Object.assign(window.location, { pathname, search, hash });
    },
  },
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    get length() { return storage.size; },
    key: (index) => [...storage.keys()][index] ?? null,
  },
  scrollY: 0,
  scrollTo: ({ top }) => { window.scrollY = top; },
  setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
  confirm: () => true, alert: () => {}, matchMedia: () => ({ matches: false }),
  addEventListener: (type, listener) => { (windowListeners[type] ||= []).push(listener); },
  removeEventListener: (type, listener) => { windowListeners[type] = (windowListeners[type] || []).filter((each) => each !== listener); },
  dispatchEvent: ({ type }) => { steps.push(type); (windowListeners[type] || []).forEach((listener) => listener({ type })); },
};
globalThis.fetch = async (url, { body } = {}) => {
  const { pathname } = new URL(url);
  asked.push([pathname, body && JSON.parse(body)]);
  const answer = (await answers[pathname]?.(body && JSON.parse(body))) ?? [];
  return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
};
globalThis.document = createPage().document;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: window.navigator });

const { mountProfile } = await import("../frontend/scripts/routes/profile.js");
const { PROFILE_SCREENS, getProfileScreen } = await import("../frontend/scripts/profile/screens.js");
const cloud = await import("../frontend/scripts/notes/notes-cloud.js");
const notes = await import("../frontend/scripts/notes-state.js");
const { refreshFriends } = await import("../frontend/scripts/rooms/friends.js");
const { onSocialChange } = await import("../frontend/scripts/profile/social.js");
const { state } = await import("../frontend/scripts/state.js");
state.roles = [
  { id: "r001", name: "占卜师", type: "townsfolk", ability: "每晚选两名玩家。" },
  { id: "r021", name: "小恶魔", type: "demon", ability: "每晚杀一个人。" },
];

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** 打开一个地址。inside：是从站内别的页面点过来的；returning：是按返回键回来的。 */
function open(address, { inside = false, returning = false } = {}) {
  const { pathname, search, hash } = new URL(address, ORIGIN);
  Object.assign(window.location, { pathname, search, hash });
  window.history.state = inside ? { inside: true } : null;
  window.scrollY = 0;
  steps.length = 0;
  asked.length = 0;
  const page = createPage();
  globalThis.document = page.document;
  const leave = mountProfile(page.app, { returning });
  const find = (selector) => page.app.querySelector(selector);
  const text = (selector = "section") => find(selector).textContent.replace(/\s+/g, " ").trim();
  return { page, leave, find, text, all: (selector) => page.app.querySelectorAll(selector) };
}
const place = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

function signOut() {
  storage.set("botc-notes-cloud-session-v3", JSON.stringify({ session: null }));
  cloud.adoptStoredSession();
}

/** 登录着跑一段，再退回游客空间。 */
async function signedIn(run, session = SESSION) {
  storage.set("botc-notes-cloud-session-v3", JSON.stringify({ session }));
  cloud.adoptStoredSession();
  try {
    await run();
  } finally {
    signOut();
  }
}

test("每个井号地址打开一屏：标题和返回都在；没有井号、不认识的是主页", () => {
  assert.deepEqual([...PROFILE_SCREENS.keys()], ["account", "friends", "statistics", "achievements", "codex", "players", "backup", "storage"]);
  for (const [id, title] of PROFILE_SCREENS) {
    const view = open(`/profile#${id}`);
    assert.equal(view.text("h1"), title);
    assert.equal(view.all("h1").length, 1, id);
    const back = view.find("[data-profile-back]");
    assert.deepEqual([back.getAttribute("href"), back.getAttribute("aria-label")], ["/profile", "返回"], id);
    assert.equal(view.find(".me-home"), null, id);
    assert.deepEqual([place(), steps], [`/profile#${id}`, []], "地址不变");
    view.leave();
  }
  for (const address of ["/profile", "/profile#", "/profile#nothing", "/profile#__proto__"]) {
    const view = open(address);
    assert.ok(view.find(".me-home"), address);
    assert.equal(view.find("[data-profile-back]"), null);
    assert.equal(getProfileScreen(window.location.hash), "");
    view.leave();
  }
});

test("标题栏的返回：从站内来的退一步，直接打开的换成主页，连点两下只算一次", () => {
  const view = open("/profile#codex", { inside: true });
  view.find("[data-profile-back]").click();
  view.find("[data-profile-back]").click();
  assert.deepEqual(steps, ["back"]);
  view.leave();

  const direct = open("/profile#codex");
  direct.find("[data-profile-back]").click();
  assert.deepEqual([steps, place()], [["replace /profile", "popstate"], "/profile"], "没有上一页：换掉这一条，不多出一条");
  direct.leave();
});

test("回到主页：滚到离开时的位置，焦点回到点过的那一项；从导航点进来的从头开始", () => {
  const home = open("/profile");
  home.find('a[href="/profile#codex"]').click();
  window.scrollY = 420;
  windowListeners.scroll.forEach((listener) => listener());
  home.leave();
  const codex = open("/profile#codex", { inside: true });
  assert.equal(window.scrollY, 0);
  assert.equal(codex.page.focused, codex.find("h1"), "读屏软件从标题念起");
  codex.leave();

  const back = open("/profile", { returning: true });
  assert.equal(window.scrollY, 420);
  assert.equal(back.page.focused, back.find('a[href="/profile#codex"]'));
  back.leave();
  const fresh = open("/profile");
  assert.deepEqual([window.scrollY, fresh.page.focused], [0, null]);
  fresh.leave();
  assert.deepEqual([windowListeners.scroll, windowListeners.popstate || []], [[], []], "离开以后不再听");
});

test("主页：以前这一页上的每一项都有去处", () => {
  storage.set("player-profile:v1:guest", JSON.stringify({ name: "南风", bio: "说书人都是骗子" }));
  const view = open("/profile");
  assert.match(view.text(".me-person"), /^南\s*南风\s*说书人都是骗子\s*编辑/);
  assert.equal(view.text(".me-numbers"), "对局笔记0玩家场次0说书场次0");
  const rows = Object.fromEntries(view.all(".me-rows a").map((row) => [row.getAttribute("href"), row.querySelector("span").textContent]));
  assert.deepEqual(rows, {
    "/profile#statistics": "详细统计", "/profile#achievements": "成就", "/profile#codex": "角色图鉴", "/profile#friends": "好友",
    "/profile#players": "常用玩家", "/profile#backup": "对局备份", "/profile#storage": "本机存储",
    "/privacy": "隐私政策", "/terms-of-service": "使用条款",
  });
  assert.deepEqual(view.all("[data-theme-label]").map((label) => label.dataset.themeLabel), ["system", "light", "dark"], "外观的三种状态");
  assert.match(view.text(".me-account"), /当前使用游客空间，对局只保存在本机。.*用邮箱登录/);
  assert.equal(view.find('.me-account a[href="/profile#account"]').hasAttribute("data-keyboard"), true, "点了就叫出键盘");
  assert.match(view.text(".me-more"), /每日推理.*第 \d+ 题.*最近编辑.*还没有对局笔记.*新建对局/);
  view.leave();
  storage.clear();
});

test("主页：最近编辑的五局和全部对局", (t) => {
  const saved = notes.ensureNotesState();
  const { games } = saved;
  t.after(() => { saved.games = games; });
  saved.games = Array.from({ length: 7 }, (_, index) => ({
    id: `g${index}`, title: index ? `第 ${index} 局` : "", scriptName: "暗流涌动", playerCount: 8,
    mode: index % 3 ? "player" : "storyteller", updatedAt: `2026-12-${10 + index}T04:00:00Z`, players: [],
  }));
  const view = open("/profile");
  assert.equal(view.text(".me-numbers"), "对局笔记7玩家场次4说书场次3");
  const recent = view.all('[data-part="recent"] a');
  assert.deepEqual(recent.map((row) => row.getAttribute("href")), ["/notes?game=g6", "/notes?game=g5", "/notes?game=g4", "/notes?game=g3", "/notes?game=g2", "/notes"]);
  assert.match(recent[0].textContent, /^第 6 局\s*暗流涌动 · 8 人 · 说书人/);
  assert.match(recent[5].textContent, /全部对局\s*7 局/);
  view.leave();
});

test("每一屏里原来的功能都在", async () => {
  const actions = (view) => view.all("[data-notes-action]").map((button) => button.dataset.notesAction);
  const screen = (id) => open(`/profile#${id}`);

  let view = screen("account");
  assert.deepEqual([view.find("[data-cloud-form]").dataset.cloudForm, view.page.focused], ["send", view.find('[data-cloud-field="email"]')], "就是来登录的，光标放进邮箱框");
  await settle();
  assert.match(view.text("[data-google-login]"), /使用 Google 登录.*以前用邮箱登录过的/);
  assert.deepEqual(view.all(".account-legal a").map((link) => link.getAttribute("href")), ["/privacy", "/terms-of-service"]);
  view.leave();

  view = screen("backup");
  assert.deepEqual(actions(view), ["import-games", "export-all-games"]);
  assert.equal(view.find("[data-notes-import]").getAttribute("accept"), ".json,application/json");
  assert.match(view.text(), /和本机内容相同的对局会跳过。文件上限为 20 MB。/);
  view.leave();

  view = screen("storage");
  await settle();
  assert.match(view.text(), /当前空间 0 局对局，约 0 KB。/);
  view.leave();

  view = screen("statistics");
  assert.deepEqual(view.all("[data-stats-view]").map((tab) => tab.textContent), ["玩家", "说书人"]);
  assert.match(view.text(), /个人胜率.*恶魔判断准确率.*首夜死亡率.*平均存活轮数.*按阵营.*按剧本.*按初始角色.*常用搭档与同桌胜率.*常见同桌组合（前十）.*统计口径/);
  view.find('[data-stats-view="storyteller"]').click();
  assert.match(view.text(), /善良胜率.*剧本与善良胜率.*常见玩家.*常见同桌组合（前十）/);
  view.leave();

  storage.clear();
  view = screen("achievements");
  assert.match(view.text(), /下一个目标.*全部 25.*已解锁 0.*未解锁 25/);
  view.leave();

  view = screen("players");
  assert.match(view.text(), /还没有常用玩家。/);
  view.find('[name="nickname"]').value = "老周";
  view.find('[name="team"]').value = "周五桌";
  view.find("form").dispatch("submit");
  assert.match(view.text('[data-part="players"]'), /周五桌 1\s*老周/);
  view.find('[data-remove="老周"]').click();
  assert.match(view.text('[data-part="players"]'), /还没有常用玩家。/);
  view.leave();
});

test("角色图鉴：筛选、搜索和三种标记，记在成长档案里", () => {
  storage.clear();
  const view = open("/profile#codex");
  const names = () => view.all(".codex-role strong").map((name) => name.textContent);
  assert.deepEqual(names(), ["占卜师", "小恶魔"]);
  const mark = view.find('[data-role="r021"]');
  assert.deepEqual(mark.querySelectorAll("option").map((option) => option.textContent), ["玩过", "想玩", "未玩"]);
  mark.value = "玩过";
  mark.dispatch("change");
  assert.deepEqual(JSON.parse(storage.get("player-profile:v1:guest:club")).book, { r021: "玩过" });
  view.find('[data-codex-filter="玩过"]').click();
  assert.deepEqual(names(), ["小恶魔"]);
  assert.equal(view.text('[data-codex-filter="玩过"]'), "玩过 1");
  view.find('[data-codex-filter=""]').click();
  view.find('input').value = "占卜";
  view.find('input').oninput();
  assert.deepEqual(names(), ["占卜师"]);
  view.find('input').value = "没有这个";
  view.find('input').oninput();
  assert.match(view.text('[data-part="roles"]'), /暂无角色/);
  view.leave();
  storage.clear();
});

const SOCIAL = "/rest/v1/rpc/player_social";
const EDIT_ALERT = '.me-edit-form [role="alert"]';

test("编辑资料：主页上的弹层，保存后退回去；没填昵称时说明", () => {
  storage.clear();
  const view = open("/profile#edit", { inside: true });
  assert.ok(view.find(".me-home"), "下面还是主页");
  const sheet = view.find('[data-notes-sheet="profile-edit"]');
  assert.equal(sheet.getAttribute("role"), "dialog");
  const { nickname, bio } = sheet.querySelector("form").elements;
  assert.deepEqual([nickname.value, bio.value], ["游客", ""]);
  const save = () => sheet.querySelector("form").onsubmit({ preventDefault() {} });
  nickname.value = "  ";
  save();
  assert.equal(view.text(EDIT_ALERT), "请填写昵称");
  assert.deepEqual(steps, []);
  nickname.value = " 南风 ";
  bio.value = "说书人都是骗子";
  save();
  assert.deepEqual(JSON.parse(storage.get("player-profile:v1:guest")), { name: "南风", bio: "说书人都是骗子" });
  assert.deepEqual(steps, ["back"]);
  assert.ok(!asked.some(([path]) => path === SOCIAL), "游客不问云端");
  view.leave();

  const direct = open("/profile#edit");
  direct.find('.me-edit-actions [data-notes-action="profile-edit-close"]').click();
  assert.deepEqual([steps, place()], [["replace /profile", "popstate"], "/profile"]);
  direct.leave();
  storage.clear();
});

// 下面几条里，本机记着的都是旧的：昵称和签名在别的设备上改过，或者这台刚登录。
const LOCAL = { name: "本机旧昵称", bio: "本机旧签名" };
const CLOUD = { name: "云端昵称", bio: "云端签名" };
let accounts = 1;
/** 没用过的账号：页面上没有留着他以前的回答。 */
const newSession = () => ({ ...SESSION, user: { ...SESSION.user, id: `00000000-0000-4000-8000-${String(accounts += 1).padStart(12, "0")}` } });

/**
 * 换一个没用过的账号打开编辑资料。social.profile 是云端现在写着的，social.asked 是问过哪几样。isSlow：先不回答，等
 * social.answer()；isBroken：连不上。
 */
async function editProfile(options, run) {
  const usual = answers[SOCIAL];
  const session = newSession();
  let answer;
  const answered = new Promise((resolve) => { answer = resolve; });
  const social = {
    profile: CLOUD, isSlow: false, isBroken: false, ...options,
    answer() { social.isSlow = false; answer(); },
    get asked() { return asked.filter(([path]) => path === SOCIAL).map(([, body]) => body.op); },
  };
  answers[SOCIAL] = async ({ op, nickname, signature }) => {
    if (social.isSlow) await answered;
    if (social.isBroken) throw new TypeError("Failed to fetch");
    if (op === "save") social.profile = { name: nickname, bio: signature };
    return { profile: social.profile && { ...social.profile, code: "A3F90C7E52B1" }, links: [] };
  };
  storage.set(`player-profile:v1:${session.user.id}`, JSON.stringify(LOCAL));
  try {
    await signedIn(async () => {
      const view = open("/profile#edit", { inside: true });
      const form = view.find(".me-edit-form");
      const { nickname, bio } = form.elements;
      await run({
        view, social, form,
        read: () => ({ name: nickname.value, bio: bio.value }),
        type(field, text) {
          form.elements[field].value = text;
          form.oninput({ target: form.elements[field] });
        },
        save: () => form.onsubmit({ preventDefault() {} }),
      });
      view.leave();
    }, session);
  } finally {
    answers[SOCIAL] = usual;
  }
}

test("编辑资料：云端回答得慢，等的时候只改了一格，另一格存的还是云端的", async () => {
  for (const [field, typed, saved] of [
    ["bio", "新签名", { ...CLOUD, bio: "新签名" }],
    ["nickname", "新昵称", { ...CLOUD, name: "新昵称" }],
  ]) {
    await editProfile({ isSlow: true }, async ({ view, social, read, type, save }) => {
      assert.deepEqual(read(), LOCAL, "还没回答，先写着本机的");
      type(field, typed);
      social.answer();
      await settle();
      assert.deepEqual(read(), saved, "没动过的那一格换成云端的，动过的不盖掉");
      await save();
      assert.deepEqual(social.profile, saved);
      assert.deepEqual([steps, view.text(EDIT_ALERT)], [["back"], "正在保存…"]);
    });
  }
});

test("编辑资料：云端还没回答就按「保存」，读到了再存；页面开着时别的设备又改过，也不会盖掉", async () => {
  await editProfile({ isSlow: true }, async ({ social, type, save }) => {
    type("bio", "新签名");
    const saving = save();
    await settle();
    assert.deepEqual([[...new Set(social.asked)], steps], [["load"], []], "没读到之前不存");
    social.answer();
    await saving;
    assert.deepEqual([social.profile, steps], [{ ...CLOUD, bio: "新签名" }, ["back"]]);
  });
  await editProfile({}, async ({ social, type, save }) => {
    await settle();
    social.profile = { name: "刚在手机上改的", bio: "也改了" };
    type("bio", "新签名");
    await save();
    assert.deepEqual(social.profile, { name: "刚在手机上改的", bio: "新签名" });
  });
});

test("编辑资料：读不到云端的就不存，写明原因；网好了再按一次就行", async () => {
  await editProfile({ isBroken: true }, async ({ view, social, form, read, type, save }) => {
    await settle();
    type("bio", "新签名");
    await save();
    assert.equal(view.text(EDIT_ALERT), "没有读到账号里现在的昵称和签名，还没有保存。请检查网络和登录状态后重试。");
    assert.deepEqual([social.asked.includes("save"), steps, read().bio], [false, [], "新签名"]);
    assert.equal(form.querySelector(":disabled"), null, "还能再按");
    social.isBroken = false;
    await save();
    assert.deepEqual([social.profile, steps], [{ ...CLOUD, bio: "新签名" }, ["back"]]);
  });
});

test("编辑资料：本机存不进去，也不会把旧昵称写到云端", async (t) => {
  const { setItem } = window.localStorage;
  t.after(() => { window.localStorage.setItem = setItem; });
  await editProfile({}, async ({ social, read, type, save }) => {
    window.localStorage.setItem = (key, value) => {
      if (key.startsWith("player-profile:")) throw new Error("QuotaExceededError");
      setItem(key, value);
    };
    await settle();
    assert.deepEqual(read(), CLOUD);
    type("bio", "新签名");
    await save();
    assert.deepEqual(social.profile, { ...CLOUD, bio: "新签名" });
    const again = open("/profile#edit");
    assert.equal(again.find('[name="nickname"]').value, CLOUD.name, "再打开，写着的也是云端的");
    again.leave();
    window.localStorage.setItem = setItem;
  });
});

test("编辑资料：两格都改了就直接存；云端还没有资料，存页面上写着的；读的时候换了账号，什么都不写", async () => {
  await editProfile({ profile: null }, async ({ social, type, save }) => {
    await settle();
    type("bio", "新签名");
    await save();
    assert.deepEqual(social.profile, { ...LOCAL, bio: "新签名" });
    type("nickname", "新昵称");
    asked.length = 0;
    await save();
    assert.deepEqual([social.asked, social.profile], [["save"], { name: "新昵称", bio: "新签名" }]);
  });
  await editProfile({ isSlow: true }, async ({ social, type, save }) => {
    type("bio", "新签名");
    const saving = save();
    storage.set("botc-notes-cloud-session-v3", JSON.stringify({ session: newSession() }));
    cloud.adoptStoredSession();
    social.answer();
    await saving;
    await settle();
    assert.ok(!social.asked.includes("save"));
  });
});

test("编辑资料：刚读完云端就换了账号，填的是上一个人的，不写到新账号里", async (t) => {
  await editProfile({ isSlow: true }, async ({ social, type, save }) => {
    type("bio", "新签名");
    const saving = save();
    // 读到的已经核对过是谁的，还没有发出去保存。
    const stop = onSocialChange(() => {
      stop();
      storage.set("botc-notes-cloud-session-v3", JSON.stringify({ session: newSession() }));
      cloud.adoptStoredSession();
    });
    t.after(stop);
    social.answer();
    await saving;
    await settle();
    assert.ok(!social.asked.includes("save"));
    assert.deepEqual(social.profile, CLOUD);
  });
});

test("#account 带 ?return=：地址里马上去掉，用验证码登录后回到那里；别的站的不认", async () => {
  const logIn = async (view) => {
    assert.equal(place(), "/profile#account");
    await cloud.requestEmailCode("player@example.com");
    assert.equal(view.find("[data-cloud-form]").dataset.cloudForm, "verify");
    assert.match(view.text(".account-message"), /^登录邮件已发送到 player@example\.com/);
    steps.length = 0;
    await cloud.verifyEmailCode("123456");
    await settle();
  };
  const view = open("/profile?return=%2Fteams%3Fmine#account");
  await logIn(view);
  assert.deepEqual([steps, place()], [["replace /teams?mine", "popstate"], "/teams?mine"], "换掉登录这一条，返回键不会又回来");
  view.leave();
  signOut();

  const outside = open("/profile?return=%2F%2Fevil.example#account");
  await logIn(outside);
  assert.deepEqual([steps, place()], [[], "/profile#account"], "留在这一屏");
  assert.match(outside.text(".account-state"), /player@example\.com/);
  outside.leave();
  signOut();
});

test("从对局来登录：地址里带着 ?return=，光标进邮箱框，不当成返回", () => {
  // 对局页自己加历史记录再叫 router.js 重画，它看着和按了返回键一样。
  const view = open("/profile?return=%2Fnotes%3Fgame%3Dg1#account", { inside: true, returning: true });
  assert.equal(view.page.focused, view.find('[data-cloud-field="email"]'));
  view.find("[data-profile-back]").click();
  assert.deepEqual(steps.slice(-1), ["back"], "左上角的返回退回那一局");
  view.leave();
  const back = open("/profile#account", { inside: true, returning: true });
  assert.notEqual(back.page.focused, back.find('[data-cloud-field="email"]'), "真的按返回键回来，不弹键盘");
  back.leave();
});

test("从好友来登录，登录后退回好友，不多一条历史记录；直接打开的登录页照旧换掉", async () => {
  for (const [inside, expected] of [[true, ["back"]], [false, ["replace /profile#friends", "popstate"]]]) {
    open("/profile#friends").leave();
    const view = open("/profile?return=%2Fprofile%23friends#account", { inside });
    await cloud.requestEmailCode("player@example.com");
    steps.length = 0;
    await cloud.verifyEmailCode("123456");
    await settle();
    assert.deepEqual(steps, expected);
    view.leave();
    signOut();
  }
});

test("从组队页来登录，正好有游客的对局：先问要不要导入，选好了再回去", async (t) => {
  const saved = notes.ensureNotesState();
  const { games } = saved;
  t.after(() => { signOut(); notes.ensureNotesState().games = games; });
  saved.games = [{ id: "g1", title: "周五局", scriptName: "暗流涌动", playerCount: 8, mode: "player", players: [], updatedAt: "2026-12-20T04:00:00Z" }];
  notes.saveNotesState({ immediate: true, touch: false });
  const view = open("/profile?return=%2Fteams#account");
  await cloud.requestEmailCode("player@example.com");
  steps.length = 0;
  await cloud.verifyEmailCode("123456");
  await settle();
  assert.deepEqual([steps, place()], [[], "/profile#account"]);
  assert.match(view.text("[data-notes-cloud-guest-import]"), /导入游客对局？.*本机有 1 局游客对局/);
  cloud.decideGuestImport(false);
  await settle();
  assert.deepEqual([steps, place()], [["replace /teams", "popstate"], "/teams"]);
  view.leave();
});

test("已登录：主页写同步状态；账号这一屏里能同步、管分享链接、退出和删除账号；好友读云端的", async () => {
  await signedIn(async () => {
    const home = open("/profile");
    assert.match(home.text(".me-account"), /player@example\.com/);
    assert.equal(home.find(".me-account a").getAttribute("href"), "/profile#account");
    assert.ok(home.find("[data-room-inbox]"), "房间邀请");
    await settle();
    assert.match(home.text(".me-person"), /南风\s*说书人都是骗子/, "云端的昵称和签名");
    home.leave();

    const account = open("/profile#account");
    const actions = account.all("[data-notes-action]").map((button) => button.dataset.notesAction);
    assert.deepEqual(actions, ["cloud-sync-now", "share-manage", "sync-profiles", "cloud-sign-out", "account-delete-open"]);
    account.leave();

    answers["/rest/v1/rpc/player_social"] = () => ({
      profile: { name: "南风", bio: "", code: "A3F90C7E52B1" },
      links: [
        { id: "f1", name: "老周", bio: "每周五开局", state: "friend" }, { id: "f2", name: "<b>阿橘</b>", bio: "", state: "received" },
        { id: "f3", name: "小鹿", bio: "", state: "sent" },
      ],
    });
    const friends = open("/profile#friends");
    await settle();
    assert.equal(friends.text("code"), "A3F9 0C7E 52B1");
    assert.match(friends.text('[data-part="received"]'), /^收到的申请 1\s*<b>阿橘<\/b>\s*接受$/);
    assert.match(friends.text('[data-part="friend"]'), /^我的好友 1\s*老周\s*每周五开局/);
    assert.match(friends.text('[data-part="sent"]'), /^等对方确认 1\s*小鹿\s*撤回$/);
    asked.length = 0;
    friends.find('[data-social="accept"]').click();
    await settle();
    assert.deepEqual(asked.find(([path]) => path.endsWith("/player_social")), ["/rest/v1/rpc/player_social", { op: "accept", target: "f2", nickname: "", signature: "" }]);
    assert.equal(friends.text("[data-status]"), "已成为好友");
    friends.leave();
  });
});

test("好友：对方的好友码先看一眼再发；自己的不发", async () => {
  await signedIn(async () => {
    const view = open("/profile#friends");
    await settle();
    const send = async (code) => {
      asked.length = 0;
      view.find('[name="code"]').value = code;
      view.find(".me-add").dispatch("submit");
      const said = view.text("[data-status]");
      await settle();
      return asked.find(([path]) => path.endsWith("/player_social"))?.[1].target ?? said;
    };
    assert.equal(await send("a3f9 0c7e-52b1"), "这是你的好友码，请输入对方的好友码");
    assert.equal(await send("12345"), "请输入 12 位好友码，仅含数字和字母 A–F");
    assert.equal(await send(" b3f9 0c7e 52b2 "), "B3F90C7E52B2");
    view.leave();
  });
});

test("收到房间邀请：导航「我的」后面写着几个，前面的图标还在；退出登录就去掉", async () => {
  const shell = await readFile(new URL("../frontend/index.html", import.meta.url), "utf8");
  const [link] = shell.match(/<a href="\/profile"[^>]*data-nav="profile">.*?<\/a>/);
  const view = open("/profile");
  const bar = view.page.document.createElement("nav");
  bar.innerHTML = link;
  view.page.body.append(bar);
  const entry = bar.querySelector("a");
  const read = () => [entry.textContent.trim(), entry.getAttribute("aria-label"), entry.querySelectorAll("svg").length];
  const none = answers["/rest/v1/rpc/player_room_social"];
  answers["/rest/v1/rpc/player_room_social"] = () => ({ friends: [], invites: [{ id: "i1", name: "老周" }, { id: "i2", name: "阿橘" }] });
  try {
    await signedIn(async () => {
      await refreshFriends();
      assert.deepEqual(read(), ["我的 · 2", "我的，收到 2 个房间邀请", 1]);
    });
    await refreshFriends();
    assert.deepEqual(read(), ["我的", "我的", 1]);
  } finally {
    answers["/rest/v1/rpc/player_room_social"] = none;
    view.leave();
  }
});

test("云端有动静时页面会重画：正在填的邮箱、焦点和滚动位置都还在", async () => {
  const view = open("/profile#account");
  await settle();
  const type = (field, value) => {
    const input = view.find(`[data-cloud-field="${field}"]`);
    input.focus();
    input.value = value;
    cloud.setCloudDraft(field, value); // 平时是 router.js 听着 input 事件
  };
  type("email", "play");
  window.scrollY = 120;
  windowListeners.scroll.forEach((listener) => listener());
  await cloud.requestEmailCode("play"); // 不完整：报错，重画
  assert.match(view.text(".account-message"), /请输入正确的邮箱地址/);
  assert.equal(view.find('[data-cloud-field="email"]').value, "play");
  assert.equal(view.page.focused, view.find('[data-cloud-field="email"]'));
  assert.equal(window.scrollY, 120);
  assert.match(view.text("[data-google-login]"), /使用 Google 登录/, "后来补上的按钮也还在");

  await cloud.requestEmailCode("player@example.com");
  assert.equal(view.page.focused, view.find('[data-cloud-field="code"]'), "邮件发出去了，接着填验证码");
  type("code", "123");
  await cloud.verifyEmailCode("123");
  assert.equal(view.find('[data-cloud-field="code"]').value, "123");
  assert.equal(view.page.focused, view.find('[data-cloud-field="code"]'));
  cloud.changeEmail();
  assert.equal(view.find('[data-cloud-field="email"]').value, "player@example.com");
  assert.equal(view.page.focused, view.find('[data-cloud-field="email"]'), "换个邮箱：回到邮箱这一格");

  // 焦点已经去了别处，不抢回来。
  view.find("[data-profile-back]").focus();
  await cloud.requestEmailCode("player@example.com");
  assert.equal(view.page.focused, view.find("[data-profile-back]"));
  cloud.changeEmail();
  view.leave();
});

test("编辑资料和好友：重画时正在填的字还在", async () => {
  await signedIn(async () => {
    const edit = open("/profile#edit");
    const form = edit.find(".me-edit-form");
    form.elements.nickname.value = "新名字";
    form.oninput({ target: form.elements.nickname });
    await settle(); // 云端的昵称读到了
    assert.equal(form.elements.nickname.value, "新名字", "动过的不盖掉");
    assert.equal(edit.find(".me-edit-form"), form);
    edit.leave();

    const friends = open("/profile#friends");
    await settle();
    const code = friends.find('[name="code"]');
    code.value = "B3F9";
    friends.find("[data-friends-refresh]").dispatch("friends-refresh");
    await settle();
    assert.equal(friends.find('[name="code"]'), code);
    assert.equal(code.value, "B3F9");
    friends.leave();
  });
});
