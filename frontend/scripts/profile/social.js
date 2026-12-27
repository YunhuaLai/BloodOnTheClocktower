// 云端的昵称、签名、好友码和好友，都走 player_social 这一个接口。「我的」主页和好友那一屏共用最近一次的回答：打开好友时
// 先有东西看，不用从空白等起。
import { getNotesSpaceId } from "../notes-state.js";
import { authedCloudRequest } from "../notes/notes-cloud.js";
import { writeProfile } from "./identity.js";

let latest = null; // { space, data, at }
let changes = 0; // 发出和做完的改动一共几次
const listeners = new Set();

/** 最近一次的回答 { profile, links }，换了账号就不算。profile 是 null：还没填过昵称，没有好友码。 */
export function getSocial() {
  return latest && latest.space === getNotesSpaceId() ? latest.data : null;
}

/** 还没问过，或者问过已经超过这么久。 */
export function isSocialOlderThan(milliseconds) {
  return !getSocial() || Date.now() - latest.at > milliseconds;
}

/** 有新的回答时调用 listener，返回取消的函数。 */
export function onSocialChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * op：load、save、send、accept、decline、cancel、remove。服务器不同意时回答里有 error，写着原因。
 * 昵称和签名以云端的为准，跟着写回本机。
 */
export async function requestSocial(op, { target = "", name = "", bio = "" } = {}) {
  const space = getNotesSpaceId();
  const isChange = op !== "load";
  if (isChange) changes += 1;
  const known = changes;
  const data = await authedCloudRequest("/rest/v1/rpc/player_social", {
    method: "POST", body: { op, target, nickname: name, signature: bio },
  });
  // 读的时候正好有别的改动做完：读到的可能是改之前的，不要，不然刚改好的昵称又变回去。
  const isStale = !isChange && known !== changes;
  if (isChange) changes += 1;
  if (data.error || isStale || space !== getNotesSpaceId()) return data;
  latest = { space, data, at: Date.now() };
  if (data.profile) {
    try {
      writeProfile(space, data.profile);
    } catch {
      // 本机存不下，下次再从云端读。
    }
  }
  listeners.forEach((listener) => listener());
  return data;
}
