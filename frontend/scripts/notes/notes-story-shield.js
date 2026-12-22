// 说书人的「隐私遮罩」：手机可能正给别人看，各个页面都只留公开的内容。
//
// 开关属于这台设备，不属于对局：写在对局里会跟着云同步走，在平板上关掉，正给别人看的手机也就露出来了。所以单独记在
// localStorage（{ 对局 id: 开关 }），不进同步、分享、备份和撤销。不分账号：访客的对局登录后并入账号，遮罩要跟着。
const STORAGE_KEY = "botc-story-shield-v1";

// 存不进去（空间满、无痕模式）的开关：至少在这个页面里有效。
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
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStored(), [gameId]: isOn }));
    unsaved.delete(gameId);
  } catch (error) {
    unsaved.set(gameId, isOn);
    console.warn("Failed to save the storyteller's shield", error);
  }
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
