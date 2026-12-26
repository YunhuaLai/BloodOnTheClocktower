// 档案页显示完整管理面板，对局首页仅显示状态和入口。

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
  return `<p class="notes-cloud-message${tone}" role="status">${escapeHtml(cloud.message.text)}</p>`;
}

// Games the sync left alone: saved by a newer version of the app (or unreadable on this device). They
// are kept as they are on both sides until this page is refreshed or the app is updated.
function renderSkipped(cloud) {
  if (cloud.status === "error" || !cloud.skipped) {
    return "";
  }
  return `<p class="notes-cloud-message is-error" data-notes-cloud-skipped>有 ${cloud.skipped} 局对局由更新版本的应用保存（或本机读不出来），两边的原文都保留着。请刷新页面或更新应用后再同步这几局。</p>`;
}

function renderOwnershipChoices(cloud) {
  const guest = cloud.guestImport ? `
    <section class="notes-cloud-choice" aria-label="导入游客对局" data-notes-cloud-guest-import>
      <h3>导入游客对局？</h3>
      <p>本机有 ${escapeHtml(cloud.guestImport)} 局游客对局。导入会把副本保存到当前账号，并在联网后同步到云端。</p>
      <div class="notes-cloud-actions">
        <button type="button" class="primary-link" data-notes-action="cloud-skip-guest">仅留在游客空间</button>
        <button type="button" class="secondary-link" data-notes-action="cloud-import-guest">导入并同步</button>
      </div>
    </section>` : "";
  const unclaimed = cloud.unclaimed ? `
    <section class="notes-cloud-choice" aria-label="待认领的旧版对局" data-notes-cloud-unclaimed>
      <h3>待认领的旧版对局</h3>
      <p>有 ${escapeHtml(cloud.unclaimed)} 局对局来自旧版应用，原账号未知。确认这些对局属于你后，可认领到${cloud.signedIn ? "当前账号" : "游客空间"}。</p>
      <div class="notes-cloud-actions">
        <button type="button" class="secondary-link" data-notes-action="cloud-claim-unowned">${cloud.signedIn ? "认领并同步" : "认领到游客空间"}</button>
      </div>
    </section>` : "";
  return guest + unclaimed + renderLegacyCleanup(cloud.legacyCleanup);
}

// 升级前留下的笔记副本（迁移快照和旧键）：只有确认每一局都已经在当前空间时，才给出删除的入口。
function renderLegacyCleanup(cleanup) {
  if (!cleanup) return "";
  const keys = escapeHtml(cleanup.keys.join("、"));
  const copies = escapeHtml(cleanup.keys.length);
  const body = cleanup.ready
    ? `
      <h3>清理旧版副本</h3>
      <p>升级前的笔记在本机还留着 ${copies} 份副本（${keys}），里面的 ${escapeHtml(cleanup.games)} 局对局都已经在当前空间里。清理只删这些副本，当前空间的对局和档案不受影响。</p>
      <p>删除后无法恢复，这台设备上还没更新的旧版页面也将看不到这些对局。建议先备份全部。</p>
      <div class="notes-cloud-actions">
        <button type="button" class="primary-link" data-notes-action="export-all-games">备份全部</button>
        <button type="button" class="secondary-link danger" data-notes-action="clear-legacy-copies">清理旧副本</button>
      </div>`
    : cleanup.missing
      ? `
      <h3>旧版副本暂不清理</h3>
      <p>本机还留着 ${copies} 份旧版笔记副本（${keys}），其中 ${escapeHtml(cleanup.missing)} 局对局不在当前空间。删掉副本它们就没有了，所以先保留着。</p>
      <p>${cleanup.exportable
          ? "可以先导出这几局，再用下面「对局备份」里的「导入备份」加回当前空间，之后这里就能清理了。"
          : "有副本读不出来，先刷新页面或更新应用再看看。"}</p>
      ${cleanup.exportable
          ? `<div class="notes-cloud-actions">
        <button type="button" class="secondary-link" data-notes-action="export-legacy-copies">导出这 ${escapeHtml(cleanup.exportable)} 局</button>
      </div>`
          : ""}`
      : `
      <h3>旧版副本暂不清理</h3>
      <p>本机还留着 ${copies} 份旧版笔记副本（${keys}）。请先按提示处理本机存储，笔记安全保存后再来清理。</p>`;
  return `
    <section class="notes-cloud-choice" aria-label="旧版副本" data-notes-cloud-legacy-cleanup>${body}
    </section>`;
}

