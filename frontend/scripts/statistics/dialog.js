// 对局列表里的「统计」：和「我的」下面的详细统计是同一份内容，放在弹窗里，看完还在原来的列表上。
import { icon } from "../icons.js";
import { onNotesSpaceChange } from "../notes-state.js";
import { mountStatistics } from "./view.js";

export function openStatistics() {
  const dialog = document.createElement("dialog");
  dialog.className = "stats-dialog";
  dialog.setAttribute("aria-labelledby", "statsTitle");
  dialog.innerHTML = `<header class="me-edit-head"><h2 id="statsTitle" tabindex="-1" autofocus>个人统计</h2>
    <button type="button" class="me-icon-button" aria-label="关闭">${icon("close")}</button></header><div></div>`;
  mountStatistics(dialog.querySelector("div"));
  const unsubscribe = onNotesSpaceChange(() => dialog.close());
  dialog.onclose = () => { unsubscribe(); dialog.remove(); };
  dialog.querySelector("button").onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();
}
