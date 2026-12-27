// 小队详情。.team-main 是活动本身，.team-side 是报名、名单和房主的工具（宽屏上在右边），.team-bar 是贴在屏幕底部的下一步。
// 每一块都是 patchDetail（team-live.js）的一格：内容没变的不动，正在填的草稿、展开的一行和焦点都还在。
import { teamLeaving } from "../account-leaving.js";
import qr from "../rooms/qr.js";
import { escapeHtml as h } from "../utils.js";
import { ROLES, isOpen, teamStatus, whenText } from "./team-format.js";
import { isFormal, renderAnnouncement, renderApplicants, renderFriendInvites, renderMembers, renderScripts } from "./team-management.js";
import { renderDates, renderLiveAction, renderOwnerTools, sessionPanels } from "./team-sessions.js";

/** 小队、车队和名单里要写的「谁的账号哪天删除」。 */
export const renderNotices = (lines) => lines.map((line) => `<p class="account-leaving">${h(line)}</p>`).join("");

const canJoin = (team, signed) => isOpen(team) && signed && !team.owner && !team.mine;

function renderTop(team, leaving) {
  const { text, tone } = teamStatus(team);
  const role = [team.owner ? "房主" : "", ROLES[team.mine]].filter(Boolean).join("，");
  return `<section class="team-top">
    <p class="team-state"><strong data-tone="${tone}">${text}</strong>${role ? ` <span>${role}</span>` : ""}</p>
    <h1>${h(team.title)}</h1>
    <p class="team-when">${whenText(team)}</p>
    <p>${h(team.mode)}，${h(team.area)}，${h(team.fee || "费用待定")}</p>
    ${renderNotices(teamLeaving(team, leaving))}
    ${team.details ? `<div class="team-secret"><strong>集合信息</strong><p class="team-text">${h(team.details)}</p></div>`
      : isOpen(team) && !isFormal(team.mine) ? "<p>详细地址或会议链接仅房主与正式成员可见。</p>" : ""}
  </section>`;
}

function renderStats(team) {
  const figures = [["玩家", `${team.players} / ${team.capacity}`], ["说书人", `${team.host ? 1 : 0} / 1`], ["候补", team.waiting]];
  return `<dl class="team-stats">${figures.map(([label, figure]) => `<div><dt>${label}</dt> <dd>${figure}</dd></div>`).join("")}</dl>`;
}

function renderIntro(team) {
  const facts = [["房主", h(team.leader)], ["说书人", h(team.host || "招募中")], ["人数", `最低 ${team.minimum}，目标 ${team.goal}`], ["加入方式", team.review ? "房主审核" : "直接加入"]];
  return `<section class="team-section"><h2>介绍</h2>${team.intro ? `<p class="team-text">${h(team.intro)}</p>` : ""}
    <dl class="team-facts">${facts.map(([label, fact]) => `<div><dt>${label}</dt> <dd>${fact}</dd></div>`).join("")}</dl></section>`;
}

// 我自己的那一份：还没报名的填名字（按钮在屏幕底部），报了名的确认、撤回或退出。
function renderMine(team, { signed, nickname, isConfirmBelow }) {
  if (canJoin(team, signed)) {
    return `<section class="team-section"><h2>报名</h2><form id="team-join" class="team-fields">${nickname}</form>
      <small>人数仅统计玩家。满员后开放候补，空位按顺序递补。</small></section>`;
  }
  if (!isOpen(team) || !team.mine || team.mine === "removed") return "";
  const formal = isFormal(team.mine);
  const confirm = formal && !isConfirmBelow ? `<button type="button" class="secondary-link" data-op="confirm">${team.confirmed ? "撤销确认" : "确认参加"}</button>` : "";
  const leave = team.owner ? "" : `<button type="button" class="secondary-link" data-op="leave">${team.mine.startsWith("pending") ? "撤回申请" : "退出小队"}</button>`;
  return `<section class="team-section"><h2>我的报名</h2>
    <p>${ROLES[team.mine]}${formal ? (team.confirmed ? "，已确认参加" : "，待确认") : ""}</p>
    ${confirm || leave ? `<div class="team-actions">${leave}${confirm}</div>` : ""}
    ${formal ? "<small>时间或地点发生变化后需重新确认。</small>" : ""}</section>`;
}

