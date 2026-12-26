// 申请了删除、还在冷静期里的账号怎么写给别人看（docs/login.md「删除账号」）。谁要走由数据库的 account_leaving 说，这里只管写成话。
// 手机上的圆桌（rooms/guest.js）也用它，不要在这里引用对局笔记的模块。

const isAfter = (ends, due) => Date.parse(ends) > Date.parse(due);

/** 「1 月 10 日」，不是今年的带上年份。到期的时间对齐了每天清理的时候，所以写哪天就是哪天删。 */
export function leavingDay(due) {
  const date = new Date(due);
  const year = date.getFullYear() === new Date().getFullYear() ? "" : `${date.getFullYear()} 年 `;
  return `${year}${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export const leavingText = (due) => `账号将在 ${leavingDay(due)}删除`;

/** 一个小队里要写的几句话。leaving 是 account_leaving 的回答；公开大厅里和自己无关的小队什么也不写。 */
export function teamLeaving(team, { me, teams } = {}) {
  const lines = (teams?.[team.id] || []).map(({ name, owner, due }) => `${owner ? "房主" : ""}「${name}」的${leavingText(due)}` +
    (owner && isAfter(team.ends, due) ? "，这个小队也会跟着消失。可以请对方先转让房主，或者另外约。" : "。"));
  if (me && team.owner && !team.cancelled && isAfter(team.ends, me)) lines.unshift(`你的${leavingText(me)}，这个小队也会跟着消失。可以先把房主转让给别人。`);
  return lines;
}

export function crewLeaving(crew, { me, crews } = {}) {
  const lines = (crews?.[crew.id] || []).map(({ name, captain, due }) => `${captain ? "队长" : ""}「${name}」的${leavingText(due)}${captain ? "，车队到时会解散" : ""}。`);
  if (me && crew.captain) lines.unshift(`你的${leavingText(me)}，车队到时会解散。`);
  return lines;
}

/** 房间里坐着的人看到的。players 是圆桌上的 [{ seat, name }]。 */
export function roomLeaving({ host, seats } = {}, players = []) {
  const nameOf = (seat) => players.find((player) => String(player.seat) === seat)?.name;
  return [host && `说书人的${leavingText(host)}。`,
    ...Object.entries(seats || {}).map(([seat, due]) => `${seat} 号${nameOf(seat) ? `「${nameOf(seat)}」` : ""}的${leavingText(due)}。`)].filter(Boolean);
}
