import {club} from "./club.js";
import { ensureNotesState, getNotesSpaceId, onNotesSpaceChange, onNotesUnreadChange } from "../notes-state.js";
import { setLoginReturn } from "../google-login.js";
import { checkGoogleLogin, getCloudState, onCloudChange } from "../notes/notes-cloud.js";
import { mountSocial } from "./profile-social.js";
import { renderCloudPanel, showGoogleLogin } from "../notes/notes-cloud-render.js";
import { handleNotesImportFile } from "../notes-actions.js";
import { mountStorageUsage } from "../notes/notes-storage-usage.js";
import { describeUnreadGames, renderUnreadNotice } from "../notes/notes-unread-notice.js";
import { escapeHtml as html } from "../utils.js";
import { releaseKeyboard } from "../keyboard-proxy.js";

function readProfile(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return { name: String(value?.name || ""), bio: String(value?.bio || "") };
  } catch {
    return { name: "", bio: "" };
  }
}

function recentGame(game) {
  const date = new Date(game.updatedAt);
  const stamp = Number.isFinite(date.getTime()) ? date.toLocaleDateString("zh-CN") : "";
  return `<a class="profile-game" data-link href="/notes?game=${encodeURIComponent(game.id)}">
    <span><strong>${html(game.title || game.scriptName || "未命名对局")}</strong>
    <small>${html(game.scriptName)} · ${html(game.playerCount)} 人 · ${game.mode === "storyteller" ? "说书人" : "玩家"}</small></span>
    <small>${stamp}　›</small></a>`;
}

// 登录 / 云同步的唯一入口在档案页顶部（#account）。对局、组队、分享、好友里的「登录」都跳到这里，
// 没登录时直接把光标放进邮箱框（点按时叫出的键盘也交给它，见 keyboard-proxy.js）。
function showAccount(app) {
  const account = app.querySelector("#account");
  if (account) {
    account.scrollIntoView({ block: "start" });
    account.querySelector("[data-cloud-field]")?.focus({ preventScroll: true });
  }
  releaseKeyboard();
}

// /profile?return=<站内路径>：从别处来登录的，登录后回到那里。只认本站路径（以单个 / 开头、解析后仍是本站）。
export function readReturnPath(search, origin) {
  const value = new URLSearchParams(search).get("return") || "";
  if (!/^\/(?![/\\])/.test(value) || /[\s\u0000-\u001f]/.test(value)) return "";
  try {
    const url = new URL(value, origin);
    return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : "";
  } catch {
    return "";
  }
}

