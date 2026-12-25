// 小队详情就是小队局的等候室：进行中的那一局写着谁进了房间。只看拿到链接的人都看得到的公共圆桌，不带任何人的身份；
// 房间里有变化会有通知（rooms/push.js），没有就隔几秒看一次。
import { isAwake } from "../live-channel.js";
import { cloudRequest } from "../notes/notes-cloud.js";
import { createPush } from "../rooms/push.js";

const LOOK_MS = 10000;
const CHECK_MS = 45000; // 有通知时，隔这么久核对一次

/** 一个房间的回答里谁还没进来：{ total, absent: [{ seat, name }] }。 */
export const readArrivals = ({ board, taken }) => ({ total: board.players.length,
  absent: board.players.filter(({ seat }) => !taken.includes(seat)).map(({ seat, name }) => ({ seat, name })) });

/** changed()：谁进来了变了，要重画。 */
export function createArrivals(changed) {
  // 数据库里还没有新函数就用旧的，座位一样，只是没有通知。刷新页面再重新试。
  let isOld = false;
  let room = "", known = null, busy = false, timer = null, stopped = false;
  const push = createPush({ look: refresh, moved: schedule });

  async function ask(code) {
    const post = (name, body) => cloudRequest("/rest/v1/rpc/" + name, { method: "POST", body });
    if (!isOld) {
      try { return await post("notes_room_visit", { action: "state", invitation: code, payload: {} }); }
      catch (error) {
        if (error.status !== 404) throw error;
        isOld = true;
      }
    }
    return post("notes_room", { action: "read", invitation: code });
  }

  async function refresh() {
    clearTimeout(timer);
    timer = null;
    if (busy || stopped || !room) return;
    busy = true;
    const code = room;
    const before = JSON.stringify(known);
    try {
      const seen = await ask(code);
      if (stopped || code !== room) return;
      known = readArrivals(seen);
      push.listen(seen.lines);
    } catch (error) {
      if (code === room && error.message === "unavailable") known = null; // 房间关了。连不上时留着上次的
    } finally {
      busy = false;
      schedule();
    }
    if (!stopped && JSON.stringify(known) !== before) changed();
  }

  function schedule() {
    clearTimeout(timer);
    timer = !stopped && room && isAwake() ? setTimeout(refresh, push.isOn() ? CHECK_MS : LOOK_MS) : null;
  }

  return {
    /** 这个小队进行中的那一局：{ total, absent }；没有这样的一局、还没问到时是 null，问到了会叫 changed。 */
    of(team) {
      const next = team?.rounds?.find((round) => !round.finished && round.room)?.room || "";
      if (next !== room) {
        room = next;
        known = null;
        push.listen([]);
      }
      if (!timer) void refresh(); // 刚打开，或者刚回到前台
      return known;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      push.stop();
    },
  };
}
