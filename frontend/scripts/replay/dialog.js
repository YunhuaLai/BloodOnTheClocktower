import { getActiveGame, onNotesSpaceChange } from "../notes-state.js";

export function replayDialog(game, title) {
  if (getActiveGame() !== game) return null;
  const dialog = document.createElement("dialog");
  dialog.className = "notes-replay";
  dialog.setAttribute("aria-label",title);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "关闭";
  close.onclick = () => dialog.close();
  const heading = document.createElement("h2");
  heading.textContent = title;
  const main = document.createElement("section");
  dialog.append(close,heading,main);
  document.body.append(dialog);
  const unsubscribe = onNotesSpaceChange(() => { dialog.close(); dialog.remove(); });
  dialog.onclose = () => { unsubscribe?.(); dialog.remove(); };
  dialog.showModal();
  return main;
}
