import { phaseIndex, actualPhase, isLivePhase } from "./notes-replay.js";
import { attachTimers, clearTimerSpace, detachTimers, renderTimers } from "./notes-timers.js";
import { fieldKit } from "./field-kit.js";
import { renderRoster, renderSwap } from "./notes-roster.js";
import { getNotesSpaceId, onNotesSpaceChange } from "../notes-state.js";
import { renderHistory } from "./notes-history.js";
import { filterRoleOptions, findCatalogRole, getAvailableTravellerOptions, getBaseRoleOptions, getClaimRoleOptions, getCustomRoleOptionsFromIds, getFabledRoleOptions, getRoomFabledRoleOptions, getRoomRoleOptions, getRoomTokenRoleOptions, getGameScript, getSetupFabledRoleOptions, isBaseRole, isCustomRoleGame, isFreeRoleGame, isFabledRole, renderAllRoleNameDatalist, renderFabledRoleNameDatalist, renderRoleNameDatalist, renderScriptNameDatalist, renderTravellerRoleNameDatalist } from "../notes-claims.js";
import { createDefaultSetupDraft, ensureNotesState, getActiveGame, getDefaultTravellerJoinedDay, getDraftOrPlayer, getNotesImportOptions, resolveScriptQuery } from "../notes-state.js";
import { getJinxesForRoleIds, getJinxRoleLabel, isJinxObservedForRoleIds } from "../catalog-helpers.js";
import { app, CUSTOM_ROLE_SOURCE_NAME, FREE_ROLE_SOURCE_NAME, noteModeOptions, noteTabOptions, roleTypeOrder, scriptModeOptions, state, typeLabels } from "../state.js";
import { getSettlementLabel } from "../replay/settlement-draft.js";
import { scheduleNotesBack } from "./notes-back.js";
import { roomOfGame } from "../rooms/guest-store.js";
import { keepRoom } from "../rooms/status.js";
import { renderThemeToggle } from "../theme.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { formatPhaseLabel, getAliveCount, getStandardSetup, getTotalPlayerCount, getTravellerPlayers } from "./notes-core.js";
import { renderPlayersTab } from "./notes-players-tab-render.js";
import { getClaimedRole } from "./notes-role-info.js";
import { renderRoleInfoRoleDatalists } from "./notes-role-info-fields.js";
import { renderNotesSaveAlert } from "./notes-save-alert.js";
import { renderCloudSummary } from "./notes-cloud-render.js";
import { isIncomingShareActive } from "./notes-share.js";
import { renderShareReceivePage, renderSharePanel } from "./notes-share-render.js";
import { captureSheetFocus, renderNotesSheet, restoreSheetFocus, syncNotesSheet } from "./notes-sheet.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { renderStorytellerTab } from "./notes-storyteller-render.js";
import { onSeatEditorMove } from "./notes-storyteller-view.js";
import { renderUnreadNotice } from "./notes-unread-notice.js";
import { parseTimelinePhase, rememberTimelineGroupState, renderInferenceTab, renderTimelineTab } from "./notes-timeline-render.js";

onNotesSpaceChange(clearTimerSpace);

// The site top bar is hidden on /notes, so these are the way out to the rest of the site.
function renderWikiLinks() {
  return `
    <nav class="notes-wiki-links" aria-label="站内导航">
      <a href="/" data-link>首页</a>
      <a href="/teams" data-link>组队</a>
      <a href="/roles" data-link>角色</a>
      <a href="/scripts" data-link>板子</a>
      <a href="/terms" data-link>术语</a>
    </nav>
  `;
}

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

