// Rendering for the analysis summary (frontend/scripts/deduction/summary.js) and the per-world hypotheses.
// Pure functions of the analysis response; notes-worldline-analysis.js composes them.
import { escapeHtml } from "../utils.js";
import { renderSegments } from "./notes-chrome.js";
import { isOwnSeat } from "./notes-core.js";
import { isDeadStatus } from "./notes-death.js";
import { getSeatAngle, renderDialFace } from "./notes-dial.js";

export function formatShare(share) {
  const value = Number(share);
  if (!Number.isFinite(value)) {
    return "—";
  }

  const percent = value * 100;
  if (percent > 0 && percent < 1) {
    return "<1%";
  }

  if (percent < 100 && percent > 99) {
    return ">99%";
  }

  return `${Math.round(percent)}%`;
}

function meter(share, kind) {
  const value = Math.min(1, Math.max(0, Number(share) || 0));
  return `<meter class="notes-seat-share-meter notes-seat-share-meter--${kind}" min="0" max="1" value="${value}"></meter>`;
}

function playerClaim(analysis, seat) {
  const player = (analysis.players || []).find((item) => Number(item.seat) === Number(seat));
  return player?.claim || "";
}

/** Per-seat evil / current-demon shares over every feasible world. Empty when there are none. */
export function renderSeatSummary(analysis) {
  const seatSummary = analysis.seatSummary || {};
  const seats = Object.keys(seatSummary)
    .map(Number)
    .sort((left, right) => left - right);
  if (!seats.length) {
    return "";
  }

  return `
    <section class="notes-analysis-signals notes-seat-share">
      <h4>座位占比</h4>
      <p>在 ${escapeHtml(analysis.feasibleCount ?? "")} 个可行局势中的占比，按解释成本加权；不是概率。</p>
      <ol class="notes-seat-share-list">
        ${seats
          .map((seat) => {
            const { evilShare, demonShare } = seatSummary[seat];
            const claim = playerClaim(analysis, seat);
            return `
              <li class="notes-seat-share-item">
                <div class="notes-seat-share-name">
                  <strong>${escapeHtml(seat)}号</strong>
                  ${claim ? `<span>${escapeHtml(claim)}</span>` : ""}
                </div>
                <div class="notes-seat-share-row">
                  <span>邪恶</span>
                  ${meter(evilShare, "evil")}
                  <em>${escapeHtml(formatShare(evilShare))}</em>
                </div>
                <div class="notes-seat-share-row">
                  <span>恶魔</span>
                  ${meter(demonShare, "demon")}
                  <em>${escapeHtml(formatShare(demonShare))}</em>
                </div>
              </li>
            `;
          })
          .join("")}
      </ol>
    </section>
  `;
}

const shareViews = [{ value: "demon", label: "恶魔" }, { value: "evil", label: "邪恶" }];

/**
 * The same shares on the ring of the 推理 tab: one of the two at a time (`view`: "demon" | "evil"), and in the middle the seat
 * picked, else the one with the largest share. Empty when there are none.
 */
