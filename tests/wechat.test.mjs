// 微信自带的浏览器（wechat.js）：下载不了文件，导出改成复制文字（copy-dialog.js）；复制出来的能在「对局备份」里粘贴回来。
// 别的浏览器照旧下载。页面画在假 DOM 上（fixtures/mini-dom.mjs）；真的微信没有试过。
import assert from "node:assert/strict";
import test from "node:test";

import { createPage } from "./fixtures/mini-dom.mjs";

const ORIGIN = "https://site.example";
const AGENTS = {
  chrome: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36",
  android: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 MMWEBID/1 MicroMessenger/8.0.60 WeChat/arm64",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.60",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/132.0 Safari/537.36 MicroMessenger/7.0.20 WindowsWechat",
};
const storage = new Map();
const alerts = [];
const downloads = [];
const clipboard = { text: "", works: true };
const listeners = {};

globalThis.window = {
  location: { origin: ORIGIN, pathname: "/profile", search: "", hash: "" },
  navigator: { onLine: true, userAgent: AGENTS.chrome },
  localStorage: {
    getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key), get length() { return storage.size; }, key: (index) => [...storage.keys()][index] ?? null,
  },
  setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, matchMedia: () => ({ matches: false }),
  confirm: () => true, alert: (text) => alerts.push(text),
  addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
  removeEventListener: (type, listener) => { listeners[type] = (listeners[type] || []).filter((each) => each !== listener); },
};
globalThis.location = window.location;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
  clipboard: { writeText: async (text) => { if (!clipboard.works) throw new Error("NotAllowedError"); clipboard.text = text; } },
} });
URL.createObjectURL = (blob) => { downloads.push(blob); return "blob:test"; };
URL.revokeObjectURL = () => {};

let page;
function newPage(agent, pathname = "/profile") {
  page = createPage();
  globalThis.document = page.document;
  Object.assign(window.location, { pathname, search: "", hash: "" });
  window.navigator.userAgent = AGENTS[agent];
  Object.assign(clipboard, { text: "", works: true });
  alerts.length = downloads.length = 0;
  return page;
}
newPage("chrome");

const load = (name) => import(`../frontend/scripts/${name}`);
const { getCopyLimit, isDesktopWeChat, isWeChat } = await load("wechat.js");
const notes = await load("notes-state.js");
const actions = await load("notes/notes-game-actions.js");
const { mountBackup } = await load("profile/storage.js");
const { openBoard } = await load("notes/notes-board.js");
const { renderCloudPanel } = await load("notes/notes-cloud-render.js");
const { openSharePanel } = await load("notes/notes-share.js");
const { renderSharePanel } = await load("notes/notes-share-render.js");
const { handleShareAction } = await load("notes/notes-share-actions.js");
const { downloadCalendar } = await load("routes/team-calendar.js");
const { mountStudio } = await load("studio.js");
const { openPictureDialog } = await load("copy-dialog.js");

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const getDialog = () => page.document.querySelector("dialog");
const say = (element) => element.textContent.replace(/\s+/g, " ").trim();
async function copyAll() {
  getDialog().querySelector("[data-copy-all]").click();
  await settle();
  return say(getDialog().querySelector('[role="status"]'));
}
function withGame(title = "周五局") {
  const saved = notes.ensureNotesState();
  saved.games = [notes.createGameFromSetup({ title, scriptMode: "free", playerCount: 7, mode: "player" })];
  saved.games[0].players[0].notes = "私人笔记";
  return saved.games[0];
}

test("认得出微信，也分得出手机和电脑", () => {
  const seen = Object.keys(AGENTS).map((agent) => {
    window.navigator.userAgent = AGENTS[agent];
    return [agent, isWeChat(), isDesktopWeChat(), getCopyLimit()];
  });
  assert.deepEqual(seen, [["chrome", false, false, 300_000], ["android", true, false, 300_000], ["iphone", true, false, 3_000_000], ["windows", true, true, 3_000_000]]);
});

