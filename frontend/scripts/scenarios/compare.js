import { escapeHtml as esc } from "../utils.js";
import { formatShare } from "../notes/notes-worldline-summary-render.js";

export function compare(columns) {
  const row = (label,cell) => `<tr><th>${label}</th>${columns.map(({result}) =>
    "<td>" + esc(cell(result)) + "</td>").join("")}</tr>`;
  return `<div class="scenario-scroll"><table><caption>按解释成本加权 · 恶魔 / 邪恶</caption>
    <thead><tr><th>方案</th>${columns.map(c => "<th>" + esc(c.name) + "</th>").join("")}</tr></thead>
    <tbody>${row("可行数",r => r.feasibleCount)}${row("最低成本",r => r.feasibleCount ? r.results[0].cost : "冲突")}
    ${row("求解",r => r.approximateCount ? "近似" : "精确")}
    ${columns[0].result.players.map(({seat}) => row(esc(seat) + "号",r => {
      const s = r.seatSummary[seat];
      return s ? formatShare(s.demonShare) + " / " + formatShare(s.evilShare) : "—";
    })).join("")}</tbody></table></div>`;
}

export function impact(result) {
  const {rows,total,checked,used,budget,approximate} = result.sensitivity;
  const dependencies = result.results.filter(r => r.feasible).slice(0,1).flatMap(r => r.hypotheses)
    .filter(h => ["poisoned","drunk","marked_poison","possible_poison"].includes(h.type));
  const changes = rows.filter(r => r.distance > 0);
  const conflicts = rows.filter(r => r.conflict);
  const line = r => "<li>" + esc(r.label) + " · " + (r.conflict ||
    "恶魔分布变化 " + formatShare(r.distance)) + " · 剩余 " + r.feasibleCount + " 局势</li>";
  return `<p>按记录顺序检查前 ${checked} / ${total} 条 · 节点预算已用 ${used} / ${budget}
    ${approximate ? " · 近似" : ""}${checked < total ? " · 未检查其余记录" : ""}</p>
    <p>逐条移除后比较恶魔分布的总变差距离。变化越大，结论越依赖该条信息。</p>
    ${dependencies.map(h => "<p>最低成本局势依赖 · " + esc(h.text) + "</p>").join("")}
    ${conflicts.length ? "<h5>移除后的冲突状态</h5><ul>" + conflicts.map(line).join("") + "</ul>" : ""}
    ${changes.length ? "<h5>关键证据（按变化排序）</h5><ol>" + changes.map(line).join("") + "</ol>" :
      checked && !conflicts.length ? "<p>已检查范围内恶魔分布稳定。</p>" : ""}
    <p>分布不变 · ${rows.filter(r => r.distance === 0).length} 条</p>`;
}
