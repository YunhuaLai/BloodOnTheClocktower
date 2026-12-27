import { getGameScript, isCustomRoleGame, isFreeRoleGame } from "../notes-claims.js";
import { getDraftOrPlayer } from "../notes-state.js";
import { noteAlignmentOptions, state } from "../state.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { formatPhaseLabel, getAliveCount, isOwnSeat, isTravellerPlayer } from "./notes-core.js";
import { describeDeath, getDeathBadge, isDeadStatus, isGhostVoteUsed } from "./notes-death.js";
import { getSeatAngle, renderDialFace } from "./notes-dial.js";
import { getOrderedTagOptions, renderPlayerCycleField, renderPoisonDrop, renderShortPlayerChoices } from "./notes-player-render.js";
import { getFieldStep } from "./notes-player-steps.js";
import { getClaimedRole, getRoleInfoSummaryData } from "./notes-role-info.js";

// The two views of the 玩家 tab: the list, where everything used most is one tap away in the row itself, and the ring,
// where a seat is picked first and what was picked is edited under it. Both open the same sheet (notes-player-render.js).

const isPoisoned = (player) => getFieldStep(player, "condition") === "poisoned";

/** What either view shows of a seat: who it is, and the short marks (never told by colour alone). */
function describeSeat(player, game) {
  const draft = getDraftOrPlayer(player);
  const isSelf = isOwnSeat(player, game);
  const isTraveller = isTravellerPlayer(player);
  return {
    seat: player.seat,
    draft,
    isSelf,
    isTraveller,
    isDead: isDeadStatus(draft.status),
    isUnclear: draft.status === "unclear",
    type: getClaimedRole(draft, game)?.type || (isTraveller ? "traveller" : ""),
    tags: getOrderedTagOptions(draft),
  };
}

/** The records of a seat, the latest first: 「夜晚 3：2,5→否」, then what an acquired ability has told. */
export function getSeatRecords(player, game) {
  const data = getRoleInfoSummaryData(player, game);
  const toText = (item) =>
    `${[item.roleName, item.phaseType ? formatPhaseLabel(item.phaseType, item.phaseNumber) : item.phase].filter(Boolean).join(" ")}：${item.text}`;
  return [
    ...[...data.items].reverse().map(toText),
    data.hiddenCount ? `共 ${data.total} 条` : "",
    data.acquiredLabel,
    ...data.acquiredItems.map(toText),
  ].filter(Boolean);
}

const getExtraInfo = (player) => String(player.extraInfo || "").trim().replace(/\s+/g, " ");

export function renderClaimInput(player, game, className = "") {
  const hasRoles = getGameScript(game) || isCustomRoleGame(game) || isFreeRoleGame(game);
  return `
    <input
      class="notes-seat-claim${className ? ` ${className}` : ""}"
      data-player-id="${escapeHtml(player.id)}"
      data-field="claim"
      list="roleNameList"
      value="${escapeHtml(player.claim)}"
      placeholder="${hasRoles ? "未自称" : "先选剧本"}"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      aria-label="${escapeHtml(`${player.seat}号位自称身份`)}"
    />
  `;
}

const openPlayer = (player) =>
  `data-notes-action="open-player" data-player-id="${escapeHtml(player.id)}" data-sheet-trigger="player" aria-haspopup="dialog"`;

function renderRow(player, game, selectedPlayerId) {
  const { seat, draft, isSelf, isTraveller, isDead, isUnclear, type, tags } = describeSeat(player, game);
  const chips = [
    isPoisoned(draft) ? "醉/毒" : draft.condition === "sober" ? "清醒" : "",
    isSelf && draft.alignment !== "unknown" ? "自己" : "",
    isTraveller ? "旅行者" : "",
    ...tags.map((tag) => tag.label),
    isDead && isGhostVoteUsed(game, draft) ? "无票" : "",
  ].filter(Boolean);
  const text = [draft.name, ...getSeatRecords(draft, game), getExtraInfo(draft)].filter(Boolean).join("；");
  const classes = [
    "notes-seat-row",
    isDead ? "is-dead" : "",
    isUnclear ? "is-unclear" : "",
    player.id === selectedPlayerId ? "is-selected" : "",
  ].filter(Boolean).join(" ");

  return `
    <li class="${classes}" data-type="${escapeHtml(type)}">
      <button type="button" class="notes-seat-number" ${openPlayer(player)} aria-label="${escapeHtml(`编辑${seat}号位${isDead ? `，${describeDeath(draft)}` : ""}`)}"><span>${seat}</span></button>
      <div class="notes-seat-text">
        ${renderClaimInput(draft, game)}
        ${chips.length || text
          ? `<button type="button" class="notes-seat-note" ${openPlayer(player)}>${chips.map((chip) => `<b>${escapeHtml(chip)}</b>`).join("")}${escapeHtml(text)}</button>`
          : ""}
      </div>
      ${renderPoisonDrop(draft, `${seat}号位醉/毒`)}
      ${renderPlayerCycleField(draft, "status", `${seat}号位状态`, { focusKey: `status:${player.id}` })}
      ${renderPlayerCycleField(draft, "alignment", `${seat}号位判断`, { focusKey: `alignment:${player.id}`, unknownText: isSelf ? "自己" : "" })}
    </li>
  `;
}

/** The list: claim, 醉/毒, status and judgement are edited in the row; the number and the line under the claim open the sheet. */
export function renderSeatList(game, selectedPlayerId = "") {
  return `<ol class="notes-seat-list">${game.players.map((player) => renderRow(player, game, selectedPlayerId)).join("")}</ol>`;
}

const judgementBadges = { good: "好", evil: "坏", suspect: "疑" };

