import { getNotesSpaceId } from "../notes-state.js";

// 说书人的「隐私遮罩」：手机可能正给别人看，各个页面都只留公开的内容。
//
// 开关属于这台设备，不属于对局：写在对局里会跟着云同步走，在平板上关掉，正给别人看的手机也就露出来了。所以单独记在
// localStorage（{ [空间, 对局 id]: 开关 }），不进同步、分享、备份和撤销。
const STORAGE_KEY = "botc-story-shield-v1";

// 存不进去（空间满、无痕模式）的开关：至少在这个页面里有效。
const unsaved = new Map();

const keyOf = (gameId) => JSON.stringify([getNotesSpaceId(), gameId]);

function readStored() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch (error) {
    return {};
  }
}

const readShield = (gameId) => unsaved.get(keyOf(gameId)) ?? readStored()[keyOf(gameId)];

function writeShield(gameId, isOn) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readStored(), [keyOf(gameId)]: isOn }));
    unsaved.delete(keyOf(gameId));
  } catch (error) {
    unsaved.set(keyOf(gameId), isOn);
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
