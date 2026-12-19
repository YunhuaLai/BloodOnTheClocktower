import { authedCloudRequest } from "../notes/notes-cloud.js";
import { escapeHtml as html } from "../utils.js";
import { bindInbox, refreshFriends } from "../rooms/friends.js";

const groups = [
  ["received", "收到的申请", [["accept", "接受"], ["decline", "拒绝"]]],
  ["friend", "我的好友", [["remove", "删除好友"]]],
  ["sent", "等待对方确认", [["cancel", "撤回"]]],
];

function renderFriends({ profile, links }) {
  if (!profile) return "<p>先在上方编辑并保存资料，即可获取好友码。</p>";
  return `<div class="profile-row"><strong>我的好友码　${html(profile.code)}</strong>
      <button class="secondary-link" data-social="copy">复制</button></div>
    <form class="friend-add">
      <input aria-label="对方的好友码" placeholder="输入对方的 12 位好友码" required autocomplete="off" name="code">
      <button class="primary-link">发送申请</button>
    </form>
    ${groups.map(([state, title, actions]) => {
      const rows = links.filter(link => link.state === state);
      if (!rows.length && state !== "friend") return "";
      return `<h3>${title} · ${rows.length}</h3>${rows.map(row =>
        `<div class="profile-game"><div><strong>${html(row.name)}</strong>
          ${state === "friend" ? `<span class="friend-presence" data-presence="${html(row.id)}">查询中…</span>` : ""}
          <p>${html(row.bio)}</p></div>
          ${actions.map(([op, label]) => `<button class="secondary-link" data-social="${op}" data-id="${html(row.id)}">${label}</button>`).join("")}
        </div>`).join("") || "<p>还没有好友，把好友码发给一起玩过的伙伴吧。</p>"}`;
    }).join("")}`;
}

export function mountSocial(card, form, key, showProfile) {
  bindInbox(card);
  const list = card.querySelector(".friends-list");
  const status = card.querySelector('[role="status"]');
  const alert = form.querySelector('[role="alert"]');
  let busy = false;
  let code;
  let edited = false;
  form.oninput = () => { edited = true; };
  form.onreset = () => { edited = false; alert.textContent = ""; };

  async function run(op, target = "", name = "", bio = "") {
    if (busy) return;
    busy = true;
    const saving = op === "save";
    status.textContent = saving ? "" : "正在更新…";
    if (saving) alert.textContent = "正在保存…";
    form.querySelectorAll("button,input").forEach(el => { el.disabled = true; });
    card.querySelectorAll("button,input").forEach(el => { el.disabled = true; });
    try {
      const data = await authedCloudRequest("/rest/v1/rpc/player_social", {
        method: "POST", body: { op, target, nickname: name, signature: bio },
      });
      if (!card.isConnected) return;
      if (data.error) {
        status.textContent = data.error;
        return;
      }
      code = data.profile?.code;
      if (data.profile) {
        const { name, bio } = data.profile;
        showProfile(name, bio);
        try { localStorage.setItem(key, JSON.stringify({ name, bio })); } catch {}
        form.elements.nickname.defaultValue = name;
        form.elements.bio.defaultValue = bio;
        if (!edited || saving) form.reset();
        if (saving) form.closest("details").open = false;
      }
      list.innerHTML = renderFriends(data);
      void refreshFriends();
      status.textContent = saving ? "资料已同步" : op === "send" ? "申请已发送" : "";
    } catch {
      if (saving) alert.textContent = "保存失败，请检查网络和登录状态后重试。";
      else status.textContent = "好友服务暂不可用，请稍后刷新。";
    } finally {
      busy = false;
      form.querySelectorAll("button,input").forEach(el => { el.disabled = false; });
      card.querySelectorAll("button,input").forEach(el => { el.disabled = false; });
    }
  }

  card.onclick = async event => {
    const button = event.target.closest("[data-social]");
    if (!button || busy) return;
    const { social, id } = button.dataset;
    if (social === "copy") {
      try {
        await navigator.clipboard.writeText(code);
        status.textContent = "已复制好友码";
      } catch { status.textContent = "请手动选择并复制好友码"; }
      return;
    }
    if (social === "remove" && !confirm("确定从双方的好友列表中删除这位好友？")) return;
    run(social, id);
  };
  card.onsubmit = event => {
    event.preventDefault();
    const value = event.target.elements.code.value.trim();
    if (!/^[a-f0-9]{12}$/i.test(value)) {
      status.textContent = "请输入 12 位好友码，仅含数字和字母 A–F";
      return;
    }
    run("send", value);
  };
  run("load");
  return (name, bio) => run("save", "", name, bio);
}
