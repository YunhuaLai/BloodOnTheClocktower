// 对局房间首页的「云同步」卡片。状态变化时只换掉卡片里面（refreshCloudPanel），不重画整页。

import { escapeHtml } from "../utils.js";
import { getCloudState } from "./notes-cloud.js";

function formatSyncTime(value) {
  const time = Date.parse(value || "");
  if (!Number.isFinite(time)) {
    return "";
  }
  const date = new Date(time);
  const today = new Date();
  const clock = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) {
    return `今天 ${clock}`;
  }
  return `${date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })} ${clock}`;
}

function renderMessage(cloud) {
  if (!cloud.message?.text) {
    return "";
  }
  const tone = cloud.message.tone === "error" ? " is-error" : "";
  return `<p class="notes-cloud-message${tone}">${escapeHtml(cloud.message.text)}</p>`;
}

// Games the sync left alone: saved by a newer version of the app (or unreadable on this device). They
// are kept as they are on both sides until this page is refreshed or the app is updated.
function renderSkipped(cloud) {
  if (cloud.status === "error" || !cloud.skipped) {
    return "";
  }
  return `<p class="notes-cloud-message is-error" data-notes-cloud-skipped>有 ${cloud.skipped} 局对局由更新版本的应用保存（或本机读不出来），没有同步，两边的原文都保留着。请刷新页面或更新应用后再同步这几局；其他对局已正常同步。</p>`;
}

function renderSignedIn(cloud) {
  let status;
  if (cloud.status === "syncing") {
    status = "正在同步…";
  } else if (cloud.status === "error") {
    status = cloud.error || "同步失败";
  } else if (cloud.lastSyncedAt) {
    status = `已同步 · ${formatSyncTime(cloud.lastSyncedAt)}`;
  } else {
    status = "尚未同步";
  }
  const statusTone = cloud.status === "error" ? " is-error" : "";

  return `
    <div class="notes-cloud-head">
      <h2 id="notesCloudTitle">云同步</h2>
      <span class="notes-cloud-badge is-on">已开启</span>
    </div>
    <p class="notes-cloud-account">${escapeHtml(cloud.accountEmail || "已登录")}</p>
    <p class="notes-cloud-status${statusTone}">${escapeHtml(status)}</p>
    ${renderSkipped(cloud)}
    ${renderMessage(cloud)}
    <div class="notes-cloud-actions">
      <button type="button" class="secondary-link" data-notes-action="cloud-sync-now" ${cloud.status === "syncing" ? "disabled" : ""}>立即同步</button>
      <button type="button" class="secondary-link" data-notes-action="cloud-sign-out">退出登录</button>
    </div>
  `;
}

function renderSignedOut(cloud) {
  const busy = cloud.busy ? "disabled" : "";
  const form =
    cloud.step === "code"
      ? `
        <form class="notes-cloud-form" data-cloud-form="verify" novalidate>
          <label class="note-field">
            <span>验证码</span>
            <input
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="10"
              placeholder="邮件里的数字（没有就点邮件里的链接）"
              value="${escapeHtml(cloud.code)}"
              data-cloud-field="code"
            />
          </label>
          <div class="notes-cloud-actions">
            <button type="submit" class="primary-link" ${busy}>${cloud.busy ? "登录中…" : "登录"}</button>
            <button type="button" class="secondary-link" data-notes-action="cloud-change-email" ${busy}>换个邮箱</button>
            <button type="button" class="secondary-link" data-notes-action="cloud-send-code" ${busy}>重新发送</button>
          </div>
        </form>
      `
      : `
        <form class="notes-cloud-form" data-cloud-form="send" novalidate>
          <label class="note-field">
            <span>邮箱</span>
            <input
              type="email"
              autocomplete="email"
              autocapitalize="off"
              spellcheck="false"
              placeholder="you@example.com"
              value="${escapeHtml(cloud.email)}"
              data-cloud-field="email"
            />
          </label>
          <div class="notes-cloud-actions">
            <button type="submit" class="primary-link" ${busy}>${cloud.busy ? "发送中…" : "发送登录邮件"}</button>
          </div>
        </form>
      `;

  return `
    <div class="notes-cloud-head">
      <h2 id="notesCloudTitle">云同步</h2>
      <span class="notes-cloud-badge">未登录</span>
    </div>
    <p class="notes-cloud-lead">用邮箱登录后，对局会自动保存到云端，并在手机、电脑之间同步。不登录也能照常使用，对局只存在本机。</p>
    ${form}
    ${renderMessage(cloud)}
  `;
}

function renderCloudPanelInner() {
  const cloud = getCloudState();
  return cloud.signedIn ? renderSignedIn(cloud) : renderSignedOut(cloud);
}

export function renderCloudPanel() {
  if (!getCloudState().configured) {
    return "";
  }
  return `
    <section class="notes-cloud" data-cloud-panel aria-labelledby="notesCloudTitle">
      ${renderCloudPanelInner()}
    </section>
  `;
}

// Redraws the card in place, keeping focus in its text field if it had it.
export function refreshCloudPanel() {
  const panel = document.querySelector?.("[data-cloud-panel]");
  if (!panel) {
    return false;
  }
  const focusedField = document.activeElement?.closest?.("[data-cloud-field]")?.dataset.cloudField || "";
  panel.innerHTML = renderCloudPanelInner();
  if (focusedField) {
    const input = panel.querySelector(`[data-cloud-field="${focusedField}"]`);
    if (input && !input.disabled) {
      input.focus();
    }
  }
  return true;
}
