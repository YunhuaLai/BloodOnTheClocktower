import { authedCloudRequest, getCloudState } from "../notes/notes-cloud.js";
import { getNotesSpaceId, getNotesSpaceToken, onNotesSpaceChange } from "../notes-state.js";
import { icon } from "../icons.js";
import { escapeHtml as html } from "../utils.js";

function request(op, target = null, room_code = null) {
  return authedCloudRequest("/rest/v1/rpc/player_room_social", {
    method: "POST", body: { op, target, room_code },
  });
}

let started = false;
let sequence = 0;
let snapshot = null;

function paint(data) {
  snapshot = data;
  const nav = document.querySelector('[data-nav="profile"]');
  const invites = data?.invites || [];
  if (nav) {
    const count = invites.length;
    nav.lastChild.textContent = count ? "我的 · " + count : "我的"; // 前面是图标
    nav.setAttribute("aria-label", count ? "我的，收到 " + count + " 个房间邀请" : "我的");
  }
  const inbox = document.querySelector("[data-room-inbox]");
  if (inbox) {
    const items = invites.map(item => `<div class="me-invite">
      <p><strong>${html(item.name)}</strong> 邀请你加入房间</p>
      <button type="button" class="me-icon-button" data-response="decline" data-id="${html(item.id)}" aria-label="拒绝${html(item.name)}的邀请">${icon("close")}</button>
      <button type="button" class="me-button is-main" data-response="join" data-id="${html(item.id)}" aria-label="加入${html(item.name)}的房间">加入</button>
    </div>`).join("");
    const markup = items ? items + "<small>邀请发出后 10 分钟内有效，加入后可自行认领座位。</small>" : "";
    if (inbox.dataset.version !== JSON.stringify(invites)) {
      inbox.innerHTML = markup;
      inbox.dataset.version = JSON.stringify(invites);
    }
  }
  const friends = new Map(data?.friends.map(friend => [friend.id, friend]));
  for (const label of document.querySelectorAll("[data-presence]")) {
    const friend = friends.get(label.dataset.presence);
    label.textContent = friend ? (friend.online ? "● 在线" : "○ 离线") : "状态未知";
    label.classList.toggle("is-online", Boolean(friend?.online));
  }
  const select = document.querySelector("dialog.notes-room [data-invite-friend]");
  if (select?.onchange) {
    const version = JSON.stringify(data?.friends ?? null);
    if (select.dataset.version === version) return;
    select.dataset.version = version;
    const previous = select.value;
    const prompt = !data ? "暂时无法获取好友" : friends.size ? "选择好友" : "暂无好友，请先在我的档案添加";
    select.replaceChildren(new Option(prompt, ""));
    for (const friend of friends.values()) {
      select.add(new Option(friend.name + (friend.online ? " · 在线" : " · 离线"), friend.id));
    }
    if (friends.has(previous)) select.value = previous;
    select.disabled = !friends.size;
    select.onchange();
  }
}

export function showCurrentPresence() {
  paint(snapshot);
}

export async function refreshFriends() {
  const ticket = ++sequence;
  if (!getNotesSpaceId() || !getCloudState().signedIn) return paint(null);
  if (document.hidden) return;
  try {
    const result = await request("pulse");
    if (ticket === sequence) paint(result);
  } catch {
    if (ticket === sequence) paint(null);
  }
}

export function startFriends() {
  if (started) return;
  started = true;
  onNotesSpaceChange(() => {
    paint(null);
    void refreshFriends();
  });
  function refreshPage() {
    if (document.hidden || !getNotesSpaceId()) return;
    document.querySelector("[data-friends-refresh]")?.dispatchEvent(new Event("friends-refresh"));
    void refreshFriends();
  }
  document.addEventListener("visibilitychange", refreshPage);
  window.addEventListener("online", refreshPage);
  window.setInterval(refreshPage, 25000);
  void refreshFriends();
}

export function bindInbox(card) {
  const inbox = card.querySelector("[data-room-inbox]");
  const feedback = card.querySelector("[data-room-feedback]");
  inbox.onclick = async event => {
    const button = event.target.closest("[data-response]");
    if (!button || inbox.inert) return;
    const token = getNotesSpaceToken();
    inbox.inert = true;
    feedback.textContent = "正在处理…";
    try {
      const result = await request(button.dataset.response, button.dataset.id);
      if (!inbox.isConnected || token !== getNotesSpaceToken()) return;
      if (result.room) {
        location.assign("/board#room-" + encodeURIComponent(result.room));
        return;
      }
      feedback.textContent = result.error || "已拒绝邀请";
      void refreshFriends();
    } catch {
      feedback.textContent = "处理失败，请刷新后重试。";
    } finally { inbox.inert = false; }
  };
  paint(snapshot);
}

export function bindInvite(dialog, room, current) {
  const select = dialog.querySelector("[data-invite-friend]");
  const send = dialog.querySelector("[data-send-invite]");
  const status = dialog.querySelector("[data-invite-status]");
  let sending = false;
  select.onchange = () => { send.disabled = sending || !select.value; };
  send.onclick = async () => {
    if (!current() || sending || !select.value) return;
    const id = select.value;
    const name = snapshot?.friends.find(friend => friend.id === id)?.name || "好友";
    sending = true;
    send.disabled = true;
    status.textContent = "正在发送…";
    try {
      const result = await request("invite", id, room);
      status.textContent = result.error || "已邀请「" + name + "」，10 分钟内有效。";
      if (result.ok && select.value === id) select.value = "";
    } catch { status.textContent = "邀请失败，请重试。"; }
    finally {
      sending = false;
      select.onchange();
    }
  };
  dialog.querySelector("[data-open-invite]").disabled = false;
  paint(snapshot);
  void refreshFriends();
}
