import { phaseIndex, actualPhase, isLivePhase } from "./notes-replay.js";
import { attachTimers, clearTimerSpace, detachTimers, renderTimers } from "./notes-timers.js";
import { fieldKit } from "./field-kit.js";
import { renderSwap } from "./notes-roster.js";
import { getNotesSpaceId, onNotesSpaceChange } from "../notes-state.js";
import { renderHistory } from "./notes-history.js";
import { findCatalogRole, getAvailableTravellerOptions, getClaimRoleOptions, getRoomFabledRoleOptions, getRoomRoleOptions, getRoomTokenRoleOptions, getGameScript, isBaseRole, isCustomRoleGame, isFreeRoleGame, renderRoleNameDatalist, renderTravellerRoleNameDatalist } from "../notes-claims.js";
import { ensureNotesState, getActiveGame, getDefaultTravellerJoinedDay, getDraftOrPlayer } from "../notes-state.js";
import { getJinxesForRoleIds, getJinxRoleLabel, isJinxObservedForRoleIds } from "../catalog-helpers.js";
import { app, CUSTOM_ROLE_SOURCE_NAME, FREE_ROLE_SOURCE_NAME, noteModeOptions, noteTabOptions, roleTypeOrder, state, typeLabels } from "../state.js";
import { getSettlementLabel } from "../replay/settlement-draft.js";
import { scheduleNotesBack } from "./notes-back.js";
import { roomOfGame } from "../rooms/guest-store.js";
import { keepRoom } from "../rooms/status.js";
import { setSiteNav } from "../site-nav.js";
import { renderThemeToggle } from "../theme.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { formatPhaseLabel, getAliveCount, getStandardSetup, getTotalPlayerCount, getTravellerPlayers } from "./notes-core.js";
import { renderPlayersTab } from "./notes-players-tab-render.js";
import { getClaimedRole } from "./notes-role-info.js";
import { renderRoleInfoRoleDatalists } from "./notes-role-info-fields.js";
import { renderNotesSaveAlert } from "./notes-save-alert.js";
import { applySeatAngles } from "./notes-dial.js";
import { renderNotesHome } from "./notes-home-render.js";
import { renderSetupPage } from "./notes-setup-render.js";
import { isIncomingShareActive } from "./notes-share.js";
import { renderShareReceivePage, renderSharePanel } from "./notes-share-render.js";
import { captureSheetFocus, renderNotesSheet, restoreSheetFocus, syncNotesSheet } from "./notes-sheet.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { renderStorytellerTab } from "./notes-storyteller-render.js";
import { onSeatEditorMove } from "./notes-storyteller-view.js";
import { parseTimelinePhase, rememberTimelineGroupState, renderInferenceTab, renderTimelineTab } from "./notes-timeline-render.js";

onNotesSpaceChange(clearTimerSpace);

function renderNotesStageBar(game) {
  const aliveCount = getAliveCount(game);
  const phaseLabel = formatPhaseLabel(game.phaseType, game.phaseNumber);

  return `
    <header class="notes-stagebar">
      <div class="notes-stagebar-item">
        <span>当前阶段</span>
        <div class="notes-stagebar-phase">
          <button
            type="button"
            class="notes-stagebar-button"
            data-notes-action="advance-phase"
            data-step="-1"
            aria-label="上一阶段"
            ${game.phaseType === "night" && Number(game.phaseNumber) <= 1 ? "disabled" : ""}
          >-</button>
          <button
            type="button"
            class="notes-stagebar-phase-label"
            data-notes-action="open-phase-picker"
            data-sheet-trigger="phase-picker"
            aria-haspopup="dialog"
            aria-label="当前阶段：${escapeHtml(phaseLabel)}，点按选择阶段"
          ><strong>${escapeHtml(phaseLabel)}</strong><span class="notes-stagebar-phase-caret" aria-hidden="true">▾</span></button>
          <button
            type="button"
            class="notes-stagebar-button"
            data-notes-action="advance-phase"
            data-step="1"
            aria-label="下一阶段"
          >+</button>
        </div>
      </div>
      <div class="notes-stagebar-item">
        <span>存活</span>
        <strong>${aliveCount} / ${getTotalPlayerCount(game)}</strong>
      </div>
      <button type="button" class="notes-stagebar-link" data-notes-action="privacy">防窥</button>
      ${renderNotesSaveAlert("game")}
    </header>
  `;
}

