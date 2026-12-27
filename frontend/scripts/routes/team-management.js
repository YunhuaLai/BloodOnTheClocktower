// 小队详情里的投票、名单、审核、公告和好友邀请，还有消息一页。
import { icon } from "../icons.js";
import { escapeHtml as h } from "../utils.js";
import { ROLES, findScript, sentText, teamPath } from "./team-format.js";

const button = (op, label, data = "", className = "secondary-link") => `<button type="button" class="${className}" data-op="${op}" ${data}>${label}</button>`;

/** 正式成员：看得到集合信息、票数和谁确认了出席。 */
export const isFormal = (kind) => ["player", "host", "organizer"].includes(kind);
const isPending = (kind) => ["pending", "pending_host"].includes(kind);

/** 等房主点头的报名。审核关掉以后，已有的申请仍要处理。 */
export function renderApplicants(team) {
  const applicants = team.members.filter((member) => isPending(member.kind));
  if (!applicants.length) return "";
  return `<section class="team-section"><h2>待审核 <span class="team-count">${applicants.length}</span></h2>
    <ul class="team-people">${applicants.map((member) => {
      const seat = `data-seat="${member.seat}"`;
      return `<li><span class="team-person"><span>${h(member.name)}</span><small>${member.kind === "pending_host" ? "说书人" : "玩家"}</small></span>
        <span class="team-person-actions">${button("reject", "拒绝", seat)}${button("approve", "通过", seat, "primary-link")}</span></li>`;
    }).join("")}</ul>
    <small>玩家满员后通过的申请将进入候补。</small></section>`;
}

/** 房主公告：成员和候补看得到；房主多一个输入框。 */
export function renderAnnouncement(team, canEdit) {
  if (!canEdit && !team.announcement) return "";
  return `<section class="team-section"><h2>房主公告</h2>${team.announcement ? `<p class="team-text">${h(team.announcement)}</p>` : ""}
    ${canEdit ? `<form class="team-fields" data-action="announce"><label>仅成员及候补可见<textarea maxlength="500" name="text" rows="2" placeholder="填写集合须知，留空可清除公告">${h(team.announcement)}</textarea></label>
      <button class="secondary-link">更新公告</button></form>` : ""}</section>`;
}

export function renderFriendInvites() {
  return `<section class="team-section"><div class="team-heading"><h2>好友邀请</h2>${button("friends", "选择好友")}</div>
    <div data-friend-list></div><small>好友会收到站内邀请，仍需自行报名。</small></section>`;
}

export function friendChoices(friends) {
  return `<ul class="team-people">${friends.map((friend) => `<li><span class="team-person"><span>${h(friend.name)}</span></span>
    ${button("invite", "邀请", `data-link-id="${h(friend.id)}"`)}</li>`).join("")}</ul>${friends.length ? "" : "<p>暂无可邀请的好友，可在「我的」添加好友。</p>"}`;
}

