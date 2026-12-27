import { reportCaught } from "../error-report.js";
import { icon } from "../icons.js";
import { app, state } from "../state.js";
import { evidenceMap } from "./evidence-map.js";
import { buildDeductionInput, visible, actualPhase } from "./notes-replay.js";
import { escapeHtml } from "../utils.js";
import { getDraftOrPlayer } from "../notes-state.js";
import { applySeatAngles } from "./notes-dial.js";
import {
  getCachedWorldlineAnalysis,
  isStaleAnalysisError,
  loadWorldlineAnalysis,
} from "./notes-analysis-client.js";
import {
  describeWorld,
  findSeatTwins,
  formatShare,
  renderConflictNotice,
  renderCurrentStateNotice,
  renderHypotheses,
  renderMarkNotice,
  renderShareRing,
  renderWorldTeam,
} from "./notes-worldline-summary-render.js";

let analysisRenderId = 0;

const deductionStatusLabels = {
  incomplete: "缺少数据",
  missing: "尚未建模",
  candidate: "候选规则待接入",
  manual: "需要人工判断",
  world_effect: "涉及全局效果",
};

function renderObservationList(items, emptyText, limit = 5) {
  if (!items.length) {
    return `<li>${escapeHtml(emptyText)}</li>`;
  }

  return items
    .slice(0, limit)
    .map((item) => `<li>${escapeHtml(item.label || item.observation?.label || "")}</li>`)
    .join("");
}

function renderFalseObservationList(items, limit = 5) {
  if (!items.length) {
    return "<li>无冲突信息</li>";
  }

  return items
    .slice(0, limit)
    .map(
      (item) => `
        <li>
          <strong>${escapeHtml(item.observation.label)}</strong>
          <span>${escapeHtml(item.explanation.text)}（成本 ${item.explanation.cost}）</span>
        </li>
      `,
    )
    .join("");
}

function renderBaselineList(items) {
  if (!items.length) {
    return "";
  }

  return `
    <ul class="notes-world-baseline">
      ${[...items]
        .sort((left, right) => Math.abs(right.cost) - Math.abs(left.cost))
        .slice(0, 3)
        .map((item) => {
          const costText = item.cost < 0 ? `降成本 ${Math.abs(item.cost)}` : `成本 ${item.cost}`;
          return `<li>${escapeHtml(`${item.text}（${costText}）`)}</li>`;
        })
        .join("")}
    </ul>
  `;
}

// One line each, the most plausible first; a tap folds the rest of it out.
function renderWorldResult(result, index, twin = false) {
  const matchScore = result.matchScore ?? result.likelihood ?? 0;
  const { title, note } = describeWorld(result, { twin });
  const { demonSeat, evilSeats = [], succession } = result.world || {};
  return `
    <details class="notes-world-card notes-world-card--${escapeHtml(result.classification)}" data-details-key="${escapeHtml(`world:${[demonSeat, ...evilSeats, succession ? "s" : ""].join("-")}`)}">
      <summary>
        <b>${index + 1}</b>
        <span class="notes-world-line"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span>
        ${icon("next")}
      </summary>
      <div class="notes-world-body">
        <p class="notes-world-match"><strong>${escapeHtml(result.classificationLabel)}</strong>匹配 ${matchScore}/100${result.tiedCount ? ` · 与另外 ${escapeHtml(result.tiedCount)} 个局势并列` : ""}</p>
        ${renderWorldTeam(result, { twin })}
        <div class="notes-world-cost">
          <span>解释成本 ${result.cost}</span>
          <span>错误信息 ${result.falseObservations.length}</span>
          <span>未解释 ${result.unexplainedCount}</span>
        </div>
        ${renderBaselineList(result.baseline)}
        ${renderHypotheses(result)}
        <div class="notes-world-card-grid">
          <section>
            <h5>自然成立</h5>
            <ul>${renderObservationList(result.trueObservations, "暂无成立信息")}</ul>
          </section>
          <section>
            <h5>需要解释</h5>
            <ul>${renderFalseObservationList(result.falseObservations)}</ul>
          </section>
        </div>
      </div>
    </details>
  `;
}

