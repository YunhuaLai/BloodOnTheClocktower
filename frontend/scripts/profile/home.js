// 「我的」主页：是谁、对局存在哪里，下面一行一项，点进各自的一屏；再往下是今天的每日推理和最近编辑的对局。
import { refreshAchievements } from "../achievements/progress.js";
import { getGameScriptName } from "../game-script.js";
import { icon } from "../icons.js";
import { ensureNotesState, getNotesSpaceId } from "../notes-state.js";
import { checkGoogleLogin, getCloudState } from "../notes/notes-cloud.js";
import { profiles } from "../notes/notes-roster.js";
import { describeUnreadGames, renderUnreadNotice } from "../notes/notes-unread-notice.js";
import { renderPuzzleCard } from "../puzzle/puzzle-card.js";
import { bindInbox } from "../rooms/friends.js";
import { state } from "../state.js";
import { escapeHtml as html } from "../utils.js";
import { renderAccountEntry } from "./account.js";
import { countMarks } from "./codex.js";
import { getDisplayName, readProfile } from "./identity.js";
import { renderRow, setContent, showNotice } from "./layout.js";
import { PROFILE_SCREENS } from "./screens.js";
import { getSocial, isSocialOlderThan, onSocialChange, requestSocial } from "./social.js";

const ROWS = ["statistics", "achievements", "codex", "friends", "players", "backup", "storage"];
const RECENT_GAMES = 5;
// 从好友那一屏退回来时刚问过，不用再问。
const SOCIAL_FRESH_MS = 20_000;

// 右边写着现在是哪一种，按 <html data-theme> 显示其中一个（base.css），点一下换下一种（theme.js）。
const THEME_ROW = `<li><button type="button" class="me-row" data-theme-toggle>
  <span>外观<span class="visually-hidden">：</span></span>
  <span class="me-row-note">${[["system", "跟随系统"], ["light", "浅色"], ["dark", "深色"]].map(([choice, label]) =>
    `<span class="theme-toggle-text" data-theme-label="${choice}">${label}</span>`).join("")}</span>${icon("next")}
</button></li>`;

function renderPerson() {
  const name = getDisplayName();
  return `<span class="me-avatar" aria-hidden="true">${html(Array.from(name)[0])}</span>
    <div><h1>${html(name)}</h1><p>${html(readProfile().bio || "还没有填写个人签名")}</p></div>`;
}

function renderNumbers(games) {
  const hosted = games.filter((game) => game.mode === "storyteller").length;
  return [["对局笔记", games.length], ["玩家场次", games.length - hosted], ["说书场次", hosted]]
    .map(([label, count]) => `<div><dt>${label}</dt><dd>${count}</dd></div>`).join("");
}

function renderRecentGame(game) {
  const date = new Date(game.updatedAt);
  const scriptName = getGameScriptName(game, state.scripts);
  const about = [scriptName, `${game.playerCount} 人`, game.mode === "storyteller" ? "说书人" : "玩家"].filter(Boolean).join(" · ");
  return `<li><a class="me-row me-game" href="/notes?game=${encodeURIComponent(game.id)}" data-link>
    <span><strong>${html(game.title || scriptName || "未命名对局")}</strong><small>${html(about)}</small></span>
    <span class="me-row-note">${Number.isFinite(date.getTime()) ? date.toLocaleDateString("zh-CN") : ""}</span>${icon("next")}
  </a></li>`;
}

function renderRecent(games) {
  const recent = [...games].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, RECENT_GAMES);
  if (recent.length) {
    return `<ul class="me-list">${recent.map(renderRecentGame).join("")}
      ${renderRow({ label: "全部对局", href: "/notes", note: `${games.length} 局` })}</ul>`;
  }
  // 有读不到的对局时，上面已经说了，不能又写「还没有」。
  return describeUnreadGames() ? `<ul class="me-list">${renderRow({ label: "全部对局", href: "/notes" })}</ul>`
    : '<div class="me-empty"><p>还没有对局笔记</p><a class="me-button is-main" href="/notes?create=1" data-link>新建对局</a></div>';
}

