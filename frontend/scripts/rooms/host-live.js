// 说书人端：有变化时的通知（迁移 room_live）。同步圆桌、面板和收到通知以后看什么，在 host.js。
import { createPush } from "./push.js";

const RETRY_MS = 4000;
const RETRY_MAX_MS = 60000;
const LOOK_MS = 5 * 60 * 1000; // 隔这么久再问一次：可能刚关掉或打开了通知

/**
 * 一间房的通知。room 由 host.js 给，和 createTells 用的是同一个。
 * look()：手机上有变化了，去看一眼。moved()：现在有没有通知变了。
 */
export function createLive(room, { look, moved }) {
  let missing = false; // 迁移还没执行：照旧隔几秒看一次。刷新页面再重新试
  let known = null;    // 服务器上次说的：{ line }
  let nextAt = 0, wait = RETRY_MS, asking = false;
  const push = createPush({ look, moved });

  return {
    isPushed: push.isOn,
    unheard: push.unheard,
    /** 每次圆桌同步成功之后。 */
    async synced() {
      if (missing || asking || Date.now() < nextAt) return;
      asking = true;
      try {
        known = await room.call("room_live", { action: "look", invitation: room.invitation(), payload: {} });
        nextAt = Date.now() + LOOK_MS;
        wait = RETRY_MS;
        if (room.isActive() && room.live()) push.listen(known.line ? [known.line] : []);
      } catch (error) {
        missing = room.isMissing(error);
        nextAt = Date.now() + wait;
        wait = Math.min(wait * 2, RETRY_MAX_MS);
      } finally {
        asking = false;
        moved();
      }
    },
    /** 不由这个页面同步了：不用再听。再接手时重新问一遍。 */
    pause() {
      push.listen([]);
      nextAt = 0;
    },
    /** 面板上的一句，每桌都一样。 */
    describe: () => (!known || missing ? "" : push.isOn() ? "实时更新已连上，玩家一操作这里就会变。" : "实时更新没有连上，改为每隔几秒看一次，功能一样。"),
    stop: push.stop,
  };
}
