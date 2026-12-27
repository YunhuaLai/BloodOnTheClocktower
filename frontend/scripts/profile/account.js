// 账号和同步。内容由 notes/notes-cloud-render.js 写，这里管它什么时候重画，和主页上通到这里的那一块。
import { leavingText } from "../account-leaving.js";
import { icon } from "../icons.js";
import { checkGoogleLogin, getCloudState } from "../notes/notes-cloud.js";
import { hasPendingItems, renderCloudMessage, renderCloudPanel, showGoogleLogin, syncStatus } from "../notes/notes-cloud-render.js";
import { escapeHtml as html } from "../utils.js";
import { renderScreenHead, setContent } from "./layout.js";

const PENDING = '<em>有待处理事项</em>';

/** 主页上的那一块：没登录时能从这里登录，登录后是同步得怎么样。别的都在账号这一屏里做。 */
export function renderAccountEntry() {
  const cloud = getCloudState();
  const pending = hasPendingItems(cloud);
  if (cloud.signedIn) {
    const status = [syncStatus(cloud), cloud.leavingAt && leavingText(cloud.leavingAt)].filter(Boolean).map(html);
    return `<a class="me-account-link" href="/profile#account" data-link>
      <span><strong>${html(cloud.accountEmail || "已登录")}</strong><small>${[...status, pending && PENDING].filter(Boolean).join(" · ")}</small></span>${icon("next")}
    </a>`;
  }
  const pendingLink = pending ? `<a class="me-account-link" href="/profile#account" data-link><span>${PENDING}</span>${icon("next")}</a>` : "";
  if (!cloud.configured) return pendingLink || "<p>对局仅保存在本机</p>";
  return `
    <p>当前使用游客空间，对局只保存在本机。登录后会进入该账号的空间，同步该账号的对局。</p>
    ${renderCloudMessage(cloud)}
    <div class="me-buttons">
      <a class="me-button is-main" href="/profile#account" data-link data-keyboard>用邮箱登录</a>
      ${cloud.google ? `<button type="button" class="me-button" data-notes-action="cloud-google" ${cloud.busy ? "disabled" : ""}>用 Google 登录</button>` : ""}
    </div>
    ${cloud.google ? "<small>以前用邮箱登录过的，选同一个邮箱的 Google 账号，对局还在原来的账号里。</small>" : ""}
    ${pendingLink}`;
}

export function mountAccount(app) {
  // 类名 profile-account：router.js 按它把邮箱、验证码和勾选交给 notes-cloud.js。
  app.innerHTML = `<section class="me">${renderScreenHead("account")}<div class="profile-account"></div></section>`;
  const panel = app.querySelector(".profile-account");
  const { signedIn, configured } = getCloudState();
  let deleting = false; // 「删除账号」的说明画出来了没有
  const getForm = () => panel.querySelector("[data-cloud-form]")?.dataset.cloudForm;
  function update() {
    const form = getForm();
    const { activeElement } = document;
    // 正在用这张表单。按的是按钮的话，它一不能点，焦点就掉到页面上了。
    const isFilling = panel.contains(activeElement) || activeElement === document.body;
    if (!setContent(panel, renderCloudPanel() || '<h2 class="me-heading">游客空间</h2><p class="me-text">对局仅保存在本机</p>')) return;
    showGoogleLogin(panel);
    // 邮件发出去了，或者要换个邮箱：接着填新出来的那一格。
    if (form && getForm() && form !== getForm() && isFilling) {
      panel.querySelector("[data-cloud-form] [data-cloud-field]").focus({ preventScroll: true });
    }
    // 说明在按钮下面，按钮在这一屏的最底下：不滚过去就像没有反应。
    const deletion = panel.querySelector("[data-account-deletion]");
    const isReady = Boolean(deletion?.querySelector("[data-cloud-field]"));
    if (deletion && !deleting) deletion.scrollIntoView({ block: isReady ? "start" : "nearest" });
    deleting = isReady;
  }
  update();
  if (!signedIn && configured) checkGoogleLogin()?.then(() => { if (panel.isConnected) showGoogleLogin(panel); });
  return { update, close() {} };
}