function renderSignals(signals) {
  if (!signals.length) {
    return "";
  }

  return `
    <section class="notes-world-signals">
      <h4>争议信息</h4>
      ${
        signals.some((signal) => signal.trueShare !== undefined)
          ? "<p>在可行局势中成立占比（按解释成本加权）最接近一半的信息。</p>"
          : ""
      }
      <div>
        ${signals
          .map(
            (signal) => `
              <span>
                ${escapeHtml(signal.observation.label)}
                <small>${
                  signal.trueShare === undefined
                    ? `${signal.trueCount}真 / ${signal.falseCount}假`
                    : `加权 ${escapeHtml(formatShare(signal.trueShare))} 成立`
                }</small>
              </span>
            `,
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderUnsupported(unsupported) {
  if (!unsupported.length) {
    return "";
  }

  return `
    <section class="notes-analysis-signals notes-analysis-signals--muted">
      <h4>未参与本次排序</h4>
      <p>这些记录会保留，但不会影响下方相对匹配分。</p>
      <details class="notes-analysis-details">
        <summary>查看全部 ${unsupported.length} 条</summary>
        <ul>
          ${unsupported
            .map(
              (item) => `
                <li>
                  <span>${escapeHtml(item.label)}</span>
                  <small>${escapeHtml(deductionStatusLabels[item.status] || item.status || "未支持")}</small>
                </li>
              `,
            )
            .join("")}
        </ul>
      </details>
    </section>
  `;
}

function renderEmpty(analysis) {
  if (analysis.unsupported.length) {
    return renderUnsupported(analysis.unsupported);
  }

  return `
    <section class="notes-analysis-signals">
      <p>暂无可计算信息。</p>
    </section>
  `;
}

function renderWorldResults(results) {
  const twins = findSeatTwins(results);
  return results.map((result, index) => renderWorldResult(result, index, twins[index])).join("");
}

function renderCoverage(analysis, excluded) {
  const data = analysis.coverage;
  const rows = analysis.observations.map(item => {
    const partial = item.usesCurrentState ? "部分参与（按当前状态）" : "完整参与";
    return partial + " · " + item.label;
  });
  const counts = data?.feasible ? analysis.players.map(({ seat }) => {
    const count = data.counts[seat];
    return seat + "号 · 恶魔 " + (count?.demon || 0) + " / " + data.feasible +
      "，邪恶 " + (count?.evil || 0) + " / " + data.feasible;
  }) : [];
  return `<details class="notes-analysis-details">
    <summary>记录明细与规则覆盖 · 引擎 ${escapeHtml(data?.engine || "未知")}</summary>
    <p>仅枚举阵营、恶魔和解释假设，未分配全部身份。暗流涌动以外的剧本仅供参考。</p>
    <p>信息规则覆盖 ${data?.supported ?? "未知"} / ${data?.roles ?? "未知"} 个角色。特殊效果来源 · ${escapeHtml(data?.effects.join("、") || "无")}</p>
    <ul>${[...rows, ...excluded].map(text => `<li>${escapeHtml(text)}</li>`).join("")}</ul>
    ${counts.length ? `<p>可行局势占比（等权计数）。下方座位分析按解释成本加权，两者均非真实概率。</p><ul>${counts.map(text => `<li>${escapeHtml(text)}</li>`).join("")}</ul>` : ""}
  </details>`;
}

function renderScenarios(game, analysis, gameId) {
  if (game.scriptMode !== "script" || game.scriptId !== "s001") return "";
  const id = "scenario-" + (++analysisRenderId);
  queueMicrotask(() => {
    const details = document.getElementById(id);
    if (!details) return;
    details.addEventListener("toggle", async () => {
      if (!details.open || details.dataset.loaded) return;
      details.dataset.loaded = "1";
      const root = details.querySelector("section");
      try {
        const { mount } = await import("../scenarios/panel.js");
        if (root.isConnected) mount(root, game, gameId, analysis);
      } catch { root.textContent = "方案加载失败，请刷新后重试。"; }
    });
  });
  return `<details class="notes-scenarios notes-analysis-signals" id="${id}"><summary>临时假设与方案</summary><section>加载中…</section></details>`;
}

// Which share the ring shows and the seat picked there (ui.shareView, ui.shareSeat).
const renderShares = (analysis, game) =>
  renderShareRing(analysis, game, { view: state.notes.ui.shareView, seat: state.notes.ui.shareSeat });

/** Another share or seat picked on the ring: only the ring is drawn again, so a scenario being tried out stays as it is. */
export function refreshShares(game) {
  const analysis = getCachedWorldlineAnalysis(buildAnalysisGame(game));
  const section = document.querySelector("[data-shares]");
  if (!analysis || !section) return;
  const { focusKey } = document.activeElement?.dataset || {};
  section.outerHTML = renderShares(analysis, game);
  applySeatAngles(app);
  if (focusKey) [...app.querySelectorAll("[data-focus-key]")].find((element) => element.dataset.focusKey === focusKey)?.focus({ preventScroll: true });
}

/** `input`: what was analysed (buildAnalysisGame); `game`: the game itself. */
function renderAnalysisPanel(input, analysis, excluded, game) {
  const scenarios = renderScenarios(input, analysis, game.id);
  const evilSlots = analysis.setup.minion + analysis.setup.demon;
  const totalEvidence = analysis.observations.length + analysis.unsupported.length;
  const coverage = totalEvidence
    ? Math.round((analysis.observations.length / totalEvidence) * 100)
    : 0;

  if (!analysis.observations.length && !analysis.unsupported.length && !excluded.length) {
    return renderAnalysisGuide() + scenarios + evidenceMap(input, analysis);
  }

  const hasEvidence = analysis.observations.length > 0;
  return `
    <section class="notes-analysis-panel notes-world-panel">
      ${hasEvidence ? renderConflictNotice(analysis) + renderShares(analysis, game) : ""}
      <div class="notes-analysis-header">
        <h2>最说得通的局势</h2>
        <p>枚举邪恶方位置，再计算解释成本（实验功能）。${input.playerCount}人局：邪恶 ${evilSlots}（爪牙 ${analysis.setup.minion} / 恶魔 ${analysis.setup.demon}）。</p>
        ${analysis.approximateCount ? `<p>近似求解 · ${analysis.approximateCount} 个局势使用估算成本，排序和占比可能变化。</p>` : ""}
        ${renderMarkNotice(analysis)}
      </div>
      ${
        hasEvidence
          ? `
            <div class="notes-world-list">
              ${
                analysis.results.length
                  ? renderWorldResults(analysis.results.slice(0, 10))
                  : "<p class=\"notes-analysis-empty\">暂无局势。</p>"
              }
            </div>`
          : renderEmpty(analysis)
      }
      ${scenarios}
      ${evidenceMap(input, analysis)}
      ${hasEvidence ? renderSignals(analysis.signals) : ""}
      <section class="notes-analysis-signals">
        <h3>证据覆盖 ${coverage}%</h3>
        ${renderCoverage(analysis, excluded)}
        <p>匹配分只用于比较本次候选局势，不代表真实概率。</p>
        <ul>
          <li>${escapeHtml(`参与排序 ${analysis.observations.length} 条；未参与 ${analysis.unsupported.length} 条；枚举 ${analysis.worldsChecked} 个局势${
            analysis.feasibleCount === undefined ? "" : `，其中 ${analysis.feasibleCount} 个可行`
          }`)}</li>
          ${renderObservationList(analysis.observations, "暂无计算信息", 6)}
        </ul>
      </section>
      ${hasEvidence ? renderCurrentStateNotice(analysis) + renderUnsupported(analysis.unsupported) : ""}
    </section>
  `;
}

// Shown instead of an empty space when nothing recorded yet can be computed.
function renderAnalysisGuide() {
  return `
    <section class="notes-analysis-signals notes-analysis-guide">
      <h2>局势推理</h2>
      <p>在玩家页记录身份和技能信息后，这里会列出可能的局势。</p>
    </section>
  `;
}

// The request body doubles as the cache key (notes-analysis-client.js), so leave out what the
// deduction backend never reads but changes often: the save timestamp, the hand-written memos and
// the suspected-role list that sit on the same tab. Otherwise every memo or suspected-role edit
// would refetch and flash the panel back to its loading state.
function buildAnalysisGame(game) {
  return buildDeductionInput({ ...game, players: game.players.map(getDraftOrPlayer) }, { roles: state.roles });
}

function renderAnalysisLoading(panelId) {
  return `
    <section class="notes-analysis-panel notes-world-panel" id="${escapeHtml(panelId)}">
      <div class="notes-analysis-header"><h2 role="status">正在计算局势</h2><p data-analysis-progress></p></div>
    </section>
  `;
}

function renderAnalysisError(message = "暂无推理结果。") {
  return `
    <section class="notes-analysis-signals notes-analysis-signals--muted">
      <h2>局势推理</h2>
      <p>${escapeHtml(message)}</p>
    </section>
  `;
}

async function hydrateAnalysis(panelId, input, excluded, game) {
  const panel = document.getElementById(panelId);
  if (!panel) {
    return;
  }

  try {
    // Next to the heading, not in it: a screen reader would read out every number.
    const progress = panel.querySelector?.("[data-analysis-progress]");
    const analysis = await loadWorldlineAnalysis(input, ({ checked, total }) => {
      if (progress) progress.textContent = "正在复核局势 " + checked + " / " + total;
    });
    const currentPanel = document.getElementById(panelId);
    if (!currentPanel) {
      return;
    }

    currentPanel.outerHTML = renderAnalysisPanel(input, analysis, excluded, game);
    applySeatAngles(app);
  } catch (error) {
    if (isStaleAnalysisError(error)) {
      return; // The game changed; the newer render's own panel shows the newer analysis.
    }
    console.error(error);
    // With a message for the reader it is a limit of the server, not a fault.
    if (!error.userMessage) reportCaught(error);
    const currentPanel = document.getElementById(panelId);
    if (currentPanel) {
      currentPanel.outerHTML = renderAnalysisError(error.userMessage);
    }
  }
}

export function renderBeyondWorldlineAnalysis(game) {
  const analysisGame = buildAnalysisGame(game);
  const excluded = game.players.map(getDraftOrPlayer).flatMap(player =>
    [...(player.claimHistory || []), ...(player.roleInfo?.records || [])]
      .filter(record => record.includeInDeduction === false && visible(record, actualPhase(game), "player"))
      .map(record => {
        const at = record.occurredPhase || record;
        return "主动排除 · " + player.seat + "号 第" + at.phaseNumber +
          (at.phaseType === "night" ? "夜 " : "天 ") + (record.role || "技能记录");
      }));
  const cachedAnalysis = getCachedWorldlineAnalysis(analysisGame);

  if (cachedAnalysis) {
    return renderAnalysisPanel(analysisGame, cachedAnalysis, excluded, game);
  }

  const panelId = `notesWorldAnalysis-${(analysisRenderId += 1)}`;
  queueMicrotask(() => hydrateAnalysis(panelId, analysisGame, excluded, game));
  return renderAnalysisLoading(panelId);
}
