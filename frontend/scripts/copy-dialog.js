// 不能下载文件的地方（微信，见 wechat.js）用的弹窗：把要导出的内容复制成文字，或者显示图片让人长按保存。
// 可以叠在别的弹层和 <dialog> 上面。对局页的返回键由 notes/notes-back.js 管，这里不碰历史记录。
import { copyText } from "./copy-text.js";
import { markNewScreen } from "./double-tap.js";
import { icon } from "./icons.js";
import { escapeHtml } from "./utils.js";
import { getCopyLimit } from "./wechat.js";

const isNotesPage = () => /^\/notes\/?$/.test(window.location.pathname);

function openDialog(title, body) {
  const dialog = document.createElement("dialog");
  dialog.className = "copy-dialog";
  dialog.setAttribute("aria-labelledby", "copyDialogTitle");
  dialog.innerHTML = `
    <header><h2 id="copyDialogTitle" tabindex="-1" autofocus>${escapeHtml(title)}</h2>
      <button type="button" data-copy-close aria-label="关闭">${icon("close")}</button></header>
    ${body}`;
  // 换了一页就不该还开着。在对局页里打开的，那一页自己会一层一层关；从别的页面退回到对局页的，那一页不知道有它。
  const isOnNotes = isNotesPage();
  const onLeave = () => { if (!isOnNotes || !isNotesPage()) dialog.close(); };
  window.addEventListener("popstate", onLeave);
  dialog.onclose = () => {
    window.removeEventListener("popstate", onLeave);
    dialog.remove();
    markNewScreen(); // 关闭按钮下面可能是别的按钮
  };
  dialog.querySelector("[data-copy-close]").onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();
  markNewScreen();
  return dialog;
}

const describeLength = (length) => (length < 10_000 ? `${length} 字` : `约 ${Math.round(length / 10_000)} 万字`);

/**
 * 把 text 复制出去。how 说复制以后怎么用；tooLong 是长得复制不了时改说的话；download 有的话另放一个「下载文件」。
 * 返回打开的 <dialog>。
 */
export function openCopyDialog({ title = "微信里不能下载文件", text, how, tooLong = "请到手机或电脑的浏览器里打开本站再导出。", download = null }) {
  const isTooLong = text.length > getCopyLimit();
  const dialog = openDialog(title, `
    <p>${isTooLong ? `内容${describeLength(text.length)}，太长了，在这里复制不了。${escapeHtml(tooLong)}` : `可以复制成文字（${describeLength(text.length)}）。${escapeHtml(how)}`}</p>
    <div class="copy-dialog-actions"${isTooLong && !download ? " hidden" : ""}>
      ${isTooLong ? "" : '<button type="button" class="primary-link" data-copy-all>复制文字</button>'}
      ${download ? '<button type="button" class="secondary-link" data-copy-download>下载文件</button>' : ""}
    </div>
    <p class="copy-dialog-status" role="status"></p>
    <textarea rows="4" readonly hidden aria-label="要复制的文字"></textarea>`);
  const status = dialog.querySelector('[role="status"]');
  const button = dialog.querySelector("[data-copy-all]");
  if (button) {
    button.onclick = async () => {
      // 复制了还不算存好：说清楚接着要做什么。
      if (await copyText(text)) {
        status.textContent = "已复制。请现在就去粘贴保存，再复制别的内容会盖掉它。";
        return;
      }
      const area = dialog.querySelector("textarea");
      area.value = text;
      area.hidden = false;
      area.focus();
      area.select();
      status.textContent = "没能自动复制。请长按下面的文字，全选后复制。";
    };
  }
  if (download) dialog.querySelector("[data-copy-download]").onclick = download;
  return dialog;
}

/** 显示一张图，长按保存。 */
export function openPictureDialog({ title, src, alt }) {
  return openDialog(title, `<p>长按图片，选「保存图片」。</p><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`);
}
