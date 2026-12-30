import { getGameScriptName } from "../game-script.js";
import { state } from "../state.js";
import { escapeHtml as esc } from "../utils.js";
import { findGameRole } from "../notes-claims.js";
import { formatShare } from "../notes/notes-worldline-summary-render.js";
import { label } from "./history.js";
import { turningPoints } from "./report-data.js";

// 复盘报告里画出来的部分。数字都从 report-data.js 的每一阶段来，这里只排版；导出的图片在 report.js 里另画。

const WINNERS = {good:"善良获胜",evil:"邪恶获胜"};
const SIDES = {good:"善良",evil:"邪恶"};
const share = value => value == null ? "—" : formatShare(value);
const shareOf = (row,seat,field) => row?.seats?.find(p => p.seat === seat)?.[field] ?? null;

/** 最上面的结果：哪一局、谁赢了、怎么赢的。只在玩家报告里，脱敏预览不写结算的内容。 */
export function renderOutcome(game) {
  const {winner,reason} = game.settlement || {};
  const line = [game.title,getGameScriptName(game,state.scripts),game.playerCount + " 人"].filter(Boolean).join("，");
  return `<header class="report-outcome"><p>${esc(line)}</p>
    <h3${WINNERS[winner] ? ` data-side="${winner}"` : ""}>${WINNERS[winner] || "胜负未知"}</h3>
    ${reason ? `<p class="report-reason">${esc(reason)}</p>` : ""}
    ${game.settlement ? "" : "<p>赛后结算还没有保存。</p>"}</header>`;
}

/** 先看哪一座：结算里最后是恶魔的那一座；没有结算、不止一个时是第一座。脱敏预览总是第一座。 */
export function firstSeat(game,seats,publicOnly) {
  const demons = publicOnly ? [] : (game.settlement?.players || []).filter(p => findGameRole(p.finalRole,game)?.type === "demon");
  return demons.length === 1 && seats.includes(Number(demons[0].seat)) ? Number(demons[0].seat) : seats[0];
}

/** 一座在每个阶段的恶魔占比（实线）和邪恶占比（虚线）。没有快照的阶段断开。width：能用多宽，字才不会被放大缩小。 */
export function renderChart(rows,seat,width) {
  const [left,right,top,bottom] = [46,width - 56,14,164];
  const x = i => rows.length === 1 ? (left + right) / 2 : left + i * (right - left) / (rows.length - 1);
  const y = value => bottom - (bottom - top) * value;
  const at = ([i,value]) => x(i).toFixed(1) + " " + y(value).toFixed(1);
  /** 连着有数的几段。 */
  const runs = field => rows.reduce((list,row,i) => {
    const value = shareOf(row,seat,field);
    if (value == null) list.push([]);
    else list.at(-1).push([i,value]);
    return list;
  },[[]]).filter(run => run.length);
  const demon = runs("demon"), evil = runs("evil");
  const last = demon.at(-1)?.at(-1), lastEvil = evil.at(-1)?.at(-1);
  const line = run => "M" + run.map(at).join("L");
  const dot = (run,name) => run.length === 1 ? `<circle class="${name}" cx="${x(run[0][0]).toFixed(1)}" cy="${y(run[0][1]).toFixed(1)}" r="3"/>` : "";
  const every = Math.ceil(rows.length / Math.max(2,Math.floor((right - left) / 42)));
  const first = demon[0]?.[0];
  const told = last ? `${seat} 号的恶魔座位占比，${label(rows[first[0]])} ${share(first[1])}，${label(rows[last[0]])} ${share(last[1])}` : `${seat} 号的恶魔座位占比，没有可用的阶段`;
  const showsEvil = lastEvil && (!last || Math.abs(y(lastEvil[1]) - y(last[1])) > 18);
  return `<svg viewBox="0 0 ${width} 190" role="img" aria-label="${esc(told)}">
    ${[[0,"0%"],[.5,"50%"],[1,"100%"]].map(([value,text]) => `<path class="report-grid" d="M${left} ${y(value)}H${right}"/><text x="${left - 8}" y="${y(value) + 4}" text-anchor="end">${text}</text>`).join("")}
    ${evil.map(run => `<path class="report-evil" d="${line(run)}"/>` + dot(run,"report-evil-dot")).join("")}
    ${demon.map(run => `<path class="report-area" d="${line(run)}L${x(run.at(-1)[0]).toFixed(1)} ${bottom}L${x(run[0][0]).toFixed(1)} ${bottom}Z"/><path class="report-demon" d="${line(run)}"/>` + dot(run,"report-dot")).join("")}
    ${last ? `<circle class="report-dot" cx="${x(last[0]).toFixed(1)}" cy="${y(last[1]).toFixed(1)}" r="6"/><text class="report-last" x="${(x(last[0]) + 11).toFixed(1)}" y="${(y(last[1]) + 5).toFixed(1)}">${share(last[1])}</text>` : ""}
    ${showsEvil ? `<text x="${(x(lastEvil[0]) + 11).toFixed(1)}" y="${(y(lastEvil[1]) + 5).toFixed(1)}">${share(lastEvil[1])}</text>` : ""}
    ${rows.map((row,i) => (rows.length - 1 - i) % every ? "" : `<text x="${x(i).toFixed(1)}" y="184" text-anchor="middle">${row.phaseType === "day" ? "日" : "夜"} ${row.phaseNumber}</text>`).join("")}</svg>`;
}

