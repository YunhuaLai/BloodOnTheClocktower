import { state, noteStatusOptions, noteAlignmentOptions } from "../state.js";
import { escapeHtml as esc, getOptionLabel } from "../utils.js";
import { actualPhase, buildDeductionInput, phaseIndex, restorePhase } from "../notes/notes-replay.js";
import { inputChange, summarizePhase } from "../notes/notes-phase-summary.js";
import { loadWorldlineAnalysis } from "../notes/notes-analysis-client.js";
import { renderConflictNotice, renderSeatSummary } from "../notes/notes-worldline-summary-render.js";
import { replayDialog } from "./dialog.js";

export const label = at => "第" + at.phaseNumber + (at.phaseType === "day" ? "天" : "夜");
export function phases(game) {
  const last = phaseIndex(actualPhase(game));
  return Array.from({length:Math.max(0,last-1)},(_,i) =>
    ({phaseType:i%2 ? "day":"night",phaseNumber:1 + Math.floor(i/2)}));
}

function circle(players,at) {
  return `<svg viewBox="0 0 320 320" role="img" aria-label="历史圆桌" class="history-ring">
    <circle cx="160" cy="160" r="124" fill="none" stroke="currentColor" opacity=".3"/>
    <text x="160" y="163" text-anchor="middle" fill="currentColor">${label(at)}</text>
    ${players.map((p,i) => {
      const angle = 2*Math.PI*i/players.length;
      const x = 160 + 124*Math.sin(angle), y = 160 - 124*Math.cos(angle);
      return `<g transform="translate(${x} ${y})">
        <circle r="17" fill="currentColor" opacity="${p.status === "alive" ? ".13" : ".32"}"/>
        <text y="5" text-anchor="middle" fill="currentColor">${esc(p.seat)}</text>
        ${["executed","night-dead"].includes(p.status) ? '<path d="M-13 13L13 -13" stroke="currentColor"/>' : ""}
      </g>`;
    }).join("")}</svg>`;
}
function seats(game,restored,view,hasSnapshot) {
  return restored.players.map(p => {
    const claims = p.claimHistory?.map(c => c.role).join("、") || p.claim || "未声明";
    const judgement = view !== "public" && hasSnapshot ?
      " · 判断 " + [getOptionLabel(noteAlignmentOptions,p.alignment),p.guessedRole,...(Array.isArray(p.tags) ? p.tags : [])].filter(Boolean).join(" ") : "";
    const truth = view === "omniscient" ? game.settlement?.players?.find(r => r.id === p.id) : null;
    const actual = truth ? " · 赛后揭晓 " + [truth.initialRole || "未知","→",truth.finalRole || "未知",
      getOptionLabel(noteAlignmentOptions,truth.initialAlignment) + "→" + getOptionLabel(noteAlignmentOptions,truth.finalAlignment),
      truth.changes,truth.impairment].filter(Boolean).join(" ") : "";
    return "<li><b>" + esc(p.seat) + "号</b><span>" + esc(getOptionLabel(noteStatusOptions,p.status) + " · " + claims + judgement + actual) + "</span></li>";
  }).join("");
}

const changes = {
  engine:"<p>记录没有改动。新版引擎会多用旅行者进出的阶段和「醉/毒」「清」标记，结果可能不同。</p>",
  records:"<p>输入已变化，可能有补录或修正。</p>",
};
function summary(data,players) {
  if (!data) return "<p>未记录</p>";
  return `<p>引擎 ${esc(data.engine)} · 规则 ${esc(data.rules)} · 输入 ${esc(data.input)}</p>
    <p>可行 ${esc(data.feasibleCount)} · 最低成本 ${esc(data.minimum ?? "—")}${data.approximate ? " · 近似" : ""}</p>
    ${renderSeatSummary({...data,players})}`;
}

export function openHistory(game) {
  const root = replayDialog(game,"历史回放");
  if (!root) return;
  const steps = phases(game);
  root.innerHTML = `<div class="history-pick"><label>阶段<select>${steps.map((at,i) =>
    `<option value="${i}">${label(at)}</option>`).join("")}</select></label>
    <label>视角<select><option value="player">玩家</option><option value="public">公开</option>
    <option value="omniscient">全知（玩家记录叠加赛后真相）</option></select></label></div><article></article>`;
  const [step,perspective] = root.querySelectorAll("select");
  const area = root.querySelector("article");
  step.selectedIndex = steps.length - 1;
  let revision = 0;
  async function show() {
    const current = ++revision;
    const at = steps[step.selectedIndex], view = perspective.value;
    if (!at) { area.textContent = "没有可回放阶段"; return; }
    const options = {at,roles:state.roles,view:view === "public" ? view : "player"};
    const restored = restorePhase(game,options);
    if (restored.unavailable) { area.textContent = restored.unavailable; return; }
    const snapshot = game.phaseSnapshots?.[phaseIndex(at)];
    const recorded = snapshot?.summary?.[view];
    const old = recorded?.view === view ? recorded : null;
    const input = buildDeductionInput(game,options);
    area.innerHTML = circle(restored.players,at) + "<ul class=\"history-seats\">" + seats(game,restored,view,Boolean(snapshot)) + "</ul>" +
      "<h3>当时分析</h3>" + summary(old,restored.players) +
      (old && changes[inputChange(old,input)] || "") +
      "<h3>新版重算</h3><section>计算中…</section>";
    try {
      const result = await loadWorldlineAnalysis(input,null,[],view);
      if (!root.isConnected || revision !== current) return;
      const latest = summarizePhase(input,result,view);
      area.lastElementChild.innerHTML = summary(latest,restored.players) + renderConflictNotice(result);
    } catch {
      if (revision === current) area.lastElementChild.textContent = "本次重算未完成，请检查 Worker 或重新选择阶段。";
    }
  }
  step.onchange = perspective.onchange = show;
  show();
}
