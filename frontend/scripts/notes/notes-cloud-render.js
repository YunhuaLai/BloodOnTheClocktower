// 「账号和同步」（/profile#account）里是全部要管的事，样式在 profile.css；对局首页只有一行状态和入口。

import { leavingDay, leavingText } from "../account-leaving.js";
import { icon } from "../icons.js";
import { escapeHtml } from "../utils.js";
import { isWeChat } from "../wechat.js";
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

/** 登录、同步、删除账号之后说的那句话。「我的」主页上也写。 */
export function renderCloudMessage(cloud) {
  if (!cloud.message?.text) {
    return "";
  }
  const tone = cloud.message.tone === "error" ? " is-error" : "";
  return `<p class="account-message${tone}" role="status">${escapeHtml(cloud.message.text)}</p>`;
}

// Games the sync left alone: saved by a newer version of the app (or unreadable on this device). They
// are kept as they are on both sides until this page is refreshed or the app is updated.
function renderSkipped(cloud) {
  if (cloud.status === "error" || !cloud.skipped) {
    return "";
  }
  return `<p class="account-message is-error" data-notes-cloud-skipped>有 ${cloud.skipped} 局对局由更新版本的应用保存（或本机读不出来），两边的原文都保留着。请刷新页面或更新应用后再同步这几局。</p>`;
}

function renderOwnershipChoices(cloud) {
  const guest = cloud.guestImport ? `
    <section class="account-item" aria-label="导入游客对局" data-notes-cloud-guest-import>
      <h2>导入游客对局？</h2>
      <p>本机有 ${escapeHtml(cloud.guestImport)} 局游客对局。导入会把副本保存到当前账号，并在联网后同步到云端。</p>
      <div class="me-buttons">
        <button type="button" class="me-button is-main" data-notes-action="cloud-skip-guest">仅留在游客空间</button>
        <button type="button" class="me-button" data-notes-action="cloud-import-guest">导入并同步</button>
      </div>
    </section>` : "";
  const unclaimed = cloud.unclaimed ? `
    <section class="account-item" aria-label="待认领的旧版对局" data-notes-cloud-unclaimed>
      <h2>待认领的旧版对局</h2>
      <p>有 ${escapeHtml(cloud.unclaimed)} 局对局来自旧版应用，原账号未知。确认这些对局属于你后，可认领到${cloud.signedIn ? "当前账号" : "游客空间"}。</p>
      <div class="me-buttons">
        <button type="button" class="me-button" data-notes-action="cloud-claim-unowned">${cloud.signedIn ? "认领并同步" : "认领到游客空间"}</button>
      </div>
    </section>` : "";
  return renderLeftover(cloud) + guest + unclaimed + renderLegacyCleanup(cloud.legacyCleanup);
}

// 已经删掉的账号留在这台设备上的对局。
function renderLeftover({ leftover, settling, signedIn }) {
  if (!leftover) return "";
  const disabled = settling ? "disabled" : "";
  return `
    <section class="account-item" aria-label="已删除账号的对局" data-notes-cloud-leftover>
      <h2>已删除账号的对局怎么处理？</h2>
      <p>这台设备上还有那个账号的 ${escapeHtml(leftover)} 局对局，云端已经没有了。选好之前会一直留着，但打不开。</p>
      <div class="me-buttons">
        <button type="button" class="me-button is-main" data-notes-action="leftover-keep" ${disabled}>${signedIn ? "搬到当前账号并同步" : "搬到游客空间"}</button>
        <button type="button" class="me-button is-danger" data-notes-action="leftover-drop" ${disabled}>从本机删除</button>
      </div>
    </section>`;
}

