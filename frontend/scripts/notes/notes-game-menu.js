import { getJinxesForRoleIds, getJinxRoleLabel, isJinxObservedForRoleIds } from "../catalog-helpers.js";
import { getGameScriptName } from "../game-script.js";
import { icon } from "../icons.js";
import { findCatalogRole, getAvailableTravellerOptions, getClaimRoleOptions, getGameScript, getRoomFabledRoleOptions, getRoomRoleOptions, getRoomTokenRoleOptions, isCustomRoleGame, isFreeRoleGame } from "../notes-claims.js";
import { getDefaultTravellerJoinedDay, getDraftOrPlayer, getNotesSpaceId } from "../notes-state.js";
import { getSettlementLabel } from "../replay/settlement-draft.js";
import { roomOfGame } from "../rooms/guest-store.js";
import { roomState } from "../rooms/status.js";
import { CUSTOM_ROLE_SOURCE_NAME, FREE_ROLE_SOURCE_NAME, noteModeOptions, roleTypeOrder, state, typeLabels } from "../state.js";
import { renderThemeToggle } from "../theme.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { countOpenTasks, renderChecklist } from "./field-kit.js";
import { renderMenuRow, renderTile } from "./notes-chrome.js";
import { getStandardSetup, getTravellerPlayers } from "./notes-core.js";
import { history } from "./notes-history.js";
import { actualPhase, isLivePhase, phaseIndex } from "./notes-replay.js";
import { getClaimedRole } from "./notes-role-info.js";
import { renderRecordSheet } from "./notes-record-render.js";
import { renderSwap } from "./notes-roster.js";
import { renderNotesSheet } from "./notes-sheet.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { renderTimerPanel } from "./notes-timers.js";

/**
 * 「更多」: every tool of a game that is not on its bar, and the sheets its tiles open. state.notes.ui.menu says which one
 * is shown. The bar is shared by both modes, so what a storyteller's page must not show while 隐藏私密信息 is on
 * (isStoryShielded: true roles, private notes) has to stay out of here too.
 */

const renderMenuSheet = (sheet) => renderNotesSheet({ closeAction: "close-menu", ...sheet, className: `notes-menu-sheet ${sheet.className || ""}`.trim() });

function getClaimedRoleIds(game) {
  return new Set(
    game.players
      .map((player) => getClaimedRole(getDraftOrPlayer(player), game)?.id || "")
      .filter(Boolean),
  );
}

function renderScriptRole(role, selectedRoleIds) {
  const isSelected = selectedRoleIds.has(role.id);
  return `
    <article class="notes-script-sheet-role${isSelected ? " is-selected" : ""}">
      <div class="notes-script-sheet-role-title">
        <strong>${escapeHtml(role.name)}</strong>
        ${isSelected ? "<span>有人自称</span>" : ""}
      </div>
      <p>${escapeHtml(role.ability || role.detail?.abilitySummary || "无能力文本")}</p>
    </article>
  `;
}

function getObservedRoleIds(game) {
  const roleOptions = getClaimRoleOptions(game);
  const roleIds = getClaimedRoleIds(game);

  game.players.forEach((player) => {
    const trueRole = findCatalogRole(getDraftOrPlayer(player).trueRole, roleOptions);
    if (trueRole?.id) {
      roleIds.add(trueRole.id);
    }
  });

  return roleIds;
}

