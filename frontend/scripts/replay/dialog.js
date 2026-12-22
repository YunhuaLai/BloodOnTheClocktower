import { getActiveGame, onNotesSpaceChange } from "../notes-state.js";

// `canClose` is asked before 关闭 or Esc closes the window; switching to another account closes it regardless.
export function replayDialog(game, title, canClose = () => true) {
  if (getActiveGame() !== game) return null;
  const dialog = document.createElement("dialog");
  dialog.className = "notes-replay";
  dialog.setAttribute("aria-label",title);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "关闭";
  close.onclick = () => { if (canClose()) dialog.close(); };
  dialog.oncancel = event => { if (!canClose()) event.preventDefault(); };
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
