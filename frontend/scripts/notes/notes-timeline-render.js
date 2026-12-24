import { renderReview } from "./notes-review.js";
import { conversationEntries } from "./notes-conversations.js";
import { countAliveForDay, countPlayersOnDay, findDeadVoteConflict, getDayAliveCount, getDayRecord, getDeadVoteConflicts, getExileThreshold, getNominationVoteStatuses, hasDayPublicSummary, isExileNomination, isNominationComplete, normalizeAliveCount, normalizeVoteSeats, resolveAutomaticDayExecution, resolveDayExecution, resolveDayExiles } from "./notes-day-records.js";
import { newTimelineTypeOptions, state, timelineTypeOptions } from "../state.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { formatPhaseLabel, getMaxSeatNumber, getPlayerLabel, isTravellerPlayer } from "./notes-core.js";
import { renderNightfallBar } from "./notes-storyteller-phase-bar.js";
import { cloneSuspectedRoles, onNotesSpaceChange } from "../notes-state.js";
import { history } from "./notes-history.js";
import { isStoryShielded } from "./notes-story-shield.js";
import { renderBeyondWorldlineAnalysis } from "./notes-worldline-analysis.js";
import { renderNotesSheet } from "./notes-sheet.js";
import { isDeadVoterOnDay, isGhostVoteUsed } from "./notes-death.js";
import { isVoting, renderVotes } from "../rooms/votes-state.js";

function getTimelineTypeLabel(value) {
  return getOptionLabel(timelineTypeOptions, value);
}

function formatTimelineTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

// Short pieces that read wrong split over two lines ("3" / "号", "（未死亡）") are kept on one line on
// narrow screens. Takes escaped HTML text and returns it with those pieces wrapped.
export function keepTogether(html) {
  return String(html).replace(/\d+号|（未死亡）/g, (piece) => `<span class="notes-nowrap">${piece}</span>`);
}

function renderSeatOptions(game, selectedSeat, emptyLabel = "未选择") {
  return [
    `<option value="">${escapeHtml(emptyLabel)}</option>`,
    ...game.players.map((player) => {
      const seat = String(player.seat);
      return `<option value="${seat}"${seat === String(selectedSeat || "") ? " selected" : ""}>${escapeHtml(getPlayerLabel(player, game))}</option>`;
    }),
  ].join("");
}

// "第 1 天提名 2": where a dead vote was cast.
function formatDeadVotePlace(vote) {
  return `第 ${vote.dayNumber} 天提名 ${vote.nominationIndex + 1}`;
}

// The dead-vote conflicts (getDeadVoteConflicts) that involve this nomination.
function getNominationDeadVoteConflicts(conflicts, nomination) {
  return (conflicts || [])
    .map((conflict) => findDeadVoteConflict([conflict], conflict.seat, nomination.id))
    .filter(Boolean);
}

// How a seat shows in a nomination's vote grid: dead by this day (亡, a vote here is their dead vote),
// and whether that dead vote already went to another nomination (已用: still clickable, records can be
// wrong). A checked dead vote that repeats one cast earlier (getDeadVoteConflicts) says 重复; the
// first of them says in its label that more followed. Living seats show plain.
// In an exile (exile: true) the dead still show 亡, but supporting an exile spends no dead vote: no
// 已用, no 重复, and the label says the support is free.
function getVoterChipState(game, player, dayNumber, checked, conflict = null, exile = false) {
  const dead = isDeadVoterOnDay(player, dayNumber);
  const ghostVoteUsed = !exile && dead && isGhostVoteUsed(game, player);
  const usedElsewhere = ghostVoteUsed && !checked;
  const classes = ["notes-voter-chip"];
  const labelParts = [`${player.seat}号`];
  if (checked) {
    classes.push("is-checked");
  }
  if (dead) {
    classes.push("is-dead");
    labelParts.push("已死亡");
  }
  if (usedElsewhere) {
    classes.push("is-ghost-used");
  }
  const repeated = Boolean(!exile && checked && conflict?.vote.extra);
  if (exile) {
    if (dead) {
      labelParts.push(checked ? "支持流放，不消耗死人票" : "可支持流放，不消耗死人票");
    }
  } else if (repeated) {
    classes.push("is-ghost-conflict");
    labelParts.push(`死人票已在${formatDeadVotePlace(conflict.first)} 用过，此票重复`);
  } else if (checked && conflict) {
    labelParts.push(`死人票用在此提名，之后又记了 ${conflict.votes.length - 1} 次`);
  } else if (ghostVoteUsed) {
    labelParts.push(checked ? "死人票用在此提名" : "死人票已用");
  }
  return {
    className: classes.join(" "),
    label: labelParts.join("，"),
    badge: repeated ? "重复" : usedElsewhere ? "已用" : dead ? "亡" : "",
  };
}

function renderVoterGrid(game, nomination, dayNumber, conflicts, exile = false) {
  const voterSeats = new Set((nomination.voterSeats || []).map(String));

  return `
    <div class="notes-voter-grid" role="group" aria-label="${exile ? "记录支持流放的玩家" : "记录投票玩家"}">
      ${game.players
        .map((player) => {
          const seat = String(player.seat);
          const checked = voterSeats.has(seat);
          const chip = getVoterChipState(game, player, dayNumber, checked, exile ? null : findDeadVoteConflict(conflicts, seat, nomination.id), exile);
          return `
            <label class="${chip.className}">
              <input
                type="checkbox"
                aria-label="${escapeHtml(chip.label)}"
                data-focus-key="vote:${escapeHtml(nomination.id)}:${seat}"
                data-day-number="${dayNumber}"
                data-nomination-id="${escapeHtml(nomination.id)}"
                data-voter-seat="${seat}"
                ${checked ? "checked" : ""}
              />
              <span aria-hidden="true">${seat}${chip.badge ? `<small class="notes-voter-badge">${chip.badge}</small>` : ""}</span>
            </label>
          `;
        })
        .join("")}
    </div>
  `;
}

