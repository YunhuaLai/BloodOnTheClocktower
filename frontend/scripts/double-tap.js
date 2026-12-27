// 连点两下时的第二下。第一下已经把整屏换掉了，第二下就落在刚画出来的东西上：打开一局，同一处换成了醉 / 毒按钮，那一局
// 就被改了，谁也没看见。所以换屏以后很短的一会儿里，手指按在同一处的那一下不算。点别处照常算；键盘、读屏软件和代码触发的
// 点击（detail 是 0）不管。
const SETTLE_MS = 350;
const SAME_PLACE = 40; // px，手指连点时落点会偏一点
// 页面自己走动了，手指已经伸向的下一个地方也换了东西：这一会儿里点哪里都不算，等人看见页面动过。
const MOVED_MS = 600;

let pressed = null; // 最近一次按在哪里
let changed = null; // 哪一处、什么时候换的屏
let movedAt = -Infinity; // 页面什么时候自己走动的

const isSecondTap = (event) => Boolean(changed) && event.detail !== 0
  && event.timeStamp - changed.at < SETTLE_MS // 画得慢时第二下比换屏还早，也算
  && Math.hypot(event.clientX - changed.x, event.clientY - changed.y) < SAME_PLACE;

const isTooSoon = (event) => isSecondTap(event) || (event.detail !== 0 && event.timeStamp - movedAt < MOVED_MS);

/** 刚按下去的那一下换掉了整屏，或者做了一件连点两下会做两遍的事。画完再调。 */
export function markNewScreen() {
  changed = pressed && { ...pressed, at: performance.now() };
}

/** 刚按下去的那一下让页面自己滚走了一段。滚完再调；没有真的动就不要调，不然下一下会变迟钝。 */
export function markMovedPage() {
  movedAt = performance.now();
}

/** 只登记一次，要赶在页面自己的监听前面。 */
export function watchDoubleTaps(page = document) {
  page.addEventListener("pointerdown", (event) => {
    pressed = { x: event.clientX, y: event.clientY };
  }, true);
  // 用键盘换的屏（Esc 收起弹层）和手指早先按在哪里没有关系。
  page.addEventListener("keydown", () => { pressed = null; }, true);
  // 焦点和下拉框在按下时就动了，不等 click。
  page.addEventListener("mousedown", (event) => {
    if (isTooSoon(event)) event.preventDefault();
  }, true);
  page.addEventListener("click", (event) => {
    if (!isTooSoon(event)) return;
    if (isSecondTap(event)) changed.at = Math.max(changed.at, event.timeStamp); // 一直连点的，后面几下也不算
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