export function mountProfile(app) {
  const wantsAccount = window.location.hash === "#account";
  const wantsAchievements = window.location.hash === "#achievements";
  let returnTo = getCloudState().signedIn ? "" : readReturnPath(window.location.search, window.location.origin);
  // 地址只留 /profile：之后刷新不会再跳到登录卡片，也不会带着旧的返回地址。
  if (wantsAccount || wantsAchievements || window.location.search) window.history.replaceState({}, "", "/profile");
  setLoginReturn(returnTo); // 去 Google 登录会离开这一页，回来时要知道
  let currentKey;
  let clubView;
  let storageView;
  let online;
  let lastAccountMarkup;
  function draw() {
    const key = "player-profile:v1:" + (getNotesSpaceId() || "guest");
    const games = ensureNotesState().games;
    const hosted = games.filter(game => game.mode === "storyteller").length;
    const recent = [...games].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 5);
    const cloud = getCloudState();
    const { signedIn, configured } = cloud;
    // 登录成功就回去；「导入游客对局？」要先在这里选好再回去。旧版对局的认领随时可以回来做，不挡着。
    // 换掉当前这条历史记录（router.js 听 popstate），返回键不会再回到「我的」页。
    if (returnTo && signedIn && !cloud.guestImport) {
      const target = returnTo;
      returnTo = "";
      setLoginReturn("");
      setTimeout(() => {
        if (window.location.pathname !== "/profile") return;
        window.history.replaceState({}, "", target);
        window.dispatchEvent(new Event("popstate"));
      });
    }
    const remount = currentKey !== key || online !== signedIn;
    if (remount) {
      online = signedIn;
      if (!signedIn && configured) {
        checkGoogleLogin()?.then(() => {
          const card = app.querySelector(".profile-account");
          if (card) showGoogleLogin(card);
        });
      }
      lastAccountMarkup = undefined;
      currentKey = key;
      const profile = readProfile(key);
      const name = profile.name || (getNotesSpaceId() ? "钟楼玩家" : "游客");
      app.innerHTML = `<section class="profile">
        <p class="eyebrow">我的档案</p>
        <div class="profile-card">
          <div class="profile-row">
            <span class="profile-avatar" aria-hidden="true">${html(Array.from(name)[0])}</span>
            <div><h1>${html(name)}</h1><p>${html(profile.bio || "还没有填写个人签名")}</p></div>
          </div>
          <details><summary>编辑资料</summary>
            <form>
              <label>昵称<input name="nickname" maxlength="20" required value="${html(name)}"></label>
              <label>个人签名<input name="bio" maxlength="80" value="${html(profile.bio)}" placeholder="写一句你的开场白"></label>
              <small>${signedIn ? "保存后昵称和签名将同步到账号，好友和申请双方可见。对局笔记不会分享。" : "资料仅保存在此浏览器，按账号和游客空间分别保存。"}</small>
              <div class="profile-row"><button class="primary-link">保存</button><button type="button" class="secondary-link">取消</button></div>
              <span role="alert"></span>
            </form>
          </details>
          <div class="profile-stats"></div>
          <button class="secondary-link profile-details" data-notes-action="statistics">详细统计</button>
        </div>
        <div class="profile-account" id="account"></div>
        <section class="profile-card profile-friends">
          <div class="profile-row"><h2>好友</h2>${signedIn ? '<button class="secondary-link" data-social="load">刷新</button>' : ""}</div>
          <p role="status"></p>
          ${signedIn ? `<div data-room-inbox></div><p data-room-feedback role="status"></p>
            <small>最近 90 秒内打开本站并保持页面可见，即向好友显示在线。说书人可在「多人房间」邀请好友。</small>` : ""}
          <div class="friends-list">${signedIn ? "" : "<p>登录后可使用好友码添加好友、管理申请。</p>"}</div>
          ${!signedIn && configured ? '<button class="primary-link" data-login-jump>登录并添加好友</button>' : ""}
        </section>
        <section class="profile-card"><div class="profile-row"><h2>最近编辑</h2><a href="/notes" data-link>全部对局 ›</a></div>
          <div data-unread-slot></div>
          <div class="profile-list"></div>
        </section>
        <section class="profile-card">
          <h2>对局备份</h2>
          <p>导入 JSON 备份会添加对局，保留原有记录；和本机内容相同的对局会跳过。文件上限为 20 MB。</p>
          <div class="profile-backup">
            <button class="secondary-link" data-notes-action="import-games">导入备份</button>
            <button class="secondary-link" data-notes-action="export-all-games">备份全部</button>
            <input type="file" accept=".json,application/json" data-notes-import hidden>
          </div>
        </section>
        <section class="profile-card"><h2>本机存储</h2><div data-storage-usage></div></section>
        <section class="profile-card" data-club></section>
      </section>`;
      clubView = club(app.querySelector("[data-club]"), getNotesSpaceId(), games);
      storageView = mountStorageUsage(app.querySelector("[data-storage-usage]"));
      const picker = app.querySelector("[data-notes-import]");
      picker.onchange = () => handleNotesImportFile(picker, () => {
        if (picker.isConnected) draw();
      });
      const form = app.querySelector("form");
      const login = app.querySelector("[data-login-jump]");
      if (login) login.onclick = () => showAccount(app);
      const saveOnline = signedIn && mountSocial(app.querySelector(".profile-friends"), form, key, (name, bio) => {
        app.querySelector(".profile-avatar").textContent = Array.from(name)[0];
        app.querySelector(".profile h1").textContent = name;
        app.querySelector(".profile h1 + p").textContent = bio || "还没有填写个人签名";
      });
      form.querySelector('[type="button"]').onclick = () => {
        form.reset();
        form.closest("details").open = false;
        form.closest("details").querySelector("summary").focus();
      };
      form.onsubmit = event => {
        event.preventDefault();
        if (currentKey !== key) return;
        const name = form.elements.nickname.value.trim();
        const bio = form.elements.bio.value.trim();
        const alert = form.querySelector('[role="alert"]');
        if (!name) {
          alert.textContent = "请填写昵称";
          return;
        }
        if (saveOnline) return saveOnline(name, bio);
        try {
          localStorage.setItem(key, JSON.stringify({ name, bio }));
        } catch {
          alert.textContent = "无法保存，请检查浏览器存储空间或权限。";
          return;
        }
        currentKey = null;
        draw();
        app.querySelector("summary").focus();
      };
    }
    if (!remount) {
      clubView?.update(games);
      storageView?.refresh();
    }
    app.querySelector(".profile-stats").innerHTML = `
      <span><b>${games.length}</b>对局笔记</span><span><b>${games.length - hosted}</b>玩家场次</span><span><b>${hosted}</b>说书场次</span>`;
    app.querySelector("[data-unread-slot]").innerHTML = renderUnreadNotice();
    app.querySelector(".profile-list").innerHTML = recent.length ? recent.map(recentGame).join("") : describeUnreadGames() ? "" :
      '<div class="profile-empty"><p>还没有对局笔记</p><a class="primary-link" href="/notes?create=1" data-link>新建对局</a></div>';
    app.querySelector('[data-notes-action="export-all-games"]').disabled = !games.length;
    const account = app.querySelector(".profile-account");
    const markup = renderCloudPanel() ||
      '<section class="profile-card"><h2>游客空间</h2><p>对局仅保存在本机</p></section>';
    if (lastAccountMarkup === markup) return;
    lastAccountMarkup = markup;
    const focused = document.activeElement?.dataset?.cloudField;
    account.innerHTML = markup;
    showGoogleLogin(account);
    const field = focused && account.querySelector("[data-cloud-field]");
    if (field) {
      field.focus({ preventScroll: true });
      // 新的输入框光标在最前面，接着打的字会插到前头。邮箱框不能用 setSelectionRange，重新填一次光标就到末尾。
      const typed = field.value;
      field.value = "";
      field.value = typed;
    }
  }
  draw();
  if (wantsAccount) showAccount(app);
  // /profile#achievements（对局页「解锁成就」提示里的「查看」）：展开全部成就并滚到成就墙。
  else if (wantsAchievements) clubView?.reveal();
  const stopCloud = onCloudChange(draw);
  const stopSpace = onNotesSpaceChange(draw);
  const stopUnread = onNotesUnreadChange(draw);
  return () => { stopCloud(); stopSpace(); stopUnread(); setLoginReturn(""); };
}
