// 复制文字，全站共用。navigator.clipboard 只在安全的地址上有，有的应用自带的浏览器（微信）里没有或者不让用：
// 退回到选中文本再复制。
/** 复制成功没有。不成功时由调用的地方把文字选中，让人自己复制。 */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  // 打开着的弹层外面都点不到、也选不中，文本框要放在弹层里。
  const from = document.activeElement;
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.className = "copy-buffer";
  (Array.from(document.querySelectorAll("dialog[open]")).pop() || document.body).append(area);
  area.focus({ preventScroll: true });
  area.select();
  // 没选中时 execCommand 也可能说成功。
  const isSelected = document.activeElement === area && area.selectionEnd > area.selectionStart;
  let copied = false;
  try { copied = isSelected && document.execCommand("copy"); } catch {}
  area.remove();
  from?.focus?.({ preventScroll: true });
  return copied;
}