// Rounds listed in the phase picker: a couple past the current one (and past any round already recorded
// in a day record or a timeline entry), at least four, plus whatever 更多轮次 added; never more than the
// 99 a phase number allows.
export function getPhasePickerRounds(game, extraRounds = 0) {
  const current = Math.max(Number(game.phaseNumber) || 1, 1);
  const recorded = Math.max(
    0,
    ...(game.dayRecords || []).map((record) => Number(record.dayNumber) || 0),
    ...(game.timeline || []).map((entry) => parseTimelinePhase(entry.phase)?.phaseNumber || 0),
  );
  return Math.min(Math.max(current + 2, recorded + 1, 4) + Math.max(Number(extraRounds) || 0, 0), 99);
}

// The header's phase picker: one tap on a phase jumps there (same result as pressing − / + that often).
function renderPhasePickerSheet(game) {
  if (!state.notes?.ui?.phasePickerOpen) {
    return "";
  }

  const extraRounds = Number(state.notes.ui.phasePickerExtraRounds) || 0;
  const rounds = getPhasePickerRounds(game, extraRounds);
  // After 更多轮次 focus goes to the first round it added; otherwise to the current phase.
  const focusRound = extraRounds ? Math.max(rounds - 5, 1) : 0;
  const isCurrent = (phaseType, round) => game.phaseType === phaseType && Number(game.phaseNumber) === round;
  const renderChoice = (phaseType, round) => {
    const label = formatPhaseLabel(phaseType, round);
    const current = isCurrent(phaseType, round);
    const autofocus = focusRound ? phaseType === "night" && round === focusRound : current;
    return `
      <button
        type="button"
        class="notes-phase-choice notes-phase-choice--${phaseType}${current ? " is-current" : ""}"
        data-notes-action="set-phase"
        data-phase-type="${phaseType}"
        data-phase-number="${round}"
        ${current ? 'aria-current="true"' : ""}${autofocus ? " data-sheet-autofocus" : ""}
      >${escapeHtml(label)}${current ? "<small>当前</small>" : ""}</button>
    `;
  };
  const rows = [];
  for (let round = 1; round <= rounds; round += 1) {
    rows.push(`
      <div class="notes-phase-round">
        <span class="notes-phase-round-label">第 ${round} 轮</span>
        ${renderChoice("night", round)}
        ${renderChoice("day", round)}
      </div>
    `);
  }

  return renderNotesSheet({
    id: "phase-picker",
    label: "选择阶段",
    title: "跳到阶段",
    closeAction: "close-phase-picker",
    className: "notes-phase-sheet",
    body: `
      <p class="notes-phase-sheet-hint">点一个阶段直接切换，等同于连续点 − / +；已记的时间线、提名和死亡都会保留。</p>
      <div class="notes-phase-grid">${rows.join("")}</div>
      ${
        rounds < 99
          ? `<button type="button" class="secondary-link notes-phase-more" data-notes-action="more-phase-rounds">更多轮次</button>`
          : ""
      }
    `,
  });
}

function getOverviewClaimedRoleIds(game) {
  return new Set(
    game.players
      .map((player) => getClaimedRole(getDraftOrPlayer(player), game)?.id || "")
      .filter(Boolean),
  );
}

function renderScriptSheetRole(role, selectedRoleIds) {
  const isSelected = selectedRoleIds.has(role.id);
  return `
    <article class="notes-script-sheet-role${isSelected ? " is-selected" : ""}">
      <div class="notes-script-sheet-role-title">
        <strong>${escapeHtml(role.name)}</strong>
        <span>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</span>
      </div>
      <p>${escapeHtml(role.ability || role.detail?.abilitySummary || "无能力文本")}</p>
    </article>
  `;
}

function getObservedRoomRoleIds(game) {
  const roleOptions = getClaimRoleOptions(game);
  const roleIds = getOverviewClaimedRoleIds(game);

  game.players.forEach((player) => {
    const draft = getDraftOrPlayer(player);
    const trueRole = findCatalogRole(draft.trueRole, roleOptions);
    if (trueRole?.id) {
      roleIds.add(trueRole.id);
    }
  });

  return roleIds;
}

