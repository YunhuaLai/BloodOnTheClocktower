import { compare, impact, renderPartitions } from "./compare.js";
import { escapeHtml as esc } from "../utils.js";
import { state } from "../state.js";
import { getClaimRoleOptions } from "../deduction/claims.js";
import { getNotesSpaceId, getNotesSpaceToken } from "../notes-state.js";
import { loadWorldlineAnalysis, isStaleAnalysisError } from "../notes/notes-analysis-client.js";
import { renderSeatSummary, renderConflictNotice } from "../notes/notes-worldline-summary-render.js";

const kinds = {evil:"邪恶",demon:"当前恶魔",minion:"当前爪牙",same:"同阵营",count:"组内邪恶人数",
  drunk:"酒鬼",poison:"中毒",role:"初始爪牙身份",ignore:"忽略信息"};
const options = map => Object.entries(map).map(([key,name]) =>
  `<option value="${esc(key)}">${esc(name)}</option>`).join("");

export function mount(root, game, id, base) {
  const token = getNotesSpaceToken();
  const minions = Object.fromEntries(getClaimRoleOptions(game, {roles:state.roles,scripts:state.scripts})
    .filter(role => role.type === "minion").map(role => [role.id,role.name]));
  const key = JSON.stringify(["notes-scenarios-v1",getNotesSpaceId(),id]);
  let plans = [], rules = [], revision = 0;
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(stored)) plans = stored.filter(p => typeof p?.name === "string" && Array.isArray(p.rules));
  } catch { root.textContent = "无法读取本机方案，请检查浏览器存储。"; return; }
  root.innerHTML = `<p>仅影响下方方案。软约束每次不符增加 6 点成本。暂不支持指定好人具体身份和死亡原因。</p>
    <label>本机方案 <select data-plans></select></label>
    <button type="button" data-save>另存方案</button>
    <button type="button" data-reset>恢复原始分析</button>
    <form>
      <label>假设 <select name="kind">${options(kinds)}</select></label>
      <label data-seats>座位 <input name="seats" size="10" placeholder="如 3 或 3,5"></label>
      <label data-value></label>
      <label><input type="checkbox" name="forbid">排除</label>
      <label><input type="checkbox" name="soft">软约束</label>
      <button type="submit">添加假设</button>
    </form>
    <p role="alert"></p><div data-rules></div><div data-result aria-live="polite"></div>
    <button type="button" data-compare>对比原始与已存方案</button>
    <button type="button" data-impact>分析当前方案的关键证据</button>
    <button type="button" data-partitions>候选目标与剩余局势</button>
    <div data-report aria-live="polite"></div>`;
  const find = s => root.querySelector(s);
  const form = find("form"), fields = form.elements, select = find("[data-plans]");
  const notice = find("p[role]"), output = find("[data-result]");
  function list() {
    select.innerHTML = '<option value="">原始分析</option>' + options(plans.map(p => p.name));
  }
  function inputs() {
    const kind = fields.kind.value;
    find("[data-seats]").hidden = kind === "ignore";
    fields.forbid.disabled = kind === "ignore";
    fields.soft.disabled = ["ignore","role","poison","drunk"].includes(kind);
    find("[data-value]").innerHTML = kind === "role" ? '身份 <select name="value">' + options(minions) + '</select>' :
      kind === "ignore" ? '信息 <select name="value">' + options(base.observations.map(o => o.label)) + '</select>' :
      kind === "poison" || kind === "count" ? (kind === "poison" ? "第几夜" : "人数") +
      ' <input name="value" type="number" min="0" max="99" required>' : "";
  }
  async function update() {
    const current = ++revision;
    find("[data-report]").textContent = "";
    notice.textContent = "";
    find("[data-rules]").innerHTML = rules.map((rule,i) =>
      `<div><label><input type="checkbox" data-index="${i}" ${rule.enabled ? "checked" : ""}>${esc(rule.label)}</label></div>`).join("");
    const active = rules.filter(r => r.enabled);
    if (!active.length) { output.textContent = "当前使用原始分析"; return; }
    if (active.some(r => r.kind === "ignore" && !base.observations.some(o => o.id === r.value))) {
      output.textContent = "被屏蔽的记录已变化，请关闭该假设后重新选择。"; return;
    }
    output.textContent = "方案计算中…";
    try {
      const result = await loadWorldlineAnalysis(game, null, active);
      if (current !== revision || token !== getNotesSpaceToken()) return;
      output.innerHTML = result.feasibleCount ?
        `<p>方案可行局势 ${result.feasibleCount} · 最低成本 ${result.results[0].cost}${result.approximateCount ? " · 近似" : ""}</p>` + renderSeatSummary(result) :
        "<p>无可行局势，请检查冲突条件 · " + esc(active.map(r => r.label).join("、")) + "</p>" + renderConflictNotice(result);
    } catch (error) {
      if (current === revision) output.textContent = isStaleAnalysisError(error) ? "分析已取消" : error.message;
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    const kind = fields.kind.value;
    const seats = kind === "ignore" ? [] : [...new Set(fields.seats.value.trim().split(/[，,、\s]+/).map(Number))];
    let value = fields.value?.value;
    const forbid = !fields.forbid.disabled && fields.forbid.checked;
    const soft = !fields.soft.disabled && fields.soft.checked;
    if (kind === "count" || kind === "poison") value = Number(value);
    if (kind === "ignore") value = base.observations[value]?.id;
    if (seats.some(s => !base.players.some(p => Number(p.seat) === s)) ||
        (kind === "same" ? seats.length !== 2 : !["count","ignore"].includes(kind) && seats.length !== 1) ||
        (kind === "count" && value > seats.length) || (kind === "poison" && value < 1) ||
        (kind === "ignore" && !value)) {
      notice.textContent = "请检查座位及参数。同阵营需两个座位，组内人数可选多个，其他假设选一个。"; return;
    }
    const detail = kind === "ignore" ? fields.value.selectedOptions[0].textContent : minions[value] ?? value ?? "";
    const label = (soft ? "软约束 " : "") + (forbid ? "排除 " : "") +
      (seats.length ? seats.join("、") + "号 " : "") + kinds[kind] + " " + (kind === "poison" ? "第" + value + "夜" : detail);
    rules.push({kind,seats,value,forbid,soft,label,enabled:true});
    update();
  };
  fields.kind.onchange = inputs;
  find("[data-rules]").onchange = ({target}) => { rules[target.dataset.index].enabled = target.checked; update(); };
  select.onchange = () => { rules = structuredClone(plans[select.value]?.rules || []); update(); };
  find("[data-reset]").onclick = () => { select.value = ""; select.onchange(); };
  find("[data-save]").onclick = () => {
    const name = window.prompt("方案名称")?.trim();
    if (!name || token !== getNotesSpaceToken()) return;
    const next = [...plans,{name,rules:structuredClone(rules)}];
    try { localStorage.setItem(key,JSON.stringify(next)); }
    catch { notice.textContent = "无法保存方案，请检查本机存储空间。"; return; }
    plans = next;
    list();
    select.value = String(plans.length - 1);
  };
  let job = 0;
  async function report(mode) {
    const current = revision;
    const task = ++job;
    const valid = () => root.isConnected && revision === current && job === task && token === getNotesSpaceToken();
    const target = find("[data-report]");
    const progress = ({checked,total}) => {
      if (valid()) target.textContent = "分析中 " + checked + " / " + total;
    };
    const run = (items, analysisMode) => {
      const enabled = items.filter(r => r.enabled);
      if (enabled.some(r => r.kind === "ignore" && !base.observations.some(o => o.id === r.value))) {
        throw new Error("方案中的记录已变化，请重新选择信息。");
      }
      return loadWorldlineAnalysis(game,progress,enabled,analysisMode);
    };
    target.textContent = "分析中…";
    try {
      if (mode === "compare") {
        const columns = [{name:"原始",result:base}];
        for (const plan of plans) {
          if (!valid()) return;
          columns.push({name:plan.name,result:await run(plan.rules,false)});
        }
        if (valid()) target.innerHTML = compare(columns);
      } else {
        const result = await run(rules,mode);
        if (valid()) target.innerHTML = mode === "partitions" ? renderPartitions(result) : impact(result);
      }
    } catch (error) {
      if (valid()) target.textContent = error.message;
    }
  }
  find("[data-compare]").onclick = () => report("compare");
  find("[data-impact]").onclick = () => report("sensitivity");
  find("[data-partitions]").onclick = () => report("partitions");
  list();
  inputs();
}