// One sentence per dead player whose dead vote here conflicts with another one, next to the grid.
function renderDeadVoteConflictNote(nominationConflicts) {
  if (!nominationConflicts.length) {
    return "";
  }
  const lines = nominationConflicts.map(({ seat, vote, first, votes }) =>
    vote.extra
      ? `${seat}号的死人票已在${formatDeadVotePlace(first)} 用过`
      : `${seat}号的死人票之后又记在${votes.slice(1).map(formatDeadVotePlace).join("、")}`,
  );
  return `
    <ul class="notes-nomination-conflict-note">
      ${lines.map((line) => `<li><strong>死人票冲突：</strong>${escapeHtml(line)}</li>`).join("")}
    </ul>
  `;
}

// The mark on a nomination's head that one of its votes is a conflicting dead vote. On the narrowest
// screens only the "!" shows; the words stay as its accessible name.
function renderDeadVoteConflictTag(nominationConflicts) {
  if (!nominationConflicts.length) {
    return "";
  }
  return `<span class="notes-nomination-conflict"><span class="notes-nomination-conflict-mark" aria-hidden="true">!</span><span class="notes-nomination-conflict-text">死人票冲突</span></span>`;
}

// The cards opened or folded by hand (state.notes.ui.nominationExpanded), when they belong to this
// game: ui.nominationExpandedGameId says whose they are (without it they are taken as the open
// game's). Another game's are ignored: ids of older records are derived from their place in the
// records and can repeat from game to game.
export function getNominationExpandedOverrides(game) {
  const ui = state.notes?.ui || {};
  if (ui.nominationExpandedGameId && game && ui.nominationExpandedGameId !== game.id) {
    return {};
  }
  return ui.nominationExpanded || {};
}

// Records a card opened or folded by hand in this game (dropping another game's choices); without
// a nominationId, forgets them all (the next nomination folds the filled-in ones).
export function setNominationExpanded(game, nominationId = "", expanded = true) {
  const ui = state.notes.ui;
  const overrides = nominationId ? { ...getNominationExpandedOverrides(game) } : {};
  if (nominationId) {
    overrides[nominationId] = Boolean(expanded);
  }
  ui.nominationExpanded = overrides;
  ui.nominationExpandedGameId = game?.id || "";
}

// Open/folded state of a nomination card: what the user chose for it this page session
// (getNominationExpandedOverrides), else open until someone is nominated.
export function isNominationExpanded(nomination, game = null) {
  const overrides = getNominationExpandedOverrides(game);
  if (Object.prototype.hasOwnProperty.call(overrides, nomination.id)) {
    return Boolean(overrides[nomination.id]);
  }
  return !isNominationComplete(nomination);
}

// "3号 → 5号"; an exile (a traveller nominated) reads "流放 · 3号 → 12号".
function formatNominationHeadline(nomination, exile = false) {
  const nominator = nomination.nominatorSeat ? `${nomination.nominatorSeat}号` : exile ? "发起人待补" : "提名人待补";
  return `${exile ? "流放 · " : ""}${nominator} → ${nomination.nomineeSeat}号`;
}

const NOMINATION_STATUS_LABELS = {
  below: "未过半",
  leading: "上处决台",
  // The same player again at the same top count: on the block through the earlier nomination.
  "same-nominee": "同一人",
  tied: "平票",
  surpassed: "已被超过",
  // An exile's result (getNominationVoteStatuses: exile: true).
  exiled: "流放成功",
  "exile-failed": "未通过",
};

// "5 票 / 需 5" and a worded badge (never colour alone). With the day's execution set by hand the
// badge still follows the votes, and a note says when the result was changed (overruled: struck
// through, on the nomination the votes decided), "手动处决" on the player executed by hand. An exile shows
// its own threshold (half of all players) and 流放成功 / 未通过, never an execution badge.
function renderNominationVoteStatus(voteStatus, conflictTag = "") {
  if (!voteStatus) {
    return `<span class="notes-nomination-tally">${conflictTag}</span>`;
  }
  const { votes, threshold, status, executed } = voteStatus;
  const overruled = Boolean(voteStatus.overruled);
  const note = executed ? "手动处决" : overruled ? "已手动更改" : "";
  // The words wrap inside their own box; the fold arrow (::after on the tally) stays beside them.
  return `
    <span class="notes-nomination-tally">
      <span class="notes-nomination-tally-main">
        <span class="notes-nomination-votecount">${votes} 票<small> / 需 ${threshold}</small></span>
        <span class="notes-nomination-status is-${status}${overruled ? " is-overruled" : ""}">${NOMINATION_STATUS_LABELS[status]}</span>
        ${note ? `<span class="notes-nomination-manual">${note}</span>` : ""}
        ${conflictTag}
      </span>
    </span>
  `;
}

function renderNominationToggle(record, nomination, index, expanded, bodyId, voteStatus, conflictTag = "") {
  const exile = Boolean(voteStatus?.exile);
  return `
    <button
      type="button"
      class="notes-nomination-toggle"
      data-notes-action="toggle-nomination"
      data-focus-key="nomination-toggle:${escapeHtml(nomination.id)}"
      data-day-number="${record.dayNumber}"
      data-nomination-id="${escapeHtml(nomination.id)}"
      aria-expanded="${expanded ? "true" : "false"}"
      ${expanded ? `aria-controls="${bodyId}"` : ""}
    >
      <span class="notes-nomination-who">
        <span class="notes-nomination-index">提名 ${index + 1}</span>
        <strong>${keepTogether(escapeHtml(formatNominationHeadline(nomination, exile)))}</strong>
      </span>
      ${renderNominationVoteStatus(voteStatus, conflictTag)}
    </button>
  `;
}

