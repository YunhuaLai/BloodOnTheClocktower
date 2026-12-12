// 对局分享的界面：发送方的「分享」面板（底部弹层，见 notes-sheet.js），和打开 /notes?share=<令牌> 时的
// 预览页。分享来的内容是别人写的：显示的每个值都经过 escapeHtml。

import { ensureNotesState, getNotesSpaceId } from "../notes-state.js";
import { app, noteModeOptions } from "../state.js";
import { renderThemeToggle } from "../theme.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { formatPhaseLabel, getTotalPlayerCount, getTravellerPlayers } from "./notes-core.js";
import { renderNotesSheet } from "./notes-sheet.js";
import { getIncomingShare, getSharePanelState, SHARE_TTL_DAYS } from "./notes-share.js";

function toTime(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : 0;
}

function formatDateTime(value) {
  const time = toTime(value);
  if (!time) {
    return "";
  }
  const date = new Date(time);
  const clock = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  return `${date.toLocaleDateString("zh-CN", { year: "numeric", month: "numeric", day: "numeric" })} ${clock}`;
}

function formatDate(value) {
  const time = toTime(value);
  return time ? new Date(time).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }) : "";
}

function describeGame(game) {
  const travellers = getTravellerPlayers(game).length;
  return {
    script: game.scriptName || "未选剧本",
    phase: formatPhaseLabel(game.phaseType, game.phaseNumber),
    players: `${Number(game.playerCount) || getTotalPlayerCount(game)} 人${travellers ? ` · 旅行者 ${travellers}` : ""}`,
    mode: `${getOptionLabel(noteModeOptions, game.mode)}视角`,
  };
}

const STORYTELLER_WARNING =
  "这是说书人对局：里面有全部玩家的真实身份、伪装和标记，拿到链接或文件的人都能看到。只发给可以看的人。";

// Whether this browser can hand a file to the system share sheet (most phones).
export function canShareFiles() {
  try {
    if (typeof navigator === "undefined" || typeof navigator.canShare !== "function" || typeof File !== "function") {
      return false;
    }
    return navigator.canShare({ files: [new File(["{}"], "botc-notes.json", { type: "application/json" })] });
  } catch {
    return false;
  }
}

function canUseClipboard() {
  return typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function";
}

function canUseSystemShare() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

function renderFileOptions(lead) {
  return `
    <p class="notes-share-text">${escapeHtml(lead)}</p>
    <div class="notes-share-actions">
      ${canShareFiles() ? `<button type="button" class="primary-link" data-notes-action="share-send-file">发送文件</button>` : ""}
      <button type="button" class="secondary-link" data-notes-action="share-download-file">下载文件</button>
    </div>
  `;
}

const FILE_LEAD = "也可以把对局文件发给对方：对方在「对局房间」点「导入备份」选这个文件即可。";

function renderNotice(panel) {
  return panel.notice ? `<p class="notes-share-notice" role="status">${escapeHtml(panel.notice)}</p>` : "";
}

function renderLinkState(panel) {
  if (panel.status === "creating" || panel.status === "idle") {
    return `<p class="notes-share-status" role="status">正在生成链接…</p>`;
  }

  if (panel.status === "error") {
    return `
      <p class="notes-share-error" role="alert">${escapeHtml(panel.error)}</p>
      <div class="notes-share-actions">
        <button type="button" class="primary-link" data-notes-action="share-retry">重试</button>
      </div>
      ${renderFileOptions(FILE_LEAD)}
    `;
  }

  const expires = formatDate(panel.expiresAt);
  return `
    <label class="note-field notes-share-link">
      <span>分享链接</span>
      <input type="text" readonly value="${escapeHtml(panel.url)}" data-share-link-input data-sheet-autofocus />
    </label>
    <div class="notes-share-actions">
      ${canUseClipboard() ? `<button type="button" class="primary-link" data-notes-action="share-copy-link">复制链接</button>` : ""}
      ${canUseSystemShare() ? `<button type="button" class="secondary-link" data-notes-action="share-system">系统分享</button>` : ""}
    </div>
    ${renderNotice(panel)}
    <ul class="notes-share-notes">
      <li>链接 ${SHARE_TTL_DAYS} 天后失效${expires ? `（${escapeHtml(expires)} 到期）` : ""}。</li>
      <li>这是当前的快照，之后的修改需要重新分享。</li>
      <li>对方打开链接不用登录，预览后可以存到自己的设备上。</li>
    </ul>
  `;
}

function renderSharePanelBody(panel) {
  const game = panel.game;
  if (!game) {
    return `<p class="notes-share-error" role="alert">找不到这局对局。</p>`;
  }
  const info = describeGame(game);
  const warning =
    game.mode === "storyteller" ? `<p class="notes-share-warning" role="note">${escapeHtml(STORYTELLER_WARNING)}</p>` : "";

  let body;
  if (!panel.configured) {
    body = renderFileOptions("把对局文件发给对方：对方在「对局房间」点「导入备份」选这个文件即可。");
  } else if (!panel.signedIn) {
    body = `
      <p class="notes-share-text">登录云同步后，可以生成一个链接发给别人（对方不用登录）。</p>
      <div class="notes-share-actions">
        <button type="button" class="secondary-link" data-notes-action="share-sign-in">去登录云同步</button>
      </div>
      ${renderFileOptions("不登录也可以把对局文件发给对方：对方在「对局房间」点「导入备份」选这个文件即可。")}
      ${renderNotice(panel)}
    `;
  } else {
    body = renderLinkState(panel);
  }

  return `
    <p class="notes-share-game">
      <strong>${escapeHtml(game.title)}</strong>
      <span>${escapeHtml([info.script, info.phase, info.players, info.mode].join(" · "))}</span>
    </p>
    ${warning}
    ${body}
  `;
}