const highlight = (text) => `<em>${text}</em>`;

/** 每一行右边写什么，{ 哪一屏: HTML }。 */
function describeRows() {
  const space = getNotesSpaceId();
  const notes = { friends: "登录后可用", backup: "导入或备份全部" };
  try {
    const { items, club } = refreshAchievements(space);
    const unlocked = items.filter((item) => item.unlocked).length;
    const fresh = items.filter((item) => item.isNew).length;
    notes.achievements = `${unlocked} / ${items.length}${fresh ? `，${highlight(`${fresh} 项新解锁`)}` : ""}`;
    const played = countMarks(club).get("玩过");
    notes.codex = played ? `玩过 ${played}` : "";
  } catch {
    // 成长档案读不出来，点进去会说。
  }
  try {
    const { length } = profiles(space);
    notes.players = length ? `${length} 位` : "";
  } catch {
    // 同上。
  }
  if (getCloudState().signedIn) {
    const links = getSocial()?.links || [];
    const count = (state) => links.filter((link) => link.state === state).length;
    notes.friends = count("received") ? highlight(`收到 ${count("received")} 个申请`) : count("friend") ? `${count("friend")} 位` : "";
  }
  return notes;
}

/** 返回 { update(), close() }。登录状态和玩家空间变了要重新画一遍，别的变化只更新有变的地方。 */
export function mountHome(app) {
  const { signedIn, configured } = getCloudState();
  const puzzle = renderPuzzleCard(getNotesSpaceId());
  app.innerHTML = `
    <section class="me me-home"${signedIn ? " data-friends-refresh" : ""}>
      <div class="me-about">
        <header class="me-person">
          <div class="me-who" data-part="person"></div>
          <a class="me-edit" href="/profile#edit" data-link data-sheet-trigger="profile-edit">编辑<span class="visually-hidden">资料</span></a>
        </header>
        <dl class="me-numbers" data-part="numbers"></dl>
        <p class="me-status" role="status" data-status></p>
        ${signedIn ? '<div data-room-inbox></div><p class="me-status" role="status" data-room-feedback></p>' : ""}
        <div class="me-account" data-part="account"></div>
        <div data-part="unread"></div>
      </div>
      <ul class="me-list me-rows">
        ${ROWS.map((id) => renderRow({ id, label: PROFILE_SCREENS.get(id), href: `/profile#${id}` })).join("")}
        ${THEME_ROW}
        ${renderRow({ label: "隐私政策", href: "/privacy" })}
        ${renderRow({ label: "使用条款", href: "/terms-of-service" })}
      </ul>
      <div class="me-more">
        ${puzzle && `<section aria-labelledby="mePuzzle"><h2 class="me-heading" id="mePuzzle">每日推理</h2>${puzzle}</section>`}
        <section aria-labelledby="meRecent"><h2 class="me-heading" id="meRecent">最近编辑</h2><div data-part="recent"></div></section>
      </div>
    </section>`;
  const home = app.querySelector(".me-home");
  const show = (part, html) => setContent(home.querySelector(`[data-part="${part}"]`), html);
  function update() {
    const { games } = ensureNotesState();
    show("person", renderPerson());
    show("numbers", renderNumbers(games));
    show("account", renderAccountEntry());
    show("unread", renderUnreadNotice());
    show("recent", renderRecent(games));
    const notes = describeRows();
    ROWS.forEach((id) => setContent(home.querySelector(`[data-note="${id}"]`), notes[id] || ""));
  }
  update();
  showNotice(home.querySelector("[data-status]"));
  if (!signedIn) {
    if (configured) checkGoogleLogin()?.then(() => { if (home.isConnected) update(); });
    return { update, close() {} };
  }
  bindInbox(home);
  // 只是顺便显示几位好友、有没有申请；问不到就等下一次。
  const loadSocial = () => { requestSocial("load").catch(() => {}); };
  const stopSocial = onSocialChange(update);
  home.addEventListener("friends-refresh", loadSocial);
  if (isSocialOlderThan(SOCIAL_FRESH_MS)) loadSocial();
  return { update, close: stopSocial };
}