test("别的浏览器照旧下载文件，不弹窗", async () => {
  newPage("chrome");
  withGame();
  actions.exportAllGames();
  assert.equal(getDialog(), null);
  assert.equal(downloads.length, 1);
  assert.match(await downloads[0].text(), /^\{\n {2}"/, "文件还是缩进的");
});

test("微信里「备份全部」：不下载，复制出来的文字粘贴到「对局备份」就能恢复", async () => {
  newPage("android");
  const game = withGame("微信里的局");
  actions.exportAllGames();
  assert.equal(downloads.length, 0);
  assert.match(say(getDialog()), /微信里不能下载文件.*「我的 → 对局备份」里粘贴/);
  assert.equal(getDialog().querySelector("[data-copy-download]"), null, "手机上没有下载按钮");
  assert.match(await copyAll(), /已复制。请现在就去粘贴保存/);
  const { text } = clipboard;
  getDialog().querySelector("[data-copy-close]").click();
  assert.equal(getDialog(), null);

  // 另一个浏览器，那里没有这一局。
  newPage("chrome");
  notes.ensureNotesState().games = [];
  mountBackup(page.app);
  const [form, area] = [page.app.querySelector(".backup-paste"), page.app.querySelector("textarea")];
  area.value = text;
  assert.equal(form.dispatch("submit").defaultPrevented, true);
  assert.match(alerts.at(-1), /已恢复 1 个对局/);
  assert.equal(area.value, "", "导入以后清空");
  const [restored] = notes.ensureNotesState().games;
  assert.deepEqual([restored.id, restored.title, restored.players[0].notes], [game.id, "微信里的局", "私人笔记"]);
  assert.match(page.app.querySelector('[data-note="games"]').textContent, /1 局/);

  // 没复制全的、空的都不导入，粘贴的字留着。
  area.value = text.slice(0, -20);
  form.dispatch("submit");
  assert.match(alerts.at(-1), /可能没有复制完整。没有导入任何对局/);
  assert.equal(area.value, text.slice(0, -20));
  area.value = "  ";
  form.dispatch("submit");
  assert.match(alerts.at(-1), /请先把备份文字粘贴到框里/);
  assert.equal(notes.ensureNotesState().games.length, 1);
});

test("自动复制不成功：把文字露出来选中，不说已复制", async () => {
  newPage("iphone");
  withGame();
  actions.exportAllGames();
  const area = getDialog().querySelector("textarea");
  assert.equal(area.hidden, true);
  clipboard.works = false;
  assert.match(await copyAll(), /^没能自动复制。请长按/);
  assert.equal(area.hidden, false);
  assert.equal(JSON.parse(area.value).games.length, 1);
  assert.equal(page.focused, area);
});

test("太长的不给复制，说明另外的办法；电脑版微信还留着「下载文件」", () => {
  const game = withGame();
  game.players[0].notes = "长".repeat(300_000);
  newPage("android");
  actions.exportAllGames();
  assert.equal(getDialog().querySelector("[data-copy-all]"), null);
  assert.match(say(getDialog()), /约 30 万字，太长了，在这里复制不了。请登录云同步/);

  newPage("windows");
  actions.exportAllGames();
  assert.ok(getDialog().querySelector("[data-copy-all]"));
  getDialog().querySelector("[data-copy-download]").click();
  assert.equal(downloads.length, 1);
});

test("「备份全部」太长：玩家对局可以一局一局导出，说书人对局没有「导出」，不这样说", () => {
  const describe = (...modes) => {
    const saved = notes.ensureNotesState();
    saved.games = modes.map((mode, index) => notes.createGameFromSetup({ title: `第 ${index + 1} 局`, scriptMode: "free", playerCount: 7, mode }));
    saved.games[0].players[0].notes = "长".repeat(300_000);
    newPage("android");
    actions.exportAllGames();
    assert.match(say(getDialog()), /请登录云同步/);
    return say(getDialog());
  };
  const byGame = /在「更多」里点「导出」，一局一局复制/;
  const onlyPlayers = describe("player", "player");
  assert.match(onlyPlayers, byGame);
  assert.doesNotMatch(onlyPlayers, /说书人/);
  assert.match(describe("player", "storyteller"), /玩家对局也可以打开一局.*说书人对局没有「导出」，只能登录云同步/);
  assert.doesNotMatch(describe("storyteller", "storyteller"), /「导出」/);
  assert.doesNotMatch(describe("player"), byGame, "只有一局，单独导出一样长");
});

test("不能导入的内容不写成对局备份", () => {
  newPage("android");
  actions.downloadJson({ type: "public-review" }, "public-review.json", actions.RECORD_ONLY);
  assert.match(say(getDialog()), /这不是对局备份，不能导入/);
  assert.doesNotMatch(say(getDialog()), /就能恢复/);
});

test("换了一页就收起来；对局页的返回键由那一页自己管", () => {
  // popstate 来的时候，地址已经是返回以后的那一页。
  for (const [from, to, isOpen] of [["/profile", "/profile", false], ["/profile", "/notes", false], ["/notes", "/notes", true], ["/notes", "/profile", false]]) {
    newPage("android", from);
    actions.downloadJson({}, "x.json");
    window.location.pathname = to;
    (listeners.popstate || []).forEach((listener) => listener({ type: "popstate" }));
    assert.equal(Boolean(getDialog()), isOpen, `${from} → ${to}`);
    getDialog()?.close();
    assert.deepEqual(listeners.popstate, [], "关掉以后不再听");
  }
});

test("分享面板：微信里给文字，不说已下载", async () => {
  newPage("chrome", "/notes");
  const game = withGame();
  openSharePanel(game.id);
  assert.match(renderSharePanel(), />下载文件</);

  newPage("android", "/notes");
  const html = renderSharePanel();
  assert.match(html, />复制对局文字<[^]*/);
  assert.match(html, /粘贴后导入即可/);
  assert.doesNotMatch(html, /下载文件|选这个文件/);
  handleShareAction("share-download-file", { dataset: {} }, notes.ensureNotesState());
  assert.match(say(getDialog()), /对方在「我的 → 对局备份」里粘贴/);
  assert.doesNotMatch(renderSharePanel(), /已下载/);
  await copyAll();
  assert.equal(notes.previewNotesImport(JSON.parse(clipboard.text)).changed + notes.previewNotesImport(JSON.parse(clipboard.text)).same, 1, "复制出来的能导入");
  assert.doesNotMatch(clipboard.text, /私人笔记/, "和分享的文件一样只有公开信息");
});

test("发送文件没成功：说的是面板上有的那个按钮", async (t) => {
  t.after(() => { delete navigator.share; });
  navigator.share = async () => { throw new Error("NotAllowedError"); };
  t.mock.method(console, "warn", () => {});
  for (const [agent, button] of [["chrome", "下载文件"], ["android", "复制对局文字"]]) {
    newPage(agent, "/notes");
    openSharePanel(withGame().id);
    handleShareAction("share-send-file", { dataset: {} }, notes.ensureNotesState());
    await settle();
    const html = renderSharePanel();
    assert.ok(html.includes(`没能发送文件，可以改用「${button}」`), agent);
    assert.ok(html.includes(`data-notes-action="share-download-file">${button}<`), agent);
  }
});

test("登录卡片、公共屏幕、对局备份在微信里各有说明，别处没有", () => {
  newPage("chrome");
  const normal = renderCloudPanel();
  assert.match(normal, /data-google-login/);
  assert.doesNotMatch(normal, /微信/);
  mountBackup(page.app);
  assert.doesNotMatch(say(page.app), /分开存/);

  newPage("android");
  assert.match(renderCloudPanel(), /微信里不能用 Google 登录。[^]*同一个邮箱收验证码/);
  assert.doesNotMatch(renderCloudPanel(), /data-google-login/);
  mountBackup(page.app);
  assert.match(say(page.app), /微信里的对局和手机浏览器里的是分开存的/);
  window.BroadcastChannel = class { constructor() { assert.fail("不该打开"); } };
  openBoard();
  assert.match(alerts.at(-1), /微信里不能打开同设备公共屏幕[^]*「多人房间」/);
});

test("小队日历：微信里复制活动信息，不带集合信息", async () => {
  newPage("android", "/teams");
  downloadCalendar({ id: "a b", title: "周六新手局", mode: "线下", area: "静安区", details: "私人地址", starts: "2030-01-01T11:00:00Z", ends: "2030-01-01T15:00:00Z" });
  assert.equal(downloads.length, 0);
  await copyAll();
  assert.match(clipboard.text, /^周六新手局\n时间：.+\n地点：线下 · 静安区\n打开小队查看最新安排：https:\/\/site\.example\/teams\?id=a%20b$/);
  assert.doesNotMatch(clipboard.text, /私人地址/);
});

test("自制剧本：微信里复制 JSON，打印说明去浏览器", async () => {
  newPage("android", "/scripts");
  globalThis.localStorage = window.localStorage;
  mountStudio(page.app, { roles: [{ id: "r001", name: "占卜师", englishName: "fortune-teller", type: "townsfolk", ability: "" }], jinxes: [], scripts: [] });
  page.app.querySelector('[data-studio="print"]').click();
  assert.match(say(page.app.querySelector('[role="status"]')), /微信里不能打印。先点「分享链接」/);
  page.app.querySelector('[data-studio="export"]').click();
  assert.match(say(getDialog()), /「导入剧本 JSON」粘贴/);
  await copyAll();
  assert.deepEqual(JSON.parse(clipboard.text)[0], { id: "_meta", name: "我的剧本" });
  assert.equal(downloads.length, 0);
});

test("图片：弹窗里显示，长按保存", () => {
  newPage("iphone", "/notes");
  openPictureDialog({ title: "3 号座位的曲线", src: "data:image/png;base64,AAAA", alt: "曲线" });
  assert.match(say(getDialog()), /3 号座位的曲线.*长按图片，选「保存图片」/);
  assert.equal(getDialog().querySelector("img").getAttribute("src"), "data:image/png;base64,AAAA");
});