function renderConflicts(conflicts, disabled) {
  if (!conflicts?.length) return "";
  return `
    <section class="notes-cloud-items" aria-labelledby="notesCloudConflicts" data-notes-cloud-conflicts>
      <h3 id="notesCloudConflicts">待处理的同步冲突</h3>
      ${conflicts.map(({ id, title, localTitle, remoteTitle, localDeleted, remoteDeleted }) => {
        const local = localDeleted ? "已删除" : `「${localTitle || title}」的记录`;
        const remote = remoteDeleted ? "已删除" : `「${remoteTitle || title}」的记录`;
        const both = localDeleted || remoteDeleted
          ? "保留两份会维持原局的删除状态，并把有记录的一方保存为新对局。"
          : "保留两份会把其中一份保存为新的对局。";
        const gameId = escapeHtml(id);
        return `
          <div class="notes-cloud-choice" role="group" aria-label="${escapeHtml(title)}">
            <strong>${escapeHtml(title)}</strong>
            <p>本机 ${escapeHtml(local)} · 云端 ${escapeHtml(remote)}</p>
            <p>${both}</p>
            <div class="notes-cloud-actions">
              <button type="button" class="primary-link" data-notes-action="cloud-resolve-conflict" data-game-id="${gameId}" data-cloud-choice="both" ${disabled}>保留两份</button>
              <button type="button" class="secondary-link" data-notes-action="cloud-resolve-conflict" data-game-id="${gameId}" data-cloud-choice="local" ${disabled}>采用本机${localDeleted ? "删除" : "记录"}</button>
              <button type="button" class="secondary-link" data-notes-action="cloud-resolve-conflict" data-game-id="${gameId}" data-cloud-choice="cloud" ${disabled}>采用云端${remoteDeleted ? "删除" : "记录"}</button>
            </div>
          </div>`;
      }).join("")}
    </section>`;
}

function renderRecoverable(recoverable, disabled) {
  if (!recoverable?.length) return "";
  return `
    <section class="notes-cloud-items" aria-labelledby="notesCloudDeleted" data-notes-cloud-recoverable>
      <h3 id="notesCloudDeleted">最近删除</h3>
      ${recoverable.map(({ id, title, purgeAt }) => {
        const expires = formatSyncTime(purgeAt);
        return `
          <div class="notes-cloud-choice">
            <strong>${escapeHtml(title)}</strong>
            ${expires ? `<p>可恢复至 ${escapeHtml(expires)}</p>` : ""}
            <div class="notes-cloud-actions">
              <button type="button" class="secondary-link" data-notes-action="cloud-restore-game" data-game-id="${escapeHtml(id)}" aria-label="恢复${escapeHtml(title)}" ${disabled}>恢复对局</button>
            </div>
          </div>`;
      }).join("")}
    </section>`;
}

function syncStatus(cloud) {
  let status;
  if (cloud.status === "syncing") {
    status = "正在同步…";
  } else if (cloud.status === "offline") {
    status = "离线 · 当前账号的本机对局仍可编辑";
  } else if (cloud.status === "error") {
    status = cloud.error || "同步失败";
  } else if (cloud.lastSyncedAt) {
    status = `已同步 · ${formatSyncTime(cloud.lastSyncedAt)}`;
  } else {
    status = "尚未同步";
  }
  return status;
}

function renderSignedIn(cloud) {
  const status = syncStatus(cloud);
  const statusTone = cloud.status === "error" ? " is-error" : "";
  const disabled = cloud.status === "syncing" || cloud.status === "offline" ? "disabled" : "";
  const conflictIds = new Set(cloud.conflicts.map(({ id }) => id));
  const recoverable = cloud.recoverable.filter(({ id }) => !conflictIds.has(id));

  return `
    <div class="notes-cloud-head">
      <h2 id="notesCloudTitle">云同步</h2>
      <span class="notes-cloud-badge${cloud.status === "offline" ? "" : " is-on"}">${cloud.status === "offline" ? "离线" : "已开启"}</span>
    </div>
    <p class="notes-cloud-account">${escapeHtml(cloud.accountEmail || "已登录")}</p>
    <p class="notes-cloud-status${statusTone}" role="status">${escapeHtml(status)}</p>
    ${renderSkipped(cloud)}
    ${renderMessage(cloud)}
    <div class="notes-cloud-actions">
      <button type="button" class="secondary-link" data-notes-action="share-manage">管理分享链接</button>
      <button type="button" class="secondary-link" data-notes-action="sync-profiles">合并同步常用玩家</button>
      <button type="button" class="secondary-link" data-notes-action="cloud-sync-now" ${cloud.status === "syncing" ? "disabled" : ""}>立即同步</button>
    </div>
    ${renderOwnershipChoices(cloud)}
    ${renderConflicts(cloud.conflicts, disabled)}
    ${renderRecoverable(recoverable, disabled)}
    <div class="profile-signout"><button type="button" class="secondary-link" data-notes-action="cloud-sign-out">退出登录</button></div>
  `;
}