function renderScriptSheetJinxRules(jinxes, observedRoleIds) {
  if (!jinxes.length) {
    return "";
  }

  return `
    <section class="notes-script-sheet-jinxes">
      <h4>相克规则</h4>
      <div class="notes-script-sheet-jinx-list">
        ${jinxes
          .map((jinx) => {
            const isObserved = isJinxObservedForRoleIds(jinx, observedRoleIds);
            const roleLabel = getJinxRoleLabel(jinx) || jinx.name;
            return `
              <article class="notes-script-sheet-jinx${isObserved ? " is-observed" : ""}">
                <div>
                  <strong>${escapeHtml(jinx.name || roleLabel)}</strong>
                  <small>${escapeHtml(roleLabel || "相克规则")}</small>
                </div>
                ${isObserved ? `<span>已出现</span>` : ""}
                <p>${escapeHtml(jinx.rule || "暂无规则文本。")}</p>
              </article>
            `;
          })
          .join("")}
      </div>
    </section>
  `;
}

function getRoleSourceLabel(game) {
  if (isFreeRoleGame(game)) return FREE_ROLE_SOURCE_NAME;
  if (isCustomRoleGame(game)) return CUSTOM_ROLE_SOURCE_NAME;
  return "当前剧本";
}

function renderScriptSheetOverlay(game) {
  if (!state.notes.ui.scriptSheetOpen) {
    return "";
  }

  const script = getGameScript(game);
  const isCustom = isCustomRoleGame(game) || isFreeRoleGame(game);
  const roles = getRoomRoleOptions(game);
  const selectedRoleIds = getOverviewClaimedRoleIds(game);
  const observedRoleIds = getObservedRoomRoleIds(game);
  const jinxes = getJinxesForRoleIds(roles.map((role) => role.id), {
    sourceScriptId: script?.id || "",
  });
  const groupedRoles = roleTypeOrder
    .map((type) => ({
      type,
      roles: roles.filter((role) => role.type === type),
    }))
    .filter((group) => group.roles.length);

  return renderNotesSheet({
    id: "script",
    label: "当前剧本角色",
    closeAction: "close-script-sheet",
    className: "notes-script-sheet",
    scrollKey: "script-sheet",
    head: `
        <header class="notes-script-sheet-header">
          <div>
            <p class="eyebrow">${escapeHtml(getRoleSourceLabel(game))}</p>
            <h3>${escapeHtml(script?.name || game.scriptName || "可选角色")}</h3>
          </div>
          <button
            type="button"
            class="note-icon-button"
            data-notes-action="close-script-sheet"
            data-sheet-close
            data-sheet-autofocus
          >关闭</button>
        </header>`,
    body: `
        <div class="notes-script-sheet-grid">
          ${groupedRoles
            .map(
              (group) => `
                <section class="notes-script-sheet-group notes-script-sheet-group--${escapeHtml(group.type)}">
                  <h4>${escapeHtml(typeLabels[group.type] || group.type)}</h4>
                  <div class="notes-script-sheet-roles">
                    ${group.roles
                      .map((role) => renderScriptSheetRole(role, selectedRoleIds))
                      .join("")}
                  </div>
                </section>
              `,
            )
            .join("")}
        </div>
        ${renderScriptSheetJinxRules(jinxes, observedRoleIds)}
    `,
  });
}

function renderRoomRoleChip(role, extra = "") {
  return `
    <span class="notes-room-role-chip notes-room-role-chip--${escapeHtml(role.type || "unknown")}">
      <strong>${escapeHtml(role.name)}</strong>
      <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
      ${extra}
    </span>
  `;
}