// A filled-in nomination folds to one tappable line ("提名 2 · 3号 → 5号 · 5 票"); open, it shows the
// two seat pickers side by side, the vote chips, and a small 删除 in its head.
function renderNominationRow(game, record, nomination, index, voteStatuses, conflicts) {
  const exile = isExileNomination(game, nomination);
  const nominationConflicts = exile ? [] : getNominationDeadVoteConflicts(conflicts, nomination);
  const conflictTag = renderDeadVoteConflictTag(nominationConflicts);
  const voteCount = normalizeVoteSeats(nomination.voterSeats, getMaxSeatNumber(game) || game.playerCount).length;
  const complete = isNominationComplete(nomination);
  const expanded = !complete || isNominationExpanded(nomination, game);
  const bodyId = `nomination-body-${escapeHtml(nomination.id)}`;

  if (!expanded) {
    return `
      <article class="notes-nomination-row is-collapsed${exile ? " is-exile" : ""}">
        ${renderNominationToggle(record, nomination, index, false, bodyId, voteStatuses.get(nomination.id), conflictTag)}
      </article>
    `;
  }

  return `
    <article class="notes-nomination-row${exile ? " is-exile" : ""}">
      <div class="notes-nomination-row-head">
        ${
          complete
            ? renderNominationToggle(record, nomination, index, true, bodyId, voteStatuses.get(nomination.id), conflictTag)
            : `<strong class="notes-nomination-title">提名 ${index + 1}<small class="notes-nomination-incomplete">待选被提名人</small><span class="notes-nomination-votecount">${voteCount} 票</span>${conflictTag}</strong>`
        }
        <button
          type="button"
          class="note-icon-button notes-nomination-delete"
          data-notes-action="delete-nomination"
          data-day-number="${record.dayNumber}"
          data-nomination-id="${escapeHtml(nomination.id)}"
          aria-label="删除提名 ${index + 1}"
        >删除</button>
      </div>
      <div class="notes-nomination-body" id="${bodyId}">
        <div class="notes-nomination-fields">
          <label class="note-field">
            <span>发起提名</span>
            <select
              data-focus-key="nominator:${escapeHtml(nomination.id)}"
              data-day-number="${record.dayNumber}"
              data-nomination-id="${escapeHtml(nomination.id)}"
              data-nomination-field="nominatorSeat"
            >
              ${renderSeatOptions(game, nomination.nominatorSeat, "谁提的")}
            </select>
          </label>
          <label class="note-field">
            <span>被提名</span>
            <select
              data-focus-key="nominee:${escapeHtml(nomination.id)}"
              data-day-number="${record.dayNumber}"
              data-nomination-id="${escapeHtml(nomination.id)}"
              data-nomination-field="nomineeSeat"
            >
              ${renderSeatOptions(game, nomination.nomineeSeat, "提谁")}
            </select>
          </label>
        </div>
        ${
          exile
            ? `<p class="notes-nomination-exile-note">被提名人是旅行者：按流放结算，不算处决。活人和死人都可支持，不消耗死人票；支持达全体 ${countPlayersOnDay(game, record.dayNumber)} 人的一半（${getExileThreshold(game, record.dayNumber)} 人）即流放。</p>`
            : ""
        }
        <div class="notes-nomination-votes${isVoting(game, nomination.id) ? " is-voting" : ""}">
          <span>${exile ? "支持流放" : "投票"}</span>
          ${complete ? renderVotes(game, `row:${nomination.id}`) : ""}
          ${renderVoterGrid(game, nomination, record.dayNumber, conflicts, exile)}
          ${renderDeadVoteConflictNote(nominationConflicts)}
        </div>
      </div>
    </article>
  `;
}

function formatVoterSeats(voterSeats) {
  const seats = Array.isArray(voterSeats) ? voterSeats : [];
  return seats.length ? seats.map((seat) => `${seat}号`).join("、") : "无人投票";
}

// Only nominations with a nominee get a line; one without a nominator says so instead of "未填提名".
// An exile says so and how it ended: "3号发起流放12号；…（8票），流放成功".
// The votes are counted as the execution counts them (normalizeVoteSeats: seats in the game, once each).
function formatNominationSummary(game, nomination, exile = null) {
  const voterSeats = normalizeVoteSeats(nomination.voterSeats, getMaxSeatNumber(game) || game.playerCount);
  const voteCount = voterSeats.length;
  if (exile) {
    const caller = nomination.nominatorSeat ? `${nomination.nominatorSeat}号` : "（发起人待补）";
    return `${caller}发起流放${nomination.nomineeSeat}号；${formatVoterSeats(voterSeats)}（${voteCount}票），${exile.exiled ? "流放成功" : "未通过"}`;
  }
  const nominator = nomination.nominatorSeat ? `${nomination.nominatorSeat}号` : "（提名人待补）";
  return `${nominator}提名${nomination.nomineeSeat}号；${formatVoterSeats(voterSeats)}（${voteCount}票）`;
}

// The day's 投票与处决 line: each nomination with a nominee, how many are still being filled in,
// then the execution. Only built for a day with hasDayPublicSummary.
export function formatDayPublicSummary(game, record) {
  const nominations = record.nominations || [];
  const complete = nominations.filter(isNominationComplete);
  const pending = nominations.length - complete.length;
  const result = resolveDayExecution(game, record);
  const exiles = new Map(resolveDayExiles(game, record).map((exile) => [exile.nominationId, exile]));
  return [
    ...complete.map((nomination) => formatNominationSummary(game, nomination, exiles.get(nomination.id))),
    ...(pending ? [`另有 ${pending} 次提名待补全`] : []),
    `处决结果：${formatExecutionResult(result)}${record.executedSurvived && result.seat ? "（未死亡）" : ""}`,
  ].join("；");
}

// The worded mark a nomination gets in the day summary, read off getNominationVoteStatuses (never
// worked out here): the one that put its nominee to death, a tie, one that was outvoted, and what a
// hand-set execution changed. Below the threshold says nothing more than its vote count.
function getSummaryNominationTag(voteStatus) {
  if (!voteStatus) {
    return null;
  }
  const { status, overruled, executed } = voteStatus;
  if (voteStatus.exile) {
    return status === "exiled" ? { kind: "exiled", label: "流放成功" } : { kind: "exile-failed", label: "流放未通过" };
  }
  if (executed) {
    return { kind: "executed", label: "手动处决" };
  }
  if (status === "leading") {
    return overruled ? { kind: "overruled", label: "上处决台，已手动更改" } : { kind: "executed", label: "导致处决" };
  }
  if (status === "same-nominee") {
    return { kind: "same-nominee", label: "同一人" };
  }
  if (status === "tied") {
    return overruled ? { kind: "overruled", label: "平票，已手动更改" } : { kind: "tied", label: "平票" };
  }
  if (status === "surpassed") {
    return { kind: "surpassed", label: "被超过" };
  }
  return null;
}

