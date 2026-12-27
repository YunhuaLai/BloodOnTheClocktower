// 详细统计的内容：玩家和说书人两种视角。「我的」下面有一屏，对局列表里也能打开（dialog.js）。数字由 summary.js 算。
import { ensureNotesState } from "../notes-state.js";
import { renderTabs, setContent } from "../profile/layout.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { summarize } from "./summary.js";

const VIEWS = [{ id: "player", label: "玩家" }, { id: "storyteller", label: "说书人" }];
const NO_SAMPLE = "暂无样本";
const PAIRS = 10;
// 一张表先给这么多行；玩过的人会有上百个。
const ROWS = 10;

const percent = (part, all) => (all ? `${((100 * part) / all).toFixed(1).replace(/\.0$/, "")}%` : NO_SAMPLE);

function renderHero(value, label, detail) {
  return `<div class="stats-hero"><b${value === NO_SAMPLE ? ' class="is-empty"' : ""}>${value}</b><p><strong>${label}</strong>${detail && `<span>${detail}</span>`}</p></div>`;
}

const renderFigure = (value, label, sample) => `<div><dt>${label}</dt><dd${value === NO_SAMPLE ? ' class="is-empty"' : ""}>${value}</dd><dd class="stats-sample">${sample}</dd></div>`;

/** rows：[{ label, count, known, wins }]；name：第一列是什么。rates：这张表有没有胜负可说（说书人看常见玩家时没有）。 */
function renderTable(id, title, name, rows, { rates = true, open = false } = {}) {
  if (!rows.length) return `<section class="stats-table"><h2>${title}</h2><p class="me-text">${NO_SAMPLE}</p></section>`;
  const sorted = [...rows].sort((a, b) => b.count - a.count);
  const shown = open ? sorted : sorted.slice(0, ROWS);
  const cells = ({ count, known, wins }) => (rates
    ? `<td>${count}</td><td>${wins}</td><td>${percent(wins, known)}${known && known < count ? `<small>按 ${known} 局</small>` : ""}</td>`
    : `<td>${count}</td>`);
  return `<table class="stats-table${rates ? "" : " is-plain"}">
    <caption>${title}</caption>
    <thead><tr><th scope="col">${name}</th><th scope="col">局数</th>${rates ? '<th scope="col">胜</th><th scope="col">胜率</th>' : ""}</tr></thead>
    <tbody>${shown.map((row) => `<tr><th scope="row">${escapeHtml(row.label)}</th>${cells(row)}</tr>`).join("")}</tbody>
  </table>
  ${sorted.length > ROWS ? `<button type="button" class="stats-more" data-stats-table="${id}" aria-expanded="${open}">${open ? "收起" : `显示全部 ${sorted.length} 行`}</button>` : ""}`;
}

function renderStatistics(host, opened) {
  const s = summarize(ensureNotesState().games, state.roles, host, state.scripts);
  const table = (id, title, name, map, options) => renderTable(id, title, name, [...map.values()], { ...options, open: opened.has(id) });
  const teams = new Map([...s.teams].map(([side, row]) => [side, { ...row, label: side === "good" ? "善良" : "邪恶" }]));
  const pairs = new Map([...s.pairs].sort((a, b) => b[1].count - a[1].count).slice(0, PAIRS));
  const unknown = s.count - s.known;
  const nominated = `${host ? "全桌" : "本人"}提名 ${s.nominations} 次，投票 ${s.votes} 票${host ? "" : `，被提名 ${s.targets} 次`}（按已记录座位）。`;
  return `
    ${host ? renderHero(percent(s.good, s.count), "善良胜率", s.count ? `${s.count} 局里善良赢了 ${s.good} 局` : "")
      : renderHero(percent(s.wins, s.known), "个人胜率", [s.known && `${s.known} 局赢了 ${s.wins} 局`, unknown && `另有 ${unknown} 局没有自己的最终阵营`].filter(Boolean).join("，"))}
    ${host ? "" : `<dl class="stats-figures">
      ${renderFigure(percent(s.hits, s.guesses), "恶魔判断准确率", s.guesses ? `${s.hits} / ${s.guesses} 局` : "")}
      ${renderFigure(percent(s.deaths, s.survival), "首夜死亡率", s.survival ? `${s.deaths} / ${s.survival} 局` : "")}
      ${renderFigure(s.survival ? (s.rounds / s.survival).toFixed(2) : NO_SAMPLE, "平均存活轮数", s.survival ? `${s.survival} 局` : "")}
    </dl>
    ${table("teams", "按阵营", "最终阵营", teams)}`}
    ${table("scripts", host ? "剧本与善良胜率" : "按剧本", "剧本", s.scripts)}
    ${host ? "" : table("characters", "按初始角色", "角色", s.characters)}
    ${host ? table("partners", "常见玩家", "玩家", s.partners, { rates: false }) : table("partners", "常用搭档与同桌胜率", "玩家", s.partners)}
    ${table("pairs", "常见同桌组合（前十）", "组合", pairs, { rates: !host })}
    <div class="stats-notes">
      <p>${nominated}</p>
      <p>含已归档。排除进行中或胜方未知的 ${s.excluded} 局。</p>
      <p>同一昵称每局只计一次，未命名玩家不计。</p>
      ${host ? "" : `<details><summary>统计口径</summary>
        <p>个人胜负按结算最终阵营，角色按初始身份。未知阵营不计入胜率分母。存活轮次按活到的白天数，排除旅行者、晚加入和时间不明者。</p>
        <p>取结束阶段保存的「我的推测」（含历史修正），与结算最终身份按玩家 ID 比对。只计身份完整且实际和推测各有一名恶魔的局。</p>
      </details>`}
    </div>`;
}

/** 画在 root 里，返回 { update() }：对局有变化时重算。 */
export function mountStatistics(root) {
  let view = VIEWS[0].id;
  const opened = new Set(); // 展开着的表
  root.innerHTML = '<div class="stats-views"></div><div class="stats"></div>';
  const [tabs, content] = root.children;
  function update() {
    setContent(tabs, renderTabs("对局视角", VIEWS, view, "data-stats-view"));
    setContent(content, renderStatistics(view === "storyteller", opened));
  }
  root.addEventListener("click", (event) => {
    const { statsView, statsTable } = event.target.closest("button")?.dataset || {};
    if (statsView) {
      view = statsView;
      opened.clear();
    } else if (statsTable && !opened.delete(statsTable)) {
      opened.add(statsTable);
    }
    if (statsView || statsTable) update();
  });
  update();
  return { update };
}
