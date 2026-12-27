import { markNewScreen } from "../double-tap.js";
import { icon } from "../icons.js";
import { getActiveGame, onNotesSpaceChange } from "../notes-state.js";

/** 赛后结算、复盘报告、历史回放的外壳：手机上占满整屏，宽屏上居中。返回正文那一块。 */
export function replayDialog(game, title) {
  if (getActiveGame() !== game) return null;
  const dialog = document.createElement("dialog");
  dialog.className = "notes-replay";
  dialog.setAttribute("aria-label",title);
  const close = document.createElement("button");
  close.type = "button";
  close.className = "notes-icon-button";
  close.innerHTML = icon("back");
  close.setAttribute("aria-label","关闭");
  close.onclick = () => dialog.close();
  const heading = document.createElement("h2");
  heading.textContent = title;
  heading.tabIndex = -1;
  heading.autofocus = true;
  const main = document.createElement("section");
  dialog.append(close,heading,main);
  document.body.append(dialog);
  const unsubscribe = onNotesSpaceChange(() => { dialog.close(); dialog.remove(); });
  dialog.onclose = () => { unsubscribe?.(); dialog.remove(); markNewScreen(); };
  dialog.showModal();
  markNewScreen(); // 占满整屏：打开和关掉都是换屏，返回键下面就是对局页的返回
  return main;
}