// 升级前留下的笔记副本（迁移快照和旧键）：只有确认每一局都已经在当前空间时，才给出删除的入口。
function renderLegacyCleanup(cleanup) {
  if (!cleanup) return "";
  const keys = escapeHtml(cleanup.keys.join("、"));
  const copies = escapeHtml(cleanup.keys.length);
  const body = cleanup.ready
    ? `
      <h2>清理旧版副本</h2>
      <p>升级前的笔记在本机还留着 ${copies} 份副本（${keys}），里面的 ${escapeHtml(cleanup.games)} 局对局都已经在当前空间里。清理只删这些副本，当前空间的对局和档案不受影响。</p>
      <p>删除后无法恢复，这台设备上还没更新的旧版页面也将看不到这些对局。建议先备份全部。</p>
      <div class="me-buttons">
        <button type="button" class="me-button is-main" data-notes-action="export-all-games">备份全部</button>
        <button type="button" class="me-button is-danger" data-notes-action="clear-legacy-copies">清理旧副本</button>
      </div>`
    : cleanup.missing
      ? `
      <h2>旧版副本暂不清理</h2>
      <p>本机还留着 ${copies} 份旧版笔记副本（${keys}），其中 ${escapeHtml(cleanup.missing)} 局对局不在当前空间。删掉副本它们就没有了，所以先保留着。</p>
      <p>${cleanup.exportable
          ? isWeChat()
            ? "可以先导出这几局（复制成文字），再粘贴到「我的」页的「对局备份」里，加回当前空间，之后这里就能清理了。"
            : "可以先导出这几局，再用「我的」页「对局备份」里的「导入备份」加回当前空间，之后这里就能清理了。"
          : "有副本读不出来，先刷新页面或更新应用再看看。"}</p>
      ${cleanup.exportable
          ? `<div class="me-buttons">
        <button type="button" class="me-button" data-notes-action="export-legacy-copies">导出这 ${escapeHtml(cleanup.exportable)} 局</button>
      </div>`
          : ""}`
      : `
      <h2>旧版副本暂不清理</h2>
      <p>本机还留着 ${copies} 份旧版笔记副本（${keys}）。请先按提示处理本机存储，笔记安全保存后再来清理。</p>`;
  return `
    <section class="account-item" aria-label="旧版副本" data-notes-cloud-legacy-cleanup>${body}
    </section>`;
}

function renderConflicts(conflicts, disabled) {
  if (!conflicts?.length) return "";
  return `
    <section aria-labelledby="notesCloudConflicts" data-notes-cloud-conflicts>
      <h2 class="me-heading" id="notesCloudConflicts">待处理的同步冲突 <span>${conflicts.length}</span></h2>
      ${conflicts.map(({ id, title, localTitle, remoteTitle, localDeleted, remoteDeleted }) => {
        const local = localDeleted ? "已删除" : `「${localTitle || title}」的记录`;
        const remote = remoteDeleted ? "已删除" : `「${remoteTitle || title}」的记录`;
        const both = localDeleted || remoteDeleted
          ? "保留两份会维持原局的删除状态，并把有记录的一方保存为新对局。"
          : "保留两份会把其中一份保存为新的对局。";
        const gameId = escapeHtml(id);
        return `
          <div class="account-item" role="group" aria-label="${escapeHtml(title)}">
            <strong>${escapeHtml(title)}</strong>
            <p>本机 ${escapeHtml(local)} · 云端 ${escapeHtml(remote)}</p>
            <p>${both}</p>
            <div class="me-buttons">
              <button type="button" class="me-button is-main" data-notes-action="cloud-resolve-conflict" data-game-id="${gameId}" data-cloud-choice="both" ${disabled}>保留两份</button>
              <button type="button" class="me-button" data-notes-action="cloud-resolve-conflict" data-game-id="${gameId}" data-cloud-choice="local" ${disabled}>采用本机${localDeleted ? "删除" : "记录"}</button>
              <button type="button" class="me-button" data-notes-action="cloud-resolve-conflict" data-game-id="${gameId}" data-cloud-choice="cloud" ${disabled}>采用云端${remoteDeleted ? "删除" : "记录"}</button>
            </div>
          </div>`;
      }).join("")}
    </section>`;
}

function renderRecoverable(recoverable, disabled) {
  if (!recoverable?.length) return "";
  return `
    <section aria-labelledby="notesCloudDeleted" data-notes-cloud-recoverable>
      <h2 class="me-heading" id="notesCloudDeleted">最近删除 <span>${recoverable.length}</span></h2>
      <ul class="me-people">${recoverable.map(({ id, title, purgeAt }) => {
        const expires = formatSyncTime(purgeAt);
        return `
        <li class="me-person-row">
          <div><strong>${escapeHtml(title)}</strong>${expires ? `<small>可恢复至 ${escapeHtml(expires)}</small>` : ""}</div>
          <button type="button" class="me-button" data-notes-action="cloud-restore-game" data-game-id="${escapeHtml(id)}" aria-label="恢复${escapeHtml(title)}" ${disabled}>恢复</button>
        </li>`;
      }).join("")}</ul>
    </section>`;
}

