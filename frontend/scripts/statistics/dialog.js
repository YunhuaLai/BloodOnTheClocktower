import { summarize } from "./summary.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { ensureNotesState, onNotesSpaceChange } from "../notes-state.js";

function rate(a,b) {
  return b ? (100*a/b).toFixed(1) + "%（" + a + "/" + b + "）" : "暂无样本";
}

function group(label, map, showRates = true) {
  const rows = [...map.values()].sort((a,b) => b.count - a.count);
  return `<details open><summary>${label}</summary><ul>${rows.map(row =>
    `<li>${escapeHtml(row.label)} · ${row.count} 局${showRates ? " · " + rate(row.wins,row.known) : ""}</li>`
  ).join("") || "<li>暂无样本</li>"}</ul></details>`;
}

export function openStatistics() {
  const dialog = document.createElement("dialog");
  dialog.className = "notes-replay";
  dialog.setAttribute("aria-label","个人统计");
  dialog.innerHTML = `<button>关闭</button><h2>个人统计</h2>
    <label>对局视角<select><option>玩家</option><option>说书人</option></select></label>
    <section></section>`;
  const select = dialog.querySelector("select");
  function render() {
    const host = select.selectedIndex === 1;
    const s = summarize(ensureNotesState().games,state.roles,host,state.scripts);
    const teams = new Map([...s.teams].map(([k,v]) => [k,{...v,label:k === "good" ? "善良" : "邪恶"}]));
    dialog.querySelector("section").innerHTML = `<h3>${s.count} 局 · ${host ? "善良胜率 " + rate(s.good,s.count) : "个人胜率 " + rate(s.wins,s.known)}</h3>
      <p>含已归档。排除进行中或胜方未知的 ${s.excluded} 局。</p>
      <p>${host ? "全桌" : "本人"}提名 ${s.nominations} 次 · 投票 ${s.votes} 票${host ? "" : " · 被提名 " + s.targets + " 次"}（按已记录座位）</p>
      ${host ? "" : `<p>首夜死亡率 ${rate(s.deaths,s.survival)}<br>
        平均存活 ${s.survival ? (s.rounds/s.survival).toFixed(2) + " 轮（" + s.survival + " 局）" : "暂无样本"}<br>
        恶魔判断准确率 ${rate(s.hits,s.guesses)}</p>
        <details><summary>统计口径</summary>
          <p>个人胜负按结算最终阵营，角色按初始身份。未知阵营不计入胜率分母。存活轮次按活到的白天数，排除旅行者、晚加入和时间不明者。</p>
          <p>取结束阶段保存的「我的推测」（含历史修正），与结算最终身份按玩家 ID 比对。只计身份完整且实际和推测各有一名恶魔的局。</p>
        </details>${group("最终阵营与胜率",teams)}${group("初始角色与胜率",s.characters)}`}
      ${group(host ? "剧本与善良胜率" : "剧本与个人胜率",s.scripts)}
      ${group(host ? "常见玩家" : "常用搭档与同桌胜率",s.partners,!host)}
      ${group("常见同桌组合（前十）",new Map([...s.pairs].sort((a,b) => b[1].count - a[1].count).slice(0,10)),!host)}
      <p>同一昵称每局只计一次，未命名玩家不计。</p>`;
  }
  select.onchange = render;
  const unsubscribe = onNotesSpaceChange(() => dialog.close());
  dialog.onclose = () => { unsubscribe(); dialog.remove(); };
  dialog.querySelector("button").onclick = () => dialog.close();
  render();
  document.body.append(dialog);
  dialog.showModal();
}