export function renderShareRing(analysis, game, { view = "demon", seat = 0 } = {}) {
  const seatSummary = analysis.seatSummary || {};
  const kind = shareViews.find((option) => option.value === view) || shareViews[0];
  const getShare = (player, { value } = kind) => Number(seatSummary[player.seat]?.[`${value}Share`]) || 0;
  const players = game.players.filter((player) => seatSummary[player.seat]);
  if (!players.length) return "";

  const count = players.length;
  const picked = players.find((player) => player.seat === Number(seat)) ||
    players.reduce((top, player) => (getShare(player) > getShare(top) ? player : top));
  const claim = playerClaim(analysis, picked.seat);
  const renderSeat = (player, index) => {
    const share = getShare(player);
    const isDead = isDeadStatus(player.status);
    const isPicked = player === picked;
    // Nothing to tell about a seat without a share: say who it is instead.
    const text = share ? formatShare(share) : isOwnSeat(player, game) ? "自己" : isDead ? "已死" : formatShare(0);
    const label = [`${player.seat}号位`, isOwnSeat(player, game) ? "自己" : "", isDead ? "已死亡" : "", ...shareViews.map((option) => `${option.label} ${formatShare(getShare(player, option))}`)].filter(Boolean).join("，");
    return `<button type="button" class="notes-dial-seat notes-ring-seat${share ? " has-share" : ""}${isDead ? " is-dead" : ""}${isPicked ? " is-selected" : ""}" data-notes-action="select-share-seat" data-seat="${player.seat}" data-seat-angle="${getSeatAngle(index, count)}" data-focus-key="share:${player.seat}" aria-pressed="${isPicked ? "true" : "false"}" aria-label="${escapeHtml(label)}"><b>${player.seat}</b><span>${escapeHtml(text)}</span></button>`;
  };

  return `
    <section class="notes-shares" data-shares>
      <div class="notes-seats-bar">
        <p class="notes-seat-counts"><strong>${kind.label}座位占比</strong><small>不是概率</small></p>
        ${renderSegments({ label: "座位占比", action: "set-share-view", attribute: "data-view", options: shareViews, value: kind.value })}
      </div>
      <div class="notes-dial notes-ring${count > 15 ? " is-full" : count > 9 ? " is-crowded" : ""}" data-seat-count="${count}" role="group" aria-label="${kind.label}座位占比">
        ${renderDialFace(getSeatAngle(players.indexOf(picked), count))}
        <div class="notes-dial-centre"><strong>${picked.seat} 号</strong><span>${escapeHtml(formatShare(getShare(picked)))}</span></div>
        ${players.map(renderSeat).join("")}
      </div>
      <p class="notes-share-note"><strong>${picked.seat} 号${claim ? `，自称${escapeHtml(claim)}` : ""}：${shareViews.map((option) => `${option.label} ${escapeHtml(formatShare(getShare(picked, option)))}`).join("，")}</strong>在 ${escapeHtml(analysis.feasibleCount ?? "")} 个可行局势中的占比，按解释成本加权；不是概率。</p>
    </section>
  `;
}

/** Shown when every world breaks a hard constraint: what conflicts. */
export function renderConflictNotice(analysis) {
  if (!analysis.results?.length || analysis.feasibleCount !== 0) {
    return "";
  }

  const texts = [
    ...new Set(
      analysis.results
        .slice(0, 5)
        .flatMap((result) => (result.violations || []).map((violation) => violation.text))
        .filter(Boolean),
    ),
  ].slice(0, 5);

  return `
    <section class="notes-analysis-signals notes-world-conflict" role="alert">
      <h4>所有局势都有冲突</h4>
      <p>没有一个局势能同时满足所有记录，可能有记录填错了。下方仍按解释成本排序列出，排在前面的局势中出现的冲突：</p>
      ${texts.length ? `<ul>${texts.map((text) => `<li>${escapeHtml(text)}</li>`).join("")}</ul>` : ""}
    </section>
  `;
}

/** Observations judged on players' current state because a death phase (or the row's phase) is missing. */
export function renderCurrentStateNotice(analysis) {
  const items = (analysis.observations || []).filter((observation) => observation.usesCurrentState);
  if (!items.length) {
    return "";
  }

  return `
    <section class="notes-analysis-signals notes-analysis-signals--muted notes-current-state">
      <h4>按当前状态判定</h4>
      <p>这些信息需要知道当时谁还活着，但相关玩家缺少死亡阶段记录，暂按现在的存活状态计算。补上死亡阶段后会更准。</p>
      <ul>${items.map((observation) => `<li>${escapeHtml(observation.label)}</li>`).join("")}</ul>
    </section>
  `;
}

/** What the 「醉/毒」「清」 marks do here: the buttons do not say that they count for the whole game. */
export function renderMarkNotice(analysis) {
  const marked = (...conditions) =>
    (analysis.players || []).filter((player) => conditions.includes(player.condition)).map((player) => `${player.seat}号`).join("、");
  const impaired = marked("poisoned", "drunk");
  const sober = marked("sober");
  if (!impaired && !sober) {
    return "";
  }

  const marks = [impaired && `${impaired}「醉/毒」`, sober && `${sober}「清」`].filter(Boolean).join("，");
  return `<p class="notes-mark-notice">${escapeHtml(
    `已标记${marks}：对该玩家整局的信息都生效，不只是当前阶段${sober ? "；标「清」仍可能醉/毒，只是成本更高" : ""}。`,
  )}</p>`;
}

function successionText(world) {
  const succession = world?.succession;
  if (!succession) {
    return "";
  }

  // The former demon's status is 「?」. An analysis by engine 3.10 or earlier does not say so.
  if (succession.anyTime) {
    return `${succession.fromSeat}号原为恶魔，后由${succession.toSeat}号继任（${succession.fromSeat}号死活不明，传位前后都算）`;
  }

  const phase = succession.phase
    ? `第${succession.phase.number}${succession.phase.type === "night" ? "夜" : "天"}`
    : "（死亡阶段未记录，按当前状态）";
  return `${succession.fromSeat}号原为恶魔，${phase}由${succession.toSeat}号继任`;
}

