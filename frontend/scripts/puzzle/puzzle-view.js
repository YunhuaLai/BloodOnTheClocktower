// 每日推理页面的 HTML，全是纯函数；点按和存进度在 routes/puzzle.js。
import { icon } from "../icons.js";
import { escapeHtml as h } from "../utils.js";
import { dayOfPuzzle, describeDay, puzzleIndex, starName, starsOf } from "./puzzle-days.js";
import { ROLES, SETUP, roleName } from "./puzzle-roles.js";
import { readTimeline } from "./puzzle-solver.js";
import { tellBriefly, tellInfo, tellTimeline } from "./puzzle-text.js";

// 列表里的按钮窄，只写一个字；另一个字留着，圆桌和宽屏上写全。
export const MARKS = [
  { code: "g", label: "善良", short: "善<i>良</i>" },
  { code: "m", label: "爪牙", short: "爪<i>牙</i>" },
  { code: "d", label: "恶魔", short: "<i>恶</i>魔" },
];
export const NO_MARK = ".";
export const UNSAVED = "这台设备没能存下进度：离开这一页就没了，也算不进连续天数。";

// 今天的也写明日期：页面开着过了零点，日历上点那一天，还是那一天的题。
const puzzleHref = (day) => `/puzzle?day=${day}`;
const roleLink = (key) => `<a data-link href="/roles/${ROLES[key].id}">${roleName(key)}</a>`;
const either = (names) => (names.length > 1 ? `${names.slice(0, -1).join("、")}或${names[names.length - 1]}` : names[0]);

// 换一天的题用 data-replace：换掉现在这一条历史记录。看过几道往日题以后，返回也是一次就离开。
const BACK = `<a class="puzzle-back" href="/" data-link data-back aria-label="返回">${icon("back")}</a>`;

export function renderHead(day, today) {
  const { date, weekday } = describeDay(day);
  return `<header class="puzzle-head">
    ${BACK}
    <div>
      <h1><span class="visually-hidden">每日推理，</span>第 ${puzzleIndex(day) + 1} 题</h1> <span class="puzzle-level"><span class="visually-hidden">难度</span>${starName(day)}</span>
      <p><span aria-hidden="true">每日推理 · </span>${date} ${weekday}${day === today ? "，今天" : ""}</p>
    </div>
    <button type="button" class="puzzle-to-archive" data-action="archive" aria-label="往日题">${icon("calendar")}<span>往日题</span></button>
  </header>`;
}

/** 没有题的日子。hasToday：今天有没有。 */
export function renderMissing(hasToday) {
  return `<div class="puzzle">
    <header class="puzzle-head is-bare">${BACK}</header>
    <section class="puzzle-missing">
      <p>每日推理</p>
      <h1>这一天没有题</h1>
      <p>一天一道，到了那天才打开。</p>
      ${hasToday ? `<a class="puzzle-button is-main" data-link data-replace href="/puzzle">做今天的题</a>` : `<a class="puzzle-button is-main" data-link href="/">回首页</a>`}
    </section>
  </div>`;
}

/** 有什么人要找，和圆桌、列表两种看法。别的规则在 renderBrief。 */
export function renderGoal({ minions }) {
  return `<div class="puzzle-goal">
    <p>1 名小恶魔，1 名爪牙<br>爪牙是${either(minions.map(roleName))}<br><span>善良玩家说真话</span><button type="button" data-action="rules">怎么玩</button></p>
    <div class="puzzle-views" role="group" aria-label="显示方式">
      <button type="button" data-view-choice="round">圆桌</button>
      <button type="button" data-view-choice="list">列表</button>
    </div>
  </div>`;
}

