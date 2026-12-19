import { escapeHtml as html } from "../utils.js";

export function relations(players, observations) {
  const links = [], claims = new Map();
  for (const {seat,claim} of players) {
    if (!claim) continue;
    const others = claims.get(claim) || [];
    for (const from of others) links.push({ from, to:seat, warning:true, label:"重跳 " + claim });
    claims.set(claim, [...others,seat]);
  }
  for (const o of observations) {
    const targets = new Set([o.targetSeat, ...(o.targets || []), ...(o.guesses || []).map(g => g.seat)]);
    for (const to of targets) {
      if (players.some(p => p.seat === to) && to !== o.sourceSeat)
        links.push({from:o.sourceSeat,to,label:o.label});
    }
  }
  return links;
}

function draw(root, {players, links, results}) {
  const [seat,a,b] = [...root.querySelectorAll("select")].map(el => Number(el.value));
  const points = new Map(players.map(({seat},i) => {
    const angle = i*2*Math.PI/players.length;
    return [seat,[160+132*Math.sin(angle),160-132*Math.cos(angle)]];
  }));
  const active = links.filter(l => !seat || l.from === seat || l.to === seat);
  const lines = active.map(({from,to,warning}) => {
    if (!points.has(from)) return "";
    const [x,y] = points.get(from), [u,v] = points.get(to);
    return `<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="${warning?"#dc6252":"#499fc8"}" stroke-width="2" ${warning?'stroke-dasharray="5 3"':""}/>`;
  });
  const nodes = [...points].map(([n,[x,y]]) => `<g transform="translate(${x} ${y})">
    <circle r="13" fill="${n===seat?"#a64430":"#254960"}"/>
    <text y="5" text-anchor="middle" fill="white" font-size="14">${html(n)}</text></g>`);
  root.querySelector("figure").innerHTML = `<svg style="max-width:380px;display:block;margin:auto" viewBox="0 0 320 320" width="100%" aria-hidden="true">${lines.join("")}${nodes.join("")}</svg>
    <figcaption>蓝线为信息关联，红虚线为重跳，需结合醉毒和特殊规则判断。</figcaption>
    ${active.map(l=>`<p>${html(l.from)} → ${html(l.to)} · ${html(l.label)}</p>`).join("") || "暂无关联"}`;
  if (results.length < 2) return;
  root.querySelector("[data-diff]").innerHTML = [a,b].map((index,i)=>{
    const r = results[index], other = results[i?a:b];
    const changed = r.falseObservations.filter(f=>other.trueObservations.some(t=>t.id === f.observation.id));
    return `<article><strong>局势 ${index+1} · 恶魔 ${html(r.world.demonSeat)}号</strong>
      <p>邪恶座位 ${html(r.evilText)} · 成本 ${html(r.cost)} · ${html(r.classificationLabel)}</p>
      <p>仅此侧判错的信息</p>${changed.map(f=>`<p>${html(f.observation.label)} · ${html(f.explanation.text)}</p>`).join("") || "无"}</article>`;
  }).join("");
}

export function evidenceMap(game, analysis) {
  const links = relations(game.players,analysis.observations);
  const count = links.filter(l=>l.warning).length;
  const options = analysis.results.map((r,i)=>`<option value="${i}">局势 ${i+1} · ${html(r.world.demonSeat)}号恶魔</option>`);
  const id = "evidence-" + ++sequence;
  queueMicrotask(()=>{
    const root = globalThis.document?.getElementById(id);
    if (!root?.querySelectorAll || !root.querySelector("figure")) return;
    root.onchange = ()=>draw(root,{players:game.players,links,results:analysis.results});
    root.onchange();
  });
  return `<details id="${id}"><summary>关系图与世界线对照 · ${count} 对重跳待核实</summary>
    <label>关联座位 <select><option value="0">全部</option>${game.players.map(p=>`<option value="${html(p.seat)}">${html(p.seat)}号</option>`).join("")}</select></label>
    <figure style="margin:0"></figure>
    ${options.length>1?`<h4>对照候选局势</h4><select aria-label="左侧局势">${options.join("")}</select>
    <select aria-label="右侧局势">${options.join("").replace('value="1"','value="1" selected')}</select>
    <div data-diff style="display:grid;grid-template-columns:1fr 1fr;gap:1em"></div>`:""}</details>`;
}
let sequence = 0;
