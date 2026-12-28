// 好友：房间邀请、好友码、加好友、收到和发出的申请。在线状态和房间邀请由 rooms/friends.js 画进来。
import { leavingText } from "../account-leaving.js";
import { copyText } from "../copy-text.js";
import { icon } from "../icons.js";
import { getCloudState, loadLeaving } from "../notes/notes-cloud.js";
import { bindInbox, refreshFriends, showCurrentPresence } from "../rooms/friends.js";
import { escapeHtml as html } from "../utils.js";
import { renderRow, renderScreenHead, setContent, showNotice } from "./layout.js";
import { getSocial, onSocialChange, requestSocial } from "./social.js";

const DONE = { save: "资料已同步", send: "申请已发送，等待对方确认", accept: "已成为好友", decline: "已拒绝申请", cancel: "已撤回申请", remove: "已删除好友" };
// 几个人一眼看得完，不用搜。
const SEARCH_FROM = 6;

const normalizeCode = (value) => value.replace(/[\s-]/g, "").toUpperCase();

/** 好友码四位一段，好念也好抄；粘贴时带着空格也认。 */
const groupCode = (code) => code.match(/.{1,4}/g).join(" ");

function renderCode(profile) {
  if (!profile) return '<a class="me-button is-main" href="/profile#edit" data-link data-keyboard>完善资料，获取好友码</a>';
  return `
    <div class="me-code">
      <p><span>我的好友码</span><code>${html(groupCode(profile.code))}</code></p>
      <button type="button" class="me-text-button" data-social="copy">复制<span class="visually-hidden">好友码</span></button>
    </div>
    <form class="me-add">
      <input aria-label="对方的好友码" placeholder="对方的 12 位好友码" required autocomplete="off" autocapitalize="characters" spellcheck="false" name="code">
      <button type="submit" class="me-button is-main">发送申请</button>
    </form>`;
}

// 按钮上的字短，拒绝只有图标：对谁、做什么写在 aria-label 里。
const button = (op, link, label, content, className) =>
  `<button type="button" class="${className}" data-social="${op}" data-id="${html(link.id)}" aria-label="${html(link.name)}：${label}">${content}</button>`;

const GROUPS = {
  received: {
    title: "收到的申请",
    actions: (link) => button("decline", link, "拒绝", icon("close"), "me-icon-button") + button("accept", link, "接受", "接受", "me-button is-main"),
  },
  friend: { title: "我的好友", actions: (link) => button("remove", link, "删除好友", "删除", "me-text-button") },
  sent: { title: "等对方确认", actions: (link) => button("cancel", link, "撤回", "撤回", "me-button") },
};

/** leaving：好友里谁的账号哪天删除，{ 好友关系: 时间 }。 */
function renderPeople(state, links, leaving) {
  const { title, actions } = GROUPS[state];
  if (!links.length && state !== "friend") return "";
  const rows = links.map((link) => `
    <li class="me-person-row">
      <div><strong>${html(link.name)}</strong>${link.bio ? `<small>${html(link.bio)}</small>` : ""}
        ${leaving[link.id] ? `<p class="account-leaving">${leavingText(leaving[link.id])}</p>` : ""}</div>
      ${state === "friend" ? `<span class="me-presence" data-presence="${html(link.id)}">查询中…</span>` : ""}
      ${actions(link)}
    </li>`).join("");
  return `<h2 class="me-heading">${title} <span>${links.length}</span></h2>
    ${rows ? `<ul class="me-people">${rows}</ul>` : '<p class="me-text">还没有好友，把好友码发给一起玩过的伙伴吧。</p>'}`;
}

const PLAYERS_ROW = `<ul class="me-list me-last">${renderRow({ label: "常用玩家", href: "/profile#players", note: "开局时直接选名字" })}</ul>`;

function renderSignedOut(configured) {
  return `<section class="me">${renderScreenHead("friends")}
    <div class="me-pad">
      <p class="me-text">登录后可使用好友码添加好友、管理申请。</p>
      ${configured ? '<a class="me-button is-main is-wide" href="/profile?return=%2Fprofile%23friends#account" data-link data-keyboard>登录并添加好友</a>' : ""}
    </div>
    ${PLAYERS_ROW}</section>`;
}

const SIGNED_IN = `<section class="me" data-friends-refresh>
    ${renderScreenHead("friends", '<button type="button" class="me-text-button" data-social="load">刷新</button>')}
    <p class="me-status" role="status" data-status></p>
    <div data-room-inbox></div>
    <p class="me-status" role="status" data-room-feedback></p>
    <div class="me-code-area" data-part="code"></div>
    <div data-part="received"></div>
    <div class="me-search" hidden>
      <label class="me-search-field">${icon("search")}<span class="visually-hidden">按昵称搜索好友</span><input type="search" autocomplete="off" placeholder="搜索好友昵称"></label>
    </div>
    <div data-part="friend"></div>
    <p class="me-text" data-no-match hidden>没有匹配的好友，试试其他昵称。</p>
    <div data-part="sent"></div>
    ${PLAYERS_ROW}
    <p class="me-text me-foot">最近 90 秒内打开本站并保持页面可见，即向好友显示在线。说书人可在「多人房间」邀请好友。</p>
  </section>`;

