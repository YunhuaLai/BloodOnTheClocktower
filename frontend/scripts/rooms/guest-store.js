// 玩家手机上和房间有关的本机记录：上次的房间、还没保存的私人笔记、每个房间各自的匿名身份、用它建的自己的对局。都读不到、存不进时照常使用。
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

const ownKey = (code) => "board-own:" + code;

/**
 * 用这间房的座位表建的、我自己的那一局：{ id, space, layout, role, kept }，没有时是 null。layout 是建或更新时的座位表；role：问过要不要填
 * 身份的是哪一位玩家（他的 key），没问过是空的；kept：看过不一样的地方，选了不改。
 */
export function readOwnGame(code) {
  const own = read(ownKey(code));
  return typeof own?.id === "string" ? own : null;
}

export function rememberOwnGame(code, { id, space, layout, role = "", kept = false }) {
  write(ownKey(code), { id, space, layout, role, kept: Boolean(kept), at: Date.now() });
}

/** 这一局是用上次的房间建的，而且房间应该还在：它的邀请码，否则是空的。 */
export function roomOfGame(id, space) {
  const code = lastRoom()?.code;
  const own = code && readOwnGame(code);
  return own && own.id === id && own.space === space ? code : "";
}

/** 清掉早已过期的房间留下的身份、草稿和「我的对局」记录。对局本身在笔记里，不受影响。 */
export function tidyRooms() {
  try {
    const keys = Array.from({ length: Number(localStorage.length) || 0 }, (_, index) => localStorage.key(index));
    for (const key of keys) {
      if (!/^board-(?:guest|draft|own):/.test(key || "")) continue;
      const { at, expires_at } = read(key) || {};
      if (!((at || expires_at * 1000) > Date.now() - 2 * DAY_MS)) localStorage.removeItem(key);
    }
  } catch { /* 下次再清 */ }
}