/** 「怎么玩」：只写这道题用得上的规则。 */
export function renderBrief(puzzle) {
  const { size, day, minions, claims } = puzzle;
  const { townsfolk, outsider } = SETUP[size];
  const baron = minions.includes("baron");
  const poisoner = minions.includes("poisoner");
  const mayHaveOutsiders = baron || outsider > 0;
  const claimed = (role) => claims.some((claim) => claim.role === role);
  const lateRoles = ["empath", "fortune-teller", "undertaker"].filter(claimed).map(roleName);
  const { everyone, killed, aliveBefore } = readTimeline(puzzle);
  // 已经有死人的夜里没有人死。
  const quiet = Object.keys(aliveBefore).some((night) => !killed[night] && aliveBefore[night].length < everyone.length);
  const rules = [
    `善良玩家说真话：自己是什么角色、得知了什么，都照实说。邪恶玩家可以随便编。`,
    `这一局有 ${townsfolk} 名镇民、${outsider ? `${outsider} 名外来者、` : ""}1 名爪牙和 1 名小恶魔${outsider ? "" : "，没有外来者"}。${baron ? `爪牙是男爵的话，就是 ${townsfolk - 2} 名镇民、${outsider + 2} 名外来者。` : ""}`,
    (mayHaveOutsiders || claims.some(({ role }) => ROLES[role].type === "outsider"))
      && `外来者是管家、酒鬼、陌客和圣徒，大家自称的其他角色都是镇民。`,
    `同一个角色不会发给两个人${mayHaveOutsiders ? "，酒鬼以为的那个角色也不会在场" : ""}。`,
    `开局的小恶魔还活着：死了的人不是恶魔，但可能是爪牙。${day > 1 ? "恶魔夜里也可能杀自己的爪牙。" : ""}`,
    quiet && `夜里没有人死，也可能是恶魔选了已经死了的人。`,
    `座位围成一圈，${size} 号和 1 号相邻。${claimed("empath") && day > 1 ? "共情者看的是两边最近的活人，不算死人。" : ""}`,
    day > 1 && lateRoles.length && `每一夜，恶魔杀人以后，${lateRoles.join("、")}才得知信息。`,
    poisoner && `投毒者每晚让一个人中毒，到接下来的那个白天结束为止。中毒的人自己不知道，那时得到的信息可能是错的，能力也可能不起作用。投毒者一死，毒马上解除。`,
    mayHaveOutsiders && `酒鬼以为自己是某个镇民，其实没有能力，得到的信息可能是错的。别人得知他的角色时，得知的是「酒鬼」。`,
    minions.includes("spy") && `间谍可能被当作善良玩家，被看成某个镇民或外来者。`,
    mayHaveOutsiders && `陌客可能被当作邪恶玩家，被看成某个爪牙或恶魔。`,
    minions.includes("scarlet-woman") && `红唇女郎在这里没有特别的作用。`,
    claimed("fortune-teller") && `占卜师有一个「红鲱鱼」：有一名善良玩家每次都会被当作恶魔${day > 1 ? "，整局都是同一个人" : ""}。`,
    puzzle.events.some(({ type }) => type === "virgin")
      && `贞洁者第一次被提名时，提名的人是镇民就立刻被处决${poisoner ? "，中了毒的镇民也一样" : ""}。${mayHaveOutsiders ? "酒鬼不是镇民，提名了也没事。" : ""}`,
  ].filter(Boolean);
  return `<p>${size} 个人里有 1 名小恶魔和 1 名爪牙，爪牙是${either(minions.map(roleName))}。善良玩家说真话，邪恶玩家随便编。${day > 1 ? `现在是第 ${day} 天。` : ""}<strong>谁是恶魔，谁是爪牙？</strong></p>
    <ul>${rules.map((rule) => `<li>${rule}</li>`).join("")}</ul>`;
}

// 钟面上的刻度：60 格，每 5 格一条长的。
const ticks = (each, inner) => Array.from({ length: 60 / each }, (_, at) => {
  const angle = (2 * Math.PI * at * each) / 60;
  const [x, y] = [Math.sin(angle), -Math.cos(angle)];
  return `M${(174 * x).toFixed(1)} ${(174 * y).toFixed(1)}L${(inner * x).toFixed(1)} ${(inner * y).toFixed(1)}`;
}).join("");
const DIAL = `<path class="puzzle-ring-minutes" d="${ticks(1, 170)}"/><path class="puzzle-ring-hours" d="${ticks(5, 166)}"/>`;

/** 座位上的名字。五个字的（图书管理员）写小一点，不然出圈。 */
export function renderSeatName(role) {
  const name = roleName(role);
  return `<span data-name${name.length > 4 ? ' class="is-long"' : ""}>${name}</span>`;
}