// 贴在屏幕底部的那一条：现在该做的下一步。没有要做的就没有这一条。退出、取消这些不放在这里。
function renderBar(team, { signed, login, live }) {
  const open = isOpen(team);
  const buttons = [];
  if (open && team.owner) buttons.push(`<a class="secondary-link" data-link href="/teams?id=${encodeURIComponent(team.id)}&edit">编辑小队</a>`);
  if (live) buttons.push(live);
  else if (open && !signed) buttons.push(login);
  else if (canJoin(team, signed)) {
    const full = team.players >= team.capacity;
    // 在昵称里按回车等于按表单的第一个提交按钮，所以主按钮写在前面；看起来的左右由 teams.css 换过来。
    buttons.push(`<button class="primary-link" form="team-join" value="${full ? "wait" : "player"}">${full ? "申请候补" : team.review ? "申请加入" : "加入玩家"}</button>`);
    if (!team.host) buttons.push('<button class="secondary-link" form="team-join" value="host">报名说书人</button>');
  } else if (needsConfirm(team)) buttons.push('<button type="button" class="primary-link" data-op="confirm">确认参加</button>');
  return buttons.length ? `<div class="team-bar" data-column="bar">${buttons.join("")}</div>` : "";
}

const needsConfirm = (team) => isOpen(team) && isFormal(team.mine) && !team.confirmed;

/** signed：登录着；arrivals：进行中的那一局谁进了房间；leaving：谁的账号在冷静期里；login：登录按钮；nickname：公开昵称那一格。 */
export function detailView(team, { signed, arrivals, leaving, login, nickname }) {
  const open = isOpen(team);
  const canManage = team.owner && open;
  const live = renderLiveAction(team);
  const main = [
    renderTop(team, leaving), renderStats(team), canManage ? renderApplicants(team) : "", canManage ? "" : renderAnnouncement(team),
    sessionPanels(team, arrivals), renderScripts(team, open), renderIntro(team),
  ];
  const side = [renderMine(team, { signed, nickname, isConfirmBelow: !live && needsConfirm(team) }), renderMembers(team, open), canManage ? renderAnnouncement(team, true) : "", canManage ? renderFriendInvites() : "", renderDates(team), renderOwnerTools(team, open)];
  return `<div class="team-main" data-column="main">${main.join("")}</div><div class="team-side" data-column="side">${side.join("")}</div>${renderBar(team, { signed, login, live })}`;
}

/** 右上角「⋯」打开的那一层：二维码、链接，还能报名时多两个。刷新也在这里。 */
export function shareView(team, url) {
  const code = qr(0, "M");
  code.addData(url);
  code.make();
  return `<div class="team-share-body"><div class="team-heading"><h2 id="team-share-title">分享链接与二维码</h2><button type="button" class="secondary-link" data-op="close-share">关闭</button></div>
    <img alt="小队二维码" src="${code.createDataURL(4)}"><p class="team-share-url">${h(url)}</p>
    <div class="team-actions"><button type="button" class="primary-link" data-op="copy">复制链接</button>
      ${isOpen(team) ? '<button type="button" class="secondary-link" data-op="recruit">复制招募文案</button><button type="button" class="secondary-link" data-op="calendar">导出日历</button>' : ""}
      <button type="button" class="secondary-link" data-op="reload">刷新</button></div>
    ${isOpen(team) ? "<small>文案和日历只含公开信息与小队链接，不含集合信息。时间变更后请重新导入日历。</small>" : ""}
    <div data-share-result role="status"></div></div>`;
}