function renderRoomRoleTools(game) {
  const fabledRoles = getRoomFabledRoleOptions(game);
  const tokenRoles = getRoomTokenRoleOptions(game);
  const travellerPlayers = getTravellerPlayers(game);
  const travellerOptions = getAvailableTravellerOptions(game);
  const emptyFabledText = (isCustomRoleGame(game) || isFreeRoleGame(game)) ? "可在创建时添加。" : "当前剧本无传奇。";

  return `
    <section class="notes-room-role-tools">
      <div class="notes-room-role-section">
        <div class="notes-room-role-header">
          <strong>传奇角色</strong>
          <span>${fabledRoles.length ? `${fabledRoles.length} 个已启用` : "未启用"}</span>
        </div>
        ${
          fabledRoles.length
            ? `<div class="notes-room-role-list">${fabledRoles.map((role) => renderRoomRoleChip(role)).join("")}</div>`
            : `<p class="notes-room-role-empty">${emptyFabledText}</p>`
        }
      </div>
      ${
        tokenRoles.length
          ? `
            <div class="notes-room-role-section">
              <div class="notes-room-role-header">
                <strong>\u6807\u8bb0</strong>
                <span>${tokenRoles.length} \u4e2a\u5267\u672c\u6807\u8bb0</span>
              </div>
              <div class="notes-room-role-list">${tokenRoles.map((role) => renderRoomRoleChip(role)).join("")}</div>
            </div>
          `
          : ""
      }
      <div class="notes-room-role-section">
        <div class="notes-room-role-header">
          <strong>旅行者</strong>
          <span>${travellerPlayers.length ? `${travellerPlayers.length} 位在场` : "可在开局后加入"}</span>
        </div>
        ${
          travellerPlayers.length
            ? `
              <div class="notes-room-role-list">
                ${travellerPlayers
                  .map((player) =>
                    renderRoomRoleChip(
                      {
                        name: `${player.seat}号 ${player.claim || player.trueRole || "旅行者"}${player.joinedDay > 1 ? `（第 ${player.joinedDay} 天加入）` : ""}`,
                        type: "traveller",
                      },
                      `<button type="button" data-notes-action="remove-traveller" data-player-id="${escapeHtml(player.id)}" aria-label="${escapeHtml(`移除${player.seat}号旅行者`)}">×</button>`,
                    ),
                  )
                  .join("")}
              </div>
            `
            : ""
        }
        <div class="notes-room-role-control">
          <label class="note-field">
            <span>添加旅行者</span>
            <input
              id="travellerRoleInput"
              list="travellerRoleNameList"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              placeholder="${travellerOptions.length ? "输入旅行者角色" : "无旅行者"}"
              ${travellerOptions.length ? "" : "disabled"}
            />
          </label>
          <label class="note-field">
            <span>加入天数</span>
            <select id="travellerJoinedDayInput" ${travellerOptions.length ? "" : "disabled"}>
              ${Array.from({ length: getDefaultTravellerJoinedDay(game) }, (_, index) => index + 1)
                .map((day) => `<option value="${day}"${day === getDefaultTravellerJoinedDay(game) ? " selected" : ""}>第 ${day} 天</option>`)
                .join("")}
            </select>
          </label>
          <button type="button" class="note-icon-button" data-notes-action="add-traveller" ${travellerOptions.length ? "" : "disabled"}>添加</button>
        </div>
      </div>
    </section>
  `;
}

// Game management lives in the collapsed 详情 body so it stays out of the way of note-taking. Deleting is
// rare and irreversible: it sits in its own row, set apart from save / back / export, and still asks first.
// Storyteller games never had this row (only 返回列表 on the 说书人 tab), so it stays player-only.
function renderGameMetaActions(game) {
  if (game.mode === "storyteller") {
    return "";
  }

  return `
    <div class="notes-game-meta-actions">
      <div class="notes-game-meta-action-row">
        <button type="button" class="primary-link" data-notes-action="save-game">保存</button>
        <button type="button" class="secondary-link" data-notes-action="export-game">导出</button>
        <button type="button" class="secondary-link" data-notes-action="share-game" data-game-id="${escapeHtml(game.id)}" data-sheet-trigger="share">分享</button>
        <button type="button" class="secondary-link" data-notes-action="go-home">返回列表</button>
      </div>
      <div class="notes-game-meta-danger">
        <button type="button" class="notes-game-meta-delete" data-notes-action="delete-game">删除这局</button>
      </div>
    </div>
  `;
}

// 这三个窗口会显示真实身份或私人笔记：私密信息隐藏时不给入口。
function renderReviewButtons(game) {
  if (isStoryShielded(game)) {
    return `<p>私密信息隐藏时，${game.endedAt ? "复盘报告、历史回放和赛后结算" : "历史回放"}也不显示。</p>`;
  }
  return `
    ${game.endedAt ? '<button type="button" class="secondary-link" data-notes-action="post-report">复盘报告</button>' : ""}
    <button type="button" class="secondary-link" data-notes-action="phase-replay">历史回放</button>
    ${game.endedAt ? `<button type="button" class="secondary-link" data-notes-action="settlement">${getSettlementLabel(game)}</button>` : ""}
  `;
}

