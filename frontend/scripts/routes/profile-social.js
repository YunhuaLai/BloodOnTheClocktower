import { leavingText } from "../account-leaving.js";
import { authedCloudRequest, loadLeaving } from "../notes/notes-cloud.js";
import { escapeHtml as html } from "../utils.js";
import { bindInbox, refreshFriends, showCurrentPresence } from "../rooms/friends.js";

const groups = [
  ["received", "收到的申请", [["accept", "接受"], ["decline", "拒绝"]]],
  ["friend", "我的好友", [["remove", "删除好友"]]],
  ["sent", "等待对方确认", [["cancel", "撤回"]]],
];

function renderControls(profile) {
  if (!profile) return '<button class="primary-link" data-social="setup">完善资料，获取好友码</button>';
  return `<div class="profile-row"><strong>我的好友码　<code>${html(profile.code)}</code></strong>
      <button class="secondary-link" data-social="copy">复制好友码</button></div>
    <form class="friend-add">
      <input aria-label="对方的好友码" placeholder="输入对方的 12 位好友码" required autocomplete="off" name="code">
      <button class="primary-link">发送申请</button>
    </form>
    <div data-requests></div>
    <div data-contacts>
      <input type="search" autocomplete="off" aria-label="按昵称搜索好友" placeholder="搜索好友昵称">
      <p hidden data-no-match>没有匹配的好友，试试其他昵称。</p>
      <div data-friends></div>
    </div>
    <div data-sent></div>`;
}

/** leaving：好友里谁的账号哪天删除，{ 好友关系: 时间 }。 */
function updateRows(list, links, leaving = {}) {
  const targets = { received: "[data-requests]", friend: "[data-friends]", sent: "[data-sent]" };
  for (const [state, title, actions] of groups) {
      const rows = links.filter(link => link.state === state).map(link => ({ ...link, due: leaving[link.id] }));
      const container = list.querySelector(targets[state]);
      const version = JSON.stringify(rows);
      if (container.dataset.version === version) continue;
      container.dataset.version = version;
      container.innerHTML = !rows.length && state !== "friend" ? "" : `<h3>${title} · ${rows.length}</h3>${rows.map(row =>
        `<div class="profile-game"><div><strong>${html(row.name)}</strong>
          ${state === "friend" ? `<span class="friend-presence" data-presence="${html(row.id)}">查询中…</span>` : ""}
          <p>${html(row.bio)}</p>${row.due ? `<p class="account-leaving">${leavingText(row.due)}</p>` : ""}</div>
          ${actions.map(([op, label]) => `<button class="${op === "accept" ? "primary-link" : "secondary-link"}" data-social="${op}" data-id="${html(row.id)}" aria-label="${label} · ${html(row.name)}">${label}</button>`).join("")}
        </div>`).join("") || "<p>还没有好友，把好友码发给一起玩过的伙伴吧。</p>"}`;
  }
  const search = list.querySelector('[type="search"]');
  search.hidden = !links.some(row => row.state === "friend");
  search.oninput = () => {
    const query = search.value.trim().toLowerCase();
    const rows = [...list.querySelectorAll("[data-friends] .profile-game")];
    for (const row of rows) row.hidden = !row.querySelector("strong").textContent.toLowerCase().includes(query);
    list.querySelector("[data-no-match]").hidden = !rows.length || rows.some(row => !row.hidden);
  };
  if (search.hidden) search.value = "";
  search.oninput();
}