/** 同步得怎么样，一句话。 */
export function syncStatus(cloud) {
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

// 「删除账号」的确认：先写清楚哪天删、谁会看到、什么会消失，再让用户勾选、点申请。
function renderDeletion(cloud) {
  const { deletion } = cloud;
  if (!deletion) return "";
  if (deletion.busy === "loading") {
    return `
    <section class="account-item" aria-label="删除账号" data-account-deletion>
      <h2>删除账号</h2>
      <p role="status">正在查看云端有哪些数据…</p>
      <div class="me-buttons"><button type="button" class="me-button" data-notes-action="account-delete-close">取消</button></div>
    </section>`;
  }
  const { until, games = 0, shares = 0, friends = 0, teams = 0, crews = 0 } = deletion.counts;
  const day = leavingDay(until);
  const items = [
    `云端的 ${games} 局对局${shares ? `、${shares} 个分享链接` : ""}和常用玩家档案`,
    `好友码${friends ? `、${friends} 位好友` : ""}，组队的报名、消息和战绩，包括你当说书人时给小队记的胜负和复盘`,
    teams && `你发起的 ${teams} 个小队，里面有别人，到那天还没结束。<strong>小队会直接消失</strong>，可以先在<a href="/teams?mine" data-link>我的小队</a>里转让房主`,
    crews && `你当队长的 ${crews} 支车队，队员那边也会消失`,
  ].filter(Boolean);
  const disabled = deletion.busy ? "disabled" : "";
  return `
    <section class="account-item" aria-label="删除账号" data-account-deletion>
      <h2>删除账号？</h2>
      <p>不会马上删除。账号保留到 <strong>${day}</strong>，在那之前一切照常，随时可以在这里撤销。</p>
      <p>不会发通知，但你的好友，还有同一个小队、车队和房间里的人，会看到你的账号哪天删除。</p>
      <p>到期后，下面这些会从云端永久删除：</p>
      <ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>
      <p>设备上的对局不会跟着删，到期后再选留下还是删掉。以后用同一个邮箱登录，会是一个空的新账号。</p>
      <div class="me-buttons">
        <button type="button" class="me-button" data-notes-action="export-all-games" ${disabled}>先备份全部</button>
      </div>
      <label class="account-agree">
        <input type="checkbox" data-cloud-field="agree" ${deletion.agreed ? "checked" : ""} ${disabled}>
        <span>我知道到期后无法恢复</span>
      </label>
      ${deletion.error ? `<p class="is-error" role="alert">${escapeHtml(deletion.error)}</p>` : ""}
      <div class="me-buttons">
        <button type="button" class="me-button" data-notes-action="account-delete-close" ${disabled}>取消</button>
        <button type="button" class="me-button is-danger" data-notes-action="account-delete-confirm" ${disabled}>${deletion.busy ? "正在申请…" : "申请删除"}</button>
      </div>
    </section>`;
}

// 申请过了，还在冷静期里。
function renderLeaving({ leavingAt, restoring }) {
  if (!leavingAt) return "";
  return `
    <section class="account-item" aria-label="账号将要删除" data-account-leaving>
      <h2>${leavingText(leavingAt)}</h2>
      <p>在那之前一切照常，随时可以撤销。好友、队友和同房间的人看得到这个日期。到期后云端的数据永久删除，设备上的对局会留下。</p>
      <div class="me-buttons">
        <button type="button" class="me-button is-main" data-notes-action="account-delete-cancel" ${restoring ? "disabled" : ""}>${restoring ? "正在撤销…" : "撤销删除"}</button>
      </div>
    </section>`;
}

const renderAction = (action, label) =>
  `<li><button type="button" class="me-row" data-notes-action="${action}"><span>${label}</span>${icon("next")}</button></li>`;
const renderLink = (href, label) => `<li><a class="me-row" href="${href}" data-link><span>${label}</span>${icon("next")}</a></li>`;

function renderSignedIn(cloud) {
  const isSyncing = cloud.status === "syncing";
  const disabled = isSyncing || cloud.status === "offline" ? "disabled" : "";
  const conflictIds = new Set(cloud.conflicts.map(({ id }) => id));
  const recoverable = cloud.recoverable.filter(({ id }) => !conflictIds.has(id));

  return `
    <div class="account-state">
      <div>
        <p class="account-email">${escapeHtml(cloud.accountEmail || "已登录")}</p>
        <p class="account-status${cloud.status === "error" ? " is-error" : ""}" role="status">${escapeHtml(syncStatus(cloud))}</p>
      </div>
      <button type="button" class="me-button" data-notes-action="cloud-sync-now" ${isSyncing ? "disabled" : ""}>立即同步</button>
    </div>
    ${renderSkipped(cloud)}
    ${renderCloudMessage(cloud)}
    ${renderLeaving(cloud)}
    ${renderOwnershipChoices(cloud)}
    ${renderConflicts(cloud.conflicts, disabled)}
    <ul class="me-list">
      ${renderAction("share-manage", "管理分享链接")}
      ${renderAction("sync-profiles", "合并同步常用玩家")}
    </ul>
    ${renderRecoverable(recoverable, disabled)}
    <ul class="me-list">
      ${renderLink("/privacy", "隐私政策")}
      ${renderLink("/terms-of-service", "使用条款")}
    </ul>
    <div class="account-leave">
      <button type="button" class="me-button" data-notes-action="cloud-sign-out">退出登录</button>
      ${cloud.deletion || cloud.leavingAt ? "" : `<button type="button" class="account-delete" data-notes-action="account-delete-open">删除账号</button>
      <p>申请后至少再保留 14 天，期间随时可以撤销。</p>`}
    </div>
    ${renderDeletion(cloud)}
  `;
}

// 云端开没开 Google 要问过才知道，那时可能正在填邮箱：卡片里先留一个空位，问到了只填它，不重画输入框
//（重画会打断输入法，光标也会跑掉）。卡片每次重画之后也要调用。
export function showGoogleLogin(card) {
  const slot = card.querySelector("[data-google-login]");
  const { google, busy } = getCloudState();
  if (!slot || !google || slot.innerHTML) return;
  slot.innerHTML = `
    <span class="account-or">或</span>
    <button type="button" class="me-button" data-notes-action="cloud-google" ${busy ? "disabled" : ""}>
      <img src="/assets/icons/google.svg" alt="" width="18" height="18">使用 Google 登录
    </button>
    <small>以前用邮箱登录过的，选同一个邮箱的 Google 账号，对局还在原来的账号里。</small>`;
}

function renderSignedOut(cloud) {
  const busy = cloud.busy ? "disabled" : "";
  const form =
    cloud.step === "code"
      ? `
        <form class="account-form" data-cloud-form="verify" novalidate>
          <label class="me-field">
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
          <button type="submit" class="me-button is-main" ${busy}>${cloud.busy ? "登录中…" : "登录"}</button>
          <div class="me-buttons">
            <button type="button" class="me-button" data-notes-action="cloud-change-email" ${busy}>换个邮箱</button>
            <button type="button" class="me-button" data-notes-action="cloud-send-code" ${busy}>重新发送</button>
          </div>
        </form>
      `
      : `
        <form class="account-form" data-cloud-form="send" novalidate>
          <label class="me-field">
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
          <button type="submit" class="me-button is-main" ${busy}>${cloud.busy === true ? "发送中…" : "发送登录邮件"}</button>
        </form>
        ${isWeChat()
          ? '<p class="me-text">微信里不能用 Google 登录。以前用 Google 登录的，填同一个邮箱收验证码，进的还是原来的账号。</p>'
          : '<div class="account-google" data-google-login></div>'}
      `;

  return `
    <p class="me-text">当前使用游客空间，对局只保存在本机。登录后会进入该账号的空间，同步该账号的对局。</p>
    ${renderCloudMessage(cloud)}
    ${form}
    ${renderOwnershipChoices(cloud)}
    <p class="account-legal">登录前可以先看：<a href="/privacy" data-link>隐私政策</a><a href="/terms-of-service" data-link>使用条款</a></p>
  `;
}

function renderCloudPanelInner(cloud = getCloudState()) {
  if (!cloud.configured) {
    return `<h2 class="me-heading">旧版对局</h2>${renderCloudMessage(cloud)}${renderOwnershipChoices(cloud)}`;
  }
  return cloud.signedIn ? renderSignedIn(cloud) : renderSignedOut(cloud);
}

function renderSummaryContent(cloud) {
  const pending = cloud.conflicts.length || cloud.unclaimed || cloud.guestImport || cloud.skipped ||
    cloud.legacyCleanup || cloud.leftover || cloud.message?.tone === "error";
  const status = cloud.signedIn ? syncStatus(cloud) : "游客模式 · 仅存本机";
  return `<span role="status" class="notes-cloud-status${pending || cloud.leavingAt || cloud.status === "error" ? " is-error" : ""}">${escapeHtml(status)}${cloud.leavingAt ? ` · ${leavingText(cloud.leavingAt)}` : ""}${pending ? " · 有待处理事项" : ""}</span>
    ${cloud.configured && !cloud.signedIn ? '<a href="/profile?return=%2Fnotes#account" data-link data-keyboard>登录并同步</a>' : ""}
    <a href="/profile" data-link>我的档案 ›</a>`;
}

export function renderCloudSummary() {
  return `<div class="notes-cloud-summary" data-cloud-panel data-summary>${renderSummaryContent(getCloudState())}</div>`;
}

export function renderCloudPanel() {
  const cloud = getCloudState();
  if (!cloud.configured && !cloud.unclaimed && !cloud.legacyCleanup && !cloud.leftover) {
    return "";
  }
  return `<div class="account" data-cloud-panel>${renderCloudPanelInner(cloud)}</div>`;
}

/** 这一屏里有没有等用户处理的事。 */
export function hasPendingItems(cloud) {
  return Boolean(cloud.conflicts.length || cloud.unclaimed || cloud.guestImport || cloud.skipped || cloud.legacyCleanup ||
    cloud.leftover || (cloud.signedIn && cloud.message?.tone === "error"));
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
