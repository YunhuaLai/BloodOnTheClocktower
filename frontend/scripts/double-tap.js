// 连点两下时的第二下。第一下已经把整屏换掉了，第二下就落在刚画出来的东西上：打开一局，同一处换成了醉 / 毒按钮，那一局
// 就被改了，谁也没看见。所以换屏以后很短的一会儿里，手指按在同一处的那一下不算。点别处照常算；键盘、读屏软件和代码触发的
// 点击（detail 是 0）不管。
const SETTLE_MS = 350;
const SAME_PLACE = 40; // px，手指连点时落点会偏一点

let pressed = null; // 最近一次按在哪里
let changed = null; // 哪一处、什么时候换的屏

const isSecondTap = (event) => Boolean(changed) && event.detail !== 0
  && event.timeStamp - changed.at < SETTLE_MS // 画得慢时第二下比换屏还早，也算
  && Math.hypot(event.clientX - changed.x, event.clientY - changed.y) < SAME_PLACE;

/** 刚按下去的那一下换掉了整屏，或者做了一件连点两下会做两遍的事。画完再调。 */
export function markNewScreen() {
  changed = pressed && { ...pressed, at: performance.now() };
}

/** 只登记一次，要赶在页面自己的监听前面。 */
export function watchDoubleTaps(page = document) {
  page.addEventListener("pointerdown", (event) => {
    pressed = { x: event.clientX, y: event.clientY };
  }, true);
  // 焦点和下拉框在按下时就动了，不等 click。
  page.addEventListener("mousedown", (event) => {
    if (isSecondTap(event)) event.preventDefault();
  }, true);
  page.addEventListener("click", (event) => {
    if (!isSecondTap(event)) return;
    changed.at = Math.max(changed.at, event.timeStamp); // 一直连点的，后面几下也不算
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
