import { getGameScript, isCustomRoleGame, isFreeRoleGame } from "../notes-claims.js";
import { getDraftOrPlayer } from "../notes-state.js";
import { escapeHtml } from "../utils.js";
import { getOverviewSecondaryText, isOwnSeat, isTravellerPlayer } from "./notes-core.js";
import { renderPlayerCycleField } from "./notes-player-render.js";
import { getRoleInfoSummary, getRoleInfoSummaryData } from "./notes-role-info.js";
import { getAcquiredAbilitySummary } from "./notes-acquired-abilities.js";

function renderOverviewJudgementControls(player) {
  return `
    <div class="notes-overview-judgement-controls">
      ${renderPlayerCycleField(player, "alignment", "判断")}
      ${renderPlayerCycleField(player, "condition", "醉/毒")}
    </div>
  `;
}

export function renderOverviewClaimInput(player, game) {
  const script = getGameScript(game);
  const placeholder = script || isCustomRoleGame(game) || isFreeRoleGame(game) ? "身份" : "先选剧本";

  // Names of 5+ characters (图书管理员) only fit the narrow phone column set closer together.
  const longClass = [...String(player.claim || "")].length >= 5 ? " is-long" : "";

  return `
    <input
      class="notes-overview-claim-input${longClass}"
      data-player-id="${escapeHtml(player.id)}"
      data-field="claim"
      list="roleNameList"
      value="${escapeHtml(player.claim)}"
      placeholder="${escapeHtml(placeholder)}"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      aria-label="输入自称身份"
    />
  `;
}

function renderSummaryTag(item) {
  return `
    <span class="notes-summary-tag${item.source === "acquired" ? " notes-summary-tag--acquired" : ""}" title="${escapeHtml(
      [item.roleName, item.phaseTitle].filter(Boolean).join(" "),
    )}">
      <b>${escapeHtml([item.roleName, item.phase].filter(Boolean).join(" "))}</b>${escapeHtml(item.text)}
    </span>
  `;
}

// Role ability summary as small phase tags. Only the latest rows are shown; the count tag tells how many exist.
export function renderOverviewSummary(player, game) {
  const data = getRoleInfoSummaryData(player, game);
  const tags = [
    data.hiddenCount ? `<span class="notes-summary-tag notes-summary-tag--more">共 ${data.total} 条</span>` : "",
    ...data.items.map(renderSummaryTag),
    ...data.acquiredItems.map(renderSummaryTag),
  ].filter(Boolean);
  return tags.length ? `<span class="notes-summary-tags">${tags.join("")}</span>` : "--";
}

// List view of the 玩家 tab: status / claim / judgement are edited right in the row; the seat number,
// summary and extra cells open the shared player sheet.
function renderOverviewRows(game, selectedPlayerId) {
  return game.players
    .map((player) => {
      const draft = getDraftOrPlayer(player);
      const isSelf = isOwnSeat(player, game);
      const isTraveller = isTravellerPlayer(player);
      const summaryText = getRoleInfoSummary(draft, game);
      const summaryHtml = renderOverviewSummary(draft, game);
      const supplementText = getOverviewSecondaryText(draft);
      const isSelected = player.id === selectedPlayerId;

      return `
        <article class="notes-overview-item">
          <div class="notes-overview-row${isSelf ? " is-self" : ""}${isTraveller ? " is-traveller" : ""}${isSelected ? " is-selected" : ""}">
            <button
              type="button"
              class="notes-overview-cell notes-overview-cell--seat notes-overview-toggle"
              data-notes-action="open-player"
              data-player-id="${escapeHtml(player.id)}"
              data-sheet-trigger="player"
              aria-haspopup="dialog"
              aria-label="${escapeHtml(`编辑${player.seat}号位`)}"
            >
              ${player.seat}${isSelf ? "*" : ""}${isTraveller ? "旅" : ""}
            </button>
            <div class="notes-overview-cell notes-overview-cell--status">
              ${renderPlayerCycleField(draft, "status", "状态")}
            </div>
            <label class="notes-overview-cell notes-overview-cell--claim notes-overview-claim-cell">
              ${renderOverviewClaimInput(draft, game)}
              ${getAcquiredAbilitySummary(draft, game) ? `<small class="notes-acquired-summary">${escapeHtml(getAcquiredAbilitySummary(draft, game))}</small>` : ""}
            </label>
            <button
              type="button"
              class="notes-overview-cell notes-overview-cell--summary notes-overview-toggle${summaryHtml === "--" ? " is-empty" : ""}"
              data-notes-action="open-player"
              data-player-id="${escapeHtml(player.id)}"
              data-sheet-trigger="player"
              aria-haspopup="dialog"
              aria-label="${escapeHtml(`技能记录：${summaryText}`)}"
            >${summaryHtml}</button>
            <div class="notes-overview-cell notes-overview-cell--judgement">
              ${renderOverviewJudgementControls(draft)}
            </div>
            <button
              type="button"
              class="notes-overview-cell notes-overview-cell--extra notes-overview-toggle${draft.extraInfo ? "" : " is-empty"}"
              data-notes-action="open-player"
              data-player-id="${escapeHtml(player.id)}"
              data-sheet-trigger="player"
              aria-haspopup="dialog"
            >${escapeHtml(supplementText)}</button>
          </div>
        </article>
      `;
    })
    .join("");
}

export function renderPlayerList(game, selectedPlayerId = "") {
  return `
    <section class="notes-panel notes-player-list">
      <div class="notes-overview-head">
        <span>编号</span>
        <span>状态</span>
        <span>身份</span>
        <span class="notes-overview-head-wide">摘要</span>
        <span>判断</span>
        <span class="notes-overview-head-wide">补充</span>
      </div>
      <div class="notes-overview-list">
        ${renderOverviewRows(game, selectedPlayerId)}
      </div>
    </section>
  `;
}