function renderJinxRules(jinxes, observedRoleIds) {
  if (!jinxes.length) {
    return "";
  }

  return `
    <section class="notes-script-sheet-jinxes">
      <h3>相克规则</h3>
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

const isWithoutScript = (game) => isCustomRoleGame(game) || isFreeRoleGame(game);

function getRoleSourceLabel(game) {
  if (isFreeRoleGame(game)) return FREE_ROLE_SOURCE_NAME;
  if (isCustomRoleGame(game)) return CUSTOM_ROLE_SOURCE_NAME;
  return "当前剧本";
}

// The abilities and jinxes of the script. A player's game only: what is marked 已出现 looks at the true roles too.
function renderScriptSheet(game) {
  const script = getGameScript(game);
  const roles = getRoomRoleOptions(game);
  const selectedRoleIds = getClaimedRoleIds(game);
  const jinxes = getJinxesForRoleIds(roles.map((role) => role.id), {
    sourceScriptId: script?.id || "",
  });
  const groups = roleTypeOrder
    .map((type) => ({ type, roles: roles.filter((role) => role.type === type) }))
    .filter((group) => group.roles.length);

  return renderMenuSheet({
    id: "script",
    label: "当前剧本角色",
    title: `<span class="notes-own-name">${escapeHtml(script?.name || getGameScriptName(game, state.scripts) || "可选角色")}</span>`,
    className: "notes-script-sheet",
    scrollKey: "script-sheet",
    body: `
        <p class="notes-menu-hint">${escapeHtml(getRoleSourceLabel(game))}，${roles.length} 个角色</p>
        ${groups
          .map(
            (group) => `
              <section class="notes-script-sheet-group" data-type="${escapeHtml(group.type)}">
                <h3>${escapeHtml(typeLabels[group.type] || group.type)}</h3>
                ${group.roles.map((role) => renderScriptRole(role, selectedRoleIds)).join("")}
              </section>
            `,
          )
          .join("")}
        ${renderJinxRules(jinxes, getObservedRoleIds(game))}
    `,
  });
}

function renderRoleChip(role, extra = "") {
  return `
    <span class="notes-room-role-chip" data-type="${escapeHtml(role.type || "")}">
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
  const lastDay = getDefaultTravellerJoinedDay(game);
  const section = (title, note, body) => `
    <section class="notes-room-role-section">
      <div class="notes-room-role-header"><h3>${title}</h3><span>${note}</span></div>
      ${body}
    </section>`;
  const chips = (list) => (list.length ? `<div class="notes-room-role-list">${list.join("")}</div>` : "");

  return `
    ${section("旅行者", travellerPlayers.length ? `${travellerPlayers.length} 位在场` : "可在开局后加入", `
      ${chips(travellerPlayers.map((player) => renderRoleChip(
        {
          name: `${player.seat}号 ${player.claim || player.trueRole || "旅行者"}${player.joinedDay > 1 ? `（第 ${player.joinedDay} 天加入）` : ""}`,
          type: "traveller",
        },
        `<button type="button" class="notes-icon-button" data-notes-action="remove-traveller" data-player-id="${escapeHtml(player.id)}" aria-label="${escapeHtml(`移除${player.seat}号旅行者`)}">${icon("close")}</button>`,
      )))}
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
            ${Array.from({ length: lastDay }, (_, index) => index + 1)
              .map((day) => `<option value="${day}"${day === lastDay ? " selected" : ""}>第 ${day} 天</option>`)
              .join("")}
          </select>
        </label>
        <button type="button" class="primary-link" data-notes-action="add-traveller" ${travellerOptions.length ? "" : "disabled"}>添加</button>
      </div>
    `)}
    ${section("传奇角色", fabledRoles.length ? `${fabledRoles.length} 个已启用` : "未启用",
      chips(fabledRoles.map((role) => renderRoleChip(role))) ||
        `<p class="notes-menu-hint">${isWithoutScript(game) ? "可在创建时添加。" : "当前剧本无传奇。"}</p>`)}
    ${tokenRoles.length ? section("标记", `${tokenRoles.length} 个剧本标记`, chips(tokenRoles.map((role) => renderRoleChip(role)))) : ""}
  `;
}

// 局名、剧本、人数、阵容数量。
function renderAbout(game) {
  const config = getStandardSetup(game.playerCount);
  const travellers = getTravellerPlayers(game).length;
  const line = [
    getGameScriptName(game, state.scripts) || (isWithoutScript(game) ? getRoleSourceLabel(game) : "未选剧本"),
    `${game.playerCount} 人`,
    travellers ? `旅行者 ${travellers}` : "",
    `${getOptionLabel(noteModeOptions, game.mode)}视角`,
    isWithoutScript(game) ? `${getRoomRoleOptions(game).length} 个角色` : "",
    game.archived ? "已归档" : game.endedAt ? "已结束" : "",
  ].filter(Boolean).join("，");
  return `
    <div class="notes-more-about">
      <strong>${escapeHtml(game.title)}</strong>
      <span>${escapeHtml(line)}</span>
      <span>镇民 ${config.townsfolk} / 外来者 ${config.outsider} / 爪牙 ${config.minion} / 恶魔 ${config.demon}</span>
    </div>
  `;
}

function renderTiles(game) {
  const isPlayer = game.mode !== "storyteller";
  const isShielded = isStoryShielded(game);
  const hasRoles = Boolean(getGameScript(game) || getRoomRoleOptions(game).length);
  const sheet = (menu) => ({ action: "open-menu", "data-menu": menu });
  return [
    { name: "timer", label: "计时器和常亮", ...sheet("timers") },
    isPlayer && { name: "list", label: isWithoutScript(game) ? "可选角色" : "剧本", ...sheet("script"), disabled: !hasRoles },
    { name: "wiki", label: "角色百科", href: "/roles" },
    !isShielded && { name: "check", label: `待确认 ${countOpenTasks(game)}`, ...sheet("checklist") },
    { name: "swap", label: "交换座位", ...sheet("swap") },
    { name: "redo", label: "重做", action: "redo", disabled: !history.canRedo(game) },
    // A player has it at the foot of the page; a storyteller only on 时间线.
    !isPlayer && !isShielded && { name: "create", label: "记一条信息", action: "open-record" },
    !isPlayer && { name: "teams", label: "多人房间", note: roomState(game.id), action: "host-room", "data-game-id": game.id },
    !isPlayer && { name: "hide", label: isShielded ? "显示私密信息" : "隐藏私密信息", action: "toggle-story-privacy" },
  ].filter(Boolean).map(renderTile).join("");
}

// These three windows show true roles or private notes: no way in while the private information is hidden.
function renderReviewRows(game) {
  if (isStoryShielded(game)) return "";
  return [
    game.endedAt && { label: "复盘报告", action: "post-report" },
    game.endedAt && { label: getSettlementLabel(game), action: "settlement" },
    { label: "历史回放", action: "phase-replay" },
  ].filter(Boolean).map(renderMenuRow).join("");
}