/**
 * The day's 投票与处决 summary as data for the timeline list: one item per nomination with a
 * nominee (in nomination order), how many are still being filled in, and the execution. Only built
 * for a day with hasDayPublicSummary. formatDayPublicSummary is the same summary as one line of text.
 * Votes are counted as the execution counts them (normalizeVoteSeats). `conflicts` is the game's
 * getDeadVoteConflicts, worked out once by a caller summing up several days.
 */
export function getDayPublicSummary(game, record, conflicts = getDeadVoteConflicts(game)) {
  const nominations = record.nominations || [];
  const complete = nominations.filter(isNominationComplete);
  const voteStatuses = getNominationVoteStatuses(game, record);
  const result = resolveDayExecution(game, record);
  const seatCount = getMaxSeatNumber(game) || game.playerCount;
  return {
    nominations: complete.map((nomination) => {
      const voterSeats = normalizeVoteSeats(nomination.voterSeats, seatCount);
      const voteStatus = voteStatuses.get(nomination.id);
      return {
        id: nomination.id,
        exile: Boolean(voteStatus?.exile),
        headline: formatNominationHeadline(nomination, voteStatus?.exile),
        votes: voterSeats.length,
        voters: voterSeats.length ? `${voterSeats.join("、")}号` : "无人投票",
        tag: getSummaryNominationTag(voteStatus),
      };
    }),
    pending: nominations.length - complete.length,
    // One line per dead player who has a dead vote on this day and more than one in all.
    deadVoteConflicts: (conflicts || [])
      .filter((conflict) => conflict.votes.some((vote) => vote.dayNumber === Number(record.dayNumber)))
      .map((conflict) => `${conflict.seat}号记了 ${conflict.votes.length} 张死人票（${conflict.votes.map(formatDeadVotePlace).join("、")}）`),
    execution: {
      text: `处决结果：${formatExecutionResult(result)}`,
      survived: Boolean(record.executedSurvived && result.seat),
      executed: Boolean(result.seat),
    },
  };
}

export function renderDayPublicSummary(summary, dayNumber) {
  const items = [
    ...summary.nominations.map(
      (nomination) => `
        <li class="timeline-day-nomination${nomination.exile ? " is-exile" : ""}${nomination.tag ? ` is-${nomination.tag.kind}` : ""}">
          <strong class="timeline-day-who">${keepTogether(escapeHtml(nomination.headline))}</strong>
          <span class="timeline-day-votes"><b>${nomination.votes} 票</b>：${keepTogether(escapeHtml(nomination.voters))}</span>
          ${nomination.tag ? `<span class="timeline-day-tag is-${nomination.tag.kind}">${escapeHtml(nomination.tag.label)}</span>` : ""}
        </li>
      `,
    ),
    ...(summary.pending ? [`<li class="timeline-day-pending">另有 ${summary.pending} 次提名待补全</li>`] : []),
    ...(summary.deadVoteConflicts?.length
      ? [`<li class="timeline-day-conflict"><strong>死人票冲突：</strong>${escapeHtml(summary.deadVoteConflicts.join("；"))}</li>`]
      : []),
    `
      <li class="timeline-day-result${summary.execution.executed ? " is-executed" : ""}">
        <strong>${keepTogether(escapeHtml(summary.execution.text))}</strong>${summary.execution.survived ? `<span class="timeline-day-survived notes-nowrap">（未死亡）</span>` : ""}
      </li>
    `,
  ];
  return `<ul class="timeline-day-summary" aria-label="第 ${dayNumber} 天投票与处决">${items.join("")}</ul>`;
}

function formatExecutionResult(result) {
  if (!result.seat) {
    return result.tied ? `平票（${result.votes} 票），无人处决` : "无人处决";
  }

  const suffix = result.mode === "auto" ? `（${result.votes} 票）` : "（手动）";
  return `${result.seat}号${suffix}`;
}

function renderExecutionOverride(game, record) {
  const result = resolveDayExecution(game, record);
  const autoResult = resolveAutomaticDayExecution(game, record);

  return `
    <div class="notes-execution-control">
      <div>
        <span>处决结果</span>
        <strong>${keepTogether(escapeHtml(formatExecutionResult(result)))}</strong>
        <small>${getDayAliveCount(game, record.dayNumber, record)} 人存活，票数门槛 ${result.threshold}；自动结算：${keepTogether(escapeHtml(formatExecutionResult(autoResult)))}</small>
        ${
          result.seat
            ? `<label class="note-checkbox notes-execution-survived">
                <input type="checkbox" data-focus-key="survived:${record.dayNumber}" data-day-executed-survived="${record.dayNumber}"${record.executedSurvived ? " checked" : ""} />
                <span>被处决者未死亡（僵怖、和平主义者等）</span>
              </label>`
            : ""
        }
      </div>
      <div class="notes-execution-inputs">
      ${renderDayAliveCountSelect(game, record)}
      <label class="note-field">
        <span>手动更改</span>
        <select data-focus-key="override:${record.dayNumber}" data-day-execution-override="${record.dayNumber}">
          <option value=""${record.executionOverride ? "" : " selected"}>使用自动结算</option>
          <option value="none"${record.executionOverride === "none" ? " selected" : ""}>无人处决</option>
          ${game.players
            // Travellers are exiled, never executed: not offered here (one already chosen stays listed).
            .filter((player) => !isTravellerPlayer(player) || record.executionOverride === String(player.seat))
            .map((player) => {
              const seat = String(player.seat);
              return `<option value="${seat}"${record.executionOverride === seat ? " selected" : ""}>${escapeHtml(getPlayerLabel(player, game))}</option>`;
            })
            .join("")}
        </select>
      </label>
      </div>
    </div>
  `;
}

