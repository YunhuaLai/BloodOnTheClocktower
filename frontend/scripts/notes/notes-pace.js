// 把一长串计算分成小段，段与段之间让出主线程，打字和点击不用等它做完。

// 一段的长度：一帧是 16 毫秒，留一半给页面自己。
const SLICE_MS = 8;

export function yieldToPage() {
  const { scheduler, document } = globalThis;
  // 页面开着时排在画面更新后面：scheduler.yield 会抢在它前面，打的字要等好几段做完才显示出来。
  if (scheduler?.postTask && document?.visibilityState === "visible") return scheduler.postTask(() => {}, { priority: "background" });
  if (scheduler?.yield) return scheduler.yield();
  // 不用 setTimeout：切到后台的页面里它一秒（甚至一分钟）才跑一次，同步会拖很久。
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** 返回 pause()：这一段用完时间才真的让出，否则马上返回。check 在每次让出之后执行，可以抛错中止。 */
export function createPace(check = () => {}) {
  let until = performance.now() + SLICE_MS;
  return async () => {
    if (performance.now() < until) return;
    await yieldToPage();
    check();
    until = performance.now() + SLICE_MS;
  };
}
