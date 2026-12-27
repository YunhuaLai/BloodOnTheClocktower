// 创建、编辑和原班再约用的同一张表单。页面上的日期和两个钟点、「剧本已定 / 让大家投票」只是填起来方便，
// 交出去的还是原来那几样（readEditor）。
import { icon } from "../icons.js";
import { state } from "../state.js";
import { escapeHtml as h } from "../utils.js";
import { clockText, dayText, dayValue, findScript } from "./team-format.js";

const HALF_HOUR = 1800000;
const HOUR = 2 * HALF_HOUR;
const MAX_CANDIDATES = 6;

const option = (value, label, isSelected) => `<option value="${h(value)}" ${isSelected ? "selected" : ""}>${h(label)}</option>`;

/** 几选一的一排按钮，是单选框。 */
const renderSegments = (name, label, choices, current) => `<div class="team-segments" role="radiogroup" aria-label="${label}">${choices
  .map(([value, text]) => `<label><input type="radio" name="${name}" value="${value}" ${value === current ? "checked" : ""}><span>${text}</span></label>`).join("")}</div>`;

/** 结束的钟点比开始早，就是第二天；写明了结束日期的按写明的。 */
export function composeTimes({ day, from, to, endDay }) {
  const starts = new Date(`${day}T${from}`);
  const ends = new Date(`${endDay || day}T${to}`);
  if (!endDay && to < from) ends.setDate(ends.getDate() + 1);
  return { starts, ends };
}

function splitTimes(starts, ends) {
  const times = { day: dayValue(starts), from: clockText(starts), to: clockText(ends) };
  return { ...times, endDay: dayValue(composeTimes(times).ends) === dayValue(ends) ? "" : dayValue(ends) };
}

function renderCandidates(ids) {
  const picked = ids.map((id) => `<button type="button" class="team-chip is-picked" data-drop="${h(id)}" aria-label="去掉「${h(findScript(id)?.name || id)}」">${h(findScript(id)?.name || id)}<span aria-hidden="true">×</span></button>
    <input type="hidden" name="candidate" value="${h(id)}">`).join("");
  const others = state.scripts.filter((script) => !ids.includes(script.id));
  return picked + (ids.length < MAX_CANDIDATES ? `<label class="team-chip-add">${icon("create")}<select data-add-candidate aria-label="加一个候选剧本">
    ${option("", "加一个候选剧本")}${others.map((script) => option(script.id, script.name)).join("")}</select></label>` : "");
}

/** 车队、期数和间隔，只在新建时有。 */
function renderSchedule(crews, selected, isRebooking) {
  return `<label>固定车队<select name="crew">${option("", "不关联车队")}
      ${crews.filter((crew) => crew.captain).map((crew) => option(crew.id, crew.title, crew.id === selected)).join("")}</select></label>
    <div class="team-pair"><label>举办期数<input name="count" type="number" inputmode="numeric" value="1" min="1" max="12" required></label>
      <label>重复间隔<select name="interval"><option value="7">每周</option><option value="14">每两周</option><option value="1">每天</option></select></label></div>
    <small>按本地时间排期，最多 12 期。每期独立报名和管理。车队成员会收到站内邀请。</small>
    ${isRebooking ? '<label class="team-check"><input type="checkbox" name="reinvite" checked>邀请原班正式成员</label>' : ""}`;
}

/**
 * team：要改的小队，或者再约时预填的内容，新建时是空的。crews 和 selected 是我的车队和从哪支车队点过来的，
 * nickname 是公开昵称那一格。
 */
