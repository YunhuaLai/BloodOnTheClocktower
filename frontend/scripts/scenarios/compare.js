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

export function renderPartitions(result) {
  const {total,alignment,fortune,slayer} = result.partitions;
  if (!total) return "<p>没有可行局势，请先检查冲突。</p>";
  const table = (title,items,note) => `<details><summary>${title}</summary><p>${note}</p>
    <ol>${items.map(item => `<li>${esc(item.seat)}号 · ${Object.entries(item.counts)
      .map(([key,count]) => esc(key) + " " + count).join(" / ")} · 最坏剩余 ${item.worst}</li>`).join("")}</ol></details>`;
  return `<p>当前 ${total} 个可行局势，按最坏剩余数从少到多排列。假定行动有效、无人干扰、无特殊登记。</p>
    ${table("核实阵营",alignment,"假定能准确核实目标当下阵营。")}
    ${table("猎手 · 存活目标",slayer,"假定猎手有能力且仅当前恶魔会死亡。")}
    ${table("占卜师 · 结果分布未知",fortune,"红鲱鱼未知。命中善良目标时可能出现额外的「是」，同一局势可计入两种结果。")}
    <p>若醉毒、特殊登记或说书人选择使结果不受约束，分布未知。每个候选的最坏情况都保留全部 ${total} 个局势。</p>`;
}
