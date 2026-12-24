// 说书人端和迁移 room_live 有关的部分：有变化时的通知，临时局开局前的等候室，和让不让大家看到谁用手机举了手。同步圆桌、面板和收到通知以后看什么，在 host.js。
import { actualPhase } from "../notes/notes-replay.js";
import { createPush } from "./push.js";

const RETRY_MS = 4000;
const RETRY_MAX_MS = 60000;
const LOOK_MS = 5 * 60 * 1000; // 隔这么久再问一次：可能刚关掉或打开了通知

/** 等候室只在第 1 夜有，和数据库里一样。 */
const isFirstNight = (game) => {
  const at = actualPhase(game);
  return at.phaseType === "night" && at.phaseNumber === 1 && !game.endedAt;
};
/** 还没有开始的一局：第 1 夜的步骤一步也没走过。 */
export const isUntouched = (game) => isFirstNight(game) && !Object.keys(game.storyteller?.nights?.[1]?.steps || {}).length;

/**
 * room 由 host.js 给，和 createTells 用的是同一个，另有 say(文字)：写在「时间线」的手机举手那里。look()：手机上有变化了，去看一眼。moved()：面板上写的可能变了。
 */
export function createLive(room, { look, moved }) {
  let missing = false; // 迁移还没执行：照旧隔几秒看一次，没有等候室。刷新页面再重新试
  let known = null;    // 服务器上次说的：{ line, waiting, hands }
  // 说书人要的、服务器还没说收到的：wait → 开着等候室还是开始，hands → 大家看不看得到谁举了手。没等到回答就一直试，再说一遍也一样。
  const wants = new Map();
  let nextAt = 0, wait = RETRY_MS, failures = 0, busy = false;
  let turns = 0; // 让给别的页面几次了：让出去之前问的、按的都不算数
  const push = createPush({ look, moved });

  async function run() {
    if (missing || busy || !room.live()) return;
    busy = true;
    const turn = turns;
    try {
      while (room.isActive() && room.live() && Date.now() >= nextAt) {
        const [action, on] = [...wants][0] || ["look"];
        const answer = action === "look" ? await room.call("room_live", { action, invitation: room.invitation(), payload: {} })
          : await room.write("room_live", action, { on });
        if (turn !== turns) break;
        failures = 0;
        wait = RETRY_MS;
        if (answer.superseded) wants.clear(); // 由别的页面同步了，那边说了算
        if (answer.superseded || answer.stale) {
          nextAt = Date.now() + RETRY_MS;
          break;
        }
        if (wants.get(action) === on) wants.delete(action);
        known = answer;
        if (answer.refused === "voting") room.say("正在举手，这一次结束以后才能改大家看不看得到。");
        if (room.isActive() && room.live()) push.listen(known.line ? [known.line] : []);
        if (!wants.size) nextAt = Date.now() + LOOK_MS;
      }
    } catch (error) {
      missing = room.isMissing(error);
      if (missing) push.listen([]); // 开着的时候数据库被回滚：不会再有通知
      failures += 1;
      nextAt = Date.now() + wait;
      wait = Math.min(wait * 2, RETRY_MAX_MS);
    } finally {
      busy = false;
      moved();
    }
  }

  function want(action, on) {
    wants.set(action, on);
    nextAt = 0;
    void run();
    moved();
  }

  return {
    isPushed: push.isOn,
    unheard: push.unheard,
    /** 每次圆桌同步成功之后。 */
    synced() {
      // 圆桌进到第 1 天，服务器自己就结束了等候室，撤销回夜里也不再回来。
      if (known?.waiting && !isFirstNight(room.game())) known.waiting = false;
      return run();
    },
    /** 不由这个页面同步了：不用再听，没送出去的不再送，那边可能已经改过。再接手时重新问一遍，问到之前什么也不写。 */
    pause() {
      push.listen([]);
      turns += 1;
      wants.clear();
      known = null;
      nextAt = failures = 0;
      wait = RETRY_MS;
    },
    /** 面板上的一句，每桌都一样。 */
    describe: () => (!known || missing ? "" : push.isOn() ? "实时更新已连上，玩家一操作这里就会变。" : "实时更新没有连上，改为每隔几秒看一次，功能一样。"),

    /** 刚开的房间，还没有人进来：先让手机上显示等候室。下一次 synced() 告诉服务器。 */
    openLobby() { wants.set("wait", true); },
    start() { want("wait", false); },
    /** 等候室那一块写什么，没有等候室是空的。 */
    describeLobby(seats) {
      if (missing || !known?.waiting || !isFirstNight(room.game())) return null;
      const absent = seats.filter((seat) => !seat.claim).map(({ seat }) => seat + " 号");
      const starting = wants.get("wait") === false;
      return { starting,
        title: `等候室 · 已到 ${seats.length - absent.length}/${seats.length}${absent.length ? `，还差 ${absent.join("、")}` : "，都到了"}`,
        text: starting ? failures ? "连不上服务器，正在重试。" : "正在开始…"
          : "手机上现在写着「等说书人开始」，点了才换成公共圆桌。没到齐也能开始；忘了点，天亮时会自己开始。" };
    },
    showHands(isOpen) { want("hands", isOpen); },
    /** 现在大家看不看得到谁用手机举了手：{ isOpen, isSending, isFailing }，没有这个功能、还不知道时是 null。 */
    hands: () => (missing || !known ? null
      : { isOpen: known.hands, isSending: wants.has("hands"), isFailing: wants.has("hands") && failures > 0 }),
    stop: push.stop,
  };
}
