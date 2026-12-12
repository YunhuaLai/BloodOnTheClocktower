import { state, noteAlignmentOptions } from "../state.js";
import { escapeHtml as esc, getOptionLabel } from "../utils.js";
import { buildDeductionInput, publicPhase, restorePhase, phaseIndex } from "../notes/notes-replay.js";
import { loadWorldlineAnalysis } from "../notes/notes-analysis-client.js";
import { downloadJson } from "../notes/notes-game-actions.js";
import { formatShare } from "../notes/notes-worldline-summary-render.js";
import { replayDialog } from "./dialog.js";
import { phases, label } from "./history.js";
import { matchTruth, publicRow, turningPoints } from "./report-data.js";

function chart(canvas,rows,seat,publicOnly) {
  const ctx = canvas.getContext("2d");
  canvas.width = 1000;
  canvas.height = 550;
  ctx.fillStyle = "#faf9f5";
  ctx.fillRect(0,0,1000,550);
  ctx.fillStyle = "#202831";
  ctx.font = "bold 31px sans-serif";
  ctx.fillText((publicOnly ? "公开复盘" : "玩家复盘") + " · " + seat + "号座位",54,57);
  ctx.font = "22px sans-serif";
  ctx.fillText("当前引擎重算 · 解释成本加权占比 · 缺失阶段留空",54,95);
  const x = i => rows.length === 1 ? 510 : 112 + i * 810 / (rows.length-1);
  for (const [field,color,title,offset] of [["demon","#ac3443","恶魔",114],["evil","#245c9c","邪恶",310]]) {
    ctx.fillStyle = color;
    ctx.fillText("● " + title,offset,140);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    let last = null;
    rows.forEach((row,i) => {
      const value = row.seats?.find(p => p.seat === seat)?.[field];
      if (value == null) { last = null; return; }
      const y = 400 - 230*value;
      if (last) {
        ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(x(i),y); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(x(i),y,5,0,2*Math.PI); ctx.fill();
      last = [x(i),y];
    });
  }
  ctx.fillStyle = "#354151";
  ctx.font = "19px sans-serif";
  ctx.fillText("100%",36,176); ctx.fillText("50%",46,291); ctx.fillText("0%",58,405);
  ctx.fillText("可行数",12,484);
  ctx.textAlign = "center";
  rows.forEach((row,i) => {
    if (i % Math.ceil(rows.length/10)) return;
    ctx.fillText(label(row),x(i),444);
    ctx.fillText(row.missing ? "—" : (row.approximate ? "≈" : "") + row.count,x(i),484);
  });
  ctx.fillText("≈ 表示求解含近似 · 占比不代表真实概率",500,530);
}

function privateDetails(game,restored,result) {
  const truth = restored.scriptId === "s001" && restored.scriptMode === "script" ? matchTruth(restored,game.settlement,state.roles,result.audit) : null;
  const snapshot = game.phaseSnapshots?.[phaseIndex(restored)];
  const judgement = snapshot ? restored.players.map(p => {
    const actual = game.settlement?.players?.find(r => r.id === p.id);
    return p.seat + "号 " + getOptionLabel(noteAlignmentOptions,p.alignment) + " → " +
      getOptionLabel(noteAlignmentOptions,actual?.finalAlignment);
  }).join("，") : "当时判断未记录";
  const evidence = result.sensitivity;
  const impacts = (evidence?.rows || []).filter(r => truth?.failures.includes(r.id))
    .map(r => r.label + " · " + (r.conflict || "移除后恶魔分布变化 " + formatShare(r.distance)));
  return {truth,judgement,impacts,scope:evidence ? evidence.checked + "/" + evidence.total : null};
}

function present(root,rows,publicOnly) {
  const seats = [...new Set(rows.flatMap(row => row.seats?.map(p => p.seat) || []))];
  const first = rows.find(r => r.truth && !r.truth.feasible);
  const incomplete = rows.some(r => !r.truth);
  const verdict = !rows.length ? "没有可核对的阶段" : first ? (incomplete ? "已核对阶段中首次排除" : "真实局势首次被排除") +
    " · " + label(first) + " · " + first.truth.reasons.join("、") :
    incomplete ? "阶段或真相不完整，无法确认首次排除。" : "已核对阶段均保留真实局势。";
  const points = turningPoints(rows).map(p => label(rows[p.index]) + " · " +
    (p.conflict || "恶魔分布变化 " + formatShare(p.delta)));
  root.innerHTML = `<h3>${publicOnly ? "脱敏预览" : "私人报告"}</h3>
    <p>按当前引擎重算，曲线跟随座位。可行数标记近似时，座位占比也可能变化。</p>
    ${seats.length ? '<label>查看座位<select>' + seats.map(s => '<option value="' + Number(s) + '">' + Number(s) + '号</option>').join("") +
      '</select></label><canvas aria-label="恶魔及邪恶占比变化"></canvas>' : ""}
    <p>关键转折 · ${esc(points.join("；") || "暂无可比较的变化")}</p>
    ${publicOnly ? '<button type="button" data-json>导出公开 JSON</button>' +
      (seats.length ? '<button type="button" data-png>导出当前座位曲线 PNG</button>' : "") :
      "<p>" + esc(verdict) + "</p><p>以下对照当时判断与最终阵营。与真实局势不符的信息可能来自醉毒、登记或模型简化。</p>"}
    ${rows.map(row => {
      if (row.missing) return "<p>" + label(row) + " · 无快照或未完成重算</p>";
      const votes = row.votes.map(n => (n.from || "?") + "号提名" + (n.to || "?") + "号 · 投票座位 " + (n.voters.join("、") || "无记录"));
      return `<details><summary>${label(row)} · 可行 ${row.count}${row.approximate ? "（近似）" : ""}</summary>
        <p>${esc(votes.join("；") || "无提名投票记录")}</p>
        ${publicOnly ? "" : "<p>" + esc(row.judgement) + "</p><p>敏感性检查 " + esc(row.scope || "未运行") + "</p><ul>" +
          row.impacts.map(text => "<li>" + esc(text) + "</li>").join("") + "</ul>"}
        <ul>${row.seats.map(p => "<li>" + esc(p.seat + "号 · " + (p.claim || "未声明") + " · 恶魔 " +
          (p.demon == null ? "—" : formatShare(p.demon)) + " · 邪恶 " + (p.evil == null ? "—" : formatShare(p.evil))) + "</li>").join("")}</ul>
      </details>`;
    }).join("")}`;
  const select = root.querySelector("select"), canvas = root.querySelector("canvas");
  if (select) {
    select.onchange = () => chart(canvas,rows,Number(select.value),publicOnly);
    select.onchange();
  }
  if (!publicOnly) return;
  root.querySelector("[data-json]").onclick = () => downloadJson({type:"public-review",version:1,rows},"public-review.json");
  if (canvas) root.querySelector("[data-png]").onclick = () => {
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = "public-review.png";
    link.click();
  };
}

export function openReport(game) {
  const main = replayDialog(game,"复盘报告");
  if (!main) return;
  main.innerHTML = '<button type="button" data-private>玩家报告</button> <button type="button" data-public>脱敏预览与导出</button><section></section>';
  const root = main.querySelector("section");
  let revision = 0;
  async function run(publicOnly) {
    const current = ++revision;
    const valid = () => current === revision && root.isConnected;
    const rows = [], steps = phases(game);
    const view = publicOnly ? "public" : "player";
    for (const at of steps) {
      if (!valid()) return;
      root.textContent = "重算 " + label(at) + " · " + (rows.length+1) + "/" + steps.length;
      const options = {view,at,roles:state.roles};
      const restored = publicOnly ? publicPhase(game,state.roles,at) : restorePhase(game,options);
      if (restored.unavailable) { rows.push(publicRow(restored,null)); continue; }
      try {
        const input = buildDeductionInput(game,options);
        const result = await loadWorldlineAnalysis(input,null,[],publicOnly ? "public" : "report");
        if (!valid()) return;
        const row = publicRow(restored,result);
        if (!publicOnly) Object.assign(row,privateDetails(game,restored,result));
        rows.push(row);
      } catch {
        if (valid()) root.textContent = "重算未完成，请确认浏览器可运行 Worker 后重试。";
        return;
      }
    }
    if (valid()) present(root,rows,publicOnly);
  }
  main.querySelector("[data-private]").onclick = () => run(false);
  main.querySelector("[data-public]").onclick = () => run(true);
  run(false);
}