function renderGameMeta(game) {
  const config = getStandardSetup(game.playerCount);
  const script = getGameScript(game);
  const isCustom = isCustomRoleGame(game) || isFreeRoleGame(game);
  const roleCount = getRoomRoleOptions(game).length;
  const travellerCount = getTravellerPlayers(game).length;
  const showScriptButton = game.mode !== "storyteller" && state.notes.ui.activeTab === "players";

  const scriptLabel = game.scriptName || (isCustom ? getRoleSourceLabel(game) : "未选剧本");
  const summaryLine = [scriptLabel, `${game.playerCount} 人`, travellerCount ? `旅行者 ${travellerCount}` : ""]
    .filter(Boolean)
    .join(" · ");

  // Collapsed by default so every tab starts with its own content; the open state survives re-renders
  // through data-details-key (see captureDetailsState).
  return `
    <section class="notes-game-meta${showScriptButton ? " has-script-button" : ""}">
      <details class="notes-game-meta-details" data-details-key="game-meta">
        <summary class="notes-game-meta-summary">
          <span class="notes-game-meta-title">
            <h1>${escapeHtml(game.title)}</h1>
            <span class="notes-game-meta-line">${escapeHtml(summaryLine)}</span>
          </span>
          <span class="notes-game-meta-toggle" aria-hidden="true">详情</span>
        </summary>
        <div class="notes-game-meta-body">
          <p class="notes-game-meta-line">
            镇民 ${config.townsfolk} / 外来者 ${config.outsider} / 爪牙 ${config.minion} / 恶魔 ${config.demon}
          </p>
          <p class="notes-game-meta-line">
            ${escapeHtml(getOptionLabel(noteModeOptions, game.mode))}视角${isCustom ? ` / ${roleCount} 个角色` : ""}
          </p>
          ${renderRoomRoleTools(game)}
          ${/^team-[a-f0-9-]{36}$/.test(game.id) ? `<a class="secondary-link" data-link href="/teams?round=${game.id.slice(5)}">返回小队 · 发布复盘</a>` : ""}
          <div class="notes-game-meta-action-row">
            <button type="button" class="secondary-link" data-notes-action="game-end">${game.endedAt ? "继续对局" : "结束对局"}</button>
            <button type="button" class="secondary-link" data-notes-action="game-archive">${game.archived ? "取消归档" : game.endedAt ? "归档" : "结束并归档"}</button>
          </div>
          ${renderReviewButtons(game)}
          ${game.phaseSnapshots?.[phaseIndex(game)] && !isLivePhase(game, game) ? '<button type="button" class="secondary-link" data-notes-action="correct-history">用当前判断修正历史判断</button>' :
            phaseIndex(game) < phaseIndex(actualPhase(game)) ? '<p>该阶段没有快照，无法还原当时的判断。</p>' : ""}
          ${renderSwap(game)}
          ${renderGameMetaActions(game)}
          <div class="notes-game-meta-appearance">
            <span>外观</span>
            ${renderThemeToggle("notes-theme-toggle")}
          </div>
        </div>
      </details>
      ${
        showScriptButton
          ? `
            <button
              type="button"
              class="note-icon-button notes-script-sheet-button"
              data-notes-action="toggle-script-sheet"
              data-sheet-trigger="script"
              aria-haspopup="dialog"
              ${script || roleCount ? "" : "disabled"}
            >${isCustom ? "可选角色" : "剧本"}</button>
          `
          : ""
      }
    </section>
    ${showScriptButton ? renderScriptSheetOverlay(game) : ""}
  `;
}

function renderTabContent(game) {
  const tab = state.notes.ui.activeTab;

  if (tab === "storyteller") {
    return renderStorytellerTab(game);
  }

  if (game.mode === "storyteller" && tab !== "timeline") {
    state.notes.ui.activeTab = "storyteller";
    return renderStorytellerTab(game);
  }

  if (tab === "timeline") {
    return renderTimelineTab(game);
  }

  if (tab === "deduction") {
    return renderInferenceTab(game);
  }

  state.notes.ui.activeTab = "players";
  return renderPlayersTab(game);
}

// Wide windows show a player game as two columns: 玩家 on the left, 时间线 or 推理 beside it.
const SPLIT_LAYOUT_QUERY = "(min-width: 1200px)";
const splitLayoutMedia = typeof window !== "undefined" ? window.matchMedia?.(SPLIT_LAYOUT_QUERY) || null : null;
// Which of the two the side column shows. Opening a player sets the active tab back to 玩家, and the
// side column must not jump back to 时间线 with it, so it is remembered apart from the active tab.
let splitSideTab = "timeline";

