// Recruitment text for pasting into chat groups. Only public fields are used:
// the private meeting details never appear here.

const oneLine = value => String(value ?? "").replace(/\s+/g, " ").trim();

// Built from parts: ICU builds disagree on how zh-CN joins month, day and weekday.
function parts(value, timeZone) {
  const format = new Intl.DateTimeFormat("zh-CN", {
    timeZone, hourCycle: "h23", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit",
  });
  const p = Object.fromEntries(format.formatToParts(new Date(value)).map(x => [x.type, x.value]));
  return { day: `${+p.month}月${+p.day}日（${p.weekday}）`, time: `${p.hour}:${p.minute}` };
}

function when(team, timeZone) {
  const start = parts(team.starts, timeZone), end = parts(team.ends, timeZone);
  return start.day === end.day
    ? `${start.day} ${start.time}–${end.time}`
    : `${start.day} ${start.time} – ${end.day} ${end.time}`;
}

function seats(team) {
  const free = Math.max(0, team.capacity - team.players);
  if (!free) return `玩家 ${team.players}/${team.capacity}，已满员，可报名候补`;
  if (team.players < team.minimum) return `玩家 ${team.players}/${team.capacity}，还差 ${team.minimum - team.players} 人成团`;
  return `玩家 ${team.players}/${team.capacity}，已成团，还剩 ${free} 个空位`;
}

export function recruitText(team, url, scriptName, timeZone) {
  const intro = oneLine(team.intro);
  const voting = !team.script && team.candidates?.length > 1;
  return [
    "【血染钟楼组队】" + oneLine(team.title),
    "时间：" + when(team, timeZone),
    "地点：" + oneLine(team.mode) + " · " + oneLine(team.area),
    "剧本：" + (voting ? `投票中（${team.candidates.length} 个候选）` : oneLine(scriptName)),
    "人数：" + seats(team),
    "说书人：" + (team.host ? oneLine(team.host) : "招募中，欢迎报名"),
    team.fee ? "费用：" + oneLine(team.fee) : "",
    team.review ? "报名需房主审核" : "",
    intro ? "介绍：" + (intro.length > 80 ? intro.slice(0, 80) + "…" : intro) : "",
    "报名：" + url,
  ].filter(Boolean).join("\n");
}

// navigator.clipboard needs a secure context and is missing in some in-app
// browsers; fall back to the selection API before giving up.
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  // 打开着的弹层外面都点不到、也选不中，文本框要放在弹层里。
  const from = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.className = "team-copy-buffer";
  (Array.from(document.querySelectorAll("dialog[open]")).pop() || document.body).append(area);
  area.focus({ preventScroll: true });
  area.select();
  // 没选中时 execCommand 也可能说成功。
  const isSelected = document.activeElement === area && area.selectionEnd > area.selectionStart;
  let copied = false;
  try { copied = isSelected && document.execCommand("copy"); } catch {}
  area.remove();
  from?.focus?.({ preventScroll: true });
  return copied;
}
