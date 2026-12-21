// 跳到另一页的输入框时让手机键盘直接弹出。
//
// iOS Safari 只在「点按的同一个事件里」聚焦输入框时才弹键盘；登录卡片要等路由异步加载完才出现，
// 那时再 focus() 只会有光标、没有键盘。办法是在点按时先聚焦一个看不见的占位输入框（键盘就此弹出），
// 新页面画好后把焦点交给真正的输入框：焦点在输入框之间移动，键盘会留着。占位框最多留几秒。

const HOLD_MS = 4000;
let proxy = null;
let timer = 0;

/** 在点按的事件处理里同步调用。 */
export function holdKeyboard() {
  releaseKeyboard();
  const doc = globalThis.document;
  if (!doc?.createElement || !doc.body?.append) return;
  proxy = doc.createElement("input");
  proxy.type = "text";
  proxy.className = "keyboard-proxy";
  // 它会短暂拿到焦点，所以不能 aria-hidden；给读屏一个说明。
  proxy.setAttribute("aria-label", "正在打开输入框");
  proxy.tabIndex = -1;
  doc.body.append(proxy);
  try {
    proxy.focus({ preventScroll: true });
  } catch {
    // 聚焦失败只是少了键盘，不影响跳转。
  }
  timer = setTimeout(releaseKeyboard, HOLD_MS);
}

/** 焦点已经交给真正的输入框（或者用不上了）时调用；占位框还有焦点就顺手失焦，收起键盘。 */
export function releaseKeyboard() {
  clearTimeout(timer);
  timer = 0;
  if (!proxy) return;
  const held = proxy;
  proxy = null;
  if (globalThis.document?.activeElement === held) held.blur();
  held.remove();
}
