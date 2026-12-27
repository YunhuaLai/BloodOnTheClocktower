// 昵称和个人签名，按玩家空间存在本机；登录后和账号同步（social.js）。
import { getNotesSpaceId } from "../notes-state.js";

const profileKey = (space) => `player-profile:v1:${space || "guest"}`;

/** 填过的昵称和签名，没填过是空的。 */
export function readProfile(space = getNotesSpaceId()) {
  try {
    const value = JSON.parse(window.localStorage.getItem(profileKey(space)));
    return { name: String(value?.name || ""), bio: String(value?.bio || "") };
  } catch {
    return { name: "", bio: "" };
  }
}

/** 页面上写的名字：没填过昵称时有默认的。 */
export function getDisplayName(space = getNotesSpaceId()) {
  return readProfile(space).name || (space ? "钟楼玩家" : "游客");
}

/** 存不下时抛错。 */
export function writeProfile(space, { name, bio }) {
  window.localStorage.setItem(profileKey(space), JSON.stringify({ name, bio }));
}
