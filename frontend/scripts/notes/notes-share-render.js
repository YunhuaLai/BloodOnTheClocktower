// 对局分享的界面：发送方的「分享」面板（底部弹层，见 notes-sheet.js），和打开 /notes?share=<令牌> 时的
// 预览页。分享来的内容是别人写的：显示的每个值都经过 escapeHtml。

import { getGameScriptName } from "../game-script.js";
import { mergeTruth } from "./notes-share-truth.js";
import { ensureNotesState, getNotesSpaceId } from "../notes-state.js";
import { app, noteModeOptions, state } from "../state.js";
import { renderThemeToggle } from "../theme.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { isWeChat } from "../wechat.js";
import { renderPageBar } from "./notes-chrome.js";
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
    script: getGameScriptName(game, state.scripts) || "未选剧本",
    phase: formatPhaseLabel(game.phaseType, game.phaseNumber),
    players: `${Number(game.playerCount) || getTotalPlayerCount(game)} 人${travellers ? ` · 旅行者 ${travellers}` : ""}`,
    mode: `${getOptionLabel(noteModeOptions, game.mode)}视角`,
  };
}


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

function canUseSystemShare() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

function renderFileOptions(lead) {
  return `
    <p class="notes-share-text">${escapeHtml(lead)}</p>
    <div class="notes-share-actions">
      ${canShareFiles() ? `<button type="button" class="primary-link" data-notes-action="share-send-file">发送文件</button>` : ""}
      <button type="button" class="secondary-link" data-notes-action="share-download-file">${isWeChat() ? "复制对局文字" : "下载文件"}</button>
    </div>
  `;
}

// 微信里下载不了文件，给对方的是一段文字。
const describeFile = () => (isWeChat()
  ? "把对局复制成文字发给对方：对方打开「我的 → 对局备份」，粘贴后导入即可。"
  : "把对局文件发给对方：对方打开「对局」页，点右上角的「⋯」，再点「导入备份」选这个文件即可。");

function renderNotice(panel) {
  return panel.notice ? `<p class="notes-share-notice" role="status">${escapeHtml(panel.notice)}</p>` : "";
}

