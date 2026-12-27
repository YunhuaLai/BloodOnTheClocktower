import { markNewScreen } from "../double-tap.js";
import { icon } from "../icons.js";
import { onNotesSpaceChange, ensureNotesState } from "../notes-state.js";
import { getShareUrl, listShares, revokeShare } from "./notes-share.js";

export async function manageShares() {
  const dialog = document.createElement("dialog");
  dialog.className = "notes-replay";
  dialog.setAttribute("aria-label","有效分享链接");
  dialog.innerHTML = `<button type="button" class="notes-icon-button" aria-label="关闭">${icon("back")}</button><h2>有效分享链接</h2>
    <section><p>撤销会阻止后续读取。已打开、下载或保存的副本仍会保留。</p>
    <p role="status">读取中…</p><div class="share-links"></div></section>`;
  dialog.querySelector("button").onclick = () => dialog.close();
  const off = onNotesSpaceChange(() => dialog.close());
  dialog.onclose = () => { off(); dialog.remove(); markNewScreen(); };
  document.body.append(dialog);
  dialog.showModal();
  markNewScreen();
  const status = dialog.querySelector("[role=status]");
  const list = dialog.querySelector(".share-links");
  const count = () => { status.textContent = "共 " + list.children.length + " 个有效链接"; };
  const scopes = new Map([["full","完整备份"],["truth","说书人结算"],["public","公开信息"]]);
  try {
    const rows = await listShares();
    if (!dialog.open) return;
    for (const row of rows) {
      const entry = document.createElement("article");
      const title = ensureNotesState().games.find(g => g.id === row.game_id)?.title || row.game_id;
      const label = document.createElement("label");
      label.textContent = title + " · " + (scopes.get(row.scope) || "旧链接，可能含私人内容") +
        " · " + new Date(row.expires_at).toLocaleString("zh-CN") + " 到期";
      const input = document.createElement("input");
      input.readOnly = true;
      input.value = getShareUrl(row.token);
      input.onclick = () => input.select();
      label.append(input);
      const button = document.createElement("button");
      button.textContent = "撤销链接";
      button.onclick = async () => {
        if (!confirm("撤销此链接？已下载或保存的副本不会删除。")) return;
        button.disabled = true;
        try {
          await revokeShare(row.token);
          entry.remove();
          count();
        } catch {
          button.disabled = false;
          status.textContent = "撤销失败，请重试。";
        }
      };
      entry.append(label,button);
      list.append(entry);
    }
    count();
  } catch { status.textContent = "读取失败，请检查网络和分享管理迁移。"; }
}