/** 剧本：定了的写名字；在投票的一行一个候选，正式成员点一行就是投给它。 */
export function renderScripts(team, open) {
  const candidates = team.candidates || [];
  const scriptLink = (id) => `/scripts/${encodeURIComponent(id)}`;
  if (!candidates.length) {
    const script = findScript(team.script);
    return `<section class="team-section"><h2>剧本</h2>${script
      ? `<ul class="team-ballot"><li><a data-link href="${scriptLink(script.id)}"><span>${h(script.name)}</span>${icon("next")}</a></li></ul>`
      : "<p>剧本待定</p>"}</section>`;
  }
  const member = isFormal(team.mine);
  const canVote = open && member && !team.script;
  const nameOf = (id) => h(findScript(id)?.name || id);
  const rows = candidates.map((id) => {
    const isMine = team.vote === id;
    const isFinal = team.script === id;
    const said = [isFinal ? "已选定" : "", isMine ? "我的选择" : "", member ? `<b>${team.tally?.[id] || 0} 票</b>` : ""].filter(Boolean).map((each) => `<span>${each}</span>`).join("");
    const row = `<span>${nameOf(id)}</span><span class="team-ballot-said">${said}${canVote && !isMine ? `<span class="team-ballot-vote">${team.vote ? "改投" : "投票"}</span>` : ""}</span>`;
    return `<li ${(team.script ? isFinal : isMine) ? 'class="is-chosen"' : ""}>
      ${canVote && !isMine ? `<button type="button" data-op="vote" data-script="${h(id)}">${row}</button>` : `<div>${row}</div>`}
      <a data-link class="team-ballot-look" href="${scriptLink(id)}" aria-label="查看剧本「${nameOf(id)}」">${icon("next")}</a></li>`;
  });
  return `<section class="team-section"><h2>${team.script ? "剧本已确定" : "打哪个剧本"}</h2>
    <ul class="team-ballot">${rows.join("")}</ul>
    <small>正式成员每人一票，房主确定前可改票。</small>
    ${team.owner && open && !team.script ? `<details class="team-fold" data-keep="lock"><summary>定为最终剧本${icon("next")}</summary><div class="team-chips">
      ${candidates.map((id) => `<button type="button" class="team-chip" data-op="lock" data-script="${h(id)}">${nameOf(id)}</button>`).join("")}</div></details>` : ""}</section>`;
}

/** 成员名单。房主点开一行，下面是转让和移除。 */
export function renderMembers(team, open) {
  const canManage = team.owner && open;
  const member = isFormal(team.mine);
  const official = team.members.filter((each) => isFormal(each.kind));
  const rows = ["organizer", "host", "player", "wait"].flatMap((kind) => team.members.filter((each) => each.kind === kind).map((each, index) => {
    const formal = isFormal(kind);
    const marks = [each.leader ? "房主" : "", each.self ? "我" : ""].filter(Boolean).join("，");
    const person = `<span class="team-person"><small>${ROLES[kind]}${kind === "wait" ? ` ${index + 1}` : ""}</small><span>${h(each.name)}${marks ? ` <i>${marks}</i>` : ""}</span></span>
      ${member && formal ? `<span class="team-person-state ${each.confirmed ? "is-confirmed" : ""}">${each.confirmed ? "已确认" : "待确认"}</span>` : ""}`;
    if (!canManage || each.leader) return `<li>${person}</li>`;
    const seat = `data-seat="${each.seat}"`;
    return `<li><details class="team-fold" data-keep="member-${each.seat}"><summary>${person}${icon("next")}</summary>
      <div class="team-actions">${formal ? button("transfer", "转让房主", seat) : ""}${button("remove", "移除", seat, "secondary-link is-danger")}</div></details></li>`;
  }));
  return `<section class="team-section"><div class="team-heading"><h2>成员名单</h2>
    ${member && open ? `<span>出席确认 ${official.filter((each) => each.confirmed).length}/${official.length}</span>` : ""}</div>
    <ul class="team-people">${rows.join("")}</ul></section>`;
}

/** 消息一页：没看过的前面有一个点，已读的变灰。 */
export function inboxView(messages) {
  const unread = messages.filter((message) => !message.seen).length;
  const heading = unread ? `<div class="team-inbox-head"><strong>${unread} 条未读</strong>${button("read", "全部已读", `data-through="${h(messages[0].id)}"`, "team-text-button")}</div>` : "";
  return `${heading}<ul class="team-inbox">${messages.map((message) => `<li><a data-link class="${message.seen ? "is-seen" : ""}" href="${teamPath(message.team)}">
      ${message.seen ? "<span></span>" : '<span class="team-dot" role="img" aria-label="未读"></span>'}
      <span><strong>${h(message.title)}</strong><span>${h(message.body)}</span></span>
      <time datetime="${h(message.sent)}">${sentText(message.sent)}</time></a></li>`).join("")}</ul>
    <p class="team-hint">${messages.length ? "最近 100 条消息" : "还没有组队消息"}</p>`;
}