export function mountFriends(app) {
  const { signedIn, configured } = getCloudState();
  if (!signedIn) {
    app.innerHTML = renderSignedOut(configured);
    return { update() {}, close() {} };
  }
  app.innerHTML = SIGNED_IN;
  const screen = app.querySelector(".me");
  const part = (name) => screen.querySelector(`[data-part="${name}"]`);
  const status = screen.querySelector("[data-status]");
  const searchBox = screen.querySelector(".me-search");
  const search = searchBox.querySelector("input");
  let isBusy = false;
  let leaving = {}; // 好友里谁的账号在冷静期里

  function filterFriends() {
    const query = search.value.trim().toLowerCase();
    const rows = [...part("friend").querySelectorAll("li")];
    rows.forEach((row) => { row.hidden = !row.querySelector("strong").textContent.toLowerCase().includes(query); });
    screen.querySelector("[data-no-match]").hidden = !rows.length || rows.some((row) => !row.hidden);
  }

  function show() {
    const social = getSocial();
    if (!social) return;
    setContent(part("code"), renderCode(social.profile));
    const links = social.profile ? social.links : [];
    for (const state of Object.keys(GROUPS)) {
      setContent(part(state), social.profile ? renderPeople(state, links.filter((link) => link.state === state), leaving) : "");
    }
    const friends = links.filter((link) => link.state === "friend").length;
    searchBox.hidden = friends < SEARCH_FROM;
    if (searchBox.hidden) search.value = "";
    filterFriends();
    showCurrentPresence(); // 重画过的那几行又是「查询中」
  }

  async function showLeaving() {
    leaving = (await loadLeaving({ fresh: true })).friends || {};
    if (screen.isConnected) show();
  }

  async function run(op, target = "") {
    if (isBusy) return;
    isBusy = true;
    status.textContent = "正在更新…";
    const controls = [...screen.querySelectorAll("button[data-social], .me-add button")];
    controls.forEach((control) => { control.disabled = true; });
    try {
      const data = await requestSocial(op, { target });
      if (!screen.isConnected) return;
      if (data.error) {
        status.textContent = data.error;
        return;
      }
      if (op === "send") {
        const field = screen.querySelector('[name="code"]');
        if (field && normalizeCode(field.value) === target) field.value = "";
      }
      void refreshFriends();
      if (op === "load") void showLeaving();
      status.textContent = DONE[op] || "";
    } catch {
      status.textContent = "好友服务暂不可用，请稍后刷新。";
    } finally {
      isBusy = false;
      controls.forEach((control) => { control.disabled = false; });
    }
  }

  async function copyCode() {
    if (await copyText(getSocial().profile.code)) {
      status.textContent = "已复制好友码";
    } else {
      const range = document.createRange();
      range.selectNodeContents(screen.querySelector("code"));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = "好友码已选中，请手动复制";
    }
  }

  screen.addEventListener("click", (event) => {
    const control = event.target.closest("[data-social]");
    if (!control || isBusy) return;
    const { social: op, id } = control.dataset;
    if (op === "copy") {
      void copyCode();
      return;
    }
    if (op === "remove") {
      const { name } = getSocial().links.find((link) => link.id === id);
      if (!window.confirm(`确定删除好友「${name}」？双方的好友列表都会移除对方。`)) return;
    }
    void run(op, id);
  });
  screen.addEventListener("submit", (event) => {
    event.preventDefault();
    const code = normalizeCode(event.target.elements.code.value);
    if (code === getSocial().profile.code) {
      status.textContent = "这是你的好友码，请输入对方的好友码";
    } else if (!/^[A-F0-9]{12}$/.test(code)) {
      status.textContent = "请输入 12 位好友码，仅含数字和字母 A–F";
    } else {
      void run("send", code);
    }
  });
  search.oninput = filterFriends;
  // 每 25 秒安静地问一次（rooms/friends.js）：问不到就留着现在的，下次再问。
  screen.addEventListener("friends-refresh", () => {
    if (!isBusy && getSocial()?.profile) requestSocial("load").catch(() => {});
  });

  const stopSocial = onSocialChange(show);
  show();
  bindInbox(screen);
  showNotice(status);
  void run("load");
  return { update() {}, close: stopSocial };
}
