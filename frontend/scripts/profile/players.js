// 常用玩家：存在本机的昵称和车队，开局排座时直接选（notes/notes-roster.js）。和要登录的好友是两回事。
import { showAchievementToast } from "../achievements/notify.js";
import { refreshAchievements } from "../achievements/progress.js";
import { copyText } from "../copy-text.js";
import { icon } from "../icons.js";
import { getNotesSpaceId } from "../notes-state.js";
import { profiles, removeProfile, saveProfiles } from "../notes/notes-roster.js";
import { escapeHtml as html } from "../utils.js";
import { getDisplayName } from "./identity.js";
import { renderScreenHead, setContent } from "./layout.js";

function renderPlayers(rows) {
  if (!rows.length) return '<p class="me-text">还没有常用玩家。</p>';
  const groups = new Map();
  for (const row of [...rows].sort((a, b) => a.group.localeCompare(b.group))) {
    groups.set(row.group, [...(groups.get(row.group) || []), row]);
  }
  return [...groups].map(([group, players]) => `
    <h2 class="me-heading">${html(group || "未分组")} <span>${players.length}</span></h2>
    <ul class="me-people">${players.map(({ name }) => `
      <li class="me-person-row"><div><strong>${html(name)}</strong></div>
        <button type="button" class="me-icon-button" data-remove="${html(name)}" aria-label="移除 ${html(name)}">${icon("close")}</button></li>`).join("")}
    </ul>`).join("");
}

export function mountPlayers(app) {
  const space = getNotesSpaceId();
  app.innerHTML = `<section class="me">${renderScreenHead("players")}
    <div class="me-pad">
      <p class="me-text">常用玩家保存在本机，开局时可以直接选名字。同名保存会更新车队。</p>
      <form class="me-player-form">
        <label class="me-field"><span>昵称</span><input maxlength="80" name="nickname" autocomplete="off"></label>
        <label class="me-field"><span>车队</span><input maxlength="80" name="team" autocomplete="off"></label>
        <button type="submit" class="me-button is-main">保存</button>
      </form>
      <button type="button" class="me-text-button" data-copy-name>复制我的昵称</button>
    </div>
    <p class="me-status" role="status" data-status></p>
    <div data-part="players"></div>
  </section>`;
  const screen = app.querySelector(".me");
  const status = screen.querySelector("[data-status]");
  function update() {
    try {
      setContent(screen.querySelector("[data-part]"), renderPlayers(profiles(space)));
    } catch {
      status.textContent = "无法读取常用玩家";
    }
  }
  screen.addEventListener("submit", (event) => {
    event.preventDefault();
    const { nickname, team } = event.target.elements;
    const name = nickname.value.trim();
    if (!name) {
      status.textContent = "请输入昵称";
      return;
    }
    try {
      const previous = profiles(space).find((row) => row.name === name);
      saveProfiles(space, [{ ...previous, name, group: team.value }]);
    } catch {
      status.textContent = "操作失败，请检查浏览器权限";
      return;
    }
    nickname.value = "";
    status.textContent = "已保存。";
    update();
    try {
      showAchievementToast(refreshAchievements(space).fresh);
    } catch {
      // 成长档案读不出来，只是这次不算成就。
    }
  });
  screen.addEventListener("click", async (event) => {
    const { remove, copyName } = event.target.closest("button")?.dataset || {};
    try {
      if (remove !== undefined && window.confirm(`从常用玩家移除 ${remove}？`)) {
        removeProfile(space, remove);
        update();
      } else if (copyName !== undefined) {
        const name = getDisplayName(space);
        status.textContent = await copyText(name) ? "已复制昵称，可交给好友添加" : `没能复制，请手动复制：${name}`;
      }
    } catch {
      status.textContent = "操作失败，请检查浏览器权限";
    }
  });
  update();
  return { update, close() {} };
}