/** 圆桌：谁挨着谁、谁死了、标成了什么。座位的位置由 routes/puzzle.js 算；按哪个座位，指针就指着它。 */
export function renderRing(puzzle, dead) {
  const { size, claims, day } = puzzle;
  const seats = claims.map(({ role }, index) => {
    const seat = index + 1;
    return `<button type="button" class="puzzle-ring-seat${dead[seat] ? " is-dead" : ""}" data-ring="${seat}" data-type="${ROLES[role].type}"><b>${seat}</b>${renderSeatName(role)}</button>`;
  }).join("");
  return `<div class="puzzle-ring" role="group" aria-label="圆桌">
    <svg viewBox="-175 -175 350 350" aria-hidden="true">${DIAL}<path class="puzzle-ring-hand" data-hand d="M0 0V-99"/></svg>
    <div class="puzzle-ring-center" data-center><strong>第 ${day} 天</strong><span>存活 ${size - Object.keys(dead).length} 人</span></div>
    ${seats}
  </div>`;
}

/** 揭晓以后圆桌中间写的字。 */
export function renderCenter(progress) {
  const solved = Boolean(progress.solved);
  return `<h2 id="puzzle-result" tabindex="-1">${solved ? "解开了！" : "答案"}</h2><span>${solved ? describeTries(progress) : "看过答案"}</span>`;
}

/** 发生过的事，一天一格。格子多的时候每格很窄，事情写短一点，读屏软件念的还是整句。 */
export function renderTimeline(puzzle) {
  const parts = tellTimeline(puzzle);
  if (!parts.length) return "";
  const brief = parts.length > 2 ? tellTimeline(puzzle, tellBriefly) : null;
  const tell = (text, short) => (brief
    ? `<p><span class="visually-hidden">${text}</span><span aria-hidden="true">${short.split("，").map((piece) => `<span>${piece}</span>`).join(" ")}</span></p>`
    : `<p>${text}</p>`);
  return `<section class="puzzle-timeline" aria-labelledby="puzzle-timeline"><h2 class="visually-hidden" id="puzzle-timeline">发生过的事</h2>
    <ol${brief ? ' class="is-brief"' : ""}>${parts.map(({ when, events }, at) => `<li><strong>${when}</strong>${events.map((event, index) => tell(event, brief?.[at].events[index])).join("")}</li>`).join("")}</ol>
  </section>`;
}

/** 死了的人和怎么死的：{ 座位: "第 2 夜死亡" }。 */
export function listDead(puzzle) {
  const dead = {};
  puzzle.events.forEach((event) => {
    if (event.type === "death") dead[event.seat] = `第 ${event.night} 夜死亡`;
    if (event.type === "execution") dead[event.seat] = `第 ${event.day} 天被处决`;
    if (event.type === "virgin" && event.hit) dead[event.by] = `第 ${event.day} 天被处决`;
  });
  return dead;
}

/** 每个人说的话和标记。列表里一人一行；圆桌下面只露出选中的那个人，是同一行，所以两种看法标的是同一份答案。 */
export function renderSeats(puzzle, dead) {
  return puzzle.claims.map(({ role, info }, index) => {
    const seat = index + 1;
    const { type } = ROLES[role];
    const told = info.map((each) => `<li>${puzzle.day > 1 ? `<span>第 ${each.night} 夜</span>` : ""}${tellInfo(each, role)}</li>`).join("");
    return `<li class="puzzle-seat${dead[seat] ? " is-dead" : ""}" data-seat="${seat}">
      <h3><span class="puzzle-seat-number">${seat}</span><i> 号，</i><span class="puzzle-seat-claims">自称</span><b data-type="${type}">${roleName(role)}</b>${type === "outsider" ? " <small>外来者</small>" : ""}${dead[seat] ? ` <small class="puzzle-fate">${dead[seat]}</small>` : ""}</h3>
      ${told ? `<ul class="puzzle-told">${told}</ul>` : `<p class="puzzle-silent">没有得知信息</p>`}
      <div class="puzzle-marks" role="group" aria-label="标记 ${seat} 号">${MARKS.map(({ code, label, short }) =>
        `<button type="button" data-mark="${code}" aria-label="${seat} 号标成${label}" aria-pressed="false"${code === "d" && dead[seat] ? ` disabled title="恶魔还活着"` : ""}>${short}</button>`).join("")}</div>
      <p class="puzzle-verdict" data-verdict hidden></p>
    </li>`;
  }).join("");
}

