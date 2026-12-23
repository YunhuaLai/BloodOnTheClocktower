// 说书人的「隐藏私密信息」（以下叫遮罩）：手机可能正给别人看，各个页面都只留公开的内容。
//
// 开关属于这台设备，不属于对局：写在对局里会跟着云同步走，在平板上关掉，正给别人看的手机也就露出来了。所以单独记在
// localStorage（{ 对局 id: 开关 }），不进同步、分享、备份和撤销。不分账号：访客的对局登录后并入账号，遮罩要跟着。
const STORAGE_KEY = "botc-story-shield-v1";

// 还没存进去（空间满、无痕模式）的开关：至少在这个页面里有效，页面上会提示（notes-save-alert.js）。
const unsaved = new Map();

function readStored() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch (error) {
    return {};
  }
}

const readShield = (gameId) => unsaved.get(gameId) ?? readStored()[gameId];

function writeShield(gameId, isOn) {
  unsaved.set(gameId, isOn);
  storeStoryShields();
}

/** 把还没存进去的开关再存一次（腾出空间以后）。 */
export function storeStoryShields() {
  if (!unsaved.size) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStored(), ...Object.fromEntries(unsaved) }));
    unsaved.clear();
  } catch (error) {
    console.warn("Failed to save the storyteller's shield", error);
  }
}

/** 有遮罩开着却没存进去：刷新后就没有了。 */
export function hasUnsavedStoryShield() {
  return [...unsaved.values()].includes(true);
}

export function isStoryShielded(game) {
  return game?.mode === "storyteller" && readShield(game.id) === true;
}

export function toggleStoryShield(game) {
  writeShield(game.id, !isStoryShielded(game));
}

/** 本机存着的旧对局里开着的遮罩：接过来一次，之后以这里的开关为准。 */
export function takeOverStoryShield(gameId) {
  if (readShield(gameId) === undefined) writeShield(gameId, true);
}

/** 换了新 id 的副本（同步冲突留下两份、并入账号时 id 相撞）：原来那局开着遮罩，副本也开着。 */
export function copyStoryShield(gameId, copyId) {
  if (copyId !== gameId && readShield(gameId) === true) writeShield(copyId, true);
}