export function isSplitLayout(game) {
  return Boolean(game && game.mode !== "storyteller" && splitLayoutMedia?.matches);
}

function getSplitSideTab() {
  const tab = state.notes.ui.activeTab;
  if (tab === "timeline" || tab === "deduction") {
    splitSideTab = tab;
  }
  return splitSideTab;
}

function renderTabButtons(tabs, activeTab) {
  return tabs
    .map(
      (tab) => `
        <button
          type="button"
          class="notes-tab${activeTab === tab.value ? " active" : ""}"
          data-notes-action="switch-tab"
          data-tab="${escapeHtml(tab.value)}"
          aria-pressed="${activeTab === tab.value ? "true" : "false"}"
        >${escapeHtml(tab.label)}</button>
      `,
    )
    .join("");
}

function renderSplitContent(game) {
  const side = getSplitSideTab();
  const sideTabs = noteTabOptions.filter((tab) => tab.value === "timeline" || tab.value === "deduction");

  return `
    <div class="notes-split-main">
      ${renderPlayersTab(game)}
    </div>
    <div class="notes-split-side">
      <nav class="notes-tabbar notes-tabbar--inline" aria-label="右侧栏内容">
        ${renderTabButtons(sideTabs, side)}
      </nav>
      ${side === "deduction" ? renderInferenceTab(game) : renderTimelineTab(game)}
    </div>
  `;
}

function renderTabBar() {
  const game = getActiveGame();
  const tabs =
    game?.mode === "storyteller"
      ? [
          { value: "storyteller", label: "说书人" },
          noteTabOptions.find((tab) => tab.value === "timeline"),
        ]
          .filter(Boolean)
      : noteTabOptions;

  return `
    <nav class="notes-tabbar" aria-label="记录页面">
      ${renderTabButtons(tabs, state.notes.ui.activeTab)}
    </nav>
  `;
}

/**
 * Open / closed state of every keyed <details> (data-details-key) under root, so a re-render (opening a seat
 * picker, picking a seat) does not collapse the night-order item or acquired-ability record the user is in.
 */
export function captureDetailsState(root) {
  const state = new Map();
  root?.querySelectorAll?.("details[data-details-key]").forEach((element) => {
    state.set(element.dataset.detailsKey, Boolean(element.open));
  });
  return state;
}

/** Put back the open / closed state captured before a re-render; new <details> keep their default. */
export function restoreDetailsState(root, state) {
  if (!state?.size) return;
  root?.querySelectorAll?.("details[data-details-key]").forEach((element) => {
    if (state.has(element.dataset.detailsKey)) {
      element.open = state.get(element.dataset.detailsKey);
    }
  });
}

// 用房间里的座位表建的自己的对局：回到那间房看圆桌和说书人发来的内容（装到主屏幕时没有返回键）。
function renderRoomLink(game) {
  const code = game.mode === "storyteller" ? "" : roomOfGame(game.id, getNotesSpaceId());
  return code ? `<a class="notes-stagebar-link" href="/board#room-${code}" data-link>回到房间</a>` : "";
}

function renderGamePage(notes, game) {
  document.title = `${game.title} · 对局房间`;
  const detailsState = captureDetailsState(app);
  rememberTimelineGroupState(app);
  // The player sheet scrolls on its own, and every edit re-renders it: keep it where the user was.
  const scrolled = app.querySelector?.("[data-scroll-key]");
  const scrollState = scrolled ? { key: scrolled.dataset.scrollKey, top: scrolled.scrollTop } : null;
  // The day panel saves (and re-renders) on every vote chip or select: keep focus on the control the
  // user was on, without scrolling, so several votes can be ticked in a row.
  const focusKey = document.activeElement?.dataset?.focusKey || "";
  const sheetFocus = focusKey ? null : captureSheetFocus();
  const pageScrollY = focusKey && typeof window.scrollY === "number" ? window.scrollY : null;
  const split = isSplitLayout(game);
  app.innerHTML = `
    <section class="notes-shell${split ? " notes-shell--split" : ""}">
      ${renderNotesStageBar(game)}
      ${renderGameMeta(game)}
      <div class="notes-tools">
        <a class="notes-stagebar-link" href="/roles" data-link aria-label="打开角色百科，稍后可回到这局">角色百科</a>
        ${renderRoomLink(game)}
        ${game.archived ? "已归档" : game.endedAt ? "已结束" : ""}
        ${renderHistory()}
      </div>
      <div class="notes-folds">
        ${isStoryShielded(game) ? "" : fieldKit(game)}
        ${renderTimers(getNotesSpaceId(), game.id)}
      </div>

      <div class="notes-tab-content${split ? " notes-tab-content--split" : ""}">
        ${split ? renderSplitContent(game) : renderTabContent(game)}
      </div>

      ${renderRoleNameDatalist(game)}
      ${renderRoleInfoRoleDatalists(game)}
      ${renderTravellerRoleNameDatalist(game)}
      ${split ? "" : renderTabBar()}
      ${renderPhasePickerSheet(game)}
      ${renderSharePanel()}
    </section>
  `;
  restoreDetailsState(app, detailsState);
  if (scrollState) {
    const target = app.querySelector?.("[data-scroll-key]");
    if (target?.dataset.scrollKey === scrollState.key) {
      target.scrollTop = scrollState.top;
    }
  }
  if (focusKey) {
    findByFocusKey(focusKey)?.focus?.({ preventScroll: true });
  }
  restoreSheetFocus(sheetFocus);
  if (pageScrollY !== null && window.scrollY !== pageScrollY) {
    window.scrollTo?.(window.scrollX || 0, pageScrollY);
  }
  applySeatAngles(app);
}

