// 对局备份和本机存储两屏。
import { handleNotesImportFile } from "../notes-actions.js";
import { ensureNotesState } from "../notes-state.js";
import { mountStorageUsage } from "../notes/notes-storage-usage.js";
import { renderRow, renderScreenHead } from "./layout.js";

export function mountBackup(app) {
  app.innerHTML = `<section class="me">${renderScreenHead("backup")}
    <div class="me-pad">
      <p class="me-text">导入 JSON 备份会添加对局，保留原有记录；和本机内容相同的对局会跳过。文件上限为 20 MB。</p>
      <div class="me-buttons">
        <button type="button" class="me-button is-main" data-notes-action="import-games">导入备份</button>
        <button type="button" class="me-button" data-notes-action="export-all-games">备份全部</button>
      </div>
      <input type="file" accept=".json,application/json" data-notes-import hidden>
    </div>
    <ul class="me-list me-last">${renderRow({ id: "games", label: "全部对局", href: "/notes" })}</ul>
  </section>`;
  const picker = app.querySelector("[data-notes-import]");
  function update() {
    const { length } = ensureNotesState().games;
    app.querySelector('[data-notes-action="export-all-games"]').disabled = !length;
    app.querySelector('[data-note="games"]').textContent = `${length} 局`;
  }
  // 从网盘里读文件要一会儿，那时可能已经去了别的一屏。
  picker.onchange = () => handleNotesImportFile(picker, () => { if (picker.isConnected) update(); });
  update();
  return { update, close() {} };
}

export function mountStorage(app) {
  app.innerHTML = `<section class="me">${renderScreenHead("storage")}<div class="me-pad me-storage" data-storage-usage></div>
    <ul class="me-list me-last">${renderRow({ label: "对局备份", href: "/profile#backup", note: "导入或备份全部" })}</ul>
  </section>`;
  const { refresh } = mountStorageUsage(app.querySelector("[data-storage-usage]"));
  return { update: refresh, close() {} };
}