export function mountSocial(card, form, key, showProfile) {
  bindInbox(card);
  const list = card.querySelector(".friends-list");
  const status = card.querySelector('[role="status"]');
  const alert = form.querySelector('[role="alert"]');
  let busy = false;
  let code = null;
  let revision = 0;
  let links = [];
  let leaving; // 好友里谁的账号在冷静期里
  async function showLeaving() {
    leaving = (await loadLeaving({ fresh: true })).friends;
    if (!card.isConnected || !code) return;
    updateRows(list, links, leaving);
    showCurrentPresence(); // 重画过的那几行又是「查询中」
  }
  function showFriends(data) {
    if (code !== data.profile?.code) {
      code = data.profile?.code;
      list.innerHTML = renderControls(data.profile);
    }
    if (code) {
      links = data.links;
      updateRows(list, links, leaving);
      showCurrentPresence();
    }
  }
  card.addEventListener("friends-refresh", async () => {
    if (busy || !code) return;
    const ticket = ++revision;
    try {
      const data = await authedCloudRequest("/rest/v1/rpc/player_social", {
        method: "POST", body: { op: "load", target: "", nickname: "", signature: "" },
      });
      if (card.isConnected && ticket === revision && data.profile?.code === code) showFriends(data);
    } catch { /* Keep current rows until the next refresh. */ }
  });
  let edited = false;
  form.oninput = () => { edited = true; };
  form.onreset = () => { edited = false; alert.textContent = ""; };

  async function run(op, target = "", name = "", bio = "") {
    if (busy) return;
    busy = true;
    revision++;
    const saving = op === "save";
    status.textContent = saving ? "" : "正在更新…";
    if (saving) alert.textContent = "正在保存…";
    const controls = [...form.querySelectorAll("button"), ...card.querySelectorAll("[data-social], .friend-add button")];
    if (saving) controls.push(...form.querySelectorAll("input"));
    controls.forEach(el => { el.disabled = true; });
    try {
      const data = await authedCloudRequest("/rest/v1/rpc/player_social", {
        method: "POST", body: { op, target, nickname: name, signature: bio },
      });
      if (!card.isConnected) return;
      if (data.error) {
        status.textContent = data.error;
        return;
      }
      if (data.profile) {
        const { name, bio } = data.profile;
        showProfile(name, bio);
        try { localStorage.setItem(key, JSON.stringify({ name, bio })); } catch {}
        form.elements.nickname.defaultValue = name;
        form.elements.bio.defaultValue = bio;
        if (!edited || saving) form.reset();
        if (saving) {
          form.closest("details").open = false;
          form.closest("details").querySelector("summary").focus();
        }
      }
      showFriends(data);
      if (op === "send") {
        const field = list.querySelector('[name="code"]');
        if (normalizeCode(field.value) === target) field.value = "";
      }
      void refreshFriends();
      if (op === "load") void showLeaving();
      status.textContent = ({ save: "资料已同步", send: "申请已发送，等待对方确认", accept: "已成为好友",
        decline: "已拒绝申请", cancel: "已撤回申请", remove: "已删除好友" })[op] || "";
    } catch {
      if (saving) alert.textContent = "保存失败，请检查网络和登录状态后重试。";
      else status.textContent = "好友服务暂不可用，请稍后刷新。";
    } finally {
      busy = false;
      controls.forEach(el => { el.disabled = false; });
    }
  }

  card.onclick = async event => {
    const button = event.target.closest("[data-social]");
    if (!button || busy) return;
    const { social, id } = button.dataset;
    if (social === "setup") {
      form.closest("details").open = true;
      form.elements.nickname.focus();
      form.elements.nickname.select();
      return;
    }
    if (social === "copy") {
      try {
        await navigator.clipboard.writeText(code);
        status.textContent = "已复制好友码";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(list.querySelector("code"));
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        status.textContent = "好友码已选中，请手动复制";
      }
      return;
    }
    if (social === "remove" && !confirm("确定删除好友「" + button.closest(".profile-game").querySelector("strong").textContent + "」？双方的好友列表都会移除对方。")) return;
    run(social, id);
  };
  card.onsubmit = event => {
    event.preventDefault();
    const value = normalizeCode(event.target.elements.code.value);
    if (value === code) {
      status.textContent = "这是你的好友码，请输入对方的好友码";
      return;
    }
    if (!/^[a-f0-9]{12}$/i.test(value)) {
      status.textContent = "请输入 12 位好友码，仅含数字和字母 A–F";
      return;
    }
    run("send", value);
  };
  run("load");
  return (name, bio) => run("save", "", name, bio);
}

function normalizeCode(value) {
  return value.replace(/[\s-]/g, "").toUpperCase();
}
