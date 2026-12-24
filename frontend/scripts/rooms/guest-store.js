// 玩家手机上和房间有关的本机记录：上次的房间、还没保存的私人笔记、每个房间各自的匿名身份。都读不到、存不进时照常使用。
const LAST_KEY = "board-last";
const DAY_MS = 24 * 60 * 60 * 1000; // 房间从创建起只有 24 小时

function read(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* 隐私模式或空间不足：下次要自己打开链接 */ }
}

export const identityKey = (code) => "board-guest:" + code;
const draftKey = (code) => "board-draft:" + code;

/** seat：「3 号 · 甲」，还没有座位时是空的。account：用哪个登录账号坐下的，匿名认领是空的。 */
export function rememberRoom(code, seat = "", account = "") {
  const last = read(LAST_KEY);
  if (last?.code === code && last.seat === seat && last.account === account) return;
  write(LAST_KEY, { code, seat, account, at: last?.code === code ? last.at : Date.now() });
}

/** 上次的房间 { code, seat, account }；没有，或者肯定已经过期时是 null。 */
export function lastRoom() {
  const last = read(LAST_KEY);
  if (!/^[a-f0-9-]{36}$/.test(last?.code) || !(Date.now() - last.at < DAY_MS)) return null;
  return { code: last.code, seat: String(last.seat || ""), account: String(last.account || "") };
}

export function forgetRoom(code) {
  if (read(LAST_KEY)?.code === code) write(LAST_KEY, null);
  write(identityKey(code), null);
}

/** { text, base }；base 是开始改的时候服务器上的那一份，不知道时没有。没有草稿时是 null。 */
export function readDraft(code) {
  const draft = read(draftKey(code));
  return typeof draft?.text === "string" ? draft : null;
}

export function writeDraft(code, text, base) {
  write(draftKey(code), text === null ? null : { text, base, at: Date.now() });
}

/** 清掉早已过期的房间留下的身份和草稿。 */
export function tidyRooms() {
  try {
    const keys = Array.from({ length: Number(localStorage.length) || 0 }, (_, index) => localStorage.key(index));
    for (const key of keys) {
      if (!/^board-(?:guest|draft):/.test(key || "")) continue;
      const { at, expires_at } = read(key) || {};
      if (!((at || expires_at * 1000) > Date.now() - 2 * DAY_MS)) localStorage.removeItem(key);
    }
  } catch { /* 下次再清 */ }
}