// Beside the execution: how the day's exiles ended, one line each ("12号 流放成功（8 票 / 需 7）").
// Only on a day with an exile; the execution above never counts them.
function renderExileResults(game, record) {
  const exiles = resolveDayExiles(game, record);
  if (!exiles.length) {
    return "";
  }
  return `
    <div class="notes-exile-result" role="note">
      <span>流放结果</span>
      <ul>
        ${exiles
          .map(
            (exile) => `
              <li class="${exile.exiled ? "is-exiled" : "is-exile-failed"}">
                <strong><span class="notes-nowrap">${exile.seat}号</span> ${exile.exiled ? "流放成功" : "未通过"}</strong>
                <small>${exile.votes} 票 / 需 ${exile.threshold}</small>
              </li>
            `,
          )
          .join("")}
      </ul>
      <small>流放不算处决，门槛是全体玩家（含死人）的一半。</small>
    </div>
  `;
}

function renderDayAliveCountSelect(game, record) {
  const frozen = normalizeAliveCount(record.aliveCount);
  const maxCount = Math.max(game.players.length, frozen || 0);
  const counts = Array.from({ length: maxCount }, (_, index) => index + 1);

  return `
    <label class="note-field">
      <span>当天存活人数</span>
      <select data-focus-key="alive:${record.dayNumber}" data-day-alive-count="${record.dayNumber}">
        <option value=""${frozen ? "" : " selected"}>按死亡记录（${countAliveForDay(game, record.dayNumber)} 人）</option>
        ${counts
          .map((count) => `<option value="${count}"${frozen === count ? " selected" : ""}>${count} 人</option>`)
          .join("")}
      </select>
    </label>
  `;
}

// The 撤销 offered where a nomination was deleted (state.notes.ui.nominationUndo), while it belongs to
// this game and day and the deletion is still the newest change. That 撤销 is the page's own undo, one
// step back, so anything recorded, undone or redone since takes the offer away rather than putting the
// card back on top of later edits. Seats that moved, a traveller who joined or left and a game replaced
// by an import or a download are all changes, so none of them needs its own guard here.
export function getNominationUndo(game, dayNumber) {
  const undo = state.notes?.ui?.nominationUndo;
  if (!undo || !game || undo.gameId !== game.id || undo.dayNumber !== Number(dayNumber)) {
    return null;
  }
  return undo.changes === history.changes() ? undo : null;
}

// What went, for the line above that 撤销. No number: the cards left are numbered again, so "提名 1"
// would name another one.
export function describeDeletedNomination(nomination) {
  const nominator = nomination.nominatorSeat ? `${nomination.nominatorSeat}号` : "";
  const nominee = nomination.nomineeSeat ? `${nomination.nomineeSeat}号` : "";
  const votes = (nomination.voterSeats || []).length;
  const who = nominee
    ? `${nominator || "（提名人待补）"} → ${nominee}`
    : nominator
      ? `${nominator}发起的提名（未选被提名人）`
      : "未选座位的提名";
  return `已删除：${who}，${votes} 票`;
}

// role="status" only on the render right after the deletion (undo.announced is not yet set), so
// the page re-rendering for other edits does not read "已删除…" out again; the 撤销 button keeps the
// message as its description.
function renderNominationUndo(undo, dayNumber) {
  const messageId = `nomination-undo-message-${dayNumber}`;
  return `
    <div class="notes-nomination-undo"${undo.announced ? "" : ' role="status"'}>
      <span id="${messageId}">${keepTogether(escapeHtml(undo.text))}</span>
      <button
        type="button"
        class="secondary-link notes-nomination-undo-button"
        data-notes-action="undo-delete-nomination"
        data-focus-key="nomination-undo:${dayNumber}"
        data-day-number="${dayNumber}"
        aria-describedby="${messageId}"
      >撤销</button>
    </div>
  `;
}

function renderNominationList(game, record, voteStatuses, conflicts) {
  const undo = getNominationUndo(game, record.dayNumber);
  const rows = record.nominations.map((nomination, index) => renderNominationRow(game, record, nomination, index, voteStatuses, conflicts));
  if (undo) {
    rows.splice(Math.min(undo.index, rows.length), 0, renderNominationUndo(undo, record.dayNumber));
  }
  return rows.length ? `<div class="notes-nomination-list">${rows.join("")}</div>` : "";
}

function renderDayRecordPanel(game, dayNumber, isPast) {
  const record = getDayRecord(game, dayNumber, true);
  const voteStatuses = getNominationVoteStatuses(game, record);
  // Worked out once for the panel and handed to every card.
  const conflicts = getDeadVoteConflicts(game);

  // 新增提名 sits after the list (before the execution), so nominations can be noted one after
  // another without scrolling back up.
  return `
    <section class="notes-detail-section notes-day-record-panel" id="notesDayRecordPanel">
      <div class="notes-day-record-header">
        <div>
          <p class="eyebrow">第 ${dayNumber} 天公开行动${isPast ? "（补记）" : ""}</p>
          <h3>提名、投票与处决</h3>
        </div>
        ${
          isPast
            ? `<div class="notes-day-record-header-actions">
                <button type="button" class="secondary-link" data-notes-action="close-day-record-editor">收起</button>
              </div>`
            : ""
        }
      </div>
      ${renderNominationList(game, record, voteStatuses, conflicts)}
      <button
        type="button"
        class="primary-link notes-nomination-add"
        data-notes-action="add-nomination"
        data-day-number="${dayNumber}"
        data-focus-key="nomination-add:${dayNumber}"
      >新增提名</button>
      ${isPast ? "" : renderVotes(game, "panel")}
      ${renderExecutionOverride(game, record)}
      ${renderExileResults(game, record)}
      <p class="notes-day-record-autosave">改动自动保存，选了被提名人的提名会写进下方第 ${dayNumber} 天的投票与处决摘要。</p>
    </section>
  `;
}

