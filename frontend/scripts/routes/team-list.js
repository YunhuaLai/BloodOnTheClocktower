// 全部小队和我的小队：上面一排筛选，下面一行一个小队，左边是日期。
import { teamLeaving } from "../account-leaving.js";
import { getNotesSpaceId } from "../notes-state.js";
import { escapeHtml as h } from "../utils.js";
import { ROLES, clockText, dayText, dayValue, scriptName, teamPath, teamStatus, weekdayText } from "./team-format.js";

const DATES = [["", "不限日期"], ["week", "本周"], ["day", "选某一天"]];

const isHistory = (team) => team.cancelled || Date.parse(team.ends) <= Date.now();

// 最后一个下拉框：[写的字, 哪些小队符合]。
const NEEDS = {
  all: [["全部需求", () => true], ["有玩家空位", (team) => team.players < team.capacity], ["缺说书人", (team) => !team.host]],
  mine: [
    ["全部身份", () => true],
    ["我创建的", (team) => team.owner],
    ["我加入的", (team) => !team.owner && team.mine !== "wait"],
    ["候补中", (team) => team.mine === "wait"],
    ["历史活动", isHistory],
  ],
};

// 从小队详情回来时，搜索词和筛选还在。只留在内存里：不写进网址，也不存到本机。换了账号就清掉。
const NOTHING_CHOSEN = { query: "", mode: "", date: "", day: "", need: "0", isSearching: false };
let chosen = {}, chosenBy; // chosenBy：是哪个账号选的
function choicesOf(kind) {
  const space = getNotesSpaceId();
  if (chosenBy !== space) {
    chosen = {};
    chosenBy = space;
  }
  return chosen[kind] ||= { ...NOTHING_CHOSEN };
}

/** 名单还没画出来（没读到，或者正开着消息、车队）就点了搜索：画出这一份名单时搜索框已经展开，光标也在里面。 */
let searchNext = "";
export function openSearchLater(kind) {
  choicesOf(kind).isSearching = true;
  searchNext = kind;
}

/** 从这一周的星期一到星期日。 */
export function isThisWeek(value, now = new Date()) {
  const day = now.getDate() - ((now.getDay() + 6) % 7);
  const time = new Date(value);
  return time >= new Date(now.getFullYear(), now.getMonth(), day) && time < new Date(now.getFullYear(), now.getMonth(), day + 7);
}

const isOnDate = (team, { date, day }) => (date === "week" ? isThisWeek(team.starts) : date !== "day" || !day || dayValue(team.starts) === day);

// 月份只在不是这个月时写，几个月以外的连年份一起写。
function renderMonth(start) {
  const now = new Date();
  const away = (start.getFullYear() - now.getFullYear()) * 12 + start.getMonth() - now.getMonth();
  if (!away) return "";
  return `<small>${Math.abs(away) < 6 ? `${start.getMonth() + 1} 月` : `${start.getFullYear()}.${start.getMonth() + 1}`}</small>`;
}

function renderItem(team, leaving) {
  const start = new Date(team.starts);
  const { text, tone } = teamStatus(team);
  const role = [team.owner ? "房主" : "", ROLES[team.mine]].filter(Boolean).join("，");
  return `<li><a class="team-item" data-link href="${teamPath(team.id)}">
    <span class="team-item-date"><span class="visually-hidden">${dayText(start)}</span>
      <span aria-hidden="true">${renderMonth(start)}<b>${start.getDate()}</b></span>
      <span>${weekdayText(start)}</span> <span>${clockText(start)}</span></span>
    <span class="team-item-body"><strong>${h(team.title)}</strong>
      <span>${h(scriptName(team))}，${h(team.mode)}</span>
      <span class="team-item-count">玩家 ${team.players} / ${team.capacity}${team.waiting ? `，候补 ${team.waiting}` : ""}</span>
      ${teamLeaving(team, leaving).map((line) => `<span class="account-leaving">${h(line)}</span>`).join("")}</span>
    <span class="team-item-state"><strong data-tone="${tone}">${text}</strong>${role ? `<span>${role}</span>` : ""}</span>
  </a></li>`;
}

/**
 * 画出筛选和名单。kind 是 all 或 mine，leaving 是谁的账号在冷静期里，toggle 是手机上展开搜索框的那个按钮。
 * 名单变了就叫回来的 update(teams, leaving)：搜索框、筛选和焦点不动。
 */
export function renderTeamList(root, { kind, teams, leaving, toggle }) {
  const choice = choicesOf(kind);
  const options = (list, current) => list.map(([value, label]) => `<option value="${value}" ${current === value ? "selected" : ""}>${label}</option>`).join("");
  root.innerHTML = `
    <div class="team-filters">
      <input type="search" aria-label="搜索小队" placeholder="小队、剧本、房主或地点" value="${h(choice.query)}">
      <select data-filter="mode" aria-label="形式">${options([["", "全部形式"], ["线上", "线上"], ["线下", "线下"]], choice.mode)}</select>
      <select data-filter="date" aria-label="活动日期">${options(DATES, choice.date)}</select>
      <select data-filter="need" aria-label="${kind === "mine" ? "我的身份" : "报名情况"}">${options(NEEDS[kind].map(([label], index) => [String(index), label]), choice.need)}</select>
      <label class="team-day">选某一天<input type="date" data-filter="day" value="${h(choice.day)}"></label>
    </div>
    <ul class="team-grid"></ul>`;
  const filters = root.querySelector(".team-filters");
  const search = filters.querySelector("[type=search]");
  const list = root.querySelector(".team-grid");
  let drawn = "";

  function draw() {
    const isSearching = choice.isSearching || Boolean(choice.query); // 写着字时不收起，不然看不出名单为什么少了
    filters.classList.toggle("is-searching", isSearching);
    toggle.setAttribute("aria-expanded", String(isSearching));
    filters.classList.toggle("is-picking-day", choice.date === "day");
    const words = choice.query.trim().toLowerCase();
    const matches = NEEDS[kind][choice.need][1];
    const html = teams.filter((team) => (!choice.mode || choice.mode === team.mode) && isOnDate(team, choice) && matches(team)
      && [team.title, team.area, team.leader, scriptName(team)].join(" ").toLowerCase().includes(words))
      .map((team) => renderItem(team, leaving)).join("") || '<li class="team-empty">暂无符合条件的小队</li>';
    if (html !== drawn) list.innerHTML = drawn = html;
  }

  filters.oninput = () => {
    choice.query = search.value;
    filters.querySelectorAll("[data-filter]").forEach((field) => { choice[field.dataset.filter] = field.value; });
    draw();
  };
  draw();
  if (searchNext === kind) search.focus();
  searchNext = "";
  return {
    update(nextTeams, nextLeaving) {
      teams = nextTeams;
      leaving = nextLeaving;
      draw();
    },
    toggleSearch() {
      choice.isSearching = !choice.isSearching || Boolean(choice.query);
      draw();
      if (choice.isSearching) search.focus();
    },
  };
}