// With more seats than this there is room for two short marks each, under each other.
const FULL_RING = 15;

function renderRingSeat(player, game, { index, selected, claimLength }) {
  const { seat, draft, isSelf, isTraveller, isDead, isUnclear, type, tags } = describeSeat(player, game);
  const claim = [...String(draft.claim || "")];
  const judgement = judgementBadges[draft.alignment] || "";
  const isFull = game.players.length > FULL_RING;
  const marks = [isSelf ? (isFull ? "自" : "自己") : "", isTraveller ? "旅" : "", ...tags.map((tag) => tag.short || tag.label)].filter(Boolean).slice(0, 2);
  const badges = [
    judgement && `<b data-judgement="${draft.alignment}">${judgement}</b>`,
    isDead && `<b>${escapeHtml(getDeathBadge(draft))}</b>`,
    isUnclear && "<b>?</b>",
    isPoisoned(draft) && `<b>${isFull ? "醉" : "醉/毒"}</b>`,
  ].filter(Boolean);
  // The first two of all: what matters most. The rest is under the ring once the seat is picked (renderSeatPanel).
  if (isFull) badges.splice(0, badges.length, ...[...badges, ...marks.splice(0).map((mark) => `<b>${escapeHtml(mark)}</b>`)].slice(0, 2));
  const isSelected = player.id === selected?.id;
  const label = [
    `${seat}号位`, draft.name, isSelf ? "自己" : "", isTraveller ? "旅行者" : "",
    draft.claim ? `自称${draft.claim}` : "未自称",
    judgement ? `判断${getOptionLabel(noteAlignmentOptions, draft.alignment)}` : "",
    describeDeath(draft),
    isPoisoned(draft) ? "醉/毒" : "",
    tags.length ? `标签${tags.map((tag) => tag.label).join("、")}` : "",
  ].filter(Boolean).join("，");
  // The first tap picks the seat, a second one opens it.
  const action = isSelected ? openPlayer(player) : `data-notes-action="select-seat" data-player-id="${escapeHtml(player.id)}"`;
  const classes = [
    "notes-dial-seat", "notes-ring-seat",
    isDead ? "is-dead" : "", isUnclear ? "is-unclear" : "", isSelected ? "is-selected" : "",
    claim.length > 4 && claimLength > 4 ? "is-long" : "",
  ].filter(Boolean).join(" ");

  return `
    <button type="button" class="${classes}" data-type="${escapeHtml(type)}" data-seat-angle="${getSeatAngle(index, game.players.length)}" data-focus-key="ring:${escapeHtml(player.id)}" ${action} aria-pressed="${isSelected ? "true" : "false"}" aria-label="${escapeHtml(label)}">
      <b>${seat}</b>
      <span>${claim.length ? escapeHtml(claim.slice(0, claimLength).join("")) : "未自称"}</span>
      ${marks.length || badges.length ? `<small class="notes-ring-notes">
        ${marks.length ? `<small class="notes-ring-marks">${marks.map((mark) => `<b>${escapeHtml(mark)}</b>`).join("")}</small>` : ""}
        ${badges.length ? `<small class="notes-ring-badges">${badges.join("")}</small>` : ""}
      </small>` : ""}
    </button>
  `;
}

/** The seat picked on the ring, or null. It is kept in the page's state only, and stays through 撤销. */
export const getRingPlayer = (game) => game.players.find((player) => player.id === state.notes.ui.ringPlayerId) || null;

export function renderSeatRing(game) {
  const count = game.players.length;
  const selected = getRingPlayer(game);
  const claimLength = count > FULL_RING ? 3 : count > 9 ? 4 : 5;
  return `
    <div class="notes-dial notes-ring${count > FULL_RING ? " is-full" : count > 9 ? " is-crowded" : ""}" data-seat-count="${count}" role="group" aria-label="玩家圆桌座位盘">
      ${renderDialFace(selected ? getSeatAngle(game.players.indexOf(selected), count) : null)}
      <div class="notes-dial-centre">
        <strong>${escapeHtml(formatPhaseLabel(game.phaseType, game.phaseNumber))}</strong>
        <span>存活 ${getAliveCount(game)}</span>
      </div>
      ${game.players.map((player, index) => renderRingSeat(player, game, { index, selected, claimLength })).join("")}
    </div>
  `;
}

/** What is asked most often about the picked seat, one tap each. The rest is in its sheet, behind 详情. */
export function renderSeatPanel(game) {
  const player = getRingPlayer(game);
  if (!player) {
    return `<p class="notes-seat-panel is-empty">点一个座位，在这里写自称、改判断和状态。再点一次打开这个座位的全部记录。</p>`;
  }
  const { seat, draft, type, isSelf, isTraveller, tags } = describeSeat(player, game);
  // The ring does not have room for all the marks of a seat.
  const marks = [isSelf ? "自己" : "", isTraveller ? "旅行者" : "", ...tags.map((tag) => tag.label)];
  const text = [draft.name, ...marks, describeDeath(draft), ...getSeatRecords(draft, game), getExtraInfo(draft)].filter(Boolean).join("；");
  return `
    <section class="notes-seat-panel" data-type="${escapeHtml(type)}" aria-label="${seat}号位">
      <div class="notes-seat-panel-head">
        <h2>${seat} 号，${draft.claim ? "自称" : ""}</h2>
        ${renderClaimInput(draft, game)}
        <button type="button" class="notes-text-button" ${openPlayer(player)}>详情</button>
      </div>
      ${text ? `<p class="notes-seat-panel-note">${escapeHtml(text)}</p>` : ""}
      ${renderShortPlayerChoices(draft)}
    </section>
  `;
}
