// 对局备份和本机存储两屏。
import { handleNotesImportFile } from "../notes-actions.js";
import { ensureNotesState } from "../notes-state.js";
import { importPastedNotesBackup } from "../notes/notes-game-actions.js";
import { mountStorageUsage } from "../notes/notes-storage-usage.js";
import { isWeChat } from "../wechat.js";
import { renderRow, renderScreenHead } from "./layout.js";

export function mountBackup(app) {
  app.innerHTML = `<section class="me">${renderScreenHead("backup")}
    <div class="me-pad">
      ${isWeChat() ? '<p class="me-text">微信里的对局和手机浏览器里的是分开存的，房间里认领的座位也是。换着用的话，请<a href="/profile#account" data-link>登录云同步</a>，或者把备份复制过去。</p>' : ""}
      <p class="me-text">导入 JSON 备份会添加对局，保留原有记录；和本机内容相同的对局会跳过。文件上限为 20 MB。</p>
      <div class="me-buttons">
        <button type="button" class="me-button is-main" data-notes-action="import-games">导入备份</button>
        <button type="button" class="me-button" data-notes-action="export-all-games">备份全部</button>
      </div>
      <input type="file" accept=".json,application/json" data-notes-import hidden>
      <form class="backup-paste">
        <label class="me-field"><span>粘贴备份文字</span><textarea rows="4" autocomplete="off" autocapitalize="off" spellcheck="false"
          placeholder="在微信里复制出来的备份，粘贴到这里"></textarea></label>
        <button type="submit" class="me-button">导入粘贴的文字</button>
      </form>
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
  const form = app.querySelector(".backup-paste");
  form.onsubmit = (event) => {
    event.preventDefault();
    const pasted = form.querySelector("textarea");
    if (importPastedNotesBackup(pasted.value, update)) pasted.value = "";
  };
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