function renderHistoryNote(game) {
  const notes = [];
  if (isStoryShielded(game)) {
    notes.push(`私密信息隐藏时，${game.endedAt ? "复盘报告、历史回放和赛后结算" : "历史回放"}也不显示。`);
  }
  if (phaseIndex(game) < phaseIndex(actualPhase(game)) && !game.phaseSnapshots?.[phaseIndex(game)]) {
    notes.push("该阶段没有快照，无法还原当时的判断。");
  }
  return notes.map((note) => `<p class="notes-menu-hint">${note}</p>`).join("");
}

function renderRows(game) {
  const isPlayer = game.mode !== "storyteller";
  const travellers = getTravellerPlayers(game).length;
  // A game made from the seats of a room: back to it, for the ring and what the storyteller has sent (an app on the
  // home screen has no back button).
  const room = isPlayer ? roomOfGame(game.id, getNotesSpaceId()) : "";
  const team = /^team-[a-f0-9-]{36}$/.test(game.id) ? game.id.slice(5) : "";
  const canCorrect = game.phaseSnapshots?.[phaseIndex(game)] && !isLivePhase(game, game);
  return [
    room && { label: "回到房间", href: `/board#room-${room}` },
    team && { label: "返回小队 · 发布复盘", href: `/teams?round=${team}` },
    { label: "旅行者和传奇角色", value: travellers ? `旅行者 ${travellers}` : "", action: "open-menu", "data-menu": "room-roles" },
    { label: "分享这一局", action: "share-game", "data-game-id": game.id },
    isPlayer && { label: "导出", action: "export-game" },
    isPlayer && { label: "保存", action: "save-game" },
  ].filter(Boolean).map(renderMenuRow).join("") +
    renderReviewRows(game) +
    (canCorrect ? renderMenuRow({ label: "用当前判断修正历史判断", action: "correct-history" }) : "") +
    renderHistoryNote(game);
}

// Ending the game leaves the menu open, as what comes next is in it: 复盘报告, 赛后结算, 归档. (A storyteller's own page
// goes on with them, see showGameEnd.) Deleting is rare and cannot be undone: it stands apart, and still asks first.
function renderEndings(game) {
  const isMenuItem = game.mode === "storyteller" ? "data-menu-item" : "";
  return `
    <div class="notes-more-end">
      <button type="button" class="notes-more-button${game.endedAt ? "" : " is-end"}" data-notes-action="game-end" ${isMenuItem}>${icon("flag")}${game.endedAt ? "继续对局" : "结束对局"}</button>
      <button type="button" class="notes-more-button" data-notes-action="game-archive" ${isMenuItem}>${icon("archive")}${game.archived ? "取消归档" : game.endedAt ? "归档" : "结束并归档"}</button>
      ${game.mode === "storyteller" ? "" : `<button type="button" class="notes-more-delete" data-notes-action="delete-game" data-menu-item>${icon("delete")}删除这局</button>`}
    </div>
  `;
}

function renderMoreSheet(game) {
  return renderMenuSheet({
    id: "more",
    label: "更多工具",
    title: "更多",
    className: "notes-more-sheet",
    scrollKey: "more-sheet",
    body: `
      ${renderAbout(game)}
      <div class="notes-tiles">${renderTiles(game)}</div>
      <div class="notes-menu-rows">
        ${renderRows(game)}
        <div class="notes-menu-row"><span>外观</span>${renderThemeToggle("notes-theme-toggle")}</div>
      </div>
      ${renderEndings(game)}
    `,
  });
}

/** The timers' sheet; also over the hidden page, where nothing else of the game may show. */
export function renderTimersSheet() {
  if (state.notes.ui.menu !== "timers") return "";
  return renderMenuSheet({ id: "timers", label: "计时器和常亮", title: "计时器和常亮", className: "notes-timers-sheet", body: renderTimerPanel() });
}

/** The menu that is open for this game, or "". */
export function renderGameMenu(game) {
  const { menu } = state.notes.ui;
  if (menu === "more") return renderMoreSheet(game);
  if (menu === "timers") return renderTimersSheet();
  if (menu === "script" && game.mode !== "storyteller") return renderScriptSheet(game);
  if (menu === "record" && !isStoryShielded(game)) return renderRecordSheet(game);
  if (menu === "swap") {
    return renderMenuSheet({ id: "swap", label: "交换座位", title: "交换座位", body: renderSwap(game) });
  }
  if (menu === "room-roles") {
    return renderMenuSheet({ id: "room-roles", label: "旅行者和传奇角色", title: "旅行者和传奇角色", className: "notes-room-roles-sheet", scrollKey: "room-roles-sheet", body: renderRoomRoleTools(game) });
  }
  if (menu === "checklist" && !isStoryShielded(game)) {
    return renderMenuSheet({ id: "checklist", label: "待确认", title: `待确认 ${countOpenTasks(game)}`, className: "notes-checklist-sheet", scrollKey: "checklist-sheet", body: renderChecklist(game) });
  }
  return "";
}