/** 这一阶段比上一阶段多了什么：谁死了、谁换了声明。都没有时只写恶魔分布变了多少。 */
function describeStep(before,row) {
  const was = seat => before.seats.find(p => p.seat === seat);
  const dead = {executed:"处决","night-dead":"死亡"};
  const events = [
    ...row.seats.filter(p => dead[p.status] && was(p.seat)?.status !== p.status).map(p => p.seat + "号" + dead[p.status]),
    ...row.seats.filter(p => p.claim && was(p.seat)?.claim !== p.claim).map(p => p.seat + "号声明" + p.claim),
  ];
  return events.slice(0,3).join("，") + (events.length > 3 ? ` 等 ${events.length} 项` : "");
}

export function renderTurns(rows,seat) {
  const points = turningPoints(rows);
  if (!points.length) return "<p>暂无可比较的变化</p>";
  return `<ul class="report-turns">${points.map(({index,conflict,delta}) => {
    const step = describeStep(rows[index - 1],rows[index]);
    const change = conflict || "恶魔分布变化 " + formatShare(delta);
    const [from,to] = [index - 1,index].map(i => shareOf(rows[i],seat,"demon"));
    return `<li><span>${label(rows[index])}</span><span>${step ? `${esc(step)}<small>${esc(change)}</small>` : esc(change)}</span>
      <strong><span class="visually-hidden">${seat} 号 </span>${share(from)} → ${share(to)}</strong></li>`;
  }).join("")}</ul>`;
}

export function renderVoteList(rows) {
  const days = rows.filter(row => row.phaseType === "day" && !row.missing);
  return `<details><summary>提名和投票</summary>${days.length ? `<ul>${days.map(row => {
    const votes = row.votes.map(n => (n.from || "?") + "号提名" + (n.to || "?") + "号 · 投票座位 " + (n.voters.join("、") || "无记录"));
    return `<li><b>${label(row)}</b><span>${esc(votes.join("；") || "无提名投票记录")}</span></li>`;
  }).join("")}</ul>` : "<p>无提名投票记录</p>"}</details>`;
}

/** 结算里每个人的身份：换过的写成「前 → 后」。 */
export function renderIdentities(game) {
  const players = game.settlement?.players || [];
  const change = (before,after) => before && after && before !== after ? before + " → " + after : after || before;
  return `<details><summary>所有人的身份</summary>${players.length ? `<ul class="report-people">${players.map(p => {
    const name = game.players.find(player => player.id === p.id)?.name || "";
    const role = findGameRole(p.finalRole || p.initialRole,game);
    const more = [p.changes,p.impairment].filter(Boolean).join("；");
    return `<li><b>${esc(p.seat)}号</b><span>${esc(name)}</span><span data-type="${esc(role?.type || "")}">${esc(change(p.initialRole,p.finalRole) || "未知")}</span>
      <span data-side="${esc(p.finalAlignment || p.initialAlignment || "")}">${change(SIDES[p.initialAlignment],SIDES[p.finalAlignment]) || "未知"}</span>${more ? `<small>${esc(more)}</small>` : ""}</li>`;
  }).join("")}</ul>` : "<p>赛后结算还没有保存。</p>"}</details>`;
}

export function renderPhases(rows,publicOnly) {
  return `<div class="report-phases"><h4>逐个阶段</h4>${rows.map(row => row.missing ? `<p>${label(row)} · 无快照或未完成重算</p>` : `
    <details><summary>${label(row)} · 可行 ${row.count}${row.approximate ? "（近似）" : ""}</summary>
      ${publicOnly ? "" : `<p>${esc(row.judgement)}</p><p>敏感性检查 ${esc(row.scope || "未运行")}</p>${row.impacts.length ? `<ul>${row.impacts.map(text => `<li>${esc(text)}</li>`).join("")}</ul>` : ""}`}
      <ul class="report-shares">${row.seats.map(p => `<li><b>${p.seat}号</b><span>${esc(p.claim || "未声明")}</span><span>恶魔 ${share(p.demon)}</span><span>邪恶 ${share(p.evil)}</span></li>`).join("")}</ul>
    </details>`).join("")}</div>`;
}
