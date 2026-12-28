import { state, noteAlignmentOptions } from "../state.js";
import { escapeHtml as esc, getOptionLabel } from "../utils.js";
import { openPictureDialog } from "../copy-dialog.js";
import { icon } from "../icons.js";
import { isWeChat } from "../wechat.js";
import { buildDeductionInput, publicPhase, restorePhase, phaseIndex } from "../notes/notes-replay.js";
import { loadWorldlineAnalysis } from "../notes/notes-analysis-client.js";
import { downloadJson, RECORD_ONLY } from "../notes/notes-game-actions.js";
import { formatShare } from "../notes/notes-worldline-summary-render.js";
import { replayDialog } from "./dialog.js";
import { phases, label } from "./history.js";
import { matchTruth, publicRow } from "./report-data.js";
import { firstSeat, renderChart, renderIdentities, renderOutcome, renderPhases, renderTurns, renderVoteList } from "./report-render.js";

/** 导出的图片。 */
export function chart(canvas,rows,seat,publicOnly) {
  const ctx = canvas.getContext("2d");
  // 画布没挂在页面上，sans-serif 不会按页面的语言选中文字体：直接用页面的字体。
  const { fontFamily } = getComputedStyle(document.body);
  canvas.width = 1000;
  canvas.height = 550;
  ctx.fillStyle = "#faf9f5";
  ctx.fillRect(0,0,1000,550);
  ctx.fillStyle = "#202831";
  ctx.font = "bold 31px " + fontFamily;
  ctx.fillText((publicOnly ? "公开复盘" : "玩家复盘") + " · " + seat + "号座位",54,57);
  ctx.font = "22px " + fontFamily;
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
  ctx.font = "19px " + fontFamily;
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

function present(root,game,rows,publicOnly) {
  const seats = [...new Set(rows.flatMap(row => row.seats?.map(p => p.seat) || []))];
  const first = rows.find(r => r.truth && !r.truth.feasible);
  const incomplete = rows.some(r => !r.truth);
  const verdict = !rows.length ? "没有可核对的阶段" : first ? (incomplete ? "已核对阶段中首次排除" : "真实局势首次被排除") +
    " · " + label(first) + " · " + first.truth.reasons.join("、") :
    incomplete ? "阶段或真相不完整，无法确认首次排除。" : "已核对阶段均保留真实局势。";
  root.innerHTML = `${publicOnly ? '<h3 tabindex="-1">脱敏预览</h3>' : ""}
    ${seats.length ? `<div class="report-chart"><div><h4><span data-seat-name></span> 号的恶魔座位占比</h4><label>查看座位<select>${
      seats.map(s => '<option value="' + Number(s) + '">' + Number(s) + "号</option>").join("")}</select></label></div>
      <p>按当前引擎重算，曲线跟随座位。可行数标记近似时，座位占比也可能变化。</p>
      <div data-chart></div><p class="report-key" aria-hidden="true"><span>恶魔</span><span>邪恶</span></p></div>` : ""}
    <h4>关键转折</h4><div data-turns></div>
    ${publicOnly ? "" : `<p>${esc(verdict)}</p><p>以下对照当时判断与最终阵营。与真实局势不符的信息可能来自醉毒、登记或模型简化。</p>`}
    ${renderVoteList(rows)}${publicOnly ? "" : renderIdentities(game)}${renderPhases(rows,publicOnly)}
    ${publicOnly ? `<div class="report-export"><button type="button" data-json>导出公开 JSON</button>${
      seats.length ? '<button type="button" data-png>导出当前座位曲线 PNG</button>' : ""}<button type="button" data-private>返回玩家报告</button></div>` : ""}`;
  const select = root.querySelector("select");
  const draw = () => {
    const seat = Number(select?.value) || null;
    root.querySelector("[data-turns]").innerHTML = renderTurns(rows,seat);
    if (!select) return;
    const box = root.querySelector("[data-chart]");
    root.querySelector("[data-seat-name]").textContent = seat;
    box.innerHTML = renderChart(rows,seat,Math.max(280,Math.round(box.clientWidth) || 350));
  };
  if (select) {
    select.value = String(firstSeat(game,seats,publicOnly));
    select.onchange = draw;
  }
  draw();
  if (!publicOnly) return;
  root.querySelector("[data-json]").onclick = () => downloadJson({type:"public-review",version:1,rows},"public-review.json",RECORD_ONLY);
  if (select) root.querySelector("[data-png]").onclick = () => {
    const canvas = document.createElement("canvas");
    chart(canvas,rows,Number(select.value),publicOnly);
    const picture = canvas.toDataURL("image/png");
    if (isWeChat()) {
      openPictureDialog({title:select.value + " 号座位的曲线",src:picture,alt:select.value + " 号座位的恶魔和邪恶占比曲线"});
      return;
    }
    const link = document.createElement("a");
    link.href = picture;
    link.download = "public-review.png";
    link.click();
  };
}

export function openReport(game) {
  const main = replayDialog(game,"复盘报告");
  if (!main) return;
  const open = document.createElement("button");
  open.type = "button";
  open.className = "notes-icon-button";
  open.title = "脱敏预览与导出";
  open.setAttribute("aria-label",open.title);
  open.innerHTML = icon("share");
  main.before(open);
  main.innerHTML = `<div data-outcome>${renderOutcome(game)}</div><section></section>`;
  const root = main.querySelector("section");
  let revision = 0;
  async function run(publicOnly) {
    const current = ++revision;
    const valid = () => current === revision && root.isConnected;
    const rows = [], steps = phases(game);
    const view = publicOnly ? "public" : "player";
    // 脱敏预览会拿给别人看：谁赢了、怎么赢的来自结算，不留在上面。
    main.querySelector("[data-outcome]").hidden = publicOnly;
    open.setAttribute("aria-pressed",String(publicOnly));
    root.innerHTML = '<p class="report-progress" role="status"></p>';
    const progress = root.querySelector("p");
    for (const at of steps) {
      if (!valid()) return;
      progress.textContent = "重算 " + label(at) + " · " + (rows.length+1) + "/" + steps.length;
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
        if (!valid()) return;
        progress.textContent = "重算未完成，请确认浏览器可运行 Worker 后重试。";
        progress.insertAdjacentHTML("afterend",'<button type="button">重试</button>');
        root.querySelector("button").onclick = () => { open.focus(); run(publicOnly); };
        return;
      }
    }
    if (!valid()) return;
    present(root,game,rows,publicOnly);
    main.scrollTop = 0;
    if (publicOnly) {
      root.querySelector("[data-private]").onclick = () => { open.focus(); run(false); };
      root.querySelector("h3").focus();
    }
  }
  open.onclick = () => run(open.getAttribute("aria-pressed") !== "true");
  run(false);
}