// 云端开没开 Google 要问过才知道，那时可能正在填邮箱：卡片里先留一个空位，问到了只填它，不重画输入框
//（重画会打断输入法，光标也会跑掉）。卡片每次重画之后也要调用。
export function showGoogleLogin(card) {
  const slot = card.querySelector("[data-google-login]");
  const { google, busy } = getCloudState();
  if (!slot || !google || slot.innerHTML) return;
  slot.innerHTML = `
    <span class="notes-cloud-or">或</span>
    <button type="button" class="secondary-link" data-notes-action="cloud-google" ${busy ? "disabled" : ""}>
      <img src="/assets/icons/google.svg" alt="" width="18" height="18">使用 Google 登录
    </button>
    <small>以前用邮箱登录过的，选同一个邮箱的 Google 账号，对局还在原来的账号里。</small>`;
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
            <button type="submit" class="primary-link" ${busy}>${cloud.busy === true ? "发送中…" : "发送登录邮件"}</button>
          </div>
        </form>
        <div class="notes-cloud-google" data-google-login></div>
      `;

  return `
    <div class="notes-cloud-head">
      <h2 id="notesCloudTitle">云同步</h2>
      <span class="notes-cloud-badge">未登录</span>
    </div>
    <p class="notes-cloud-lead">当前使用游客空间，对局只保存在本机。登录后会进入该账号的空间，同步该账号的对局。</p>
    ${form}
    ${renderMessage(cloud)}
    ${renderOwnershipChoices(cloud)}
    <p class="notes-cloud-legal">登录前可以先看：<a href="/privacy" data-link>隐私政策</a><a href="/terms-of-service" data-link>使用条款</a></p>
  `;
}

function renderCloudPanelInner(cloud = getCloudState()) {
  if (!cloud.configured) {
    return `<h2 id="notesCloudTitle">旧版对局</h2>${renderMessage(cloud)}${renderOwnershipChoices(cloud)}`;
  }
  return cloud.signedIn ? renderSignedIn(cloud) : renderSignedOut(cloud);
}

function renderSummaryContent(cloud) {
  const pending = cloud.conflicts.length || cloud.unclaimed || cloud.guestImport || cloud.skipped ||
    cloud.legacyCleanup || cloud.message?.tone === "error";
  const status = cloud.signedIn ? syncStatus(cloud) : "游客模式 · 仅存本机";
  return `<span role="status" class="notes-cloud-status${pending || cloud.status === "error" ? " is-error" : ""}">${escapeHtml(status)}${pending ? " · 有待处理事项" : ""}</span>
    ${cloud.configured && !cloud.signedIn ? '<a href="/profile?return=%2Fnotes#account" data-link data-keyboard>登录并同步</a>' : ""}
    <a href="/profile" data-link>我的档案 ›</a>`;
}

export function renderCloudSummary() {
  return `<div class="notes-cloud-summary" data-cloud-panel data-summary>${renderSummaryContent(getCloudState())}</div>`;
}

export function renderCloudPanel() {
  const cloud = getCloudState();
  if (!cloud.configured && !cloud.unclaimed && !cloud.legacyCleanup) {
    return "";
  }
  return `
    <section class="notes-cloud" data-cloud-panel aria-labelledby="notesCloudTitle">
      ${renderCloudPanelInner(cloud)}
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
  panel.innerHTML = panel.hasAttribute?.("data-summary") ? renderSummaryContent(getCloudState()) : renderCloudPanelInner();
  showGoogleLogin(panel);
  if (focusedField) {
    const input = panel.querySelector(`[data-cloud-field="${focusedField}"]`);
    if (input && !input.disabled) {
      input.focus();
    }
  }
  return true;
}