/** 存档里的标记（一个座位一个字）→ 数组；没存过、写坏了的都当没标。 */
export function readMarks(text, size) {
  return Array.from({ length: size }, (_, index) => (MARKS.some(({ code }) => code === text?.[index]) ? text[index] : NO_MARK));
}

/** 答错了：这个答案哪里说不通。 */
export function renderRebuttal({ demon, minion, setting, problems }, { lead = "" } = {}) {
  const shown = problems.slice(0, 3);
  const more = problems.length - shown.length;
  return `<p>${lead}恶魔是 ${demon} 号、爪牙是 ${minion} 号的话，${setting ? `最说得通的情况是：${setting}。可还是` : ""}有 ${problems.length} 处对不上：</p>
    <ul>${shown.map((problem) => `<li>${problem}。</li>`).join("")}</ul>${more ? `<p>还有 ${more} 处没有列出来。</p>` : ""}`;
}

/** 提示面板：看过的提示，和下一步。 */
export function renderHints(hints, used) {
  return `${used ? `<ol>${hints.slice(0, used).map((hint) => `<li>${hint}</li>`).join("")}</ol>`
    : `<p>有 ${hints.length} 条提示，一条比一条直接。看了提示再答对，照样算解开。</p>`}
    <div class="puzzle-panel-actions">
      ${used < hints.length ? `<button type="button" class="puzzle-button" data-action="more-hint">看第 ${used + 1} 条提示</button>` : ""}
      <button type="button" class="puzzle-button" data-action="reveal">看答案</button>
    </div>`;
}

const describeTries = ({ tries }) => (tries > 1 ? `第 ${tries} 次答对` : "一次答对");
export function describeRun(progress) {
  return `${describeTries(progress)}，${progress.hints ? `看了 ${progress.hints} 条提示` : "没看提示"}`;
}

/** 圆桌下面的结果。saved：有没有存下。没存下的话，连续天数和累计里都没有这一题，就不列了。 */
export function renderResult({ world, progress, total, streak, onTime, saved }) {
  const solved = Boolean(progress.solved);
  const note = !saved ? UNSAVED : solved && !onTime ? "补做的往日题算进累计，不算连续天数。" : "";
  return `<p>恶魔是 ${world.demon} 号，爪牙是 ${world.minion} 号${roleName(world.minionRole)}。${solved ? `${describeRun(progress)}。` : "看过答案的题不算解开，明天还有新的。"}</p>
    ${solved && saved ? `<p class="puzzle-score"><span><b>${streak}</b>连续天数</span><span><b>${total}</b>累计解开</span></p>` : ""}
    ${note && `<p class="puzzle-note">${note}</p>`}`;
}

/** 揭晓以后底部的按钮。 */
export function renderEndBar(progress) {
  return `<p class="puzzle-note" data-share-status role="status"></p>
    <div class="puzzle-bar-row">
      <button type="button" class="puzzle-button" data-action="archive">往日题</button>
      ${progress.solved ? `<button type="button" class="puzzle-button is-main" data-action="share">分享结果</button>` : ""}
    </div>`;
}

export function renderExplanation(puzzle, world, others) {
  const options = (selected) => puzzle.claims.map((_, index) =>
    `<option value="${index + 1}"${index + 1 === selected ? " selected" : ""}>${index + 1} 号</option>`).join("");
  return `<div class="puzzle-explain">
    <p>下面假设是别人，挑最说得通的情况，看看哪里对不上。</p>
    <ul class="puzzle-others">${others.map(({ demon, minion, setting, problems }) => `<li>
      <strong>恶魔是 ${demon} 号，爪牙${demon === world.demon ? "换成" : "是"} ${minion} 号</strong>
      ${setting ? `<span>${setting}</span>` : ""}
      <p>${problems.join("；")}。</p></li>`).join("")}</ul>
    <form class="puzzle-try" data-try>
      <h3>换个假设试试</h3>
      <label>恶魔<select name="demon">${options(others[0].demon)}</select></label>
      <label>爪牙<select name="minion">${options(others[0].minion)}</select></label>
      <div data-try-result role="status"></div>
    </form>
  </div>`;
}