function renderSetupRoleSource(draft) {
  const active = scriptModeOptions.find((option) => option.value === draft.scriptMode) || scriptModeOptions[0];
  return `
    <div class="note-field note-field--wide">
      <span>可选角色</span>
      <div class="notes-setup-segmented notes-setup-segmented--3" role="group" aria-label="可选角色">
        ${scriptModeOptions
          .map((option) => {
            const selected = option.value === active.value;
            return `<button type="button" class="notes-setup-segment${selected ? " is-selected" : ""}" data-notes-action="set-setup-script-mode" data-script-mode="${escapeHtml(option.value)}" aria-pressed="${selected ? "true" : "false"}">${escapeHtml(option.label)}</button>`;
          })
          .join("")}
      </div>
      <p class="notes-setup-segment-hint">${escapeHtml(active.description)}</p>
    </div>
  `;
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

function renderSetupSeatOptions(playerCount, selectedSeat) {
  return Array.from({ length: playerCount }, (_, index) => {
    const seat = index + 1;
    return `<option value="${seat}"${seat === selectedSeat ? " selected" : ""}>${seat}号位</option>`;
  }).join("");
}

function renderCustomRoleChip(role) {
  return `
    <button
      type="button"
      class="notes-custom-role-chip notes-custom-role-chip--${escapeHtml(role.type || "unknown")}"
      data-notes-action="remove-custom-role"
      data-role-id="${escapeHtml(role.id)}"
      aria-label="${escapeHtml(`移除${role.name}`)}"
    >
      <span>${escapeHtml(role.name)}</span>
      <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
      <strong aria-hidden="true">×</strong>
    </button>
  `;
}

function renderCustomRoleGroups(draft) {
  const selectedRoles = getCustomRoleOptionsFromIds(draft.customRoleIds, isBaseRole);
  if (!selectedRoles.length) {
    return `<div class="notes-custom-role-empty">未添加角色。</div>`;
  }

  return `
    <div class="notes-custom-role-groups">
      ${roleTypeOrder
        .map((type) => {
          const roles = selectedRoles.filter((role) => role.type === type);
          if (!roles.length) {
            return "";
          }

          return `
            <section class="notes-custom-role-group notes-custom-role-group--${escapeHtml(type)}">
              <h3>${escapeHtml(typeLabels[type] || type)} <span>${roles.length}</span></h3>
              <div class="notes-custom-role-chips">
                ${roles.map(renderCustomRoleChip).join("")}
              </div>
            </section>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderSetupRolePickerResults(
  roles,
  selectedRoleIds,
  action,
  emptyText,
  limit,
) {
  const visibleRoles = roles.slice(0, limit);
  const selected = new Set(selectedRoleIds || []);
  return `
    <div class="notes-role-picker-summary">
      <span>匹配 ${roles.length} 个，显示 ${visibleRoles.length} 个</span>
      ${roles.length > limit ? `<small>请继续输入关键词缩小范围</small>` : ""}
    </div>
    <div class="notes-role-picker-results">
      ${
        visibleRoles.length
          ? visibleRoles
              .map(
                (role) => `
                  <button
                    type="button"
                    class="notes-role-picker-item notes-role-picker-item--${escapeHtml(role.type || "unknown")}${selected.has(role.id) ? " is-selected" : ""}"
                    data-notes-action="${escapeHtml(action)}"
                    data-role-id="${escapeHtml(role.id)}"
                    aria-pressed="${selected.has(role.id) ? "true" : "false"}"
                  >
                    <strong>${escapeHtml(role.name)}</strong>
                    <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
                  </button>
                `,
              )
              .join("")
          : `<p class="notes-custom-role-empty">${escapeHtml(emptyText)}</p>`
      }
    </div>
  `;
}

function renderScriptImportList(label, items) {
  if (!items?.length) {
    return "";
  }
  return `
    <div class="notes-script-import-list">
      <strong>${escapeHtml(label)}</strong>
      <ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </div>
  `;
}

function renderScriptImportSkipped(count) {
  return count > 0
    ? `<p class="notes-script-import-hint">另有 ${escapeHtml(String(count))} 项不是角色 id（格式不对），已忽略。</p>`
    : "";
}

function renderScriptImportResult(result) {
  if (!result) {
    return "";
  }

  if (!result.ok) {
    return `
      <div id="setupScriptImportResult" class="notes-script-import-result">
        <p class="notes-setup-script-status notes-setup-script-status--error" role="alert">${escapeHtml(result.error || "导入失败。")}</p>
        ${renderScriptImportList("以下角色本站暂未收录：", result.unknown)}
        ${renderScriptImportSkipped(result.skipped)}
      </div>
    `;
  }

  const parts = [`镇民/外来者/爪牙/恶魔 ${result.baseCount} 个`];
  if (result.fabledCount) {
    parts.push(`传奇 ${result.fabledCount} 个`);
  }
  const title = result.name ? `「${result.name}」${result.author ? `（${result.author}）` : ""}` : "剧本";
  return `
    <div id="setupScriptImportResult" class="notes-script-import-result" role="status">
      <p class="notes-setup-script-status notes-setup-script-status--ok">已导入${escapeHtml(title)}：${escapeHtml(parts.join("，"))}。已替换原来选的角色。</p>
      ${renderScriptImportList("以下角色本站暂未收录，没有导入：", result.unknown)}
      ${renderScriptImportList("旅行者不在这里选，开局后在对局里添加：", result.travellers)}
      ${renderScriptImportList("以下角色不能放进自选角色，已跳过：", result.others)}
      ${renderScriptImportSkipped(result.skipped)}
    </div>
  `;
}

function renderScriptImportPanel(draft) {
  // Keep the panel open across re-renders, and open it to show a result (the result is dropped on the next
  // setup action, so after that the panel stays however the player left it).
  const open = Boolean(draft.scriptImportResult) || Boolean(document.querySelector("#setupScriptImport")?.open);
  return `
    <details id="setupScriptImport" class="notes-script-import"${open ? " open" : ""}>
      <summary>
        <strong>导入剧本 JSON</strong>
        <span>剧本工具导出的文件或文本</span>
      </summary>
      <div class="notes-script-import-body">
        <label class="note-field">
          <span>粘贴剧本 JSON</span>
          <textarea
            id="scriptImportText"
            data-setup-field="scriptImportText"
            rows="3"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder='[{"id":"_meta","name":"剧本名"},"washerwoman","imp"]'
          >${escapeHtml(draft.scriptImportText || "")}</textarea>
        </label>
        <div class="notes-script-import-actions">
          <button type="button" class="note-icon-button" data-notes-action="import-script-json">导入粘贴内容</button>
          <button type="button" class="note-icon-button" data-notes-action="pick-script-json">选择 JSON 文件</button>
          <input type="file" accept=".json,application/json,text/plain" data-notes-script-import hidden />
        </div>
        <p class="notes-script-import-hint">导入会替换已选的角色和传奇，剧本名会填进"名称"。</p>
        ${renderScriptImportResult(draft.scriptImportResult)}
      </div>
    </details>
  `;
}

function renderCustomRoleBuilder(draft) {
  const allRoles = getBaseRoleOptions();
  const selectedCount = getCustomRoleOptionsFromIds(draft.customRoleIds, isBaseRole).length;
  const matches = filterRoleOptions(
    allRoles,
    draft.customRoleQuery,
    draft.customRoleType,
  );

  return `
    <section class="notes-custom-roles">
      <div class="notes-custom-role-header">
        <div>
          <strong>自选角色</strong>
          <span>${selectedCount} / ${allRoles.length}</span>
        </div>
      </div>
      <div class="notes-custom-role-copy">
        <label class="note-field">
          <span>从已有剧本复制</span>
          <input
            data-setup-field="sourceScriptName"
            value="${escapeHtml(draft.sourceScriptName || "")}"
            list="scriptNameList"
            autocomplete="off"
            placeholder="输入剧本名"
          />
        </label>
        <button type="button" class="note-icon-button" data-notes-action="copy-script-roles">复制角色</button>
      </div>
      ${renderScriptImportPanel(draft)}
      ${renderScriptNameDatalist()}
      <div class="notes-role-picker-filters">
        <label class="note-field">
          <span>搜索角色</span>
          <input
            id="customRoleInput"
            name="customRoleQuery"
            data-setup-field="customRoleQuery"
            value="${escapeHtml(draft.customRoleQuery || "")}"
            list="allRoleNameList"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="输入角色名"
          />
        </label>
        <label class="note-field">
          <span>角色类型</span>
          <select data-setup-field="customRoleType">
            <option value="all"${draft.customRoleType === "all" ? " selected" : ""}>全部类型</option>
            ${roleTypeOrder
              .filter((type) => ["townsfolk", "outsider", "minion", "demon"].includes(type))
              .map(
                (type) =>
                  `<option value="${type}"${draft.customRoleType === type ? " selected" : ""}>${escapeHtml(typeLabels[type])}</option>`,
              )
              .join("")}
          </select>
        </label>
        <button type="button" class="note-icon-button" data-notes-action="refresh-custom-role-results">筛选</button>
      </div>
      <div class="notes-role-picker-actions">
        <button type="button" class="note-icon-button" data-notes-action="add-custom-role">添加精确匹配</button>
        <button type="button" class="note-icon-button" data-notes-action="add-filtered-custom-roles" ${matches.length ? "" : "disabled"}>批量添加当前显示</button>
        <button type="button" class="note-icon-button danger" data-notes-action="clear-custom-roles" ${selectedCount ? "" : "disabled"}>清空已选</button>
      </div>
      ${renderSetupRolePickerResults(matches, draft.customRoleIds, "toggle-setup-custom-role", "没有匹配角色。", 60)}
      ${renderAllRoleNameDatalist()}
      ${renderCustomRoleGroups(draft)}
    </section>
  `;
}

function renderFabledRoleGroups(draft) {
  const canEditFabled = isCustomRoleGame(draft) || isFreeRoleGame(draft);
  const selectedRoles = canEditFabled
    ? getCustomRoleOptionsFromIds(draft.fabledRoleIds, isFabledRole)
    : getSetupFabledRoleOptions(draft);
  if (!selectedRoles.length) {
    return `<div class="notes-custom-role-empty">未启用传奇。</div>`;
  }

  return `
    <div class="notes-custom-role-groups">
      <section class="notes-custom-role-group notes-custom-role-group--fabled">
        <h3>传奇角色 <span>${selectedRoles.length}</span></h3>
        <div class="notes-custom-role-chips">
          ${selectedRoles
            .map(
              (role) =>
                canEditFabled
                  ? `
                    <button
                      type="button"
                      class="notes-custom-role-chip notes-custom-role-chip--${escapeHtml(role.type || "unknown")}"
                      data-notes-action="remove-fabled-role"
                      data-role-id="${escapeHtml(role.id)}"
                      aria-label="${escapeHtml(`移除${role.name}`)}"
                    >
                      <span>${escapeHtml(role.name)}</span>
                      <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
                      <strong aria-hidden="true">×</strong>
                    </button>
                  `
                  : `
                    <span class="notes-custom-role-chip notes-custom-role-chip--${escapeHtml(role.type || "unknown")}">
                      <span>${escapeHtml(role.name)}</span>
                      <small>${escapeHtml(typeLabels[role.type] || role.type || "角色")}</small>
                    </span>
                  `,
            )
            .join("")}
        </div>
      </section>
    </div>
  `;
}

function renderFabledRoleBuilder(draft) {
  const canEditFabled = isCustomRoleGame(draft) || isFreeRoleGame(draft);
  const availableRoles = getSetupFabledRoleOptions(draft);
  const selectedCount = canEditFabled
    ? getCustomRoleOptionsFromIds(draft.fabledRoleIds, isFabledRole).length
    : availableRoles.length;
  const totalCount = canEditFabled ? getFabledRoleOptions().length : availableRoles.length;
  const matches = canEditFabled
    ? filterRoleOptions(availableRoles, draft.fabledRoleQuery)
    : [];

  return `
    <section class="notes-custom-roles notes-fabled-roles">
      <div class="notes-custom-role-header">
        <div>
          <strong>传奇角色</strong>
          <span>${selectedCount} / ${totalCount}</span>
        </div>
      </div>
      ${
        canEditFabled
          ? `
            <div class="notes-custom-role-control">
              <label class="note-field">
                <span>添加传奇角色</span>
                <input
                  id="fabledRoleInput"
                  name="fabledRoleQuery"
                  data-setup-field="fabledRoleQuery"
                  value="${escapeHtml(draft.fabledRoleQuery || "")}"
                  list="fabledRoleNameList"
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck="false"
                  placeholder="输入传奇角色名"
                />
              </label>
              <button type="button" class="note-icon-button" data-notes-action="refresh-fabled-role-results">筛选</button>
            </div>
            <div class="notes-role-picker-actions">
              <button type="button" class="note-icon-button" data-notes-action="add-fabled-role">添加精确匹配</button>
              <button type="button" class="note-icon-button" data-notes-action="add-filtered-fabled-roles" ${matches.length ? "" : "disabled"}>批量添加当前显示</button>
            </div>
            ${renderSetupRolePickerResults(matches, draft.fabledRoleIds, "toggle-setup-fabled-role", "没有匹配传奇角色。", 40)}
            ${renderFabledRoleNameDatalist(availableRoles)}
          `
          : ""
      }
      ${renderFabledRoleGroups(draft)}
    </section>
  `;
}

// The three base editions, looked up by their stable englishName rather than a guessed id.
const BASE_SCRIPT_ENGLISH_NAMES = ["trouble-brewing", "bad-moon-rising", "sects-and-violets"];
const PLAYED_SCRIPT_LIMIT = 6;

// First use shows the three base editions. Once games exist, the scripts played most come first
// (ties: the more recently played one), then any base edition not played yet.
// The selected script always gets a chip, even when it falls outside the top list.
function getSetupScriptChoices(games, selectedScriptId = "") {
  const playCounts = new Map();
  (Array.isArray(games) ? games : []).forEach((game) => {
    const script = game?.scriptMode === "script" ? getGameScript(game) : null;
    if (script) {
      playCounts.set(script.id, (playCounts.get(script.id) || 0) + 1);
    }
  });
  // Map keeps first-seen order and games[0] is the latest, so a stable sort breaks ties by recency.
  const ranked = [...playCounts.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, PLAYED_SCRIPT_LIMIT);
  const selectedEntry = ranked.slice(PLAYED_SCRIPT_LIMIT).find(([scriptId]) => scriptId === selectedScriptId);
  const playedScripts = [...top, ...(selectedEntry ? [selectedEntry] : [])]
    .map(([scriptId, count]) => ({ script: state.scripts.find((item) => item.id === scriptId), count }));
  const shownIds = new Set(playedScripts.map(({ script }) => script.id));
  const baseScripts = BASE_SCRIPT_ENGLISH_NAMES
    .map((englishName) => state.scripts.find((script) => script.englishName === englishName))
    .filter((script) => script && !shownIds.has(script.id))
    .map((script) => ({ script, count: 0 }));
  const choices = [...playedScripts, ...baseScripts];
  const selectedScript = state.scripts.find((script) => script.id === selectedScriptId);
  if (selectedScript && !choices.some(({ script }) => script.id === selectedScript.id)) {
    choices.push({ script: selectedScript, count: 0 });
  }
  return choices;
}

function scriptMatchStatus(script, text, tone = "ok") {
  return script.nightOrderEstimated
    ? { text: text + "。夜序为推算结果，请在开局前核对原剧本。", tone: "warn" }
    : { text, tone };
}

function getSetupScriptStatus(draft) {
  if (draft.setupError) {
    return { text: draft.setupError, tone: "error" };
  }

  const query = String(draft.scriptQuery || "").trim();
  if (query) {
    const { script, exact, alternatives } = resolveScriptQuery(query);
    if (!script) {
      return { text: `找不到“${query}”，换个名字试试。`, tone: "warn" };
    }
    if (exact) {
      return scriptMatchStatus(script, `将使用：${script.name}`);
    }
    return scriptMatchStatus(script, `将使用：${script.name}（模糊匹配${alternatives ? `，另有 ${alternatives} 个剧本也匹配` : ""}）`, "warn");
  }

  const selected = state.scripts.find((script) => script.id === draft.scriptId);
  return selected
    ? scriptMatchStatus(selected, `已选：${selected.name}`)
    : { text: "请选择剧本。", tone: "muted" };
}

function renderSetupScriptStatus(draft) {
  const status = getSetupScriptStatus(draft);
  return `<p id="setupScriptStatus" class="notes-setup-script-status notes-setup-script-status--${status.tone}" aria-live="polite">${escapeHtml(status.text)}</p>`;
}

function renderSetupScriptPicker(notes, draft) {
  const choices = getSetupScriptChoices(notes.games, draft.scriptId);
  return `
    <div class="note-field note-field--wide notes-setup-scripts">
      <span>剧本</span>
      <div class="notes-setup-script-chips" role="group" aria-label="常用剧本">
        ${choices
          .map(({ script, count }) => {
            const selected = script.id === draft.scriptId;
            return `
              <button
                type="button"
                class="notes-setup-script-chip${selected ? " is-selected" : ""}"
                data-notes-action="select-setup-script"
                data-script-id="${escapeHtml(script.id)}"
                aria-pressed="${selected ? "true" : "false"}"
              >
                <strong>${escapeHtml(script.name)}</strong>
                ${count ? `<small>${count} 局</small>` : ""}
              </button>
            `;
          })
          .join("")}
      </div>
      <label class="note-field notes-setup-script-search">
        <span>更多剧本</span>
        <input
          id="setupScriptQuery"
          name="scriptQuery"
          data-setup-field="scriptQuery"
          value="${escapeHtml(draft.scriptQuery || "")}"
          list="scriptNameList"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="搜索其他剧本名"
        />
      </label>
      ${renderScriptNameDatalist()}
      ${renderSetupScriptStatus(draft)}
    </div>
  `;
}

function renderSetupFabledBlock(draft) {
  const isScriptMode = !isCustomRoleGame(draft) && !isFreeRoleGame(draft);
  if (isScriptMode && !getSetupFabledRoleOptions(draft).length) {
    return `<p class="notes-setup-more-note">${draft.scriptId ? "该剧本没有传奇角色。" : "选好剧本后显示剧本自带的传奇角色。"}</p>`;
  }
  return renderFabledRoleBuilder(draft);
}

function getSetupMoreSummary(draft, displayTitle) {
  const fabledCount = isCustomRoleGame(draft) || isFreeRoleGame(draft)
    ? getCustomRoleOptionsFromIds(draft.fabledRoleIds, isFabledRole).length
    : getSetupFabledRoleOptions(draft).length;
  return `${displayTitle}${fabledCount ? ` · 传奇 ${fabledCount}` : ""}`;
}

// Typing in 更多剧本 must not re-render the page (that would drop focus), so the parts that depend on
// the chosen script are patched in place.
export function refreshSetupScriptSelection({ scriptChanged = true } = {}) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const status = document.querySelector("#setupScriptStatus");
  if (status) {
    // Update the aria-live region in place; replacing the node would stop screen readers announcing it.
    const { text, tone } = getSetupScriptStatus(draft);
    status.textContent = text;
    status.className = `notes-setup-script-status notes-setup-script-status--${tone}`;
  }
  document.querySelectorAll(".notes-setup-script-chip").forEach((chip) => {
    const selected = chip.dataset.scriptId === draft.scriptId;
    chip.classList.toggle("is-selected", selected);
    chip.setAttribute("aria-pressed", selected ? "true" : "false");
  });
  const fabledSlot = scriptChanged ? document.querySelector("#setupFabledSlot") : null;
  if (fabledSlot) {
    fabledSlot.innerHTML = renderSetupFabledBlock(draft);
  }
  const summary = document.querySelector("#setupMoreSummary");
  if (summary) {
    const notes = ensureNotesState();
    const displayTitle = String(draft.title || "").trim() || `第 ${notes.games.length + 1} 局`;
    summary.textContent = getSetupMoreSummary(draft, displayTitle);
  }
}

function renderSetupPage(notes) {
  const draft = state.notes.ui.setupDraft || createDefaultSetupDraft();
  const config = getStandardSetup(draft.playerCount);
  const isStorytellerMode = draft.mode === "storyteller";
  const isCustomScriptMode = draft.scriptMode === "custom";
  const defaultTitle = `第 ${notes.games.length + 1} 局`;
  const displayTitle = String(draft.title || "").trim() || defaultTitle;
  // Keep 更多设置 open across re-renders (e.g. after toggling a fabled role inside it).
  const moreOpen = Boolean(document.querySelector("#notesSetupMore")?.open);

  document.title = "创建对局房间";
  app.innerHTML = `
    <section class="notes-setup">
      ${renderNotesSaveAlert("setup")}
      <div class="notes-setup-panel">
        <p class="eyebrow">对局房间</p>
        <h1>创建对局</h1>

        <form id="notesSetupForm" class="notes-setup-form" novalidate>
          <div class="note-field note-field--wide">
            <span>记录视角</span>
            <div class="notes-setup-segmented" role="group" aria-label="记录视角">
              ${noteModeOptions
                .map((option) => {
                  const selected = option.value === draft.mode;
                  return `<button type="button" class="notes-setup-segment${selected ? " is-selected" : ""}" data-notes-action="set-setup-mode" data-mode="${escapeHtml(option.value)}" aria-pressed="${selected ? "true" : "false"}">${escapeHtml(option.label)}</button>`;
                })
                .join("")}
            </div>
          </div>

          ${renderSetupRoleSource(draft)}

          ${
            isFreeRoleGame(draft)
              ? ""
              : isCustomScriptMode
              ? `
                <label class="note-field note-field--wide">
                  <span>名称</span>
                  <input
                    name="scriptName"
                    data-setup-field="scriptName"
                    value="${escapeHtml(draft.scriptName)}"
                    autocomplete="off"
                    placeholder="${escapeHtml(CUSTOM_ROLE_SOURCE_NAME)}"
                  />
                </label>
                ${renderCustomRoleBuilder(draft)}
              `
              : renderSetupScriptPicker(notes, draft)
          }

          <div class="notes-setup-grid">
            <label class="note-field">
              <span>人数</span>
              <select name="playerCount" data-setup-field="playerCount">
                ${Array.from({ length: 11 }, (_, index) => {
                  const count = index + 5;
                  return `<option value="${count}"${count === draft.playerCount ? " selected" : ""}>${count} 人</option>`;
                }).join("")}
              </select>
            </label>

            ${
              isStorytellerMode
                ? `
                  <div class="notes-setup-static-field">
                    <span>自己所在位置</span>
                    <strong>说书人</strong>
                  </div>
                `
                : `
                  <label class="note-field">
                    <span>自己所在位置</span>
                    <select name="selfSeat" data-setup-field="selfSeat">
                      ${renderSetupSeatOptions(draft.playerCount, draft.selfSeat)}
                    </select>
                  </label>
                `
            }
          </div>

          <div class="notes-setup-preview">
            <span>镇民 ${config.townsfolk} / 外来者 ${config.outsider} / 爪牙 ${config.minion} / 恶魔 ${config.demon}</span>
          </div>

          ${
            draft.setupError && draft.scriptMode !== "script"
              ? `<p class="notes-setup-script-status notes-setup-script-status--error" role="alert">${escapeHtml(draft.setupError)}</p>`
              : ""
          }

          ${renderRoster(draft, notes.games[0], getNotesSpaceId())}
          <details id="notesSetupMore" class="notes-setup-more"${moreOpen ? " open" : ""}>
            <summary>
              <strong>更多设置</strong>
              <span id="setupMoreSummary">${escapeHtml(getSetupMoreSummary(draft, displayTitle))}</span>
            </summary>
            <div class="notes-setup-more-body">
              <label class="note-field note-field--wide">
                <span>局名</span>
                <input
                  name="title"
                  data-setup-field="title"
                  value="${escapeHtml(displayTitle)}"
                  autocomplete="off"
                />
              </label>
              <div id="setupFabledSlot">${renderSetupFabledBlock(draft)}</div>
            </div>
          </details>

          <div class="notes-setup-actions">
            <button type="button" class="primary-link" data-notes-action="create-game">创建并进入对局</button>
            <button type="button" class="secondary-link" data-notes-action="cancel-create">返回对局房间</button>
          </div>
        </form>
      </div>
    </section>
  `;
}

function renderSavedGameCard(game, selectedGameIds) {
  const aliveCount = getAliveCount(game);
  const isSelected = selectedGameIds.includes(game.id);
  const isFavorite = Boolean(game.favorite);

  return `
    <article
      class="notes-saved-item${isSelected ? " is-selected" : ""}${isFavorite ? " is-favorite" : ""}"
      data-game-id="${escapeHtml(game.id)}"
    >
      <div class="notes-saved-swipe-actions notes-saved-swipe-actions--star" aria-hidden="true">
        <span>${isFavorite ? "取消星标" : "加星"}</span>
      </div>
      <div class="notes-saved-swipe-actions notes-saved-swipe-actions--delete" aria-hidden="true">
        <span>删除</span>
      </div>
      <div class="notes-saved-swipe" data-swipe-game-id="${escapeHtml(game.id)}">
        <label class="notes-saved-check" aria-label="选择「${escapeHtml(game.title)}」">
          <input
            type="checkbox"
            data-notes-action="toggle-saved-selection"
            data-game-id="${escapeHtml(game.id)}"
            ${isSelected ? "checked" : ""}
          />
          <span></span>
        </label>
        <button
          type="button"
          class="notes-saved-star${isFavorite ? " is-active" : ""}"
          data-notes-action="toggle-game-favorite"
          data-game-id="${escapeHtml(game.id)}"
          aria-pressed="${isFavorite ? "true" : "false"}"
          aria-label="${isFavorite ? "取消星标" : "加星"}「${escapeHtml(game.title)}」"
        >★</button>
        <button
          type="button"
          class="notes-saved-card"
          data-notes-action="open-game"
          data-game-id="${escapeHtml(game.id)}"
        >
          <strong>${game.endedAt ? "已结束 · " : ""}${escapeHtml(game.title)}</strong>
          <span>${escapeHtml(game.scriptName || "未选剧本")}</span>
          <small>${escapeHtml(formatPhaseLabel(game.phaseType, game.phaseNumber))} / 存活 ${aliveCount} / ${getTotalPlayerCount(game)}</small>
        </button>
        <div class="notes-saved-side">
          <button
            type="button"
            class="notes-saved-share"
            data-notes-action="share-game"
            data-game-id="${escapeHtml(game.id)}"
            data-sheet-trigger="share"
            aria-label="分享「${escapeHtml(game.title)}」"
          >分享</button>
          <button
            type="button"
            class="notes-saved-delete"
            data-notes-action="delete-saved-game"
            data-game-id="${escapeHtml(game.id)}"
            aria-label="删除「${escapeHtml(game.title)}」"
          >删除</button>
        </div>
      </div>
    </article>
  `;
}

// Games of the v1 / v2 app wait on 「我的」 until they are claimed. The list says so: without it a returning user
// sees an empty list and takes the games for lost.
function renderPendingNotice(pending) {
  return pending
    ? `<p class="unread-games">有 ${pending} 局对局来自旧版应用，还没有放进这个列表。<a class="notes-pending-link" href="/profile#account" data-link>去「我的」页认领 ›</a></p>`
    : "";
}

function renderNotesHome(notes) {
  const selectedGameIds = state.notes.ui.selectedSavedGameIds || [];
  const savedGames = [...notes.games].sort((a, b) => {
    if (Boolean(a.favorite) !== Boolean(b.favorite)) {
      return a.favorite ? -1 : 1;
    }

    return (
      new Date(b.updatedAt || b.createdAt).getTime() -
      new Date(a.updatedAt || a.createdAt).getTime()
    );
  });
  const selectedCount = selectedGameIds.length;
  const { pending } = getNotesImportOptions();

  document.title = "对局房间";
  app.innerHTML = `
    <section class="notes-home">
      ${renderNotesSaveAlert("home")}
      <div class="notes-home-panel">
        <div class="notes-home-top">
          <h1>对局房间</h1>
          <div class="notes-home-links">
            ${renderWikiLinks()}
            ${renderThemeToggle("notes-theme-toggle")}
          </div>
        </div>
        <div class="notes-home-actions">
          <button type="button" class="primary-link" data-notes-action="new-game">创建对局</button>
          <a class="secondary-link" href="/board" data-link>加入房间</a>
        </div>
        <div class="notes-home-import">
          <span>有备份，或收到了对局文件？</span>
          <button type="button" data-notes-action="import-games">导入备份</button>
          <input type="file" accept=".json,application/json" data-notes-import hidden />
        </div>
        ${renderCloudSummary()}
      </div>

      ${
        notes.games.length
          ? `
            <section class="notes-home-saved" id="notesSavedSection">
              <div class="notes-panel-header">
                <div>
                  <p class="eyebrow">已保存对局</p>
                </div>
                <div class="notes-saved-bulk-actions">
                  <button type="button" class="secondary-link" data-notes-action="select-all-saved-games">全选</button>
                  <button type="button" class="secondary-link" data-notes-action="clear-saved-selection" ${selectedCount ? "" : "disabled"}>取消选择</button>
                  <button type="button" class="secondary-link danger" data-notes-action="delete-selected-games" ${selectedCount ? `aria-label="删除已选择的 ${selectedCount} 个对局"` : "disabled"}>删除${selectedCount ? ` ${selectedCount}` : ""}</button>
                </div>
              </div>
              ${renderPendingNotice(pending)}
              ${renderUnreadNotice()}
              <div class="notes-saved-list">
                ${savedGames.filter(game => !game.archived).map(game => renderSavedGameCard(game, selectedGameIds)).join("")}
                ${savedGames.some(game => game.archived) ? `
                  <details class="notes-archive" ${selectedCount ? "open" : ""}>
                    <summary>已归档（${savedGames.filter(game => game.archived).length}）</summary>
                    ${savedGames.filter(game => game.archived).map(game => renderSavedGameCard(game, selectedGameIds)).join("")}
                  </details>` : ""}
              </div>
            </section>
          `
          : `
            <section class="notes-home-empty">
              ${renderPendingNotice(pending)}
              ${renderUnreadNotice({ empty: pending ? "" : "暂无保存对局。" })}
            </section>
          `
      }
      ${renderSharePanel()}
    </section>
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
    const focusTarget = [...(app.querySelectorAll?.("[data-focus-key]") || [])].find(
      (element) => element.dataset.focusKey === focusKey,
    );
    focusTarget?.focus?.({ preventScroll: true });
  }
  restoreSheetFocus(sheetFocus);
  if (pageScrollY !== null && window.scrollY !== pageScrollY) {
    window.scrollTo?.(window.scrollX || 0, pageScrollY);
  }
  applySeatAngles(app);
}

// The CSP (style-src 'self') blocks style="" attributes, so seat positions are set through the CSSOM instead.
export function applySeatAngles(root) {
  root?.querySelectorAll?.("[data-seat-angle]").forEach((element) => {
    element.style.setProperty("--seat-angle", `${Number(element.dataset.seatAngle) || 0}deg`);
  });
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

  // /notes?share=<令牌>: the preview of a shared game comes first, until it is saved or cancelled.
  if (isIncomingShareActive()) {
    renderShareReceivePage();
  } else if (notes.ui.screen === "setup") {
    renderSetupPage(notes);
  } else if (notes.ui.screen !== "game" || !game) {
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