function renderLinkState(panel) {
  if (panel.status === "revoked") return '<p role="status">链接已撤销。</p>';
  if (panel.status === "creating" || panel.status === "idle") {
    return `<p class="notes-share-status" role="status">正在生成链接…</p>`;
  }

  if (panel.status === "error") {
    return `
      <p class="notes-share-error" role="alert">${escapeHtml(panel.error)}</p>
      <div class="notes-share-actions">
        <button type="button" class="primary-link" data-notes-action="share-retry">重试</button>
      </div>
      ${renderFileOptions(`也可以${describeFile()}`)}
    `;
  }

  const expires = formatDate(panel.expiresAt);
  return `
    <label class="note-field notes-share-link">
      <span>分享链接</span>
      <input type="text" readonly value="${escapeHtml(panel.url)}" data-share-link-input data-sheet-autofocus />
    </label>
    <div class="notes-share-actions">
      <button type="button" class="primary-link" data-notes-action="share-copy-link">复制链接</button>
      ${canUseSystemShare() ? `<button type="button" class="secondary-link" data-notes-action="share-system">系统分享</button>` : ""}
    </div>
    ${renderNotice(panel)}
    <ul class="notes-share-notes">
      ${isWeChat() ? "<li>请点「复制链接」再发给对方。微信右上角「···」转发的可能只是当前页面，不是这个链接。</li>" : ""}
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
  const scope = panel.scope === "truth" ? "说书人结算" : panel.scope === "full" ? "完整备份（含私人信息）" : "公开信息";
  const warning = `<p class="notes-share-warning" role="note">默认链接与分享文件仅含公开信息（含对局标题）。撤销链接无法收回已经下载或保存的副本。</p>`;

  let body;
  if (!panel.configured) {
    body = renderFileOptions(describeFile());
  } else if (!panel.signedIn) {
    body = `
      <p class="notes-share-text">登录云同步后，可以生成一个链接发给别人（对方不用登录）。</p>
      <div class="notes-share-actions">
        <button type="button" class="secondary-link" data-notes-action="share-sign-in">去登录云同步</button>
      </div>
      ${renderFileOptions(`不登录也可以${describeFile()}`)}
      ${renderNotice(panel)}
    `;
  } else {
    const disabled = panel.status === "creating" ? "disabled" : "";
    const option = (key,label) => `<button type="button" class="secondary-link" data-notes-action="share-scope" data-scope="${key}" ${disabled}>生成${label}链接</button>`;
    body = `<strong>当前范围 · ${scope}</strong>${renderLinkState(panel)}
      <div class="notes-share-actions">
        ${option("public","公开")}${option("full","完整备份")}
        ${game.mode === "storyteller" && game.endedAt && game.settlement ? option("truth","结算") : ""}
        <button type="button" class="secondary-link" data-notes-action="share-manage">管理分享链接</button>
      </div>`;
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

function comparison(local, source, truth) {
  const rows = truth ? source.settlement.players : source.players;
  return `<details open><summary>同局视角对照 · 本机判断 / ${truth ? "结算身份" : "对方声明"}</summary>
    <ul>${rows.map(p => {
      const own = local.players.find(item => item.id === p.id);
      const value = truth ? [p.initialRole,p.finalRole].filter(Boolean).join(" → ") : p.claim;
      return `<li>${Number(p.seat)} 号 · ${escapeHtml(own ? own.guessedRole || "未判断" : "玩家不匹配")} / ${escapeHtml(value || "未知")}</li>`;
    }).join("")}</ul></details>`;
}

function truthPreview(game, local) {
  let compatible = false;
  try { mergeTruth(local,game); compatible = true; } catch { /* preview only */ }
  const s = game.settlement;
  const align = v => v === "good" ? "善良" : v === "evil" ? "邪恶" : "未知";
  return `<h2>说书人结算${local?.title ? ` · ${escapeHtml(local.title)}` : ""}</h2>
    <p>胜方 ${align(s.winner)} · ${escapeHtml(s.reason)} · 伪装 ${escapeHtml(s.bluffs || "未填")}</p>
    ${local ? comparison(local,game,true) : ""}
    <ul>${s.players.map(p => `<li>${p.seat} 号 · ${escapeHtml(p.initialRole)}（${align(p.initialAlignment)}）→
      ${escapeHtml(p.finalRole)}（${align(p.finalAlignment)}） ${escapeHtml(p.changes)} ${escapeHtml(p.impairment)}</li>`).join("")}</ul>
    <p>请核实来源。仅覆盖上述结算字段，保留私人笔记、手动判断、历史和个人总结。</p>
    ${compatible ? '<button class="primary-link" data-notes-action="share-import">导入结算</button>' :
      "<p>需有相同对局 ID、玩家匹配且已结束的本机对局才能导入。</p>"}
    <button class="secondary-link" data-notes-action="share-cancel">取消</button>`;
}

function renderPreview(share) {
  const game = share.game;
  const local = ensureNotesState().games.find((item) => item.id === game.id) || null;
  if (share.payload.type === "botc-truth") return truthPreview(game,local);
  const info = describeGame(game);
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
    ${share.payload.scope === "full" ? "<p>完整备份可能含私人信息，请勿擅自转发。</p>" : ""}
    ${local ? comparison(local,game,false) + "<p>整局更新会覆盖私人笔记、手动判断、私聊、历史快照及结算。另存为副本可保留原局。</p>" : ""}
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
        <button type="button" class="secondary-link" data-notes-action="share-cancel">返回对局列表</button>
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
      ${renderPageBar({
        title: "收到的对局",
        back: "share-cancel",
        backLabel: "返回对局列表",
        actions: renderThemeToggle("notes-theme-toggle"),
      })}
      <div class="notes-share-receive-body">${renderReceiveBody(share)}</div>
    </section>
  `;
}