export function editorView(team = {}, { crews = [], selected, isRebooking = false, nickname = "" } = {}) {
  const soon = Math.ceil((Date.now() + HOUR) / HALF_HOUR) * HALF_HOUR;
  const times = splitTimes(team.starts || soon, team.ends || soon + 4 * HOUR);
  const field = (name, label, max, attributes = "") => `<label>${label}<input name="${name}" maxlength="${max}" value="${h(team[name])}" ${attributes}></label>`;
  const candidates = team.candidates || [];
  const plan = candidates.length ? "vote" : "set";
  const mode = team.mode || "线下";
  const isMoreOpen = Boolean(team.fee || team.review || team.intro || times.endDay || selected || isRebooking);
  return `<form class="team-form" data-mode="${mode}" data-plan="${plan}" ${candidates.length && team.script ? "data-locked" : ""}>
    ${field("title", "小队名称", 60, "required")}
    ${renderSegments("mode", "游戏形式", [["线上", "线上"], ["线下", "线下"]], mode)}
    <div class="team-times">
      <label>日期<input type="date" name="day" required value="${times.day}"></label>
      <label>开始<input type="time" name="from" required value="${times.from}"></label>
      <label>结束<input type="time" name="to" required value="${times.to}"></label>
      <small data-ends></small>
    </div>
    <div class="team-pair">
      ${field("area", '<span class="is-online">线上平台</span><span class="is-offline">公开区域</span>', 80, "required")}
      ${field("details", '<span class="is-online">会议链接（选填）</span><span class="is-offline">详细地址（选填）</span>', 300, 'placeholder="仅正式成员可见"')}
    </div>
    <div class="team-script-plan">
      ${renderSegments("plan", "剧本", [["set", "剧本已定"], ["vote", "让大家投票"]], plan)}
      <div class="team-candidates"><div class="team-chips" data-candidates role="group" aria-label="候选剧本" tabindex="-1">${renderCandidates(candidates)}</div>
        <small>选择 2 至 6 个不同剧本。更改候选范围会清空票数。</small></div>
      <label class="team-script-choice"><span class="is-set">剧本</span><span class="is-vote">最终剧本，改回「暂未决定」就重新开放投票</span>
        <select name="script">${option("", "暂未决定")}${state.scripts.map((script) => option(script.id, script.name, team.script === script.id)).join("")}</select></label>
    </div>
    <div class="team-counts">${[["minimum", "最低人数", 7], ["goal", "目标人数", 10], ["capacity", "人数上限", 12]].map(([name, label, usual]) =>
      `<label>${label}<input type="number" inputmode="numeric" required min="1" max="50" name="${name}" value="${team[name] ?? usual}"></label>`).join("")}
      <small>人数仅统计玩家。满员后开放候补，空位按顺序递补。</small></div>
    ${team.id ? "" : renderSegments("kind", "我的身份", [["host", "我当说书人"], ["player", "我当玩家"], ["organizer", "只组织"]], team.mine || "host") + nickname}
    <details class="team-fold team-more" ${isMoreOpen ? "open" : ""}><summary>更多设置<span>${team.id ? "费用、介绍、审核" : "费用、介绍、审核、重复"}</span>${icon("next")}</summary>
      <div class="team-fields">
        ${field("fee", "费用（选填，如免费、AA）", 40)}
        <label>公开介绍（选填）<textarea name="intro" maxlength="500" rows="3">${h(team.intro)}</textarea></label>
        <label>加入方式<select name="review">${option("false", "直接加入")}${option("true", "房主审核", team.review)}</select></label>
        <label>结束日期（选填，不写就是当天，跨过零点算第二天）<input type="date" name="endDay" value="${times.endDay}"></label>
        ${team.id ? "" : renderSchedule(crews, selected, isRebooking)}
      </div></details>
    <div class="team-bar"><button class="primary-link">${team.id ? "保存修改" : "发布小队"}</button></div>
  </form>`;
}

/** 表单里的联动：形式和剧本怎么定换着显示，候选剧本加减，跨天时写明哪天结束，「更多设置」里有没填对的就展开。 */
export function wireEditor(form) {
  const holder = form.querySelector("[data-candidates]");
  const redrawCandidates = (change) => {
    const ids = new FormData(form).getAll("candidate");
    holder.innerHTML = renderCandidates(change(ids));
    (holder.querySelector("select") || holder).focus(); // 不能落在「去掉」上：接着按一下就误删了
  };
  const sayEnd = () => {
    const { starts, ends } = composeTimes(Object.fromEntries(new FormData(form)));
    const isOther = ends > starts && dayValue(starts) !== dayValue(ends);
    form.querySelector("[data-ends]").textContent = isOther ? `${dayText(ends)} ${clockText(ends)} 结束` : "";
  };
  form.oninput = () => {
    form.dataset.mode = form.elements.mode.value;
    form.dataset.plan = form.elements.plan.value;
    sayEnd();
  };
  form.onchange = ({ target }) => {
    if (target.matches("[data-add-candidate]") && target.value) redrawCandidates((ids) => [...ids, target.value]);
  };
  form.onclick = ({ target }) => {
    const drop = target.closest("[data-drop]");
    if (drop) redrawCandidates((ids) => ids.filter((id) => id !== drop.dataset.drop));
  };
  // 收起来的一格没填对时，浏览器没法把焦点放过去，提交就像没反应。
  form.addEventListener("invalid", ({ target }) => target.closest("details")?.setAttribute("open", ""), true);
  sayEnd();
}

/** 表单里填的，整理成要提交的样子：{ data }；有问题就是 { error }。 */
export function readEditor(form, now = Date.now()) {
  const fields = new FormData(form);
  const { day, from, to, endDay, plan, candidate, ...data } = Object.fromEntries(fields);
  data.candidates = plan === "vote" ? fields.getAll("candidate").filter(Boolean) : [];
  if (plan === "vote" && form.dataset.locked === undefined) data.script = "";
  if (plan === "vote" && !data.candidates.length) return { error: "请选 2 至 6 个不同剧本" };
  if (data.candidates.length === 1 || new Set(data.candidates).size !== data.candidates.length) {
    return { error: "请选 2 至 6 个不同剧本，或清空候选项" };
  }
  if (data.candidates.length && data.script && !data.candidates.includes(data.script)) {
    return { error: "发起投票请将剧本设为暂未决定，或指定候选范围内的最终剧本" };
  }
  const { starts, ends } = composeTimes({ day, from, to, endDay });
  if (!(starts > now && ends > starts)) return { error: "请选择未来的开始时间，结束时间须晚于开始时间" };
  if (+data.minimum > +data.goal || +data.goal > +data.capacity) return { error: "人数应满足最低 ≤ 目标 ≤ 上限" };
  data.starts = starts.toISOString();
  data.ends = ends.toISOString();
  return { data };
}