/** The 分享 sheet, when open (rendered at the end of the home and game pages). */
export function renderSharePanel() {
  const panel = getSharePanelState();
  if (!panel.open) {
    return "";
  }
  return renderNotesSheet({
    id: "share",
    label: "分享对局",
    title: "分享对局",
    closeAction: "share-close",
    className: "notes-share-sheet",
    body: `<div class="notes-share" data-share-panel>${renderSharePanelBody(panel)}</div>`,
  });
}

/** Redraws the open sheet's content in place; false if it is not in the page (then render the page). */
export function refreshSharePanel() {
  const element = document.querySelector?.("[data-share-panel]");
  const panel = getSharePanelState();
  if (!element || !panel.open) {
    return false;
  }
  element.innerHTML = renderSharePanelBody(panel);
  return true;
}

// ---------------------------------------------------------------------------------------------------
// 接收方：/notes?share=<令牌>

function renderPreview(share) {
  const game = share.game;
  const info = describeGame(game);
  const local = ensureNotesState().games.find((item) => item.id === game.id) || null;
  const destination = getNotesSpaceId() ? "保存在当前账号的空间，联网后同步到云端。" : "保存在本机游客空间。";
  const rows = [
    ["剧本", info.script],
    ["进度", info.phase],
    ["人数", info.players],
    ["视角", info.mode],
    ["分享于", formatDateTime(share.createdAt)],
    ["链接到期", formatDateTime(share.expiresAt)],
  ].filter(([, value]) => value);

  const localNewer = local && toTime(local.updatedAt) > toTime(game.updatedAt);
  const existing = local
    ? `
      <div class="notes-share-existing${localNewer ? " is-newer" : ""}" role="note">
        <p>本机已经有这一局（「${escapeHtml(local.title)}」，${escapeHtml(formatDateTime(local.updatedAt) || "修改时间未知")} 修改）。</p>
        ${
          localNewer
            ? `<p><strong>本机这一局比分享的版本更新</strong>（分享的版本修改于 ${escapeHtml(formatDateTime(game.updatedAt) || "未知时间")}）。选「更新本机这一局」会用分享的版本覆盖本机较新的记录。</p>`
            : `<p>可以用分享的版本更新本机这一局，或者另存为一个副本。</p>`
        }
      </div>
    `
    : "";

  const actions = local
    ? `
      <button type="button" class="primary-link" data-notes-action="share-import" data-share-mode="replace">更新本机这一局${localNewer ? "（覆盖较新的记录）" : ""}</button>
      <button type="button" class="secondary-link" data-notes-action="share-import" data-share-mode="copy">另存为副本</button>
      <button type="button" class="secondary-link" data-notes-action="share-cancel">取消</button>
    `
    : `
      <button type="button" class="primary-link" data-notes-action="share-import" data-share-mode="auto">保存到本机并打开</button>
      <button type="button" class="secondary-link" data-notes-action="share-cancel">取消</button>
    `;

  return `
    <article class="notes-share-preview">
      <h2>${escapeHtml(game.title)}</h2>
      <dl class="notes-share-facts">
        ${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}
      </dl>
    </article>
    ${game.mode === "storyteller" ? `<p class="notes-share-warning" role="note">这是说书人对局，包含全部玩家的真实身份。</p>` : ""}
    ${existing}
    <div class="notes-share-actions notes-share-receive-actions">${actions}</div>
    <p class="notes-share-text">快照${destination}对方之后的修改不会自动同步过来。</p>
  `;
}

function renderReceiveBody(share) {
  if (share.status === "loading") {
    return `<p class="notes-share-status" role="status">正在读取分享的对局…</p>`;
  }
  if (share.status === "error") {
    return `
      <p class="notes-share-error" role="alert">${escapeHtml(share.error)}</p>
      <div class="notes-share-actions notes-share-receive-actions">
        ${share.retryable ? `<button type="button" class="primary-link" data-notes-action="share-retry-load">重试</button>` : ""}
        <button type="button" class="secondary-link" data-notes-action="share-cancel">返回对局房间</button>
      </div>
    `;
  }
  return renderPreview(share);
}

/** The page shown for /notes?share=<令牌> until the game is saved or the user cancels. */
export function renderShareReceivePage() {
  const share = getIncomingShare();
  document.title = "收到的对局 · 对局房间";
  app.innerHTML = `
    <section class="notes-home notes-share-receive">
      <div class="notes-home-panel">
        <div class="notes-home-top">
          <h1>收到的对局</h1>
          <div class="notes-home-links">
            ${renderThemeToggle("notes-theme-toggle")}
          </div>
        </div>
        <div class="notes-share-receive-body">${renderReceiveBody(share)}</div>
      </div>
    </section>
  `;
}
