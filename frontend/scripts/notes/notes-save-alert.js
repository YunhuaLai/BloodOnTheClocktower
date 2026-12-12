import { getNotesSaveProblem, onNotesSaveProblemChange } from "../notes-state.js";
import { app } from "../state.js";

// The banner that says the notes are not reaching localStorage. Every notes screen renders one slot
// (game page: inside the sticky stage bar; list and setup pages: at the top). It goes away by itself
// once a save works again. The save runs on a
// 250 ms debounce after the page has rendered, so when the save status changes the slots are updated
// in place instead of re-rendering the page; it only changes on a failure after a success or the
// other way round, so failing saves in a row leave the banner alone.

const SAVE_ALERT_COPY = {
  "legacy-changed": {
    title: "旧版页面修改了笔记",
    text: "旧数据未自动合并。请从旧版导出备份，核对后手动导入。",
  },
  upgrade: {
    title: "部分笔记需要更新应用或重新加载",
    text: "已保留原始数据。请先导出当前修改，升级并刷新后再编辑受影响的对局。",
  },
  "write-failed": {
    title: "最近的修改没有保存到本机",
    text: "可能是存储空间已满。关闭或刷新页面会丢失这些修改：请先导出备份，或删除旧对局腾出空间。",
  },
  "load-blocked": {
    title: "本机原有的笔记读不出来，修改暂不保存",
    text: "为了不覆盖原有笔记，关闭或刷新页面会丢失这些修改：请先导出备份。腾出存储空间后刷新可再试。",
  },
};

// The second button: a way to the saved games list, where old games can be deleted.
const SAVE_ALERT_CLEANUP_ACTION = {
  home: { action: "view-saved", label: "删除旧对局" },
  setup: { action: "go-home", label: "去删除旧对局" },
  game: { action: "go-home", label: "去删除旧对局" },
};

function renderSaveAlertBody(problem, context) {
  const copy = SAVE_ALERT_COPY[problem];
  if (!copy) {
    return "";
  }

  const cleanup = problem === "write-failed" ? SAVE_ALERT_CLEANUP_ACTION[context] : null;
  return `
    <p class="notes-save-alert-title"><strong>${copy.title}</strong></p>
    <p class="notes-save-alert-text">${copy.text}</p>
    <div class="notes-save-alert-actions">
      <button type="button" class="notes-save-alert-button" data-notes-action="export-all-games">导出备份</button>
      ${
        cleanup
          ? `<button type="button" class="notes-save-alert-button" data-notes-action="${cleanup.action}">${cleanup.label}</button>`
          : ""
      }
    </div>
  `;
}

/** The banner slot for one notes screen ("home", "setup" or "game"); empty and hidden while saving works. */
export function renderNotesSaveAlert(context) {
  const problem = getNotesSaveProblem();
  return `
    <div
      class="notes-save-alert notes-save-alert--${context}"
      data-notes-save-alert="${context}"
      role="alert"
      ${problem ? "" : "hidden"}
    >${renderSaveAlertBody(problem, context)}</div>
  `;
}

/** Bring every rendered slot in line with the current save status. */
export function syncNotesSaveAlerts(root = app) {
  const problem = getNotesSaveProblem();
  root?.querySelectorAll?.("[data-notes-save-alert]").forEach((slot) => {
    slot.innerHTML = renderSaveAlertBody(problem, slot.dataset.notesSaveAlert);
    slot.hidden = !problem;
  });
}

onNotesSaveProblemChange(() => syncNotesSaveAlerts());
