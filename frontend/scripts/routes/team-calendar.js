import { openCopyDialog } from "../copy-dialog.js";
import { isWeChat } from "../wechat.js";
import { calendarText } from "./team-share.js";

export function overlappingTeams(candidate, teams) {
  return teams.filter(team => !team.cancelled && team.id !== candidate.id &&
    team.mine !== "removed" && Date.parse(team.starts) < Date.parse(candidate.ends) &&
    Date.parse(team.ends) > Date.parse(candidate.starts));
}

const timestamp = value => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const escapeText = value => String(value).replace(/\\/g, "\\\\").replace(/\r\n?|\n/g, "\\n").replace(/[,;]/g, "\\$&");

// iCalendar physical lines include the continuation space in their 75-octet limit.
function fold(line) {
  const encoder = new TextEncoder();
  let output = "", bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 75) {
      output += "\r\n ";
      bytes = 1;
    }
    output += ch;
    bytes += size;
  }
  return output;
}

export function teamCalendar(team, origin, now = Date.now()) {
  const site = new URL(origin);
  const url = new URL("/teams", site);
  url.searchParams.set("id", team.id);
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BOTC Encyclopedia//Teams//ZH",
    "BEGIN:VEVENT", "UID:" + escapeText(team.id) + "@" + site.hostname,
    "DTSTAMP:" + timestamp(now), "DTSTART:" + timestamp(team.starts), "DTEND:" + timestamp(team.ends),
    "SUMMARY:" + escapeText(team.title), "LOCATION:" + escapeText(team.mode + " · " + team.area),
    "DESCRIPTION:打开小队查看最新安排\\n" + url.href, "URL:" + url.href,
    "END:VEVENT", "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}

export function downloadCalendar(team) {
  if (isWeChat()) {
    openCopyDialog({
      title: "微信里不能导出日历",
      text: calendarText(team, new URL("/teams?id=" + encodeURIComponent(team.id), location.origin).href),
      how: "复制后粘贴到手机的日历或备忘录里。要导出日历文件，请在手机的浏览器里打开这个小队。",
    });
    return;
  }
  const blob = new Blob([teamCalendar(team, location.origin)], { type: "text/calendar;charset=utf-8" });
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = "team-" + team.id + ".ics";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
}
