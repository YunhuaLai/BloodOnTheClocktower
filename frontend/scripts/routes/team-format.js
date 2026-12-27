// 组队各页共用的写法：小队的状态、各人的身份、剧本名、日期和时间。日期都按这台设备的时区写。
import { state } from "../state.js";

export const ROLES = { pending: "玩家待审核", pending_host: "说书人待审核", player: "玩家", host: "说书人", organizer: "仅组织", wait: "候补", removed: "已移出" };

/** 小队现在怎么样：{ text, tone }，tone 是 teams.css 里的颜色。 */
export function teamStatus(team, now = Date.now()) {
  if (team.cancelled) return { text: "已取消", tone: "cancelled" };
  if (team.played) return { text: "已开局", tone: "playing" };
  if (Date.parse(team.ends) <= now) return { text: "已结束", tone: "closed" };
  if (Date.parse(team.starts) <= now) return { text: "报名结束", tone: "closed" };
  if (!team.host) return { text: "招募说书人", tone: "storyteller" };
  if (team.players >= team.capacity) return { text: "已满员", tone: "closed" };
  return team.players >= team.minimum ? { text: "已成团", tone: "formed" } : { text: "招募中", tone: "open" };
}

/** 还能报名和管理：没开局、没取消、没到开始时间。 */
export const isOpen = (team, now = Date.now()) => !team.played && !team.cancelled && Date.parse(team.starts) > now;

export const findScript = (id) => state.scripts.find((script) => script.id === id);
export const scriptName = (team) => findScript(team.script)?.name || "剧本待定";
export const teamPath = (id) => `/teams?id=${encodeURIComponent(id)}`;

const two = (number) => String(number).padStart(2, "0");

/** 「19:30」 */
export function clockText(value) {
  const date = new Date(value);
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** 「2026-12-28」：日期输入框要的写法。 */
export function dayValue(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export const weekdayText = (value) => `周${"日一二三四五六"[new Date(value).getDay()]}`;

/** 「12 月 28 日」，不是今年的带上年份。 */
export function dayText(value, now = Date.now()) {
  const date = new Date(value);
  const year = date.getFullYear() === new Date(now).getFullYear() ? "" : `${date.getFullYear()} 年 `;
  return `${year}${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** 「12 月 28 日周一，19:30 至 22:30」，跨过零点的写明结束在哪天。 */
export function whenText({ starts, ends }, now = Date.now()) {
  const until = dayValue(starts) === dayValue(ends) ? clockText(ends) : `${dayText(ends, now)} ${clockText(ends)}`;
  return `${dayText(starts, now)}${weekdayText(starts)}，${clockText(starts)} 至 ${until}`;
}

/** 消息是什么时候来的：「今天 14:06」「昨天 21:05」「12 月 25 日」。 */
export function sentText(value, now = Date.now()) {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = dayValue(value);
  if (day === dayValue(now)) return `今天 ${clockText(value)}`;
  return day === dayValue(yesterday) ? `昨天 ${clockText(value)}` : dayText(value, now);
}