// Day numbers whose public actions can be filled in or changed after the fact: every day before the
// current one, plus any later day that already has public actions (a game stepped back keeps them).
// During the day the current day is edited in the main panel, so it is left out. The day being edited
// stays listed even when its last nomination is deleted, so the panel does not vanish mid-edit.
function getPastDayNumbers(game) {
  const currentNumber = Number(game.phaseNumber) || 1;
  const days = new Set();
  for (let day = 1; day < currentNumber; day += 1) {
    days.add(day);
  }
  const editDay = Number(state.notes?.ui?.timelineEditDay) || 0;
  (game.dayRecords || []).forEach((record) => {
    const hasContent =
      record.nominations.length || hasDayPublicSummary(record) || record.dayNumber === editDay;
    if (hasContent && !(game.phaseType === "day" && record.dayNumber === currentNumber)) {
      days.add(record.dayNumber);
    }
  });
  return [...days].sort((left, right) => right - left);
}

function getEditingPastDay(game, pastDays) {
  const editDay = Number(state.notes?.ui?.timelineEditDay) || 0;
  return pastDays.includes(editDay) ? editDay : 0;
}

function renderPastDayPicker(game, pastDays, editingDay) {
  if (!pastDays.length) {
    return "";
  }

  return `
    <label class="note-field notes-timeline-edit-day">
      <span>补记或修改往日白天</span>
      <select data-timeline-edit-day>
        <option value=""${editingDay ? "" : " selected"}>选择一天的提名与处决…</option>
        ${pastDays
          .map((day) => {
            const record = getDayRecord(game, day);
            const count = record?.nominations.length || 0;
            return `<option value="${day}"${editingDay === day ? " selected" : ""}>第 ${day} 天${count ? `（${count} 次提名）` : ""}</option>`;
          })
          .join("")}
      </select>
    </label>
  `;
}

function renderComposeEntry(game) {
  return `
    <button type="button" class="notes-timeline-compose-card" data-notes-action="open-timeline-compose" data-sheet-trigger="timeline-compose" aria-haspopup="dialog">
      <strong>+ 记一条信息</strong>
      <span>记入 ${escapeHtml(formatPhaseLabel(game.phaseType, game.phaseNumber))}</span>
    </button>
  `;
}

// 私密信息隐藏时，时间线只剩公开的提名、投票和处决；这里说明其余的去了哪里。
function renderShieldedNotice() {
  return `
    <section class="story-privacy-shield">
      <strong>私密记录已隐藏</strong>
      <p>技能记录、私人笔记和「记一条」在显示私密信息后恢复，公开的提名和处决照常记录。</p>
      <button type="button" class="secondary-link" data-notes-action="toggle-story-privacy">显示私密信息</button>
    </section>
  `;
}

// The top of the tab follows the game's phase (set in the page header): during the day the
// nomination / vote / execution panel, at night a prominent way to note what was learned.
// A past day's panel replaces either while it is being filled in.
function renderPhaseMainAction(game) {
  const pastDays = getPastDayNumbers(game);
  const editingDay = getEditingPastDay(game, pastDays);
  let main = "";
  if (editingDay) {
    main = renderDayRecordPanel(game, editingDay, true);
  } else if (game.phaseType === "day") {
    main = renderDayRecordPanel(game, Number(game.phaseNumber) || 1, false) + renderNightfallBar(game);
  } else if (!isStoryShielded(game)) {
    main = renderComposeEntry(game);
  }

  return `
    <div class="notes-timeline-main">
      ${main}
      ${renderPastDayPicker(game, pastDays, editingDay)}
    </div>
  `;
}

function getStructuredTimelineItems(game, record, conflicts) {
  const abilityItems = (record.abilityRecords || []).map((item) => ({
    id: item.id,
    phaseType: item.phaseType === "night" ? "night" : "day",
    order: item.order,
    title: `${item.seat}号 ${item.roleName}`,
    meta: item.source === "storyteller" ? "真技能" : "玩家记录",
    text: item.text,
  }));

  const publicItems = hasDayPublicSummary(record)
    ? [
        {
          id: `${record.id}:public`,
          phaseType: "day",
          order: 99999,
          isPublic: true,
          title: "投票与处决",
          meta: "白天末尾",
          text: formatDayPublicSummary(game, record),
          summary: getDayPublicSummary(game, record, conflicts),
        },
      ]
    : [];

  return [...abilityItems, ...publicItems].sort((left, right) => left.order - right.order);
}

// "夜晚 2" / "白天 1" (formatPhaseLabel); older or imported entries may say "第2夜" / "第1天".
export function parseTimelinePhase(label) {
  const text = String(label || "");
  let match = text.match(/(白天|夜晚)\s*(\d+)/);
  if (match) {
    return { phaseType: match[1] === "夜晚" ? "night" : "day", phaseNumber: Math.max(Number(match[2]), 1) };
  }
  match = text.match(/第\s*(\d+)\s*(天|夜)/);
  if (match) {
    return { phaseType: match[2] === "夜" ? "night" : "day", phaseNumber: Math.max(Number(match[1]), 1) };
  }
  return null;
}

// Night 1, day 1, night 2, day 2 ...: one step per phase.
function getPhaseIndex(phaseType, phaseNumber) {
  return (Math.max(Number(phaseNumber) || 1, 1) - 1) * 2 + (phaseType === "night" ? 0 : 1);
}

function formatGroupTitle(phaseType, phaseNumber) {
  return phaseType === "night" ? `第 ${phaseNumber} 夜` : `第 ${phaseNumber} 天`;
}

/**
 * The recorded timeline, one group per phase, newest phase first. A group holds that phase's
 * structured records (ability records, the day-end vote summary) in action order, then the free
 * entries newest first. Entries whose phase label cannot be read go to a last "其他" group.
 */
