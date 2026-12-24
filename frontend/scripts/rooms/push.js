// 多人房间的通知，手机（guest.js）和说书人（host-live.js）共用。收到只说明「可以早点去看一眼」；没有通知、断了、像是失灵了，
// 就当没有它，页面照旧隔几秒看一次，什么都不少。
import { isAwake, openChannel } from "../live-channel.js";

const FIRST_MS = 100;      // 一件事可能让两个频道都响：等一下，只看一次
const GAP_MS = 850;        // 两次之间至少隔这么久
const MANY = 20;           // 频道的名字拿到链接的人都知道，可能有人乱发。一分钟里超过这么多次……
const MANY_GAP_MS = 2000;  // ……就隔这么久，和没有通知时一样勤，不会更勤
const HEARD_MS = 8000;     // 看到的变化，这么久以内响过就算是它说的
const LATE_MS = 3000;      // 没响过的，再等这么久：通知可能比回答晚到
const MUTE_MS = 5 * 60 * 1000; // 有变化却没响：这么久以内不靠它

/** look()：去看一眼。moved()：isOn() 变了，多久看一次要重新算。 */
export function createPush({ look, moved }) {
  let channel = null, isJoined = false, stopped = false;
  let timer, doubt, lookedAt = 0, heardAt = 0, mutedUntil = 0;
  let recent = [];

  const isOn = () => isJoined && Date.now() >= mutedUntil;

  function ask() {
    if (timer || stopped) return;
    const gap = recent.length > MANY ? MANY_GAP_MS : GAP_MS;
    timer = setTimeout(() => {
      timer = null;
      if (stopped || !isAwake()) return;
      lookedAt = Date.now();
      look();
    }, Math.max(FIRST_MS, lookedAt + gap - Date.now()));
  }

  function heard() {
    heardAt = Date.now();
    recent = [...recent.filter((at) => at > heardAt - 60000), heardAt].slice(-MANY - 1);
    ask();
  }

  function joined(isOnline) {
    if (isOnline === isJoined || stopped) return;
    isJoined = isOnline;
    if (isOnline) {
      heardAt = Date.now(); // 刚连上时看到的变化，是没连上的时候发生的
      ask();
    }
    moved();
  }

  return {
    isOn,
    /** 要听的频道。空着、没有：不连。 */
    listen(lines) {
      const topics = Array.isArray(lines) ? lines : [];
      if (stopped || (!channel && !topics.length)) return;
      if (channel) channel.listen(topics);
      else channel = openChannel(topics, { state: joined, changed: heard });
    },
    /** 看到了一个应该响过的变化。没响过，就是通知没有真的送到：先不靠它，过几分钟再试。 */
    unheard() {
      if (!isOn() || doubt || Date.now() - heardAt < HEARD_MS) return;
      const since = heardAt;
      doubt = setTimeout(() => {
        doubt = null;
        if (stopped || heardAt !== since || !isJoined) return;
        mutedUntil = Date.now() + MUTE_MS;
        moved();
      }, LATE_MS);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(doubt);
      channel?.stop();
    },
  };
}