/** 这道题里会出现的角色和能力；abilities 是 id → 能力原文，还没加载时是空的。 */
export function renderRoles(puzzle, abilities = new Map()) {
  const hasOutsiders = puzzle.minions.includes("baron") || SETUP[puzzle.size].outsider > 0;
  const keys = new Set([...puzzle.claims.map(({ role }) => role), ...(hasOutsiders ? ["drunk", "recluse"] : []), ...puzzle.minions, "imp"]);
  return Object.keys(ROLES).filter((key) => keys.has(key)).map((key) =>
    `<li data-type="${ROLES[key].type}"><strong>${roleLink(key)}</strong><p>${h(abilities.get(ROLES[key].id) || "")}</p></li>`).join("");
}

const CELL_STATUS = {
  solved: "当天解开", late: "补做解开", revealed: "看过答案", started: "做了一半", open: "没做过",
};

function statusOf(day, { days, puzzles }) {
  const progress = puzzles[day] || {};
  if (progress.solved) return days.includes(day) ? "solved" : "late";
  if (progress.revealed) return "revealed";
  return progress.tries || progress.hints || progress.marks ? "started" : "open";
}

/** 前一天的题和今天的题。 */
export function renderNeighbours(day, today) {
  const index = puzzleIndex(day);
  return `<nav class="puzzle-nav" aria-label="换一道题">
    ${index > 0 ? `<a data-link data-replace href="${puzzleHref(dayOfPuzzle(index - 1))}">前一天</a>` : ""}
    ${day === today ? "" : `<a data-link data-replace href="/puzzle">今天的题</a>`}
  </nav>`;
}

/** 往日题：一个月一页。month 写成 "2026-12"。 */
export function renderArchive(month, { today, day, overview }) {
  const [year, number] = month.split("-").map(Number);
  const length = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const first = `${month}-01`;
  const blanks = ((puzzleIndex(first) % 7) + 7) % 7;
  const cells = Array.from({ length }, (_, index) => {
    const date = `${month}-${String(index + 1).padStart(2, "0")}`;
    const ordinal = puzzleIndex(date);
    if (ordinal < 0 || date > today) return `<span class="puzzle-day is-closed">${index + 1}</span>`;
    const status = statusOf(date, overview);
    return `<a class="puzzle-day is-${status}" data-link data-replace href="${puzzleHref(date)}"${date === day ? ` aria-current="page"` : ""}
      aria-label="${number} 月 ${index + 1} 日，第 ${ordinal + 1} 题，${CELL_STATUS[status]}">${index + 1}</a>`;
  });
  const firstMonth = dayOfPuzzle(0).slice(0, 7);
  const heads = Array.from({ length: 7 }, (_, index) => {
    const { weekday } = describeDay(dayOfPuzzle(index));
    return `<span>${weekday.slice(1)}<i>${"★".repeat(starsOf(dayOfPuzzle(index)))}</i></span>`;
  });
  return `<div class="puzzle-month">
      <button type="button" data-month="-1" aria-label="上个月"${month <= firstMonth ? " disabled" : ""}>${icon("back")}</button>
      <h3 data-month-name>${year} 年 ${number} 月</h3>
      <button type="button" data-month="1" aria-label="下个月"${month >= today.slice(0, 7) ? " disabled" : ""}>${icon("back")}</button>
    </div>
    <div class="puzzle-weekdays" aria-hidden="true">${heads.join("")}</div>
    <div class="puzzle-calendar">${`<span></span>`.repeat(blanks)}${cells.join("")}</div>
    <p class="puzzle-legend">${["solved", "late", "revealed", "started"].map((status) => `<span><i class="puzzle-day is-${status}"></i>${CELL_STATUS[status]}</span>`).join("")}</p>`;
}

export function shiftMonth(month, step) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7);
}

/** 分享的文字，不透露答案。 */
export function shareText({ day, progress, streak, onTime, url }) {
  const { date } = describeDay(day);
  return [
    `血染钟楼每日推理 · 第 ${puzzleIndex(day) + 1} 题（${date}，${"★".repeat(starsOf(day))}）`,
    `${describeRun(progress)}${onTime && streak > 1 ? `，连续 ${streak} 天` : ""}`,
    url,
  ].join("\n");
}
