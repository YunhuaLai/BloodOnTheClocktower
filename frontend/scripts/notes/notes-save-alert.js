import { getMissingGames, getNotesSaveProblem, onNotesSaved, onNotesSaveProblemChange } from "../notes-state.js";
import { app } from "../state.js";
import { isWeChat } from "../wechat.js";
import { hasUnsavedStoryShield, storeStoryShields } from "./notes-story-shield.js";

// The banner that says the notes are not reaching localStorage. Every notes screen renders one slot
// (game page: inside the sticky stage bar; list and setup pages: at the top), and an open sheet, which covers that one, has
// its own above it (setSheetNotice). It goes away by itself
// once a save works again. The save runs on a
// 250 ms debounce after the page has rendered, so when the save status changes the slots are updated
// in place instead of re-rendering the page; it only changes on a failure after a success or the
// other way round, so failing saves in a row leave the banner alone.

const SAVE_ALERT_COPY = {
  "legacy-changed": {
    title: "旧版页面修改了笔记",
    text: "这台设备上还没更新的页面在升级后又改了笔记，这些修改没有自动合并进来。可以导出旧版数据，再到「对局」页点右上角的「⋯」，用「导入备份」恢复需要的对局（会作为新对局加入）。",
    // 微信里导出的是一段文字，不是文件。
    wechatText: "这台设备上还没更新的页面在升级后又改了笔记，这些修改没有自动合并进来。可以点「导出旧版数据」复制出来，再到「我的 → 对局备份」里粘贴，恢复需要的对局（会作为新对局加入）。",
  },
  upgrade: {
    title: "部分笔记需要更新应用或重新加载",
    text: "这些对局由更新版本的应用保存，已原样保留。请刷新页面或更新应用后再编辑它们；在那之前导出的备份里没有这几局。",
  },
  "games-missing": {
    title: "有些对局的内容暂时读不出来",
    text: "它们的记录已原样保留，其他对局照常保存，云同步也不会删除它们。请先刷新页面再看；在那之前导出的备份里没有这几局。",
  },
  "other-tab": {
    title: "笔记已在其他页面修改",
    text: "为免互相覆盖，这个页面的修改暂不保存。请先导出备份，再刷新页面。",
  },
  "legacy-pending-blocked": {
    title: "暂时无法迁移旧版笔记",
    text: "旧版笔记仍保留在原处。请腾出浏览器存储空间，再刷新页面重试。",
  },
  "write-failed": {
    title: "最近的修改没有保存到本机",
    text: "关闭或刷新页面可能丢失修改。请先导出备份，检查浏览器存储空间和权限后重试。",
  },
  "apply-failed": {
    title: "本次操作未能写入本机",
    text: "本次操作的结果未保留在当前笔记中。请检查浏览器存储空间和权限后，重新执行原操作。",
  },
  "load-blocked": {
    title: "本机原有的笔记读不出来，修改暂不保存",
    text: "为了不覆盖原有笔记，关闭或刷新页面会丢失这些修改：请先导出备份。腾出存储空间后刷新可再试。",
  },
  "shield-unsaved": {
    title: "「隐藏私密信息」没有保存到本机",
    text: "私密信息现在隐藏着，但关闭或刷新页面后会重新显示。请先检查浏览器存储空间和权限，再把手机给别人看。",
  },
};

// These say already that what was done in this page goes with it.
const PAGE_ONLY_PROBLEMS = ["write-failed", "other-tab", "load-blocked"];

// The storyteller's shield is stored apart from the notes: the next save that works stores it too.
function getSaveProblem() {
  const problem = getNotesSaveProblem();
  return hasUnsavedStoryShield() && !PAGE_ONLY_PROBLEMS.includes(problem) ? "shield-unsaved" : problem;
}

// The second button: a way to the saved games list, where old games can be deleted.
const SAVE_ALERT_CLEANUP_ACTION = {
  home: { action: "view-saved", label: "删除旧对局" },
  setup: { action: "go-home", label: "去删除旧对局" },
  game: { action: "go-home", label: "去删除旧对局" },
  sheet: { action: "go-home", label: "去删除旧对局" },
};

function renderSaveAlertBody(problem, context) {
  const copy = SAVE_ALERT_COPY[problem];
  if (!copy) {
    return "";
  }

  const cleanup = ["write-failed", "shield-unsaved"].includes(problem) ? SAVE_ALERT_CLEANUP_ACTION[context] : null;
  return `
    <p class="notes-save-alert-title"><strong>${copy.title}</strong></p>
    <p class="notes-save-alert-text">${(isWeChat() && copy.wechatText) || copy.text}</p>
    <div class="notes-save-alert-actions">
      <button type="button" class="notes-save-alert-button" data-notes-action="export-all-games">导出备份</button>
      ${problem === "write-failed"
        ? '<button type="button" class="notes-save-alert-button" data-notes-action="retry-save">重试保存</button>'
        : ""}
      ${
        cleanup
          ? `<button type="button" class="notes-save-alert-button" data-notes-action="${cleanup.action}">${cleanup.label}</button>`
          : ""
      }
      ${
        problem === "games-missing" && getMissingGames().droppable
          ? '<button type="button" class="notes-save-alert-button" data-notes-action="drop-missing-games">放弃这些记录</button>'
          : ""
      }
      ${
        problem === "legacy-changed"
          ? `<button type="button" class="notes-save-alert-button" data-notes-action="export-legacy-notes">导出旧版数据</button>
      <button type="button" class="notes-save-alert-button" data-notes-action="dismiss-legacy-notes">已处理</button>`
          : ""
      }
    </div>
  `;
}

/**
 * The banner slot for one notes screen ("home", "setup" or "game") or for a "sheet"; empty and hidden while saving works.
 * The one of the sheet is not read out: the one behind it is.
 */
export function renderNotesSaveAlert(context) {
  const problem = getSaveProblem();
  return `
    <div
      class="notes-save-alert notes-save-alert--${context}"
      data-notes-save-alert="${context}"
      ${context === "sheet" ? "data-sheet-notice" : 'role="alert"'}
      ${problem ? "" : "hidden"}
    >${renderSaveAlertBody(problem, context)}</div>
  `;
}

/** Bring every rendered slot in line with the current save status. */
export function syncNotesSaveAlerts(root = app) {
  const problem = getSaveProblem();
  root?.querySelectorAll?.("[data-notes-save-alert]").forEach((slot) => {
    slot.innerHTML = renderSaveAlertBody(problem, slot.dataset.notesSaveAlert);
    slot.hidden = !problem;
  });
}

onNotesSaveProblemChange(() => syncNotesSaveAlerts());
onNotesSaved(() => {
  if (!hasUnsavedStoryShield()) return;
  storeStoryShields();
  syncNotesSaveAlerts();
});