// Crossing the two-column width redraws an open game in the other layout.
splitLayoutMedia?.addEventListener?.("change", () => {
  if (app?.querySelector?.(".notes-shell:not(.notes-private)")) {
    renderNotesPage();
  }
});

// The storyteller's seats: the fields of a seat move between the page and a sheet.
onSeatEditorMove(() => {
  if (getActiveGame()?.mode === "storyteller" && app?.querySelector?.(".notes-shell:not(.notes-private)")) {
    renderNotesPage();
  }
});

const findByFocusKey = (key) =>
  [...(app.querySelectorAll?.("[data-focus-key]") || [])].find((element) => element.dataset.focusKey === key);

// Whoever uses a keyboard or a screen reader stays on the control they have just used.
function keepFocus(draw) {
  const key = document.activeElement?.dataset?.focusKey;
  draw();
  if (key) findByFocusKey(key)?.focus?.({ preventScroll: true });
}

// Runs before the page is put together, while the fields of the last one are still there.
let beforeDraw = () => {};
export function onBeforeDraw(listener) {
  beforeDraw = listener;
}

let drawnScreen = "";

// The room list, the setup form and each game share one address, so the router does not notice going from one to
// another: a new screen starts at its top instead of where the last one was scrolled to.
function startScreenAtTop(notes, game) {
  const screen = notes.ui.screen === "game" && game ? `game:${game.id}` : notes.ui.screen === "setup" ? "setup" : "home";
  if (drawnScreen && drawnScreen !== screen) {
    window.scrollTo?.(0, 0);
  }
  drawnScreen = screen;
}

export function renderNotesPage() {
  beforeDraw();
  detachTimers();
  const notes = ensureNotesState();
  const game = getActiveGame();

  // Only the list of games is a page of the site like the others, with its header and navigation. The rest is a task
  // of its own: it has its own tabs at the bottom and its own way back.
  const isList = !isIncomingShareActive() && notes.ui.screen !== "setup" && (notes.ui.screen !== "game" || !game);
  setSiteNav(isList ? "all" : "none");

  // /notes?share=<令牌>: the preview of a shared game comes first, until it is saved or cancelled.
  if (isIncomingShareActive()) {
    renderShareReceivePage();
  } else if (notes.ui.screen === "setup") {
    keepFocus(() => renderSetupPage(notes));
    applySeatAngles(app);
  } else if (isList) {
    renderNotesHome(notes);
  } else {
    if (notes.ui.hiddenGame === game.id) {
      document.title = "笔记已遮挡";
      app.innerHTML = `<section class="notes-shell notes-private">
        <button type="button" class="primary-link" data-notes-action="privacy">显示笔记</button>
        ${renderTimers(getNotesSpaceId(), game.id)}
      </section>`;
    } else renderGamePage(notes, game);
    attachTimers();
  }
  startScreenAtTop(notes, game);
  keepRoom(!isIncomingShareActive() && notes.ui.screen === "game" ? game : null, notes.ui.hiddenGame === game?.id);
  // Lock or release the page behind a bottom sheet, whichever way this render went.
  syncNotesSheet();
  scheduleNotesBack();
}