export function buildTimelineGroups(game) {
  const groups = new Map();
  const ensureGroup = (phaseType, phaseNumber) => {
    const key = `${phaseType}-${phaseNumber}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        phaseType,
        phaseNumber,
        index: getPhaseIndex(phaseType, phaseNumber),
        title: formatGroupTitle(phaseType, phaseNumber),
        structured: [],
        entries: [],
      });
    }
    return groups.get(key);
  };

  // The dead-vote conflicts span days: worked out once for all the day summaries.
  const conflicts = getDeadVoteConflicts(game);
  (game.dayRecords || []).forEach((record) => {
    getStructuredTimelineItems(game, record, conflicts).forEach((item) => {
      ensureGroup(item.phaseType, record.dayNumber).structured.push({ ...item, dayNumber: record.dayNumber });
    });
  });

  const other = [];
  [...conversationEntries(game), ...(game.timeline || [])].forEach((entry) => {
    const phase = parseTimelinePhase(entry.phase);
    if (phase) {
      ensureGroup(phase.phaseType, phase.phaseNumber).entries.push(entry);
    } else {
      other.push(entry);
    }
  });

  const result = [...groups.values()].sort((left, right) => right.index - left.index);
  if (other.length) {
    result.push({ key: "other", title: "其他", index: -1, structured: [], entries: other, isOther: true });
  }
  return result.map((group) => ({ ...group, count: group.structured.length + group.entries.length }));
}

// Groups the user opened or closed by hand keep that state across re-renders (per game, for this page
// session); the others follow the default (current phase and the one before it open, plus "其他").
const timelineGroupOverrides = new Map();
// Groups to show at their default on the next render, whatever the page still shows (see revealTimelineGroup).
const revealedTimelineGroups = new Set();
onNotesSpaceChange(() => {
  timelineGroupOverrides.clear();
  revealedTimelineGroups.clear();
});

export function rememberTimelineGroupState(root) {
  root?.querySelectorAll?.("details[data-timeline-group]").forEach((element) => {
    const key = element.dataset.timelineGroup;
    if (revealedTimelineGroups.has(key)) {
      return;
    }
    if (Boolean(element.open) === (element.dataset.defaultOpen === "true")) {
      timelineGroupOverrides.delete(key);
    } else {
      timelineGroupOverrides.set(key, Boolean(element.open));
    }
  });
  revealedTimelineGroups.clear();
}

// A new entry is shown: the group it was written into opens even if the user had closed it.
export function revealTimelineGroup(game, phaseType, phaseNumber) {
  const key = `${game.id}:${phaseType}-${phaseNumber}`;
  timelineGroupOverrides.delete(key);
  revealedTimelineGroups.add(key);
}

function isGroupOpenByDefault(game, group) {
  // Entries from early versions with a hand-typed phase: rare, and they should not look lost.
  if (group.isOther) {
    return true;
  }
  const current = getPhaseIndex(game.phaseType, game.phaseNumber);
  return group.index === current || group.index === current - 1;
}

function renderStructuredItem(item) {
  return `
    <article class="timeline-entry timeline-entry--structured${item.isPublic ? " timeline-entry--public" : ""}">
      <div class="timeline-entry-head">
        <strong>
          <span class="timeline-type timeline-type--${item.isPublic ? "public" : "ability"}">${escapeHtml(item.meta)}</span>
          ${escapeHtml(item.title)}
        </strong>
      </div>
      ${item.summary ? renderDayPublicSummary(item.summary, item.dayNumber) : `<p>${escapeHtml(item.text)}</p>`}
      ${
        item.isPublic
          ? `<button type="button" class="note-icon-button" data-notes-action="edit-day-record" data-day-number="${item.dayNumber}">修改第 ${item.dayNumber} 天提名</button>`
          : ""
      }
    </article>
  `;
}

function renderFreeEntry(entry, showPhase) {
  return `
    <article class="timeline-entry">
      <div class="timeline-entry-head">
        <strong>
          <span class="timeline-type timeline-type--${escapeHtml(entry.type)}">${escapeHtml(getTimelineTypeLabel(entry.type))}</span>
          ${showPhase ? escapeHtml(entry.phase) : ""}
        </strong>
        <small>${escapeHtml(formatTimelineTime(entry.createdAt))}</small>
      </div>
      <p>${escapeHtml(entry.text)}</p>
      ${entry.conversation ? '<small>私人记录</small>' : `<button
        type="button"
        class="note-icon-button"
        data-notes-action="delete-timeline"
        data-entry-id="${escapeHtml(entry.id)}"
      >删除</button>`}
    </article>
  `;
}

// Under the shield a group keeps only its public summary: abilities, conversations and free entries are the storyteller's.
function getShownTimelineGroups(game) {
  const groups = buildTimelineGroups(game);
  if (!isStoryShielded(game)) {
    return groups;
  }
  return groups.map((group) => {
    const structured = group.structured.filter((item) => item.isPublic);
    return { ...group, structured, entries: [], count: structured.length };
  });
}

function renderTimelineGroups(game) {
  const groups = getShownTimelineGroups(game).filter((group) => group.count);
  if (!groups.length) {
    if (isStoryShielded(game)) {
      return "";
    }
    return `<div class="empty-state notes-timeline-empty">还没有记录。夜里点「+ 记一条」记下信息，白天在上方记提名和投票。</div>`;
  }

  return `
    <div class="notes-timeline-groups">
      ${groups
        .map((group) => {
          const key = `${game.id}:${group.key}`;
          const defaultOpen = isGroupOpenByDefault(game, group);
          const open = timelineGroupOverrides.has(key) ? timelineGroupOverrides.get(key) : defaultOpen;
          const isCurrent = !group.isOther && group.index === getPhaseIndex(game.phaseType, game.phaseNumber);
          return `
            <details class="notes-timeline-group" data-timeline-group="${escapeHtml(key)}" data-default-open="${defaultOpen}"${open ? " open" : ""}>
              <summary>
                <span class="notes-timeline-group-title">${escapeHtml(group.title)}</span>
                ${isCurrent ? `<span class="notes-timeline-group-current">当前</span>` : ""}
                <span class="notes-timeline-group-count">${group.count} 条</span>
              </summary>
              <div class="notes-timeline-group-body">
                ${group.structured.map(renderStructuredItem).join("")}
                ${group.entries.map((entry) => renderFreeEntry(entry, group.isOther)).join("")}
              </div>
            </details>
          `;
        })
        .join("")}
    </div>
  `;
}

function getTimelineDraft() {
  const draft = state.notes?.ui?.timelineDraft || {};
  const type = newTimelineTypeOptions.some((option) => option.value === draft.type) ? draft.type : "info";
  return { type, text: String(draft.text || "") };
}

// "+ 记一条" opens this bottom sheet; what is typed lives in ui.timelineDraft, so a re-render never loses it.
function renderComposeSheet(game) {
  if (!state.notes?.ui?.timelineComposeOpen) {
    return "";
  }

  const draft = getTimelineDraft();
  const phaseLabel = formatPhaseLabel(game.phaseType, game.phaseNumber);
  return renderNotesSheet({
    id: "timeline-compose",
    label: "记一条",
    title: `记一条 · ${escapeHtml(phaseLabel)}`,
    closeAction: "close-timeline-compose",
    className: "notes-timeline-sheet",
    body: `
      <div class="notes-timeline-type-choices" role="radiogroup" aria-label="记录类型">
        ${newTimelineTypeOptions
          .map(
            (option) => `
              <label class="notes-timeline-type-choice">
                <input type="radio" name="timelineType" value="${option.value}" data-timeline-draft="type"${draft.type === option.value ? " checked" : ""} />
                <span>${escapeHtml(option.label)}</span>
              </label>
            `,
          )
          .join("")}
      </div>
      <label class="note-field">
        <span>内容</span>
        <textarea id="timelineText" rows="4" data-timeline-draft="text" data-sheet-autofocus placeholder="例如：3号说自己是共情者，得到 1">${escapeHtml(draft.text)}</textarea>
      </label>
      <button type="button" class="primary-link notes-timeline-submit" data-notes-action="add-timeline">记入 ${escapeHtml(phaseLabel)}</button>
    `,
  });
}

export function renderTimelineTab(game) {
  if (isStoryShielded(game)) {
    return `
      <section class="notes-panel notes-timeline-panel">
        ${renderShieldedNotice()}
        ${renderPhaseMainAction(game)}
        ${renderTimelineGroups(game)}
      </section>
    `;
  }

  return `
    <section class="notes-panel notes-timeline-panel">
      ${renderPhaseMainAction(game)}
      ${renderTimelineGroups(game)}
      <button type="button" class="notes-timeline-fab" data-notes-action="open-timeline-compose" data-sheet-trigger="timeline-compose" aria-haspopup="dialog">+ 记一条</button>
      ${renderComposeSheet(game)}
    </section>
  `;
}

// Roles believed to be in play without a seat. Edits save straight away (updateSuspectedRole /
// adjustSuspectedRoles call saveNotesState), so the tab they sit on does not matter.
function renderSuspectedRoles(game) {
  const records = cloneSuspectedRoles(game.suspectedRoles);

  return `
    <section class="notes-roleinfo-section notes-suspected-roles">
      <div class="notes-roleinfo-section-header">
        <strong>疑似存在角色</strong>
        <small>${records.length ? `${records.length} 条` : "可添加"}</small>
      </div>
      ${
        records.length
          ? `
            <div class="notes-suspected-role-list">
              ${records
                .map(
                  (record, index) => `
                    <div class="notes-suspected-role-row">
                      <span class="notes-roleinfo-index">${index + 1}</span>
                      <div class="notes-roleinfo-fields notes-suspected-role-fields">
                        <label class="notes-roleinfo-field">
                          <span>角色</span>
                          <input
                            value="${escapeHtml(record.role)}"
                            placeholder="投毒者、洗脑师、鹰身女妖"
                            list="roleNameList"
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck="false"
                            data-suspected-role-row="${index}"
                            data-suspected-role-field="role"
                          />
                        </label>
                        <label class="notes-roleinfo-field">
                          <span>线索</span>
                          <input
                            value="${escapeHtml(record.note)}"
                            placeholder="谁爆的，或为什么认为在场"
                            data-suspected-role-row="${index}"
                            data-suspected-role-field="note"
                          />
                        </label>
                      </div>
                    </div>
                  `,
                )
                .join("")}
            </div>
          `
          : `<div class="notes-roleinfo-empty">暂无疑似角色。</div>`
      }
      <div class="notes-roleinfo-actions">
        <button
          type="button"
          class="note-icon-button"
          data-notes-action="add-suspected-role"
        >+ 一条</button>
        <button
          type="button"
          class="note-icon-button"
          data-notes-action="remove-suspected-role"
          ${records.length ? "" : "disabled"}
        >- 末条</button>
      </div>
    </section>
  `;
}

export function renderInferenceTab(game) {
  return `
    <section class="notes-panel">
      <div class="notes-panel-header">
        <div>
          <p class="eyebrow">推理</p>
        </div>
      </div>

      ${renderReview(game,state)}
      ${renderBeyondWorldlineAnalysis(game)}
      ${renderSuspectedRoles(game)}

      <section class="notes-inference-memo">
        <div class="notes-roleinfo-section-header">
          <strong>我的备忘</strong>
          <small>手写，不参与自动分析</small>
        </div>
        <div class="notes-form-grid">
          <label class="note-field note-field--wide">
            <span>当前局面</span>
            <textarea
              data-inference-field="summary"
              rows="4"
              placeholder="现在最像什么局，哪些信息链已经站稳"
            >${escapeHtml(game.inference.summary)}</textarea>
          </label>
          <label class="note-field note-field--wide">
            <span>好人候选</span>
            <textarea
              data-inference-field="goodTeam"
              rows="4"
              placeholder="谁更像好，为什么"
            >${escapeHtml(game.inference.goodTeam)}</textarea>
          </label>
          <label class="note-field note-field--wide">
            <span>坏人候选</span>
            <textarea
              data-inference-field="evilTeam"
              rows="4"
              placeholder="恶魔/爪牙候选，关键矛盾"
            >${escapeHtml(game.inference.evilTeam)}</textarea>
          </label>
          <label class="note-field note-field--wide">
            <span>下一步</span>
            <textarea
              data-inference-field="plan"
              rows="4"
              placeholder="今天想问谁、想提谁、想验证什么"
            >${escapeHtml(game.inference.plan)}</textarea>
          </label>
        </div>
      </section>
    </section>
  `;
}