const noSuccessionText = (world, twin) => (!world.succession && twin ? `恶魔全程是${world.demonSeat}号，没有传位` : "");

/**
 * A world in two lines, for the list: who, and what has to be supposed for it. Everything else is inside it.
 * `twin`: see renderWorldTeam.
 */
export function describeWorld(result, { twin = false } = {}) {
  const world = result.world || {};
  const minions = (world.minionSeats || []).filter((seat) => seat !== world.succession?.fromSeat);
  const unexplained = Number(result.unexplainedCount) || 0;
  const wrong = result.falseObservations?.length || 0;
  const notes = [
    successionText(world) || noSuccessionText(world, twin),
    ...(result.violations || []).map((violation) => `冲突：${violation.text}`),
    ...(result.hypotheses || []).map((hypothesis) => hypothesis.text),
    unexplained ? `${unexplained} 条信息没有解释` : "",
  ].filter(Boolean);
  const team = [
    `恶魔 ${world.demonSeat} 号`,
    minions.length ? `爪牙 ${minions.join("、")} 号` : "",
    world.succession ? `原恶魔 ${world.succession.fromSeat} 号` : "",
  ].filter(Boolean);
  return {
    title: team.length > 1 ? team.join("，") : `${team[0]}，没有爪牙`,
    note: notes.join("；") || (wrong ? `${wrong} 条信息不成立` : "没有冲突"),
  };
}

function evilSeatKey(result) {
  return [...(result?.world?.evilSeats || [])]
    .map(Number)
    .sort((left, right) => left - right)
    .join(",");
}

/**
 * For each shown result, whether it is a base world whose succession variant is also shown: same
 * evil seats, and the variant's former demon is this world's demon. Without a line saying no
 * succession happened, the two cards are easy to mistake for the same world. Worlds that merely
 * share evil seats with a different demon (3 demon/6 minion vs 6 demon/3 minion) are not twins.
 */
export function findSeatTwins(results) {
  return results.map((result) => {
    const world = result?.world;
    if (!world || world.succession) {
      return false;
    }

    const key = evilSeatKey(result);
    return results.some(
      (other) =>
        other !== result &&
        other?.world?.succession &&
        Number(other.world.succession.fromSeat) === Number(world.demonSeat) &&
        evilSeatKey(other) === key,
    );
  });
}

/**
 * The world's line of seats; a succession is spelled out instead of listing the dead demon as a
 * minion. `twin` (findSeatTwins): this base world's succession variant is also shown, so it says
 * no succession happened instead of looking identical.
 */
export function renderWorldTeam(result, { twin = false } = {}) {
  const world = result.world || {};
  const succession = successionText(world);
  const minions = succession
    ? (world.minionSeats || []).filter((seat) => seat !== world.succession.fromSeat)
    : world.minionSeats || [];
  const minionText = minions.length ? minions.map((seat) => `${seat}号`).join("、") : "无";
  return `
    <p class="notes-world-team">
      恶魔 ${escapeHtml(world.demonSeat)}号；爪牙 ${escapeHtml(minionText)}；邪恶方 ${escapeHtml(result.evilText || "")}
    </p>
    ${succession ? `<p class="notes-world-succession">${escapeHtml(succession)}</p>` : ""}
    ${
      !succession && twin
        ? `<p class="notes-world-succession">${escapeHtml(`${noSuccessionText(world, twin)}（另有同座位的传位局势）`)}</p>`
        : ""
    }
  `;
}

/** The hypotheses a world needs, and for an infeasible world the constraints it breaks. */
export function renderHypotheses(result) {
  const violations = result.violations || [];
  const hypotheses = result.hypotheses || [];
  if (!violations.length && !hypotheses.length) {
    return "";
  }

  return `
    <div class="notes-world-hypotheses">
      ${
        violations.length
          ? `<ul class="notes-world-violations">${violations
              .map((violation) => `<li>冲突：${escapeHtml(violation.text)}</li>`)
              .join("")}</ul>`
          : ""
      }
      ${
        hypotheses.length
          ? `<h5>假设</h5><ul>${hypotheses
              .map((hypothesis) => `<li>${escapeHtml(hypothesis.text)}<small>成本 ${escapeHtml(hypothesis.cost)}</small></li>`)
              .join("")}</ul>`
          : ""
      }
    </div>
  `;
}
